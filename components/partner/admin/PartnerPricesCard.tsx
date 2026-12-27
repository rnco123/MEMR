'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Card, INPUT, PRIMARY, sendJson } from '@/components/partner/admin/ui'
import { formatClinicDateTimeForLanguage } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import { centsToInput, dollarsToCents, formatCents } from '@/lib/partner/money'
import { PARTNER_COVERAGES, type PartnerCoverage, type PartnerPrice } from '@/lib/partner/types'

type Prices = { services: { id: number; title_en: string; title_es: string | null }[]; history: PartnerPrice[] }
type Draft = { price: string; coverage: PartnerCoverage; offered: boolean }

export function PartnerPricesCard({ url, canEdit }: { url: string; canEdit: boolean }) {
  const { t, language } = useT()
  const [data, setData] = useState<Prices | null>(null)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    sendJson<{ data: Prices }>(url)
      .then((json) => setData(json.data))
      .catch(() => setFailed(true))
  }, [url])

  // The history is newest first, so the first row seen for a service is its current price.
  const current = useMemo(() => {
    const map = new Map<number, PartnerPrice>()
    for (const row of data?.history ?? []) if (!map.has(row.service_id)) map.set(row.service_id, row)
    return map
  }, [data])

  const title = (id: number) => {
    const service = data?.services.find((s) => s.id === id)
    return (language === 'es' && service?.title_es) || service?.title_en || `#${id}`
  }
  const draftOf = (id: number): Draft => {
    const saved = current.get(id)
    return (
      drafts[id] ?? {
        price: saved ? centsToInput(saved.price_cents) : '',
        coverage: saved?.coverage ?? 'covered',
        offered: saved?.offered ?? false,
      }
    )
  }
  const edit = (id: number, patch: Partial<Draft>) => setDrafts({ ...drafts, [id]: { ...draftOf(id), ...patch } })

  const save = async () => {
    const rows = Object.entries(drafts)
      // A service that was never priced and is not offered has nothing to save.
      .filter(([id, draft]) => current.has(Number(id)) || draft.offered || draft.price.trim())
      .map(([id, draft]) => ({
        service_id: Number(id),
        price_cents: dollarsToCents(draft.price),
        coverage: draft.coverage,
        offered: draft.offered,
      }))
    if (rows.length === 0) {
      toast.info(t('partners.prices_none'))
      return
    }
    if (rows.some((row) => row.price_cents === null)) {
      toast.error(t('partners.amount_invalid'))
      return
    }
    setBusy(true)
    try {
      const json = await sendJson<{ data: Prices }>(url, 'POST', { prices: rows })
      setData(json.data)
      setDrafts({})
      toast.success(t('partners.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('partners.load_failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={t('partners.prices')}>
      <p className="mb-3 text-sm text-slate-600">{t(canEdit ? 'partners.prices_hint' : 'partners.super_only')}</p>
      {failed ? <p role="alert" className="text-sm text-red-700">{t('partners.load_failed')}</p> : null}
      {!data && !failed ? <p className="text-sm text-slate-600">{t('common.loading')}</p> : null}
      <ul className="divide-y divide-slate-200">
        {data?.services.map((service) => {
          const draft = draftOf(service.id)
          const name = title(service.id)
          return (
            <li key={service.id} className="grid items-center gap-2 py-2 sm:grid-cols-[1fr_7rem_14rem_6rem]">
              <span className="text-sm font-medium text-slate-900">{name}</span>
              <input
                className={INPUT}
                inputMode="decimal"
                placeholder="0.00"
                aria-label={`${name}: ${t('partners.price')}`}
                value={draft.price}
                disabled={!canEdit}
                onChange={(e) => edit(service.id, { price: e.target.value })}
              />
              <select
                className={INPUT}
                aria-label={`${name}: ${t('partners.coverage')}`}
                value={draft.coverage}
                disabled={!canEdit}
                onChange={(e) => edit(service.id, { coverage: e.target.value as PartnerCoverage })}
              >
                {PARTNER_COVERAGES.map((coverage) => (
                  <option key={coverage} value={coverage}>{t(`partner.coverage.${coverage}`)}</option>
                ))}
              </select>
              <label className="flex min-h-[2.25rem] items-center gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-purple-700"
                  checked={draft.offered}
                  disabled={!canEdit}
                  onChange={(e) => edit(service.id, { offered: e.target.checked })}
                />
                {t('partners.offered')}
              </label>
            </li>
          )
        })}
      </ul>
      {canEdit && data ? (
        <button type="button" className={`${PRIMARY} mt-4`} disabled={busy} onClick={save}>
          {t('partners.prices_save')}
        </button>
      ) : null}
      {data && data.history.length > 0 ? (
        <details className="mt-4 text-sm text-slate-700">
          <summary className="cursor-pointer font-medium">{t('partners.price_history')}</summary>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {data.history.map((row) => (
              <li key={row.id}>
                {formatClinicDateTimeForLanguage(row.created_at, language)}: {title(row.service_id)},{' '}
                {formatCents(row.price_cents)}, {t(row.offered ? `partner.coverage.${row.coverage}` : 'partners.not_offered')}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  )
}
