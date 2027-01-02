import { HARNESSES, PLANES } from "../harness-status/taxonomy";

// The pages that a person can come back to after a sign-in: this list and nothing else, so no address from outside can stand there.
const PAGES: ReadonlySet<string> = new Set(["/ask", "/overview", ...PLANES.map((plane) => `/planes/${plane.id}`), ...HARNESSES.map((harness) => `/harnesses/${harness.id}`)]);

export const wantedPage = (value: string | null): string => value !== null && PAGES.has(value) ? value : "/ask";
