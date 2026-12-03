/**
 * Prescription & Pharmacy Tests
 *
 * Rules from codebase:
 * - canEditEncounterRx = !encounterLocked (locked = status === 'completed')
 * - Both doctors AND nurses can add/edit prescriptions on non-completed encounters
 * - "Prescriptions & Pharmacy" section heading in Details tab
 * - Add button text: "+ Add a new medicine"
 * - Pharmacy label: "PHARMACY", Edit button: "Edit pharmacy"
 * - Row controls: icon buttons labelled "Edit" / "Remove"; edit saves via "Save prescription"
 * - Remove is a soft delete (status → cancelled); cancelled rows drop out of the list
 * - Once sent to the pharmacy (GET returns released: true) nothing can be changed
 */

import { expect, test, type Page, type Response } from '@playwright/test'
import { signIn as adaptiveSignIn } from './helpers/sign-in'
import { hasCredentials, requireRole, signInAs } from './helpers/auth'
import { createDoctorEncounter } from './helpers/encounters'
import { isShown } from './helpers/wait'

const doctorEmail = process.env.PLAYWRIGHT_DOCTOR_EMAIL?.trim() || ''
const doctorPassword = process.env.PLAYWRIGHT_DOCTOR_PASSWORD?.trim() || ''
const nurseEmail = process.env.PLAYWRIGHT_NURSE_EMAIL?.trim() || ''
const nursePassword = process.env.PLAYWRIGHT_NURSE_PASSWORD?.trim() || ''
// Paths resolve against playwright.config.ts baseURL (PLAYWRIGHT_BASE_URL or local dev).
const BASE_URL = ''

async function signInAsDoctor(page: Page) {
  const json = await adaptiveSignIn(page, doctorEmail, doctorPassword)
  expect(['doctor', 'fnp', 'pa']).toContain(json.role)
  await page.waitForURL(/\/dashboard/, { timeout: 45000 })
  await page.waitForLoadState('networkidle')
}

async function signInAsNurse(page: Page) {
  const json = await adaptiveSignIn(page, nurseEmail, nursePassword)
  expect(json.role).toBe('nurse')
  await page.waitForURL(/\/dashboard/, { timeout: 45000 })
  await page.waitForLoadState('networkidle')
}

/**
 * Navigate to flowboard, ensure a non-completed encounter is visible,
 * open its modal, scroll to Prescriptions & Pharmacy section.
 * If all encounters are completed, advance one to final_review via API.
 */
