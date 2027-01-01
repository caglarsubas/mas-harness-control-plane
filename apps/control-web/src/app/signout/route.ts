import { closeSession } from "../../lib/ask/gateway";
import { fromOwnPage } from "../../lib/ask/own-page";
import { findSession, SESSION_COOKIE, setCookie, takeGatewaySession } from "../../lib/ask/session";
import { askSettings } from "../../lib/ask/settings";
import { secureJsonResponse } from "../../lib/security/http";

export const dynamic = "force-dynamic";

// Forgets the token and the session of this browser, then ends the gateway's session. The sign-in service may still know the person.
export async function POST(request: Request): Promise<Response> {
  const settings = askSettings();
  if (!settings) return secureJsonResponse(503, { outcome: "UNAVAILABLE" });
  if (!fromOwnPage(settings, request)) return secureJsonResponse(403, { outcome: "NOT_FROM_PAGE" });
  const cookies = request.headers.get("cookie");
  const session = findSession(cookies);
  takeGatewaySession(cookies);
  if (session) await closeSession(settings, session.token, session.gateway.open.id);
  const response = secureJsonResponse(200, { outcome: "SIGNED_OUT" });
  response.headers.append("set-cookie", setCookie(SESSION_COOKIE, "", 0));
  return response;
}
