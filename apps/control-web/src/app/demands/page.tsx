import { headers } from "next/headers";

import { routeDemandRuntime } from "../../lib/demands/runtime";
import { pageSessionContext } from "../../lib/security/page-session";
import { DemandWorkbench } from "./DemandWorkbench";

export default async function DemandsPage() {
  const writable = pageSessionContext(routeDemandRuntime.authenticator, await headers(), routeDemandRuntime.nowEpoch()) !== null;
  return <DemandWorkbench writable={writable} />;
}
