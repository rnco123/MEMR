'use client'

import Image from 'next/image'
import { LanguageToggle } from '@/components/LanguageToggle'
import { useAuth } from '@/lib/auth-context'
import { useT } from '@/lib/i18n'

export function PartnerShell({
  partnerName,
  userName,
  children,
}: {
  partnerName: string
  userName: string
  children: React.ReactNode
}) {
  const { t } = useT()
  const { signOut } = useAuth()
  return (
    <div className="min-h-[100dvh] bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Image src="/myclinic-md-logo.png" alt="MyClinic MD" width={160} height={40} className="h-9 w-auto" priority />
            <span className="truncate rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">
              {partnerName}
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="hidden text-sm text-slate-600 md:inline">{userName}</span>
            <LanguageToggle />
            <button
              type="button"
              onClick={() => signOut()}
              className="h-9 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t('common.sign_out')}
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  )
}
