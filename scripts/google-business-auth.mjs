#!/usr/bin/env node
/**
 * Gets a Google Business Profile refresh token for the EMR's holiday-hours sync.
 *
 *   node scripts/google-business-auth.mjs <client id> <client secret>
 *   (or set GOOGLE_BUSINESS_CLIENT_ID / GOOGLE_BUSINESS_CLIENT_SECRET)
 *
 * Prints a consent URL: open it and sign in as an owner or manager of the
 * clinic's Business Profile. Google redirects back to this script on
 * http://127.0.0.1:<port>/, the code is exchanged, and the three env values to
 * paste into the EMR host are printed. The OAuth client must be of type
 * "Desktop app" (loopback redirect). Afterwards the script lists the accounts
 * and listings the token can see, which also shows whether the Cloud project
 * has been approved for the Business Profile APIs.
 */
import http from 'node:http'
import crypto from 'node:crypto'

const SCOPE = 'https://www.googleapis.com/auth/business.manage'
const clientId = process.argv[2] || process.env.GOOGLE_BUSINESS_CLIENT_ID
const clientSecret = process.argv[3] || process.env.GOOGLE_BUSINESS_CLIENT_SECRET
if (!clientId || !clientSecret) {
  console.error('Usage: node scripts/google-business-auth.mjs <client id> <client secret>')
  process.exit(1)
}

const state = crypto.randomBytes(16).toString('hex')
const server = http.createServer()
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const redirectUri = `http://127.0.0.1:${server.address().port}/`

const consent = new URL('https://accounts.google.com/o/oauth2/v2/auth')
consent.search = new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirectUri,
  response_type: 'code',
  scope: SCOPE,
  access_type: 'offline',
  prompt: 'consent',
  state,
}).toString()
console.log('\nOpen this URL and sign in as an owner or manager of the Business Profile:\n')
console.log(consent.toString())
console.log('\nWaiting for Google to redirect back…')

const code = await new Promise((resolve, reject) => {
  server.on('request', (req, res) => {
    const query = new URL(req.url, redirectUri).searchParams
    if (query.get('state') !== state) {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end('State mismatch; run the script again.')
      return
    }
    if (query.get('error')) {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end(`Google returned: ${query.get('error')}`)
      reject(new Error(query.get('error')))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Done. Close this tab and return to the terminal.')
    resolve(query.get('code'))
  })
})
server.close()

const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
})
const tokens = await tokenRes.json()
if (!tokenRes.ok || !tokens.refresh_token) {
  console.error('\nToken exchange failed:', JSON.stringify(tokens))
  console.error('No refresh token usually means the consent screen was not re-shown; revoke the app at myaccount.google.com/permissions and run again.')
  process.exit(1)
}

console.log('\nAdd these to the EMR environment (keep them secret), then redeploy:\n')
console.log(`GOOGLE_BUSINESS_CLIENT_ID=${clientId}`)
console.log(`GOOGLE_BUSINESS_CLIENT_SECRET=${clientSecret}`)
console.log(`GOOGLE_BUSINESS_REFRESH_TOKEN=${tokens.refresh_token}`)

const headers = { Authorization: `Bearer ${tokens.access_token}` }
const accounts = await fetch('https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20', { headers }).then((r) => r.json())
if (accounts.error) {
  console.log(`\nBusiness Profile API check failed: ${accounts.error.status ?? accounts.error.code}: ${accounts.error.message}`)
  console.log('If the Cloud project is not yet approved for the Business Profile APIs its quota is 0 and this fails until Google approves it.')
  process.exit(0)
}
for (const account of accounts.accounts ?? []) {
  const listings = await fetch(
    `https://mybusinessbusinessinformation.googleapis.com/v1/${account.name}/locations?readMask=name,title,metadata&pageSize=100`,
    { headers }
  ).then((r) => r.json())
  console.log(`\n${account.accountName ?? account.name}: ${(listings.locations ?? []).length} listing(s)`)
  for (const listing of listings.locations ?? []) {
    console.log(`  - ${listing.title ?? listing.name}${listing.metadata?.placeId ? ` (place ${listing.metadata.placeId})` : ' (no place id yet)'}`)
  }
}
