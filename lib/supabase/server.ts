import { createServerClient } from '@supabase/ssr'
import { AuthError } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { isPartnerAuthUser } from '@/lib/partner/marker'
import { getSupabasePublishableKey, getSupabaseUrl } from '@/lib/supabase/keys'

/**
 * Session client for staff routes. A partner login is treated as signed out here, so
 * no staff route can serve one even if it only checks that somebody is signed in.
 */
export async function createClient() {
  const client = await createSessionClient()
  const getUser = client.auth.getUser.bind(client.auth)
  client.auth.getUser = async (jwt?: string) => {
    const result = await getUser(jwt)
    if (!isPartnerAuthUser(result.data.user)) return result
    return { data: { user: null }, error: new AuthError('Partner logins cannot use staff routes', 401) }
  }
  return client
}

/** Any signed-in user, partners included. Only for lib/partner and /api/partner. */
export async function createSessionClient() {
  const cookieStore = await cookies()

  return createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: any }>) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              // Set cookies with extended expiration (24 hours)
              const cookieOptions = {
                ...options,
                maxAge: options?.maxAge || 86400, // 24 hours in seconds
                expires: options?.expires || new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours from now
                httpOnly: options?.httpOnly !== false,
                secure: process.env.NODE_ENV === 'production',
                sameSite: options?.sameSite || 'lax' as const,
                path: options?.path || '/',
              }
              cookieStore.set(name, value, cookieOptions)
            })
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    }
  )
}
