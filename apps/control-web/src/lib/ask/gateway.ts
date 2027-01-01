// Everything this page knows about the chat gateway of the runtime plane: five of its routes.
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";

import { open, readJson, ServiceAway, type Call } from "./call";
import type { Outcome, Passage, Source } from "./outcomes";
import type { AskSession, GatewaySession, OpenSession } from "./session";
import type { AskSettings } from "./settings";

export class NotSignedIn extends Error {}
/** This person has as many sessions with open questions as the gateway allows. */
export class TooManyOpen extends Error {}
class SessionOver extends Error {}

const REPLY_BYTES = 65_536;
const FRAME_BYTES = 8_388_608;
// Sixteen passages of 2,048 bytes, each byte written in six signs.
const PASSAGES_BYTES = 262_144;
const ID = /^(?=.{1,128}$)[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/u;
const ENDED_WITHOUT_ANSWER = new Set(["TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"]);

type Fields = Readonly<Record<string, unknown>>;
const fields = (value: unknown): Fields => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

export const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

function id(value: unknown): string {
  if (!isId(value)) throw new ServiceAway("no id");
  return value;
}

const toGateway = (settings: AskSettings, path: string, call: Omit<Call, "trust">): Promise<IncomingMessage> =>
  open(`${settings.gatewayAddress}/experience/v1/sessions${path}`, { ...call, trust: settings.gatewayTrust });

export async function openSession(settings: AskSettings, token: string): Promise<OpenSession> {
  const response = await toGateway(settings, "", {
    method: "POST",
    headers: { ...bearer(token), "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({ routeId: settings.routeId }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.statusCode !== 201 && response.statusCode !== 429) response.resume();
  if (response.statusCode === 401 || response.statusCode === 403) throw new NotSignedIn("refused by the gateway");
  if (response.statusCode === 429 && (await readJson(response, REPLY_BYTES)).code === "RATE_LIMITED") throw new TooManyOpen("no further session");
  if (response.statusCode !== 201) throw new ServiceAway("no session");
  return { id: id((await readJson(response, REPLY_BYTES)).sessionId), noticed: false };
}

// The session from before, if this person can go on in it. Another person's session is unknown to the gateway (404).
export async function standingSession(settings: AskSettings, token: string, before: OpenSession): Promise<OpenSession | null> {
  const response = await toGateway(settings, `/${before.id}`, { method: "GET", headers: bearer(token), signal: AbortSignal.timeout(10_000) });
  // One that has run out still answers 200 for an hour, as EXPIRED.
  if (response.statusCode === 200) return ["CREATED", "ACTIVE", "IDLE"].includes(String((await readJson(response, FRAME_BYTES)).state)) ? before : null;
  response.resume();
  if (response.statusCode === 401 || response.statusCode === 403) throw new NotSignedIn("refused by the gateway");
  if (response.statusCode === 404) return null;
  throw new ServiceAway("no session");
}

// At sign-out. The person is signed out here whatever the gateway says, so no answer of it is an error.
export async function closeSession(settings: AskSettings, token: string, id: string): Promise<void> {
  try {
    (await toGateway(settings, `/${id}`, { method: "DELETE", headers: bearer(token), signal: AbortSignal.timeout(3_000) })).resume();
  } catch (error) {
    if (!(error instanceof ServiceAway)) throw error;
  }
}

async function* frames(stream: IncomingMessage): AsyncGenerator<Fields> {
  let rest = "";
  stream.setEncoding("utf8");
  for await (const part of stream) {
    rest += part as string;
    if (rest.length > FRAME_BYTES) throw new ServiceAway("frame too long");
    const blocks = rest.split(/\r?\n\r?\n/u);
    rest = blocks.pop() ?? "";
    for (const block of blocks) {
      const data = block.split(/\r?\n/u).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
      if (data) yield fields(JSON.parse(data));
    }
  }
}

function source(value: unknown): Source | null {
  const { sourceId, documentVersion, passage, passageDigest } = fields(value);
  const { start, end } = fields(passage);
  const all = [sourceId, documentVersion, passageDigest];
  if (!all.every((item) => typeof item === "string" && item.length > 0 && item.length <= 512)) return null;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || (start as number) < 0 || (end as number) <= (start as number)) return null;
  return { sourceId, documentVersion, passage: { start, end }, passageDigest } as Source;
}

// The outcome of a frame that ends this task, or null for every other frame.
function outcomeOf(frame: Fields): Outcome | null {
  const display = fields(frame.display);
  if (frame.type === "task.state") {
    if (ENDED_WITHOUT_ANSWER.has(String(display.state))) return { outcome: "TRY_LATER" };
    // The answer's own frame goes before this one. If it did not come, its time is over and the gateway has dropped it.
    return display.state === "TASK_STATE_COMPLETED" ? { outcome: "EXPIRED" } : null;
  }
  if (frame.type !== "answer.ended") return null;
  const ending = fields(display.ending);
  if (ending.word === "WITHHELD_AT_LAST_CHECK") return { outcome: "WITHHELD" };
  if (ending.word === "NOT_ANSWERED") {
    if (ending.reason === "SEARCH_NOT_PERMITTED") return { outcome: "REFUSED" };
    if (ending.reason === "NO_MATCH") return { outcome: "NO_ANSWER" };
    if (ending.reason === "END_NOT_READ_IN_TIME") return { outcome: "NOT_READ" };
    if (ending.reason === "ANSWER_SOURCES_UNREADABLE") return { outcome: "SOURCES_UNCLEAR" };
    return { outcome: ending.retryable === true ? "TRY_LATER" : "NOT_ANSWERED" };
  }
  if (ending.word === "ANSWERED" && display.textExpired === true) return { outcome: "EXPIRED" };
  const sources = Array.isArray(frame.evidenceRefs) ? frame.evidenceRefs.map(source) : [];
  // An answer without a whole source is never shown.
  if (ending.word !== "ANSWERED" || typeof display.text !== "string" || !display.text || sources.length < 1 || sources.includes(null)) return { outcome: "TRY_LATER" };
  return { outcome: "ANSWERED", text: display.text, sources: sources as Source[], task: String(frame.taskId) };
}

async function sendTask(settings: AskSettings, token: string, sessionId: string, text: string, key: string, signal: AbortSignal): Promise<string | Outcome> {
  const response = await toGateway(settings, `/${sessionId}/tasks`, {
    method: "POST",
    headers: { ...bearer(token), "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ text }),
    signal,
  });
  if (response.statusCode === 202) return id((await readJson(response, REPLY_BYTES)).taskId);
  if (response.statusCode === 409) {
    if (["SESSION_ENDED", "SESSION_FULL"].includes(String((await readJson(response, REPLY_BYTES)).code))) throw new SessionOver();
    return { outcome: "TRY_LATER" };
  }
  response.resume();
  if (response.statusCode === 429) return { outcome: "BUSY" };
  if (response.statusCode === 403) return { outcome: "REFUSED" };
  if (response.statusCode === 400 || response.statusCode === 422) return { outcome: "TEXT_REFUSED" };
  if (response.statusCode === 401) throw new NotSignedIn("refused by the gateway");
  if (response.statusCode === 404) throw new SessionOver();
  throw new ServiceAway("no task");
}

// The stream is opened first, because the gateway takes no task before the AI notice has gone out on it.
// Once it has, the stream may no longer hold the notice, and the task goes at once.
async function askOnce(settings: AskSettings, token: string, session: OpenSession, text: string, key: string, limit: AbortSignal): Promise<Outcome> {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, limit]);
  let arrived = false;
  try {
    const listen = (after: Record<string, string> = {}): Promise<IncomingMessage> => toGateway(settings, `/${session.id}/events`, {
      method: "GET", headers: { ...bearer(token), accept: "text/event-stream", ...after }, signal,
    });
    let stream = await listen();
    if (stream.statusCode === 410) {
      const { lastSeq } = await readJson(stream, REPLY_BYTES);
      if (!Number.isSafeInteger(lastSeq)) throw new ServiceAway("no stream");
      stream = await listen({ "last-event-id": String(lastSeq) });
    }
    if (stream.statusCode !== 200) stream.resume();
    if (stream.statusCode === 401) throw new NotSignedIn("refused by the gateway");
    if (stream.statusCode === 204 || stream.statusCode === 404) throw new SessionOver();
    if (stream.statusCode === 403) return { outcome: "REFUSED" };
    if (stream.statusCode === 429) return { outcome: "BUSY" };
    if (stream.statusCode !== 200) throw new ServiceAway("no stream");
    const waiting = frames(stream);
    while (!session.noticed) {
      const next = await waiting.next();
      if (next.done) throw new ServiceAway("no notice");
      session.noticed = next.value.type === "notice.delivered";
    }
    // Frames that come meanwhile wait in the stream, so none is missed.
    const taskId = await sendTask(settings, token, session.id, text, key, signal);
    if (typeof taskId !== "string") return taskId;
    arrived = true;
    for await (const frame of waiting) {
      if (frame.taskId === taskId) {
        const outcome = outcomeOf(frame);
        if (outcome) return outcome;
      }
    }
    throw new ServiceAway("the stream ended");
  } catch (error) {
    if (error instanceof NotSignedIn || error instanceof SessionOver) throw error;
    return { outcome: arrived ? "NOT_IN_TIME" : "UNAVAILABLE" };
  } finally {
    stop.abort();
  }
}

// Opens one new session for all questions that wait for it. If the person signs out meanwhile, it is closed again.
function renew(settings: AskSettings, { token, gateway, stop }: AskSession): Promise<void> {
  gateway.renewing ??= (async () => {
    try {
      const next = await openSession(settings, token);
      if (stop.signal.aborted) await closeSession(settings, token, next.id); else gateway.open = next;
    } finally {
      delete gateway.renewing;
    }
  })();
  return gateway.renewing;
}

// A gateway session can end or be full while its person is still signed in. The question then goes once more, in a new one.
async function askTwice(settings: AskSettings, session: AskSession, text: string, key: string): Promise<Outcome> {
  const { token, gateway, stop } = session;
  const limit = AbortSignal.any([stop.signal, AbortSignal.timeout(settings.waitMs)]);
  const first = gateway.open;
  try {
    return await askOnce(settings, token, first, text, key, limit);
  } catch (error) {
    if (!(error instanceof SessionOver) || stop.signal.aborted) throw error;
  }
  // Another question may have renewed it already.
  if (gateway.open === first) await renew(settings, session);
  return askOnce(settings, token, gateway.open, text, key, limit);
}

export async function askGateway(settings: AskSettings, session: AskSession, text: string, key: string): Promise<Outcome> {
  const { signal } = session.stop;
  try {
    const outcome = await askTwice(settings, session, text, key);
    if (!signal.aborted) return outcome;
  } catch (error) {
    if (!signal.aborted && !(error instanceof NotSignedIn)) return { outcome: error instanceof TooManyOpen ? "TRY_LATER" : "UNAVAILABLE" };
  }
  throw new NotSignedIn("signed out, or refused by the gateway");
}

function passage(value: unknown): Passage | null {
  const { state, text } = fields(value);
  if (state === "NOT_AVAILABLE") return { state };
  return (state === "CURRENT" || state === "SUPERSEDED") && typeof text === "string" && text ? { state, text } : null;
}

// The words of an answer's sources, in the order of the sources, or null when they cannot be had. The permission is asked for anew
// behind the gateway each time, and nothing is kept here. The gateway has checked the words against the digest in the reference.
export async function askPassages(settings: AskSettings, { token, gateway, stop }: AskSession, task: string): Promise<readonly Passage[] | null> {
  const { signal } = stop;
  try {
    const response = await toGateway(settings, `/${gateway.open.id}/tasks/${task}/passages`, {
      method: "GET", headers: bearer(token), signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (response.statusCode !== 200) response.resume();
    if (response.statusCode === 401) throw new NotSignedIn("refused by the gateway");
    if (response.statusCode !== 200) throw new ServiceAway("no passages");
    const { taskId, passages } = await readJson(response, PASSAGES_BYTES);
    const all = taskId === task && Array.isArray(passages) ? passages.map(passage) : [];
    if (all.length < 1 || all.includes(null)) throw new ServiceAway("no passages");
    if (!signal.aborted) return all as Passage[];
  } catch (error) {
    if (!signal.aborted && !(error instanceof NotSignedIn)) return null;
  }
  throw new NotSignedIn("signed out, or refused by the gateway");
}
