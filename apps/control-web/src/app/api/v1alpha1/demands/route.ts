import { createDemand } from "../../../../lib/demands/http";
import { routeDemandRuntime } from "../../../../lib/demands/runtime";
import { setupRoute } from "../../../../lib/release/setup-part";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return setupRoute(() => createDemand(request, routeDemandRuntime));
}

