# SMS server for Utkrisht Microcare app

Sends the SMS to customers' mobile numbers automatically. No `npm install` needed, only Node.js 18+.

## 1. Get an SMS account
- India: Fast2SMS (or any similar service) and note the API key. Indian SMS rules (DLT registration,
  approved sender and message templates) apply: check with your provider that your messages are allowed.
- Or Twilio (SID, token, a sending number).

## 2. Run it
Set these as environment variables on your server (see `.env.example`):
SMS_API_SECRET, SMS_PROVIDER (fast2sms or twilio), and the provider keys.
Start with `node server.js`. Test: open `/health` in the browser, it shows `{"ok":true,...}`.
Put it on an HTTPS server (Render, Railway, a VPS with HTTPS). The app needs the https address.

## 3. Connect the app
App (on your own website) > log in as Host > SMS tab > Automatic SMS: paste the server address
and the same secret, press Save, then Send test SMS to your own number.

Notes: the app's page must be on your own website; the Claude preview page blocks outside connections.
Keep the secret private. Start with `SMS_PROVIDER=log` to test the connection before real sending.

## Run the app from this same server (recommended)
Put the app file `index.html` next to `server.js` (it is already in this zip). Open your server address
(for example https://your-service.onrender.com/) and the app opens there. In the app go to
Host > SMS > Automatic SMS and use the same address (without /health) as the SMS server address.
