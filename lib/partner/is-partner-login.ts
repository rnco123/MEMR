import type { SupabaseClient } from '@supabase/supabase-js'

/** Whether the signed-in user is a partner login. Used for routing only, never to grant access. */
export async function isPartnerLogin(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_partner_login')
  return !error && data === true
}
