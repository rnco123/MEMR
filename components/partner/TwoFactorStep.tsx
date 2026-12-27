'use client'

import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/lib/auth-context'
import { useT } from '@/lib/i18n'

type Step =
  | { step: 'verify'; factor_id: string }
  | { step: 'enrol'; factor_id: string; qr_code: string; secret: string }

export function TwoFactorStep() {
  const { t } = useT()
  const { signOut } = useAuth()
  const [step, setStep] = useState<Step | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Enrolling creates an authenticator, so React's double mount in dev must not repeat it.
  const requested = useRef(false)

  useEffect(() => {
    if (requested.current) return
    requested.current = true
    fetch('/api/partner/two-factor', { credentials: 'include', cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json()
        if (!res.ok) throw new Error(json.error)
        setStep(json as Step)
      })
      .catch((e: Error) => setError(e.message || 'Could not load. Please refresh.'))
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!step) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/partner/two-factor', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ factor_id: step.factor_id, code }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || t('partner.two_factor.failed'))
      window.location.assign('/partner')
    } catch (e) {
      setError(e instanceof Error ? e.message : t('partner.two_factor.failed'))
      setCode('')
      setSaving(false)
    }
  }

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-slate-50 px-4 py-8">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">
          {t(step?.step === 'enrol' ? 'partner.two_factor.enrol_title' : 'partner.two_factor.title')}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {t(step?.step === 'enrol' ? 'partner.two_factor.enrol_body' : 'partner.two_factor.body')}
        </p>
        {step?.step === 'enrol' ? (
          <div className="mt-5">
            {/* eslint-disable-next-line @next/next/no-img-element -- inline data URI from the auth server */}
            <img src={step.qr_code} alt={t('partner.two_factor.qr_alt')} className="mx-auto h-48 w-48" />
            <p className="mt-3 text-xs text-slate-500">{t('partner.two_factor.manual')}</p>
            <code className="mt-1 block break-all rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-800">{step.secret}</code>
          </div>
        ) : null}
        <label htmlFor="two-factor-code" className="mt-5 block text-sm font-medium text-slate-700">
          {t('partner.two_factor.code')}
        </label>
        <input
          id="two-factor-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          className="mt-1 h-12 w-full rounded-lg border border-slate-300 px-3 text-center text-xl tabular-nums tracking-[0.4em] text-slate-900 focus:border-[#2E6EF3] focus:outline-none focus:ring-4 focus:ring-[#2E6EF3]/15"
        />
        {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
        <button
          type="submit"
          disabled={!step || saving || code.length !== 6}
          className="mt-5 h-11 w-full rounded-lg bg-[#2E6EF3] text-sm font-semibold text-white hover:bg-[#2459c9] disabled:opacity-50"
        >
          {saving ? t('common.loading') : t('partner.two_factor.submit')}
        </button>
        <button type="button" onClick={() => signOut()} className="mt-3 h-10 w-full text-sm font-medium text-slate-600 hover:text-slate-900">
          {t('common.sign_out')}
        </button>
      </form>
    </main>
  )
}
