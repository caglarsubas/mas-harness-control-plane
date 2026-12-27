import { headers } from "next/headers";

import { SetupPartClosed } from "../../components/release/SetupPartClosed";
import { routeProfileRuntime } from "../../lib/profiles/runtime";
import { SETUP_PART_IN_RELEASE } from "../../lib/release/setup-part";
import { pageSessionContext } from "../../lib/security/page-session";
import { ProfileWorkbench } from "./ProfileWorkbench";

// Rendered for each request: no shared cache may keep this answer past an upgrade.
export const dynamic = "force-dynamic";

export default async function ProfilesPage() {
  if (!SETUP_PART_IN_RELEASE) return <SetupPartClosed title="Profile review" />;
  const writable = pageSessionContext(routeProfileRuntime.authenticator, await headers(), routeProfileRuntime.nowEpoch()) !== null;
  return <ProfileWorkbench writable={writable} />;
}
