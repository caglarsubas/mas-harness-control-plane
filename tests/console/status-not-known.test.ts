import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { StatusError, StatusLoading } from "../../apps/control-web/src/components/harness-overview/StatusBoundary";
import { createFixtureProjectionSet, FIXTURE_NOW_EPOCH, FIXTURE_ORGANIZATION_ID, sourceSummary } from "../../apps/control-web/src/lib/harness-status/fixtures";
import { routeHarnessStatusRuntime } from "../../apps/control-web/src/lib/harness-status/runtime";
import { HARNESSES, PLANES } from "../../apps/control-web/src/lib/harness-status/taxonomy";

const SRC = resolve("apps/control-web/src");
const FIXTURES = "lib/harness-status/fixtures.ts";
// Somebody who may see the pages, in an installation that has told this console nothing. Who may, and what stands there then, is in console.test.ts.
vi.mock("../../apps/control-web/src/lib/console/view", () => ({
  viewFor: async () => ({ state: "ALLOWED", installation: { now: Date.UTC(2026, 11, 31, 12), since: null, programs: [], counts: { reason: "RECORD_NOT_READ" }, documents: { reason: "SOURCE_SERVICE_UNAVAILABLE" } } }),
}));
const SENTENCE = "No program reports a state for a harness, so none is known. Not known says nothing good or bad about a harness.";
const EXAMPLES = [[FIXTURE_ORGANIZATION_ID, "Marmara Thermal Systems"], ["org.copper-ridge-labs", "Copper Ridge Materials Lab"]] as const;
// Each id, each name and the first two words of each name, in small letters.
const EXAMPLE_NAMES = EXAMPLES.flatMap(([id, name]) => [id, name, name.split(" ").slice(0, 2).join(" ")]).map((value) => value.toLowerCase());
const STATE_WORDS = /\b(?:ready|healthy|empty|blocked|degraded|current|selected|not installed|generation)\b/iu;

const portable = (path: string): string => relative(SRC, path).split(sep).join("/");

function files(root: string): string[] {
  return readdirSync(root).sort().flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

// Every module that a source file names, static, dynamic or re-exported. An unresolved relative name fails the walk.
function importsOf(path: string): string[] {
  const source = readFileSync(path, "utf8");
  const names = [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/gu)].map((match) => match[1]!);
  return names.filter((name) => name.startsWith(".")).map((name) => {
    const target = resolve(dirname(path), name);
    const found = [target, `${target}.ts`, `${target}.tsx`, join(target, "index.ts"), join(target, "index.tsx")].find(isFile);
    if (!found) throw new Error(`unresolved import ${name} in ${portable(path)}`);
    return found;
  });
}

function reachable(roots: readonly string[]): string[] {
  const seen = new Set<string>();
  const queue = [...roots];
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (seen.has(path)) continue;
    seen.add(path);
    if (/\.tsx?$/u.test(path)) queue.push(...importsOf(path));
  }
  return [...seen].map(portable).sort();
}

type Page = (props: { readonly params: Promise<Record<string, string>>; readonly searchParams: Promise<Record<string, string>> }) => ReactElement | Promise<ReactElement>;

async function render(page: string, params: Record<string, string> = {}): Promise<string> {
  const module = await import(join(SRC, "app", page, "page.tsx")) as { readonly default: Page };
  return renderToStaticMarkup(await module.default({ params: Promise.resolve(params), searchParams: Promise.resolve({}) }));
}

const text = (html: string): string => html.replace(/<[^>]+>/gu, " ").replaceAll("&amp;", "&").replace(/\s+/gu, " ");
const count = (value: string, part: string): number => value.split(part).length - 1;

// What the examples would leave on a page: a name, an id, a digest, a time, a cursor or a state.
function expectNoExample(html: string): void {
  for (const value of EXAMPLES.flat()) expect(html).not.toContain(value);
  expect(html).not.toMatch(/sha256|\d{4}-\d{2}-\d{2}|cursor\.|synthetic|<time/iu);
  expect(text(html)).not.toMatch(STATE_WORDS);
  // A screen reader speaks some attributes, so their values are held too.
  expect([...html.matchAll(/="([^"]*)"/gu)].map((match) => match[1]!).filter((value) => STATE_WORDS.test(value))).toEqual([]);
  expect(html).not.toMatch(/data-state="(?!NOT_KNOWN")/u);
}

