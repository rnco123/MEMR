/** @jest-environment node */
import type { NextRequest } from 'next/server'
import { PATCH } from '@/app/api/admin/users/route'

const uid = '11111111-1111-4111-8111-111111111111'
const updateAuth = jest.fn().mockResolvedValue({ error: null })
const updateProfile = jest.fn()
const syncStaffRecord = jest.fn()
const syncUserLocations = jest.fn()
let targetRole = 'clinic_manager'

jest.mock('@/lib/admin-auth', () => ({ requireAdminUser: async () => ({ id: 'admin-1' }) }))
jest.mock('@/lib/audit-server', () => ({ logAuditEvent: jest.fn() }))
jest.mock('@/lib/users/staff-sync', () => ({
  syncStaffRecord: (...args: unknown[]) => syncStaffRecord(...args),
  syncUserLocations: (...args: unknown[]) => syncUserLocations(...args),
}))
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    auth: { admin: { updateUserById: (...args: unknown[]) => updateAuth(...args) } },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { uid, role: targetRole, full_name: 'Sam', email: 'sam@example.com', active: true },
            error: null,
          }),
        }),
      }),
      update: (values: unknown) => {
        updateProfile(values)
        return { eq: async () => ({ error: null }) }
      },
    }),
  }),
}))

const patch = (body: object) =>
  PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ uid, ...body }) }) as NextRequest)

describe('editing a clinic manager in Admin > Users', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    targetRole = 'clinic_manager'
  })
  test('resets the password', async () => {
    expect((await patch({ password: 'Abcdef1!' })).status).toBe(200)
    expect(updateAuth).toHaveBeenCalledWith(uid, { password: 'Abcdef1!' })
  })
  test('changes the name without creating a nurse or doctor record', async () => {
    expect((await patch({ full_name: 'Sam Lee' })).status).toBe(200)
    expect(updateProfile).toHaveBeenCalledWith({ full_name: 'Sam Lee' })
    expect(syncStaffRecord).not.toHaveBeenCalled()
  })
  test('deactivates and blocks sign-in', async () => {
    expect((await patch({ active: false })).status).toBe(200)
    expect(updateProfile).toHaveBeenCalledWith({ active: false })
    expect(updateAuth).toHaveBeenCalledWith(uid, { ban_duration: '876000h' })
  })
  test('refuses a role or location change', async () => {
    expect((await patch({ role: 'doctor' })).status).toBe(400)
    expect((await patch({ location_ids: [1] })).status).toBe(400)
    expect(updateProfile).not.toHaveBeenCalled()
    expect(syncUserLocations).not.toHaveBeenCalled()
  })
  test('nobody can be made a clinic manager, and admins stay protected', async () => {
    targetRole = 'nurse'
    expect((await patch({ role: 'clinic_manager' })).status).toBe(400)
    targetRole = 'admin'
    expect((await patch({ password: 'Abcdef1!' })).status).toBe(400)
    expect(updateAuth).not.toHaveBeenCalled()
  })
})
