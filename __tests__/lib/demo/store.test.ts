/**
 * @jest-environment node
 */
const storage = new Map<string, string>()
;(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
}

import {
  addDemoRow,
  added,
  applyChanges,
  nextDemoId,
  patchDemoRow,
  reloadDemoStoreForTests,
  removeDemoRow,
  resetDemoStore,
} from '@/lib/demo/store'

beforeEach(() => {
  storage.clear()
  reloadDemoStoreForTests()
})

describe('demo store', () => {
  const rows = [
    { id: 1, name: 'One' },
    { id: 2, name: 'Two' },
  ]

  it('hands out ids above every fixture id', () => {
    const a = nextDemoId()
    expect(a).toBeGreaterThan(900000)
    expect(nextDemoId()).toBe(a + 1)
  })

  it('merges created, edited and deleted rows into a fixture list', () => {
    addDemoRow('things', { id: 900001, name: 'New' })
    patchDemoRow('things', 1, { name: 'One (edited)' })
    removeDemoRow('things', 2)
    expect(applyChanges('things', rows)).toEqual([
      { id: 1, name: 'One (edited)' },
      { id: 900001, name: 'New' },
    ])
  })

  it('edits and deletes rows created in demo mode in place', () => {
    addDemoRow('things', { id: 900001, name: 'New' })
    patchDemoRow('things', 900001, { name: 'Renamed' })
    expect(added('things')).toEqual([{ id: 900001, name: 'Renamed' }])
    removeDemoRow('things', 900001)
    expect(added('things')).toEqual([])
  })

  it('keeps changes in localStorage across page loads', () => {
    addDemoRow('things', { id: 900001, name: 'New' })
    reloadDemoStoreForTests()
    expect(added('things')).toHaveLength(1)
    expect(storage.has('memr.demo-store')).toBe(true)
  })

  it('reset throws every change away', () => {
    addDemoRow('things', { id: 900001, name: 'New' })
    resetDemoStore()
    expect(applyChanges('things', rows)).toEqual(rows)
    expect(storage.has('memr.demo-store')).toBe(false)
  })
})
