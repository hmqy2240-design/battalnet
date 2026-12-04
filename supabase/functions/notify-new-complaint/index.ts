import { SignJWT, importPKCS8 } from "npm:jose@5.9.6";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-battal-webhook-secret",
};

async function firebaseAccessToken(serviceAccount: any): Promise<string> {
  const key = await importPKCS8(serviceAccount.private_key, "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = new SignJWT({
    scope: "https://www.googleapis.com/auth/firebase.messaging",
  })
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
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: await assertion,
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error_description || result.error || "Firebase OAuth failed");
  return result.access_token;
}

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] || char);
}

async function sendComplaintEmail(record: any): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = Deno.env.get("RESEND_API_KEY") || "";
  if (!apiKey) return { sent: false, reason: "email_not_configured" };

  const to = "hmqy2240@gmail.com";
  const from = Deno.env.get("RESEND_FROM") || "BATTAL NET <onboarding@resend.dev>";
  const code = escapeHtml(record.request_code || "غير محدد");
  const name = escapeHtml(record.subscriber_name || "مشترك");
  const phone = escapeHtml(record.phone || "غير مذكور");
  const speed = escapeHtml(record.speed || "غير مذكورة");
  const kind = escapeHtml(record.request_type || "شكوى");
  const details = escapeHtml(record.details || "لا توجد تفاصيل إضافية");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      subject: `شكوى جديدة في BATTAL NET · ${record.request_code || "طلب جديد"}`,
      html: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.9;color:#222"><h2>شكوى جديدة · BATTAL NET</h2><p><b>رقم الطلب:</b> ${code}</p><p><b>اسم المشترك:</b> ${name}</p><p><b>الهاتف:</b> ${phone}</p><p><b>السرعة:</b> ${speed}</p><p><b>نوع الطلب:</b> ${kind}</p><p><b>التفاصيل:</b> ${details}</p></div>`,
      text: `شكوى جديدة في BATTAL NET\nرقم الطلب: ${code}\nاسم المشترك: ${name}\nالهاتف: ${phone}\nالسرعة: ${speed}\nنوع الطلب: ${kind}\nالتفاصيل: ${details}`,
    }),
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 400);
    console.error("BATTAL NET email send failed:", response.status, body);
    return { sent: false, reason: `resend_http_${response.status}` };
  }
  return { sent: true };
}

function getSupabaseAdminKey(): { key: string; legacyJwt: boolean } {
  // New Supabase projects expose named sb_secret_* keys in SUPABASE_SECRET_KEYS.
  const rawSecretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (rawSecretKeys) {
    try {
      const keys = JSON.parse(rawSecretKeys);
      const key = keys.default || Object.values(keys)[0];
      if (typeof key === "string" && key.length > 0) {
        return { key, legacyJwt: false };
      }
    } catch {
      console.error("SUPABASE_SECRET_KEYS is present but is not valid JSON");
    }
  }

  // Backward compatibility for projects still using the legacy service_role JWT.
  const legacyKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (legacyKey) return { key: legacyKey, legacyJwt: true };

  throw new Error("No Supabase admin key is available to read device tokens");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const expectedSecret = Deno.env.get("FCM_WEBHOOK_SECRET") || "";
  const suppliedSecret = req.headers.get("x-battal-webhook-secret") || "";
  if (!expectedSecret || suppliedSecret !== expectedSecret) {
    return new Response("Unauthorized", { status: 401, headers: corsHeaders });
  }

  try {
    const payload = await req.json();
    if (payload.type !== "INSERT" || payload.table !== "battal_service_requests" || payload.schema !== "public") {
      return new Response(JSON.stringify({ ignored: true }), {
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    const record = payload.record || {};
    const complaintTypes = ["مشكلة بالراوتر", "تغيير كلمة المرور", "طلب صيانة", "أخرى"];
    if (!complaintTypes.includes(record.request_type)) {
      return new Response(JSON.stringify({ ignored: true, reason: "not_a_complaint" }), {
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }
    const ownerId = record.owner_id;
    if (!ownerId) return new Response("Missing owner_id", { status: 400, headers: corsHeaders });

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    if (!supabaseUrl) throw new Error("SUPABASE_URL is missing");

    let emailResult: { sent: boolean; reason?: string } = { sent: false, reason: "email_not_configured" };
    try {
      emailResult = await sendComplaintEmail(record);
    } catch (emailError) {
      console.error("BATTAL NET email delivery error:", emailError instanceof Error ? emailError.message : "unknown");
      emailResult = { sent: false, reason: "email_delivery_failed" };
    }

    let pushSent = 0;
    let pushFailed = 0;
    let pushReason: string | null = null;
    try {
      const adminKey = getSupabaseAdminKey();
      const serviceAccount = JSON.parse(Deno.env.get("FIREBASE_SERVICE_ACCOUNT") || "{}");
      if (!serviceAccount.project_id || !serviceAccount.private_key || !serviceAccount.client_email) {
        throw new Error("Firebase service account secret is incomplete");
      }

      const headers: Record<string, string> = { apikey: adminKey.key };
      if (adminKey.legacyJwt) headers.authorization = `Bearer ${adminKey.key}`;

      const tokensResponse = await fetch(
        `${supabaseUrl}/rest/v1/battal_fcm_tokens?owner_id=eq.${encodeURIComponent(ownerId)}&select=token`,
        { headers },
      );
      if (!tokensResponse.ok) {
        const responseBody = (await tokensResponse.text()).slice(0, 500);
        console.error("BATTAL NET token lookup failed:", tokensResponse.status, responseBody);
        throw new Error(`Could not load registered device tokens (HTTP ${tokensResponse.status})`);
      }

      const rows = await tokensResponse.json();
      const tokens = [...new Set((rows || []).map((row: any) => row.token).filter(Boolean))];
      if (!tokens.length) {
        pushReason = "no_registered_devices";
      } else {
        const accessToken = await firebaseAccessToken(serviceAccount);
        const title = "شكوى جديدة · BATTAL NET";
        const body = `طلب ${record.request_code || ""} من ${record.subscriber_name || "مشترك"} — ${record.request_type || "شكوى"}`;
        const results = await Promise.all(tokens.map(async (token: string) => {
          const response = await fetch(
            `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`,
            {
              method: "POST",
              headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
              body: JSON.stringify({
                message: {
                  token,
                  notification: { title, body },
                  data: { title, body, type: "new_complaint", request_id: String(record.id || "") },
                  android: { priority: "HIGH", notification: { channel_id: "battal_net_alerts_v2", sound: "default" } },
                },
              }),
            },
          );
          if (!response.ok) {
            const responseBody = (await response.text()).slice(0, 300);
            console.error("BATTAL NET FCM send failed:", response.status, responseBody);
          }
          return { ok: response.ok };
        }));
        pushSent = results.filter((item) => item.ok).length;
        pushFailed = results.filter((item) => !item.ok).length;
      }
    } catch (pushError) {
      console.error("BATTAL NET push delivery error:", pushError instanceof Error ? pushError.message : "unknown");
      pushReason = "push_delivery_failed";
    }

    return new Response(JSON.stringify({
      push_sent: pushSent,
      push_failed: pushFailed,
      push_reason: pushReason,
      email_sent: emailResult.sent,
      email_reason: emailResult.reason || null,
    }), { headers: { ...corsHeaders, "content-type": "application/json" } });
  } catch (error) {
    console.error("BATTAL NET push error:", error instanceof Error ? error.message : "unknown");
    return new Response("Push delivery failed", { status: 500, headers: corsHeaders });
  }
});
