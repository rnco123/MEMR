import 'server-only'
import { sendEmail } from '@/lib/email/resend-client'
import type { PartnerEmail } from '@/lib/partner/emails'
import type { createAdminClient } from '@/lib/supabase/admin'

type Admin = ReturnType<typeof createAdminClient>
export type NoticeCounts = { sent: number; failed: number }

/** Emails each recipient once per notice, however many servers or runs try. */
export async function sendNotice(
  admin: Admin,
  tenantId: number,
  noticeKey: string,
  recipients: string[],
  build: () => PartnerEmail | Promise<PartnerEmail>
): Promise<NoticeCounts> {
  const counts = { sent: 0, failed: 0 }
  const keys = new Map([...new Set(recipients)].map((to) => [`${noticeKey}:${to}`, to]))
  if (keys.size === 0) return counts
  const { data: done, error } = await admin
    .from('partner_notices')
    .select('notice_key')
    .eq('tenant_id', tenantId)
    .eq('state', 'sent')
    .in('notice_key', [...keys.keys()])
  if (error) throw error
  for (const row of done ?? []) keys.delete(row.notice_key as string)
  if (keys.size === 0) return counts

  const email = await build()
  for (const [key, to] of keys) {
    const claim = await admin.rpc('partner_claim_notice', { p_tenant_id: tenantId, p_notice_key: key })
    if (claim.error) throw claim.error
    if (claim.data !== true) continue
    const failure = await sendEmail({ to, ...email }).then(
      () => null,
      (e: unknown) => (e instanceof Error ? e.message : 'Failed to send').slice(0, 500)
    )
    const { error: saveError } = await admin
      .from('partner_notices')
      .update({ state: failure ? 'failed' : 'sent', error: failure, updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId)
      .eq('notice_key', key)
    if (saveError) throw saveError
    counts[failure ? 'failed' : 'sent'] += 1
  }
  return counts
}
