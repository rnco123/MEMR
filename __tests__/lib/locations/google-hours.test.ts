/**
 * @jest-environment node
 */
import {
  fetchGoogleHours,
  GoogleHoursError,
  looksLikeSameLocation,
  readMapLink,
  sameWeeklyHours,
  weeklyHoursFromGooglePeriods,
} from '@/lib/locations/google-hours'
import { msUntilNextRun } from '@/lib/locations/google-hours-schedule'
import { DEFAULT_WEEKLY_HOURS, parseOpeningHours, serializeOpeningHours } from '@/lib/locations/hours'

jest.mock('@/lib/bridge/sync', () => ({ bridgeGet: jest.fn(), bridgePatch: jest.fn() }))
jest.mock('@/lib/cache', () => ({ revalidateCache: jest.fn() }))

// eslint-disable-next-line import/first -- the mocks above must be set up first
import { bridgeGet, bridgePatch } from '@/lib/bridge/sync'
// eslint-disable-next-line import/first
import { revalidateCache } from '@/lib/cache'
// eslint-disable-next-line import/first
import { summarizeGoogleHoursSync, syncAllGoogleHours, syncLocationGoogleHours } from '@/lib/locations/google-hours-sync'

const realFetch = global.fetch
const realKey = process.env.GOOGLE_MAPS_API_KEY

