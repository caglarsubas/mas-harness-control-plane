import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { sha256 } from "../foundation/canonical";

export const SESSION_COOKIE = "__Host-planeon_ask";
export const ATTEMPT_COOKIE = "__Host-planeon_ask_signin";
export const ATTEMPT_SECONDS = 600;
const LONGEST_SESSION_SECONDS = 28_800;
const MOST = 4_096;

// The gateway's session outlives the person's token. "noticed" says that its AI notice has gone out.
export interface OpenSession { readonly id: string; noticed: boolean }
// "open" changes when the gateway's session is over and a new one takes its place; "renewing" is that change under way.
export interface GatewaySession { open: OpenSession; renewing?: Promise<void> }
// "stop" ends the questions under way together with the token. "mark" goes into the page and comes back with each of its calls, so that
// a page drawn for one sign-in never asks in the name of the next. It is a random value of its own and opens nothing without the cookie.
export interface AskSession { readonly mark: string; readonly token: string; readonly tokenEndsAt: number; readonly gateway: GatewaySession; readonly endsAt: number; readonly stop: AbortController }
// "wanted" is the page that the person comes back to.
export interface Attempt { readonly state: string; readonly verifier: string; readonly wanted: string; readonly endsAt: number }

// Next.js builds pages and routes as separate bundles, so both share one memory through a global symbol.
// A restart signs everybody out. The person's token lives here and nowhere else.
const PLACE = Symbol.for("planeon.control.ask.memory");
// "used" holds the states of attempts that came back, so that none counts twice.
interface Memory { readonly sessions: Map<string, AskSession>; readonly used: Map<string, number>; readonly key: Buffer }
const holder = globalThis as unknown as Record<symbol, Memory | undefined>;
const memory: Memory = holder[PLACE] ??= { sessions: new Map(), used: new Map(), key: randomBytes(32) };

export const secret = (bytes = 32): string => randomBytes(bytes).toString("base64url");

// The key is the digest of the cookie's value: the memory alone gives nobody a cookie.
function keep(session: AskSession): string | null {
  const { sessions } = memory;
  const now = Date.now();
  for (const [key, item] of sessions) if (item.endsAt <= now) sessions.delete(key);
  // At the bound those go whose token has ended: they are signed out anyway and lose only their way back into the same gateway session.
  if (sessions.size >= MOST) for (const [key, item] of sessions) if (item.tokenEndsAt <= now) sessions.delete(key);
  if (sessions.size >= MOST) return null;
  const cookie = secret();
  sessions.set(sha256(cookie), Object.freeze(session));
  return cookie;
}

function valueOf(cookieHeader: string | null, name: string): string {
  const found = (cookieHeader ?? "").slice(0, 8_192).split(";").map((item) => item.trim()).filter((item) => item.startsWith(`${name}=`));
  return found.length === 1 ? found[0]!.slice(name.length + 1) : "";
}

function digestOf(cookieHeader: string | null): string | null {
  const value = valueOf(cookieHeader, SESSION_COOKIE);
  return /^[A-Za-z0-9_-]{43}$/u.test(value) ? sha256(value) : null;
}

// An attempt lives sealed in its own cookie, so that starting many of them fills no memory here.
export function sealAttempt(state: string, verifier: string, wanted: string): string {
  const start = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", memory.key, start);
  const attempt: Attempt = { state, verifier, wanted, endsAt: Date.now() + ATTEMPT_SECONDS * 1_000 };
  const sealed = Buffer.concat([cipher.update(JSON.stringify(attempt), "utf8"), cipher.final()]);
  return Buffer.concat([start, cipher.getAuthTag(), sealed]).toString("base64url");
}

export function openAttempt(cookieHeader: string | null): Attempt | null {
  const bytes = Buffer.from(valueOf(cookieHeader, ATTEMPT_COOKIE), "base64url");
  if (bytes.length <= 28 || bytes.length > 1_024) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", memory.key, bytes.subarray(0, 12), { authTagLength: 16 }).setAuthTag(bytes.subarray(12, 28));
    const attempt = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")) as Attempt;
    return attempt.endsAt > Date.now() ? attempt : null;
  } catch {
    return null;
  }
}

// False when this attempt came back before. At the bound the oldest is forgotten: the sign-in service still takes a code only once.
export function spendAttempt({ state, endsAt }: Attempt): boolean {
  const { used } = memory;
  for (const [key, end] of used) if (end <= Date.now()) used.delete(key);
  const key = sha256(state);
  if (used.has(key)) return false;
  if (used.size >= MOST) used.delete(used.keys().next().value!);
  used.set(key, endsAt);
  return true;
}

export function keepSession(token: string, gateway: GatewaySession, seconds: number): string | null {
  const longest = Date.now() + LONGEST_SESSION_SECONDS * 1_000;
  return keep({ mark: secret(16), token, tokenEndsAt: Math.min(Date.now() + seconds * 1_000, longest), gateway, endsAt: longest, stop: new AbortController() });
}

export function findSession(cookieHeader: string | null): AskSession | null {
  const digest = digestOf(cookieHeader);
  const session = digest === null ? undefined : memory.sessions.get(digest);
  return session && session.tokenEndsAt > Date.now() ? session : null;
}

// Forgets the token and leaves the gateway's session, so that a new sign-in at this browser can take it up again.
export function endToken(cookieHeader: string | null): void {
  const digest = digestOf(cookieHeader);
  const session = digest === null ? undefined : memory.sessions.get(digest);
  session?.stop.abort();
  if (digest !== null && session) memory.sessions.set(digest, Object.freeze({ ...session, token: "", tokenEndsAt: 0 }));
}

export function takeGatewaySession(cookieHeader: string | null): GatewaySession | null {
  const digest = digestOf(cookieHeader);
  const session = digest === null ? undefined : memory.sessions.get(digest);
  session?.stop.abort();
  if (digest !== null) memory.sessions.delete(digest);
  return session && session.endsAt > Date.now() ? session.gateway : null;
}

export function setCookie(name: string, value: string, maxAge?: number): string {
  return `${name}=${value}${maxAge === undefined ? "" : `; Max-Age=${maxAge}`}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}
