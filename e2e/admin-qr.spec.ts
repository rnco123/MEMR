import { expect, test, type Page } from '@playwright/test'
import { signInAs, trackPageErrors, visit } from './helpers/auth'

/**
 * Admin → QR codes. Generating writes the portal `Qr` row through mcm-bridge,
 * so the list and the generate calls are intercepted with a fixed set of
 * locations, one per status. The unmocked API is covered in access-control.
 */

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='

type Row = {
  id: number
  title: string
  is_active: boolean
  tenant_id: number | null
  tenant_name: string | null
  portal_location_id: number | null
  qr_image_url: string | null
  intake_url: string | null
  qr_created_at: string | null
}

function fixtureRows(): Row[] {
  const base = { qr_image_url: null, intake_url: null, qr_created_at: null }
  return [
    {
      ...base,
      id: 9001,
      title: 'E2E Alpha Clinic',
      is_active: true,
      tenant_id: 1,
      tenant_name: 'E2E Tenant One',
      portal_location_id: 501,
      qr_image_url: PIXEL,
      intake_url: 'https://intake.example.com/l/501',
      qr_created_at: '2026-10-01T00:00:00Z',
    },
    { ...base, id: 9002, title: 'E2E Bravo Clinic', is_active: true, tenant_id: 2, tenant_name: 'E2E Tenant Two', portal_location_id: 502 },
    { ...base, id: 9003, title: 'E2E Charlie Clinic', is_active: true, tenant_id: 1, tenant_name: 'E2E Tenant One', portal_location_id: null },
    { ...base, id: 9004, title: 'E2E Delta Clinic', is_active: false, tenant_id: 2, tenant_name: 'E2E Tenant Two', portal_location_id: 504 },
  ]
}

/**
 * Serves the fixture list and answers generate calls. Ids in `failIds` fail;
 * the rest flip to "QR ready" so the reload after generating shows it.
 */
async function mockQr(page: Page, opts: { failIds?: number[] } = {}) {
  const rows = fixtureRows()
  const generated: number[] = []

  await page.route('**/api/admin/qr', route =>
    route.request().method() === 'GET' ? route.fulfill({ json: { rows } }) : route.fallback()
  )
  await page.route(/\/api\/admin\/locations\/\d+\/qr$/, async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const id = Number(new URL(route.request().url()).pathname.split('/')[4])
    generated.push(id)
    if (opts.failIds?.includes(id)) {
      return route.fulfill({ status: 502, json: { error: 'Bridge unavailable' } })
    }
    const row = rows.find(r => r.id === id)!
    Object.assign(row, {
      portal_location_id: row.portal_location_id ?? 600 + id,
      qr_image_url: PIXEL,
      intake_url: `https://intake.example.com/l/${id}`,
      qr_created_at: new Date().toISOString(),
    })
    await route.fulfill({ json: { success: true } })
  })

  return { generated }
}

/** The list row for a location (innermost element holding its title and Open button). */
function qrRow(page: Page, title: string) {
  return page
    .locator('div')
    .filter({ hasText: title })
    .filter({ has: page.getByRole('button', { name: 'Open', exact: true }) })
    .last()
}

const statusSelect = (page: Page) => page.locator('select').filter({ has: page.locator('option[value="ready"]') })
const tenantSelect = (page: Page) => page.locator('select').filter({ hasText: 'All clinics' })

