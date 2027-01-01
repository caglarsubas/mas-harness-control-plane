import { closeSession } from "../../lib/ask/gateway";
import { fromOwnPage } from "../../lib/ask/own-page";
import { findSession, SESSION_COOKIE, setCookie, takeGatewaySession } from "../../lib/ask/session";
import { askSettings, type AskSettings } from "../../lib/ask/settings";
import { goTo } from "../../lib/ask/signin";
import { secureJsonResponse } from "../../lib/security/http";

export const dynamic = "force-dynamic";

// Where the sign-in service sends the person after its own sign-out. It changes nothing here and proves nothing, for anybody can lead a browser to it.
export function GET(): Response {
  const settings = askSettings();
  if (!settings) return secureJsonResponse(503, { outcome: "UNAVAILABLE" });
  return goTo(`${settings.publicAddress}/ask${settings.signIn.endSessionEndpoint === null ? "" : "?signin=ended"}`);
}

// The sign-in service's own sign-out. Without the ID token, which is dropped unread and would tell about the person in an address, the service may ask first.
function endingThere({ publicAddress, signIn }: AskSettings): { readonly next?: string } {
  if (signIn.endSessionEndpoint === null) return {};
  const target = new URL(signIn.endSessionEndpoint);
  target.search = new URLSearchParams({ client_id: signIn.clientId, post_logout_redirect_uri: `${publicAddress}/signout` }).toString();
  return { next: target.href };
}

// Forgets the token and the session of this browser, then ends the gateway's session. The sign-in service's own session goes on, unless the page goes to "next".
export async function POST(request: Request): Promise<Response> {
  const settings = askSettings();
  if (!settings) return secureJsonResponse(503, { outcome: "UNAVAILABLE" });
  if (!fromOwnPage(settings, request)) return secureJsonResponse(403, { outcome: "NOT_FROM_PAGE" });
  const cookies = request.headers.get("cookie");
  const session = findSession(cookies);
  takeGatewaySession(cookies);
  if (session) await closeSession(settings, session.token, session.gateway.open.id);
  const response = secureJsonResponse(200, { outcome: "SIGNED_OUT", ...endingThere(settings) });
  response.headers.append("set-cookie", setCookie(SESSION_COOKIE, "", 0));
  return response;
}
