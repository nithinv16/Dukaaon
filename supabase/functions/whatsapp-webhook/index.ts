// Supabase Edge Function: WhatsApp webhook and Dai, the WhatsApp assistant.
//
// MSG91 (Webhook (New)) posts every message sent to our WhatsApp number here.
// We answer MSG91 at once (it pauses a webhook that is slow or answers 4xx)
// and handle the message in the background:
//
//   unknown number   one short sign-up reply per 24 hours, no AI
//   STOP / START     WhatsApp updates off / on (user_notification_settings)
//   button tap       Place order (shop), Accept / Reject (seller): actions.ts
//   text, photo,     Dai (dai.ts) with tools scoped to the sender's own
//   voice note       account (tools.ts)
//
// SECURITY CONTRACT
// ----------------
// This endpoint runs with `verify_jwt = false` because the provider does not
// present a Supabase JWT, and it holds the service-role key. So:
//   1. A shared secret, compared in constant time. Absent config = fail closed.
//   2. An optional HMAC over the raw body plus a freshness window, when a signing
//      secret is configured.
//   3. Deduplication on the provider message id, so a captured request cannot be
//      replayed to repeat an action.
//   4. The sender is the profile whose phone number sent the message; every
//      read and write is scoped to that profile. Only a person's own button tap
//      places an order or accepts / rejects one, and only for their own cart or
//      their own orders, in the exact status the action expects.
//
// Configure in Supabase secrets:
//   WHATSAPP_WEBHOOK_SECRET          required; sent by MSG91 as header x-webhook-secret
//   WHATSAPP_WEBHOOK_SIGNING_SECRET  optional; enables HMAC verification
//   WHATSAPP_WEBHOOK_ALLOW_UNSIGNED  optional; 'true' keeps accepting unsigned bodies
//   WA_DAI_ENABLED                   'false' answers with a short "use the app" text instead of Dai
//   WA_SUPPORT_NUMBER                10-digit number that gets hand-off requests (default 8089668552)
//   WA_TRANSCRIBE_BUCKET             S3 bucket for voice notes (optional; see media.ts)
//   WA_DAI_MODEL, WA_DAI_PROMPT_CACHE  optional overrides

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getWhatsAppProvider } from "../_shared/whatsappProvider.ts";
import { handleButton, requestHandoff } from "./actions.ts";
import {
    acquireLock, type ConversationState, ensureConversation, loadState, matchButtonTitle, releaseLock, rememberButtons, saveState,
} from "./conversation.ts";
import { runDai, type DaiInput } from "./dai.ts";
import { asLang, detectLanguage, tr } from "./i18n.ts";
import { type InboundMessage, parseInbound, payloadShape } from "./inbound.ts";
import { loadImage, transcribe, transcriptionEnabled } from "./media.ts";
import { type OutMessage, parseButtonId } from "./summary.ts";
import type { DaiUser, ToolContext } from "./tools.ts";
import { SECRET_KEY } from "../_shared/keys.ts";

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret, x-authkey-signature, x-authkey-timestamp',
};

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const supabaseServiceKey = SECRET_KEY;
const provider = getWhatsAppProvider();

const WEBHOOK_SECRET = Deno.env.get('WHATSAPP_WEBHOOK_SECRET') ?? '';
const WEBHOOK_SIGNING_SECRET = Deno.env.get('WHATSAPP_WEBHOOK_SIGNING_SECRET') ?? '';
const ALLOW_UNSIGNED = Deno.env.get('WHATSAPP_WEBHOOK_ALLOW_UNSIGNED') === 'true';
const DAI_ENABLED = (Deno.env.get('WA_DAI_ENABLED') ?? 'true') !== 'false';

// How far out of date a signed request may be before it is treated as a replay.
const SIGNATURE_MAX_AGE_MS = 5 * 60 * 1000;

const SELLER_ROLES = ['wholesaler', 'manufacturer', 'seller'];
const PLAY_STORE_LINK = 'https://play.google.com/store/apps/details?id=com.sixn8.dukaaon';
const SUPPORT_DISPLAY = '+91 80896 68552';
const AI_RATE_LIMIT_NAME = 'whatsapp-dai';

/**
 * Constant-time string comparison. A length-sensitive early return would leak the
 * secret's length, and a plain `===` leaks a prefix through timing.
 */
