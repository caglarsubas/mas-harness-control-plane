// The status pages behind the sign-in, and this console's look at the six programs. All neighbours are made up and live in memory.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as signIn } from "../../apps/control-web/src/app/signin/route";
import { GET as signInReturn } from "../../apps/control-web/src/app/signin/return/route";
import { GET as signedOutThere, POST as signOut } from "../../apps/control-web/src/app/signout/route";
import { SignedInPage } from "../../apps/control-web/src/components/ask/SignedIn";
import HarnessPage from "../../apps/control-web/src/app/harnesses/[harnessId]/page";
import OverviewPage from "../../apps/control-web/src/app/overview/page";
import PlanePage from "../../apps/control-web/src/app/planes/[planeId]/page";
import { readSettings, type AskSettings, type Run } from "../../apps/control-web/src/lib/ask/settings";
import { readAtStart } from "../../apps/control-web/src/lib/ask/start";
import { lastLook, lookAt, startLooking } from "../../apps/control-web/src/lib/console/looking";
import { wantedPage } from "../../apps/control-web/src/lib/console/pages";
import { PROGRAM_NAMES, type ProgramName } from "../../apps/control-web/src/lib/console/programs";
import { madeServices, STATUS, type Person } from "../ask/made-services";
import { wire } from "../ask/wires";

vi.mock("node:http", async (original) => {
  const real = await original<typeof import("node:http")>();
  const { requestOver } = await import("../ask/wires");
  return { ...real, request: requestOver(real.request) };
});
// The names of programs. "held" keeps the answers of a name service that hangs.
const names = vi.hoisted(() => ({ asked: [] as string[], held: null as (() => void)[] | null }));
vi.mock("node:dns", async (original) => ({
  ...await original<typeof import("node:dns")>(),
  lookup: (name: string, _options: object, done: (error: null, found: object[]) => void) => {
    names.asked.push(name);
    const answer = (): void => { done(null, [{ address: "192.0.2.1", family: 4 }]); };
    if (names.held) names.held.push(answer); else answer();
  },
}));
const browser = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: browser.cookie }) }));

const PAGE = "http://127.0.0.1:3000";
const READY = { status: 200, body: '{"status":"ready"}' };
interface Said { status: number; body: string; headers?: Record<string, string>; hang?: "before" | "within" | "up" }
const said = {} as Record<ProgramName, Said>;
const asked = {} as Record<ProgramName, string[]>;
const address = {} as Record<ProgramName, string>;
const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const health = (name: ProgramName): RequestListener => (request, response) => {
  asked[name].push(`${request.method} ${request.url}`);
  const { status, body, headers, hang } = said[name];
  if (hang === "before") return;
  if (hang === "up") { request.socket.destroy(); return; }
  response.writeHead(status, { "content-type": "application/json", ...headers });
  if (hang === "within") { response.write(body.slice(0, 5)); return; }
  response.end(body);
};

let made: ReturnType<typeof madeServices>;
const run: Run = { tell: ({ page }) => { run.page = page; } };
type Memory = { begun: number | null; seen: Map<string, unknown> };
const memory = (): Memory => (globalThis as unknown as Record<symbol, Memory>)[Symbol.for("planeon.control.console.looking")]!;
const programs = (): Record<string, unknown>[] => PROGRAM_NAMES.map((name, index) => ({ name, healthAddress: address[name], version: index === 0 ? null : `0.2.${index}`, sourceCommit: COMMIT }));
const folderWith = (settings: object): string => {
  const folder = mkdtempSync(join(tmpdir(), "console-"));
  writeFileSync(join(folder, "settings.json"), JSON.stringify(settings), { mode: 0o600 });
  return folder;
};
const read = (change: object = {}, signInChange: object = {}): AskSettings => {
  const all = made.settings(PAGE);
  return readSettings(folderWith({ ...all, programs: programs(), ...change, signIn: { ...all.signIn, ...signInChange } })).page;
};

