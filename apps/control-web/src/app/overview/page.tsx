import { StatusNotKnown } from "../../components/harness-overview/StatusNotKnown";
import { PLANES } from "../../lib/harness-status/taxonomy";

// Rendered for each request: no shared cache may keep this answer past an upgrade.
export const dynamic = "force-dynamic";

export default function TenantOverviewPage() {
  return <StatusNotKnown title="Overview" lede="The planes and harnesses of the product, by name." planes={PLANES} />;
}
