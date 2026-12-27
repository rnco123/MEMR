'use client'

export const INPUT =
  'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-purple-600 focus:outline-none focus:ring-4 focus:ring-purple-600/15 disabled:bg-slate-100 disabled:text-slate-500'
export const PRIMARY =
  'h-10 rounded-lg bg-purple-700 px-4 text-sm font-semibold text-white hover:bg-purple-800 disabled:opacity-50'
export const BUTTON =
  'h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50'

export function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-3 text-base font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-slate-600">{hint}</span> : null}
    </label>
  )
}

type ErrorBody = { error?: string; details?: { path: string; message: string }[] }

/** Sends JSON and throws the server's message, including which field was wrong. */
export async function sendJson<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'include',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const json = (await res.json().catch(() => ({}))) as ErrorBody
  if (!res.ok) {
    const first = Array.isArray(json.details) ? json.details[0] : undefined
    throw new Error(first ? `${first.path}: ${first.message}` : json.error || `Request failed (${res.status})`)
  }
  return json as T
}
