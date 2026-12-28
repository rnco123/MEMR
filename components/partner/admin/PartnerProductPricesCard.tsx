'use client'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { BUTTON, Card, INPUT, PRIMARY, sendJson } from '@/components/partner/admin/ui'
import { useT } from '@/lib/i18n'
import { centsToInput, dollarsToCents, formatCents } from '@/lib/partner/money'
import { PARTNER_COVERAGES, type PartnerCoverage, type PartnerProductPrice } from '@/lib/partner/types'

type Data = { products: { id: number; name: string; price_cents: number }[]; prices: PartnerProductPrice[] }
type Draft = { price: string; coverage: PartnerCoverage; offered: boolean }

const MAX_RESULTS = 30
const MAX_PER_SAVE = 500

/** Shows the products that have a partner price; the search finds the rest. */
export function PartnerProductPricesCard({ url, canEdit }: { url: string; canEdit: boolean }) {
  const { t } = useT()
  const [data, setData] = useState<Data | null>(null)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [search, setSearch] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    sendJson<{ data: Data }>(url)
      .then((json) => setData(json.data))
      .catch(() => setFailed(true))
  }, [url])

  const saved = useMemo(() => new Map((data?.prices ?? []).map((price) => [price.product_id, price])), [data])
  const rows = useMemo(() => {
    const sold = data?.products ?? []
    const soldIds = new Set(sold.map((product) => product.id))
    const gone = [...saved.values()]
      .filter((price) => !soldIds.has(price.product_id) && price.offered)
      .map((price) => ({ id: price.product_id, name: price.product_name, price_cents: null }))
    const all: { id: number; name: string; price_cents: number | null }[] = [...sold, ...gone]
    const words = search.trim().toLowerCase()
    return words
      ? all.filter((product) => product.name.toLowerCase().includes(words))
      : all.filter((product) => saved.get(product.id)?.offered || product.id in drafts)
  }, [data, saved, search, drafts])
  const shown = search.trim() ? rows.slice(0, MAX_RESULTS) : rows

  const draftOf = (id: number): Draft => {
    const price = saved.get(id)
    return (
      drafts[id] ?? {
        price: price ? centsToInput(price.price_cents) : '',
        coverage: price?.coverage ?? 'covered',
        offered: price?.offered ?? false,
      }
    )
  }
  const edit = (id: number, patch: Partial<Draft>) => setDrafts({ ...drafts, [id]: { ...draftOf(id), ...patch } })

  /** Fills in every product that has no partner price yet; nothing is saved until Save. */
  const unpriced = (data?.products ?? []).filter((product) => !saved.get(product.id)?.offered && !(product.id in drafts))
  const addAll = () => {
    setSearch('')
    setDrafts({
      ...drafts,
      ...Object.fromEntries(
        unpriced.map((product): [number, Draft] => [
          product.id,
          { price: centsToInput(product.price_cents), coverage: saved.get(product.id)?.coverage ?? 'covered', offered: true },
        ])
      ),
    })
  }

  const save = async () => {
    const changed = Object.entries(drafts)
      // A product that was never priced and is not offered has nothing to save.
      .filter(([id, draft]) => saved.has(Number(id)) || draft.offered || draft.price.trim())
      .map(([id, draft]) => ({
        product_id: Number(id),
        price_cents: dollarsToCents(draft.price),
        coverage: draft.coverage,
        offered: draft.offered,
      }))
    if (changed.length === 0) {
      toast.info(t('partners.prices_none'))
      return
    }
    if (changed.some((row) => row.price_cents === null)) {
      toast.error(t('partners.amount_invalid'))
      return
    }
    setBusy(true)
    try {
      // The server takes at most this many at once.
      for (let i = 0; i < changed.length; i += MAX_PER_SAVE) {
        setData((await sendJson<{ data: Data }>(url, 'POST', { prices: changed.slice(i, i + MAX_PER_SAVE) })).data)
      }
      setDrafts({})
      toast.success(t('partners.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('partners.load_failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={t('partners.products_title')}>
      <p className="mb-3 text-sm text-slate-600">{t('partners.products_hint')}</p>
      {canEdit ? null : <p className="mb-3 text-sm text-slate-600">{t('partners.super_only')}</p>}
      {failed ? <p role="alert" className="text-sm text-red-700">{t('partners.load_failed')}</p> : null}
      {!data && !failed ? <p className="text-sm text-slate-600">{t('common.loading')}</p> : null}
      {data ? (
        <input
          type="search"
          className={INPUT}
          placeholder={t('partners.products_search')}
          aria-label={t('partners.products_search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      ) : null}
      {data && canEdit && unpriced.length > 0 ? (
        <button type="button" className={`${BUTTON} mt-3`} disabled={busy} onClick={addAll}>
          {t('partners.products_add_all', { count: unpriced.length })}
        </button>
      ) : null}
      {data && !search.trim() && rows.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">{t('partners.products_empty')}</p>
      ) : null}
      <ul className="divide-y divide-slate-200">
        {shown.map((product) => {
          const draft = draftOf(product.id)
          return (
            <li key={product.id} className="grid items-center gap-2 py-2 sm:grid-cols-[1fr_7rem_14rem_6rem]">
              <span className="text-sm font-medium text-slate-900">
                {product.name}
                <span className="block text-xs font-normal text-slate-600">
                  {product.price_cents === null
                    ? t('partners.products_removed')
                    : t('partners.products_regular', { price: formatCents(product.price_cents) })}
                </span>
              </span>
              <input
                className={INPUT}
                inputMode="decimal"
                placeholder="0.00"
                aria-label={`${product.name}: ${t('partners.price')}`}
                value={draft.price}
                disabled={!canEdit}
                // Typing a price means it should be used.
                onChange={(e) => edit(product.id, { price: e.target.value, offered: e.target.value.trim() !== '' })}
              />
              <select
                className={INPUT}
                aria-label={`${product.name}: ${t('partners.coverage')}`}
                value={draft.coverage}
                disabled={!canEdit}
                onChange={(e) => edit(product.id, { coverage: e.target.value as PartnerCoverage })}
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
                  onChange={(e) => edit(product.id, { offered: e.target.checked })}
                />
                {t('partners.offered')}
              </label>
            </li>
          )
        })}
      </ul>
      {rows.length > shown.length ? (
        <p className="mt-2 text-sm text-slate-600">{t('partners.products_more', { count: MAX_RESULTS })}</p>
      ) : null}
      {canEdit && data ? (
        <button type="button" className={`${PRIMARY} mt-4`} disabled={busy} onClick={save}>
          {t('partners.prices_save')}
        </button>
      ) : null}
    </Card>
  )
}
