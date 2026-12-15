# Holiday hours from the Google Business Profile

The EMR reads each location's opening hours from Google. Two Google sources feed it:

| Source | What it gives | Needs |
|---|---|---|
| Places API (New) | The place match, the weekly hours, and special days **for the coming week only** | `GOOGLE_MAPS_API_KEY` |
| Business Profile API | Every special-hours period entered on the clinic's own listing, holidays months ahead included | The three `GOOGLE_BUSINESS_*` variables below and a Google-approved Cloud project |

Without the Business Profile connection, a holiday typed on the Google listing appears in the EMR only once it is within seven days. With it, the Google hours dialog and the daily sync pick the holiday up as soon as it is entered on Google. Listings are matched to places by Google's place id. If the connection is missing, fails, or does not list a place, the lookup falls back to the Places result and logs why.

## One-time setup

1. **Cloud project.** Use the project that holds the Maps key or make a new one. Note its *project number*.
2. **Request API access.** Google gates these APIs. Submit the [GBP API contact form](https://support.google.com/business/contact/api_default) as "Application for Basic API Access" with the project number, from a Google account that is an owner or manager of the clinic's Business Profile. The listing must be verified and active for 60+ days and show the clinic website. Google emails when approved; the quota for the APIs goes from 0 to 300 requests per minute.
3. **Enable the APIs** in the project once approved: *My Business Account Management API* and *My Business Business Information API*.
4. **OAuth consent screen.** Choose *Internal* if the clinic uses Google Workspace. Otherwise choose *External* and **publish** it to Production; a consent screen left in "Testing" issues refresh tokens that expire after seven days.
5. **OAuth client.** Create one of type **Desktop app** and download its JSON, or copy the client id and secret. A **Web application** client also works if you add exactly `http://127.0.0.1:8765/` under its "Authorized redirect URIs" and pass `--port 8765` below.
6. **Refresh token.** On any machine with Node 18+:

   ```sh
   node scripts/google-business-auth.mjs <client id> <client secret>
   # or, with the downloaded client JSON and a Web application client:
   node scripts/google-business-auth.mjs client_secret_….json --port 8765 --out ~/emr-google-business.env
   ```

   Open the printed URL, sign in as a Business Profile owner or manager, and approve. The script prints the three values to add to the EMR host (or writes them to the `--out` file, readable by you only) and then lists the accounts and listings the token can see. An error here about quota or permission means step 2 is not complete yet.
7. **Set the variables** on the EMR host (staging first, then production) and redeploy:

   ```
   GOOGLE_BUSINESS_CLIENT_ID=
   GOOGLE_BUSINESS_CLIENT_SECRET=
   GOOGLE_BUSINESS_REFRESH_TOKEN=
   ```

## Check it

Open a location in **Admin → Locations**, press **Google hours**. The "Special days from Google" list now shows every upcoming exception on the listing, and the hint under it says they come from the Business Profile. Press **Use Google hours** to save them; the bridge mirrors them to the patient portal and the website shows them under "Holiday hours". The daily sync does the same without anyone pressing anything.

## How it works

`lib/locations/google-business.ts` exchanges the refresh token for an access token (cached until it expires), lists the accounts and their listings once (cached six hours, rebuilt at most every ten minutes when a place is missing), and reads `specialHours` for the listing whose `metadata.placeId` matches the Places id. Periods become one entry per date: closed if any period closes the day, otherwise one span from the earliest opening to the latest closing. `fetchGoogleHours` in `lib/locations/google-hours.ts` merges these with the Places special days, the profile winning on the same date, and reports `special_days_source` so the dialog can say which source it shows.
