'use client'

import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { getDemoRole, isDemoModeOn, setDemoMode, type DemoRole } from '@/lib/demo/demo-mode'

const ROLES: { role: DemoRole; key: string }[] = [
  { role: 'admin', key: 'admin.demo.role_admin' },
  { role: 'doctor', key: 'admin.demo.role_doctor' },
  { role: 'nurse', key: 'admin.demo.role_nurse' },
]

/**
 * Shown on every page while demo mode is on: says the data is a sample clinic,
 * switches between viewing as the admin, the demo doctor or the demo nurse, and
 * leaves demo mode. Importing lib/demo/demo-mode here installs the demo fetch
 * handler on every page before any page loads data.
 */
export function DemoBanner() {
  const { t } = useT()
  // Read after mount: the switch lives in this browser's storage.
  const [state, setState] = useState<{ on: boolean; role: DemoRole }>({ on: false, role: 'admin' })

  useEffect(() => {
    setState({ on: isDemoModeOn(), role: getDemoRole() })
  }, [])

  if (!state.on) return null

  return (
    <div
      role="status"
      className="relative z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900"
    >
      <span className="font-medium">{t('admin.demo.banner')}</span>
      <span className="inline-flex items-center gap-1.5">
        <span className="text-xs text-amber-800">{t('admin.demo.view_as')}</span>
        <span className="inline-flex rounded-md border border-amber-300 bg-white p-0.5" role="group" aria-label={t('admin.demo.view_as')}>
          {ROLES.map(({ role, key }) => (
            <button
              key={role}
              type="button"
              aria-pressed={state.role === role}
              onClick={() => state.role !== role && setDemoMode(true, role)}
              className={`rounded px-2 py-0.5 text-xs font-semibold transition-colors ${
                state.role === role ? 'bg-amber-500 text-white' : 'text-amber-800 hover:bg-amber-100'
              }`}
            >
              {t(key)}
            </button>
          ))}
        </span>
      </span>
      <button
        type="button"
        onClick={() => setDemoMode(false)}
        className="rounded-md border border-amber-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
      >
        {t('admin.demo.exit')}
      </button>
    </div>
  )
}
