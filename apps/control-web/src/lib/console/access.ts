// Whether this person may see the state, and what the chat gateway says about its questions and the loaded documents. Asked anew for each page view.
import { open, readJson, ServiceAway } from "../ask/call";
import type { AskSession } from "../ask/session";
import type { AskSettings } from "../ask/settings";

const REPLY_BYTES = 16_384;
const LONGEST_MS = 5_000;
/** How a question that was taken can stand. */
const ENDS = ["answered", "notAnswered", "withheld", "endedOtherwise", "noEndSeen"] as const;
const COUNTS = ["taken", ...ENDS, "refused", "unreadLines"] as const;

/** Numbers alone. "from" and "to" are the time that they count. */
export type Counts = Readonly<Record<(typeof COUNTS)[number], number>> & { readonly from: number; readonly to: number };
export interface Loaded { readonly count: number; readonly newest: { readonly version: string; readonly loadedAt: number } | null }
/** A part that the gateway itself does not know is its closed word why not. */
export interface Unknown { readonly reason: string }
export type Access =
  | { readonly state: "ALLOWED"; readonly counts: Counts | Unknown; readonly documents: Loaded | Unknown }
  | { readonly state: "NOT_ALLOWED" | "SIGNED_OUT" | "NOT_KNOWN" };

type Fields = Readonly<Record<string, unknown>>;

function time(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u.test(value) || Number.isNaN(Date.parse(value))) throw new ServiceAway("no time");
  return Date.parse(value);
}

const isFields = (value: unknown): value is Fields => value !== null && typeof value === "object" && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

// A value without a word, or a word without a value.
function part<Part>(value: unknown, reason: unknown, read: (fields: Fields) => Part): Part | Unknown {
  if (value === null && typeof reason === "string" && reason) return { reason };
  if (!isFields(value) || reason !== null) throw new ServiceAway("no part");
  return read(value);
}

function counts(value: Fields): Counts {
  const numbers = Object.fromEntries(COUNTS.map((name) => [name, value[name]])) as Record<(typeof COUNTS)[number], number>;
  const [from, to] = [time(value.from), time(value.to)];
  // Each question that was taken stands in one of the five, so numbers that do not add up are no counts.
  if (!COUNTS.every((name) => isCount(numbers[name])) || numbers.taken !== ENDS.reduce((sum, name) => sum + numbers[name], 0) || from > to) throw new ServiceAway("no counts");
  return { ...numbers, from, to };
}

function loaded({ count, newest }: Fields): Loaded {
  if (count === 0 && newest === null) return { count, newest };
  if (!isCount(count) || count === 0 || !isFields(newest)) throw new ServiceAway("no documents");
  const { version, loadedAt } = newest;
  if (typeof version !== "string" || !/^sha256:[0-9a-f]{64}$/u.test(version)) throw new ServiceAway("no version");
  return { count, newest: { version, loadedAt: time(loadedAt) } };
}

// Only the gateway's 200 in the agreed form shows anything. Its 403 alone says "you may not": a neighbour that cannot be asked is no refusal.
export async function askAccess(settings: AskSettings, { token, stop }: AskSession): Promise<Access> {
  try {
    const response = await open(`${settings.gatewayAddress}/experience/v1/status`, {
      trust: settings.gatewayTrust, method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST_MS)]),
    });
    if (response.statusCode !== 200) response.resume();
    if (response.statusCode === 401) return { state: "SIGNED_OUT" };
    if (response.statusCode === 403) return { state: "NOT_ALLOWED" };
    if (response.statusCode !== 200) return { state: "NOT_KNOWN" };
    const said = await readJson(response, REPLY_BYTES);
    const known: Access = { state: "ALLOWED", counts: part(said.questions, said.questionsReason, counts), documents: part(said.documents, said.documentsReason, loaded) };
    return stop.signal.aborted ? { state: "SIGNED_OUT" } : known;
  } catch (error) {
    if (!(error instanceof ServiceAway)) throw error;
    return { state: stop.signal.aborted ? "SIGNED_OUT" : "NOT_KNOWN" };
  }
}
