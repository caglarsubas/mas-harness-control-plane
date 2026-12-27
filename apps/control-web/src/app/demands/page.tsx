import { headers } from "next/headers";

import { SetupPartClosed } from "../../components/release/SetupPartClosed";
import { routeDemandRuntime } from "../../lib/demands/runtime";
import { SETUP_PART_IN_RELEASE } from "../../lib/release/setup-part";
import { pageSessionContext } from "../../lib/security/page-session";
import { DemandWorkbench } from "./DemandWorkbench";

// Rendered for each request: no shared cache may keep this answer past an upgrade.
export const dynamic = "force-dynamic";

export default async function DemandsPage() {
  if (!SETUP_PART_IN_RELEASE) return <SetupPartClosed title="Demands" />;
  const writable = pageSessionContext(routeDemandRuntime.authenticator, await headers(), routeDemandRuntime.nowEpoch()) !== null;
  return <DemandWorkbench writable={writable} />;
}
