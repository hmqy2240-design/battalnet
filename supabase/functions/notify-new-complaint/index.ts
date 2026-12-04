import { SignJWT, importPKCS8 } from "npm:jose@5.9.6";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-battal-webhook-secret",
};

async function firebaseAccessToken(serviceAccount: any): Promise<string> {
  const key = await importPKCS8(serviceAccount.private_key, "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({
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
      assertion,
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error_description || result.error || "Firebase OAuth failed");
  return result.access_token;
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

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const serviceAccount = JSON.parse(Deno.env.get("FIREBASE_SERVICE_ACCOUNT") || "{}");
    if (!serviceAccount.project_id || !serviceAccount.private_key || !serviceAccount.client_email) {
      throw new Error("Firebase service account secret is incomplete");
    }

    const tokensResponse = await fetch(
      `${supabaseUrl}/rest/v1/battal_fcm_tokens?owner_id=eq.${encodeURIComponent(ownerId)}&select=token`,
      { headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}` } },
    );
    if (!tokensResponse.ok) throw new Error("Could not load registered device tokens");
    const rows = await tokensResponse.json();
    const tokens = [...new Set((rows || []).map((row: any) => row.token).filter(Boolean))];
    if (!tokens.length) return new Response(JSON.stringify({ sent: 0, reason: "no_registered_devices" }), {
      headers: { ...corsHeaders, "content-type": "application/json" },
    });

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
              android: { priority: "HIGH", notification: { channel_id: "battal_net_alerts", sound: "default" } },
            },
          }),
        },
      );
      return { ok: response.ok, status: response.status };
    }));

    return new Response(JSON.stringify({
      sent: results.filter((item) => item.ok).length,
      failed: results.filter((item) => !item.ok).length,
    }), { headers: { ...corsHeaders, "content-type": "application/json" } });
  } catch (error) {
    console.error("BATTAL NET push error:", error instanceof Error ? error.message : "unknown");
    return new Response("Push delivery failed", { status: 500, headers: corsHeaders });
  }
});
