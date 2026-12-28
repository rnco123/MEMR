import { PartnerHistory } from '@/components/partner/PartnerHistory'
import { PartnerHome } from '@/components/partner/PartnerHome'
import { getPartnerAccess } from '@/lib/partner/auth'

export default async function PartnerPage() {
  const access = await getPartnerAccess()
  // The layout shows sign-in and refusals; this only picks the page.
  if (access.state !== 'ok') return null
  return access.context.access === 'full' ? <PartnerHome /> : <PartnerHistory />
}