beforeAll(() => {
  made = madeServices();
  for (const name of PROGRAM_NAMES) {
    const server = createServer(health(name));
    address[name] = wire((socket) => server.emit("connection", socket));
  }
  (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("planeon.control.run")] = run;
});
const START = Date.UTC(2026, 11, 31, 12, 0, 0);
beforeEach(() => {
  for (const name of PROGRAM_NAMES) { said[name] = { ...READY }; asked[name] = []; }
  Object.assign(made.state, { person: "reader", statusStatus: 200, status: undefined, statusHangs: false, tokenStatus: 200, answer: "ANSWERED" });
  made.seen.length = 0;
  Object.assign(names, { asked: [], held: null });
  browser.cookie = "";
  memory().begun = null;
  memory().seen.clear();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: START });
  run.page = read();
});
afterEach(() => { vi.useRealTimers(); });
afterAll(() => { vi.unstubAllEnvs(); });

const settled = async (): Promise<void> => { for (let turn = 0; turn < 40; turn++) await new Promise((done) => { setImmediate(done); }); };
const passes = async (ms: number): Promise<void> => { vi.advanceTimersByTime(ms); await settled(); };
const looks = async (): Promise<void> => { startLooking(run.page!.programs); await settled(); };

async function signedIn(person: Person = "reader", to = "/overview"): Promise<string> {
  made.state.person = person;
  const start = await signIn(new Request(`${PAGE}/signin?to=${to}`));
  const attempt = start.headers.getSetCookie()[0]!.split(";", 1)[0]!;
  const back = await signInReturn(new Request(made.authorize(start.headers.get("location")!), { headers: { cookie: attempt } }));
  browser.cookie = back.headers.getSetCookie().find((line) => line.startsWith("__Host-planeon_ask="))?.split(";", 1)[0] ?? "";
  return back.headers.get("location")!;
}
const query = (signin?: string) => ({ searchParams: Promise.resolve(signin === undefined ? {} : { signin }) });
const PAGES: readonly (readonly [string, (signin?: string) => Promise<ReactElement>])[] = [
  ["/overview", (signin) => OverviewPage(query(signin))],
  ["/planes/runtime", (signin) => PlanePage({ params: Promise.resolve({ planeId: "runtime" }), ...query(signin) })],
  ["/harnesses/runtime.experience", (signin) => HarnessPage({ params: Promise.resolve({ harnessId: "runtime.experience" }), ...query(signin) })],
];
const html = async (page: Promise<ReactElement>): Promise<string> => renderToStaticMarkup(await page).replace(/<!-- -->/gu, "");
const overview = (signin?: string): Promise<string> => html(PAGES[0]![1](signin));
const plain = (page: string): string => page.replace(/<[^>]+>/gu, " ").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replace(/\s+/gu, " ").replaceAll(" :", ":");
const stateOf = (page: string, name: ProgramName): string => new RegExp(`data-program="${name}" data-state="([A-Z_]+)"`, "u").exec(page)?.[1] ?? "none";
// What only a person with the right may see.
const STATE = /data-program|data-object|data-part|data-count|0123abcd|orchestration|href="\/(?:planes|harnesses)/u;
const statusCalls = () => made.seen.filter((item) => item.path === "/experience/v1/status");

