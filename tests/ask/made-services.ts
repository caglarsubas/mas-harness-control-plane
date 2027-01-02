// Two small stand-ins for tests: a sign-in service and a chat gateway, without a port. Never part of the image.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { wire } from "./wires";

export const ROUTE_ID = "answer.general";
export const CLIENT_ID = "control-web";
export const SOURCE_ID = "5b0c2f7e-3a41-4d8e-9c66-7f1e2d3c4b5a";
export const VERSION = `sha256:${"0123456789abcdef".repeat(4)}`;
export const PASSAGE = "Up to <b>30</b> days a year.\nAsk your manager & wait.";
export const PASSAGE_DIGEST = `sha256:${"ab".repeat(32)}`;

export const STATUS = {
  questions: { from: "2026-12-30T12:00:00Z", to: "2026-12-31T12:00:00Z", taken: 41, answered: 30, notAnswered: 5, withheld: 2, endedOtherwise: 3, noEndSeen: 1, refused: 7, unreadLines: 0 },
  questionsReason: null,
  documents: { count: 14, newest: { version: VERSION, loadedAt: "2026-12-29T08:15:00Z" } },
  documentsReason: null,
};

export type Person = "reader" | "stranger" | "nobody";
export type Answer = "ANSWERED" | "NO_MATCH" | "BUDGET_EXHAUSTED" | "ANSWER_SOURCES_UNREADABLE" | "END_NOT_READ_IN_TIME" | "SEARCH_NOT_PERMITTED" | "INDEX_STALE" | "WITHHELD" | "EXPIRED" | "FAILED" | "GONE" | "TEXT_REFUSED" | "BROKEN" | "SILENT" | "AWAY";

interface Seen { readonly method: string; readonly path: string; readonly authorization: string; readonly key: string; readonly body: string; readonly cookie: string }

