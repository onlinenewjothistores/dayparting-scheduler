# Dayparting Scheduler

Schedules Amazon Sponsored Products bids and campaign on/off times (IST, ₹).
Schedules are **simulated** (no live bid changes). **Create ad** and **Test connection** do call Amazon.

Powered by NEW JOTHI STORE LLP.

## What you need to connect

1. A Supabase project (your own).
2. Hostinger web hosting with HTTPS.
3. Node.js 20+ on this computer.

## Setup

### 1. Database
Supabase Dashboard > SQL Editor. Read `supabase/migrations/001_schema.sql`, then run it once.

### 2. Login user
- Authentication > Users > **Add user** (email + password, auto-confirm). A user with the email
  `name@dayparting.local` can sign in by typing just `name`. Each user sees only their own data.
- Authentication > Sign In / Providers: turn **Allow new users to sign up** OFF.
- Settings > JWT Keys: use asymmetric signing keys (default on new projects).
  With a legacy HS256 secret the Edge Functions reject the login token.

### 3. Edge Functions
    npx supabase login
    npx supabase link --project-ref YOUR-PROJECT-REF
    npx supabase functions deploy scheduler settings

`supabase/config.toml` sets `verify_jwt = false`; each function checks the caller itself.
If Docker is not installed, add `--use-api` to the deploy command.

### 4. Cron (every 5 minutes)
Copy `supabase/cron.sql` into the SQL Editor, replace the two placeholders
(project URL and `sb_secret_...` key), and run it. Do not save the real key in this folder.

### 5. Website
    copy .env.example .env      (then put in your project URL and PUBLISHABLE key)
    npm install
    npm run build

Upload everything **inside** `dist/` (including the hidden `.htaccess`) to
`public_html` on Hostinger. The app expects to be at the root of a domain or subdomain.

Local development: `npm run dev`. Tests: `npm test`.

## How the schedule behaves

- Bid = base bid +/- the slot percentage, never compounded, capped at the maximum.
- Off time overrides slots. Times with no slot use the base bid.
- A slot that crosses midnight belongs to the day it starts on (for the Days setting).
- End date is inclusive; restore happens at 12:00 AM after it, or on "Stop and restore".
- Originals (bid, budget, status) are captured before the first change. A campaign is
  switched back on only if this app switched it off.
- The daily budget is applied while the schedule runs and restored afterwards.

## Campaign manager page
Lists campaigns with status, bid, budget, 30-day results and schedule. It does not create or run
ads on Amazon; that belongs to stage 2.

## Excel (.xlsx) and CSV reports
Old .xls files must be saved as .xlsx first.
Required columns: Date, Campaign Name, Clicks, Spend. Optional: Hour (or Start Time),
Impressions, Orders, Sales. Dates like 2026-12-01 or 01/12/2026 (day first).
The heatmap and slot report need the hour column. Re-importing a date and campaign replaces it.

## Create ad (Amazon Ads API)
Run `supabase/migrations/002_amazon_api.sql`, deploy the functions, then save your API details in
Settings and press Test connection. Ads are created **paused**; turn them on in the Amazon Ads console.
To get access: create a Login with Amazon app, apply for Amazon Ads API access, assign the approved
access to your app, then obtain a refresh token and your Profile ID.
Not yet tried against a live account.

## Later stages (not built)
- **Live bid changes** (needs your approval): the scheduler still only simulates. To decide: a campaign
  has many keyword/target bids, so how one base bid maps to them.
- **Stage 3**: hourly Amazon Marketing Stream data (needs an AWS account).
