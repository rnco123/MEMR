import {
  BusinessProfileError,
  fetchBusinessProfileSpecialDays,
  isBusinessProfileConfigured,
  resetBusinessProfileCache,
  specialDaysFromBusinessProfile,
} from '@/lib/locations/google-business'

const ENV = ['GOOGLE_BUSINESS_CLIENT_ID', 'GOOGLE_BUSINESS_CLIENT_SECRET', 'GOOGLE_BUSINESS_REFRESH_TOKEN'] as const
const saved: Record<string, string | undefined> = {}
const realFetch = global.fetch

beforeEach(() => {
  for (const key of ENV) saved[key] = process.env[key]
  resetBusinessProfileCache()
})

afterEach(() => {
  global.fetch = realFetch
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
  jest.restoreAllMocks()
})

function configure() {
  process.env.GOOGLE_BUSINESS_CLIENT_ID = 'client'
  process.env.GOOGLE_BUSINESS_CLIENT_SECRET = 'secret'
  process.env.GOOGLE_BUSINESS_REFRESH_TOKEN = 'refresh'
}

type Reply = { status?: number; body: unknown }
/** Sequential fake Google; records every URL it was asked for. */
function fakeGoogle(...replies: Reply[]) {
  const urls: string[] = []
  const fetchMock = jest.fn(async (input: unknown, init?: RequestInit) => {
    urls.push(`${init?.method ?? 'GET'} ${String(input)}`)
    const reply = replies.shift()
    if (!reply) throw new Error(`unexpected fetch ${String(input)}`)
    const status = reply.status ?? 200
    return { ok: status < 400, status, json: async () => reply.body, text: async () => JSON.stringify(reply.body) } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return { urls, fetchMock }
}

const token = { body: { access_token: 'access', expires_in: 3600 } }
const accounts = { body: { accounts: [{ name: 'accounts/1' }] } }
const listings = {
  body: {
    locations: [
      { name: 'locations/arlington', title: 'Clinica San Miguel Arlington', metadata: { placeId: 'ChIJarlington' } },
      { name: 'locations/nowhere', title: 'No place id yet' },
    ],
  },
}
const profileHours = {
  body: {
    specialHours: {
      specialHourPeriods: [
        { startDate: { year: 2026, month: 12, day: 25 }, closed: true },
        { startDate: { year: 2026, month: 12, day: 31 }, openTime: { hours: 10 }, closeTime: { hours: 17 }, endDate: { year: 2026, month: 12, day: 31 } },
        { startDate: { year: 2026, month: 12, day: 1 }, closed: true },
      ],
    },
  },
}

describe('specialDaysFromBusinessProfile', () => {
  it('turns closed days and timed periods into special days, sorted by date', () => {
    expect(specialDaysFromBusinessProfile(profileHours.body.specialHours)).toEqual([
      { date: '2026-12-01', closed: true, source: 'google' },
      { date: '2026-12-25', closed: true, source: 'google' },
      { date: '2026-12-31', closed: false, start: '10:00', end: '17:00', source: 'google' },
    ])
  })

  it('merges several periods on one date into one span; a closed period wins', () => {
    expect(
      specialDaysFromBusinessProfile({
        specialHourPeriods: [
          { startDate: { year: 2027, month: 1, day: 1 }, openTime: { hours: 12 }, closeTime: { hours: 15 } },
          { startDate: { year: 2027, month: 1, day: 1 }, openTime: { hours: 16, minutes: 30 }, closeTime: { hours: 19 } },
          { startDate: { year: 2027, month: 1, day: 2 }, openTime: { hours: 9 }, closeTime: { hours: 12 } },
          { startDate: { year: 2027, month: 1, day: 2 }, closed: true },
        ],
      })
    ).toEqual([
      { date: '2027-01-01', closed: false, start: '12:00', end: '19:00', source: 'google' },
      { date: '2027-01-02', closed: true, source: 'google' },
    ])
  })

  it('ends at 23:59 when a period closes on the next day or at 24:00, and skips bad dates', () => {
    expect(
      specialDaysFromBusinessProfile({
        specialHourPeriods: [
          { startDate: { year: 2027, month: 1, day: 3 }, openTime: { hours: 20 }, endDate: { year: 2027, month: 1, day: 4 }, closeTime: { hours: 2 } },
          { startDate: { year: 2027, month: 1, day: 5 }, openTime: { hours: 8 }, closeTime: { hours: 24 } },
          { startDate: { year: 2027, month: 2, day: 30 }, closed: true },
          { startDate: { month: 1, day: 6 }, closed: true },
          { startDate: { year: 2027, month: 1, day: 7 }, openTime: { hours: 9 }, closeTime: { hours: 9 } },
        ],
      })
    ).toEqual([
      { date: '2027-01-03', closed: false, start: '20:00', end: '23:59', source: 'google' },
      { date: '2027-01-05', closed: false, start: '08:00', end: '23:59', source: 'google' },
    ])
  })

  it('is empty without periods', () => {
    expect(specialDaysFromBusinessProfile(undefined)).toEqual([])
    expect(specialDaysFromBusinessProfile({})).toEqual([])
  })
})

describe('fetchBusinessProfileSpecialDays', () => {
  it('reports not_configured without credentials and never calls Google', async () => {
    const { fetchMock } = fakeGoogle()
    expect(isBusinessProfileConfigured()).toBe(false)
    await expect(fetchBusinessProfileSpecialDays('ChIJarlington')).resolves.toEqual({ status: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads the listing matching the place id and returns its upcoming special days', async () => {
    configure()
    const { urls } = fakeGoogle(token, accounts, listings, profileHours)
    await expect(fetchBusinessProfileSpecialDays('ChIJarlington', '2026-12-15')).resolves.toEqual({
      status: 'ok',
      listing: 'Clinica San Miguel Arlington',
      days: [
        { date: '2026-12-25', closed: true, source: 'google' },
        { date: '2026-12-31', closed: false, start: '10:00', end: '17:00', source: 'google' },
      ],
    })
    expect(urls).toEqual([
      'POST https://oauth2.googleapis.com/token',
      'GET https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20',
      'GET https://mybusinessbusinessinformation.googleapis.com/v1/accounts/1/locations?readMask=name%2Ctitle%2Cmetadata&pageSize=100',
      'GET https://mybusinessbusinessinformation.googleapis.com/v1/locations/arlington?readMask=specialHours',
    ])
  })

  it('reuses the token and listing index on the next lookup', async () => {
    configure()
    const { urls } = fakeGoogle(token, accounts, listings, profileHours, profileHours)
    await fetchBusinessProfileSpecialDays('ChIJarlington', '2026-12-15')
    await fetchBusinessProfileSpecialDays('ChIJarlington', '2026-12-15')
    expect(urls.slice(4)).toEqual(['GET https://mybusinessbusinessinformation.googleapis.com/v1/locations/arlington?readMask=specialHours'])
  })

  it('reports not_on_profile for a place the listings do not carry', async () => {
    configure()
    fakeGoogle(token, accounts, listings)
    await expect(fetchBusinessProfileSpecialDays('ChIJelsewhere', '2026-12-15')).resolves.toEqual({ status: 'not_on_profile' })
  })

  it('follows pagination over accounts and listings', async () => {
    configure()
    const { urls } = fakeGoogle(
      token,
      { body: { accounts: [{ name: 'accounts/1' }], nextPageToken: 'a2' } },
      { body: { accounts: [{ name: 'accounts/2' }] } },
      { body: { locations: [], nextPageToken: 'l2' } },
      { body: { locations: [] } },
      listings,
      profileHours
    )
    await expect(fetchBusinessProfileSpecialDays('ChIJarlington', '2026-12-15')).resolves.toMatchObject({ status: 'ok' })
    expect(urls).toHaveLength(7)
    expect(urls[2]).toContain('accounts?pageSize=20&pageToken=a2')
    expect(urls[4]).toContain('accounts/1/locations?readMask=name%2Ctitle%2Cmetadata&pageSize=100&pageToken=l2')
    expect(urls[5]).toContain('accounts/2/locations')
  })

  it('throws BusinessProfileError when the refresh token is refused', async () => {
    configure()
    fakeGoogle({ status: 400, body: { error: 'invalid_grant' } })
    await expect(fetchBusinessProfileSpecialDays('ChIJarlington', '2026-12-15')).rejects.toBeInstanceOf(BusinessProfileError)
  })

  it('throws BusinessProfileError when the API refuses (project not approved)', async () => {
    configure()
    fakeGoogle(token, { status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'quota 0' } } })
    await expect(fetchBusinessProfileSpecialDays('ChIJarlington', '2026-12-15')).rejects.toMatchObject({ name: 'BusinessProfileError', statusCode: 502 })
  })
})
