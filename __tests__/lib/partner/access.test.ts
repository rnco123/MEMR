import { loginAccess } from '@/lib/partner/access'

it('gives anything unclear the smaller access', () => {
  expect(loginAccess('full')).toBe('full')
  for (const value of ['history', 'FULL', null, undefined]) expect(loginAccess(value)).toBe('history')
})
