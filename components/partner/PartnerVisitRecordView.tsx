'use client'

import { useEffect, useState } from 'react'
import { sendJson } from '@/components/partner/admin/ui'
import { useT } from '@/lib/i18n'
import { formatCents } from '@/lib/partner/money'
import type { PartnerVisitRecord } from '@/lib/partner/types'

const block = (event: React.SyntheticEvent) => event.preventDefault()

/**
 * Read-only visit details. There is no download, and copying and printing are switched off;
 * a photo of the screen cannot be prevented, which is why every opening is logged.
 */
export function PartnerVisitRecordView({ bookingId }: { bookingId: number }) {
  const { t } = useT()
  const [record, setRecord] = useState<PartnerVisitRecord | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    sendJson<{ data: PartnerVisitRecord }>(`/api/partner/bookings/${bookingId}/record`)
      .then((json) => current && setRecord(json.data))
      .catch((e: Error) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [bookingId])

  if (error) return <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>
  if (!record) return <p className="mt-3 text-sm text-slate-600">{t('common.loading')}</p>

  const note = record.note
  return (
    <div
      className="mt-3 select-none space-y-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-800 print:hidden"
      onCopy={block}
      onCut={block}
      onDragStart={block}
      onContextMenu={block}
    >
      {!record.finished ? <p>{t('partner.record.not_finished')}</p> : null}
      {note
        ? (['subjective', 'objective', 'assessment', 'plan'] as const).map((key) =>
            note[key]?.trim() ? (
              <Part key={key} title={t(`partner.record.${key}`)}>
                <p className="whitespace-pre-wrap break-words">{note[key]}</p>
              </Part>
            ) : null
          )
        : record.finished ? <p>{t('partner.record.no_note')}</p> : null}
      <List title={t('partner.record.diagnoses')} rows={record.diagnoses.map((d) => [d.code, d.name].filter(Boolean).join(' '))} />
      <List
        title={t('partner.record.prescriptions')}
        rows={record.prescriptions.map((rx) => [rx.name, rx.dosage, rx.instructions].filter(Boolean).join(', '))}
      />
      <List title={t('partner.record.labs')} rows={record.labs.map((lab) => (lab.qty > 1 ? `${lab.name} x ${lab.qty}` : lab.name))} />
      <List
        title={t('partner.record.bill')}
        rows={record.bill.map(
          (item) =>
            `${item.item_name}, ${formatCents(item.amount_cents)}${item.approved_by ? ` (${t('partner.credit.approved_by', { name: item.approved_by })})` : ''}`
        )}
      />
    </div>
  )
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="font-semibold text-slate-900">{title}</h3>
      {children}
    </div>
  )
}

function List({ title, rows }: { title: string; rows: string[] }) {
  if (rows.length === 0) return null
  return (
    <Part title={title}>
      <ul className="list-disc pl-5">
        {rows.map((row, i) => (
          <li key={i} className="break-words">{row}</li>
        ))}
      </ul>
    </Part>
  )
}
