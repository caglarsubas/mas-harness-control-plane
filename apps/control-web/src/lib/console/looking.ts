// This console's own look at the six programs: one question to each every 15 seconds, however many people read the page.
import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import type { LookupFunction } from "node:net";
import { isDeepStrictEqual } from "node:util";

import { open, readText } from "../ask/call";
import { parseJsonNoDuplicates } from "../foundation/canonical";
import type { Installed, ProgramName } from "./programs";

const EVERY_MS = 15_000;
const LONGEST_MS = 2_000;
// Three looks. An older answer says nothing about now.
const OLD_MS = 45_000;
const REPLY_BYTES = 1_024;

export type Look = { readonly state: "READY" } | { readonly state: "NOT_READY"; readonly reason: string } | { readonly state: "NO_ANSWER" | "NOT_AGREED" };
/** "since" is the first look of an unbroken row with this same answer; "at" the last one. */
export interface Seen { readonly look: Look; readonly since: number; readonly at: number }

// The start hook and the pages are bundles of their own, so both share one memory through a global symbol.
const PLACE = Symbol.for("planeon.control.console.looking");
interface Memory { begun: number | null; readonly seen: Map<ProgramName, Seen> }
const holder = globalThis as unknown as Record<symbol, Memory | undefined>;
const memory: Memory = holder[PLACE] ??= { begun: null, seen: new Map() };

// Ready is one exact answer. Whatever else comes back is never ready, and "not ready" only if the program says so in the agreed form.
export async function lookAt(healthAddress: string, byName?: LookupFunction): Promise<Look> {
  const signal = AbortSignal.timeout(LONGEST_MS);
  let response: IncomingMessage;
  try {
    response = await open(`${healthAddress}/health/ready`, { trust: null, method: "GET", headers: { accept: "application/json" }, signal, ...(byName && { lookup: byName }) });
  } catch {
    return { state: "NO_ANSWER" };
  }
  try {
    const said = parseJsonNoDuplicates(await readText(response, REPLY_BYTES), REPLY_BYTES) as Readonly<Record<string, unknown>>;
    const names = Object.keys(said).sort().join();
    if (response.statusCode === 200 && names === "status" && said.status === "ready") return { state: "READY" };
    if (response.statusCode === 503 && names === "reasonCode,status" && said.status === "not_ready" && /^[A-Z][A-Z0-9_]{0,63}$/u.test(String(said.reasonCode))) return { state: "NOT_READY", reason: String(said.reasonCode) };
  } catch {
    if (signal.aborted) return { state: "NO_ANSWER" };
  }
  return { state: "NOT_AGREED" };
}

// Programs whose name is still being looked up. The two seconds end a look but not the system's lookup under it, and all calls of this
// server wait in one short line for those: so a name service that hangs gets no second question about the same program.
const lookedUp = new Set<ProgramName>();

async function lookOnce({ name, healthAddress }: Installed): Promise<void> {
  // The beginning counts: an answer that a sleeping machine reads late is as old as its question.
  const at = Date.now();
  const look: Look = lookedUp.has(name) ? { state: "NO_ANSWER" } : await lookAt(healthAddress, (host, options, done) => {
    lookedUp.add(name);
    lookup(host, options, (...found) => { lookedUp.delete(name); done(...found); });
  });
  const before = memory.seen.get(name);
  const unbroken = before !== undefined && isDeepStrictEqual(before.look, look) && at >= before.at && at - before.at <= OLD_MS;
  memory.seen.set(name, Object.freeze({ look, at, since: unbroken ? before.since : at }));
}

// Each program has a clock of its own, so a slow one holds up no other.
export function startLooking(programs: readonly Installed[]): void {
  if (memory.begun !== null || programs.length === 0) return;
  memory.begun = Date.now();
  for (const program of programs) {
    void lookOnce(program);
    setInterval(() => void lookOnce(program), EVERY_MS).unref();
  }
}

export const lookingSince = (): number | null => memory.begun;

/** The last look, or null when there is none that is young enough. */
export function lastLook(name: ProgramName, now: number): Seen | null {
  const seen = memory.seen.get(name);
  return seen && now >= seen.at && now - seen.at <= OLD_MS ? seen : null;
}
