import { askGateway, NotSignedIn } from "../../../lib/ask/gateway";
import { troubleWith, type Outcome } from "../../../lib/ask/outcomes";
import { bodyOf, fromOwnPage } from "../../../lib/ask/own-page";
import { endToken, findSession } from "../../../lib/ask/session";
import { askSettings } from "../../../lib/ask/settings";
import { secureJsonResponse } from "../../../lib/security/http";

export const dynamic = "force-dynamic";

const STATUS: Readonly<Record<Outcome["outcome"], number>> = Object.freeze({
  ANSWERED: 200, NO_ANSWER: 200, WITHHELD: 200, EXPIRED: 200, TRY_LATER: 200, BUSY: 200, NOT_ANSWERED: 200, NOT_READ: 200, SOURCES_UNCLEAR: 200,
  INVALID: 400, NOT_TEXT: 400, SIGNED_OUT: 401, REFUSED: 403, NOT_FROM_PAGE: 403, TOO_LONG: 413, TEXT_REFUSED: 422, UNAVAILABLE: 503, NOT_IN_TIME: 504,
});
const reply = (outcome: Outcome): Response => secureJsonResponse(STATUS[outcome.outcome], outcome);

async function questionOf(request: Request, mine: string): Promise<{ readonly text: string; readonly key: string } | Outcome> {
  try {
    const body = await bodyOf(request);
    if (body === null) return { outcome: "TOO_LONG" };
    const { text, key, mark } = JSON.parse(body) as Record<string, unknown>;
    if (typeof text !== "string" || typeof key !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(key)) return { outcome: "NOT_FROM_PAGE" };
    // The page was drawn for another sign-in than the one that is open now: that one stays, and nobody is asked.
    if (mark !== mine) return { outcome: "SIGNED_OUT" };
    return troubleWith(text) ?? { text, key };
  } catch {
    return { outcome: "NOT_FROM_PAGE" };
  }
}

export async function POST(request: Request): Promise<Response> {
  const settings = askSettings();
  if (!settings) return reply({ outcome: "UNAVAILABLE" });
  if (!fromOwnPage(settings, request)) return reply({ outcome: "NOT_FROM_PAGE" });
  const cookie = request.headers.get("cookie");
  const session = findSession(cookie);
  if (!session) return reply({ outcome: "SIGNED_OUT" });
  const question = await questionOf(request, session.mark);
  if ("outcome" in question) return reply(question);
  try {
    return reply(await askGateway(settings, session, question.text, question.key));
  } catch (error) {
    if (!(error instanceof NotSignedIn)) throw error;
    endToken(cookie);
    return reply({ outcome: "SIGNED_OUT" });
  }
}
