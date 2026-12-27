/** @jest-environment node */
jest.mock('@/lib/partner/jobs', () => ({ runPartnerJobs: jest.fn() }))
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }))
jest.mock('@/lib/locations/google-hours-sync', () => ({}))

// Without this Next replays the first run's database answers, and the same bill is emailed again.
test.each(['partners', 'google-hours'])('the %s job never uses cached database answers', async (name) => {
  expect((await import(`@/app/api/cron/${name}/route`)).fetchCache).toBe('force-no-store')
})
test('the partners job refuses callers without the secret', async () => {
  process.env.CRON_SECRET = 'right'
  const { GET } = await import('@/app/api/cron/partners/route')
  expect((await GET(new Request('http://localhost', { headers: { authorization: 'Bearer wrong' } }))).status).toBe(401)
})
