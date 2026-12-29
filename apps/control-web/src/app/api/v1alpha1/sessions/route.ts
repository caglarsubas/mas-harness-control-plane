import { createQuestionnaireSession } from "../../../../lib/questionnaire/http";
import { routeQuestionnaireRuntime } from "../../../../lib/questionnaire/runtime";
import { setupRoute } from "../../../../lib/release/setup-part";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return setupRoute(() => createQuestionnaireSession(request, routeQuestionnaireRuntime));
}