function secureEquals(a: string, b: string): boolean {
    const encoder = new TextEncoder();
    const left = encoder.encode(a);
    const right = encoder.encode(b);
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

/**
 * Never put a full phone number in logs. Enough to correlate, not enough to be a
 * contact list if the logs are ever exposed.
 */
function maskPhone(phone: string): string {
    const digits = String(phone).replace(/\D/g, '');
    return digits.length <= 4 ? '***' : `***${digits.slice(-4)}`;
}

/**
 * Authenticate the request. Returns null when the caller is allowed, or a
 * Response when it is not.
 *
 * Fails closed on missing configuration: an unconfigured secret used to mean
 * "accept everything", which is the state this endpoint was actually deployed in.
 */
function authenticateRequest(req: Request, rawBody: string): Response | null {
    const deny = (status: number, message: string, detail: Record<string, unknown> = {}) => {
        console.warn('[whatsapp-webhook] rejected request', { reason: message, ...detail });
        return new Response(
            JSON.stringify({ error: message }),
            { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    };

    if (!WEBHOOK_SECRET) {
        return deny(
            503,
            'Webhook is not configured. Set WHATSAPP_WEBHOOK_SECRET before enabling it.'
        );
    }

    const url = new URL(req.url);
    const presented =
        req.headers.get('x-webhook-secret') ??
        req.headers.get('x-authkey-token') ??
        url.searchParams.get('token') ??
        '';

    if (!presented || !secureEquals(presented, WEBHOOK_SECRET)) {
        return deny(401, 'Unauthorized');
    }

    if (!WEBHOOK_SIGNING_SECRET) {
        // Shared secret only. Acceptable while HMAC is being rolled out, but it
        // cannot detect a replayed request, which is why dedupe is enforced below.
        return null;
    }

    const signature = req.headers.get('x-authkey-signature') ?? '';
    const timestamp = req.headers.get('x-authkey-timestamp') ?? '';

    if (!signature) {
        if (ALLOW_UNSIGNED) return null;
        return deny(401, 'Missing request signature');
    }

    // A signature with no freshness bound is replayable forever.
    if (timestamp) {
        const parsed = Number(timestamp);
        const millis = Number.isFinite(parsed)
            ? (parsed > 1e12 ? parsed : parsed * 1000)
            : Date.parse(timestamp);

        if (!Number.isFinite(millis)) {
            return deny(401, 'Invalid request timestamp');
        }
        if (Math.abs(Date.now() - millis) > SIGNATURE_MAX_AGE_MS) {
            return deny(401, 'Request timestamp is outside the accepted window');
        }
    } else if (!ALLOW_UNSIGNED) {
        return deny(401, 'Missing request timestamp');
    }

    const expected = createHmac('sha256', WEBHOOK_SIGNING_SECRET)
        .update(timestamp ? `${timestamp}.${rawBody}` : rawBody)
        .digest('hex');

    // Accept a bare-body signature too: providers differ on whether the timestamp
    // is part of the signed payload.
    const expectedBodyOnly = createHmac('sha256', WEBHOOK_SIGNING_SECRET)
        .update(rawBody)
        .digest('hex');

    const normalized = signature.trim().replace(/^sha256=/i, '').toLowerCase();
    if (!secureEquals(normalized, expected) && !secureEquals(normalized, expectedBodyOnly)) {
        return deny(401, 'Invalid request signature');
    }

    return null;
}


const ack = (extra: Record<string, unknown>) =>
    new Response(JSON.stringify({ success: true, ...extra }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders });
    }
    if (req.method !== 'POST') {
        return new Response(
            JSON.stringify({ error: 'Only POST is supported' }),
            { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }

    try {
        // The HMAC must be computed over the exact bytes received.
        const rawBody = await req.text();
        const denied = authenticateRequest(req, rawBody);
        if (denied) return denied;

        let payload: Record<string, unknown>;
        try {
            payload = JSON.parse(rawBody || '{}');
        } catch {
            return new Response(
                JSON.stringify({ error: 'Malformed JSON body' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        const event = parseInbound(payload);
        if ('ignore' in event) return ack({ ignored: event.ignore });
        const msg = event.message;

        // Field names and kind only: the body carries a phone number and message text.
        console.log('[whatsapp-webhook] received', {
            kind: msg.kind,
            phone: msg.phone ? maskPhone(msg.phone) : 'absent',
            hasMessageId: !!msg.messageId,
            hasMediaUrl: !!msg.media?.url,
            // Field names and types only, never values.
            shape: payloadShape(payload),
        });
        if (!msg.phone) return ack({ ignored: 'no sender' });

        const admin = createClient(supabaseUrl, supabaseServiceKey);

        // Replay guard: the provider message id is unique per inbound message.
        if (msg.messageId) {
            const { data: seen } = await admin
                .from('whatsapp_messages')
                .select('id')
                .eq('authkey_message_id', msg.messageId)
                .eq('direction', 'inbound')
                .maybeSingle();
            if (seen) return ack({ duplicate: true });
        }

        const { data: stored, error: storeError } = await admin
            .from('whatsapp_messages')
            .insert({
                phone_number: msg.phone,
                direction: 'inbound',
                message_type: msg.kind === 'image' || msg.kind === 'audio' ? 'media' : 'text',
                content: msg.kind === 'button' ? `[button] ${msg.text}` : msg.text || `[${msg.kind}]`,
                ai_intent: msg.kind,
                language: detectLanguage(msg.text),
                status: 'pending',
                authkey_message_id: msg.messageId,
            })
            .select('id')
            .single();
        if (storeError) {
            // A unique violation means a concurrent duplicate won the race.
            if ((storeError as { code?: string }).code === '23505') return ack({ duplicate: true });
            console.error('[whatsapp-webhook] error storing message', { code: (storeError as { code?: string }).code });
        }

        const work = processMessage(admin, msg, stored?.id ?? null).catch((error) =>
            console.error('[whatsapp-webhook] processing failed', String(error).slice(0, 300))
        );
        // Answer the provider now; Dai can take 10-40 seconds.
        const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
        if (runtime?.waitUntil) runtime.waitUntil(work);
        else await work;
        return ack({ accepted: true });
    } catch (error) {
        console.error('Webhook error:', error);
        return new Response(
            JSON.stringify({ error: 'Internal server error' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }
});

// ---------------------------------------------------------------------------

interface ProfileRow {
    id: string;
    role: string | null;
    phone_number: string | null;
    language: string | null;
    latitude: number | null;
    longitude: number | null;
    location_address: string | null;
    business_details: Record<string, unknown> | null;
}

async function processMessage(admin: SupabaseClient, msg: InboundMessage, storedId: string | null): Promise<void> {
    const phone = msg.phone as string;
    const { data: profiles } = await admin
        .from('profiles')
        .select('id, role, phone_number, language, latitude, longitude, location_address, business_details')
        .eq('phone_number', phone)
        .limit(1);
    const profile = (profiles?.[0] ?? null) as ProfileRow | null;
    const isSeller = SELLER_ROLES.includes(String(profile?.role ?? '').toLowerCase());
    if (storedId && profile) {
        await admin.from('whatsapp_messages').update({ related_user_id: profile.id }).eq('id', storedId);
    }

    await ensureConversation(admin, phone, profile?.id ?? null, profile ? (isSeller ? 'seller' : 'retailer') : null);
    const token = crypto.randomUUID();
    const locked = await acquireLock(admin, phone, token);
    if (!locked) console.warn('[whatsapp-webhook] lock wait timed out', { phone: maskPhone(phone) });

    try {
        const state = await loadState(admin, phone);
        const nowIso = new Date().toISOString();
        // Any message from them opens WhatsApp's 24-hour reply window.
        state.lastInboundAt = nowIso;
        const replies: OutMessage[] = [];
        const sendAll = async (userId: string | null) => {
            for (const r of replies) {
                await send(admin, phone, r, userId, storedId);
                if (r.buttons?.length) rememberButtons(state, r.buttons);
            }
        };

        if (!profile) {
            if (!state.unknownReplyAt || Date.now() - Date.parse(state.unknownReplyAt) > 24 * 3600_000) {
                replies.push({ text: tr(detectLanguage(msg.text), 'unknownSender', { link: PLAY_STORE_LINK }) });
                state.unknownReplyAt = nowIso;
            }
            await sendAll(null);
            await finish(admin, phone, state, storedId, replies, 'unknown_sender');
            return;
        }

        const lang = asLang(profile.language);
        const bd = (profile.business_details ?? {}) as { shopName?: string; ownerName?: string; address?: string };
        const user: DaiUser = {
            id: profile.id,
            role: isSeller ? 'seller' : 'retailer',
            phone,
            name: bd.shopName || bd.ownerName || (isSeller ? 'Seller' : 'Shop'),
            ownerName: bd.ownerName ?? '',
            lat: profile.latitude != null && Number(profile.latitude) !== 0 ? Number(profile.latitude) : null,
            lng: profile.longitude != null && Number(profile.longitude) !== 0 ? Number(profile.longitude) : null,
            address: profile.location_address ?? bd.address ?? '',
        };
        if (isSeller) {
            const { data: sd } = await admin.from('seller_details').select('business_name').eq('user_id', profile.id).maybeSingle();
            if (sd?.business_name) user.name = sd.business_name;
        }

        // STOP / START (WhatsApp requires honouring opt-outs).
        const plain = msg.kind === 'text' ? msg.text.trim().toLowerCase() : '';
        if (/^(stop|stop all|unsubscribe)$/.test(plain) || /^(start|subscribe)$/.test(plain)) {
            const enabled = /^(start|subscribe)$/.test(plain);
            const { error } = await admin
                .from('user_notification_settings')
                .upsert({ user_id: profile.id, whatsapp_enabled: enabled, updated_at: nowIso }, { onConflict: 'user_id' });
            if (error) console.error('[whatsapp-webhook] opt-out update failed', { code: error.code });
            replies.push({ text: tr(lang, enabled ? 'started' : 'stopped') });
            state.history.push({ r: 'u', t: msg.text, at: nowIso }, { r: 'a', t: replies[0].text, at: nowIso });
            await sendAll(profile.id);
            await finish(admin, phone, state, storedId, replies, enabled ? 'opt_in' : 'opt_out');
            return;
        }

        // Some providers deliver a button tap as plain text with the button's title.
        if (msg.kind === 'text') {
            const tapped = matchButtonTitle(state, msg.text);
            if (tapped) {
                msg.kind = 'button';
                msg.buttonId = tapped;
                console.log('[whatsapp-webhook] text matched a sent button', { action: tapped.split(':').slice(0, 2).join(':') });
            }
        }

        // Button taps that act (Place order, Accept, Reject) never go through the AI.
        let text = msg.text;
        if (msg.kind === 'button') {
            const action = parseButtonId(msg.buttonId);
            if (action && action.kind !== 'change') {
                const after: Array<() => Promise<void>> = [];
                const out = await handleButton({ admin, provider, user, lang, state, after }, action);
                replies.push(...(out ?? []));
                state.history.push(
                    { r: 'u', t: `[tapped "${msg.text || action.kind}"]`, at: nowIso },
                    { r: 'a', t: replies.map((r) => r.text).join('\n\n') || '-', at: nowIso },
                );
                await sendAll(profile.id);
                for (const task of after) await task();
                await finish(admin, phone, state, storedId, replies, `button_${action.kind}`);
                return;
            }
            // "Change", or a button we don't recognise: let Dai handle it as text.
            text = action?.kind === 'change' ? `${msg.text} (I want to change my cart)` : msg.text;
        }

        if (!DAI_ENABLED) {
            replies.push({ text: tr(lang, 'unsupported') });
            await sendAll(profile.id);
            await finish(admin, phone, state, storedId, replies, 'dai_off');
            return;
        }

        // Unsupported kinds get a fixed reply, with no AI cost.
        if (msg.kind === 'unsupported') {
            replies.push({ text: tr(lang, 'unsupported') });
            await sendAll(profile.id);
            await finish(admin, phone, state, storedId, replies, 'unsupported');
            return;
        }
        if (msg.kind === 'audio' && !transcriptionEnabled) {
            replies.push({ text: tr(lang, 'cantListen') });
            await sendAll(profile.id);
            await finish(admin, phone, state, storedId, replies, 'audio_off');
            return;
        }

        // Per-account limit on AI turns (default 30 per hour, see ai_rate_limit_config).
        const { data: rl, error: rlError } = await admin.rpc('consume_ai_rate_limit', {
            p_user_id: profile.id, p_function: AI_RATE_LIMIT_NAME, p_cost: 1,
        });
        if (rlError || rl?.allowed === false) {
            if (rlError) console.error('[whatsapp-webhook] rate limit check failed', { code: rlError.code });
            const noticeDue = !state.rateNoticeAt || Date.now() - Date.parse(state.rateNoticeAt) > 30 * 60_000;
            if (rlError) replies.push({ text: tr(lang, 'aiFailed') });
            else if (noticeDue) {
                const minutes = Math.max(1, Math.ceil(Number(rl?.retry_after_seconds ?? 600) / 60));
                replies.push({ text: tr(lang, 'rateLimited', { minutes, support: SUPPORT_DISPLAY }) });
                state.rateNoticeAt = nowIso;
            }
            await sendAll(profile.id);
            await finish(admin, phone, state, storedId, replies, 'rate_limited');
            return;
        }

        // Build Dai's input.
        const input: DaiInput = { text };
        let historyText = text;
        if (msg.kind === 'image') {
            const image = await loadImage(msg.media?.urls ?? (msg.media?.url ? [msg.media.url] : []));
            if (!image) {
                replies.push({ text: tr(lang, 'cantOpenMedia') });
                await sendAll(profile.id);
                await finish(admin, phone, state, storedId, replies, 'image_unreadable');
                return;
            }
            input.image = image;
            input.text = msg.text ? `(photo) ${msg.text}` : '(photo of my list: please read it and help me order these items)';
            historyText = `[sent a photo${msg.text ? `: ${msg.text}` : ''}]`;
        } else if (msg.kind === 'audio') {
            const transcript = await transcribe(msg.media?.urls ?? (msg.media?.url ? [msg.media.url] : []), lang);
            if (!transcript) {
                replies.push({ text: tr(lang, 'voiceFailed') });
                await sendAll(profile.id);
                await finish(admin, phone, state, storedId, replies, 'audio_unreadable');
                return;
            }
            input.text = `(voice note, automatic transcript) ${transcript}`;
            historyText = `[voice note] ${transcript}`;
        }

        const ctx: ToolContext = { admin, user, lang, state, extra: [], handoff: null, toolsUsed: [] };
        let reply = '';
        try {
            reply = await runDai(ctx, input);
        } catch (error) {
            console.error('[whatsapp-webhook] Dai failed', String(error).slice(0, 300));
            reply = tr(lang, 'aiFailed');
        }
        if (ctx.handoff) {
            const ok = await requestHandoff(admin, provider, user, state, ctx.handoff);
            if (!reply) reply = ok ? tr(lang, 'handoff') : tr(lang, 'aiFailed');
        }
        if (reply) replies.push({ text: reply });
        replies.push(...ctx.extra);
        if (replies.length === 0) replies.push({ text: tr(lang, 'aiFailed') });

        state.history.push(
            { r: 'u', t: historyText, at: nowIso },
            { r: 'a', t: replies.map((r) => r.text).join('\n\n'), at: nowIso },
        );
        await sendAll(profile.id);
        await finish(admin, phone, state, storedId, replies, 'dai', ctx.toolsUsed);
    } finally {
        if (locked) await releaseLock(admin, phone, token);
    }
}

async function send(admin: SupabaseClient, phone: string, message: OutMessage, userId: string | null, parentId: string | null) {
    let result = message.buttons?.length
        ? await provider.sendButtons(phone, message.text, message.buttons, message.footer)
        : await provider.sendText(phone, message.text);
    if (!result.ok && message.buttons?.length) {
        // Buttons refused: still show the content.
        console.warn('[whatsapp-webhook] buttons refused, sending text', { error: result.error });
        result = await provider.sendText(phone, [message.text, message.footer].filter(Boolean).join('\n\n'));
    }
    console.log('[whatsapp-webhook] reply dispatched', { provider: provider.name, ok: result.ok, error: result.ok ? undefined : result.error });
    await admin.from('whatsapp_messages').insert({
        phone_number: phone,
        direction: 'outbound',
        message_type: 'ai_response',
        content: message.buttons?.length
            ? `${message.text}\n[buttons: ${message.buttons.map((b) => b.title).join(' | ')}]`
            : message.text,
        related_user_id: userId,
        parent_message_id: parentId,
        status: result.ok ? 'sent' : 'failed',
        error_message: result.ok ? null : String(result.error ?? '').slice(0, 300),
        authkey_message_id: result.providerMessageId ?? null,
    }).then(undefined, () => {});
}

async function finish(
    admin: SupabaseClient,
    phone: string,
    state: ConversationState,
    storedId: string | null,
    replies: OutMessage[],
    intent: string,
    tools: string[] = [],
) {
    await saveState(admin, phone, state, {
        last_message_at: new Date().toISOString(),
        last_message_direction: replies.length > 0 ? 'outbound' : 'inbound',
    });
    if (storedId) {
        await admin.from('whatsapp_messages').update({
            status: 'processed',
            processed_at: new Date().toISOString(),
            ai_intent: intent,
            ai_response: replies.map((r) => r.text).join('\n\n').slice(0, 4000) || null,
            ai_tool_calls: tools.length > 0 ? tools : null,
        }).eq('id', storedId);
    }
}