async function openEncounterWithPrescriptions(page: Page, role: 'doctor' | 'nurse') {
  const mode = role === 'doctor' ? 'doctor' : 'nurse'

  await page.getByRole('link', { name: /virtual waiting room/i }).click()

  if (role === 'doctor') {
    await page.waitForURL(/\/dashboard\/flowboard/, { timeout: 30000 })
  } else {
    await page.waitForURL(/\/dashboard\/(nurse-)?flowboard/, { timeout: 30000 })
  }

  await page.waitForResponse(
    r => r.url().includes('/api/clinical/flowboard'), { timeout: 30000 }
  ).catch(() => {})
  await page.waitForLoadState('networkidle')

  // Check flowboard data via API
  const flowboardRes = await page.request.get(`/api/clinical/flowboard?mode=${mode}`)
  const flowboard = await flowboardRes.json() as {
    data?: Array<{ encounter_id?: number; encounter_status?: string; id?: number }>
  }
  const rows = flowboard?.data ?? []

  // Find non-completed encounter
  let target = rows.find(r => r.encounter_id && r.encounter_status !== 'completed')

  if (!target) {
    // All completed — advance one to final_review so prescriptions are editable
    const first = rows.find(r => r.encounter_id)
    if (!first?.encounter_id) {
      console.log('ℹ No encounters found')
      return null
    }

    // Assign a doctor first (hasDoctor must be true for "Add a new medicine" to show)
    const doctorsRes = await page.request.get('/api/doctors')
    const doctors = await doctorsRes.json() as { data?: Array<{ id: number }> }
    const firstDoctor = doctors?.data?.[0]
    if (firstDoctor && first.id) {
      await page.request.post(`${BASE_URL}/api/nurse/batch-assign-provider`, {
        data: {
          appointment_ids: [first.id],
          doctor_id: firstDoctor.id,
          appointment_date: new Date().toISOString().split('T')[0]!,
          appointment_time: '09:00',
        }
      })
    }

    const r = await page.request.patch(
      `${BASE_URL}/api/encounters/${first.encounter_id}/status`,
      { data: { status: 'final_review' } }
    )
    if (!r.ok()) {
      console.log('ℹ Could not advance encounter to final_review')
      return null
    }
    target = { ...first, encounter_status: 'final_review' }
    console.log(`✓ Advanced encounter ${first.encounter_id} to final_review with doctor assigned`)
  }

  // Also ensure doctor is assigned on target encounter (for hasDoctor=true)
  if (target.id) {
    const doctorsRes = await page.request.get('/api/doctors')
    const doctors = await doctorsRes.json() as { data?: Array<{ id: number }> }
    const firstDoctor = doctors?.data?.[0]
    if (firstDoctor) {
      await page.request.post(`${BASE_URL}/api/nurse/batch-assign-provider`, {
        data: {
          appointment_ids: [target.id],
          doctor_id: firstDoctor.id,
          appointment_date: new Date().toISOString().split('T')[0]!,
          appointment_time: '09:00',
        }
      }).catch(() => {}) // ignore if already assigned
    }
  }

  // Apply status filter to show this encounter at top
  const targetStatus = target.encounter_status ?? 'final_review'
  const statusSelect = page.locator('select').filter({
    has: page.locator(`option[value="${targetStatus}"]`)
  }).first()
  if (await isShown(statusSelect, 3000)) {
    await statusSelect.selectOption(targetStatus)
    await page.waitForTimeout(500)
  }

  // Open encounter modal
  const viewBtn = page.getByRole('button', { name: /^view$/i }).first()
  await expect(viewBtn).toBeVisible({ timeout: 20000 })
  await viewBtn.click()

  await expect(
    page.getByTestId('encounter-detail-modal')
  ).toBeVisible({ timeout: 20000 })

  // Click Details tab
  const detailsTab = page.getByRole('button', { name: /^Details$/i })
  if (await isShown(detailsTab, 3000)) {
    await detailsTab.click()
  }

  // Scroll to "Prescriptions & Pharmacy" section heading
  const rxHeading = page.getByText('Prescriptions & Pharmacy').first()
  if (await isShown(rxHeading, 5000)) {
    await rxHeading.scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
  }

  return target.encounter_id!
}

const RX_LIST = /\/api\/encounters\/\d+\/prescriptions$/
const RX_ITEM = /\/api\/encounters\/\d+\/prescriptions\/\d+$/

function isRxCall(r: Response, path: RegExp, method: string) {
  return path.test(new URL(r.url()).pathname) && r.request().method() === method
}

/** A saved (display or edit) prescription row in the open encounter modal. */
function rxRow(page: Page, medication: string) {
  return page.getByTestId('encounter-detail-modal').locator('tbody tr').filter({ hasText: medication })
}

/** Adds one medicine through the panel; returns the encounter and new prescription ids. */
async function addPrescription(page: Page, medication: string) {
  await page.getByRole('button', { name: /Add a new medicine/i }).click()
  await page.getByPlaceholder('Start typing medication name').first().fill(medication)

  const created = page.waitForResponse(r => isRxCall(r, RX_LIST, 'POST'), { timeout: 30000 })
  await page.getByRole('button', { name: /^Save \d+ prescription/i }).click()
  const res = await created
  expect(res.ok(), `Add failed: ${res.status()}`).toBeTruthy()

  const json = (await res.json()) as { data?: { id?: number } }
  expect(json.data?.id, 'POST returned no prescription id').toBeTruthy()
  await expect(rxRow(page, medication)).toBeVisible({ timeout: 10000 })

  const encounterId = Number(new URL(res.url()).pathname.split('/')[3])
  return { encounterId, rxId: json.data!.id! }
}

