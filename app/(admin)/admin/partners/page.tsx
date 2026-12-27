'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { LoadingSpinner } from '@/components/LoadingSpinner'
import { withRoleProtection } from '@/lib/hoc/withRoleProtection'
import { useT } from '@/lib/i18n'
import { UserRole } from '@/lib/roles'

type PartnerRow = {
  id: number
  name: string
  tenant_code: string
  status: 'active' | 'suspended'
  location_count: number
  user_count: number
}

function AdminPartnersPage() {
  const { t } = useT()
  const [rows, setRows] = useState<PartnerRow[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    fetch('/api/admin/partners', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((json) => setRows(json.data))
      .catch(() => setError(true))
  }, [])

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-semibold text-slate-900">{t('partners.title')}</h1>
      <p className="mt-1 text-sm text-slate-600">{t('partners.subtitle')}</p>
      <p className="mt-1 text-sm text-slate-600">{t('partners.add_hint')}</p>
      {error ? <p role="alert" className="mt-6 text-sm text-red-700">{t('partners.load_failed')}</p> : null}
      {!rows && !error ? <LoadingSpinner message={t('common.loading')} /> : null}
      {rows?.length === 0 ? <p className="mt-6 text-sm text-slate-600">{t('partners.none')}</p> : null}
      <ul className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white empty:hidden">
        {(rows ?? []).map((row) => (
          <li key={row.id}>
            <Link href={`/admin/partners/${row.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 hover:bg-slate-50">
              <span className="min-w-0 flex-1 font-medium text-slate-900">
                {row.name} <span className="font-normal text-slate-500">({row.tenant_code})</span>
              </span>
              <span className="text-sm text-slate-600">{t('partners.locations_count', { count: row.location_count })}</span>
              <span className="text-sm text-slate-600">{t('partners.users_count', { count: row.user_count })}</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  row.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {t(`partners.status.${row.status}`)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default withRoleProtection(AdminPartnersPage, { allowedRoles: [UserRole.ADMIN] })
