import type { PartnerLoginAccess } from '@/lib/partner/types'

/** Anything but an explicit 'full' gets the smaller access. */
export const loginAccess = (value: unknown): PartnerLoginAccess => (value === 'full' ? 'full' : 'history')
