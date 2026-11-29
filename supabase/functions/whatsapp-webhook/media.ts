/**
 * Photos and voice notes sent to the WhatsApp number.
 *
 * Photos go straight to Dai as an image (Claude reads printed and handwritten
 * lists, including Indian scripts). Voice notes are transcribed with Amazon
 * Transcribe, which needs an S3 bucket: set WA_TRANSCRIBE_BUCKET (same region
 * as AWS_REGION) and grant the IAM user the permissions listed in
 * _shared/aws.ts. Without it, voice notes get a "please type" reply.
 *
 * The media URL comes from the provider's webhook. MSG91's exact media fields
 * have not been seen live yet; inbound.ts looks for a URL under the usual keys.
 */

import { awsJsonRequest, s3Object } from "../_shared/aws.ts";
import type { Lang } from "./i18n.ts";

const MAX_IMAGE_BYTES = 3_700_000; // base64 must stay under Claude's 5 MB image limit
const MAX_AUDIO_BYTES = 16_000_000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export const transcriptionEnabled = !!(Deno.env.get("WA_TRANSCRIBE_BUCKET") ?? "").trim();

async function downloadOne(url: string, maxBytes: number): Promise<{ bytes: Uint8Array; type: string } | null> {
  const authKey = Deno.env.get("MSG91_AUTH_KEY") ?? "";
  // Only send our key to the provider's own hosts.
  const host = new URL(url).hostname;
  const ownHost = /(^|\.)msg91\.com$/i.test(host);
  const attempts: Record<string, string>[] = ownHost && authKey ? [{}, { authkey: authKey }] : [{}];
  for (const headers of attempts) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      // Host and status only: media links carry access tokens.
      if (!res.ok) {
        console.warn("[whatsapp-webhook] media download refused", { host, status: res.status, withKey: "authkey" in headers });
        await res.body?.cancel();
        continue;
      }
      const declared = Number(res.headers.get("content-length") ?? 0);
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (declared > maxBytes) {
        console.warn("[whatsapp-webhook] media too large", { host, declared });
        await res.body?.cancel();
        return null;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > maxBytes) {
        console.warn("[whatsapp-webhook] media too large", { host, bytes: bytes.byteLength });
        return null;
      }
      console.log("[whatsapp-webhook] media downloaded", { host, type, bytes: bytes.byteLength });
      return { bytes, type };
    } catch (error) {
      console.warn("[whatsapp-webhook] media download failed", { host, error: String(error).slice(0, 120) });
    }
  }
  return null;
}

/** First link that downloads, best first. */
async function download(urls: string[], maxBytes: number): Promise<{ bytes: Uint8Array; type: string } | null> {
  for (const url of urls) {
    const file = await downloadOne(url, maxBytes);
    if (file) return file;
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  return null;
}

export async function loadImage(urls: string[]): Promise<{ mediaType: string; base64: string } | null> {
  if (urls.length === 0) return null;
  const file = await download(urls, MAX_IMAGE_BYTES);
  if (!file) return null;
  const type = sniffImageType(file.bytes) ?? (IMAGE_TYPES.has(file.type) ? file.type : null);
  if (!type) {
    console.warn("[whatsapp-webhook] downloaded media is not an image", { type: file.type, bytes: file.bytes.byteLength });
    return null;
  }
  return { mediaType: type, base64: toBase64(file.bytes) };
}

const TRANSCRIBE_LANG: Record<Lang, string> = {
  en: "en-IN", hi: "hi-IN", ml: "ml-IN", ta: "ta-IN", te: "te-IN", kn: "kn-IN", mr: "mr-IN", bn: "bn-IN",
};

/** App language first, then the languages most shops speak; at most 5. */
export function voiceLanguageOptions(lang: Lang): string[] {
  return [...new Set([TRANSCRIBE_LANG[lang], "ml-IN", "en-IN", "hi-IN", "ta-IN"])].slice(0, 5);
}

function audioFormat(type: string, bytes: Uint8Array): string | null {
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67) return "ogg"; // "OggS"
  if (type.includes("ogg") || type.includes("opus")) return "ogg";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("mp4") || type.includes("m4a") || type.includes("aac")) return "mp4";
  if (type.includes("amr")) return "amr";
  if (type.includes("wav")) return "wav";
  return null;
}

