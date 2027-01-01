// The code flow with PKCE as a public client. This page checks no token: the gateway does, and only its yes signs a person in.
// No nonce is sent, because the ID token is dropped unread. Whoever starts to read one must send a nonce and check it.
import { createHash, timingSafeEqual } from "node:crypto";

import { API_SECURITY_HEADERS } from "../security/http";
import { open, readJson, ServiceAway } from "./call";
import { NotSignedIn, openSession, standingSession, TooManyOpen } from "./gateway";
import { ATTEMPT_COOKIE, ATTEMPT_SECONDS, endToken, keepSession, openAttempt, sealAttempt, secret, SESSION_COOKIE, setCookie, spendAttempt, takeGatewaySession } from "./session";
import type { AskSettings } from "./settings";

const TOKEN_REPLY_BYTES = 65_536;

export function goTo(address: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ ...API_SECURITY_HEADERS, location: address });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

const returnAddress = (settings: AskSettings): string => `${settings.publicAddress}/signin/return`;

export function startSignIn(settings: AskSettings, wanted: string): Response {
  const state = secret();
  const verifier = secret(48);
  const target = new URL(settings.signIn.authorizationEndpoint);
  target.search = new URLSearchParams({
    response_type: "code",
    client_id: settings.signIn.clientId,
    redirect_uri: returnAddress(settings),
    scope: settings.signIn.scope,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return goTo(target.href, [setCookie(ATTEMPT_COOKIE, sealAttempt(state, verifier, wanted), ATTEMPT_SECONDS)]);
}

function same(left: string, right: string): boolean {
  const [a, b] = [Buffer.from(left), Buffer.from(right)];
  return a.length === b.length && timingSafeEqual(a, b);
}

async function exchange(settings: AskSettings, code: string, verifier: string): Promise<{ readonly token: string; readonly seconds: number }> {
  const response = await open(settings.signIn.tokenEndpoint, {
    trust: settings.signIn.tokenTrust,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: returnAddress(settings), client_id: settings.signIn.clientId, code_verifier: verifier }).toString(),
    signal: AbortSignal.timeout(5_000),
  });
  if (response.statusCode !== 200) response.resume();
  if (response.statusCode === 400 || response.statusCode === 401) throw new NotSignedIn("code refused");
  if (response.statusCode !== 200) throw new ServiceAway("no token");
  // An ID token or a refresh token that comes with it is dropped unread.
  const { access_token: token, token_type: kind, expires_in: seconds } = await readJson(response, TOKEN_REPLY_BYTES);
  if (typeof token !== "string" || !/^[\x21-\x7e]{1,16384}$/u.test(token) || String(kind).toLowerCase() !== "bearer") throw new ServiceAway("no token");
  return { token, seconds: Number.isSafeInteger(seconds) && (seconds as number) > 0 ? seconds as number : 300 };
}

export async function finishSignIn(settings: AskSettings, request: Request): Promise<Response> {
  const cookies = request.headers.get("cookie");
  const attempt = openAttempt(cookies);
  const query = new URL(request.url).searchParams;
  const [code, state] = [query.get("code") ?? "", query.get("state") ?? ""];
  // Without its own attempt a return changes nothing: a foreign page could send this browser here.
  if (!attempt || !same(state, attempt.state)) return goTo(`${settings.publicAddress}/ask?signin=refused`);
  // Somebody signs in at this browser now, so the person before is signed out, however this ends.
  endToken(cookies);
  const cleared = setCookie(ATTEMPT_COOKIE, "", 0);
  try {
    if (!spendAttempt(attempt) || !/^[\x20-\x7e]{1,2048}$/u.test(code)) throw new NotSignedIn("attempt refused");
    const { token, seconds } = await exchange(settings, code, attempt.verifier);
    const before = takeGatewaySession(cookies);
    const standing = before && await standingSession(settings, token, before.open);
    const cookie = keepSession(token, { open: standing ?? await openSession(settings, token) }, seconds);
    if (cookie === null) throw new ServiceAway("full");
    return goTo(settings.publicAddress + attempt.wanted, [cleared, setCookie(SESSION_COOKIE, cookie)]);
  } catch (error) {
    const trouble = error instanceof NotSignedIn ? "refused" : error instanceof TooManyOpen ? "busy" : "unavailable";
    return goTo(`${settings.publicAddress}${attempt.wanted}?signin=${trouble}`, [cleared]);
  }
}
