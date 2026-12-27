import 'server-only'
import path from 'node:path'
import { open, type CountryResponse, type Reader } from 'maxmind'
import { isDevelopment } from '@/lib/config/environment'

// Looked up on this server from a bundled public-domain file: no visitor address is
// sent to anyone. Update the npm package now and then to keep the ranges current.
const DB_PATH = path.join(
  process.cwd(),
  'node_modules/@ip-location-db/geo-whois-asn-country-mmdb/geo-whois-asn-country.mmdb'
)

type CountryRecord = CountryResponse & { country_code?: string }
let reader: Promise<Reader<CountryRecord>> | null = null

const LOCAL = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|::ffff:127\.|f[cd])/i

/**
 * Railway's edge sets x-real-ip to the connecting address. x-forwarded-for is not used
 * for this decision because a client can send its own first entry.
 */
export function clientIp(headers: Headers): string | null {
  return headers.get('x-real-ip')?.trim() || null
}

/** Two-letter country, or null when it cannot be determined (callers must refuse null). */
export async function countryForRequest(headers: Headers): Promise<string | null> {
  const ip = clientIp(headers)
  if (isDevelopment && (!ip || LOCAL.test(ip))) return 'US'
  if (!ip) return null
  try {
    reader ??= open<CountryRecord>(DB_PATH)
    const record = (await reader).get(ip.replace(/^::ffff:/i, ''))
    return record?.country_code ?? record?.country?.iso_code ?? null
  } catch (e) {
    reader = null
    console.error('[partner/country] lookup failed:', e instanceof Error ? e.message : e)
    return null
  }
}
