/**
 * @jest-environment node
 */
jest.mock('@/lib/bridge/sync', () => ({ bridgeGet: jest.fn(), bridgePost: jest.fn() }))

// eslint-disable-next-line import/first -- the mock above must be set up first
import { bridgeGet, bridgePost } from '@/lib/bridge/sync'
// eslint-disable-next-line import/first
import { summarizePortalSync, syncAllLocationsToPortal, syncLocationToPortal } from '@/lib/locations/portal-sync'

const mockedPost = bridgePost as jest.MockedFunction<typeof bridgePost>
const mockedGet = bridgeGet as jest.MockedFunction<typeof bridgeGet>

const location = {
  id: 10,
  external_location_id: 500,
  title: 'Main Clinic',
  address: '1 Main St',
  phone: '7135551234',
  email: 'main@clinic.test',
  opening_hours: '{"v":1,"days":{}}',
  special_hours: null,
}

const row = (overrides: Record<string, unknown> = {}) => ({
  ...location,
  location_code: null,
  location_group: null,
  google_map_url: null,
  is_active: true,
  tenant_id: 1,
  tenant_name: 'Acme',
  tenant_code: 'ACME',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: null,
  ...overrides,
})

beforeEach(() => {
  mockedPost.mockReset()
  mockedGet.mockReset()
})

describe('syncLocationToPortal', () => {
  it('sends the shared fields, hours included, to the bridge sync route', async () => {
    mockedPost.mockResolvedValue({ ok: true, id: '500', action: 'updated' })
    await expect(syncLocationToPortal(location)).resolves.toEqual({
      location_id: 10,
      title: 'Main Clinic',
      status: 'synced',
      action: 'updated',
      portal_location_id: 500,
    })
    expect(mockedPost).toHaveBeenCalledWith('/locations/sync', {
      id: 10,
      external_location_id: 500,
      title: 'Main Clinic',
      address: '1 Main St',
      phone: '7135551234',
      email: 'main@clinic.test',
      opening_hours: '{"v":1,"days":{}}',
      special_hours: null,
    })
  })

  it('reports the bridge’s inline failure reason', async () => {
    mockedPost.mockResolvedValue({ ok: false, reason: 'null value in column "phone"' })
    await expect(syncLocationToPortal(location)).resolves.toMatchObject({
      status: 'failed',
      reason: 'null value in column "phone"',
    })
  })

  it('turns a thrown bridge error into a failed result instead of aborting', async () => {
    mockedPost.mockRejectedValue(new Error('Bridge unreachable'))
    await expect(syncLocationToPortal(location)).resolves.toMatchObject({ status: 'failed', reason: 'Bridge unreachable' })
  })
})

describe('syncAllLocationsToPortal', () => {
  it('pages through every location, inactive ones included, and syncs each', async () => {
    const first = Array.from({ length: 100 }, (_, i) => row({ id: i + 1, external_location_id: i + 1 }))
    const second = [row({ id: 101, external_location_id: null, is_active: false })]
    mockedGet
      .mockResolvedValueOnce({ data: first, total: 101, page: 1, pageSize: 100 })
      .mockResolvedValueOnce({ data: second, total: 101, page: 2, pageSize: 100 })
    mockedPost.mockImplementation(async (_path, payload) => {
      const { id } = payload as { id: number }
      return id === 7 ? { ok: false, reason: 'boom' } : { ok: true, id: String(id), action: 'updated' }
    })

    const results = await syncAllLocationsToPortal()
    expect(mockedGet.mock.calls.map((c) => c[0])).toEqual([
      '/locations?status=all&page=1&pageSize=100',
      '/locations?status=all&page=2&pageSize=100',
    ])
    expect(results).toHaveLength(101)
    expect(summarizePortalSync(results)).toEqual({ total: 101, synced: 100, failed: 1 })
    expect(results.find((r) => r.location_id === 7)).toMatchObject({ status: 'failed', reason: 'boom' })
  })

  it('stops after one page when it holds everything', async () => {
    mockedGet.mockResolvedValueOnce({ data: [row()], total: 1, page: 1, pageSize: 100 })
    mockedPost.mockResolvedValue({ ok: true, id: '500', action: 'updated' })
    await expect(syncAllLocationsToPortal()).resolves.toHaveLength(1)
    expect(mockedGet).toHaveBeenCalledTimes(1)
  })
})
