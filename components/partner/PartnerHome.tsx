'use client'

import { useT } from '@/lib/i18n'

export function PartnerHome() {
  const { t } = useT()
  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900">{t('partner.home.title')}</h1>
      <p className="mt-2 text-sm text-slate-600">{t('partner.home.empty')}</p>
    </div>
  )
}
