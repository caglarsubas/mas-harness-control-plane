import { requestBundle } from "../../../../lib/profiles/http";
import { routeProfileRuntime } from "../../../../lib/profiles/runtime";
import { setupRoute } from "../../../../lib/release/setup-part";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return setupRoute(() => requestBundle(request, routeProfileRuntime));
}
