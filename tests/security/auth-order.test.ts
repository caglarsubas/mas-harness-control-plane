import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { createDemand, recordApprovalDecision, requestDemandApproval, validateDemand } from "../../apps/control-web/src/lib/demands/http";
import type { DemandRuntime } from "../../apps/control-web/src/lib/demands/runtime";
import { ControlError } from "../../apps/control-web/src/lib/foundation/contracts";
import { requestProfileCompilation } from "../../apps/control-web/src/lib/operations/http";
import type { OperationRuntime } from "../../apps/control-web/src/lib/operations/runtime";
import { lockProfile, recordProfileApprovalDecision, requestBundle, requestProfileApproval } from "../../apps/control-web/src/lib/profiles/http";
import type { ProfileRuntime } from "../../apps/control-web/src/lib/profiles/runtime";
import { createQuestionnaireSession, reviewQuestionnaireSession, saveQuestionnaireAnswers } from "../../apps/control-web/src/lib/questionnaire/http";
import type { QuestionnaireRuntime, RequestAuthenticator } from "../../apps/control-web/src/lib/questionnaire/runtime";

const NOW = Date.parse("2026-06-01T00:00:00Z") / 1000;
const ID = "11111111-1111-4111-8111-111111111111";
const HTTP_FILES = ["demands", "profiles", "questionnaire", "operations"].map((name) => `apps/control-web/src/lib/${name}/http.ts`);
const MUTATIONS = [
  "createDemand", "validateDemand", "requestDemandApproval", "recordApprovalDecision",
  "requestProfileApproval", "recordProfileApprovalDecision", "lockProfile", "requestBundle",
  "createQuestionnaireSession", "saveQuestionnaireAnswers", "reviewQuestionnaireSession",
  "requestProfileCompilation",
] as const;
const BODIES: readonly (readonly [string, string])[] = [
  ["empty", ""],
  ["truncated", "{"],
  ["array", "[]"],
  ["duplicate members", "{\"decision\":\"APPROVE\",\"decision\":\"REJECT\"}"],
  ["200 KiB", "a".repeat(200 * 1024)],
];

interface Probe {
  readonly runtime: unknown;
  readonly storeCalls: string[];
  readonly authenticateCalls: { count: number };
}

function probe(): Probe {
  const storeCalls: string[] = [];
  const authenticateCalls = { count: 0 };
  const spy = new Proxy({}, {
    get: (_target, property) => (..._args: unknown[]) => {
      storeCalls.push(String(property));
      throw new Error(`store ${String(property)} must not be called`);
    },
  });
  const authenticator: RequestAuthenticator = {
    authenticate() {
      authenticateCalls.count += 1;
      throw new ControlError("SESSION_REFUSED", 401);
    },
  };
  return { runtime: { store: spy, sessions: spy, packs: spy, authenticator, nowEpoch: () => NOW }, storeCalls, authenticateCalls };
}

type Handler = (request: Request, runtime: unknown) => Promise<Response>;
const HANDLERS: Readonly<Record<(typeof MUTATIONS)[number], readonly [method: string, path: string, call: Handler]>> = {
  createDemand: ["POST", "/api/v1alpha1/demands", (request, runtime) => createDemand(request, runtime as DemandRuntime)],
  validateDemand: ["POST", `/api/v1alpha1/demands/${ID}/validate`, (request, runtime) => validateDemand(request, runtime as DemandRuntime, ID)],
  requestDemandApproval: ["POST", `/api/v1alpha1/demands/${ID}/approve`, (request, runtime) => requestDemandApproval(request, runtime as DemandRuntime, ID)],
  recordApprovalDecision: ["POST", `/api/v1alpha1/approvals/${ID}/decision`, (request, runtime) => recordApprovalDecision(request, runtime as DemandRuntime, ID)],
  requestProfileApproval: ["POST", `/api/v1alpha1/profiles/${ID}/approve`, (request, runtime) => requestProfileApproval(request, runtime as ProfileRuntime, ID)],
  recordProfileApprovalDecision: ["POST", `/api/v1alpha1/profiles/${ID}/approval/decision`, (request, runtime) => recordProfileApprovalDecision(request, runtime as ProfileRuntime, ID)],
  lockProfile: ["POST", `/api/v1alpha1/profiles/${ID}/lock`, (request, runtime) => lockProfile(request, runtime as ProfileRuntime, ID)],
  requestBundle: ["POST", "/api/v1alpha1/bundles", (request, runtime) => requestBundle(request, runtime as ProfileRuntime)],
  createQuestionnaireSession: ["POST", "/api/v1alpha1/sessions", (request, runtime) => createQuestionnaireSession(request, runtime as QuestionnaireRuntime)],
  saveQuestionnaireAnswers: ["PUT", `/api/v1alpha1/sessions/${ID}/answers`, (request, runtime) => saveQuestionnaireAnswers(request, runtime as QuestionnaireRuntime, ID)],
  reviewQuestionnaireSession: ["POST", `/api/v1alpha1/sessions/${ID}/review`, (request, runtime) => reviewQuestionnaireSession(request, runtime as QuestionnaireRuntime, ID)],
  requestProfileCompilation: ["POST", `/api/v1alpha1/demands/${ID}/compile`, (request, runtime) => requestProfileCompilation(request, runtime as OperationRuntime, ID)],
};

