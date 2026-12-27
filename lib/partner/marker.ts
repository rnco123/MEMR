import type { User } from '@supabase/supabase-js'

/**
 * Set in app_metadata when a partner login is created. Only the service role can write
 * app_metadata, so the person cannot remove it from their own account.
 */
export const PARTNER_AUTH_METADATA = { partner_login: true } as const

export function isPartnerAuthUser(user: Pick<User, 'app_metadata'> | null | undefined): boolean {
  return user?.app_metadata?.partner_login === true
}
