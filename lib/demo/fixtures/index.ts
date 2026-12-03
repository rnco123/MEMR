import type { DemoRoute } from '@/lib/demo/demo-mode'
import { CLINICAL_DEMO_ROUTES } from '@/lib/demo/fixtures/clinical'
import { ADMINISTRATION_DEMO_ROUTES } from '@/lib/demo/fixtures/administration'
import { DASHBOARD_DEMO_ROUTES } from '@/lib/demo/fixtures/dashboard'
import { ENCOUNTER_DEMO_ROUTES } from '@/lib/demo/fixtures/encounters'
import { DEMO_LOCATIONS, DEMO_ROLE_STAFF_UID, DEMO_STAFF } from '@/lib/demo/fixtures/base'
import { getDemoRole } from '@/lib/demo/demo-mode'
import { applyChanges } from '@/lib/demo/store'

/**
 * Location filters: the admin is unrestricted and sees every active demo clinic;
 * the demo doctor and nurse see only the clinics they are assigned to.
 */
const MY_LOCATIONS: DemoRoute = {
  path: /^\/api\/me\/locations$/,
  respond: () => {
    const role = getDemoRole()
    const assigned = role === 'admin' ? null : DEMO_STAFF.find((s) => s.uid === DEMO_ROLE_STAFF_UID[role])?.location_ids ?? []
    // Includes locations created or edited in demo mode.
    const locations = applyChanges('locations', DEMO_LOCATIONS).filter((l) => l.is_active && (!assigned || assigned.includes(l.id))).map(
      ({ id, title, tenant_id, address, location_code }) => ({ id, title, tenant_id, address, location_code })
    )
    return { locations, locationIds: locations.map((l) => l.id), unrestricted: role === 'admin' }
  },
}

/** Every demo fixture route; the first match for a method + path wins. */
export const DEMO_ROUTES: DemoRoute[] = [
  MY_LOCATIONS,
  // Before the admin fixtures: it scopes the shared flowboard and support routes to the demo doctor or nurse.
  ...DASHBOARD_DEMO_ROUTES,
  // Opening a visit or a patient file from any list.
  ...ENCOUNTER_DEMO_ROUTES,
  ...CLINICAL_DEMO_ROUTES,
  ...ADMINISTRATION_DEMO_ROUTES,
]
