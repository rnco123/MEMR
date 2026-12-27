/**
 * The admins who will control partner money settings (billing email, prices, credit).
 *
 * A fixed list, like the release logs owner, rather than a profiles column: users can
 * update their own profiles row, so a flag there could be self-granted. Compare only
 * against the signed-in auth user's email, never an email read from profiles.
 */
export const SUPER_ADMIN_EMAILS: readonly string[] = ['mack@myclinicmd.com', 'raheel@myclinicmd.com']

export function isSuperAdmin(user: { email?: string | null } | null | undefined): boolean {
  return SUPER_ADMIN_EMAILS.includes((user?.email ?? '').trim().toLowerCase())
}
