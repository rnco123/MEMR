'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { BUTTON, Card, Field, INPUT, PRIMARY, sendJson } from '@/components/partner/admin/ui'
import { useT } from '@/lib/i18n'
import type { PartnerUserRow } from '@/lib/partner/types'

const parseCountries = (text: string) => text.split(/[\s,;]+/).filter(Boolean)
const blank = { full_name: '', email: '', password: '', countries: '' }

export function PartnerUsersCard({
  url,
  users,
  onChange,
}: {
  url: string
  users: PartnerUserRow[]
  onChange: (users: PartnerUserRow[]) => void
}) {
  const { t, language } = useT()
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState<{ uid: string; countries: string } | null>(null)

  const send = async (method: 'POST' | 'PATCH', body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const json = await sendJson<{ data: PartnerUserRow[] }>(url, method, body)
      onChange(json.data)
      toast.success(t('partners.saved'))
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('partners.load_failed'))
      return false
    } finally {
      setBusy(false)
    }
  }

  const add = async (event: React.FormEvent) => {
    event.preventDefault()
    if (await send('POST', { ...form, countries: parseCountries(form.countries) })) {
      setForm(blank)
      setAdding(false)
    }
  }

  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(language === 'es' ? 'es-US' : 'en-US')

  return (
    <Card title={t('partners.users')}>
      {users.length === 0 ? <p className="text-sm text-slate-600">{t('partners.users_none')}</p> : null}
      <ul className="divide-y divide-slate-200">
        {users.map((user) => (
          <li key={user.uid} className="py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">
                  {user.full_name}
                  {user.active ? null : (
                    <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-700">{t('partners.user_off')}</span>
                  )}
                </p>
                <p className="break-all text-sm text-slate-600">{user.email}</p>
                {user.access === 'history' ? <p className="text-xs text-slate-600">{t('partners.access_history')}</p> : null}
                <p className="text-xs text-slate-600">
                  {user.countries.length === 0
                    ? t('partners.countries_us')
                    : user.countries
                        .map((c) => t('partners.approved_on', { country: c.country, date: formatDate(c.approved_at) }))
                        .join(', ')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={BUTTON}
                  disabled={busy}
                  onClick={() => setEditing({ uid: user.uid, countries: user.countries.map((c) => c.country).join(', ') })}
                >
                  {t('partners.edit_countries')}
                </button>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t('partners.reset_2fa_confirm', { name: user.full_name }))) {
                      void send('PATCH', { uid: user.uid, reset_two_factor: true })
                    }
                  }}
                >
                  {t('partners.reset_2fa')}
                </button>
                <button type="button" className={BUTTON} disabled={busy} onClick={() => send('PATCH', { uid: user.uid, active: !user.active })}>
                  {t(user.active ? 'partners.deactivate' : 'partners.reactivate')}
                </button>
              </div>
            </div>
            {editing?.uid === user.uid ? (
              <form
                className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start"
                onSubmit={async (event) => {
                  event.preventDefault()
                  if (await send('PATCH', { uid: user.uid, countries: parseCountries(editing.countries) })) setEditing(null)
                }}
              >
                <div className="flex-1">
                  <Field label={t('partners.countries')} hint={t('partners.countries_hint')}>
                    <input className={INPUT} value={editing.countries} onChange={(e) => setEditing({ ...editing, countries: e.target.value })} />
                  </Field>
                </div>
                <div className="flex gap-2 sm:pt-6">
                  <button type="submit" className={PRIMARY} disabled={busy}>{t('common.save')}</button>
                  <button type="button" className={BUTTON} onClick={() => setEditing(null)}>{t('common.cancel')}</button>
                </div>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <form onSubmit={add} className="mt-4 grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2">
          <Field label={t('partners.full_name')}>
            <input required className={INPUT} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          </Field>
          <Field label={t('partners.email')}>
            <input required type="email" autoComplete="off" className={INPUT} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={t('partners.password')} hint={t('partners.password_hint')}>
            <input required type="password" autoComplete="new-password" className={INPUT} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          <Field label={t('partners.countries')} hint={t('partners.countries_hint')}>
            <input className={INPUT} value={form.countries} onChange={(e) => setForm({ ...form, countries: e.target.value })} />
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" className={PRIMARY} disabled={busy}>{t('partners.add_user')}</button>
            <button type="button" className={BUTTON} onClick={() => setAdding(false)}>{t('common.cancel')}</button>
          </div>
        </form>
      ) : (
        <button type="button" className={`${PRIMARY} mt-4`} onClick={() => setAdding(true)}>
          {t('partners.add_user')}
        </button>
      )}
    </Card>
  )
}
