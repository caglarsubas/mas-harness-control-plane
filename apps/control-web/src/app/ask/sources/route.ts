import { askPassages, isId, NotSignedIn } from "../../../lib/ask/gateway";
import type { Outcome, Passages } from "../../../lib/ask/outcomes";
import { bodyOf, fromOwnPage } from "../../../lib/ask/own-page";
import { endToken, findSession } from "../../../lib/ask/session";
import { askSettings } from "../../../lib/ask/settings";
import { secureJsonResponse } from "../../../lib/security/http";

export const dynamic = "force-dynamic";

const reply = (status: number, outcome: Outcome | Passages): Response => secureJsonResponse(status, outcome);

async function taskOf(request: Request): Promise<{ readonly task: string; readonly mark: unknown } | null> {
  try {
    const { task, mark } = JSON.parse(await bodyOf(request) ?? "") as Record<string, unknown>;
    return isId(task) ? { task, mark } : null;
  } catch {
    return null;
  }
}

// The words of one answer's sources. They come after the answer, so that it never waits for them.
export async function POST(request: Request): Promise<Response> {
  const settings = askSettings();
  if (!settings) return reply(503, { outcome: "UNAVAILABLE" });
  if (!fromOwnPage(settings, request)) return reply(403, { outcome: "NOT_FROM_PAGE" });
  const cookie = request.headers.get("cookie");
  const session = findSession(cookie);
  if (!session) return reply(401, { outcome: "SIGNED_OUT" });
  const asked = await taskOf(request);
  if (asked === null) return reply(403, { outcome: "NOT_FROM_PAGE" });
  // As for a question: a page of another sign-in gets nothing, and the open one stays.
  if (asked.mark !== session.mark) return reply(401, { outcome: "SIGNED_OUT" });
  try {
    const passages = await askPassages(settings, session, asked.task);
    return passages ? reply(200, { outcome: "PASSAGES", passages }) : reply(503, { outcome: "UNAVAILABLE" });
  } catch (error) {
    if (!(error instanceof NotSignedIn)) throw error;
    endToken(cookie);
    return reply(401, { outcome: "SIGNED_OUT" });
  }
}