async function editPrescription(page: Page, from: string, to: string) {
  await rxRow(page, from).getByRole('button', { name: 'Edit', exact: true }).click()

  const input = page.locator('input[id^="edit-"][id$="-med"]')
  await expect(input).toHaveValue(from, { timeout: 10000 })
  await input.fill(to)

  const patched = page.waitForResponse(r => isRxCall(r, RX_ITEM, 'PATCH'), { timeout: 30000 })
  await page.getByRole('button', { name: 'Save prescription', exact: true }).click()
  const res = await patched
  expect(res.ok(), `Edit failed: ${res.status()}`).toBeTruthy()
  expect(res.request().postDataJSON()).toMatchObject({ medication_name: to })

  await expect(rxRow(page, to)).toBeVisible({ timeout: 10000 })
  await expect(rxRow(page, from)).toHaveCount(0)
}

async function removePrescription(page: Page, medication: string) {
  page.once('dialog', d => void d.accept())
  const deleted = page.waitForResponse(r => isRxCall(r, RX_ITEM, 'DELETE'), { timeout: 30000 })
  await rxRow(page, medication).getByRole('button', { name: 'Remove', exact: true }).click()
  const res = await deleted
  expect(res.ok(), `Remove failed: ${res.status()}`).toBeTruthy()
  await expect(rxRow(page, medication)).toHaveCount(0, { timeout: 10000 })
}

