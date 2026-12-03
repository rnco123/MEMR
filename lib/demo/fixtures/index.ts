import type { DemoRoute } from '@/lib/demo/demo-mode'
import { CLINICAL_DEMO_ROUTES } from '@/lib/demo/fixtures/clinical'
import { ADMINISTRATION_DEMO_ROUTES } from '@/lib/demo/fixtures/administration'
import { DEMO_LOCATIONS } from '@/lib/demo/fixtures/base'

/** The admin is unrestricted, so location filters offer every active demo clinic. */
const MY_LOCATIONS: DemoRoute = {
  path: /^\/api\/me\/locations$/,
  respond: () => {
    const locations = DEMO_LOCATIONS.filter((l) => l.is_active).map(({ id, title, tenant_id, address, location_code }) => ({ id, title, tenant_id, address, location_code }))
    return { locations, locationIds: locations.map((l) => l.id), unrestricted: true }
  },
}

/** Every demo fixture route; the first match for a method + path wins. */
export const DEMO_ROUTES: DemoRoute[] = [MY_LOCATIONS, ...CLINICAL_DEMO_ROUTES, ...ADMINISTRATION_DEMO_ROUTES]
