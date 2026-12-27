import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { ControlError, FOUNDATION_SCHEMA, type TenantContext } from "../../apps/control-web/src/lib/foundation/contracts";
import { InMemorySessionStore } from "../../apps/control-web/src/lib/foundation/session";
import { admitIndustryPack, AdmittedIndustryPackRegistry } from "../../apps/control-web/src/lib/questionnaire/pack";
import { resolveQuestionnaireStage } from "../../apps/control-web/src/lib/questionnaire/page-resolution";
import { OpaqueSessionAuthenticator, type QuestionnaireRuntime, type RequestAuthenticator } from "../../apps/control-web/src/lib/questionnaire/runtime";
import { mutationFingerprint, QuestionnaireSessionStore } from "../../apps/control-web/src/lib/questionnaire/session";
import { pageSessionContext } from "../../apps/control-web/src/lib/security/page-session";
import { buildSignedPackFixture } from "./fixture";

const NOW = Date.parse("2026-06-01T00:00:00Z") / 1000;
const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const APP = "apps/control-web/src/app/questionnaires";

function tenant(organizationId: string): TenantContext {
  return {
    schemaVersion: FOUNDATION_SCHEMA,
    organizationId,
    subjectDigest: `sha256:${(organizationId === TENANT_A ? "a" : "b").repeat(64)}`,
    sessionId: organizationId,
    admissionDigest: `sha256:${"c".repeat(64)}`,
    issuedAt: "2026-06-01T00:00:00Z",
    expiresAt: "2026-06-01T08:00:00Z",
  };
}

class FixtureAuthenticator implements RequestAuthenticator {
  authenticate(request: Request, mutation: boolean): TenantContext {
    const cookie = request.headers.get("cookie");
    const organizationId = cookie === "fixture=b" ? TENANT_B : cookie === "fixture=a" ? TENANT_A : null;
    if (!organizationId) throw new ControlError("SESSION_REFUSED", 401);
    if (mutation && request.headers.get("x-csrf-token") !== "fixture-csrf-token-00000000000000") throw new ControlError("CSRF_REFUSED", 403);
    return tenant(organizationId);
  }
}

function runtime(): QuestionnaireRuntime {
  const fixture = buildSignedPackFixture();
  const pack = admitIndustryPack(fixture.envelope, fixture.archive, fixture.registry, NOW);
  const packs = new AdmittedIndustryPackRegistry();
  packs.admit(pack);
  return { packs, sessions: new QuestionnaireSessionStore(packs), authenticator: new FixtureAuthenticator(), nowEpoch: () => NOW };
}

function createdSession(app: QuestionnaireRuntime): { readonly id: string; readonly packId: string; readonly packVersion: string } {
  const [pack] = app.packs.list();
  const input = { packId: pack.packId, packVersion: pack.packVersion };
  const created = app.sessions.create(tenant(TENANT_A), input, "page-resolution-001", mutationFingerprint("POST", "/api/v1alpha1/sessions", input), NOW);
  return { id: created.body.id, packId: pack.packId, packVersion: pack.packVersion };
}

describe("the questionnaire stage page decides not-found on the server", () => {
  it("resolves only a known session of the same tenant with a stage of its admitted pack", () => {
    const app = runtime();
    const session = createdSession(app);
    expect(resolveQuestionnaireStage(app, tenant(TENANT_A), session.id, "business-context")).toBe(true);
    expect(resolveQuestionnaireStage(app, tenant(TENANT_A), "33333333-3333-4333-8333-333333333333", "business-context")).toBe(false);
    expect(resolveQuestionnaireStage(app, tenant(TENANT_A), "", "business-context")).toBe(false);
    expect(resolveQuestionnaireStage(app, tenant(TENANT_B), session.id, "business-context")).toBe(false);
    expect(resolveQuestionnaireStage(app, tenant(TENANT_A), session.id, "not-a-stage")).toBe(false);
  });

  it("gives a page session context only for one well-formed known cookie, read with mutation false", () => {
    const opaque = new OpaqueSessionAuthenticator(new InMemorySessionStore());
    const session = "__Host-planeon_session=";
    expect(pageSessionContext(opaque, new Headers(), NOW)).toBeNull();
    expect(pageSessionContext(opaque, new Headers({ cookie: `${session}not valid!` }), NOW)).toBeNull();
    expect(pageSessionContext(opaque, new Headers({ cookie: `${session}${"a".repeat(40)}; ${session}${"b".repeat(40)}` }), NOW)).toBeNull();
    expect(pageSessionContext(opaque, new Headers({ cookie: `${session}${"a".repeat(40)}` }), NOW)).toBeNull();
    expect(pageSessionContext(new FixtureAuthenticator(), new Headers({ cookie: "fixture=a" }), NOW)?.organizationId).toBe(TENANT_A);
  });

  it("asks the release first in the stage page, then calls notFound() after the resolver and before its next JSX return", () => {
    const source = readFileSync(resolve(`${APP}/[sessionId]/[stageId]/page.tsx`), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|[^:])\/\/.*$/gmu, "$1");
    const page = code.slice(code.indexOf("export default"));
    const closed = "if (!SETUP_PART_IN_RELEASE) return <SetupPartClosed title=\"Guided setup\" />;";
    expect(page.slice(page.indexOf("}) {") + 4).trimStart().startsWith(closed)).toBe(true);
    const body = page.replace(closed, "");
    const session = body.indexOf("pageSessionContext(");
    const resolver = body.indexOf("resolveQuestionnaireStage(");
    const missing = body.search(/\bnotFound\(\)/u);
    const returned = body.search(/\breturn\b/u);
    expect(code.indexOf("export default")).toBeGreaterThanOrEqual(0);
    expect(session).toBeGreaterThanOrEqual(0);
    expect(resolver).toBeGreaterThan(session);
    expect(missing).toBeGreaterThan(resolver);
    expect(returned).toBeGreaterThan(missing);
    expect(body.slice(returned)).toMatch(/^return\s*\(?\s*</u);
  });

  it("keeps the catalogue loading boundary inside its route group, never above the stage page", () => {
    expect(existsSync(resolve(`${APP}/loading.tsx`))).toBe(false);
    expect(existsSync(resolve(`${APP}/page.tsx`))).toBe(false);
    expect(existsSync(resolve(`${APP}/(catalogue)/loading.tsx`))).toBe(true);
    expect(existsSync(resolve(`${APP}/(catalogue)/page.tsx`))).toBe(true);
  });
});
