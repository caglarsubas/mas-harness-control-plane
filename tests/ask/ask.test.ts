import { execFileSync } from "node:child_process";
import { createDecipheriv, createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, type FunctionComponent, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../../apps/control-web/next.config";
import { AskForm, Quote, Rest, Result, withPassages } from "../../apps/control-web/src/components/ask/AskForm";
import { AskPanel } from "../../apps/control-web/src/components/ask/AskPanel";
import { SignedInPage } from "../../apps/control-web/src/components/ask/SignedIn";
import { POST as question } from "../../apps/control-web/src/app/ask/question/route";
import { POST as sources } from "../../apps/control-web/src/app/ask/sources/route";
import { POST as signOut } from "../../apps/control-web/src/app/signout/route";
import { GET as signIn } from "../../apps/control-web/src/app/signin/route";
import { GET as signInReturn } from "../../apps/control-web/src/app/signin/return/route";
import AskPage from "../../apps/control-web/src/app/ask/page";
import { open, ServiceAway } from "../../apps/control-web/src/lib/ask/call";
import { wordsFor, type Outcome, type Passage } from "../../apps/control-web/src/lib/ask/outcomes";
import { askPageState } from "../../apps/control-web/src/lib/ask/page-state";
import { findSession, keepSession } from "../../apps/control-web/src/lib/ask/session";
import { readSettings, theRun, type Run } from "../../apps/control-web/src/lib/ask/settings";
import { readAtStart } from "../../apps/control-web/src/lib/ask/start";
import { madeServices, PASSAGE, PASSAGE_DIGEST, ROUTE_ID, SOURCE_ID, VERSION, type Answer, type Person } from "./made-services";
import { wire } from "./wires";

const PAGE = "http://127.0.0.1:3000";
const KEY = "0b7f3c1e-5a52-4b7e-9d55-1f2e3d4c5b6a";
vi.mock("node:http", async (original) => {
  const real = await original<typeof import("node:http")>();
  const { requestOver } = await import("./wires");
  return { ...real, request: requestOver(real.request) };
});
// The cookie of the browser that opens the page.
const browser = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: browser.cookie }) }));
// React's hooks, or those of a stage while it draws.
const stage = vi.hoisted(() => ({ hooks: null as Record<string, (first: never) => unknown> | null }));
vi.mock("react", async (original) => {
  const real = await original<Record<string, (first: never) => unknown>>();
  const hook = (name: string) => (first: never, more: never) => stage.hooks ? stage.hooks[name]!(first) : (real[name] as (...all: never[]) => unknown)(first, more);
  return { ...real, useState: hook("useState"), useRef: hook("useRef"), useEffect: hook("useEffect") };
});
let made: ReturnType<typeof madeServices>;

const RUN = Symbol.for("planeon.control.run");
const setRun = (run: Run | undefined): void => { (globalThis as unknown as Record<symbol, unknown>)[RUN] = run; };
const folderWith = (settings: unknown, files: Readonly<Record<string, string>> = {}): string => {
  const folder = mkdtempSync(join(tmpdir(), "ask-"));
  for (const [name, words] of Object.entries({ "settings.json": typeof settings === "string" ? settings : JSON.stringify(settings), ...files })) writeFileSync(join(folder, name), words, { mode: 0o600 });
  return folder;
};

beforeAll(() => {
  made = madeServices();
  vi.stubEnv("PLANEON_SETTINGS_DIR", folderWith(made.settings(PAGE)));
  // What serve.mjs does before and after the start hook.
  const run: Run = { tell: ({ page }) => { run.page = page; } };
  setRun(run);
  readAtStart();
});
afterAll(() => { vi.unstubAllEnvs(); });
beforeEach(() => { made.state.person = "reader"; made.state.answer = "ANSWERED"; Object.assign(made.state, { tokenStatus: 200, tokenSeconds: 300, mostSessions: 1_000, replaysNotice: true, passage: { start: 120, end: 348 }, words: undefined, wordsStatus: 200, wordsHang: false, framesGone: false, codesTwice: false, openStatus: 0, openCode: "RATE_LIMITED", openAfterMs: 0, closeHangs: false, streamStatus: 0, taskStatus: 0, taskCode: "MADE" }); made.forgetSessions(); made.seen.length = 0; });
afterEach(() => { vi.useRealTimers(); });

const cookieOf = (response: Response, name: string): string => {
  const line = response.headers.getSetCookie().find((item) => item.startsWith(`${name}=`));
  if (!line) throw new Error(`no cookie ${name}`);
  return line;
};
const pair = (line: string): string => line.split(";", 1)[0]!;

async function toProvider(): Promise<{ readonly attempt: string; readonly back: string; readonly start: Response }> {
  const start = await signIn(new Request(`${PAGE}/signin`));
  return { attempt: pair(cookieOf(start, "__Host-planeon_ask_signin")), back: made.authorize(start.headers.get("location")!), start };
}

async function signedIn(person: Person = "reader", before = ""): Promise<string> {
  made.state.person = person;
  const { attempt, back } = await toProvider();
  const response = await signInReturn(new Request(back, { headers: { cookie: `${attempt}; ${before}` } }));
  expect(response.headers.get("location")).toBe(`${PAGE}/ask`);
  return pair(cookieOf(response, "__Host-planeon_ask"));
}

// A header that is null is left out.
const posted = (path: string, headers: Record<string, string | null>, body: BodyInit = "{}"): Request => new Request(`${PAGE}${path}`, {
  method: "POST", body, duplex: "half",
  headers: Object.entries({ "content-type": "application/json", origin: PAGE, ...headers }).filter((entry): entry is [string, string] => entry[1] !== null),
} as RequestInit);
const markOf = (cookie: string): string => findSession(cookie)?.mark ?? "none";
const ask = (cookie: string, text: unknown = "How many days may I travel?", headers: Record<string, string | null> = {}, key: unknown = KEY, mark: unknown = markOf(cookie)): Promise<Response> =>
  question(posted("/ask/question", { cookie, ...headers }, JSON.stringify({ text, key, mark })));

