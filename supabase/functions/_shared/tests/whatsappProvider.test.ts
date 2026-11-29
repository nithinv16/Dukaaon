// Run: copy supabase/functions to a temp dir with {"nodeModulesDir":"auto"} deno.json, then
//   npx -y deno@2 test --allow-env _shared/tests/whatsappProvider.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { getWhatsAppProvider, msg91Components, parseMsg91Response, toMobile10 } from "../whatsappProvider.ts";

Deno.test("phone numbers reduce to 10 digits", () => {
  assertEquals(toMobile10("919876543210"), "9876543210");
  assertEquals(toMobile10("+91 98765 43210"), "9876543210");
  assertEquals(toMobile10("09876543210"), "9876543210");
  assertEquals(toMobile10("9187654321"), "9187654321"); // a real number starting 91 keeps its digits
  assertEquals(toMobile10("12345"), null);
});

Deno.test("template values become MSG91 body components, cleaned", () => {
  assertEquals(msg91Components(["ORD1", "N Stores\nKannampally", ""]), {
    body_1: { type: "text", value: "ORD1" },
    body_2: { type: "text", value: "N Stores Kannampally" },
    body_3: { type: "text", value: "-" },
  });
});

Deno.test("MSG91 responses: success and failure", () => {
  assertEquals(parseMsg91Response(200, '{"status":"success","hasError":false,"request_id":"abc"}').ok, true);
  assertEquals(parseMsg91Response(200, '{"status":"success","hasError":false,"request_id":"abc"}').providerMessageId, "abc");
  const fail = parseMsg91Response(200, '{"status":"fail","hasError":true,"errors":"Template not found"}');
  assertEquals(fail.ok, false);
  assertEquals(fail.error, "Template not found");
  assertEquals(parseMsg91Response(401, "Unauthorized").ok, false);
});

Deno.test("MSG91 template send builds the documented request", async () => {
  const env = new Map([["MSG91_AUTH_KEY", "k"], ["MSG91_WHATSAPP_NUMBER", "+91 80896 68552"]]);
  const provider = getWhatsAppProvider({ get: (n) => env.get(n) });
  let seen: { url: string; headers: Record<string, string>; body: any } | null = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
    return new Response('{"status":"success","hasError":false,"request_id":"r1"}', { status: 200 });
  }) as typeof fetch;
  try {
    const missing = await provider.sendTemplate("9876543210", { authkey_template_id: "38292" }, ["x"]);
    assertEquals(missing.ok, false); // no msg91_template_name on the row
    const r = await provider.sendTemplate(
      "9876543210",
      { msg91_template_name: "new_order_received", msg91_template_language: "en" },
      ["ORD1", "N Stores"]
    );
    assertEquals(r.ok, true);
    assertEquals(seen!.url, "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/");
    assertEquals(seen!.headers.authkey, "k");
    assertEquals(seen!.body.integrated_number, "918089668552");
    assertEquals(seen!.body.payload.template.name, "new_order_received");
    assertEquals(seen!.body.payload.template.to_and_components[0].to, ["919876543210"]);
    assertEquals(seen!.body.payload.template.to_and_components[0].components.body_2.value, "N Stores");
  } finally {
    globalThis.fetch = realFetch;
  }
});
