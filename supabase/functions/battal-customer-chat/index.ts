import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SignJWT, importPKCS8 } from "npm:jose@5.9.6";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}
function digits(value: unknown) {
  return String(value ?? "").replace(/[٠-٩۰-۹]/g, (d) => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(d) % 10)).replace(/[^0-9]/g, "");
}
async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function firebaseAccessToken(serviceAccount: any): Promise<string> {
  const key = await importPKCS8(serviceAccount.private_key, "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(serviceAccount.client_email)
    .setSubject(serviceAccount.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: await assertion }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error_description || result.error || "Firebase OAuth failed");
  return result.access_token;
}
async function notifyAdminOfCustomerMessage(db: any, ownerId: string, subscriberName: string, messageBody: string) {
  try {
    const serviceAccount = JSON.parse(Deno.env.get("FIREBASE_SERVICE_ACCOUNT") || "{}");
    if (!serviceAccount.project_id || !serviceAccount.private_key || !serviceAccount.client_email) {
      console.warn("BATTAL chat push skipped: Firebase service account unavailable");
      return;
    }
    const { data: rows, error } = await db.from("battal_fcm_tokens").select("token").eq("owner_id", ownerId);
    if (error) throw error;
    const tokens = [...new Set((rows || []).map((row: any) => row.token).filter(Boolean))];
    if (!tokens.length) return;
    const accessToken = await firebaseAccessToken(serviceAccount);
    const title = "رسالة جديدة من " + String(subscriberName || "مشترك").slice(0, 70);
    const body = String(messageBody || "").slice(0, 140);
    const results = await Promise.all(tokens.map(async (token: string) => {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`, {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            data: { title, body, type: "new_chat_message" },
            android: { priority: "HIGH", notification: { channel_id: "battal_net_alerts_v2", sound: "default" } },
          },
        }),
      });
      if (!response.ok) console.error("BATTAL chat FCM send failed:", response.status, (await response.text()).slice(0, 300));
      return response.ok;
    }));
    console.info(JSON.stringify({ event: "battal_chat_push_summary", tokens_found: tokens.length, push_sent: results.filter(Boolean).length }));
  } catch (error) {
    console.error("BATTAL chat push failed:", error instanceof Error ? error.message : "unknown");
  }
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { ok: false, error: "method_not_allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply(500, { ok: false, error: "server_not_configured" });
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const input = await req.json();
    const op = String(input?.op || "");
    const ownerId = String(input?.owner_id || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ownerId)) {
      return reply(400, { ok: false, error: "invalid_owner" });
    }

    if (op === "login") {
      const subscriberNumber = String(input?.subscriber_number || "").trim();
      const phone = digits(input?.phone);
      if (!subscriberNumber || subscriberNumber.length > 32 || phone.length < 7 || phone.length > 20) {
        return reply(400, { ok: false, error: "invalid_credentials" });
      }
      const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      const attemptKey = await sha256(ownerId + "|" + subscriberNumber + "|" + phone + "|" + forwarded);
      const guard = await db.rpc("battal_portal_login_guard", { p_attempt_key: attemptKey });
      if (guard.error) throw guard.error;
      if (!guard.data) return reply(429, { ok: false, error: "too_many_attempts" });

      const { data: workspace, error: workspaceError } = await db
        .from("battal_workspace").select("subscribers").eq("owner_id", ownerId).maybeSingle();
      if (workspaceError) throw workspaceError;
      const subscribers = Array.isArray(workspace?.subscribers) ? workspace.subscribers : [];
      const subscriber = subscribers.find((item: any) =>
        [item?.subscriberNumber, item?.routerAccount].some((value) => String(value ?? "").trim() === subscriberNumber) &&
        digits(item?.phone) === phone
      );
      if (!subscriber) return reply(401, { ok: false, error: "credentials_not_matched" });

      const token = randomToken();
      const tokenHash = await sha256(token);
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const subscriberId = String(subscriber.id || "");
      if (!subscriberId) return reply(401, { ok: false, error: "subscriber_not_found" });

      const { error: sessionError } = await db.from("battal_portal_sessions").insert({
        owner_id: ownerId, subscriber_id: subscriberId, token_hash: tokenHash, expires_at: expiresAt,
      });
      if (sessionError) throw sessionError;

      const { data: conversationId, error: conversationError } = await db.rpc(
        "battal_portal_get_or_create_conversation",
        {
          p_owner_id: ownerId,
          p_subscriber_id: subscriberId,
          p_subscriber_name: String(subscriber.name || "مشترك").slice(0, 120),
          p_subscriber_phone: String(subscriber.phone || "").slice(0, 30),
        },
      );
      if (conversationError || !conversationId) {
        await db.from("battal_portal_sessions").delete().eq("token_hash", tokenHash);
        throw conversationError || new Error("conversation_not_created");
      }
      return reply(200, {
        ok: true, token, expires_at: expiresAt, conversation_id: conversationId,
        subscriber: { id: subscriberId, name: String(subscriber.name || "مشترك"), subscriber_number: subscriberNumber },
      });
    }

    const token = String(input?.token || "");
    if (!/^[a-f0-9]{64}$/i.test(token)) return reply(401, { ok: false, error: "session_required" });
    const tokenHash = await sha256(token);
    const now = new Date().toISOString();
    const { data: session, error: sessionError } = await db
      .from("battal_portal_sessions").select("id,subscriber_id,expires_at")
      .eq("owner_id", ownerId).eq("token_hash", tokenHash).gt("expires_at", now).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return reply(401, { ok: false, error: "session_expired" });
    await db.from("battal_portal_sessions").update({ last_seen_at: now }).eq("id", session.id);

    const { data: conversation, error: conversationError } = await db
      .from("battal_conversations").select("id,subscriber_id,subscriber_name")
      .eq("owner_id", ownerId).eq("subscriber_id", session.subscriber_id).maybeSingle();
    if (conversationError) throw conversationError;
    if (!conversation) return reply(404, { ok: false, error: "conversation_not_found" });

    if (op === "logout") {
      await db.from("battal_portal_sessions").delete().eq("id", session.id);
      return reply(200, { ok: true });
    }

    if (op === "send") {
      const body = String(input?.body || "").trim();
      if (!body || body.length > 4000) return reply(400, { ok: false, error: "invalid_message" });
      const { error } = await db.from("battal_messages").insert({
        conversation_id: conversation.id, owner_id: ownerId, subscriber_id: session.subscriber_id,
        sender: "customer", body,
      });
      if (error) throw error;
      await notifyAdminOfCustomerMessage(db, ownerId, String(conversation.subscriber_name || "مشترك"), body);
    } else if (op !== "messages") {
      return reply(400, { ok: false, error: "invalid_operation" });
    }

    const { data: messages, error: messagesError } = await db.from("battal_messages")
      .select("id,sender,body,created_at,read_at").eq("conversation_id", conversation.id)
      .eq("owner_id", ownerId).order("created_at", { ascending: true }).limit(500);
    if (messagesError) throw messagesError;
    const unreadAdminIds = (messages || []).filter((m: any) => m.sender === "admin" && !m.read_at).map((m: any) => m.id);
    if (unreadAdminIds.length) {
      const { error: readError } = await db.from("battal_messages").update({ read_at: now }).in("id", unreadAdminIds);
      if (readError) throw readError;
    }
    return reply(200, { ok: true, conversation_id: conversation.id, messages: messages || [] });
  } catch (error) {
    console.error("battal-customer-chat:", error);
    return reply(500, { ok: false, error: "server_error" });
  }
});
