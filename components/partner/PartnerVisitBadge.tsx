'use client'

import { useT } from '@/lib/i18n'

type Props = { partner?: { name: string; reason: string } }

/** Shows which organization booked and pays for a visit. Nothing on ordinary visits. */
export function PartnerVisitBadge({ partner }: Props) {
  const { t } = useT()
  if (!partner) return null
  return (
    <span
      title={t('partner_visit.hint', { name: partner.name })}
      className="inline-flex max-w-[10rem] items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800"
    >
      <span className="truncate">{partner.name}</span>
    </span>
  )
}

export function PartnerVisitReason({ partner }: Props) {
  const { t } = useT()
  if (!partner) return null
  return (
    <p className="mb-2 line-clamp-2 text-xs font-normal text-slate-700">
      <span className="font-semibold">{t('partner_visit.reason')}</span> {partner.reason}
    </p>
  )
}
