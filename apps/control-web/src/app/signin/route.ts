import { secureJsonResponse } from "../../lib/security/http";
import { askSettings } from "../../lib/ask/settings";
import { startSignIn } from "../../lib/ask/signin";

export const dynamic = "force-dynamic";

export function GET(): Response {
  const settings = askSettings();
  return settings ? startSignIn(settings) : secureJsonResponse(503, { outcome: "UNAVAILABLE" });
}
