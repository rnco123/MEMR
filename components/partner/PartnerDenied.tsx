'use client'

import { useAuth } from '@/lib/auth-context'
import { useT } from '@/lib/i18n'
import type { PartnerDenial } from '@/lib/partner/access'

export function PartnerDenied({ reason }: { reason: Exclude<PartnerDenial, 'not_partner' | 'two_factor_required'> }) {
  const { t } = useT()
  const { signOut } = useAuth()
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-slate-50 px-4">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900">{t(`partner.denied.${reason}.title`)}</h1>
        <p className="mt-2 text-sm text-slate-600">{t(`partner.denied.${reason}.body`)}</p>
        <button
          type="button"
          onClick={() => signOut()}
          className="mt-6 h-11 rounded-lg border border-slate-300 px-5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          {t('common.sign_out')}
        </button>
      </div>
    </main>
  )
}
