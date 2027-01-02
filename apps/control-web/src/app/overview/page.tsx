import { Guarded } from "../../components/console/Guarded";
import { Installation } from "../../components/console/Installation";
import { StatusNotKnown } from "../../components/harness-overview/StatusNotKnown";
import { viewFor, type Query } from "../../lib/console/view";
import { PLANES } from "../../lib/harness-status/taxonomy";

// Rendered for each request: no shared cache may keep this answer past an upgrade.
export const dynamic = "force-dynamic";

export default async function TenantOverviewPage({ searchParams }: { readonly searchParams: Query }) {
  const view = await viewFor(searchParams);
  return (
    <Guarded view={view} title="Overview" to="/overview">
      <StatusNotKnown title="Overview" lede="This installation, and the planes and harnesses of the product by name." planes={PLANES}>
        {view.state === "ALLOWED" && <Installation installation={view.installation} signin={view.signin} />}
      </StatusNotKnown>
    </Guarded>
  );
}