async function body(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

export function madeServices() {
  const codes = new Map<string, { readonly challenge: string; readonly redirect: string; readonly person: Person }>();
  const tokens = new Map<string, Person>();
  const sessions = new Map<string, { readonly person: Person; readonly tasks: { readonly id: string; readonly text: string }[]; readonly keys: Map<string, string>; readonly streams: Set<ServerResponse>; noticed: boolean }>();
  const seen: Seen[] = [];
  const state = { person: "reader" as Person, answer: "ANSWERED" as Answer, tokenStatus: 200, tokenSeconds: 300, mostSessions: 1_000, replaysNotice: true, passage: { start: 120, end: 348 } as unknown, words: undefined as unknown, wordsStatus: 200, wordsHang: false, framesGone: false,
    codesTwice: false, openStatus: 0, openCode: "RATE_LIMITED", openAfterMs: 0, closeHangs: false, streamStatus: 0, taskStatus: 0, taskCode: "MADE",
    statusStatus: 200, status: undefined as unknown, statusHangs: false };

  // What the browser does at the sign-in service: it goes there with the address and comes back with a code.
  const authorize = (address: string): string => {
    const query = new URL(address).searchParams;
    const code = randomBytes(16).toString("base64url");
    const redirect = query.get("redirect_uri") ?? "";
    codes.set(code, { challenge: query.get("code_challenge") ?? "", redirect, person: state.person });
    return `${redirect}?${new URLSearchParams({ code, state: query.get("state") ?? "" })}`;
  };

  const signIn = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/token" && request.method === "POST") {
      const form = new URLSearchParams(await body(request));
      if (state.tokenStatus !== 200) { json(response, state.tokenStatus, { error: "server_error", access_token: "leak" }); return; }
      const found = codes.get(form.get("code") ?? "");
      if (!state.codesTwice) codes.delete(form.get("code") ?? "");
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!found || found.challenge !== challenge || found.redirect !== form.get("redirect_uri") || form.get("client_id") !== CLIENT_ID || form.get("grant_type") !== "authorization_code") {
        json(response, 400, { error: "invalid_grant" });
        return;
      }
      const token = `made-token-${randomBytes(12).toString("base64url")}`;
      tokens.set(token, found.person);
      json(response, 200, { access_token: token, token_type: "Bearer", expires_in: state.tokenSeconds, id_token: "dropped", refresh_token: "dropped-too" });
      return;
    }
    json(response, 404, {});
  });

  const frame = (response: ServerResponse, seq: number, type: string, taskId: string | null, display: unknown, extra: object = {}): void => {
    response.write(`id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ seq, type, at: "2026-12-31T00:00:00Z", correlationId: "made", ...(taskId ? { taskId } : {}), lineOrigin: "SYSTEM", display, ...extra })}\n\n`);
  };

  const end = (response: ServerResponse, seq: number, task: { readonly id: string; readonly text: string }): void => {
    const show = (ending: object, more: object = {}, extra: object = {}) => frame(response, seq, "answer.ended", task.id, { operationId: `operation.${task.id}`, ending, ...more }, extra);
    if (state.answer === "ANSWERED") {
      show({ word: "ANSWERED", retryable: false }, { text: `Answer to: ${task.text}` }, { lineOrigin: "AGENT", evidenceRefs: [{ sourceId: SOURCE_ID, documentVersion: VERSION, passage: state.passage, passageDigest: PASSAGE_DIGEST }] });
    } else if (state.answer === "BROKEN") show({ word: "ANSWERED", retryable: false }, { text: "No source for this" });
    else if (state.answer === "EXPIRED") show({ word: "ANSWERED", retryable: false }, { textExpired: true });
    else if (state.answer === "WITHHELD") show({ word: "WITHHELD_AT_LAST_CHECK", retryable: true });
    else if (state.answer === "FAILED") frame(response, seq, "task.state", task.id, { state: "TASK_STATE_FAILED" });
    else if (state.answer === "GONE") frame(response, seq, "task.state", task.id, { state: "TASK_STATE_COMPLETED" });
    else if (state.answer === "END_NOT_READ_IN_TIME") frame(response, seq, "answer.ended", task.id, { ending: { word: "NOT_ANSWERED", retryable: true, reason: state.answer } });
    else if (state.answer !== "SILENT") show({ word: "NOT_ANSWERED", retryable: state.answer === "INDEX_STALE", reason: state.answer });
  };

  const gateway = createServer(async (request, response) => {
    const path = request.url ?? "/";
    const text = await body(request);
    const authorization = String(request.headers.authorization ?? "");
    const key = String(request.headers["idempotency-key"] ?? "");
    seen.push({ method: request.method ?? "", path, authorization, key, body: text, cookie: request.headers.cookie ?? "" });
    const person = tokens.get(authorization.replace(/^Bearer /u, ""));
    if (state.answer === "AWAY") { json(response, 503, { code: "TASK_SERVICE_UNAVAILABLE", retryable: true, correlationId: "made" }); return; }
    if (!person || person === "nobody") { json(response, 401, { code: "UNAUTHENTICATED", retryable: false, correlationId: "made" }); return; }
    if (request.method === "POST" && !/^.{16,128}$/u.test(key)) { json(response, 400, { code: "INVALID_REQUEST", retryable: false, correlationId: "made" }); return; }
    const refusal = (status: number, code = "MADE"): void => json(response, status, { code, retryable: false, correlationId: "made" });
    if (request.method === "GET" && path === "/experience/v1/status") {
      if (state.statusHangs) return;
      if (state.statusStatus !== 200 || person === "stranger") { refusal(state.statusStatus === 200 ? 403 : state.statusStatus, "FORBIDDEN"); return; }
      json(response, 200, state.status ?? STATUS);
      return;
    }
    if (request.method === "POST" && path === "/experience/v1/sessions") {
      if (state.openStatus) { refusal(state.openStatus, state.openCode); return; }
      if (state.openAfterMs) await new Promise((done) => { setTimeout(done, state.openAfterMs); });
      if ([...sessions.values()].filter((item) => item.person === person).length >= state.mostSessions) { json(response, 429, { code: "RATE_LIMITED", retryable: true, correlationId: "made" }); return; }
      const id = `session.${randomBytes(6).toString("hex")}`;
      sessions.set(id, { person, tasks: [], keys: new Map(), streams: new Set(), noticed: false });
      json(response, 201, { sessionId: id, state: "CREATED" });
      return;
    }
    if (request.method === "DELETE" && state.closeHangs) return;
    const match = /^\/experience\/v1\/sessions\/([^/]+)\/(events|tasks|tasks\/[^/]+\/passages)$|^\/experience\/v1\/sessions\/([^/]+)$/u.exec(path);
    const session = match && sessions.get(match[1] ?? match[3]!);
    if (!match || !session || session.person !== person) { json(response, 404, { code: "NOT_FOUND", retryable: false, correlationId: "made" }); return; }
    if (match[3] && request.method === "DELETE") { session.streams.forEach((stream) => stream.destroy()); sessions.delete(match[3]); response.writeHead(204).end(); return; }
    if (match[3]) { json(response, 200, { sessionId: match[3], state: "IDLE" }); return; }
    if (match[2] === "events") {
      if (state.streamStatus) { refusal(state.streamStatus); return; }
      const from = request.headers["last-event-id"];
      if (state.framesGone && from === undefined) { json(response, 410, { code: "FRAMES_GONE", retryable: false, correlationId: "made", session: `/experience/v1/sessions/${match[1]}`, lastSeq: 7 }); return; }
      if (state.framesGone && from !== "7") { json(response, 400, { code: "INVALID_REQUEST", retryable: false, correlationId: "made" }); return; }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(": alive\n\n");
      if (!session.noticed || state.replaysNotice) frame(response, 1, "notice.delivered", null, { id: "notice.default" });
      session.noticed = true;
      session.tasks.forEach((task, index) => frame(response, index + 2, "answer.ended", task.id, { operationId: `operation.${task.id}`, ending: { word: "ANSWERED", retryable: false }, textExpired: true }));
      session.streams.add(response);
      request.on("close", () => session.streams.delete(response));
      return;
    }
    if (match[2]!.endsWith("/passages")) {
      const task = match[2]!.split("/")[1];
      if (request.method !== "GET" || !session.tasks.some((item) => item.id === task)) { refusal(404, "NOT_FOUND"); return; }
      if (state.wordsHang) return;
      if (state.wordsStatus !== 200) { refusal(state.wordsStatus, "SOURCE_SERVICE_UNAVAILABLE"); return; }
      json(response, 200, state.words ?? { taskId: task, passages: [{ state: "CURRENT", text: PASSAGE }] });
      return;
    }
    if (!session.noticed) { json(response, 409, { code: "NOTICE_NOT_DELIVERED", retryable: false, correlationId: "made" }); return; }
    if (state.taskStatus) { const status = state.taskStatus; if (state.taskCode.startsWith("SESSION_")) state.taskStatus = 0; refusal(status, state.taskCode); return; }
    if (person === "stranger") { json(response, 403, { code: "FORBIDDEN", retryable: false, correlationId: "made" }); return; }
    if (state.answer === "TEXT_REFUSED") { json(response, 422, { code: "TEXT_REFUSED", retryable: false, correlationId: "made" }); return; }
    const known = session.keys.get(key);
    const task = known ? session.tasks.find((item) => item.id === known)! : { id: `task.${randomBytes(6).toString("hex")}`, text: (JSON.parse(text) as { text: string }).text };
    if (!known) { session.tasks.push(task); session.keys.set(key, task.id); }
    json(response, 202, { taskId: task.id, state: "TASK_STATE_SUBMITTED" });
    setTimeout(() => session.streams.forEach((stream) => end(stream, session.tasks.length + 1, task)), 5);
  });

  const signInAddress = wire((socket) => signIn.emit("connection", socket));
  const gatewayAddress = wire((socket) => gateway.emit("connection", socket));
  return {
    signInAddress, gatewayAddress, seen, state, authorize,
    settings: (publicAddress: string, waitMs = 400) => ({
      schemaVersion: "planeon.control.ask-settings/v2",
      publicAddress,
      gatewayAddress,
      routeId: ROUTE_ID,
      waitMs,
      callPort: 8_461,
      healthPort: 8_481,
      signIn: { authorizationEndpoint: `${signInAddress}/authorize`, tokenEndpoint: `${signInAddress}/token`, clientId: CLIENT_ID, scope: "openid", endSignInSession: false },
    }),
    forgetSessions: () => sessions.clear(),
    openSessions: () => sessions.size,
    forgetTokens: () => tokens.clear(),
  };
}
