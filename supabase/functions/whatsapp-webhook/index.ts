// Supabase Edge Function: WhatsApp Webhook Handler
// Receives incoming WhatsApp messages from the provider (MSG91 Webhook (New);
// legacy AuthKey payloads still parse) and processes them.
//
// SECURITY CONTRACT
// ----------------
// This endpoint runs with `verify_jwt = false` because Authkey does not present a
// Supabase JWT, and it holds the service-role key so it can act on orders. That
// combination means the ONLY thing standing between the public internet and
// privileged order mutation is the checks in this file. Previously there were
// none: anyone who knew the URL could post a body claiming to be any seller's
// phone number and move that seller's most recent order.
//
// Every request must now satisfy, in order:
//   1. A shared secret, compared in constant time. Absent config = fail closed.
//   2. An optional HMAC over the raw body plus a freshness window, when a signing
//      secret is configured.
//   3. Deduplication on the provider message id, so a captured request cannot be
//      replayed to repeat a state change.
//   4. The sender must resolve to a real profile, and the profile's role must be
//      allowed to issue the command (seller commands require a seller).
//   5. The targeted order must belong to that sender and already be in the exact
//      status the transition expects.
//
// Configure in Supabase secrets:
//   WHATSAPP_WEBHOOK_SECRET          required; shared with the Authkey webhook config
//   WHATSAPP_WEBHOOK_SIGNING_SECRET  optional; enables HMAC verification
//   WHATSAPP_WEBHOOK_ALLOW_UNSIGNED  optional; 'true' keeps accepting unsigned bodies
//                                    while a signing secret is being rolled out
//
// Authkey can pass the secret either as a header (`x-webhook-secret`) or, if only
// a URL can be configured, as `?token=` on the webhook URL.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getWhatsAppProvider, toMobile10 } from '../_shared/whatsappProvider.ts';

// CORS headers for the webhook
const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret, x-authkey-signature, x-authkey-timestamp',
};

// Initialize Supabase client
const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const provider = getWhatsAppProvider();

// Authentication configuration
const WEBHOOK_SECRET = Deno.env.get('WHATSAPP_WEBHOOK_SECRET') ?? '';
const WEBHOOK_SIGNING_SECRET = Deno.env.get('WHATSAPP_WEBHOOK_SIGNING_SECRET') ?? '';
const ALLOW_UNSIGNED = Deno.env.get('WHATSAPP_WEBHOOK_ALLOW_UNSIGNED') === 'true';

// How far out of date a signed request may be before it is treated as a replay.
const SIGNATURE_MAX_AGE_MS = 5 * 60 * 1000;

// Roles permitted to act on the supply side of an order.
const SELLER_ROLES = ['wholesaler', 'manufacturer', 'seller'];

// Commands that change order state. These require a seller role and a matching
// order; everything else is read-only or conversational.
const SELLER_MUTATING_INTENTS = [
    'confirm_order',
    'reject_order',
    'ready_for_pickup',
    'delay_delivery',
    'out_of_stock',
];

// Seller command patterns
const COMMAND_PATTERNS = {
    CONFIRM: /^(confirm|yes|ok|accept|हाँ|ठीक है|स्वीकार|✅)$/i,
    REJECT: /^(reject|no|cancel|decline|नहीं|रद्द|अस्वीकार|❌)(\s+(.+))?$/i,
    READY: /^(ready|prepared|तैयार|पैक हो गया)$/i,
    DELAY: /^(delay|late|देरी)(\s+(\d+)\s*(min|hour|hr|घंटे|मिनट)?)?$/i,
    OUT_OF_STOCK: /^(out of stock|oos|not available|stock out|उपलब्ध नहीं)(\s+(.+))?$/i,
    TRACK: /^(track|status|where|order status|कहाँ है|स्थिति)(\s+(.+))?$/i,
    REORDER: /^(reorder|repeat|same order|फिर से ऑर्डर)$/i,
    HELP: /^(help|commands|सहायता|मदद|\?)$/i,
    PAY: /^(pay|payment|भुगतान)$/i,
};