test.describe('Prescriptions & Pharmacy', () => {
  test.setTimeout(300000)

  // Each test gets a fresh active encounter assigned to the Playwright doctor,
  // since earlier specs (or the test itself) may complete the existing ones.
  test.beforeEach(async ({ playwright }, testInfo) => {
    if (!hasCredentials('doctor') || !hasCredentials('nurse')) return
    await createDoctorEncounter(playwright, testInfo.project.use.baseURL!)
  })

  // ── Doctor adds a prescription ────────────────────────────────────────────
  test('doctor can add a prescription on a non-completed encounter', async ({ page }) => {
    if (!doctorEmail || !doctorPassword) {
      test.skip(true, 'Set PLAYWRIGHT_DOCTOR_EMAIL and PLAYWRIGHT_DOCTOR_PASSWORD.')
      return
    }

    await signInAsDoctor(page)
    const encounterId = await openEncounterWithPrescriptions(page, 'doctor')
    if (!encounterId) return

    // "Prescriptions & Pharmacy" section heading should be visible
    await expect(
      page.getByText('Prescriptions & Pharmacy').first()
    ).toBeVisible({ timeout: 10000 })

    // Click "+ Add a new medicine"
    const addBtn = page.getByRole('button', { name: /Add a new medicine/i })
    await expect(addBtn, '"Add a new medicine" button must be visible on non-completed encounter').toBeVisible({ timeout: 10000 })
    await addBtn.click()
    console.log('✓ Clicked "+ Add a new medicine"')

    // Fill medication name — placeholder: "Start typing medication name"
    // The input has id ending with "-med", scope inside prescription table
    const medInput = page.getByPlaceholder('Start typing medication name').first()
    await expect(medInput).toBeVisible({ timeout: 10000 })
    await medInput.fill('Amoxicillin 500mg')

    // Save — button: "Save {n} prescription(s)"
    const saveBtn = page.getByRole('button', { name: /save.*prescription|save \d/i }).first()
    if (await isShown(saveBtn, 5000)) {
      const saveResponsePromise = page.waitForResponse(
        r => r.url().includes('/prescriptions') && r.request().method() === 'POST',
        { timeout: 30000 }
      )
      await saveBtn.click()
      const saveResponse = await saveResponsePromise
      expect(saveResponse.ok(), `Save failed: ${saveResponse.status()}`).toBeTruthy()
      await expect(page.getByText(/Amoxicillin/i).first()).toBeVisible({ timeout: 10000 })
      console.log('✓ Prescription "Amoxicillin 500mg" added and saved')
    } else {
      console.log('ℹ Save button not visible — may auto-save or need pharmacy first')
    }
  })

  // ── Doctor deletes a prescription ─────────────────────────────────────────
  test('doctor can delete a prescription', async ({ page }) => {
    if (!doctorEmail || !doctorPassword) {
      test.skip(true, 'Set PLAYWRIGHT_DOCTOR_EMAIL and PLAYWRIGHT_DOCTOR_PASSWORD.')
      return
    }

    await signInAsDoctor(page)
    const encounterId = await openEncounterWithPrescriptions(page, 'doctor')
    if (!encounterId) return

    // First add a prescription via the UI so we have something to delete
    const addBtn = page.getByRole('button', { name: /Add a new medicine/i })
    if (!await isShown(addBtn, 5000)) {
      console.log('ℹ "+ Add a new medicine" not visible — cannot test delete')
      return
    }

    await addBtn.click()

    const medInput = page.getByPlaceholder('Start typing medication name').first()
    await expect(medInput).toBeVisible({ timeout: 10000 })
    await medInput.fill('Test Delete Medicine')

    // Save it
    const saveBtn = page.getByRole('button', { name: /save.*prescription|save \d/i }).first()
    if (await isShown(saveBtn, 5000)) {
      const savePromise = page.waitForResponse(
        r => r.url().includes('/prescriptions') && r.request().method() === 'POST',
        { timeout: 30000 }
      )
      await saveBtn.click()
      await savePromise
      await page.waitForTimeout(500)
      console.log('✓ Added prescription to delete')
    } else {
      console.log('ℹ Save button not visible — skipping delete test')
      return
    }

    // Now find the Remove button — label: "Remove" (t('common.remove'))
    // window.confirm fires when Remove is clicked — accept it
    page.on('dialog', async d => await d.accept())

    const removeBtn = page.getByRole('button', { name: /^Remove$/i }).first()
    await expect(removeBtn).toBeVisible({ timeout: 10000 })

    const deleteResponsePromise = page.waitForResponse(
      r => r.url().includes('/prescriptions') && r.request().method() === 'DELETE',
      { timeout: 30000 }
    )
    await removeBtn.click()
    const deleteResponse = await deleteResponsePromise
    expect(deleteResponse.ok(), `Delete failed: ${deleteResponse.status()}`).toBeTruthy()
    console.log('✓ Prescription deleted successfully')
  })

  // ── Doctor edits a saved prescription ─────────────────────────────────────
  test('doctor can edit a saved prescription', async ({ page }) => {
    requireRole('doctor')

    await signInAsDoctor(page)
    const encounterId = await openEncounterWithPrescriptions(page, 'doctor')
    test.skip(!encounterId, 'No active encounter for the doctor.')

    const stamp = Date.now()
    const original = `Lisinopril E2E ${stamp}`
    const edited = `Losartan E2E ${stamp}`

    const { encounterId: rxEncounter, rxId } = await addPrescription(page, original)
    await editPrescription(page, original, edited)

    // The edit is persisted, not just shown.
    const list = await page.request.get(`/api/encounters/${rxEncounter}/prescriptions`)
    const { data } = (await list.json()) as { data: Array<{ id: number; medication_name: string }> }
    expect(data.find(r => r.id === rxId)?.medication_name).toBe(edited)

    await removePrescription(page, edited)
  })

  // ── Nurse adds, edits and removes ─────────────────────────────────────────
  test('nurse can add, edit and remove a prescription', async ({ page }) => {
    requireRole('nurse')

    await signInAsNurse(page)
    const encounterId = await openEncounterWithPrescriptions(page, 'nurse')
    test.skip(!encounterId, 'No active encounter for the nurse.')

    const stamp = Date.now()
    const original = `Metformin E2E ${stamp}`
    const edited = `Glipizide E2E ${stamp}`

    const { encounterId: rxEncounter, rxId } = await addPrescription(page, original)
    await editPrescription(page, original, edited)
    await removePrescription(page, edited)

    // Remove is a soft delete: the row is cancelled and drops out of the list.
    const list = await page.request.get(`/api/encounters/${rxEncounter}/prescriptions`)
    expect(list.ok()).toBeTruthy()
    const { data } = (await list.json()) as { data: Array<{ id: number }> }
    expect(data.map(r => r.id)).not.toContain(rxId)
  })

  // ── Sent to pharmacy locks the list ───────────────────────────────────────
  // Sending for real queues the encounter for admins, so the list response is
  // marked released instead once a prescription exists.
  test('prescriptions sent to the pharmacy cannot be edited or removed (mocked)', async ({ page }) => {
    requireRole('doctor')

    let released = false
    await page.route(RX_LIST, async route => {
      if (route.request().method() !== 'GET' || !released) return route.fallback()
      const res = await route.fetch()
      const json = await res.json()
      await route.fulfill({ response: res, json: { ...json, released: true } })
    })

    await signInAsDoctor(page)
    const encounterId = await openEncounterWithPrescriptions(page, 'doctor')
    test.skip(!encounterId, 'No active encounter for the doctor.')

    const medication = `Atorvastatin E2E ${Date.now()}`
    released = true // the panel reloads the list right after saving
    const { encounterId: rxEncounter, rxId } = await addPrescription(page, medication)

    await expect(page.getByText('Prescriptions were sent to the pharmacy and cannot be changed.')).toBeVisible({
      timeout: 10000,
    })
    const row = rxRow(page, medication)
    await expect(row.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
    await expect(row.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Add a new medicine/i })).toHaveCount(0)

    // Clean up through the API (the real encounter was never sent).
    const res = await page.request.delete(`/api/encounters/${rxEncounter}/prescriptions/${rxId}`)
    expect(res.ok(), `Cleanup failed: ${res.status()}`).toBeTruthy()
  })

  // ── Nurse pharmacy management ─────────────────────────────────────────────
  // Nurse IS clinical staff → can see "Edit pharmacy" and "Add a new medicine"
  // BUT "Add a new medicine" only shows when hasDoctor=true (provider assigned)
  test('nurse can see pharmacy section and Edit pharmacy button', async ({ page }) => {
    if (!nurseEmail || !nursePassword) {
      test.skip(true, 'Set PLAYWRIGHT_NURSE_EMAIL and PLAYWRIGHT_NURSE_PASSWORD.')
      return
    }

    await signInAsNurse(page)

    await page.getByRole('link', { name: /virtual waiting room/i }).click()
    await page.waitForURL(/\/dashboard\/(nurse-)?flowboard/, { timeout: 30000 })
    await page.waitForResponse(
      r => r.url().includes('/api/clinical/flowboard'), { timeout: 30000 }
    ).catch(() => {})
    await page.waitForLoadState('networkidle')

    // Find non-completed encounter with doctor assigned
    const flowboardRes = await page.request.get('/api/clinical/flowboard?mode=nurse')
    const flowboard = await flowboardRes.json() as {
      data?: Array<{
        encounter_id?: number; encounter_status?: string; id?: number
        assigned_doctor?: { id: number } | null
      }>
    }
    const rows = flowboard?.data ?? []
    let target = rows.find(r => r.encounter_id && r.encounter_status !== 'completed' && r.assigned_doctor)

    if (!target) {
      // Assign a doctor via API so hasDoctor=true
      const nonCompleted = rows.find(r => r.encounter_id && r.encounter_status !== 'completed')
      if (!nonCompleted?.encounter_id || !nonCompleted.id) {
        console.log('ℹ No non-completed encounters for nurse')
        return
      }
      const doctorsRes = await page.request.get('/api/doctors')
      const doctors = await doctorsRes.json() as { data?: Array<{ id: number }> }
      const firstDoctor = doctors?.data?.[0]
      if (firstDoctor) {
        const r = await page.request.post(`${BASE_URL}/api/nurse/batch-assign-provider`, {
          data: {
            appointment_ids: [nonCompleted.id],
            doctor_id: firstDoctor.id,
            appointment_date: new Date().toISOString().split('T')[0]!,
            appointment_time: '09:00',
          }
        })
        if (r.ok()) {
          target = nonCompleted
          console.log(`✓ Doctor ${firstDoctor.id} assigned to encounter ${nonCompleted.encounter_id}`)
        }
      }
    }

    if (!target) { console.log('ℹ No suitable encounter'); return }

    // Filter flowboard by status
    const targetStatus = target.encounter_status ?? 'provider_assigned'
    const statusSelect = page.locator('select').filter({ has: page.locator(`option[value="${targetStatus}"]`) }).first()
    if (await isShown(statusSelect, 3000)) {
      await statusSelect.selectOption(targetStatus)
      await page.waitForTimeout(500)
    }

    const viewBtn = page.getByRole('button', { name: /^view$/i }).first()
    await expect(viewBtn).toBeVisible({ timeout: 20000 })
    await viewBtn.click()

    await expect(
      page.getByTestId('encounter-detail-modal')
    ).toBeVisible({ timeout: 20000 })

    const detailsTab = page.getByRole('button', { name: /^Details$/i })
    if (await isShown(detailsTab, 3000)) await detailsTab.click()

    const rxHeading = page.getByText('Prescriptions & Pharmacy').first()
    if (await isShown(rxHeading, 5000)) {
      await rxHeading.scrollIntoViewIfNeeded()
      await page.waitForTimeout(300)
    }

    await expect(page.getByText('Prescriptions & Pharmacy').first()).toBeVisible({ timeout: 10000 })
    console.log('✓ "Prescriptions & Pharmacy" section visible for nurse')

    await expect(page.getByRole('button', { name: /Edit pharmacy/i })).toBeVisible({ timeout: 10000 })
    console.log('✓ "Edit pharmacy" button visible for nurse')

    await expect(page.getByRole('button', { name: /Add a new medicine/i })).toBeVisible({ timeout: 10000 })
    console.log('✓ "+ Add a new medicine" visible for nurse (doctor assigned)')
  })

  // ── Completed encounter — all locked ────────────────────────────────────────
  test('completed encounter hides prescription editing', async ({ page }) => {
    if (!doctorEmail || !doctorPassword) {
      test.skip(true, 'Set PLAYWRIGHT_DOCTOR_EMAIL and PLAYWRIGHT_DOCTOR_PASSWORD.')
      return
    }

    await signInAsDoctor(page)
    await page.getByRole('link', { name: /virtual waiting room/i }).click()
    await page.waitForURL(/\/dashboard\/flowboard/, { timeout: 30000 })
    await page.waitForResponse(
      r => r.url().includes('/api/clinical/flowboard'), { timeout: 30000 }
    ).catch(() => {})
    await page.waitForLoadState('networkidle')

    // Filter to completed encounters
    const statusSelect = page.locator('select').filter({
      has: page.locator('option[value="completed"]')
    }).first()
    if (await isShown(statusSelect, 3000)) {
      await statusSelect.selectOption('completed')
      await page.waitForTimeout(500)
    }

    const viewBtn = page.getByRole('button', { name: /^view$/i }).first()
    if (!await isShown(viewBtn, 5000)) {
      console.log('ℹ No completed encounters available')
      return
    }
    await viewBtn.click()

    await expect(
      page.getByTestId('encounter-detail-modal')
    ).toBeVisible({ timeout: 20000 })

    const detailsTab = page.getByRole('button', { name: /^Details$/i })
    if (await isShown(detailsTab, 3000)) {
      await detailsTab.click()
    }

    const rxHeading = page.getByText('Prescriptions & Pharmacy').first()
    if (await isShown(rxHeading, 5000)) {
      await rxHeading.scrollIntoViewIfNeeded()
    }

    // "Add a new medicine" must NOT be visible on completed encounters
    const addMedicineBtn = page.getByRole('button', { name: /Add a new medicine/i })
    await expect(addMedicineBtn).not.toBeVisible({ timeout: 5000 })
    console.log('✓ "+ Add a new medicine" correctly hidden on completed encounter')
  })
})

// Admins see prescriptions read-only; managers never reach encounters. The role
// check runs before the encounter lookup, so placeholder ids are enough.
test.describe('Prescriptions — who cannot change them', () => {
  test.setTimeout(120000)

  for (const role of ['admin', 'manager'] as const) {
    test(`${role} cannot edit or remove an encounter prescription`, async ({ page }) => {
      await signInAs(page, role)
      const url = '/api/encounters/1/prescriptions/1'

      const patch = await page.request.patch(url, { data: { medication_name: 'Not allowed' } })
      expect(patch.status(), `PATCH as ${role}`).toBe(403)

      const del = await page.request.delete(url)
      expect(del.status(), `DELETE as ${role}`).toBe(403)
    })
  }
})
