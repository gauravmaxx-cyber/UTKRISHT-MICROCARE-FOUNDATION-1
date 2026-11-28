# Utkrisht Microcare: app + server

One Node.js server (no packages to install, Node 18+) that:
- shows the app (`index.html`) at its address,
- keeps ALL data (customers, loans, entries, notifications) in one shared database, so every phone sees the same data,
- checks logins on the server (host, manager, customer) and gives each person only what they may see,
- sends SMS through Fast2SMS or Twilio.

## Setup on Render
1. Upload all files of this folder to GitHub (server.js, index.html, package.json, .env.example, README.md).
2. Free database: create a Redis database at upstash.com and copy its REST URL and REST Token.
3. In Render > Environment add (see .env.example): SMS_API_SECRET, HOST_PASS, MANAGER_PASS,
   UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, SMS_PROVIDER, FAST2SMS_KEY, FAST2SMS_ROUTE.
4. Deploy. Open /health: it must show the SMS provider. Then open the address and log in.

## Who can do what
- Host: everything (add or edit customers, loans, entries, fines, SMS, PDF).
- Manager: only view all customers' loans and statements and download PDF.
- Customer (account number): only own loans, statement, notifications, PDF.

## Important
- Without Upstash the data is only a local file and is lost when Render restarts or redeploys.
- Keep passwords and keys only in Render's Environment, never in GitHub.
