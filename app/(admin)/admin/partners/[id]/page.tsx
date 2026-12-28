'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { LoadingSpinner } from '@/components/LoadingSpinner'
import { PartnerCreditCard } from '@/components/partner/admin/PartnerCreditCard'
import { PartnerPricesCard } from '@/components/partner/admin/PartnerPricesCard'
import { PartnerProductPricesCard } from '@/components/partner/admin/PartnerProductPricesCard'
import { PartnerUsersCard } from '@/components/partner/admin/PartnerUsersCard'
import { BUTTON, Card, Field, INPUT, PRIMARY, sendJson } from '@/components/partner/admin/ui'
import { withRoleProtection } from '@/lib/hoc/withRoleProtection'
import { useT } from '@/lib/i18n'
import { centsToInput, dollarsToCents } from '@/lib/partner/money'
import type { PartnerSettings, PartnerUserRow } from '@/lib/partner/types'
import { UserRole } from '@/lib/roles'

type PartnerDetail = {
  tenant: { id: number; name: string; tenant_code: string }
  settings: PartnerSettings
  location_ids: number[]
  users: PartnerUserRow[]
  clinics: { tenant_id: number; tenant_name: string; locations: { id: number; title: string }[] }[]
  can_edit_billing: boolean
}

function AdminPartnerPage() {
  const { t } = useT()
  const { id } = useParams<{ id: string }>()
  const url = `/api/admin/tenants/${id}/partner`
  const [data, setData] = useState<PartnerDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [details, setDetails] = useState({ legal_name: '', contact_name: '', contact_email: '', contact_phone: '' })
  const [billing, setBilling] = useState({ emails: '', monthly: '', low: '' })
  const [locationIds, setLocationIds] = useState<number[]>([])
  const [reason, setReason] = useState('')

  const fill = useCallback((next: PartnerDetail) => {
    setData(next)
    const s = next.settings
    setDetails({
      legal_name: s.legal_name ?? '',
      contact_name: s.contact_name ?? '',
      contact_email: s.contact_email ?? '',
      contact_phone: s.contact_phone ?? '',
    })
    setBilling({
      emails: s.billing_emails.join('\n'),
      monthly: centsToInput(s.monthly_amount_cents),
      low: centsToInput(s.low_credit_alert_cents),
    })
    setLocationIds(next.location_ids)
  }, [])

  const load = useCallback(() => {
    sendJson<{ data: PartnerDetail }>(url)
      .then((json) => fill(json.data))
      .catch(() => setFailed(true))
  }, [url, fill])
  useEffect(load, [load])

  /** Saves one card and keeps unsaved edits in the others. */
  const save = async (patch: Record<string, unknown>) => {
    if (!data) return
    setBusy(true)
    try {
      const json = await sendJson<{ data: Pick<PartnerDetail, 'settings' | 'location_ids'> }>(url, 'PATCH', patch)
      setData({ ...data, ...json.data })
      setReason('')
      toast.success(t('partners.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('partners.load_failed'))
    } finally {
      setBusy(false)
    }
  }

  const saveBilling = () => {
    const monthly = dollarsToCents(billing.monthly)
    const low = dollarsToCents(billing.low)
    if (monthly === null || low === null) {
      toast.error(t('partners.amount_invalid'))
      return
    }
    void save({
      billing_emails: billing.emails.split(/[\s,;]+/).filter(Boolean),
      monthly_amount_cents: monthly,
      low_credit_alert_cents: low,
    })
  }

  const sendTest = async () => {
    setBusy(true)
    try {
      await sendJson(`${url}/test-email`, 'POST')
      toast.success(t('partners.test_sent'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('partners.load_failed'))
    } finally {
      setBusy(false)
    }
  }

  if (failed) return <p role="alert" className="text-sm text-red-700">{t('partners.load_failed')}</p>
  if (!data) return <LoadingSpinner message={t('common.loading')} />

  const active = data.settings.status === 'active'
  const locked = !data.can_edit_billing

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-10">
      <div>
        <Link href="/admin/partners" className="text-sm font-medium text-purple-700 hover:underline">
          {t('partners.back')}
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">
          {data.tenant.name} <span className="font-normal text-slate-500">({data.tenant.tenant_code})</span>
        </h1>
      </div>

      <Card title={t('partners.access')}>
        <p className="text-sm text-slate-700">
          <strong>{t(`partners.status.${data.settings.status}`)}.</strong>{' '}
          {t(active ? 'partners.access_on' : 'partners.access_off')}{' '}
          {!active && data.settings.status_reason ? data.settings.status_reason : null}
        </p>
        {active ? (
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Field label={t('partners.suspend_reason')}>
                <input className={INPUT} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
              </Field>
            </div>
            <button
              type="button"
              className="h-10 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              disabled={busy || !reason.trim()}
              onClick={() => save({ status: 'suspended', status_reason: reason })}
            >
              {t('partners.suspend')}
            </button>
          </div>
        ) : (
          <div className="mt-3">
            <button type="button" className={PRIMARY} disabled={busy || locked} onClick={() => save({ status: 'active' })}>
              {t('partners.activate')}
            </button>
            {locked ? <p className="mt-2 text-xs text-slate-600">{t('partners.super_only')}</p> : null}
          </div>
        )}
      </Card>

      <PartnerCreditCard
        url={url}
        canEdit={data.can_edit_billing}
        locations={data.clinics.flatMap((clinic) => clinic.locations).filter((l) => data.location_ids.includes(l.id))}
        refreshKey={JSON.stringify(data.settings)}
        onEnded={load}
      />

      <Card title={t('partners.details')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['legal_name', 'contact_name', 'contact_email', 'contact_phone'] as const).map((key) => (
            <Field key={key} label={t(`partners.${key}`)}>
              <input
                className={INPUT}
                type={key === 'contact_email' ? 'email' : 'text'}
                value={details[key]}
                onChange={(e) => setDetails({ ...details, [key]: e.target.value })}
              />
            </Field>
          ))}
        </div>
        <button type="button" className={`${PRIMARY} mt-4`} disabled={busy} onClick={() => save(details)}>
          {t('common.save')}
        </button>
      </Card>

      <Card title={t('partners.billing')}>
        {locked ? <p className="mb-3 text-sm text-slate-600">{t('partners.super_only')}</p> : null}
        <Field label={t('partners.billing_emails')} hint={t('partners.billing_emails_hint')}>
          <textarea
            className={`${INPUT} h-24 py-2`}
            value={billing.emails}
            disabled={locked}
            onChange={(e) => setBilling({ ...billing, emails: e.target.value })}
          />
        </Field>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label={t('partners.monthly_amount')}>
            <input className={INPUT} inputMode="decimal" value={billing.monthly} disabled={locked} onChange={(e) => setBilling({ ...billing, monthly: e.target.value })} />
          </Field>
          <Field label={t('partners.low_credit')}>
            <input className={INPUT} inputMode="decimal" value={billing.low} disabled={locked} onChange={(e) => setBilling({ ...billing, low: e.target.value })} />
          </Field>
        </div>
        {locked ? null : (
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={busy} onClick={saveBilling}>
              {t('common.save')}
            </button>
            <button type="button" className={BUTTON} disabled={busy || data.settings.billing_emails.length === 0} onClick={sendTest}>
              {t('partners.test_email')}
            </button>
          </div>
        )}
      </Card>

      <Card title={t('partners.locations')}>
        <div className="space-y-5">
          {data.clinics.map((clinic) => {
            const ids = clinic.locations.map((l) => l.id)
            const all = ids.every((locationId) => locationIds.includes(locationId))
            return (
              <fieldset key={clinic.tenant_id}>
                <legend className="text-sm font-semibold text-slate-900">{clinic.tenant_name}</legend>
                <button
                  type="button"
                  className="mt-1 text-sm font-medium text-purple-700 hover:underline"
                  onClick={() =>
                    setLocationIds(all ? locationIds.filter((x) => !ids.includes(x)) : [...new Set([...locationIds, ...ids])])
                  }
                >
                  {t(all ? 'partners.clear_all' : 'partners.select_all')}
                </button>
                <div className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                  {clinic.locations.map((location) => (
                    <label key={location.id} className="flex min-h-[2.25rem] items-center gap-2 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-purple-700"
                        checked={locationIds.includes(location.id)}
                        onChange={(e) =>
                          setLocationIds(
                            e.target.checked ? [...locationIds, location.id] : locationIds.filter((x) => x !== location.id)
                          )
                        }
                      />
                      {location.title}
                    </label>
                  ))}
                </div>
              </fieldset>
            )
          })}
        </div>
        <button type="button" className={`${PRIMARY} mt-4`} disabled={busy} onClick={() => save({ location_ids: locationIds })}>
          {t('common.save')}
        </button>
      </Card>

      <PartnerPricesCard url={`${url}/prices`} canEdit={!locked} />

      <PartnerProductPricesCard url={`${url}/product-prices`} canEdit={!locked} />

      <PartnerUsersCard url={`${url}/users`} users={data.users} onChange={(users) => setData({ ...data, users })} />
    </div>
  )
}

export default withRoleProtection(AdminPartnerPage, { allowedRoles: [UserRole.ADMIN] })
