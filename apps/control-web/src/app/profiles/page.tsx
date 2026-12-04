import { headers } from "next/headers";

import { routeProfileRuntime } from "../../lib/profiles/runtime";
import { pageSessionContext } from "../../lib/security/page-session";
import { ProfileWorkbench } from "./ProfileWorkbench";

export default async function ProfilesPage() {
  const writable = pageSessionContext(routeProfileRuntime.authenticator, await headers(), routeProfileRuntime.nowEpoch()) !== null;
  return <ProfileWorkbench writable={writable} />;
}
