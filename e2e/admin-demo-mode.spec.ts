import { expect, test, type Page } from '@playwright/test'
import { signInAs, trackPageErrors, visit, waitForAccessCheck } from './helpers/auth'

/**
 * Admin demo mode: the Demo tab shows a fictional clinic, and the banner switches
 * between viewing it as the admin, the demo doctor and the demo nurse. Every page
 * below must render from demo data alone: no read refused for lack of a fixture
 * and no uncaught errors.
 */

const ADMIN_PAGES = [
  '/admin',
  '/admin/flowboard',
  '/admin/appointments',
  '/admin/patients-history',
  '/admin/i-693',
  '/admin/compliance',
  '/admin/users',
  '/admin/signups',
  '/admin/audit',
  '/admin/locations',
  '/admin/services',
  '/admin/pharmacies',
  '/admin/forms',
  '/admin/prescriptions',
  '/admin/support',
  '/admin/configurations',
  '/admin/release-logs',
  '/admin/qr',
]

const DOCTOR_PAGES = [
  '/dashboard',
  '/dashboard/flowboard',
  '/dashboard/appointments',
  '/dashboard/patients-history',
  '/dashboard/prescriptions',
  '/dashboard/i-693',
  '/dashboard/compliance',
  '/dashboard/pharmacies',
  '/dashboard/support',
  '/patient-file/95001',
]

const NURSE_PAGES = [
  '/dashboard',
  '/dashboard/nurse-flowboard',
  '/dashboard/appointments',
  '/dashboard/patients-history',
  '/dashboard/i-693',
  '/dashboard/pharmacies',
  '/dashboard/support',
  '/patient-file/95002',
]

async function refusedReads(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as Window & { __demoRefused?: string[] }).__demoRefused ?? [])
}

/** Visits each page and collects the reads demo mode had no data for. */
async function tour(page: Page, paths: string[]) {
  const gaps: string[] = []
  for (const path of paths) {
    await visit(page, path)
    await expect(page.getByRole('status').filter({ hasText: /Demo mode|Modo demo/ })).toBeVisible()
    await expect(page.getByText('Not available in demo mode.')).toHaveCount(0)
    for (const api of await refusedReads(page)) gaps.push(`${path} → ${api}`)
  }
  return gaps
}

async function viewAs(page: Page, role: 'Admin' | 'Doctor' | 'Nurse', home: RegExp) {
  await page.getByRole('status').getByRole('button', { name: role, exact: true }).click()
  await page.waitForURL(home, { timeout: 45000 })
  await waitForAccessCheck(page)
}

test.describe('Admin — demo mode', () => {
  test.setTimeout(600_000)

  test('admin, doctor and nurse views run on demo data only', async ({ page }) => {
    const pageErrors = trackPageErrors(page)
    await signInAs(page, 'admin')

    // Demo tab in the sidebar turns it on, as the admin.
    await page.getByRole('button', { name: 'Demo', exact: true }).first().click()
    await page.waitForURL(/\/admin(?:\/)?$/)
    await expect(page.getByRole('status').filter({ hasText: 'Demo mode' })).toBeVisible()

    const gaps = [...(await tour(page, ADMIN_PAGES))]

    // Demo doctor: the app treats the admin as Dr. Elena Ruiz.
    await viewAs(page, 'Doctor', /\/dashboard(?:\/)?$/)
    await expect(page.getByText('Dr. Elena Ruiz').first()).toBeVisible()
    gaps.push(...(await tour(page, DOCTOR_PAGES)))

    // Demo nurse.
    await viewAs(page, 'Nurse', /\/dashboard(?:\/)?$/)
    await expect(page.getByText('Carmen Ortiz').first()).toBeVisible()
    gaps.push(...(await tour(page, NURSE_PAGES)))

    // Saves succeed in the browser only: answered without reaching the server.
    let serverWrites = 0
    page.on('request', (req) => {
      if (req.url().includes('/api/') && req.method() !== 'GET' && !req.url().includes('/api/audit')) serverWrites++
    })
    const write = await page.evaluate(async () => {
      const res = await fetch('/api/admin/things', { method: 'POST', body: JSON.stringify({ name: 'x' }) })
      return { status: res.status, body: await res.json() }
    })
    expect(write).toMatchObject({ status: 200, body: { success: true, name: 'x' } })
    expect(serverWrites).toBe(0)

    // Exit returns to the real admin overview with the banner gone.
    await page.getByRole('status').getByRole('button', { name: 'Exit demo' }).click()
    await page.waitForURL(/\/admin(?:\/)?$/, { timeout: 45000 })
    await expect(page.getByRole('status').filter({ hasText: 'Demo mode' })).toHaveCount(0)

    expect(gaps, `Reads with no demo data:\n${gaps.join('\n')}`).toEqual([])
    pageErrors.expectNone()
  })

  test('an admin who is not in demo mode is still kept out of the doctor screens', async ({ page }) => {
    await signInAs(page, 'admin')
    await page.goto('/dashboard')
    await page.waitForURL(/\/admin(?:\/)?$/, { timeout: 45000 })
  })
})
