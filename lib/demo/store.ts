/**
 * Changes made in demo mode. Writes from demo pages are applied here instead of
 * the server, so a created encounter, saved vitals or a new user show up on the
 * next read. The store lives in this browser's localStorage: it survives reloads,
 * new tabs and switching between the admin, doctor and nurse views, and is wiped
 * when demo mode is turned off. Nothing here ever reaches the server.
 *
 * Fixtures read it through three shapes:
 * - `added(kind)`: rows created in demo mode (new encounters, users, …)
 * - `patch(kind, id)`: fields changed on an existing row (status, vitals, …)
 * - `removed(kind, id)`: rows deleted in demo mode
 * Use `applyChanges(kind, rows)` to merge all three into a fixture list.
 */

export const DEMO_STORE_KEY = 'memr.demo-store'

type Row = Record<string, unknown>

type StoreData = {
  /** Next id handed out for created rows; starts well above every fixture id. */
  seq: number
  added: Record<string, Row[]>
  patches: Record<string, Record<string, Row>>
  removed: Record<string, string[]>
}

const empty = (): StoreData => ({ seq: 900000, added: {}, patches: {}, removed: {} })

let memory: StoreData | null = null

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function load(): StoreData {
  if (memory) return memory
  try {
    const raw = storage()?.getItem(DEMO_STORE_KEY)
    memory = raw ? { ...empty(), ...(JSON.parse(raw) as Partial<StoreData>) } : empty()
  } catch {
    memory = empty()
  }
  return memory
}

function save() {
  try {
    storage()?.setItem(DEMO_STORE_KEY, JSON.stringify(load()))
  } catch {
    /* storage full or blocked: changes last until the page reloads */
  }
}

const key = (id: string | number) => String(id)

/** A fresh id for a row created in demo mode. */
export function nextDemoId(): number {
  const data = load()
  data.seq += 1
  save()
  return data.seq
}

/** Records a created row and returns it. */
export function addDemoRow<T extends Row>(kind: string, row: T): T {
  const data = load()
  ;(data.added[kind] ??= []).push(row)
  save()
  return row
}

/** Rows created in demo mode, oldest first. */
export function added<T = Row>(kind: string): T[] {
  return (load().added[kind] ?? []) as T[]
}

/** Merges `fields` into the row `id` of `kind` (fixture or created row). */
export function patchDemoRow(kind: string, id: string | number, fields: Row): void {
  const data = load()
  const created = data.added[kind]?.find((r) => key(r.id as string | number) === key(id))
  if (created) Object.assign(created, fields)
  else {
    const byId = (data.patches[kind] ??= {})
    byId[key(id)] = { ...byId[key(id)], ...fields }
  }
  save()
}

/** Fields changed in demo mode on the fixture row `id`, if any. */
export function patch(kind: string, id: string | number): Row | undefined {
  return load().patches[kind]?.[key(id)]
}

export function removeDemoRow(kind: string, id: string | number): void {
  const data = load()
  const list = data.added[kind]
  if (list?.some((r) => key(r.id as string | number) === key(id))) {
    data.added[kind] = list.filter((r) => key(r.id as string | number) !== key(id))
  } else {
    const gone = (data.removed[kind] ??= [])
    if (!gone.includes(key(id))) gone.push(key(id))
  }
  save()
}

export function removed(kind: string, id: string | number): boolean {
  return load().removed[kind]?.includes(key(id)) ?? false
}

/** Fixture rows with demo-mode edits applied, deletions dropped and created rows appended. */
export function applyChanges<T extends { id: string | number }>(kind: string, rows: T[]): T[] {
  const kept = rows.filter((r) => !removed(kind, r.id)).map((r) => {
    const p = patch(kind, r.id)
    return p ? ({ ...r, ...p } as T) : r
  })
  return [...kept, ...added<T>(kind)]
}

/** Wipes every demo-mode change (used when demo mode is turned off). */
export function resetDemoStore(): void {
  memory = empty()
  try {
    storage()?.removeItem(DEMO_STORE_KEY)
  } catch {
    /* nothing to clear */
  }
}

/** For tests: forget the in-memory copy so the next read loads from storage. */
export function reloadDemoStoreForTests(): void {
  memory = null
}