beforeEach(() => {
  process.env.GOOGLE_MAPS_API_KEY = 'test-key'
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  global.fetch = realFetch
  if (realKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY
  else process.env.GOOGLE_MAPS_API_KEY = realKey
  jest.restoreAllMocks()
  jest.mocked(bridgeGet).mockReset()
  jest.mocked(bridgePatch).mockReset()
  jest.mocked(revalidateCache).mockReset()
})

const at = (day: number, hour: number, minute = 0) => ({ day, hour, minute })
/** Mon–Fri 9:00–17:00, Sat 10:00–14:00 (Google day numbers: 0 = Sunday). */
const WEEKDAY_PERIODS = [
  ...[1, 2, 3, 4, 5].map((d) => ({ open: at(d, 9), close: at(d, 17) })),
  { open: at(6, 10), close: at(6, 14) },
]

describe('weeklyHoursFromGooglePeriods', () => {
  it('maps Google day numbers to weekdays and leaves days without periods closed', () => {
    const h = weeklyHoursFromGooglePeriods(WEEKDAY_PERIODS)
    expect(h.mon).toEqual({ closed: false, start: '09:00', end: '17:00' })
    expect(h.fri).toEqual({ closed: false, start: '09:00', end: '17:00' })
    expect(h.sat).toEqual({ closed: false, start: '10:00', end: '14:00' })
    expect(h.sun.closed).toBe(true)
  })

  it('treats one period with no closing time as open around the clock', () => {
    const h = weeklyHoursFromGooglePeriods([{ open: at(0, 0) }])
    expect(Object.values(h).every((d) => !d.closed && d.start === '00:00' && d.end === '23:59')).toBe(true)
  })

  it('joins a lunch break into one span from first opening to last closing', () => {
    const h = weeklyHoursFromGooglePeriods([
      { open: at(1, 8, 30), close: at(1, 12) },
      { open: at(1, 13), close: at(1, 18, 15) },
    ])
    expect(h.mon).toEqual({ closed: false, start: '08:30', end: '18:15' })
  })

  it('ends a span that closes after midnight at 23:59', () => {
    const h = weeklyHoursFromGooglePeriods([{ open: at(5, 20), close: at(6, 2) }])
    expect(h.fri).toEqual({ closed: false, start: '20:00', end: '23:59' })
    expect(h.sat.closed).toBe(true)
  })
})

describe('sameWeeklyHours', () => {
  it('ignores the times kept on closed days', () => {
    const a = weeklyHoursFromGooglePeriods(WEEKDAY_PERIODS)
    const b = { ...a, sun: { closed: true, start: '01:00', end: '02:00' } }
    expect(sameWeeklyHours(a, b)).toBe(true)
    expect(sameWeeklyHours(a, { ...a, mon: { ...a.mon, end: '17:30' } })).toBe(false)
  })

  it('matches hours that went through save and load', () => {
    const h = weeklyHoursFromGooglePeriods(WEEKDAY_PERIODS)
    expect(sameWeeklyHours(parseOpeningHours(serializeOpeningHours(h)), h)).toBe(true)
  })
})

describe('readMapLink', () => {
  it('reads a place id', () => {
    expect(readMapLink('https://www.google.com/maps/search/?api=1&query=Clinic&query_place_id=ChIJabc')).toEqual({ placeId: 'ChIJabc' })
    expect(readMapLink('https://maps.google.com/?q=place_id:ChIJxyz')).toEqual({ placeId: 'ChIJxyz' })
  })

  it('reads the place name and coordinates of a place link', () => {
    expect(readMapLink('https://www.google.com/maps/place/My+Clinic+MD/@29.7604,-95.3698,17z/data=!3m1')).toEqual({
      name: 'My Clinic MD',
      lat: 29.7604,
      lng: -95.3698,
    })
  })

  it('reads coordinates given as the query', () => {
    expect(readMapLink('https://maps.google.com/?q=29.76,-95.36')).toEqual({ lat: 29.76, lng: -95.36 })
  })

  it('returns nothing for empty or unreadable links', () => {
    expect(readMapLink(null)).toEqual({})
    expect(readMapLink('   ')).toEqual({})
  })
})

type FakeReply = { status?: number; body: unknown }
function fakeGoogle(...replies: FakeReply[]) {
  const fetchMock = jest.fn(async (..._args: unknown[]) => {
    const r = replies.shift()
    if (!r) throw new Error('unexpected fetch')
    const status = r.status ?? 200
    return {
      ok: status < 400,
      status,
      json: async () => r.body,
      text: async () => JSON.stringify(r.body),
    } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

const details = (periods = WEEKDAY_PERIODS, status = 'OPERATIONAL') => ({
  body: {
    id: 'ChIJplace',
    displayName: { text: 'My Clinic MD' },
    formattedAddress: '1 Main St, Houston, TX',
    businessStatus: status,
    regularOpeningHours: { periods },
  },
})

const LOCATION = {
  id: 7,
  title: 'Main Clinic',
  address: '1 Main St, Houston, TX',
  google_map_url: 'https://www.google.com/maps/place/My+Clinic+MD/@29.76,-95.36,17z',
  opening_hours: serializeOpeningHours(DEFAULT_WEEKLY_HOURS),
  tenant_id: 1,
}

describe('looksLikeSameLocation', () => {
  it('accepts the clinic at the same street number with a shared name word', () => {
    expect(
      looksLikeSameLocation(
        { title: 'Clínica San Miguel Blanco', address: '5525 Blanco Rd, San Antonio, Tx 78216' },
        { name: 'Clinica San Miguel', address: '5525 Blanco Rd #102, San Antonio, TX 78216, USA' }
      )
    ).toBe(true)
  })

  it('rejects another business at the same address', () => {
    expect(
      looksLikeSameLocation(
        { title: '12000 E.Loop N Suite 104', address: '12000 E Loop 1604 N #104 Universal City Tx' },
        { name: 'LZ SPA', address: '12000 TX-1604 Loop, Universal City, TX 78148, USA' }
      )
    ).toBe(false)
  })

  it('rejects the bare building and places with no street address', () => {
    expect(
      looksLikeSameLocation({ title: 'HQ', address: '5900 Balcones Drive, Austin, Texas 78731' }, { name: '5900 Balcones Dr', address: '5900 Balcones Dr, Austin, TX 78731, USA' })
    ).toBe(false)
    expect(
      looksLikeSameLocation(
        { title: 'SaludLink Telehealth', address: 'Telehealth (remote) - MCM-Go app signups' },
        { name: 'SaludLink • Tampa Ultrasound', address: '8557 W Linebaugh Ave Ste 1, Tampa, FL 33625, USA' }
      )
    ).toBe(false)
  })
})

describe('fetchGoogleHours', () => {
  it('searches by the name in the map link near its coordinates, then reads the hours', async () => {
    const fetchMock = fakeGoogle({ body: { places: [{ id: 'ChIJplace' }] } }, details())
    const found = await fetchGoogleHours(LOCATION)

    const [searchUrl, searchInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(searchUrl).toBe('https://places.googleapis.com/v1/places:searchText')
    expect(JSON.parse(String(searchInit.body))).toEqual({
      textQuery: 'My Clinic MD, 1 Main St, Houston, TX',
      maxResultCount: 1,
      locationBias: { circle: { center: { latitude: 29.76, longitude: -95.36 }, radius: 500 } },
    })
    expect((searchInit.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('test-key')
    expect(fetchMock.mock.calls[1]![0]).toBe('https://places.googleapis.com/v1/places/ChIJplace')
    expect(found.place).toEqual({ id: 'ChIJplace', name: 'My Clinic MD', address: '1 Main St, Houston, TX', status: 'OPERATIONAL' })
    expect(found.hours?.mon).toEqual({ closed: false, start: '09:00', end: '17:00' })
  })

  it('skips the search when the link names the place id', async () => {
    const fetchMock = fakeGoogle(details())
    await fetchGoogleHours({ ...LOCATION, google_map_url: 'https://maps.google.com/?q=place_id:ChIJplace' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('says the key is missing without calling Google', async () => {
    delete process.env.GOOGLE_MAPS_API_KEY
    const fetchMock = fakeGoogle()
    await expect(fetchGoogleHours(LOCATION)).rejects.toMatchObject({ code: 'GOOGLE_NOT_CONFIGURED', statusCode: 503 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says the key is rejected when Google answers 403', async () => {
    fakeGoogle({ status: 403, body: { error: { message: 'Places API (New) has not been used' } } })
    await expect(fetchGoogleHours(LOCATION)).rejects.toMatchObject({ code: 'GOOGLE_NOT_CONFIGURED' })
  })

  it('refuses a searched place that does not look like the location', async () => {
    fakeGoogle({ body: { places: [{ id: 'ChIJspa' }] } }, { body: { id: 'ChIJspa', displayName: { text: 'LZ SPA' }, formattedAddress: '1 Main St, Houston, TX' } })
    await expect(fetchGoogleHours({ ...LOCATION, title: 'Suite 104', google_map_url: null })).rejects.toMatchObject({
      code: 'GOOGLE_PLACE_NOT_FOUND',
      message: expect.stringContaining('LZ SPA'),
    })
  })

  it('reports a place Google cannot find', async () => {
    fakeGoogle({ body: {} })
    await expect(fetchGoogleHours(LOCATION)).rejects.toMatchObject({ code: 'GOOGLE_PLACE_NOT_FOUND' })
  })
})

describe('syncLocationGoogleHours', () => {
  it('previews without saving', async () => {
    fakeGoogle({ body: { places: [{ id: 'ChIJplace' }] } }, details())
    const r = await syncLocationGoogleHours(LOCATION, false)
    expect(r.status).toBe('preview')
    expect(r.current_hours?.mon).toEqual(DEFAULT_WEEKLY_HOURS.mon)
    expect(bridgePatch).not.toHaveBeenCalled()
  })

  it('saves the Google hours through the bridge when applied', async () => {
    fakeGoogle({ body: { places: [{ id: 'ChIJplace' }] } }, details())
    const r = await syncLocationGoogleHours(LOCATION, true)
    expect(r.status).toBe('updated')
    expect(bridgePatch).toHaveBeenCalledWith('/locations/7', {
      opening_hours: serializeOpeningHours(weeklyHoursFromGooglePeriods(WEEKDAY_PERIODS)),
    })
  })

  it('leaves matching hours alone', async () => {
    fakeGoogle({ body: { places: [{ id: 'ChIJplace' }] } }, details())
    const current = serializeOpeningHours(weeklyHoursFromGooglePeriods(WEEKDAY_PERIODS))
    const r = await syncLocationGoogleHours({ ...LOCATION, opening_hours: current }, true)
    expect(r.status).toBe('unchanged')
    expect(bridgePatch).not.toHaveBeenCalled()
  })

  it('skips places that are permanently closed or list no hours', async () => {
    fakeGoogle({ body: { places: [{ id: 'ChIJplace' }] } }, details(WEEKDAY_PERIODS, 'CLOSED_PERMANENTLY'))
    expect((await syncLocationGoogleHours(LOCATION, true)).status).toBe('skipped')
    fakeGoogle({ body: { places: [{ id: 'ChIJplace' }] } }, details([]))
    expect((await syncLocationGoogleHours(LOCATION, true)).status).toBe('skipped')
    expect(bridgePatch).not.toHaveBeenCalled()
  })

  it('stops with one error when the key is missing', async () => {
    delete process.env.GOOGLE_MAPS_API_KEY
    await expect(syncLocationGoogleHours(LOCATION, true)).rejects.toBeInstanceOf(GoogleHoursError)
  })

  it('skips locations of tenants that do not use Google hours, without calling Google', async () => {
    const fetchMock = fakeGoogle()
    const r = await syncLocationGoogleHours({ ...LOCATION, tenant_id: 2 }, true)
    expect(r.status).toBe('skipped')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(bridgePatch).not.toHaveBeenCalled()
  })

  it('follows NEXT_PUBLIC_GOOGLE_HOURS_TENANT_IDS', async () => {
    process.env.NEXT_PUBLIC_GOOGLE_HOURS_TENANT_IDS = '2, 5'
    try {
      expect((await syncLocationGoogleHours(LOCATION, true)).status).toBe('skipped')
    } finally {
      delete process.env.NEXT_PUBLIC_GOOGLE_HOURS_TENANT_IDS
    }
  })
})

describe('syncAllGoogleHours', () => {
  const row = (id: number, extra: Record<string, unknown> = {}) => ({ ...LOCATION, id, title: `Clinic ${id}`, is_active: true, ...extra })

  it("updates the active Clinica San Miguel (tenant 1) locations, with or without a map link, and keeps going after a failure", async () => {
    jest.mocked(bridgeGet).mockResolvedValueOnce({
      data: [
        row(1),
        row(2, { google_map_url: null }),
        row(3, { is_active: false }),
        row(4),
        row(5, { tenant_id: 2 }), // another tenant: never synced
      ],
      total: 5,
      page: 1,
      pageSize: 100,
    })
    fakeGoogle(
      { body: { places: [{ id: 'A' }] } },
      details(),
      { body: { places: [{ id: 'B' }] } }, // location 2: found by its address
      details(),
      { status: 500, body: { error: 'boom' } } // location 4: Google fails
    )
    const results = await syncAllGoogleHours()
    expect(results.map((r) => [r.location_id, r.status])).toEqual([
      [1, 'updated'],
      [2, 'updated'],
      [4, 'failed'],
    ])
    expect(summarizeGoogleHoursSync(results)).toEqual({ total: 3, updated: 2, unchanged: 0, skipped: 0, failed: 1 })
    expect(bridgeGet).toHaveBeenCalledTimes(1)
    expect(bridgeGet).toHaveBeenCalledWith('/locations?status=active&tenantId=1&page=1&pageSize=100')
    expect(revalidateCache).toHaveBeenCalledWith('locations')
  })

  it('stops at once when the key is missing', async () => {
    delete process.env.GOOGLE_MAPS_API_KEY
    jest.mocked(bridgeGet).mockResolvedValueOnce({ data: [row(1), row(2)], total: 2, page: 1, pageSize: 100 })
    await expect(syncAllGoogleHours()).rejects.toMatchObject({ code: 'GOOGLE_NOT_CONFIGURED' })
  })
})

describe('daily sync timing', () => {
  const hours = (ms: number) => ms / 3_600_000

  it('runs later today when the hour is still ahead', () => {
    expect(hours(msUntilNextRun(new Date('2026-12-12T08:30:00Z'), 11))).toBe(2.5)
  })

  it('runs tomorrow when the hour has passed or is now', () => {
    expect(hours(msUntilNextRun(new Date('2026-12-12T11:00:00Z'), 11))).toBe(24)
    expect(hours(msUntilNextRun(new Date('2026-12-31T23:00:00Z'), 11))).toBe(12)
  })
})