/** Transcript of a voice note, or null. Takes 10-40 seconds. */
export async function transcribe(urls: string[], lang: Lang): Promise<string | null> {
  const bucket = (Deno.env.get("WA_TRANSCRIBE_BUCKET") ?? "").trim();
  if (!bucket || urls.length === 0) return null;
  const file = await download(urls, MAX_AUDIO_BYTES);
  if (!file) return null;
  const format = audioFormat(file.type, file.bytes);
  if (!format) return null;

  // One retry: a job has failed once with S3 "Forbidden" while reading an
  // audio file this function had just uploaded (2026-11-29, cause not found;
  // the same key and code worked before and after).
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await transcribeOnce(bucket, file, format, lang, attempt);
    if (result.text !== null || !result.retry) return result.text;
  }
  return null;
}

async function transcribeOnce(
  bucket: string,
  file: { bytes: Uint8Array; type: string },
  format: string,
  lang: Lang,
  attempt: number,
): Promise<{ text: string | null; retry: boolean }> {
  const job = `wa-${crypto.randomUUID()}`;
  const key = `whatsapp-voice/${job}.${format === "mp4" ? "m4a" : format}`;
  const started = Date.now();
  try {
    await s3Object("PUT", bucket, key, file.bytes, file.type || "application/octet-stream");
    await awsJsonRequest("transcribe", "Transcribe.StartTranscriptionJob", {
      TranscriptionJobName: job,
      Media: { MediaFileUri: `s3://${bucket}/${key}` },
      MediaFormat: format,
      // The app language is only a hint: an English-set account may still speak
      // Malayalam, and shops mix in English product names. Transcribe picks
      // from these (most shops are in Kerala).
      IdentifyLanguage: true,
      LanguageOptions: voiceLanguageOptions(lang),
      OutputBucketName: bucket,
      OutputKey: `whatsapp-voice/${job}.json`,
    });
    const deadline = started + (attempt === 1 ? 60_000 : 45_000);
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2500));
      const status = await awsJsonRequest<{
        TranscriptionJob?: { TranscriptionJobStatus?: string; FailureReason?: string; LanguageCode?: string };
      }>("transcribe", "Transcribe.GetTranscriptionJob", { TranscriptionJobName: job });
      const s = status.TranscriptionJob?.TranscriptionJobStatus;
      if (s === "FAILED") {
        console.warn("[whatsapp-webhook] transcription job failed", {
          attempt, seconds: Math.round((Date.now() - started) / 1000),
          reason: String(status.TranscriptionJob?.FailureReason ?? "").slice(0, 160),
        });
        return { text: null, retry: true };
      }
      if (s === "COMPLETED") {
        const res = await s3Object("GET", bucket, `whatsapp-voice/${job}.json`);
        const json = await res.json() as { results?: { transcripts?: { transcript?: string }[] } };
        const text = json.results?.transcripts?.map((t) => t.transcript ?? "").join(" ").trim() ?? "";
        console.log("[whatsapp-webhook] voice note transcribed", {
          attempt, chars: text.length, language: status.TranscriptionJob?.LanguageCode,
          seconds: Math.round((Date.now() - started) / 1000),
        });
        return { text: text || null, retry: false };
      }
    }
    console.warn("[whatsapp-webhook] transcription timed out", { attempt });
    return { text: null, retry: false };
  } catch (error) {
    console.error("[whatsapp-webhook] transcription failed", { attempt, error: String(error).slice(0, 300) });
    return { text: null, retry: attempt === 1 };
  } finally {
    // The audio and transcript are the shop's voice: keep them no longer than needed.
    await Promise.allSettled([
      s3Object("DELETE", bucket, key),
      s3Object("DELETE", bucket, `whatsapp-voice/${job}.json`),
    ]);
  }
}
