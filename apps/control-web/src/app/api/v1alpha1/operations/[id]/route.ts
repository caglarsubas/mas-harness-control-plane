import { getOperation } from "../../../../../lib/operations/http";
import { routeOperationRuntime } from "../../../../../lib/operations/runtime";
import { setupRoute } from "../../../../../lib/release/setup-part";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request, context: { readonly params: Promise<{ readonly id: string }> }): Promise<Response> {
  return setupRoute(async () => {
    const { id } = await context.params;
    return getOperation(request, routeOperationRuntime, id);
  });
}