// Intent types
type MessageIntent =
    | 'confirm_order'
    | 'reject_order'
    | 'ready_for_pickup'
    | 'delay_delivery'
    | 'out_of_stock'
    | 'track_order'
    | 'reorder'
    | 'help'
    | 'payment'
    | 'ai_query' // For natural language queries
    | 'unknown';

interface ParsedMessage {
    intent: MessageIntent;
    confidence: number;
    orderNumber?: string;
    reason?: string;
    items?: string[];
    delayMinutes?: number;
}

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

// Parse incoming message to determine intent
function parseMessage(content: string): ParsedMessage {
    const trimmed = content.trim().toLowerCase();

    // Check for confirm
    if (COMMAND_PATTERNS.CONFIRM.test(trimmed)) {
        return { intent: 'confirm_order', confidence: 0.95 };
    }

    // Check for reject
    const rejectMatch = trimmed.match(COMMAND_PATTERNS.REJECT);
    if (rejectMatch) {
        return {
            intent: 'reject_order',
            confidence: 0.95,
            reason: rejectMatch[3] || 'No reason provided'
        };
    }

    // Check for ready
    if (COMMAND_PATTERNS.READY.test(trimmed)) {
        return { intent: 'ready_for_pickup', confidence: 0.95 };
    }

    // Check for delay
    const delayMatch = trimmed.match(COMMAND_PATTERNS.DELAY);
    if (delayMatch) {
        let minutes = 30; // Default 30 minutes
        if (delayMatch[3]) {
            const value = parseInt(delayMatch[3]);
            const unit = delayMatch[4];
            if (unit && (unit.includes('hour') || unit.includes('hr') || unit.includes('घंटे'))) {
                minutes = value * 60;
            } else {
                minutes = value;
            }
        }
        return {
            intent: 'delay_delivery',
            confidence: 0.9,
            delayMinutes: minutes
        };
    }

    // Check for out of stock
    const oosMatch = trimmed.match(COMMAND_PATTERNS.OUT_OF_STOCK);
    if (oosMatch) {
        return {
            intent: 'out_of_stock',
            confidence: 0.9,
            items: oosMatch[3] ? oosMatch[3].split(',').map(s => s.trim()) : []
        };
    }

    // Check for track
    const trackMatch = trimmed.match(COMMAND_PATTERNS.TRACK);
    if (trackMatch) {
        return {
            intent: 'track_order',
            confidence: 0.9,
            orderNumber: trackMatch[3]
        };
    }

    // Check for reorder
    if (COMMAND_PATTERNS.REORDER.test(trimmed)) {
        return { intent: 'reorder', confidence: 0.9 };
    }

    // Check for help
    if (COMMAND_PATTERNS.HELP.test(trimmed)) {
        return { intent: 'help', confidence: 0.95 };
    }

    // Check for payment
    if (COMMAND_PATTERNS.PAY.test(trimmed)) {
        return { intent: 'payment', confidence: 0.9 };
    }

    // If no pattern matches, it's likely a natural language query for AI
    // Check if it looks like a question or order
    if (trimmed.length > 5) {
        return { intent: 'ai_query', confidence: 0.7 };
    }

    return { intent: 'unknown', confidence: 0.5 };
}

