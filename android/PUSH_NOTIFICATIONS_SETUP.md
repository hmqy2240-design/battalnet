# BATTAL NET Android push setup

The Android app now obtains an FCM registration token and, after the owner signs in, stores it in `public.battal_fcm_tokens`. The Edge Function sends a Firebase Cloud Messaging notification when a new complaint row is inserted.

## One-time Supabase database setup

1. Open the Supabase project `qedanudqlitxjzmmsico`.
2. Open **SQL Editor** and run the complete SQL file:
   `supabase/migrations/202612040001_battal_fcm_tokens.sql`.

## Secure deployment secrets

Do not commit Firebase service-account JSON or private keys to this repository.

Create these GitHub Actions repository secrets under **Settings → Secrets and variables → Actions**:

- `SUPABASE_ACCESS_TOKEN`: a Supabase personal access token with permission to deploy functions to this project.
- `FIREBASE_SERVICE_ACCOUNT`: the complete JSON contents of a Firebase service account key for Firebase project `battalnet-a7cfd`. The service account needs permission to send Firebase Cloud Messaging messages.
- `FCM_WEBHOOK_SECRET`: a new long random secret used only for the webhook header.

Then run the GitHub Actions workflow **Deploy BATTAL NET push function** manually. It deploys `notify-new-complaint` and stores the Firebase/webhook secrets in Supabase Edge Function secrets.

## Supabase Database Webhook

After the deploy workflow succeeds:

1. In Supabase open **Database → Webhooks → Create a new webhook**.
2. Name it `battal-net-new-complaint-push`.
3. Table: `public.battal_service_requests`; event: **Insert**.
4. Type: HTTP request / Supabase Edge Function, targeting `notify-new-complaint`.
5. Add header `x-battal-webhook-secret` with the exact same value used for GitHub secret `FCM_WEBHOOK_SECRET`.
6. Save the webhook.

The function ignores rows whose `request_type` is not one of the complaint types used by the app.

## Test

Install the signed APK, sign in as the BATTAL NET owner, and allow notifications. Then submit a test complaint from the customer complaint link while the app is backgrounded. Confirm a notification appears. Android **Force stop** can prevent push delivery until the app is opened again.
