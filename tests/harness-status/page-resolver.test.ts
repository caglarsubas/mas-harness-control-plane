import { describe, expect, it } from "vitest";

import { FIXTURE_ORGANIZATION_ID } from "../../apps/control-web/src/lib/harness-status/fixtures";
import { resolveHarnessProjection, resolveOrganizationProjection, resolvePlaneProjection } from "../../apps/control-web/src/lib/harness-status/page-resolution";
import { HARNESSES, PLANES } from "../../apps/control-web/src/lib/harness-status/taxonomy";

describe("page destination resolvers", () => {
  it("resolves no organisation, the fixture organisations included", () => {
    for (const id of [FIXTURE_ORGANIZATION_ID, "org.copper-ridge-labs", "org.does-not-exist", "", "org.unknown-tenant"]) expect(resolveOrganizationProjection(id), id).toBeNull();
  });

  it("resolves every harness to its definition and NOT_KNOWN, and refuses unknown ids", () => {
    expect(HARNESSES).toHaveLength(16);
    for (const definition of HARNESSES) expect(resolveHarnessProjection(definition.id), definition.id).toEqual({ definition, state: "NOT_KNOWN" });
    for (const id of ["knowledge.unknown-harness", "", "org.unknown-tenant"]) expect(resolveHarnessProjection(id), id).toBeNull();
  });

  it("resolves every plane to its definition and NOT_KNOWN, and refuses unknown ids", () => {
    expect(PLANES).toHaveLength(4);
    for (const definition of PLANES) expect(resolvePlaneProjection(definition.id), definition.id).toEqual({ definition, state: "NOT_KNOWN" });
    for (const id of ["plane.unknown", "", "org.unknown-tenant"]) expect(resolvePlaneProjection(id), id).toBeNull();
  });
});
