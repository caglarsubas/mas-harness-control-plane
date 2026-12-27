import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = "apps/control-web/src";
const read = (path: string): string => readFileSync(resolve(SRC, path), "utf8");
const REASON = "Unavailable in this release: a signed-in console session is required.";
const WORKBENCHES = {
  "app/demands/DemandWorkbench.tsx": { writes: /void (?:create|mutateDemand|decide)\(/u, buttons: 5, radios: 2 },
  "app/profiles/ProfileWorkbench.tsx": { writes: /void (?:requestApproval|decide|lock|requestBundle)\(/u, buttons: 5, radios: 0 },
} as const;
const APPROVAL_FILES = [
  "lib/demands/contracts.ts", "lib/demands/service.ts", "lib/profiles/service.ts",
  "app/demands/DemandWorkbench.tsx", "app/profiles/ProfileWorkbench.tsx",
];
const CODE_WORDS = /NOT[ _]SELECTED|ABSENT|EMPTY/u;

// Opening tags of one element name; braces are tracked so an arrow's ">" inside {...} does not end the tag.
function openingTags(source: string, name: string): string[] {
  const tags: string[] = [];
  for (let start = source.indexOf(`<${name}`); start >= 0; start = source.indexOf(`<${name}`, start + 1)) {
    const next = source[start + name.length + 1];
    if (next !== " " && next !== ">" && next !== "\n") continue;
    let depth = 0;
    for (let index = start; index < source.length; index += 1) {
      const char = source[index];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (char === ">" && depth === 0) {
        tags.push(source.slice(start, index + 1));
        break;
      }
    }
  }
  return tags;
}

// The text right after each marker up to the branch's " : ", i.e. what the not-selected branch renders.
function branches(source: string, marker: string): string[] {
  const found: string[] = [];
  for (let start = source.indexOf(marker); start >= 0; start = source.indexOf(marker, start + 1)) {
    const from = start + marker.length;
    found.push(source.slice(from, source.indexOf(" : ", from)));
  }
  return found;
}

describe("the console is honest about what this release cannot do", () => {
  it("gates every write button and radio on a signed-in session and states the reason", () => {
    for (const [path, expected] of Object.entries(WORKBENCHES)) {
      const source = read(path);
      expect(source, path).toContain("({ writable }: { readonly writable: boolean })");
      expect(source, path).toContain(`const READ_ONLY_REASON = "${REASON}";`);
      expect(source, path).toContain("{!writable && <p");
      expect(source, path).toContain("{READ_ONLY_REASON}</p>}");
      const writes = openingTags(source, "button").filter((tag) => expected.writes.test(tag));
      expect(writes.length, path).toBe(expected.buttons);
      for (const tag of writes) expect(tag, path).toMatch(/disabled=\{!writable(?: \|\||\})/u);
      const radios = openingTags(source, "input").filter((tag) => tag.includes('type="radio"'));
      expect(radios.length, path).toBe(expected.radios);
      for (const tag of radios) expect(tag, path).toContain("disabled={!writable}");
    }
  });

  it("asks the release first, then derives writable on the server from the page session for both workbench pages", () => {
    for (const [path, component] of [["app/demands/page.tsx", "DemandWorkbench"], ["app/profiles/page.tsx", "ProfileWorkbench"]] as const) {
      const source = read(path);
      expect(source, path).toContain("export default async function");
      const closed = source.indexOf("if (!SETUP_PART_IN_RELEASE) return <SetupPartClosed ");
      expect(closed, path).toBeGreaterThan(0);
      expect(source.indexOf("pageSessionContext(", closed), path).toBeGreaterThan(closed);
      expect(source, path).toContain("!== null");
      expect(source, path).toContain(`<${component} writable={writable} />`);
    }
  });

  it("names the dependency service when a write is refused as unavailable", () => {
    expect(read("app/profiles/ProfileWorkbench.tsx")).toContain('PROFILE_APPROVAL_POLICY_UNAVAILABLE: "the profile approval policy service"');
    expect(read("app/profiles/ProfileWorkbench.tsx")).toContain('COMPILE_INPUT_UNAVAILABLE: "the compile input service"');
    for (const path of Object.keys(WORKBENCHES)) expect(read(path), path).toContain("Unavailable in this release: waiting for ${DEPENDENCY_SERVICES[payload.code]}.");
  });

  it("serves /operations and /approvals as static unavailable pages, never a 404", () => {
    for (const path of ["app/operations/page.tsx", "app/approvals/page.tsx"]) {
      expect(existsSync(resolve(SRC, path)), path).toBe(true);
      const source = read(path);
      expect(source, path).toContain("Unavailable in this release");
      expect(source, path).toContain("until the");
      expect(source, path).toContain('href="/overview"');
      expect(source, path).toContain('id="main-content" tabIndex={-1}');
      expect(source, path).not.toMatch(/notFound|fetch\(|import /u);
    }
  });

  it("keeps no quoted approval-state literal PENDING in the approval files", () => {
    for (const path of APPROVAL_FILES) expect(read(path), path).not.toContain('"PENDING"');
    expect(read("lib/demands/contracts.ts")).toContain('export type ApprovalState = "REQUESTED" | "APPROVED"');
  });

  it("says why the admitted pack catalogue is unavailable", () => {
    const catalogue = read("app/questionnaires/QuestionnaireCatalogue.tsx");
    expect(catalogue).toContain("The admitted pack catalogue is unavailable in this release: no industry pack is admitted on this build.");
    expect(catalogue).not.toContain('"The admitted pack catalogue is unavailable."');
  });

  it("applies walkthrough findings J-1, J-2, J-4, J-5 and J-6 at render level", () => {
    const overview = read("components/harness-overview/OverviewPage.tsx");
    const details = read("components/harness-overview/DetailPages.tsx");
    // J-1: a priority finding links to its harness page and names the harness.
    expect(overview).toContain("<a href={`/harnesses/${harness.id}`}>Open the {harness.name} harness page</a>");
    // J-2: Overview > plane on the harness page.
    expect(details).toContain('<a href="/overview">Overview</a>{plane && <a href={`/planes/${plane.id}`}>{plane.name}</a>}');
    expect(details).toContain("plane={{ id: plane.id, name: plane.name }}");
    // J-4: upgrade and rollback are operator-side; the page shows state, never a control.
    expect(details).toContain("Upgrade and rollback run on the operator side (R10): this page shows their state, never a control.");
    // J-5: not selected reads as words with one sentence, and the generation pair is hidden.
    expect(details).toContain("This harness is not selected for this organization, so nothing is installed and no generation is tracked.");
    expect(details).toContain("{!notSelected && <div><dt>Desired / observed generation</dt>");
    const notSelected = [...branches(details, "notSelected ? "), ...branches(details, '"NOT_SELECTED" ? '), ...branches(overview, '"NOT_SELECTED" ? ')];
    expect(notSelected.length).toBe(6);
    for (const branch of notSelected) {
      expect(branch).toMatch(/Not (?:selected|installed|applicable)/u);
      expect(branch).not.toMatch(CODE_WORDS);
    }
    // J-6: one sentence naming where the action runs; no link into the closed setup part, no action list and no decide control.
    expect(details).toContain("{action ? <small>Next: {words(action).toLowerCase()} ({NEXT_STEPS[action]})</small> : <small>No action is open.</small>}</li>");
    expect(details).toContain('ROLLBACK: "runs on the operator side (R10)"');
    expect(details).not.toContain("function NextAction");
    expect(details).not.toContain("permittedActions.map(");
    expect(details).not.toMatch(/<button|onClick|method="post"/iu);
    const findings = overview.slice(overview.indexOf('aria-labelledby="findings-title"'), overview.indexOf("<form"));
    expect(findings).toContain("Open the {harness.name} harness page");
    expect(findings).not.toMatch(/<button|onClick/u);
  });
});
