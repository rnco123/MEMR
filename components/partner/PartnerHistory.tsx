'use client'

import { PartnerCreditSection } from '@/components/partner/PartnerCreditSection'
import { useT } from '@/lib/i18n'

/** The whole partner area for a "sales history only" login. */
export function PartnerHistory() {
  const { t } = useT()
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{t('partner.history.title')}</h1>
        <p className="mt-1 text-sm text-slate-600">{t('partner.history.intro')}</p>
      </div>
      <PartnerCreditSection />
    </div>
  )
}
