import { redirect } from 'next/navigation'
import { PartnerDenied } from '@/components/partner/PartnerDenied'
import { PartnerShell } from '@/components/partner/PartnerShell'
import { TwoFactorStep } from '@/components/partner/TwoFactorStep'
import { getPartnerAccess } from '@/lib/partner/auth'

export const dynamic = 'force-dynamic'

/** The page-side half of the partner guard; /api/partner routes check again themselves. */
export default async function PartnerLayout({ children }: { children: React.ReactNode }) {
  const access = await getPartnerAccess()
  if (access.state === 'signed_out') redirect('/login')
  if (access.state === 'ok') {
    return (
      <PartnerShell partnerName={access.context.tenantName} userName={access.context.fullName}>
        {children}
      </PartnerShell>
    )
  }
  if (access.reason === 'not_partner') redirect('/login')
  if (access.reason === 'two_factor_required') return <TwoFactorStep />
  return <PartnerDenied reason={access.reason} />
}