describe("one look at a program", () => {
  const look = () => lookAt(address["model-service"]);

  it("says ready for the one agreed answer alone", async () => {
    expect(await look()).toEqual({ state: "READY" });
    expect(asked["model-service"]).toEqual(["GET /health/ready"]);
  });

  it("says not ready only in the agreed form, with the word", async () => {
    said["model-service"] = { status: 503, body: '{"status":"not_ready","reasonCode":"STOPPING"}' };
    expect(await look()).toEqual({ state: "NOT_READY", reason: "STOPPING" });
  });

  it.each<[string, Said]>([
    ["another word", { status: 200, body: '{"status":"READY"}' }],
    ["one member more", { status: 200, body: '{"status":"ready","degraded":true}' }],
    ["a member twice", { status: 200, body: '{"status":"not_ready","status":"ready"}' }],
    ["ready in a list", { status: 200, body: '["ready"]' }],
    ["null", { status: 200, body: "null" }],
    ["plain text", { status: 200, body: "ready" }],
    ["nothing", { status: 200, body: "" }],
    ["ready with 201", { status: 201, body: READY.body }],
    ["ready with 503", { status: 503, body: READY.body }],
    ["ready with 500", { status: 500, body: READY.body }],
    ["not ready with 200", { status: 200, body: '{"status":"not_ready","reasonCode":"STOPPING"}' }],
    ["not ready without a word", { status: 503, body: '{"status":"not_ready"}' }],
    ["a word in another form", { status: 503, body: '{"status":"not_ready","reasonCode":"<b>please call</b>"}' }],
    ["alive in place of ready", { status: 200, body: '{"status":"alive"}' }],
    ["more bytes than agreed", { status: 200, body: `${" ".repeat(1_100)}${READY.body}` }],
  ])("knows nothing from %s", async (_name, answer) => {
    said["model-service"] = answer;
    expect(await look()).toEqual({ state: "NOT_AGREED" });
  });

  it("follows no redirect, not even to a ready program", async () => {
    said["model-service"] = { status: 302, body: "", headers: { location: `${address["policy-decision"]}/health/ready` } };
    expect(await look()).toEqual({ state: "NOT_AGREED" });
    expect(asked["policy-decision"]).toEqual([]);
  });

  it("waits two seconds and no longer, before the answer and within it", async () => {
    said["model-service"] = { ...READY, hang: "before" };
    said["retrieval-service"] = { ...READY, hang: "within" };
    said["policy-decision"] = { ...READY, hang: "up" };
    const began = performance.now();
    expect(await lookAt(address["policy-decision"])).toEqual({ state: "NO_ANSWER" });
    expect(performance.now() - began).toBeLessThan(500);
    expect(await Promise.all([look(), lookAt(address["retrieval-service"])])).toEqual([{ state: "NO_ANSWER" }, { state: "NO_ANSWER" }]);
    expect(performance.now() - began).toBeGreaterThan(1_900);
    expect(performance.now() - began).toBeLessThan(3_000);
  });
});

describe("the look every 15 seconds", () => {
  it("asks each program once in 15 seconds, however many people read the page", async () => {
    await signedIn();
    await looks();
    for (let reader = 0; reader < 40; reader++) await overview();
    startLooking(run.page!.programs);
    await settled();
    for (const name of PROGRAM_NAMES) expect(asked[name], name).toHaveLength(1);
    await passes(14_999);
    for (const name of PROGRAM_NAMES) expect(asked[name], name).toHaveLength(1);
    await passes(1);
    for (const name of PROGRAM_NAMES) expect(asked[name], name).toHaveLength(2);
  });

  it("lets no slow program hold up the others", async () => {
    await signedIn();
    said["experience-gateway"] = { ...READY, hang: "before" };
    await looks();
    const page = await overview();
    expect(stateOf(page, "experience-gateway")).toBe("NOT_KNOWN");
    for (const name of PROGRAM_NAMES.slice(1)) expect(stateOf(page, name), name).toBe("READY");
  });

  it("counts since when from its own unbroken looks", async () => {
    await looks();
    const seen = () => lastLook("model-service", Date.now());
    await passes(15_000);
    expect(seen()).toEqual({ look: { state: "READY" }, since: START, at: START + 15_000 });
    said["model-service"] = { status: 503, body: '{"status":"not_ready","reasonCode":"BACKEND_UNAVAILABLE"}' };
    await passes(15_000);
    expect(seen()).toMatchObject({ look: { state: "NOT_READY" }, since: START + 30_000 });
    said["model-service"] = { ...READY };
    await passes(15_000);
    expect(seen()).toMatchObject({ look: { state: "READY" }, since: START + 45_000 });
  });

  it("begins the row anew when the reason is another one", async () => {
    said["model-service"] = { status: 503, body: '{"status":"not_ready","reasonCode":"DEPENDENCY_UNAVAILABLE"}' };
    await looks();
    await passes(15_000);
    expect(lastLook("model-service", Date.now())).toMatchObject({ since: START });
    said["model-service"] = { status: 503, body: '{"status":"not_ready","reasonCode":"STOPPING"}' };
    await passes(15_000);
    expect(lastLook("model-service", Date.now())).toMatchObject({ look: { reason: "STOPPING" }, since: START + 30_000 });
  });

  it("gives an answer that is read after a sleep the time of its question", async () => {
    let release = (): void => {};
    const late = createServer((_request, response) => { release = () => { response.end(READY.body); }; });
    const healthAddress = wire((socket) => late.emit("connection", socket));
    startLooking([{ name: "model-service", healthAddress, version: null, sourceCommit: COMMIT }]);
    await settled();
    vi.setSystemTime(START + 3_600_000);
    release();
    await settled();
    expect(memory().seen.get("model-service")).toMatchObject({ look: { state: "READY" }, at: START });
    expect(lastLook("model-service", Date.now())).toBeNull();
  });

  it("looks a program's name up once and no more while the name service hangs", async () => {
    const healthAddress = address["model-service"].replace("127.0.0.1", "planeon-model-service-health");
    const held: (() => void)[] = names.held = [];
    startLooking([{ name: "model-service", healthAddress, version: null, sourceCommit: COMMIT }]);
    await settled();
    for (let turn = 0; turn < 10; turn++) await passes(15_000);
    expect(names.asked).toEqual(["planeon-model-service-health"]);
    expect(lastLook("model-service", Date.now())).toMatchObject({ look: { state: "NO_ANSWER" }, at: START + 150_000 });
    names.held = null;
    for (const answer of held) answer();
    await settled();
    await passes(15_000);
    expect(names.asked).toHaveLength(2);
    expect(lastLook("model-service", Date.now())).toMatchObject({ look: { state: "READY" } });
  });

  it("takes no answer that is older than 45 seconds, and begins the row anew after such a gap", async () => {
    await looks();
    vi.setSystemTime(START + 45_000);
    expect(lastLook("model-service", Date.now())).toMatchObject({ look: { state: "READY" } });
    vi.setSystemTime(START + 45_001);
    expect(lastLook("model-service", Date.now())).toBeNull();
    await signedIn();
    expect(plain(await overview())).toContain("Not known: no look from the last 45 seconds, by this console's clock");
    vi.setSystemTime(START + 3_600_000);
    await passes(15_000);
    expect(lastLook("model-service", Date.now())).toMatchObject({ since: START + 3_615_000 });
  });

  it("takes no answer from a time that is still to come", async () => {
    await looks();
    expect(lastLook("model-service", START - 1)).toBeNull();
    // A clock that was set back: the page has not just begun.
    vi.setSystemTime(START - 60_000);
    await signedIn();
    expect(plain(await overview())).toContain("Not known: no look from the last 45 seconds, by this console's clock");
  });

  it("is begun by the start of the page's server", async () => {
    vi.stubEnv("PLANEON_SETTINGS_DIR", folderWith({ ...made.settings(PAGE), programs: programs() }));
    readAtStart();
    await settled();
    expect(asked["model-service"]).toHaveLength(1);
  });
});