// Get help message
function getHelpMessage(language: string = 'en'): string {
    if (language === 'hi') {
        return `🤖 *DukaaOn सहायता*

*विक्रेता कमांड:*
• CONFIRM - ऑर्डर स्वीकार करें
• REJECT [कारण] - ऑर्डर अस्वीकार करें
• READY - ऑर्डर तैयार
• DELAY [समय] - देरी की सूचना

*खरीदार कमांड:*
• TRACK - ऑर्डर स्थिति देखें
• REORDER - पिछला ऑर्डर दोहराएं
• PAY - भुगतान विकल्प

या कोई भी सवाल पूछें!`;
    }

    return `🤖 *DukaaOn Help*

*Seller Commands:*
• CONFIRM - Accept order
• REJECT [reason] - Decline order
• READY - Order is ready
• DELAY [time] - Notify delay

*Buyer Commands:*
• TRACK - Check order status
• REORDER - Repeat last order
• PAY - Payment options

Or ask any question in natural language!`;
}

// Main handler
serve(async (req: Request) => {
    // Handle CORS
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
        // Read the body as text first: an HMAC must be computed over the exact
        // bytes received, not over a re-serialized object.
        const rawBody = await req.text();

        const denied = authenticateRequest(req, rawBody);
        if (denied) return denied;

        const supabase = createClient(supabaseUrl, supabaseServiceKey);

        let payload: any;
        try {
            payload = JSON.parse(rawBody || '{}');
        } catch {
            return new Response(
                JSON.stringify({ error: 'Malformed JSON body' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        // MSG91 "Webhook (New)" sends one JSON event per message. direction "0" is
        // a customer's message to us; direction "1" is a report about a message we
        // sent (sent/delivered/read/failed), which needs no action here.
        // MSG91 pauses a webhook that answers 4xx, so events we ignore get 200.
        // The legacy AuthKey fields (mobile/message/msgid) are still accepted.
        const ack = (extra: Record<string, unknown>) =>
            new Response(JSON.stringify({ success: true, ...extra }), {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            });
        if (String(payload.direction ?? '') === '1') {
            return ack({ ignored: 'outbound report' });
        }
        let msg91Text = '';
        if (typeof payload.text === 'string' && payload.text) {
            msg91Text = payload.text;
        } else if (typeof payload.content === 'string' && payload.content.startsWith('{')) {
            try { msg91Text = JSON.parse(payload.content)?.text ?? ''; } catch { /* not JSON */ }
        } else if (typeof payload.button === 'string' && payload.button.startsWith('{')) {
            try { msg91Text = JSON.parse(payload.button)?.text ?? ''; } catch { /* not JSON */ }
        }
        // Profiles store bare 10-digit numbers; MSG91 sends 91XXXXXXXXXX.
        const phoneNumber = toMobile10(payload.customerNumber ?? payload.mobile ?? payload.from ?? payload.phone);
        const messageContent = msg91Text || payload.message || (typeof payload.content === 'string' && !payload.content.startsWith('{') ? payload.content : '') || '';
        const messageId = payload.uuid || payload.msgid || payload.message_id;

        // Log shape, not content: the body carries a customer's phone number and
        // message text.
        console.log('[whatsapp-webhook] received', {
            phone: phoneNumber ? maskPhone(phoneNumber) : 'absent',
            hasContent: !!messageContent,
            hasMessageId: !!messageId,
        });

        if (!phoneNumber || !messageContent) {
            // Media, reactions, location etc.: nothing to answer automatically.
            return ack({ ignored: 'no text message' });
        }

        // Replay guard. A shared secret proves who sent the request but not that it
        // is new, so an intercepted request could otherwise be resent to repeat a
        // state change. The provider message id is unique per inbound message.
        if (messageId) {
            const { data: seen } = await supabase
                .from('whatsapp_messages')
                .select('id')
                .eq('authkey_message_id', messageId)
                .eq('direction', 'inbound')
                .maybeSingle();

            if (seen) {
                console.log('[whatsapp-webhook] duplicate message ignored', {
                    phone: maskPhone(phoneNumber),
                });
                return new Response(
                    JSON.stringify({ success: true, duplicate: true }),
                    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }
        }

        // Look up user by phone number
        const { data: userProfile } = await supabase
            .from('profiles')
            .select('id, role, business_details, phone_number')
            .eq('phone_number', phoneNumber)
            .single();

        // Parse the message intent
        const parsedMessage = parseMessage(messageContent);

        // Store the incoming message
        const { data: storedMessage, error: storeError } = await supabase
            .from('whatsapp_messages')
            .insert({
                phone_number: phoneNumber,
                direction: 'inbound',
                message_type: 'text',
                content: messageContent,
                related_user_id: userProfile?.id,
                ai_intent: parsedMessage.intent,
                ai_confidence: parsedMessage.confidence,
                language: detectLanguage(messageContent),
                status: 'pending',
                authkey_message_id: messageId,
            })
            .select()
            .single();

        if (storeError) {
            // A unique-violation here means a concurrent duplicate won the race.
            if ((storeError as any).code === '23505') {
                return new Response(
                    JSON.stringify({ success: true, duplicate: true }),
                    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                );
            }
            console.error('[whatsapp-webhook] error storing message', {
                code: (storeError as any).code,
            });
        }

        // An unrecognised number gets help text and nothing else. It must never
        // reach an order mutation, because the phone number in the body is the only
        // claim of identity this endpoint has.
        if (!userProfile) {
            const reply = getHelpMessage(detectLanguage(messageContent));
            await sendWhatsAppResponse(phoneNumber, reply);
            return new Response(
                JSON.stringify({ success: true, intent: 'unknown_sender' }),
                { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        const role = String(userProfile.role ?? '').toLowerCase();
        const isSeller = SELLER_ROLES.includes(role);

        // Role gate: a retailer account must not be able to confirm or reject
        // orders, whatever it types.
        if (SELLER_MUTATING_INTENTS.includes(parsedMessage.intent) && !isSeller) {
            const reply = '❌ These commands are only available to seller accounts.';
            await sendWhatsAppResponse(phoneNumber, reply);
            if (storedMessage) {
                await supabase
                    .from('whatsapp_messages')
                    .update({ status: 'processed', processed_at: new Date().toISOString(), ai_response: reply })
                    .eq('id', storedMessage.id);
            }
            return new Response(
                JSON.stringify({ success: true, intent: parsedMessage.intent, rejected: 'role' }),
                { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }

        // Get conversation context
        const { data: conversation } = await supabase
            .from('whatsapp_conversations')
            .select('*')
            .eq('phone_number', phoneNumber)
            .single();

        // Process based on intent
        let responseMessage = '';
        let shouldUseAI = false;

        switch (parsedMessage.intent) {
            case 'confirm_order':
                responseMessage = await handleOrderConfirmation(
                    supabase,
                    phoneNumber,
                    userProfile,
                    conversation
                );
                break;

            case 'reject_order':
                responseMessage = await handleOrderRejection(
                    supabase,
                    phoneNumber,
                    userProfile,
                    parsedMessage.reason || 'No reason provided',
                    conversation
                );
                break;

            case 'ready_for_pickup':
                responseMessage = await handleOrderReady(
                    supabase,
                    phoneNumber,
                    userProfile,
                    conversation
                );
                break;

            case 'delay_delivery':
                responseMessage = await handleDeliveryDelay(
                    supabase,
                    phoneNumber,
                    userProfile,
                    parsedMessage.delayMinutes || 30,
                    conversation
                );
                break;

            case 'out_of_stock':
                responseMessage = await handleOutOfStock(
                    supabase,
                    phoneNumber,
                    userProfile,
                    parsedMessage.items || [],
                    conversation
                );
                break;

            case 'track_order':
                responseMessage = await handleTrackOrder(
                    supabase,
                    phoneNumber,
                    userProfile,
                    parsedMessage.orderNumber
                );
                break;

            case 'help':
                responseMessage = getHelpMessage(detectLanguage(messageContent));
                break;

            case 'ai_query':
                shouldUseAI = true;
                // AI processing will be handled separately
                responseMessage = 'Processing your request...';
                break;

            default:
                responseMessage = getHelpMessage(detectLanguage(messageContent));
        }

        // If AI processing is needed, call the AI endpoint
        if (shouldUseAI && userProfile) {
            try {
                const aiResponse = await processWithAI(
                    messageContent,
                    userProfile.id,
                    conversation?.context || {}
                );
                responseMessage = aiResponse;
            } catch (aiError) {
                console.error('AI processing error:', aiError);
                responseMessage = 'Sorry, I could not process your request. Please try again or type HELP for available commands.';
            }
        }

        // Send response via Authkey
        if (responseMessage) {
            await sendWhatsAppResponse(phoneNumber, responseMessage);

            // Store outbound message
            await supabase
                .from('whatsapp_messages')
                .insert({
                    phone_number: phoneNumber,
                    direction: 'outbound',
                    message_type: parsedMessage.intent === 'ai_query' ? 'ai_response' : 'text',
                    content: responseMessage,
                    related_user_id: userProfile?.id,
                    parent_message_id: storedMessage?.id,
                    status: 'sent',
                });
        }

        // Update message status to processed
        if (storedMessage) {
            await supabase
                .from('whatsapp_messages')
                .update({
                    status: 'processed',
                    processed_at: new Date().toISOString(),
                    ai_response: responseMessage,
                })
                .eq('id', storedMessage.id);
        }

        return new Response(
            JSON.stringify({
                success: true,
                intent: parsedMessage.intent,
                response_sent: !!responseMessage
            }),
            {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' }
            }
        );

    } catch (error) {
        console.error('Webhook error:', error);
        return new Response(
            JSON.stringify({ error: 'Internal server error' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }
});

// Helper function to detect language
function detectLanguage(text: string): string {
    // Simple detection based on character ranges
    const hindiPattern = /[\u0900-\u097F]/;
    const kannadaPattern = /[\u0C80-\u0CFF]/;
    const tamilPattern = /[\u0B80-\u0BFF]/;
    const teluguPattern = /[\u0C00-\u0C7F]/;

    if (hindiPattern.test(text)) return 'hi';
    if (kannadaPattern.test(text)) return 'kn';
    if (tamilPattern.test(text)) return 'ta';
    if (teluguPattern.test(text)) return 'te';

    return 'en';
}

/**
 * Resolve the order a seller command applies to.
 *
 * Always scoped to `seller_id = <the resolved profile>` and to the exact status
 * the transition expects, so a command can only ever move an order that this
 * seller owns and that is genuinely in the right state. An explicit order number
 * is honoured when the seller supplies one.
 */
async function findSellerOrder(
    supabase: any,
    sellerId: string,
    statuses: string[],
    orderNumber?: string
): Promise<any | null> {
    if (!sellerId) return null;

    let query = supabase
        .from('orders')
        .select('id, order_number, user_id, total_amount, items, status, estimated_delivery')
        .eq('seller_id', sellerId)
        .in('status', statuses)
        .order('created_at', { ascending: false })
        .limit(1);

    if (orderNumber) {
        query = query.eq('order_number', orderNumber);
    }

    const { data } = await query.maybeSingle();
    return data ?? null;
}

// Handler functions for different intents
async function handleOrderConfirmation(
    supabase: any,
    phoneNumber: string,
    userProfile: any,
    conversation: any
): Promise<string> {
    const pendingOrder = await findSellerOrder(supabase, userProfile?.id, ['pending']);

    if (!pendingOrder) {
        return '❌ No pending orders found to confirm. If you have a specific order number, please share it.';
    }

    // Update order status. Re-asserting seller_id and status makes this a
    // compare-and-set: a concurrent change means zero rows and no false success.
    const { data: updated, error: updateError } = await supabase
        .from('orders')
        .update({
            status: 'confirmed',
            confirmed_at: new Date().toISOString()
        })
        .eq('id', pendingOrder.id)
        .eq('seller_id', userProfile.id)
        .eq('status', 'pending')
        .select('id');

    if (updateError || !updated || updated.length === 0) {
        console.error('[whatsapp-webhook] confirm failed', { code: (updateError as any)?.code });
        return '❌ Could not confirm order. Please try again or use the app.';
    }

    // Store the response action
    await supabase
        .from('whatsapp_order_responses')
        .insert({
            order_id: pendingOrder.id,
            seller_id: userProfile.id,
            phone_number: phoneNumber,
            action: 'confirm',
            processed: true,
            processed_at: new Date().toISOString()
        });

    // TODO: Send notification to retailer

    return `✅ Order #${pendingOrder.order_number} confirmed!\n\nThe customer will be notified. Please prepare the order for delivery.`;
}

async function handleOrderRejection(
    supabase: any,
    phoneNumber: string,
    userProfile: any,
    reason: string,
    conversation: any
): Promise<string> {
    const pendingOrder = await findSellerOrder(supabase, userProfile?.id, ['pending']);

    if (!pendingOrder) {
        return '❌ No pending orders found to reject.';
    }

    const { data: updated, error: updateError } = await supabase
        .from('orders')
        .update({
            status: 'rejected',
            rejection_reason: reason,
            rejected_at: new Date().toISOString()
        })
        .eq('id', pendingOrder.id)
        .eq('seller_id', userProfile.id)
        .eq('status', 'pending')
        .select('id');

    if (updateError || !updated || updated.length === 0) {
        return '❌ Could not reject order. Please try again.';
    }

    await supabase
        .from('whatsapp_order_responses')
        .insert({
            order_id: pendingOrder.id,
            seller_id: userProfile.id,
            phone_number: phoneNumber,
            action: 'reject',
            reason: reason,
            processed: true,
            processed_at: new Date().toISOString()
        });

    return `❌ Order #${pendingOrder.order_number} rejected.\nReason: ${reason}\n\nThe customer will be notified.`;
}

async function handleOrderReady(
    supabase: any,
    phoneNumber: string,
    userProfile: any,
    conversation: any
): Promise<string> {
    const confirmedOrder = await findSellerOrder(supabase, userProfile?.id, ['confirmed']);

    if (!confirmedOrder) {
        return '❌ No confirmed orders found to mark as ready.';
    }

    const { data: updated } = await supabase
        .from('orders')
        .update({
            status: 'ready_for_pickup',
            ready_at: new Date().toISOString()
        })
        .eq('id', confirmedOrder.id)
        .eq('seller_id', userProfile.id)
        .eq('status', 'confirmed')
        .select('id');

    if (!updated || updated.length === 0) {
        return '❌ Could not update the order. Please try again or use the app.';
    }

    await supabase
        .from('whatsapp_order_responses')
        .insert({
            order_id: confirmedOrder.id,
            seller_id: userProfile.id,
            phone_number: phoneNumber,
            action: 'ready',
            processed: true,
            processed_at: new Date().toISOString()
        });

    return `📦 Order #${confirmedOrder.order_number} marked as ready for pickup!\n\nDelivery partner will be assigned soon.`;
}

async function handleDeliveryDelay(
    supabase: any,
    phoneNumber: string,
    userProfile: any,
    delayMinutes: number,
    conversation: any
): Promise<string> {
    const activeOrder = await findSellerOrder(
        supabase,
        userProfile?.id,
        ['confirmed', 'ready_for_pickup', 'in_transit']
    );

    if (!activeOrder) {
        return '❌ No active orders found to update.';
    }

    const newEta = new Date();
    newEta.setMinutes(newEta.getMinutes() + delayMinutes);

    const { data: updated } = await supabase
        .from('orders')
        .update({
            estimated_delivery: newEta.toISOString()
        })
        .eq('id', activeOrder.id)
        .eq('seller_id', userProfile.id)
        .select('id');

    if (!updated || updated.length === 0) {
        return '❌ Could not update the delivery time. Please try again or use the app.';
    }

    await supabase
        .from('whatsapp_order_responses')
        .insert({
            order_id: activeOrder.id,
            seller_id: userProfile.id,
            phone_number: phoneNumber,
            action: 'delay',
            new_eta: newEta.toISOString(),
            processed: true,
            processed_at: new Date().toISOString()
        });

    const etaStr = newEta.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    return `⏰ Order #${activeOrder.order_number} delivery delayed.\n\nNew ETA: ${etaStr}\n\nThe customer will be notified.`;
}

async function handleOutOfStock(
    supabase: any,
    phoneNumber: string,
    userProfile: any,
    items: string[],
    conversation: any
): Promise<string> {
    const pendingOrder = await findSellerOrder(supabase, userProfile?.id, ['pending']);

    if (!pendingOrder) {
        return '❌ No pending orders found.';
    }

    await supabase
        .from('whatsapp_order_responses')
        .insert({
            order_id: pendingOrder.id,
            seller_id: userProfile.id,
            phone_number: phoneNumber,
            action: 'out_of_stock',
            items_affected: items,
            processed: false // Needs review
        });

    if (items.length === 0) {
        return `⚠️ Please specify which items are out of stock.\n\nExample: "out of stock Rice 25kg, Sugar 10kg"`;
    }

    return `📝 Noted: ${items.join(', ')} marked as out of stock for Order #${pendingOrder.order_number}.\n\nWe'll notify the customer about available alternatives.`;
}

async function handleTrackOrder(
    supabase: any,
    phoneNumber: string,
    userProfile: any,
    orderNumber?: string
): Promise<string> {
    let query = supabase
        .from('orders')
        .select('id, order_number, status, total_amount, created_at, estimated_delivery')
        .eq('user_id', userProfile?.id)
        .order('created_at', { ascending: false });

    if (orderNumber) {
        query = query.eq('order_number', orderNumber);
    }

    const { data: orders } = await query.limit(3);

    if (!orders || orders.length === 0) {
        return '📦 No recent orders found.\n\nPlace an order through the DukaaOn app or simply tell me what you need!';
    }

    const statusEmojis: Record<string, string> = {
        pending: '⏳',
        confirmed: '✅',
        ready_for_pickup: '📦',
        in_transit: '🚚',
        delivered: '✔️',
        cancelled: '❌',
        rejected: '❌',
    };

    const orderLines = orders.map((o: any) => {
        const emoji = statusEmojis[o.status] || '📋';
        return `${emoji} #${o.order_number}\nStatus: ${o.status.replace(/_/g, ' ')}\nAmount: ₹${o.total_amount}`;
    });

    return `📦 *Your Recent Orders*\n\n${orderLines.join('\n\n')}`;
}

// Send a free-text reply through the configured provider. Allowed because the
// customer just messaged us (WhatsApp's 24-hour reply window).
async function sendWhatsAppResponse(phoneNumber: string, message: string): Promise<void> {
    const mobile10 = toMobile10(phoneNumber);
    if (!mobile10) return;
    try {
        const result = await provider.sendText(mobile10, message);
        // Status only: the provider echoes the message body and recipient number.
        console.log('[whatsapp-webhook] reply dispatched', {
            provider: provider.name,
            ok: result.ok,
            error: result.ok ? undefined : result.error,
        });
    } catch (error) {
        console.error('Error sending WhatsApp response:', error);
    }
}

// Process message with AI (placeholder - will integrate with Bedrock)
async function processWithAI(
    message: string,
    userId: string,
    context: any
): Promise<string> {
    // TODO: Integrate with existing BedrockAIService
    // For now, return a placeholder response
    return `I understand you're asking about: "${message}"\n\nThis feature is coming soon! For now, please use the DukaaOn app or type HELP for available commands.`;
}
