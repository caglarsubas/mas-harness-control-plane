import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const SRC = resolve("apps/control-web/src");
const APP = join(SRC, "app");
// Every route and page file under app/ is named open here, or is held closed below. A new one needs a decision.
const OPEN_ROUTES = [
  "api/v1alpha1/harnesses/[harnessId]/route.ts",
  "api/v1alpha1/organizations/[organizationId]/overview/route.ts",
  "api/v1alpha1/organizations/route.ts",
  "api/v1alpha1/overview/route.ts",
  "api/v1alpha1/planes/[planeId]/route.ts",
  "ask/question/route.ts",
  "ask/sources/route.ts",
  "health/live/route.ts",
  "health/ready/route.ts",
  "signin/return/route.ts",
  "signin/route.ts",
  "signout/route.ts",
];
const OPEN_PAGES = [
  "app/ask/page.tsx",
  "app/harnesses/[harnessId]/page.tsx",
  "app/organizations/[organizationId]/page.tsx",
  "app/organizations/page.tsx",
  "app/overview/page.tsx",
  "app/planes/[planeId]/page.tsx",
];
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
const PAGES = [
  "app/questionnaires/(catalogue)/page.tsx",
  "app/questionnaires/[sessionId]/[stageId]/page.tsx",
  "app/demands/page.tsx",
  "app/profiles/page.tsx",
];
// These two say in their own words that they belong to the closed part.
const UNAVAILABLE_PAGES = ["app/approvals/page.tsx", "app/operations/page.tsx"];
// The closed part's own screens may link to each other: they come back together.
const CLOSED_SCREENS = [
  "app/demands/DemandWorkbench.tsx",
  "app/profiles/ProfileWorkbench.tsx",
  "app/questionnaires/QuestionnaireCatalogue.tsx",
  "app/questionnaires/[sessionId]/[stageId]/QuestionnaireJourney.tsx",
];
const CLOSED_LINK = /["'`]#?\/(?:questionnaires|demands|profiles|operations|approvals)(?=["'`/?#])/u;

type Handler = (request: Request, context: { readonly params: Promise<{ readonly id: string }> }) => Promise<Response>;

function files(root: string): string[] {
  return readdirSync(root).sort().flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const portable = (root: string, path: string): string => relative(root, path).split(sep).join("/");
// Next's four file extensions, at any depth under app/.
const named = (kind: "page" | "route"): string[] => files(APP).filter((path) => new RegExp(`[\\\\/]${kind}\\.(?:ts|tsx|js|jsx)$`, "u").test(path));
const routes = named("route").map((path) => portable(APP, path));
const setupRoutes = routes.filter((path) => !OPEN_ROUTES.includes(path));

async function handlers(route: string): Promise<readonly (readonly [string, Handler])[]> {
  const module = await import(join(APP, route)) as Record<string, unknown>;
  return METHODS.filter((method) => typeof module[method] === "function").map((method) => [method, module[method] as Handler] as const);
}

// Params that fail the test as soon as a route looks at them.
function untouchedContext(): { readonly params: Promise<{ readonly id: string }> } {
  return Object.defineProperty({}, "params", { get() { throw new Error("the route read its params"); } }) as { readonly params: Promise<{ readonly id: string }> };
}

function requests(method: string): Request[] {
  const url = "http://127.0.0.1:3000/api/v1alpha1/closed";
  const cookie = `__Host-planeon_session=${"a".repeat(43)}`;
  const browser = { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-csrf-token": "b".repeat(43) };
  const bare = [new Request(url, { method }), new Request(url, { method, headers: { cookie } })];
  if (method === "GET" || method === "HEAD") return bare;
  return [...bare, ...["", "{", "{}"].map((body) => new Request(url, { method, body, headers: { ...browser, cookie } }))];
}

describe("the setup part is not in this release", () => {
  it("knows every route file under app/: twelve open ones, and 21 of the setup part", () => {
    expect(routes).toEqual(expect.arrayContaining(OPEN_ROUTES));
    expect(setupRoutes).toHaveLength(21);
  });

  it("knows every page file under app/", () => {
    expect(named("page").map((path) => portable(SRC, path)).sort()).toEqual([...OPEN_PAGES, ...UNAVAILABLE_PAGES, ...PAGES].sort());
  });

  it.each(setupRoutes)("refuses %s before it reads a session, an id or a body", async (route) => {
    const exported = await handlers(route);
    expect(exported.length).toBeGreaterThan(0);
    for (const [method, handler] of exported) {
      for (const request of requests(method)) {
        const readHeaders = vi.spyOn(request.headers, "get");
        const response = await handler(request, untouchedContext());
        expect(response.status, method).toBe(404);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(await response.json()).toMatchObject({ code: "NOT_IN_THIS_RELEASE", message: "Request refused." });
        expect(request.bodyUsed).toBe(false);
        expect(readHeaders).not.toHaveBeenCalled();
      }
    }
  });

  it("opens and closes on one constant, which is closed", async () => {
    const { SETUP_PART_IN_RELEASE, setupRoute } = await import(join(SRC, "lib/release/setup-part.ts")) as {
      readonly SETUP_PART_IN_RELEASE: boolean;
      readonly setupRoute: (handler: () => Promise<Response>, open?: boolean) => Promise<Response>;
    };
    expect(SETUP_PART_IN_RELEASE).toBe(false);
    const handler = vi.fn(async () => new Response(null, { status: 204 }));
    expect((await setupRoute(handler)).status).toBe(404);
    expect((await setupRoute(handler, false)).status).toBe(404);
    expect(handler).not.toHaveBeenCalled();
    expect((await setupRoute(handler, true)).status).toBe(204);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("writes that constant as the word false, not as a value read somewhere", () => {
    const source = readFileSync(join(SRC, "lib/release/setup-part.ts"), "utf8");
    expect(source.match(/^export const SETUP_PART_IN_RELEASE\b.*$/gmu)).toEqual(["export const SETUP_PART_IN_RELEASE: boolean = false;"]);
    expect(source).toContain("open: boolean = SETUP_PART_IN_RELEASE)");
    expect(source).not.toMatch(/\b(?:process|env|globalThis)\b/u);
  });

  // The stage page is not here: its address has parameters, so it is rendered for each request anyway.
  it.each([...UNAVAILABLE_PAGES, ...PAGES.filter((path) => !path.includes("["))])("lets no shared cache keep %s", async (path) => {
    expect(await import(join(SRC, path))).toMatchObject({ dynamic: "force-dynamic" });
  });

  it.each(PAGES)("says so on %s without looking at the request", async (path) => {
    const module = await import(join(SRC, path)) as { readonly default: () => ReactElement | Promise<ReactElement> };
    // No props and no request scope: headers() or params would throw here.
    const html = renderToStaticMarkup(await module.default());
    expect(html).toContain("Not in this release: the guided setup comes with a later release.");
    expect(html).toContain('<main id="main-content" tabindex="-1">');
    expect(html.match(/<h1>/gu)).toHaveLength(1);
    expect(html.match(/href="[^"]*"/gu)).toEqual(['href="/overview"']);
    expect(html).not.toMatch(/<(?:button|form|input|select|textarea)/u);
  });

  it("is linked from no other page", () => {
    const screens = [...files(join(SRC, "app")), ...files(join(SRC, "components"))]
      .filter((path) => /\.tsx?$/u.test(path))
      .map((path) => portable(SRC, path))
      .filter((path) => !CLOSED_SCREENS.includes(path));
    expect(screens.length).toBeGreaterThan(40);
    expect(screens.filter((path) => CLOSED_LINK.test(readFileSync(join(SRC, path), "utf8")))).toEqual([]);
  });
});