test.describe('Admin — QR codes', () => {
  test.setTimeout(120000)

  test('lists active locations with their QR status', async ({ page }) => {
    const pageErrors = trackPageErrors(page)
    await mockQr(page)
    await signInAs(page, 'admin')
    await visit(page, '/admin/qr')

    await expect(page.getByRole('heading', { level: 1, name: 'QR codes' })).toBeVisible()
    await expect(qrRow(page, 'E2E Alpha Clinic').getByText('QR ready')).toBeVisible()
    await expect(qrRow(page, 'E2E Bravo Clinic').getByText('No QR yet')).toBeVisible()
    await expect(qrRow(page, 'E2E Charlie Clinic').getByText('Not in portal')).toBeVisible()
    await expect(page.getByText('E2E Delta Clinic')).toHaveCount(0)

    // Ready rows link out and can be copied, but offer no Generate.
    const alpha = qrRow(page, 'E2E Alpha Clinic')
    await expect(alpha.getByRole('link', { name: 'https://intake.example.com/l/501' })).toBeVisible()
    await expect(alpha.getByRole('button', { name: 'Copy link' })).toBeVisible()
    await expect(alpha.getByRole('button', { name: 'Generate', exact: true })).toHaveCount(0)
    await expect(qrRow(page, 'E2E Bravo Clinic').getByRole('button', { name: 'Generate', exact: true })).toBeVisible()

    // Bulk generation counts active, not-ready locations only.
    await expect(page.getByRole('button', { name: 'Generate all missing (2)' })).toBeEnabled()

    await page.getByLabel('Show inactive').check()
    await expect(qrRow(page, 'E2E Delta Clinic').getByText('Inactive', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate all missing (2)' })).toBeVisible()
    pageErrors.expectNone()
  })

  test('search, clinic and status filters narrow the list', async ({ page }) => {
    await mockQr(page)
    await signInAs(page, 'admin')
    await visit(page, '/admin/qr')
    await expect(qrRow(page, 'E2E Alpha Clinic')).toBeVisible()

    const search = page.getByPlaceholder('Search locations or clinics…')
    await search.fill('bravo')
    await expect(qrRow(page, 'E2E Bravo Clinic')).toBeVisible()
    await expect(page.getByText('E2E Alpha Clinic')).toHaveCount(0)

    // Search also matches the clinic (tenant) name.
    await search.fill('tenant one')
    await expect(qrRow(page, 'E2E Alpha Clinic')).toBeVisible()
    await expect(qrRow(page, 'E2E Charlie Clinic')).toBeVisible()
    await expect(page.getByText('E2E Bravo Clinic')).toHaveCount(0)

    await search.fill('zzz-no-such-location')
    await expect(page.getByText('No locations match.')).toBeVisible()
    await search.fill('')

    await tenantSelect(page).selectOption({ label: 'E2E Tenant Two' })
    await expect(qrRow(page, 'E2E Bravo Clinic')).toBeVisible()
    await expect(page.getByText('E2E Alpha Clinic')).toHaveCount(0)
    await tenantSelect(page).selectOption('all')

    await statusSelect(page).selectOption('unlinked')
    await expect(qrRow(page, 'E2E Charlie Clinic')).toBeVisible()
    await expect(page.getByText('E2E Bravo Clinic')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Generate all missing (1)' })).toBeVisible()
  })

  test('Generate on one location creates its QR (mocked)', async ({ page }) => {
    const { generated } = await mockQr(page)
    await signInAs(page, 'admin')
    await visit(page, '/admin/qr')

    await qrRow(page, 'E2E Bravo Clinic').getByRole('button', { name: 'Generate', exact: true }).click()
    await expect(page.getByText('QR code generated.')).toBeVisible()
    expect(generated).toEqual([9002])
    await expect(qrRow(page, 'E2E Bravo Clinic').getByText('QR ready')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate all missing (1)' })).toBeVisible()
  })

  test('Generate all missing reports successes and failures (mocked)', async ({ page }) => {
    const { generated } = await mockQr(page, { failIds: [9003] })
    await signInAs(page, 'admin')
    await visit(page, '/admin/qr')

    await page.getByRole('button', { name: 'Generate all missing (2)' }).click()
    await expect(page.getByText('1 QR code(s) generated.')).toBeVisible()
    await expect(page.getByText('1 could not be generated — open them to see why.')).toBeVisible()

    // Inactive Delta is never generated; Bravo succeeded, Charlie stays missing.
    expect([...generated].sort()).toEqual([9002, 9003])
    await expect(qrRow(page, 'E2E Bravo Clinic').getByText('QR ready')).toBeVisible()
    await expect(qrRow(page, 'E2E Charlie Clinic').getByText('Not in portal')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate all missing (1)' })).toBeVisible()
  })

  test('Copy link puts the check-in link on the clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await mockQr(page)
    await signInAs(page, 'admin')
    await visit(page, '/admin/qr')

    await qrRow(page, 'E2E Alpha Clinic').getByRole('button', { name: 'Copy link' }).click()
    await expect(page.getByText('Check-in link copied.')).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://intake.example.com/l/501')
  })

  test('a failed load shows the error', async ({ page }) => {
    await page.route('**/api/admin/qr', route =>
      route.fulfill({ status: 502, json: { error: 'Bridge unavailable' } })
    )
    await signInAs(page, 'admin')
    await visit(page, '/admin/qr')
    // Dev mode runs the load effect twice, so the toast can appear twice.
    await expect(page.getByText('Bridge unavailable').first()).toBeVisible()
    await expect(page.getByText('No locations match.')).toBeVisible()
  })
})