describe("signing in", () => {
  it("goes to the sign-in service with PKCE and a state, and ties the attempt to this browser", async () => {
    const { start } = await toProvider();
    expect(start.status).toBe(303);
    const target = new URL(start.headers.get("location")!);
    expect(target.origin).toBe(made.signInAddress);
    expect(Object.fromEntries(target.searchParams)).toMatchObject({ response_type: "code", client_id: "control-web", redirect_uri: `${PAGE}/signin/return`, code_challenge_method: "S256", scope: "openid" });
    expect(target.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(target.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(cookieOf(start, "__Host-planeon_ask_signin")).toMatch(/; Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax$/u);
  });

  it("counts a person as signed in only when the gateway takes the token", async () => {
    const cookie = await signedIn();
    expect(askPageState(cookie)).toBe("SIGNED_IN");
    const opened = made.seen.filter((item) => item.path === "/experience/v1/sessions");
    expect(opened).toHaveLength(1);
    expect(opened[0]!.authorization).toMatch(/^Bearer made-token-/u);
    expect(JSON.parse(opened[0]!.body)).toEqual({ routeId: ROUTE_ID });
  });

  it("puts no token, code or verifier into a cookie or an address", async () => {
    const { attempt, back } = await toProvider();
    const response = await signInReturn(new Request(back, { headers: { cookie: attempt } }));
    const outside = JSON.stringify([...response.headers]) + await response.text();
    expect(outside).not.toContain("made-token");
    expect(outside).not.toContain(new URL(back).searchParams.get("code")!);
    expect(cookieOf(response, "__Host-planeon_ask")).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Lax$/u);
  });

  it.each(["another browser", "a changed state", "a code used twice", "a person the gateway refuses", "no code"])("refuses %s with the same answer", async (what) => {
    made.state.person = what.startsWith("a person") ? "nobody" : "reader";
    const { attempt, back } = await toProvider();
    const url = new URL(back);
    if (what === "a changed state") url.searchParams.set("state", "A".repeat(43));
    if (what === "no code") url.searchParams.delete("code");
    if (what === "a code used twice") await signInReturn(new Request(url, { headers: { cookie: attempt } }));
    const response = await signInReturn(new Request(url, { headers: what === "another browser" ? {} : { cookie: attempt } }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${PAGE}/ask?signin=refused`);
    expect(response.headers.getSetCookie().some((line) => line.startsWith("__Host-planeon_ask="))).toBe(false);
  });

  it("keeps the gateway's session over a new sign-in, so the bound of four open ones is never met", async () => {
    made.state.mostSessions = 4;
    let cookie = "";
    for (let round = 0; round < 6; round += 1) {
      const next = await signedIn("reader", cookie);
      expect(next).not.toBe(cookie);
      if (cookie) expect(askPageState(cookie)).toBe("SIGNED_OUT");
      cookie = next;
    }
    expect(made.seen.filter((item) => item.method === "POST" && item.path === "/experience/v1/sessions")).toHaveLength(1);
    expect((await ask(cookie)).status).toBe(200);
  });

  it("gives another person at the same browser a session of their own", async () => {
    const first = await signedIn("reader");
    const second = await signedIn("stranger", first);
    expect(made.seen.filter((item) => item.method === "POST" && item.path === "/experience/v1/sessions")).toHaveLength(2);
    expect((await ask(second)).status).toBe(403);
    expect((await ask(first)).status).toBe(401);
  });

  it("signs a person out when the token ends, and takes up the same session afterwards", async () => {
    const cookie = await signedIn();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 301_000 });
    expect(askPageState(cookie)).toBe("SIGNED_OUT");
    made.seen.length = 0;
    expect((await ask(cookie)).status).toBe(401);
    expect(made.seen).toHaveLength(0);
    await signedIn("reader", cookie);
    expect(made.seen.map((item) => item.method)).toEqual(["GET"]);
  });

  it("leaves a place whose token has ended to its person, while there is room", async () => {
    const cookie = await signedIn();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 301_000 });
    await signedIn("stranger");
    made.seen.length = 0;
    await signedIn("reader", cookie);
    expect(made.seen.map((item) => item.method)).toEqual(["GET"]);
  });

  it("has 4,096 places, and gives those away first whose token has ended", async () => {
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now });
    const place = (seconds: number): string | null => keepSession("made-token", { open: { id: "session.made", noticed: false } }, seconds);
    const cookie = (value: string | null): string => `__Host-planeon_ask=${value}`;
    const short = place(60);
    const long = place(3_600);
    let taken = 2;
    while (taken < 5_000 && place(600) !== null) taken += 1;
    expect(taken).toBeLessThanOrEqual(4_096);
    expect(taken).toBeGreaterThan(3_900);
    const { attempt, back } = await toProvider();
    expect((await signInReturn(new Request(back, { headers: { cookie: attempt } }))).headers.get("location")).toBe(`${PAGE}/ask?signin=unavailable`);
    expect([short, long].map((one) => askPageState(cookie(one)))).toEqual(["SIGNED_IN", "SIGNED_IN"]);
    vi.setSystemTime(now + 61_000);
    const next = await signedIn();
    expect([cookie(short), cookie(long), next].map(askPageState)).toEqual(["SIGNED_OUT", "SIGNED_IN", "SIGNED_IN"]);
    // Later the places are free again, also for the tests after this one.
    vi.setSystemTime(now + 601_000);
    expect(place(1)).not.toBeNull();
    expect(askPageState(cookie(long))).toBe("SIGNED_IN");
  });

  it("says so when the sign-in service or the gateway is away", async () => {
    for (const away of ["service", "gateway"]) {
      const { attempt, back } = await toProvider();
      if (away === "service") made.state.tokenStatus = 500; else { made.state.tokenStatus = 200; made.state.answer = "AWAY"; }
      const response = await signInReturn(new Request(back, { headers: { cookie: attempt } }));
      expect(response.headers.get("location"), away).toBe(`${PAGE}/ask?signin=unavailable`);
    }
  });
});

describe("a sign-in that does not end well", () => {
  const back = (state: string, cookie: string, more = "error=access_denied"): Promise<Response> => signInReturn(new Request(`${PAGE}/signin/return?${more}&state=${state}`, { headers: { cookie } }));
  const stateOf = (start: Response): string => new URL(start.headers.get("location")!).searchParams.get("state")!;

  it.each(["refused by the sign-in service", "a refused code", "the sign-in service away", "the gateway away", "a person the gateway refuses"])("ends the session of the person before: %s", async (what) => {
    const before = await signedIn();
    made.state.person = what.startsWith("a person") ? "nobody" : "reader";
    const { attempt, back: address, start } = await toProvider();
    if (what === "the sign-in service away") made.state.tokenStatus = 500;
    if (what === "the gateway away") made.state.answer = "AWAY";
    const cookie = `${attempt}; ${before}`;
    const response = what.startsWith("refused by") ? await back(stateOf(start), cookie)
      : what === "a refused code" ? await back(stateOf(start), cookie, "code=never-given")
      : await signInReturn(new Request(address, { headers: { cookie } }));
    expect(response.headers.get("location")).toMatch(/\/ask\?signin=(?:refused|unavailable)$/u);
    expect(askPageState(before)).toBe("SIGNED_OUT");
    made.state.answer = "ANSWERED";
    expect((await ask(before)).status).toBe(401);
  });

  it("signs nobody out for a return that belongs to no attempt of this browser", async () => {
    const before = await signedIn();
    const { attempt } = await toProvider();
    for (const cookie of [before, `${attempt}; ${before}`]) await back("A".repeat(43), cookie);
    expect(askPageState(before)).toBe("SIGNED_IN");
  });

  it("lets the true return through after a bare one, and the newest of two tabs", async () => {
    const old = await toProvider();
    const { attempt, back: address } = await toProvider();
    for (const wrong of [`${PAGE}/signin/return`, old.back]) {
      const response = await signInReturn(new Request(wrong, { headers: { cookie: attempt } }));
      expect(response.headers.get("location")).toBe(`${PAGE}/ask?signin=refused`);
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect((await signInReturn(new Request(address, { headers: { cookie: attempt } }))).headers.get("location")).toBe(`${PAGE}/ask`);
  });

  it("uses an attempt once, even if the sign-in service takes its code twice", async () => {
    made.state.codesTwice = true;
    const { attempt, back: address } = await toProvider();
    const places = [];
    for (let time = 0; time < 2; time += 1) places.push((await signInReturn(new Request(address, { headers: { cookie: attempt } }))).headers.get("location"));
    expect(places).toEqual([`${PAGE}/ask`, `${PAGE}/ask?signin=refused`]);
  });

  it("takes no attempt after ten minutes, and none that was changed", async () => {
    const { attempt, back: address } = await toProvider();
    const changed = attempt.slice(0, 60) + (attempt[60] === "A" ? "B" : "A") + attempt.slice(61);
    expect((await signInReturn(new Request(address, { headers: { cookie: changed } }))).headers.get("location")).toBe(`${PAGE}/ask?signin=refused`);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 601_000 });
    expect((await signInReturn(new Request(address, { headers: { cookie: attempt } }))).headers.get("location")).toBe(`${PAGE}/ask?signin=refused`);
  });

  it("goes on after a flood of starts, and shows no state or verifier in the cookie", async () => {
    for (let count = 0; count < 5_000; count += 1) await signIn(new Request(`${PAGE}/signin`));
    const { start } = await toProvider();
    expect(new URL(start.headers.get("location")!).origin).toBe(made.signInAddress);
    const value = pair(cookieOf(start, "__Host-planeon_ask_signin")).split("=")[1]!;
    expect(value).not.toContain(stateOf(start));
    expect(Buffer.from(value, "base64url").toString("latin1")).not.toContain(stateOf(start));
    await signedIn();
  });

  it.each([["RATE_LIMITED", "busy"], ["SOMETHING_ELSE", "unavailable"]])("says that too many questions are open only when the gateway says it: %s", async (openCode, trouble) => {
    Object.assign(made.state, { openStatus: 429, openCode });
    const { attempt, back: address } = await toProvider();
    expect((await signInReturn(new Request(address, { headers: { cookie: attempt } }))).headers.get("location")).toBe(`${PAGE}/ask?signin=${trouble}`);
  });

  it("seals an attempt with a key of its own", async () => {
    const { attempt } = await toProvider();
    const bytes = Buffer.from(attempt.split("=")[1]!, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", Buffer.alloc(32), bytes.subarray(0, 12)).setAuthTag(bytes.subarray(12, 28));
    decipher.update(bytes.subarray(28));
    expect(() => decipher.final()).toThrow();
  });
});

describe("signing out", () => {
  it("forgets the token, takes the cookie away and leaves nothing for the next person", async () => {
    const cookie = await signedIn();
    const response = await signOut(posted("/signout", { cookie }));
    expect(response.status).toBe(200);
    expect(cookieOf(response, "__Host-planeon_ask")).toMatch(/^__Host-planeon_ask=; Max-Age=0; Path=\/; Secure; HttpOnly; SameSite=Lax$/u);
    expect(askPageState(cookie)).toBe("SIGNED_OUT");
    expect((await ask(cookie)).status).toBe(401);
    made.seen.length = 0;
    await signedIn("reader", cookie);
    expect(made.seen.map((item) => item.method)).toEqual(["POST"]);
  });

  it("ends the gateway's session with the person's own token", async () => {
    const cookie = await signedIn();
    const opened = made.seen.find((item) => item.path === "/experience/v1/sessions")!;
    await ask(cookie);
    const id = made.seen.find((item) => item.path.endsWith("/tasks"))!.path.split("/").at(-2);
    made.seen.length = 0;
    await signOut(posted("/signout", { cookie }));
    expect(made.seen.map(({ method, path, authorization }) => ({ method, path, authorization }))).toEqual([{ method: "DELETE", path: `/experience/v1/sessions/${id}`, authorization: opened.authorization }]);
    await signOut(posted("/signout", { cookie }));
    expect(made.seen).toHaveLength(1);
  });

  it("signs out at once, and answers soon, when the gateway hangs", async () => {
    const cookie = await signedIn();
    made.state.closeHangs = true;
    const began = performance.now();
    const answer = signOut(posted("/signout", { cookie }));
    expect(askPageState(cookie)).toBe("SIGNED_OUT");
    expect((await ask(cookie)).status).toBe(401);
    expect((await answer).status).toBe(200);
    expect(performance.now() - began).toBeLessThan(4_000);
  });

  const count = (method: string, end: string): number => made.seen.filter((item) => item.method === method && item.path.endsWith(end)).length;

  it.each(["a sign-out", "a new sign-in"])("ends a question under way with %s", async (what) => {
    const cookie = await signedIn();
    made.state.answer = "SILENT";
    const asked = ask(cookie);
    await expect.poll(() => count("POST", "/tasks")).toBe(1);
    const began = performance.now();
    if (what === "a sign-out") await signOut(posted("/signout", { cookie })); else await signedIn("stranger", cookie);
    const response = await asked;
    expect([response.status, await response.json()]).toEqual([401, { outcome: "SIGNED_OUT" }]);
    expect(performance.now() - began).toBeLessThan(300);
    expect(count("POST", "/tasks")).toBe(1);
  });

  it("leaves no gateway session behind that was opened for a question while the person signed out", async () => {
    const cookie = await signedIn();
    made.forgetSessions();
    made.state.openAfterMs = 80;
    const asked = ask(cookie);
    await expect.poll(() => count("POST", "/sessions")).toBe(2);
    await signOut(posted("/signout", { cookie }));
    expect((await asked).status).toBe(401);
    await expect.poll(() => count("DELETE", "")).toBe(2);
    await expect.poll(() => made.openSessions()).toBe(0);
    expect(count("POST", "/tasks")).toBe(0);
  });

  it.each(["the gateway away", "the token over"])("signs out here all the same: %s", async (what) => {
    const cookie = await signedIn();
    if (what === "the gateway away") made.state.answer = "AWAY"; else vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 301_000 });
    made.seen.length = 0;
    const response = await signOut(posted("/signout", { cookie }));
    expect(await response.json()).toEqual({ outcome: "SIGNED_OUT" });
    expect(made.seen).toHaveLength(what === "the gateway away" ? 1 : 0);
    expect(askPageState(cookie)).toBe("SIGNED_OUT");
  });

  it.each([{ origin: "https://elsewhere.invalid" }, { origin: "null" }, { origin: null }, { "sec-fetch-site": "cross-site" }, { "content-type": "text/plain" }])("signs nobody out for a request with %j", async (headers) => {
    const cookie = await signedIn();
    const response = await signOut(posted("/signout", { cookie, ...headers }));
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(askPageState(cookie)).toBe("SIGNED_IN");
  });

});

const answered = async (cookie: string): Promise<string> => {
  const { task } = await (await ask(cookie, "Which words?", {}, crypto.randomUUID())).json() as { readonly task: string };
  return task;
};
const wordsOf = (cookie: string, task: unknown, headers: Record<string, string | null> = {}, mark: unknown = markOf(cookie)): Promise<Response> => sources(posted("/ask/sources", { cookie, ...headers }, JSON.stringify({ task, mark })));

describe("a page of an earlier sign-in", () => {
  it.each(["another person", "the same person again"])("asks nothing and reads nothing in the name of the next one: %s", async (who) => {
    const first = await signedIn();
    const old = markOf(first);
    const task = await answered(first);
    const next = await signedIn(who === "another person" ? "stranger" : "reader", first);
    made.seen.length = 0;
    for (const mark of [old, null, "", 7]) {
      for (const response of [await ask(next, "Whose?", {}, KEY, mark), await ask(next, " ", {}, KEY, mark), await wordsOf(next, task, {}, mark)]) {
        expect([response.status, await response.json(), response.headers.getSetCookie()]).toEqual([401, { outcome: "SIGNED_OUT" }, []]);
      }
    }
    const bare = [await question(posted("/ask/question", { cookie: next }, JSON.stringify({ text: "Whose?", key: KEY }))), await sources(posted("/ask/sources", { cookie: next }, JSON.stringify({ task })))];
    expect(bare.map((response) => response.status)).toEqual([401, 401]);
    expect(made.seen).toHaveLength(0);
    // The one who is signed in now stays so.
    expect(askPageState(next)).toBe("SIGNED_IN");
    expect((await ask(next)).status).toBe(who === "another person" ? 403 : 200);
  });

  it("carries a mark that is random, and neither the cookie nor its digest", async () => {
    const cookies = [await signedIn(), await signedIn()];
    const marks: string[] = [];
    for (const cookie of cookies) {
      browser.cookie = cookie;
      const page = await AskPage({ searchParams: Promise.resolve({}) }) as ReactElement<Parameters<typeof AskPanel>[0]>;
      const [, mark] = / data-mark="([^"]*)"/u.exec(renderToStaticMarkup(page))!;
      expect(mark).toBe(markOf(cookie));
      expect(mark).toMatch(/^[A-Za-z0-9_-]{22}$/u);
      const value = cookie.split("=")[1]!;
      const digest = createHash("sha256").update(value).digest();
      for (const known of [value, digest.toString("hex"), digest.toString("base64url")]) expect(known).not.toContain(mark);
      marks.push(mark!);
    }
    expect(marks[0]).not.toBe(marks[1]);
    browser.cookie = "";
    expect(renderToStaticMarkup(await AskPage({ searchParams: Promise.resolve({}) }) as ReactElement)).not.toContain("data-mark");
  });
});

describe("the words of the sources", () => {
  it("come from the gateway, asked with the person's own token, and no cache keeps them", async () => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    const token = made.seen.at(-1)!.authorization;
    const session = made.seen.at(-1)!.path.split("/").at(-2)!;
    made.seen.length = 0;
    const response = await wordsOf(cookie, task);
    expect([response.status, response.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(await response.json()).toEqual({ outcome: "PASSAGES", passages: [{ state: "CURRENT", text: PASSAGE }] });
    expect(made.seen).toEqual([{ method: "GET", path: `/experience/v1/sessions/${session}/tasks/${task}/passages`, authorization: token, key: "", body: "", cookie: "" }]);
  });

  it("are asked for anew each time, so a right that is gone counts at once", async () => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    await wordsOf(cookie, task);
    made.state.words = { taskId: task, passages: [{ state: "NOT_AVAILABLE" }] };
    expect(await (await wordsOf(cookie, task)).json()).toEqual({ outcome: "PASSAGES", passages: [{ state: "NOT_AVAILABLE" }] });
    made.state.words = { taskId: task, passages: [{ state: "SUPERSEDED", text: "Old.", more: "dropped" }, { state: "NOT_AVAILABLE", text: "dropped" }] };
    expect(await (await wordsOf(cookie, task)).json()).toEqual({ outcome: "PASSAGES", passages: [{ state: "SUPERSEDED", text: "Old." }, { state: "NOT_AVAILABLE" }] });
  });

  it.each([[[]], ["text"], [[{ state: "NEW", text: "x" }]], [[{ state: "CURRENT" }]], [[{ state: "CURRENT", text: "" }]], [[{ state: "CURRENT", text: 7 }]], [[null]], [[{ state: "CURRENT", text: "x" }, "x"]]])("are not taken from the reply %j", async (passages) => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.state.words = { taskId: task, passages };
    const response = await wordsOf(cookie, task);
    expect([response.status, await response.json()]).toEqual([503, { outcome: "UNAVAILABLE" }]);
  });

  it("are not taken from the reply for another question", async () => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.state.words = { taskId: "task.other", passages: [{ state: "CURRENT", text: "x" }] };
    expect((await wordsOf(cookie, task)).status).toBe(503);
  });

  it.each([403, 404, 429, 500, 503])("stay away when the gateway says %i, and the person stays signed in", async (status) => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.state.wordsStatus = status;
    expect(await (await wordsOf(cookie, task)).json()).toEqual({ outcome: "UNAVAILABLE" });
    expect(askPageState(cookie)).toBe("SIGNED_IN");
  });

  it("reach nobody else", async () => {
    const task = await answered(await signedIn());
    expect(await (await wordsOf(await signedIn("stranger"), task)).json()).toEqual({ outcome: "UNAVAILABLE" });
    made.seen.length = 0;
    expect((await wordsOf("", task)).status).toBe(401);
    expect(made.seen).toHaveLength(0);
  });

  it("forget a token that the gateway refuses", async () => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.forgetTokens();
    expect([(await wordsOf(cookie, task)).status, askPageState(cookie)]).toEqual([401, "SIGNED_OUT"]);
  });

  it("do not come any more once the person signs out", async () => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.state.wordsHang = true;
    const waiting = wordsOf(cookie, task);
    await vi.waitFor(() => { expect(made.seen.at(-1)!.path).toContain("/passages"); });
    await signOut(posted("/signout", { cookie }));
    const response = await waiting;
    expect([response.status, await response.json()]).toEqual([401, { outcome: "SIGNED_OUT" }]);
  });

  it("are waited for 10 seconds", async () => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.state.wordsHang = true;
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(ms / 100));
    try {
      expect(await (await wordsOf(cookie, task)).json()).toEqual({ outcome: "UNAVAILABLE" });
      expect(spy.mock.calls).toEqual([[10_000]]);
    } finally { spy.mockRestore(); }
  });

  it.each([{ origin: "https://elsewhere.invalid" }, { origin: null }, { "sec-fetch-site": "cross-site" }, { "content-type": "text/plain" }])("are not given for a request with %j", async (headers) => {
    const cookie = await signedIn();
    const task = await answered(cookie);
    made.seen.length = 0;
    expect((await wordsOf(cookie, task, headers)).status).toBe(403);
    expect(made.seen).toHaveLength(0);
  });

  it("are asked for with a question's id alone", async () => {
    const cookie = await signedIn();
    made.seen.length = 0;
    for (const task of ["", "task", "../x", "task.a/../b", "task.%2e", "Task.a", 7, null, ["task.a"], `task.${"a".repeat(128)}`]) expect((await wordsOf(cookie, task)).status).toBe(403);
    for (const body of ["", "null", "{", "[]", " ".repeat(20_000)]) expect((await sources(posted("/ask/sources", { cookie }, body))).status).toBe(403);
    expect(made.seen).toHaveLength(0);
  });
});

describe("the sources on the page", () => {
  const SOURCE = { sourceId: SOURCE_ID, documentVersion: VERSION, passage: { start: 120, end: 348 }, passageDigest: PASSAGE_DIGEST };
  const result = { outcome: "ANSWERED", text: "A.", task: "task.a", sources: [SOURCE, { ...SOURCE, passage: { start: 400, end: 500 } }] } as const;
  const page = (passages?: readonly Passage[]): string => renderToStaticMarkup(Result({ asked: "Q?", result, again: () => {}, passages }));
  const items = (html: string): string[] => html.split("<li").slice(1);

  it("show the words as they are, above the document and its version", () => {
    const [first, second] = items(page([{ state: "CURRENT", text: PASSAGE }, { state: "CURRENT", text: "Second." }]));
    expect(first).toMatch(/<blockquote[^>]*>Up to &lt;b&gt;30&lt;\/b&gt; days a year\.\nAsk your manager &amp; wait\.<\/blockquote>.*Document 5b0c2f7e-3a41-4d8e-9c66-7f1e2d3c4b5a, version 01234567/su);
    expect(first).not.toMatch(/newer|cannot be shown|<button/u);
    expect(second).toContain(">Second.</blockquote>");
  });

  it("say that a newer version exists, beside the old one's words", () => {
    const [first, second] = items(page([{ state: "SUPERSEDED", text: "Old." }, { state: "CURRENT", text: "New." }]));
    expect(first).toMatch(/A newer version of this document exists\..*>Old\.<\/blockquote>/su);
    expect(second).not.toContain("newer version");
  });

  it("say in one sentence that words cannot be shown, and the answer stays", () => {
    const html = page([{ state: "NOT_AVAILABLE" }, { state: "CURRENT", text: "Second." }]);
    expect(html).toContain('id="answer">A.<');
    const [first, second] = items(html);
    expect(first).toContain("The words of this source cannot be shown.");
    expect(first).not.toContain("<blockquote");
    expect(first).toContain("bytes 120 to 348");
    expect(second).not.toContain("cannot be shown");
  });

  it("say that the words are on their way, never that they are missing", () => {
    for (const item of items(page())) {
      expect(item).toContain("Getting the words of this source…");
      expect(item).not.toMatch(/cannot be shown|<blockquote/u);
    }
  });

  it("hold all of a long passage, however much of it is in sight", () => {
    const long = "Every employee has 25 days. ".repeat(80).slice(0, 2_048);
    expect(items(page([{ state: "CURRENT", text: long }, { state: "NOT_AVAILABLE" }]))[0]).toContain(`>${long}</blockquote>`);
  });

  it("say above the button how many lines there are, and only if there are more than eight", () => {
    const rest = (lines: number, whole = false): string => renderToStaticMarkup(createElement(Rest, { lines, whole, turn: () => {} })).replace(/<!-- -->/gu, "");
    expect([rest(0), rest(8)]).toEqual(["", ""]);
    expect(rest(23)).toBe('<p>8 of 23 lines</p><button type="button" aria-expanded="false">Show all lines</button>');
    expect(rest(23, true)).toBe('<button type="button" aria-expanded="true">Show fewer lines</button>');
  });

  it("carry a word for each state that a test can hold on to", () => {
    expect(page([{ state: "SUPERSEDED", text: "x" }, { state: "NOT_AVAILABLE" }]).match(/data-words="[A-Z_]+"/gu)).toEqual(['data-words="SUPERSEDED"', 'data-words="NOT_AVAILABLE"']);
    expect(page().match(/data-words="[A-Z_]+"/gu)).toEqual(['data-words="WAITING"', 'data-words="WAITING"']);
  });

  it("take words only for the answer that is shown, and only if each source has its own", () => {
    const shown = { asked: "Q?", result };
    const two: Passage[] = [{ state: "CURRENT", text: "1" }, { state: "CURRENT", text: "2" }];
    const none = [{ state: "NOT_AVAILABLE" }, { state: "NOT_AVAILABLE" }];
    expect(withPassages(shown, result, { outcome: "PASSAGES", passages: two })).toEqual({ ...shown, passages: two });
    expect(withPassages(shown, result, { outcome: "PASSAGES", passages: two.slice(1) })).toEqual({ ...shown, passages: none });
    expect(withPassages(shown, result, { outcome: "UNAVAILABLE" })).toEqual({ ...shown, passages: none });
    const later = { asked: "Later?", result: { ...result } };
    expect(withPassages(later, result, { outcome: "PASSAGES", passages: two })).toBe(later);
    expect(withPassages(null, result, { outcome: "PASSAGES", passages: two })).toBeNull();
  });
});

describe("the open page", () => {
  // Plays one component as a browser would: its effects run after the first drawing, and "draw" gives it as it is now.
  function play<P extends object>(component: FunctionComponent<P>, props: P, box?: object) {
    const kept: unknown[] = [];
    const effects: (() => (() => void) | undefined)[] = [];
    let place = 0;
    const keep = (first: () => unknown): number => { const mine = place++; if (!(mine in kept)) kept[mine] = first(); return mine; };
    const hooks = {
      useState: (first: unknown) => { const mine = keep(() => first); return [kept[mine], (next: unknown) => { kept[mine] = typeof next === "function" ? next(kept[mine]) : next; }]; },
      useRef: (first: unknown) => kept[keep(() => ({ current: box ?? first }))],
      useEffect: (run: () => (() => void) | undefined) => { keep(() => effects.push(run)); },
    };
    const draw = (): ReactNode => {
      place = 0;
      stage.hooks = hooks as never;
      try { return component(props) as ReactNode; } finally { stage.hooks = null; }
    };
    draw();
    const ends = effects.map((run) => run());
    const end = (): void => { for (const one of ends) one?.(); };
    open.push(end);
    return { draw, end, html: (): string => renderToStaticMarkup(draw()).replace(/<!-- -->/gu, "") };
  }
  type Drawn = ReactElement<Record<string, never>>;
  function find(node: ReactNode, is: (one: Drawn) => boolean): Drawn | undefined {
    if (Array.isArray(node)) { for (const one of node) { const found = find(one, is); if (found) return found; } return undefined; }
    if (node === null || typeof node !== "object" || !("props" in node)) return undefined;
    return is(node as Drawn) ? node as Drawn : find((node as Drawn).props.children, is);
  }

  const open: (() => void)[] = [];
  const sent: { path: string; body: unknown; timeout: number; aborted: boolean; answer(reply: object): Promise<void>; late(): Promise<void> }[] = [];
  const [assign, reload] = [vi.fn(), vi.fn()];
  // What the browser tells a page about being out of sight, and about coming back by the Back button.
  let sight: EventTarget & { visibilityState: string };
  const turns = (visibilityState: "hidden" | "visible"): void => { sight.visibilityState = visibilityState; sight.dispatchEvent(new Event("visibilitychange")); };
  let typed = "";
  const SOURCE = { sourceId: SOURCE_ID, documentVersion: VERSION, passage: { start: 120, end: 348 }, passageDigest: PASSAGE_DIGEST };
  const ANSWER = { outcome: "ANSWERED", text: "The answer.", task: "task.a", sources: [SOURCE] };
  const WORDS = { outcome: "PASSAGES", passages: [{ state: "CURRENT", text: "The words." }] };
  const settled = (): Promise<void> => new Promise((done) => { setImmediate(done); });

  beforeEach(() => {
    sent.length = 0;
    typed = "How many days?";
    assign.mockClear();
    reload.mockClear();
    sight = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", sight);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("location", { assign, reload });
    vi.stubGlobal("FormData", class { get(): string { return typed; } });
    vi.stubGlobal("XMLHttpRequest", class {
      path = "";
      response: unknown = null;
      timeout = 0;
      onload = (): void => {};
      ontimeout = (): void => {};
      onabort = (): void => {};
      mine: (typeof sent)[number] | undefined;
      abort(): void { this.mine!.aborted = true; this.onabort(); }
      open(_: string, path: string): void { this.path = path; }
      setRequestHeader(): void {}
      send(body: string): void {
        this.mine = {
          path: this.path, body: JSON.parse(body), timeout: this.timeout, aborted: false,
          answer: async (reply) => { this.response = reply; this.onload(); await settled(); },
          late: async () => { this.ontimeout(); await settled(); },
        };
        sent.push(this.mine);
      }
    });
  });
  afterEach(() => { for (const end of open.splice(0)) end(); vi.unstubAllGlobals(); });

  const tab = () => play(AskForm, { mark: "the-mark" });
  const wordsOn = (page: { html(): string }): string => page.html().replace(/<[^>]+>/gu, "");
  // All that stays after a sign-out until the next page comes, or if it never does.
  const LEFT = "You are signed out here.";
  type Tab = ReturnType<typeof tab>;
  const ask = (page: Tab): void => { (find(page.draw(), (one) => one.type === "form")!.props.onSubmit as (event: object) => void)({ preventDefault: () => {}, currentTarget: {} }); };
  async function answered(): Promise<Tab> {
    const page = tab();
    ask(page);
    await sent.at(-1)!.answer(ANSWER);
    await sent.at(-1)!.answer(WORDS);
    expect(page.html()).toMatch(/You are signed in\..*The answer\..*The words\./su);
    return page;
  }
  async function signOutIn(page: Tab, reply: object, meanwhile = (): void => {}): Promise<string> {
    const person = find(page.draw(), (one) => typeof one.type === "function" && one.type.name === "SignedIn")!;
    const shown = play(person.type as FunctionComponent<object>, person.props);
    (find(shown.draw(), (one) => one.props.id === "sign-out")!.props.onClick as () => void)();
    expect(sent.at(-1)!.path).toBe("/signout");
    meanwhile();
    await sent.at(-1)!.answer(reply);
    return shown.html();
  }

  it("asks for the words as soon as the answer stands, and takes both away for the next question", async () => {
    const page = tab();
    ask(page);
    expect(page.html()).toContain("Looking for an answer…");
    expect(sent).toMatchObject([{ path: "/ask/question", body: { text: "How many days?", mark: "the-mark" } }]);
    await sent[0]!.answer(ANSWER);
    expect(page.html()).toMatch(/The answer\..*Getting the words of this source…/su);
    expect(sent.slice(1)).toMatchObject([{ path: "/ask/sources", body: { task: "task.a", mark: "the-mark" } }]);
    await sent[1]!.answer(WORDS);
    expect(page.html()).toMatch(/The answer\..*The words\./su);
    ask(page);
    expect(page.html()).not.toMatch(/The answer\.|The words\./u);
    await sent[2]!.answer({ outcome: "REFUSED" });
    expect(page.html()).toContain("You may not ask this.");
    expect(sent).toHaveLength(3);
  });

  const passes = async (ms: number): Promise<void> => { vi.advanceTimersByTime(ms); await settled(); };
  const keys = (): unknown[] => sent.map((one) => (one.body as { readonly key: string }).key);
  const timed = (): void => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); };

  it("asks again by itself with the same key until an end comes, and says after a minute that it takes long", async () => {
    timed();
    const page = tab();
    ask(page);
    await passes(59_999);
    expect(page.html()).not.toContain("a few minutes");
    await passes(1);
    expect(page.html()).toMatch(/Looking for an answer….*This can take a few minutes\./su);
    await sent[0]!.answer({ outcome: "NOT_IN_TIME" });
    expect(page.html()).toMatch(/Looking for an answer….*This can take a few minutes\./su);
    await passes(1_999);
    expect(sent).toHaveLength(1);
    await passes(1);
    expect(sent.map((one) => one.path)).toEqual(["/ask/question", "/ask/question"]);
    expect(new Set(keys()).size).toBe(1);
    await sent[1]!.answer(ANSWER);
    expect(page.html()).toContain("The answer.");
    expect(page.html()).not.toMatch(/Looking|few minutes/u);
    await passes(600_000);
    expect(sent.map((one) => one.path)).toEqual(["/ask/question", "/ask/question", "/ask/sources"]);
  });

  it("asks ten times a minute at most, and takes too many calls for a wait once the question has arrived", async () => {
    timed();
    const page = tab();
    ask(page);
    for (const [turn, outcome] of ["NOT_IN_TIME", "BUSY", "NOT_IN_TIME"].entries()) {
      await sent[turn]!.answer({ outcome });
      expect(page.html()).toContain("Looking for an answer…");
      await passes(5_999);
      expect(sent).toHaveLength(turn + 1);
      await passes(1);
      expect(sent).toHaveLength(turn + 2);
    }
    await sent[3]!.answer({ outcome: "NO_ANSWER" });
    expect(page.html()).toContain("No answer with a source was found");
    // A question that never arrived has nothing to wait for.
    ask(page);
    await sent[4]!.answer({ outcome: "BUSY" });
    expect(page.html()).toContain("There is no answer right now.");
    await passes(60_000);
    expect(sent).toHaveLength(5);
  });

  it("gives up after 360 seconds, and the same key stays for the person's own try", async () => {
    timed();
    const page = tab();
    ask(page);
    for (let turn = 0; turn < 5; turn += 1) {
      await passes(60_000);
      await sent[turn]!.answer({ outcome: "NOT_IN_TIME" });
      await passes(2_000);
    }
    expect(sent.map((one) => one.timeout)).toEqual([130_000, 130_000, 130_000, 130_000, 112_000, 50_000]);
    await passes(50_000);
    await sent[5]!.late();
    expect(page.html()).toContain("no answer has come back yet. You can ask again.");
    await passes(600_000);
    expect(sent).toHaveLength(6);
    ask(page);
    expect(new Set(keys()).size).toBe(1);
  });

  it.each(["the button", "leaving the page", "a sign-out in another tab"])("asks no more after %s, and stops nothing else", async (what) => {
    timed();
    const page = tab();
    ask(page);
    await passes(60_000);
    await sent[0]!.answer({ outcome: "NOT_IN_TIME" });
    await passes(2_000);
    if (what === "the button") {
      (find(page.draw(), (one) => one.props.id === "stop")!.props.onClick as () => void)();
      await settled();
      expect(page.html()).not.toMatch(/Looking|few minutes|id="stop"/u);
    } else if (what === "leaving the page") page.end();
    else {
      const other = new BroadcastChannel("planeon-ask");
      other.postMessage("signed out");
      while (!assign.mock.calls.length) await settled();
      other.close();
      expect(wordsOn(page)).toBe(LEFT);
    }
    expect(sent[1]!.aborted).toBe(true);
    await passes(600_000);
    expect(sent).toHaveLength(2);
    if (what !== "the button") return;
    ask(page);
    expect(new Set(keys()).size).toBe(1);
  });

  it.each([["UNAVAILABLE", true], ["NOT_IN_TIME after 360 seconds", true], ["BUSY", true], ["SIGNED_OUT", false], ["NOT_READ", false]])("asks again after %s with the same key: %s", async (outcome, same) => {
    timed();
    const page = tab();
    ask(page);
    if (outcome.startsWith("NOT_IN_TIME")) await passes(360_000);
    await sent[0]!.answer({ outcome: outcome.split(" ")[0] });
    ask(page);
    const [first, second] = keys();
    expect(second === first).toBe(same);
  });

  const stop = (page: Tab): void => { (find(page.draw(), (one) => one.props.id === "stop")!.props.onClick as () => void)(); };

  it("takes up a stopped question after too many calls, and waits for it once it is known to have arrived", async () => {
    timed();
    const page = tab();
    ask(page);
    stop(page);
    // Whether it arrived is not known, so "too many calls" is said, and the key stays.
    ask(page);
    await sent[1]!.answer({ outcome: "BUSY" });
    expect(page.html()).toContain("There is no answer right now. You can ask again.");
    ask(page);
    await sent[2]!.answer({ outcome: "NOT_IN_TIME" });
    stop(page);
    ask(page);
    await sent[3]!.answer({ outcome: "BUSY" });
    expect(page.html()).toContain("Looking for an answer…");
    await passes(6_000);
    await sent[4]!.answer(ANSWER);
    expect(page.html()).toContain("The answer.");
    expect(new Set(keys().slice(0, 5)).size).toBe(1);
  });

  it("keeps the key of a stopped question over a text that goes nowhere, and drops it for another question", async () => {
    const page = tab();
    const texts = ["How many days?", " ", "x".repeat(2_001), "a\0b", "How many days?", "Another?", "How many days?"];
    for (const text of texts) {
      typed = text;
      ask(page);
      if (page.html().includes('id="stop"')) stop(page);
    }
    expect(sent.map((one) => (one.body as { readonly text: string }).text)).toEqual(["How many days?", "How many days?", "Another?", "How many days?"]);
    const [first, second, third, fourth] = keys();
    expect(second).toBe(first);
    expect(new Set([first, third, fourth]).size).toBe(3);
  });

  it.each([1, 400_000])("sends nothing when it wakes up %i ms after its time", async (late) => {
    timed();
    const page = tab();
    ask(page);
    await passes(300_000);
    await sent[0]!.answer({ outcome: "NOT_IN_TIME" });
    // The clock went on while the machine slept, and the pause ends only now.
    vi.setSystemTime(Date.now() + 58_000 + late);
    await passes(2_000);
    expect(sent).toHaveLength(1);
    expect(page.html()).toContain("no answer has come back yet. You can ask again.");
  });

  it.each([" ", "x".repeat(2_001), "a\0b", "Another?"])("never says again that somebody is signed in once the sign-in has ended: %j", async (text) => {
    const page = tab();
    ask(page);
    await sent[0]!.answer({ outcome: "SIGNED_OUT" });
    typed = text;
    ask(page);
    if (text === "Another?") await sent[1]!.answer({ outcome: "UNAVAILABLE" }); else expect(sent).toHaveLength(1);
    expect(page.html()).toMatch(/You are signed out\. Sign in again to ask\..*href="\/ask"/su);
    expect(page.html()).not.toContain("You are signed in.");
  });

  it("counts the lines of a passage, and again when its width changes", () => {
    const box = { scrollHeight: 570 };
    let changed = (): void => {};
    const [watched, left] = [vi.fn(), vi.fn()];
    vi.stubGlobal("ResizeObserver", class { constructor(change: () => void) { changed = change; } observe = watched; disconnect = left; });
    vi.stubGlobal("getComputedStyle", () => ({ lineHeight: "24.8px" }));
    const quote = play(Quote, { text: "Long." }, box);
    expect(watched).toHaveBeenCalledWith(box);
    changed();
    expect(quote.html()).toContain("8 of 23 lines");
    box.scrollHeight = 198;
    changed();
    expect(quote.html()).not.toMatch(/lines/u);
    quote.end();
    expect(left).toHaveBeenCalled();
  });

  it("leads from an ended sign-in to this page anew, never straight into a new sign-in", async () => {
    const page = tab();
    ask(page);
    await sent[0]!.answer({ outcome: "SIGNED_OUT" });
    const refused = page.html();
    typed = " ";
    ask(page);
    for (const html of [refused, page.html()]) {
      expect(html.match(/<a href="\/ask">Sign in<\/a>/gu)).toHaveLength(1);
      expect(html).not.toContain("/signin");
    }
  });

  it("drops the answer, the words and the sign-in in every other tab when the person signs out in one", async () => {
    const [here, there] = [await answered(), await answered()];
    const heard: unknown[] = [];
    const listener = new BroadcastChannel("planeon-ask");
    listener.onmessage = (event) => { heard.push((event as MessageEvent).data); };
    try {
      await signOutIn(here, { outcome: "SIGNED_OUT" });
      await vi.waitFor(() => { expect(heard).toEqual(["signed out"]); expect(assign).toHaveBeenCalledTimes(2); });
    } finally { listener.close(); }
    expect([here, there].map(wordsOn)).toEqual([LEFT, LEFT]);
    expect(assign.mock.calls).toEqual([["/ask?signin=ended"], ["/ask?signin=ended"]]);
  });

  it("stays as it is when a sign-out fails, or when it hears anything else", async () => {
    const [here, there] = [await answered(), await answered()];
    const heard: unknown[] = [];
    const [speaker, listener] = [new BroadcastChannel("planeon-ask"), new BroadcastChannel("planeon-ask")];
    listener.onmessage = (event) => { heard.push((event as MessageEvent).data); };
    try {
      expect(await signOutIn(here, { outcome: "UNAVAILABLE" })).toContain("You could not be signed out. Try again.");
      speaker.postMessage("something else");
      await vi.waitFor(() => { expect(heard).toEqual(["something else"]); });
      await settled();
    } finally { speaker.close(); listener.close(); }
    for (const page of [here, there]) expect(page.html()).toMatch(/You are signed in\..*The answer\./su);
    expect(assign).not.toHaveBeenCalled();
  });

  it("signs out in its own tab where the browser cannot tell the others", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const page = await answered();
    await signOutIn(page, { outcome: "SIGNED_OUT" });
    expect(wordsOn(page)).toBe(LEFT);
    expect(assign.mock.calls).toEqual([["/ask?signin=ended"]]);
  });

  it("goes on to the sign-in service's own sign-out when the server names it, and the other tabs do not", async () => {
    const [page, other] = [await answered(), await answered()];
    await signOutIn(page, { outcome: "SIGNED_OUT", next: "https://signin.example.invalid/logout" });
    await expect.poll(() => assign.mock.calls.length).toBe(2);
    expect(assign.mock.calls).toEqual([["https://signin.example.invalid/logout"], ["/ask?signin=ended"]]);
    expect([page, other].map(wordsOn)).toEqual([LEFT, LEFT]);
  });

  it("leaves nothing of a status page after a sign-out, here and in another tab", async () => {
    const status = () => play(SignedInPage, { children: "The state." });
    const [page, other, still] = [status(), status(), tab()];
    expect(page.html()).toMatch(/You are signed in\..*The state\./su);
    expect(await signOutIn(page as unknown as Tab, { outcome: "UNAVAILABLE" })).toContain("You could not be signed out.");
    expect(page.html()).toContain("The state.");
    expect(reload).not.toHaveBeenCalled();
    await signOutIn(page as unknown as Tab, { outcome: "SIGNED_OUT" });
    await expect.poll(() => assign.mock.calls.length).toBe(3);
    expect([page, other, still].map(wordsOn)).toEqual([LEFT, LEFT, LEFT]);
  });

  // Somebody else may have signed in at this browser meanwhile, and no other tab says so.
  it("empties a status page that goes out of sight, and has it drawn anew at the next look", () => {
    const page = play(SignedInPage, { children: "The state." });
    turns("hidden");
    expect(page.html()).toBe("");
    expect(reload).not.toHaveBeenCalled();
    turns("visible");
    expect(page.html()).toBe("");
    expect(reload).toHaveBeenCalledTimes(1);
    page.end();
    turns("visible");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("has a status page drawn anew that the browser kept for its Back button", () => {
    const page = play(SignedInPage, { children: "The state." });
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    expect(reload).not.toHaveBeenCalled();
    expect(page.html()).toContain("The state.");
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect(page.html()).toBe("");
    expect(reload).toHaveBeenCalledTimes(1);
    page.end();
  });

  it("shows nothing at the first look of a page that was drawn out of sight, until it is drawn anew", () => {
    sight.visibilityState = "hidden";
    const page = play(SignedInPage, { children: "The state." });
    turns("visible");
    expect(page.html()).toBe("");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // The answer to a sign-out waits for the gateway. A page that is loaded anew meanwhile would tell nobody and go nowhere.
  it("lets a sign-out end that is under way when the person looks elsewhere and comes back", async () => {
    const [page, other] = [play(SignedInPage, { children: "The state." }), await answered()];
    await signOutIn(page as unknown as Tab, { outcome: "SIGNED_OUT", next: "https://signin.example.invalid/logout" }, () => {
      turns("hidden");
      turns("visible");
      expect(page.html()).toBe("");
    });
    await expect.poll(() => assign.mock.calls.length).toBe(2);
    expect(assign.mock.calls).toEqual([["https://signin.example.invalid/logout"], ["/ask?signin=ended"]]);
    expect([page, other].map(wordsOn)).toEqual([LEFT, LEFT]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("draws a page anew whose sign-out failed while the person looked elsewhere, at once or at the next look", async () => {
    const page = play(SignedInPage, { children: "The state." });
    await signOutIn(page as unknown as Tab, { outcome: "UNAVAILABLE" }, () => { turns("hidden"); turns("visible"); });
    expect(reload).toHaveBeenCalledTimes(1);
    const later = play(SignedInPage, { children: "The state." });
    page.end();
    await signOutIn(later as unknown as Tab, { outcome: "UNAVAILABLE" }, () => { turns("hidden"); });
    expect(reload).toHaveBeenCalledTimes(1);
    turns("visible");
    expect(reload).toHaveBeenCalledTimes(2);
    expect(assign).not.toHaveBeenCalled();
  });

  it("does not turn back from the way to the sign-in service's sign-out when the person looks elsewhere meanwhile", async () => {
    const page = play(SignedInPage, { children: "The state." });
    await signOutIn(page as unknown as Tab, { outcome: "SIGNED_OUT", next: "https://signin.example.invalid/logout" });
    turns("hidden");
    turns("visible");
    expect(assign.mock.calls).toEqual([["https://signin.example.invalid/logout"]]);
    expect(wordsOn(page)).toBe(LEFT);
    expect(reload).not.toHaveBeenCalled();
  });

  it("says that the sign-in has ended when the words are refused for it, and the answer stays", async () => {
    const page = tab();
    ask(page);
    await sent[0]!.answer(ANSWER);
    await sent[1]!.answer({ outcome: "SIGNED_OUT" });
    expect(page.html()).toMatch(/You are signed out\. Sign in again to ask\..*href="\/ask".*The answer\..*cannot be shown/su);
    expect(page.html()).not.toContain("You are signed in.");
    // Said once, also while the next question is under way and when it is refused.
    ask(page);
    expect(page.html().match(/You are signed out\./gu)).toHaveLength(1);
    await sent[2]!.answer({ outcome: "SIGNED_OUT" });
    expect(page.html().match(/You are signed out\./gu)).toHaveLength(1);
    expect(page.html()).not.toContain("You are signed in.");
  });
});

describe("one question", () => {
  it("brings one answer with its source", async () => {
    const response = await ask(await signedIn());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      outcome: "ANSWERED",
      text: "Answer to: How many days may I travel?",
      sources: [{ sourceId: SOURCE_ID, documentVersion: VERSION, passage: { start: 120, end: 348 }, passageDigest: PASSAGE_DIGEST }],
      task: expect.stringMatching(/^task\.[0-9a-f]{12}$/u) as unknown,
    });
    const task = made.seen.find((item) => item.path.endsWith("/tasks"))!;
    expect(JSON.parse(task.body)).toEqual({ text: "How many days may I travel?" });
    expect(task.key).toBe(KEY);
  });

  it("takes a second question in the same session and never shows the first one's end", async () => {
    const cookie = await signedIn();
    await ask(cookie, "First?");
    const second = await ask(cookie, "Second?", {}, "1b7f3c1e-5a52-4b7e-9d55-1f2e3d4c5b6a");
    expect(await second.json()).toMatchObject({ outcome: "ANSWERED", text: "Answer to: Second?" });
    expect(made.seen.filter((item) => item.path === "/experience/v1/sessions")).toHaveLength(1);
  });

  it("asks again in an old session whose AI notice is no longer in the stream", async () => {
    const cookie = await signedIn();
    await ask(cookie);
    made.state.replaysNotice = false;
    expect(await (await ask(cookie, "Later?", {}, "2b7f3c1e-5a52-4b7e-9d55-1f2e3d4c5b6a")).json()).toMatchObject({ text: "Answer to: Later?" });
  });

  it.each([["p-12"], [{ start: 5, end: 5 }], [{ start: -1, end: 5 }], [{ start: 1.5, end: 5 }], [{ start: 1 }], [undefined]])("shows no answer whose passage is %j", async (passage) => {
    made.state.passage = passage;
    expect(await (await ask(await signedIn())).json()).toEqual({ outcome: "TRY_LATER" });
  });

  it("goes on from the last frame when older ones are gone", async () => {
    const cookie = await signedIn();
    await ask(cookie);
    Object.assign(made.state, { framesGone: true, replaysNotice: false });
    expect(await (await ask(cookie, "Much later?", {}, "3b7f3c1e-5a52-4b7e-9d55-1f2e3d4c5b6a")).json()).toMatchObject({ text: "Answer to: Much later?" });
  });

  it("refuses a person without the right, without a cause", async () => {
    const response = await ask(await signedIn("stranger"));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ outcome: "REFUSED" });
  });

  it.each<[Answer, number, string]>([
    ["SEARCH_NOT_PERMITTED", 403, "REFUSED"],
    ["NO_MATCH", 200, "NO_ANSWER"],
    ["WITHHELD", 200, "WITHHELD"],
    ["EXPIRED", 200, "EXPIRED"],
    ["TEXT_REFUSED", 422, "TEXT_REFUSED"],
    ["INDEX_STALE", 200, "TRY_LATER"],
    ["FAILED", 200, "TRY_LATER"],
    ["SILENT", 504, "NOT_IN_TIME"],
    ["BUDGET_EXHAUSTED", 200, "NOT_ANSWERED"],
    ["ANSWER_SOURCES_UNREADABLE", 200, "SOURCES_UNCLEAR"],
    ["END_NOT_READ_IN_TIME", 200, "NOT_READ"],
    ["GONE", 200, "EXPIRED"],
    ["AWAY", 503, "UNAVAILABLE"],
    ["BROKEN", 200, "TRY_LATER"],
  ])("turns %s into %i %s and shows no text", async (answer, status, outcome) => {
    const cookie = await signedIn();
    made.state.answer = answer;
    const response = await ask(cookie);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ outcome });
  });

  it.each([["task", 400, 422, "TEXT_REFUSED"], ["task", 409, 200, "TRY_LATER"], ["task", 429, 200, "BUSY"], ["task", 500, 503, "UNAVAILABLE"], ["task", 503, 503, "UNAVAILABLE"], ["stream", 403, 403, "REFUSED"], ["stream", 429, 200, "BUSY"], ["stream", 500, 503, "UNAVAILABLE"]] as const)("turns a %s answer %i into %i %s", async (where, from, status, outcome) => {
    const cookie = await signedIn();
    made.state[where === "task" ? "taskStatus" : "streamStatus"] = from;
    const response = await ask(cookie);
    expect([response.status, await response.json()]).toEqual([status, { outcome }]);
    expect(askPageState(cookie)).toBe("SIGNED_IN");
  });

  it.each(["SESSION_ENDED", "SESSION_FULL", "forgotten"])("goes on in a new gateway session when the old one is over: %s", async (code) => {
    const cookie = await signedIn();
    if (code === "forgotten") made.forgetSessions(); else Object.assign(made.state, { taskStatus: 409, taskCode: code });
    expect(await (await ask(cookie)).json()).toMatchObject({ outcome: "ANSWERED" });
    expect(made.seen.filter((item) => item.method === "POST" && item.path === "/experience/v1/sessions")).toHaveLength(2);
  });

  it("loses neither of two questions when their gateway session is over", async () => {
    const cookie = await signedIn();
    for (let round = 0; round < 4; round += 1) {
      made.forgetSessions();
      made.seen.length = 0;
      const texts = ["First?", "Second?"];
      const answers = await Promise.all(texts.map(async (text) => (await ask(cookie, text, {}, crypto.randomUUID())).json() as Promise<{ readonly text: string }>));
      expect(answers.map((answer) => answer.text)).toEqual(texts.map((text) => `Answer to: ${text}`));
      expect(made.seen.filter((item) => item.method === "POST" && item.path === "/experience/v1/sessions")).toHaveLength(1);
    }
  });

  it("forgets a token that the gateway refuses during a question", async () => {
    const cookie = await signedIn();
    made.forgetTokens();
    expect((await ask(cookie)).status).toBe(401);
    expect(askPageState(cookie)).toBe("SIGNED_OUT");
    made.seen.length = 0;
    expect((await ask(cookie)).status).toBe(401);
    expect(made.seen).toHaveLength(0);
  });

  it("writes nothing to the log, whatever happens", async () => {
    const spies: { readonly mock: { readonly calls: readonly unknown[][] }; mockRestore(): void }[] = [...(["log", "info", "warn", "error", "debug", "trace"] as const).map((name) => vi.spyOn(console, name)), vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")];
    try {
      const cookie = await signedIn();
      await ask(cookie);
      expect((await wordsOf(cookie, await answered(cookie))).status).toBe(200);
      for (const answer of ["SEARCH_NOT_PERMITTED", "SILENT", "AWAY"] as const) { made.state.answer = answer; await ask(cookie, "Again?", {}, crypto.randomUUID()); }
      const mark = markOf(cookie);
      await ask(cookie, "Again?", {}, KEY, "of-another-sign-in");
      made.forgetTokens();
      await ask(cookie);
      for (const spy of spies) {
        const said = spy.mock.calls.flat().join(" ");
        expect(said).not.toMatch(/made-token|Again\?|manager|of-another-sign-in/u);
        expect(said).not.toContain(mark);
      }
    } finally { for (const spy of spies) spy.mockRestore(); }
  });

  it("takes 2,000 characters in any script, and sends them as they are", async () => {
    const cookie = await signedIn();
    for (const text of ["x".repeat(2_000), "\u015f".repeat(2_000), "\u{1f600}".repeat(2_000), "\n".repeat(1_998) + "a ", " a\u0301 "]) {
      expect(await (await ask(cookie, text, {}, crypto.randomUUID())).json()).toMatchObject({ text: `Answer to: ${text}` });
    }
  });

  it("says that a question is too long, and sends it nowhere", async () => {
    const cookie = await signedIn();
    made.seen.length = 0;
    for (const text of ["x".repeat(2_001), "\u015f".repeat(2_001), "\u{1f600}".repeat(2_001), "x".repeat(20_000)]) {
      const response = await ask(cookie, text);
      expect([response.status, await response.json()]).toEqual([413, { outcome: "TOO_LONG" }]);
    }
    expect(made.seen).toHaveLength(0);
    expect(wordsFor("TOO_LONG")).toEqual({ words: "This question is too long. Make it shorter.", again: false });
  });

  it("refuses NUL and half a surrogate pair, and nothing else by its signs", async () => {
    const cookie = await signedIn();
    made.seen.length = 0;
    for (const text of ["a\0b", "\0", "a\ud83d", "\ude00a", "\ude00\ud83d", "\0".repeat(2_001)]) {
      const response = await ask(cookie, text);
      expect([response.status, await response.json()]).toEqual([400, { outcome: "NOT_TEXT" }]);
    }
    const bytes = Buffer.from(JSON.stringify({ text: "a?b", key: KEY }));
    bytes[bytes.indexOf("?")] = 0xff;
    expect(await (await question(posted("/ask/question", { cookie }, new Uint8Array(bytes)))).json()).toEqual({ outcome: "NOT_FROM_PAGE" });
    expect(made.seen).toHaveLength(0);
    for (const text of ["\u0001\u007f\ufffe\ufffd", "\u200b\u202e\ufeff", "\u{10ffff}"]) expect(await (await ask(cookie, text, {}, crypto.randomUUID())).json()).toMatchObject({ text: `Answer to: ${text}` });
    expect(wordsFor("NOT_TEXT")).toEqual({ words: "This question holds a sign that cannot be read. Write it again.", again: false });
  });

  it("stops reading a body without a length at its bound", async () => {
    const cookie = await signedIn();
    let given = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(controller) { given += 1; if (given > 1_000) controller.close(); else controller.enqueue(new Uint8Array(4_096).fill(120)); } });
    expect(await (await question(posted("/ask/question", { cookie }, endless))).json()).toEqual({ outcome: "TOO_LONG" });
    expect(given).toBeLessThan(10);
  });

  it.each(["HTTP/1.1 101 Switching Protocols\r\nupgrade: other\r\nconnection: upgrade\r\n\r\n", ""])("ends a call to a neighbour that answers %j", async (words) => {
    const odd = wire((socket) => { socket.on("error", () => {}); if (words) socket.write(words); else socket.end(); });
    const call = open(`${odd}/`, { trust: null, method: "GET", headers: {}, signal: AbortSignal.timeout(1_000) });
    await expect(Promise.race([call, new Promise((done) => { setTimeout(done, 2_000, "still open"); })])).rejects.toBeInstanceOf(ServiceAway);
  });

  it("asks nobody when the person is not signed in", async () => {
    for (const cookie of ["", `__Host-planeon_ask=${"a".repeat(43)}`]) {
      const response = await ask(cookie);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ outcome: "SIGNED_OUT" });
    }
    expect(made.seen).toHaveLength(0);
  });

  it.each([
    ["another origin", { origin: "https://elsewhere.invalid" }],
    ["another site", { "sec-fetch-site": "cross-site" }],
    ["the null origin", { origin: "null" }],
    ["no origin", { origin: null }],
    ["a form", { "content-type": "application/x-www-form-urlencoded" }],
  ])("refuses a request from %s before it reads the session", async (_name, headers) => {
    const cookie = await signedIn();
    made.seen.length = 0;
    const refused = await ask(cookie, "x", headers);
    expect([refused.status, await refused.json()]).toEqual([403, { outcome: "NOT_FROM_PAGE" }]);
    expect(made.seen).toHaveLength(0);
  });

  it("refuses an empty and a wrong question", async () => {
    const cookie = await signedIn();
    made.seen.length = 0;
    for (const text of ["", "   "]) expect(await (await ask(cookie, text)).json()).toEqual({ outcome: "INVALID" });
    expect(await (await ask(cookie, 7)).json()).toEqual({ outcome: "NOT_FROM_PAGE" });
    for (const key of ["short", "-".repeat(36)]) expect(await (await ask(cookie, "x", {}, key)).json()).toEqual({ outcome: "NOT_FROM_PAGE" });
    expect(made.seen).toHaveLength(0);
  });
});

describe("the page", () => {
  const html = (state: Parameters<typeof AskPanel>[0]["state"], signin?: string): string => renderToStaticMarkup(AskPanel({ state, signin }));

  it("shows one link to sign in, and no question box", () => {
    const page = html("SIGNED_OUT");
    expect(page).toContain('href="/signin"');
    expect(page).not.toContain("<textarea");
  });

  it("shows one question box with a label and a button", () => {
    const page = html("SIGNED_IN");
    expect(page).toMatch(/<label for="question">/u);
    expect(page.match(/<textarea/gu)).toHaveLength(1);
    expect(page.match(/<button/gu)).toHaveLength(2);
    expect(page).toContain('aria-live="polite"');
  });

  it("keeps the names that the path test holds on to", () => {
    expect(html("SIGNED_OUT")).toMatch(/<a [^>]*id="sign-in"/u);
    for (const id of ["question", "ask", "result"]) expect(html("SIGNED_IN").split(`id="${id}"`)).toHaveLength(2);
    const shown = (result: Outcome): string => renderToStaticMarkup(Result({ asked: "Q?", result, again: () => {} }));
    const answer = shown({ outcome: "ANSWERED", text: "A.", task: "task.a", sources: [{ sourceId: SOURCE_ID, documentVersion: VERSION, passage: { start: 120, end: 348 }, passageDigest: PASSAGE_DIGEST }] });
    expect(answer).toMatch(/data-outcome="ANSWERED".*id="answer">A\.<.*id="sources"/su);
    expect(answer).toContain(`data-source="${SOURCE_ID}" data-version="${VERSION}" data-passage="120-348"`);
    expect(answer.replace(/<[^>]*>/gu, "")).toContain(`Document ${SOURCE_ID}, version 01234567, bytes 120 to 348`);
    expect(shown({ outcome: "REFUSED" })).toMatch(/data-outcome="REFUSED"/u);
    expect(shown({ outcome: "REFUSED" })).not.toContain("<button");
  });

  it("says that somebody is signed in, beside a button to sign out", () => {
    expect(html("SIGNED_IN")).toMatch(/You are signed in\..*id="sign-out"/su);
    expect(html("SIGNED_OUT")).not.toContain("sign-out");
  });

  it("says in every state that a sign-in failed", () => {
    expect(html("SIGNED_IN", "refused")).toContain("A sign-in here did not work. You are signed in all the same.");
    expect(html("SIGNED_IN", "unavailable")).toContain("You are signed in all the same.");
    expect(html("SIGNED_OUT", "busy")).toContain("Too many of your questions are still open.");
    expect(html("SIGNED_IN", "<b>x")).not.toMatch(/<b>x|did not work/u);
  });

  // An address can be typed or linked, so no word in it proves what the sign-in service did.
  it("never says that the sign-in service has signed a person out", () => {
    for (const word of ["left", "ended"]) expect(html("SIGNED_OUT", word)).not.toMatch(/own sign-out|sent you back/u);
  });

  it("says after a sign-out that the sign-in service may still know the person", () => {
    const words = "You are signed out here. This page cannot see whether the sign-in service still knows you: it may sign you in again without a password.";
    expect(html("SIGNED_OUT", "ended")).toContain(words);
    expect(html("SIGNED_OUT")).not.toContain(words);
    expect(html("SIGNED_IN", "ended")).not.toMatch(/signed out here|did not work/u);
  });

  it("cannot be framed, guessed at or named to another site", async () => {
    const rules = await config.headers!();
    expect(rules.map((rule) => rule.source)).toEqual(["/ask", "/overview", "/planes/:name", "/harnesses/:name"]);
    for (const rule of rules) expect(Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]))).toEqual({
      "content-security-policy": "frame-ancestors 'none'",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
    });
  });

  it("never turns hostile text into markup", () => {
    const bad = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const page = renderToStaticMarkup(Result({ asked: bad, again: () => {}, passages: [{ state: "CURRENT", text: bad }], result: { outcome: "ANSWERED", text: bad, task: "task.a", sources: [{ sourceId: bad, documentVersion: bad, passage: { start: 0, end: 1 }, passageDigest: bad }] } }));
    expect(page).not.toMatch(/<img|<script/u);
    expect(page.match(/&lt;script&gt;/gu)!.length).toBeGreaterThanOrEqual(5);
  });

  it("says when it is not set up, and when a sign-in failed", () => {
    expect(html("NOT_SET_UP")).toContain("not set up");
    expect(html("SIGNED_OUT", "refused")).toContain("You could not be signed in.");
    expect(html("SIGNED_OUT", "unavailable")).toContain("Signing in does not work right now.");
    expect(html("SIGNED_OUT", "<b>x")).not.toContain("<b>x");
  });

  it("has plain words for each outcome, and only a retryable one offers to ask again", () => {
    expect(wordsFor("REFUSED")).toEqual({ words: "You may not ask this. Your administrator decides who may.", again: false });
    expect(wordsFor("WITHHELD")).toEqual({ words: "This answer cannot be shown. You can ask again.", again: true });
    expect(wordsFor("EXPIRED")).toEqual({ words: "This answer is not available. You can ask again.", again: true });
    expect(wordsFor("BUSY")).toEqual(wordsFor("TRY_LATER"));
    expect(wordsFor("NO_ANSWER")).toEqual({ words: "No answer with a source was found in the documents.", again: false });
    expect(wordsFor("UNAVAILABLE").again).toBe(true);
    expect(wordsFor("NOT_IN_TIME")).toEqual({ words: "Your question arrived, but no answer has come back yet. You can ask again.", again: true });
    expect(wordsFor("NOT_READ")).toEqual({ words: "Your question arrived, but its result could not be read in time. You can ask again.", again: true });
    expect(wordsFor("NOT_ANSWERED")).toEqual({ words: "This question could not be answered.", again: false });
    expect(wordsFor("SOURCES_UNCLEAR")).toEqual({ words: "An answer is not shown, because its sources are not clear. Try other words.", again: false });
    expect(wordsFor("NOT_FROM_PAGE").again).toBe(false);
  });
});

describe("the settings", () => {
  const good = () => made.settings("https://console.example.invalid");
  const refusal = (settings: unknown, files: Readonly<Record<string, string>> = {}): string => {
    try { readSettings(folderWith(settings, files)); return "taken"; } catch (error) { return (error as Error).message; }
  };

  it("takes a good file, and listens on this machine alone if no address is named", () => {
    const { page, listening } = readSettings(folderWith(good()));
    expect(page).toMatchObject({ routeId: ROUTE_ID, gatewayTrust: null, signIn: { tokenTrust: null } });
    expect(listening).toEqual({ address: "127.0.0.1", callPort: 8_461, healthPort: 8_481, tls: null });
  });

  it.each<[string, object]>([
    ["SETTING_NEEDS_TLS gatewayAddress", { gatewayAddress: "http://gateway.example.invalid" }],
    ["SETTING_NEEDS_TLS gatewayAddress", { gatewayAddress: "http://localhost:8462" }],
    ["SETTING_NEEDS_TLS publicAddress", { publicAddress: "http://console.example.invalid" }],
    ["SETTING_OUT_OF_RANGE gatewayAddress", { gatewayAddress: `https://user:word${"@"}gateway.example.invalid` }],
    ["SETTING_OUT_OF_RANGE gatewayAddress", { gatewayAddress: "https://gateway.example.invalid/path" }],
    ["SETTING_MISSING trustedCaFile", { gatewayAddress: "https://gateway.example.invalid" }],
    ["SETTING_FILE_MISSING trustedCaFile", { gatewayAddress: "https://gateway.example.invalid", trustedCaFile: "none.crt" }],
    ["SETTING_FILE_REFUSED trustedCaFile", { gatewayAddress: "https://gateway.example.invalid", trustedCaFile: "words.txt" }],
    ["SETTING_FILE_REFUSED tlsCertificateFile", { tlsCertificateFile: "long.txt", tlsKeyFile: "words.txt" }],
    ["SETTING_OUT_OF_RANGE schemaVersion", { schemaVersion: "planeon.control.ask-settings/v1" }],
    ["SETTING_UNKNOWN number 9", { "a-secret-name": 1 }],
    ["SETTING_OUT_OF_RANGE routeId", { routeId: "Bad Route" }],
    ["SETTING_OUT_OF_RANGE waitMs", { waitMs: 0 }],
    ["SETTING_WRONG_TYPE waitMs", { waitMs: "400" }],
    ["SETTING_WRONG_TYPE signIn", { signIn: [] }],
    ["SETTING_MISSING signIn.authorizationEndpoint", { signIn: {} }],
    ["SETTING_MISSING callPort", { callPort: undefined }],
    ["SETTING_OUT_OF_RANGE callPort", { callPort: 443 }],
    ["SETTING_OUT_OF_RANGE healthPort", { healthPort: 8_461 }],
    ["SETTING_NEEDS_TLS listenAddress", { listenAddress: "0.0.0.0" }],
    ["SETTING_NEEDS_TLS listenAddress", { listenAddress: "::1" }],
    ["SETTING_OUT_OF_RANGE listenAddress", { listenAddress: "localhost" }],
    ["SETTING_MISSING tlsKeyFile", { tlsCertificateFile: "words.txt" }],
    ["SETTING_MISSING tlsCertificateFile", { tlsKeyFile: "words.txt" }],
    ["SETTING_FILE_REFUSED tlsCertificateFile", { listenAddress: "0.0.0.0", tlsCertificateFile: "words.txt", tlsKeyFile: "words.txt" }],
  ])("refuses with %s", (words, change) => {
    expect(refusal({ ...good(), ...change }, { "words.txt": "no certificate", "long.txt": "x".repeat(65_537) })).toBe(words);
  });

  // A key file that is taken leads on to the certificate, which is none here.
  it.each([[0o400, "tlsCertificateFile"], [0o440, "tlsCertificateFile"], [0o600, "tlsCertificateFile"], [0o640, "tlsCertificateFile"],
    [0o644, "tlsKeyFile"], [0o660, "tlsKeyFile"], [0o610, "tlsKeyFile"], [0o604, "tlsKeyFile"], [0o601, "tlsKeyFile"]])("takes a key file only if it is closed to others: %o", (mode, refused) => {
    const folder = folderWith({ ...good(), tlsCertificateFile: "a.crt", tlsKeyFile: "a.key" }, { "a.crt": "a", "a.key": "b" });
    chmodSync(join(folder, "a.key"), mode);
    expect(() => readSettings(folder)).toThrow(`SETTING_FILE_REFUSED ${refused}`);
  });

  it("does not wait for a pipe, or read a folder, in place of a file", () => {
    const folder = folderWith({ ...good(), tlsCertificateFile: "a.crt", tlsKeyFile: "a.key" }, { "a.key": "b" });
    execFileSync("mkfifo", [join(folder, "a.crt")]);
    expect(() => readSettings(folder)).toThrow("SETTING_FILE_MISSING tlsCertificateFile");
    expect(refusal({ ...good(), tlsCertificateFile: ".", tlsKeyFile: "a.key" })).toBe("SETTING_FILE_MISSING tlsCertificateFile");
  });

  it("refuses a file that is missing, broken or says something twice", () => {
    expect(() => readSettings(undefined)).toThrow("SETTINGS_FOLDER_UNREADABLE");
    expect(() => readSettings(join(tmpdir(), "no-such-folder"))).toThrow("SETTINGS_FOLDER_UNREADABLE");
    expect(() => readSettings(mkdtempSync(join(tmpdir(), "ask-")))).toThrow("SETTINGS_FILE_MISSING");
    const folder = mkdtempSync(join(tmpdir(), "ask-"));
    mkdirSync(join(folder, "settings.json"));
    expect(() => readSettings(folder)).toThrow("SETTINGS_FILE_MISSING");
    expect(refusal(" ".repeat(65_537))).toBe("SETTINGS_FILE_REFUSED");
    expect(refusal("{")).toBe("SETTINGS_FILE_MALFORMED");
    expect(refusal("[]")).toBe("SETTINGS_FILE_MALFORMED");
    expect(refusal('{"waitMs":1,"waitMs":2}')).toBe("SETTINGS_FILE_MALFORMED");
  });

  it("ends the process for a wrong setting, and names no value", () => {
    const before = theRun();
    const [ended, said] = [vi.spyOn(process, "exit").mockImplementation((() => undefined) as never), vi.spyOn(console, "log").mockImplementation(() => {})];
    try {
      vi.stubEnv("PLANEON_SETTINGS_DIR", folderWith({ ...good(), routeId: "A Hidden Value" }));
      readAtStart();
      expect(ended).toHaveBeenLastCalledWith(64);
      expect(JSON.parse(String(said.mock.lastCall![0]))).toMatchObject({ msg: "SETTING_REFUSED", reason: "SETTING_OUT_OF_RANGE", setting: "routeId", code: 64 });
      expect(JSON.stringify(said.mock.calls)).not.toContain("Hidden");
      // Next.js's own start file makes no run: with settings it is refused, without them the page is not set up.
      setRun(undefined);
      readAtStart();
      expect(JSON.parse(String(said.mock.lastCall![0]))).toMatchObject({ reason: "START_FILE_REFUSED", code: 64 });
      ended.mockClear();
      vi.stubEnv("PLANEON_SETTINGS_DIR", "");
      readAtStart();
      expect(ended).not.toHaveBeenCalled();
      expect(askPageState(null)).toBe("NOT_SET_UP");
    } finally {
      setRun(before);
      ended.mockRestore();
      said.mockRestore();
    }
  });

  it("makes no call over https without its own list of authorities", async () => {
    const call = { method: "GET", headers: {}, signal: AbortSignal.timeout(1_000) } as const;
    await expect(open("https://gateway.example.invalid/", { ...call, trust: null })).rejects.toThrow("needs its trust");
    await expect(open("http://127.0.0.1:1/", { ...call, trust: { ca: [], minVersion: "TLSv1.3" } })).rejects.toThrow("needs its trust");
  });
});