function expectNotKnownPage(html: string, objects: readonly { readonly name: string }[]): void {
  expect(html.match(/<main id="main-content"|<main [^>]*id="main-content"/gu)).toHaveLength(1);
  expect(html.match(/<h1[ >]/gu)).toHaveLength(1);
  expect(text(html)).toContain(SENTENCE);
  const states = [...html.matchAll(/data-object="([^"]+)"[^>]*data-state="NOT_KNOWN"[^>]*>Not known</gu)].map((match) => match[1]!.replaceAll("&amp;", "&"));
  expect(states.sort()).toEqual(objects.map((object) => object.name).sort());
  expect(html).not.toMatch(/href="\/organizations/u);
  expectNoExample(html);
}

describe("(a) the running console never reaches the example data", () => {
  const reached = reachable(files(join(SRC, "app")));

  it("walks the imports from every file under app/ and does not meet the examples", () => {
    expect(reached).toEqual(expect.arrayContaining(["lib/harness-status/runtime.ts", "lib/harness-status/projection-store.ts", "lib/harness-status/page-resolution.ts", "lib/harness-status/taxonomy.ts"]));
    expect(reached).not.toContain(FIXTURES);
  });

  it("meets no example name in any file it reaches", () => {
    const named = (path: string): boolean => {
      const source = readFileSync(join(SRC, path), "utf8").toLowerCase();
      return EXAMPLE_NAMES.some((name) => source.includes(name));
    };
    expect(named(FIXTURES)).toBe(true);
    expect(reached.filter(named)).toEqual([]);
  });

  it("would find them through another file", () => {
    expect(reachable([join(SRC, "components/harness-overview/render-document.ts")])).toContain(FIXTURES);
  });
});

describe("(b) the status pages say Not known", () => {
  it("does so on /overview for each of the 4 planes and 16 harnesses", async () => {
    expect([PLANES.length, HARNESSES.length]).toEqual([4, 16]);
    const html = await render("overview");
    expectNotKnownPage(html, [...PLANES, ...HARNESSES]);
    for (const plane of PLANES) expect(count(html, `href="/planes/${plane.id}"`), plane.id).toBe(1);
    for (const harness of HARNESSES) expect(count(html, `href="/harnesses/${harness.id}"`), harness.id).toBe(1);
  });

  it.each(PLANES.map((plane) => [plane.id, plane] as const))("does so on /planes/%s", async (planeId, plane) => {
    const html = await render("planes/[planeId]", { planeId });
    expectNotKnownPage(html, [plane, ...plane.harnesses]);
    expect(text(html)).toContain(plane.description);
  });

  it.each(HARNESSES.map((harness) => [harness.id, harness] as const))("does so on /harnesses/%s", async (harnessId, harness) => {
    const html = await render("harnesses/[harnessId]", { harnessId });
    expectNotKnownPage(html, [harness]);
    expect(text(html)).toContain(harness.purpose);
  });

  it.each([
    ["waiting", StatusLoading({}), "Loading the overview"],
    ["error", StatusError({ reset: () => undefined }), "This page could not be opened."],
  ] as const)("claims nothing on the %s page", (_name, page, heading) => {
    const html = renderToStaticMarkup(page);
    expect(text(html)).toContain(heading);
    expect(text(html)).not.toMatch(/projection|verified/iu);
    expectNoExample(html);
  });

  it("answers not found for an unknown plane and harness", async () => {
    await expect(render("planes/[planeId]", { planeId: "unknown" })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    await expect(render("harnesses/[harnessId]", { harnessId: "runtime.unknown" })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });
});

describe("no shared cache keeps a page past an upgrade", () => {
  // A page whose address has parameters is rendered for each request anyway.
  const plain = files(join(SRC, "app")).map(portable).filter((path) => /\/page\.(?:ts|tsx|js|jsx)$/u.test(path) && !path.includes("["));

  it("knows the eight pages with a plain address", () => {
    expect(plain).toHaveLength(8);
    expect(plain).toEqual(expect.arrayContaining(["app/organizations/page.tsx", "app/overview/page.tsx"]));
  });

  it.each(plain)("renders %s for each request", async (path) => {
    expect(await import(join(SRC, path))).toMatchObject({ dynamic: "force-dynamic" });
  });
});

describe("(c) no page shows an organization", () => {
  it.each([...EXAMPLES.map(([id]) => id), "org.unknown", ""])("answers not found for the organization id %j", async (organizationId) => {
    await expect(render("organizations/[organizationId]", { organizationId })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("says on /organizations that the view is not in this release", async () => {
    const html = await render("organizations");
    expect(text(html)).toContain("Not in this release: the view over all organizations comes with a later release.");
    expect(html.match(/href="[^"]*"/gu)).toEqual(['href="/overview"']);
    expect(html.match(/<main id="main-content"/gu)).toHaveLength(1);
    expect(html.match(/<h1[ >]/gu)).toHaveLength(1);
    expectNoExample(html);
  });
});

describe("(d) the route store starts empty and admits nobody", () => {
  it("holds no organization", () => {
    expect(routeHarnessStatusRuntime.store.organizationIds()).toEqual([]);
  });

  it.each(EXAMPLES)("refuses the examples' own summary for %s", (organizationId, displayName) => {
    const summary = sourceSummary("PROFILE_LOCK", 2, createFixtureProjectionSet(organizationId, displayName));
    expect(() => routeHarnessStatusRuntime.store.ingest(summary, FIXTURE_NOW_EPOCH)).toThrow("STATUS_SOURCE_AUTHORITY_REFUSED");
    expect(routeHarnessStatusRuntime.store.cursor(organizationId, "PROFILE_LOCK")).toBeUndefined();
  });
});
