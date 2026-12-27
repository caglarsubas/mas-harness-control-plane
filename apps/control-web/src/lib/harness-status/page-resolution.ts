import { harnessDefinition, planeDefinition, type HarnessDefinition, type PlaneDefinition } from "./taxonomy";

// No status has reached this console yet, so a page knows the name of its object and nothing about its state.
export interface NotKnownStatus<Definition> {
  readonly definition: Definition;
  readonly state: "NOT_KNOWN";
}

function notKnown<Definition>(definition: Definition | undefined): NotKnownStatus<Definition> | null {
  return definition ? Object.freeze({ definition, state: "NOT_KNOWN" }) : null;
}

// Page destinations resolve existence synchronously, before any Suspense boundary streams.
// The console knows no organization, so no id resolves to one.
export function resolveOrganizationProjection(_organizationId: string): null {
  return null;
}

export function resolveHarnessProjection(harnessId: string): NotKnownStatus<HarnessDefinition> | null {
  return notKnown(harnessDefinition(harnessId));
}

export function resolvePlaneProjection(planeId: string): NotKnownStatus<PlaneDefinition> | null {
  return notKnown(planeDefinition(planeId));
}
