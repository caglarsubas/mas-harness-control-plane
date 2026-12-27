import type { TenantContext } from "../foundation/contracts";
import { routeQuestionnaireRuntime, type RequestAuthenticator } from "../questionnaire/runtime";
import { DenyOperatorPolicy, ProjectionStore, type OperatorPolicy } from "./projection-store";

export type TenantStatusAction = "harness:overview:view" | "harness:detail:view";

export interface TenantStatusPolicy {
  authorize(context: TenantContext, action: TenantStatusAction): boolean;
}

export class DenyTenantStatusPolicy implements TenantStatusPolicy {
  authorize(): boolean {
    return false;
  }
}

export interface HarnessStatusRuntime {
  readonly store: ProjectionStore;
  readonly authenticator: RequestAuthenticator;
  readonly tenantPolicy: TenantStatusPolicy;
  readonly operatorPolicy: OperatorPolicy;
  readonly nowEpoch: () => number;
}

// Empty, and it admits no source: the store refuses every summary until a real source policy is approved.
const routeStore = new ProjectionStore();

export const routeHarnessStatusRuntime: HarnessStatusRuntime = Object.freeze({
  store: routeStore,
  authenticator: routeQuestionnaireRuntime.authenticator,
  tenantPolicy: new DenyTenantStatusPolicy(),
  operatorPolicy: new DenyOperatorPolicy(),
  nowEpoch: () => Math.floor(Date.now() / 1000),
});
