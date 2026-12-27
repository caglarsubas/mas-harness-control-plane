import { getApproval } from "../../../../../lib/demands/http";
import { routeDemandRuntime } from "../../../../../lib/demands/runtime";
import { setupRoute } from "../../../../../lib/release/setup-part";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request, context: { readonly params: Promise<{ readonly id: string }> }): Promise<Response> {
  return setupRoute(async () => {
    const { id } = await context.params;
    return getApproval(request, routeDemandRuntime, id);
  });
}

