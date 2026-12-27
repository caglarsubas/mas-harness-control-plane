import { reviewQuestionnaireSession } from "../../../../../../lib/questionnaire/http";
import { routeQuestionnaireRuntime } from "../../../../../../lib/questionnaire/runtime";
import { setupRoute } from "../../../../../../lib/release/setup-part";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request, context: { readonly params: Promise<{ readonly id: string }> }): Promise<Response> {
  return setupRoute(async () => {
    const { id } = await context.params;
    return reviewQuestionnaireSession(request, routeQuestionnaireRuntime, id);
  });
}
