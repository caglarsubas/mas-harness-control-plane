import { secureJsonResponse } from "../../../lib/security/http";
import { askSettings } from "../../../lib/ask/settings";
import { finishSignIn } from "../../../lib/ask/signin";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const settings = askSettings();
  return settings ? finishSignIn(settings, request) : secureJsonResponse(503, { outcome: "UNAVAILABLE" });
}