describe("who sees the status pages", () => {
  it.each(PAGES)("asks everybody else to sign in on %s, and leads back to it", async (path, page) => {
    await looks();
    const shown = await html(page());
    expect(shown).toContain(`href="/signin?to=${path}"`);
    expect(shown).not.toMatch(STATE);
    expect(made.seen).toEqual([]);
    expect(await signedIn("reader", path)).toBe(`${PAGE}${path}`);
    expect(await html(page())).toMatch(STATE);
  });

  it.each(PAGES)("asks the gateway for each view of %s with the person's own token, and hands on no cookie", async (_path, page) => {
    await signedIn();
    const token = made.seen[0]!.authorization;
    await html(page());
    await html(page());
    const call = { method: "GET", authorization: token, cookie: "" };
    expect(statusCalls().map(({ method, authorization, cookie }) => ({ method, authorization, cookie }))).toEqual([call, call]);
  });

  // What stands outside of it would stay in the tab after a sign-out.
  it.each(PAGES)("puts everything of %s that only this person may see into the part that a sign-out empties", async (_path, page) => {
    await signedIn();
    await looks();
    type Drawn = ReactElement<{ readonly children: ReactNode }>;
    const { children } = (await page() as Drawn).props;
    const shell = (children as ReactElement<object> & { readonly type: (props: object) => Drawn });
    const [header, main] = shell.type(shell.props).props.children as [Drawn, Drawn];
    expect(renderToStaticMarkup(header)).not.toMatch(STATE);
    expect((main.props.children as Drawn).type).toBe(SignedInPage);
  });

  it.each(PAGES)("refuses a person without the right on %s in plain words", async (_path, page) => {
    await signedIn("stranger");
    await looks();
    const shown = await html(page());
    expect(plain(shown)).toContain("You may not see this. Your bank decides who may.");
    expect(shown).not.toMatch(STATE);
    expect(shown).toContain('id="sign-out"');
  });

  it("takes the right away with the next view", async () => {
    await signedIn();
    expect(await overview()).toMatch(STATE);
    made.state.statusStatus = 403;
    expect(await overview()).not.toMatch(STATE);
  });

  const unclear: readonly (readonly [string, object])[] = [
    ["503", { statusStatus: 503 }], ["500", { statusStatus: 500 }], ["404", { statusStatus: 404 }], ["429", { statusStatus: 429 }], ["204", { statusStatus: 204 }],
    ["an empty object", { status: {} }], ["a list", { status: [] }],
    ["no documents", { status: { ...STATUS, documents: undefined } }],
    ["no word where there is no value", { status: { ...STATUS, questions: null } }],
    ["a word beside a value", { status: { ...STATUS, questionsReason: "RECORD_NOT_READ" } }],
    ["no word about the word", { status: { ...STATUS, documentsReason: undefined } }],
    ["numbers that do not add up", { status: { ...STATUS, questions: { ...STATUS.questions, taken: 42 } } }],
    ["an end before the beginning", { status: { ...STATUS, questions: { ...STATUS.questions, from: "2026-12-31T12:00:01Z" } } }],
    ["documents without a newest one", { status: { ...STATUS, documents: { count: 14, newest: null } } }],
    ["a newest one of no documents", { status: { ...STATUS, documents: { ...STATUS.documents, count: 0 } } }],
    ["a count below zero", { status: { ...STATUS, questions: { ...STATUS.questions, refused: -1 } } }],
    ["a count that is missing", { status: { ...STATUS, questions: { ...STATUS.questions, noEndSeen: undefined } } }],
    ["a count as text", { status: { ...STATUS, questions: { ...STATUS.questions, taken: "41" } } }],
    ["a day in place of a time", { status: { ...STATUS, questions: { ...STATUS.questions, from: "2026-12-30" } } }],
    ["a time in words", { status: { ...STATUS, questions: { ...STATUS.questions, from: "yesterday" } } }],
    ["a version in another form", { status: { ...STATUS, documents: { count: 14, newest: { ...STATUS.documents.newest, version: "<b>new</b>" } } } }],
  ];
  it.each(unclear)("neither shows nor refuses anything when the gateway answers with %s", async (_name, change) => {
    await signedIn();
    await looks();
    Object.assign(made.state, change);
    const shown = await overview();
    expect(plain(shown)).toContain("This console cannot ask right now whether you may see this.");
    expect(shown).not.toMatch(STATE);
    expect(shown).not.toMatch(/may not see|href="\/signin/u);
  });

  it("does so within five seconds when the gateway hangs", async () => {
    await signedIn();
    made.state.statusHangs = true;
    const began = performance.now();
    expect(await overview()).toContain('data-view="NOT_KNOWN"');
    expect(performance.now() - began).toBeLessThan(6_000);
  }, 8_000);

  it("signs a person out whose token the gateway no longer takes", async () => {
    await signedIn();
    made.forgetTokens();
    expect(await overview()).toContain('href="/signin?to=/overview"');
    made.seen.length = 0;
    expect(await overview()).toContain('href="/signin?to=/overview"');
    expect(made.seen).toEqual([]);
  });

  it("shows nothing to a person who signs out while the gateway is asked", async () => {
    await signedIn();
    made.state.statusHangs = true;
    const page = overview();
    await expect.poll(() => statusCalls().length).toBe(1);
    await signOut(new Request(`${PAGE}/signout`, { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: PAGE, cookie: browser.cookie } }));
    expect(await page).toContain('data-view="SIGNED_OUT"');
  });

  it("is not set up without settings, and says nothing else", async () => {
    delete run.page;
    const shown = await overview();
    expect(shown).toContain("This page is not set up yet.");
    expect(shown).not.toMatch(STATE);
  });

  it("answers not found for a name that does not exist, signed in or not", async () => {
    await expect(PlanePage({ params: Promise.resolve({ planeId: "none" }), ...query() })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    await expect(HarnessPage({ params: Promise.resolve({ harnessId: "none" }), ...query() })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(made.seen).toEqual([]);
  });
});

describe("what stands on the overview", () => {
  it("shows each program's own word, since when, and the version by the release's list", async () => {
    await signedIn();
    said["experience-gateway"] = { status: 503, body: '{"status":"not_ready","reasonCode":"STOPPING"}' };
    said["policy-decision"] = { status: 503, body: '{"status":"not_ready","reasonCode":"DEPENDENCY_UNAVAILABLE"}' };
    said["orchestration-api"] = { status: 503, body: '{"status":"not_ready","reasonCode":"A_NEW_WORD"}' };
    said["orchestration-worker"] = { status: 200, body: "ready" };
    said["retrieval-service"] = { ...READY, hang: "up" };
    await looks();
    await passes(15_000);
    const page = await overview();
    const words = plain(page);
    expect(PROGRAM_NAMES.map((name) => stateOf(page, name))).toEqual(["NOT_READY", "NOT_READY", "NOT_READY", "NOT_KNOWN", "NOT_KNOWN", "READY"]);
    expect(words).toContain("Programs, as each program says itself");
    expect(words).toContain("As of 31 December 2026, 12:00:15. All times are UTC.");
    expect(words).toContain("It has done so since 12:00:00, and knows nothing from before.");
    expect(words).toContain("The versions are those of the release's list when this console was started.");
    expect(words).toContain("Ready: each time since 12:00:00, last tried at 12:00:15");
    expect(page).toContain('data-part="programs"');
    expect(words).toContain("Not ready: it is stopping; each time since 12:00:00");
    expect(words).toContain("Not ready: it cannot do its work right now; each time since 12:00:00");
    expect(words).toContain("Not ready: another reason; each time since 12:00:00");
    expect(words).not.toContain("A_NEW_WORD");
    expect(words).toContain("Not known: an answer that nobody agreed on; each time since 12:00:00");
    expect(words).toContain("Not known: no answer in 2 seconds; each time since 12:00:00");
    expect(words).toContain("Installed version, by the release's list: 0.2.5, source 01234567");
    expect(words).toContain("Installed version, by the release's list: none, only a source, source 01234567");
  });

  it("says before the first answer that it has just begun", async () => {
    await signedIn();
    for (const name of PROGRAM_NAMES) said[name] = { ...READY, hang: "before" };
    await looks();
    const page = await overview();
    expect(plain(page).split("Not known: this console has just begun to look")).toHaveLength(7);
    expect(page).not.toContain('data-state="READY"');
  });

  it("shows the counts, what they mean, and the newest document", async () => {
    await signedIn();
    const page = await overview();
    expect([...page.matchAll(/data-count="(\w+)">(\d+)</gu)].map(([, name, count]) => [name, Number(count)])).toEqual(["taken", "answered", "notAnswered", "withheld", "endedOtherwise", "noEndSeen", "refused"].map((name) => [name, STATUS.questions[name as "taken"]]));
    const words = plain(page);
    expect(words).toContain("From 30 December 2026, 12:00:00 to 31 December 2026, 12:00:00, by the gateway");
    expect(words).toContain('"No end seen": the question is still under way, or its end is not in the record, for example because the person signed out or the gateway was stopped hard.');
    expect(words).toMatch(/Refused before a task was made: 7 ?\. That is every such refusal, not only a missing right\./u);
    expect(words).not.toMatch(/24 hours|could not be read/u);
    expect(words).toContain("In use for the search: 14. The newest is version 01234567 , loaded 29 December 2026, 08:15:00.");
  });

  it("says Not known for a part that the gateway does not know, and still shows the other", async () => {
    await signedIn();
    made.state.status = { ...STATUS, documents: null, documentsReason: "SOURCE_SERVICE_UNAVAILABLE" };
    const first = await overview();
    expect(first).toMatch(/data-part="documents" data-state="NOT_KNOWN">Not known: the gateway got no answer from the retrieval-service\./u);
    expect(first).toContain('data-count="taken">41<');
    for (const [word, meaning] of [["RECORD_NOT_READ", "the gateway could not read its record when it started"], ["RECORD_NOT_WRITABLE", "the gateway cannot write its record right now, so its numbers could be wrong"], ["A_NEW_WORD", "another reason"]]) {
      made.state.status = { ...STATUS, questions: null, questionsReason: word };
      const second = await overview();
      expect(second).toContain(`data-part="questions" data-state="NOT_KNOWN">Not known: ${meaning}.<`);
      expect(second).not.toMatch(/data-count|A_NEW_WORD/u);
      expect(second).toContain("01234567");
    }
  });

  // The gateway's 200 says that the person may look, also when it has no numbers.
  it("still shows the six programs when neither the counts nor the documents come", async () => {
    await signedIn();
    await looks();
    made.state.status = { questions: null, questionsReason: "RECORD_NOT_READ", documents: null, documentsReason: "SOURCE_SERVICE_UNAVAILABLE" };
    const page = await overview();
    for (const name of PROGRAM_NAMES) expect(stateOf(page, name), name).toBe("READY");
    expect(page.match(/data-part="(?:questions|documents)" data-state="NOT_KNOWN"/gu)).toHaveLength(2);
  });

  it("says that nothing is loaded as a fact, and what entries left out of the numbers mean for them", async () => {
    await signedIn();
    made.state.status = { ...STATUS, documents: { count: 0, newest: null }, questions: { ...STATUS.questions, unreadLines: 4 } };
    const page = await overview();
    expect(page).toContain('data-part="documents">No document is loaded, so no question can get an answer.<');
    expect(page).toContain('data-count="unreadLines">4<');
    // Such an entry may have been read well and only have a time later than now, so "could not be read" would be untrue.
    expect(plain(page)).toContain("Entries of the gateway's record left out of these numbers: 4 . They were damaged, or their time lies in the future, for example because the computer's clock was set back. So a question may be missing above, or stand under \"No end seen\" although it has ended.");
    made.state.status = STATUS;
    expect(plain(await overview())).not.toContain("left out of these numbers");
  });

  it("says Not known when the installation has not named its programs", async () => {
    run.page = read({ programs: undefined });
    await looks();
    await signedIn();
    const page = await overview();
    expect(plain(page)).toContain("Not known: the installation has not named its programs to this console.");
    expect(page).not.toContain("data-program");
  });

  it("names what it cannot know", async () => {
    await signedIn();
    expect(plain(await overview())).toContain("When a program was started, and whether the version that runs is the installed one.");
  });
});

describe("the way back after a sign-in", () => {
  it.each(["/ask", "/overview", "/planes/trust", "/harnesses/knowledge.memory-state"])("leads to %s", async (path) => {
    expect(await signedIn("reader", path)).toBe(`${PAGE}${path}`);
  });

  it.each(["", "https://elsewhere.invalid/", "//elsewhere.invalid", "/overview/../signout", "/overview?x=1", "/planes/none", "/organizations", "/overview%0d%0a", "\\\\elsewhere.invalid"])("never leads to %j", async (path) => {
    expect(await signedIn("reader", encodeURIComponent(path))).toBe(`${PAGE}/ask`);
    expect(wantedPage(path)).toBe("/ask");
  });

  it("comes back to the wanted page with a word when the sign-in fails", async () => {
    made.state.tokenStatus = 500;
    expect(await signedIn()).toBe(`${PAGE}/overview?signin=unavailable`);
    expect(await overview("unavailable")).toContain("Signing in does not work right now.");
    expect(await overview("<b>x")).not.toContain("<b>x");
  });

  it("says to somebody who is signed in that a further sign-in did not work", async () => {
    await signedIn();
    expect(await overview("refused")).toContain("A sign-in here did not work. You are signed in all the same.");
  });
});

describe("the sign-in service's own sign-out", () => {
  const leave = async (): Promise<Record<string, unknown>> => {
    await signedIn();
    const response = await signOut(new Request(`${PAGE}/signout`, { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: PAGE, cookie: browser.cookie } }));
    return await response.json() as Record<string, unknown>;
  };

  it("is left alone when the bank says no", async () => {
    expect(await leave()).toEqual({ outcome: "SIGNED_OUT" });
  });

  it("comes next when the bank says yes, with nothing about the person in the address", async () => {
    run.page = read({}, { endSignInSession: true, endSessionEndpoint: "https://signin.example.invalid/logout" });
    const { outcome, next } = await leave();
    expect(outcome).toBe("SIGNED_OUT");
    const target = new URL(String(next));
    expect(target.origin + target.pathname).toBe("https://signin.example.invalid/logout");
    expect(Object.fromEntries(target.searchParams)).toEqual({ client_id: "control-web", post_logout_redirect_uri: `${PAGE}/signout` });
  });

  it("is not spoken of when the bank says no", () => {
    expect(signedOutThere().headers.get("location")).toBe(`${PAGE}/ask`);
  });

  it("sends the person back to /ask, and signs nobody out by that address", async () => {
    run.page = read({}, { endSignInSession: true, endSessionEndpoint: "https://signin.example.invalid/logout" });
    await signedIn();
    const back = signedOutThere();
    expect([back.status, back.headers.get("location")]).toEqual([303, `${PAGE}/ask?signin=ended`]);
    expect(back.headers.getSetCookie()).toEqual([]);
    expect(await overview()).toMatch(STATE);
  });
});

describe("the settings of the console", () => {
  const refusal = (change: object, signInChange: object = {}): string => { try { read(change, signInChange); return "taken"; } catch (error) { return (error as Error).message; } };
  const one = (change: object): object => ({ programs: programs().map((program, index) => index === 2 ? { ...program, ...change } : program) });

  it("takes six programs with names of the installation", () => {
    expect(refusal(one({ healthAddress: "http://planeon-orchestration-api-health:8080" }))).toBe("taken");
    expect(read().programs.map((program) => program.name)).toEqual(PROGRAM_NAMES);
  });

  // Read when a test runs, for the made-up programs have no address before.
  it.each<[string, () => object]>([
    ["SETTING_WRONG_TYPE programs", () => ({ programs: {} })],
    ["SETTING_OUT_OF_RANGE programs", () => ({ programs: [] })],
    ["SETTING_OUT_OF_RANGE programs number 3.name", () => one({ name: "another" })],
    ["SETTING_OUT_OF_RANGE programs", () => one({ name: "model-service" })],
    ["SETTING_OUT_OF_RANGE programs number 3.healthAddress", () => one({ healthAddress: "http://elsewhere.invalid:8080" })],
    ["SETTING_OUT_OF_RANGE programs number 3.healthAddress", () => one({ healthAddress: "http://planeon-orchestration-api-health:8080/health" })],
    ["SETTING_OUT_OF_RANGE programs number 3.healthAddress", () => one({ healthAddress: "https://planeon-orchestration-api-health:8080" })],
    ["SETTING_OUT_OF_RANGE programs number 3.healthAddress", () => one({ healthAddress: "http://planeon-orchestration-api-health:65536" })],
    // The console's own word "ready", said of somebody else.
    ["SETTING_OUT_OF_RANGE programs number 3.healthAddress", () => one({ healthAddress: "http://127.0.0.1:8481" })],
    ["SETTING_OUT_OF_RANGE programs", () => one({ healthAddress: address["model-service"] })],
    ["SETTING_OUT_OF_RANGE programs number 3.version", () => one({ version: "<b>1</b>" })],
    ["SETTING_OUT_OF_RANGE programs number 3.sourceCommit", () => one({ sourceCommit: "01234567" })],
    ["SETTING_MISSING programs number 3.version", () => one({ version: undefined })],
  ])("refuses with %s", (words, change) => {
    expect(refusal(change())).toBe(words);
  });

  it("refuses a program that is left out, and a line that stands there twice", () => {
    expect(refusal({ programs: programs().slice(1) })).toBe("SETTING_OUT_OF_RANGE programs");
    expect(refusal({ programs: [...programs(), programs()[0]] })).toBe("SETTING_OUT_OF_RANGE programs");
  });

  it.each<[string, object]>([
    ["SETTING_MISSING signIn.endSignInSession", { endSignInSession: undefined }],
    ["SETTING_WRONG_TYPE signIn.endSignInSession", { endSignInSession: "yes" }],
    ["SETTING_MISSING signIn.endSessionEndpoint", { endSignInSession: true }],
    ["SETTING_OUT_OF_RANGE signIn.endSessionEndpoint", { endSignInSession: false, endSessionEndpoint: "https://signin.example.invalid/logout" }],
    ["SETTING_NEEDS_TLS signIn.endSessionEndpoint", { endSignInSession: true, endSessionEndpoint: "http://signin.example.invalid/logout" }],
  ])("wants the bank's yes or no: %s", (words, change) => {
    expect(refusal({}, change)).toBe(words);
  });
});