function mutationRequest(method: string, path: string, body: string): Request {
  return new Request(`https://control.local${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "idempotency-key": "auth-order-request-001",
      "x-csrf-token": "fixture-csrf-token-00000000000000",
    },
    body,
  });
}

describe("every control-web mutation authenticates before it parses the request body", () => {
  it("answers 401 SESSION_REFUSED without a session for every body and never reaches a store", async () => {
    expect(Object.keys(HANDLERS).sort()).toEqual([...MUTATIONS].sort());
    for (const name of MUTATIONS) {
      const [method, path, call] = HANDLERS[name];
      for (const [label, body] of BODIES) {
        const { runtime, storeCalls, authenticateCalls } = probe();
        const response = await call(mutationRequest(method, path, body), runtime);
        const payload = await response.json() as { code?: string };
        expect({ name, label, status: response.status, code: payload.code }).toEqual({ name, label, status: 401, code: "SESSION_REFUSED" });
        expect(authenticateCalls.count, `${name} ${label}`).toBe(1);
        expect(storeCalls, `${name} ${label}`).toEqual([]);
      }
    }
  });

  it("calls authenticate( before the first await of the body reader in each exported mutation function", () => {
    const found: string[] = [];
    for (const path of HTTP_FILES) {
      const source = ts.createSourceFile(path, readFileSync(resolve(path), "utf8"), ts.ScriptTarget.ES2022, true);
      for (const statement of source.statements) {
        if (!ts.isFunctionDeclaration(statement) || !statement.name || !statement.body) continue;
        if (!statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
        const calls = callOrder(statement.body);
        if (!calls.some((call) => call.kind === "browser-mutation")) continue;
        const authenticate = calls.find((call) => call.kind === "authenticate");
        const bodyRead = calls.find((call) => call.kind === "body");
        found.push(statement.name.text);
        expect(authenticate, `${statement.name.text}: authenticate(`).toBeDefined();
        expect(bodyRead, `${statement.name.text}: await body(`).toBeDefined();
        expect(authenticate!.position, statement.name.text).toBeLessThan(bodyRead!.position);
      }
    }
    expect(found.sort()).toEqual([...MUTATIONS].sort());
  });

  it("refuses a source where the body is awaited before authentication", () => {
    const late = "export async function late(request: Request) { assertBrowserMutation(request); const input = await body(request); const context = runtime.authenticator.authenticate(request, true, 0); }";
    const early = "export async function early(request: Request) { assertBrowserMutation(request); const context = runtime.authenticator.authenticate(request, true, 0); const input = await emptyBody(request); }";
    const order = (text: string) => {
      const source = ts.createSourceFile("fixture.ts", text, ts.ScriptTarget.ES2022, true);
      const declaration = source.statements[0] as ts.FunctionDeclaration;
      const calls = callOrder(declaration.body!);
      return calls.find((call) => call.kind === "authenticate")!.position < calls.find((call) => call.kind === "body")!.position;
    };
    expect(order(late)).toBe(false);
    expect(order(early)).toBe(true);
  });
});

interface OrderedCall {
  readonly kind: "browser-mutation" | "authenticate" | "body";
  readonly position: number;
}

function callOrder(root: ts.Node): OrderedCall[] {
  const calls: OrderedCall[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && callee.text === "assertBrowserMutation") calls.push({ kind: "browser-mutation", position: node.getStart() });
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "authenticate") calls.push({ kind: "authenticate", position: node.getStart() });
    }
    if (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression) && ts.isIdentifier(node.expression.expression)
      && (node.expression.expression.text === "body" || node.expression.expression.text === "emptyBody")) {
      calls.push({ kind: "body", position: node.getStart() });
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return calls.sort((left, right) => left.position - right.position);
}
