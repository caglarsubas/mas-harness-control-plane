import { secureJsonResponse } from "../../lib/security/http";
import { askSettings } from "../../lib/ask/settings";
import { startSignIn } from "../../lib/ask/signin";
import { wantedPage } from "../../lib/console/pages";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  const settings = askSettings();
  return settings ? startSignIn(settings, wantedPage(new URL(request.url).searchParams.get("to"))) : secureJsonResponse(503, { outcome: "UNAVAILABLE" });
}
