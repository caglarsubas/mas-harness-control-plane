// The settings: one folder named by PLANEON_SETTINGS_DIR, in it settings.json. No value ever reaches a log or an error.
import { X509Certificate } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, statSync, type Stats } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { createSecureContext } from "node:tls";

import { PROGRAM_NAMES, type Installed } from "../console/programs";
import { parseJsonNoDuplicates } from "../foundation/canonical";
import type { Trust } from "./call";

export interface AskSettings {
  readonly publicAddress: string;
  readonly gatewayAddress: string;
  /** Without one the address is http on this machine. */
  readonly gatewayTrust: Trust | null;
  readonly routeId: string;
  readonly waitMs: number;
  /** The programs whose state the console shows, or none when the installation does not name them. */
  readonly programs: readonly Installed[];
  readonly signIn: {
    readonly authorizationEndpoint: string;
    readonly tokenEndpoint: string;
    readonly tokenTrust: Trust | null;
    readonly clientId: string;
    readonly scope: string;
    /** Where a sign-out goes on to, or null when the bank does not want it to end the sign-in service's own session. */
    readonly endSessionEndpoint: string | null;
  };
}

/** Where the program listens; serve.mjs takes it. */
export interface Listening {
  readonly address: string;
  readonly callPort: number;
  readonly healthPort: number;
  readonly tls: { readonly cert: string; readonly key: string } | null;
}

export interface StartSettings { readonly page: AskSettings; readonly listening: Listening }

export class SettingRefused extends Error {
  constructor(readonly reason: string, readonly setting = "") {
    super(setting ? `${reason} ${setting}` : reason);
  }
}

type Members = Readonly<Record<string, unknown>>;

const HERE = "127.0.0.1";
const MOST_BYTES = 65_536;
// The owner may read and write, the group may read (a cluster hands a secret over as 0440), others may nothing.
const OPEN_TO_OTHERS = 0o037;

function refuse(reason: string, setting = ""): never {
  throw new SettingRefused(reason, setting);
}

function members(value: unknown, needed: readonly string[], optional: readonly string[], within = ""): Members {
  if (value === null || typeof value !== "object" || Array.isArray(value)) refuse(within ? "SETTING_WRONG_TYPE" : "SETTINGS_FILE_MALFORMED", within.slice(0, -1));
  // An unknown name could itself be a secret, so only its place is said.
  const unknown = Object.keys(value).findIndex((name) => !needed.includes(name) && !optional.includes(name));
  if (unknown >= 0) refuse("SETTING_UNKNOWN", `${within}number ${unknown + 1}`);
  const missing = needed.find((name) => !Object.hasOwn(value, name));
  if (missing) refuse("SETTING_MISSING", within + missing);
  return value as Members;
}

function text(value: unknown, form: RegExp, name: string): string {
  if (typeof value !== "string") refuse("SETTING_WRONG_TYPE", name);
  if (!form.test(value)) refuse("SETTING_OUT_OF_RANGE", name);
  return value;
}

function whole(value: unknown, least: number, most: number, name: string): number {
  if (typeof value !== "number") refuse("SETTING_WRONG_TYPE", name);
  if (!Number.isSafeInteger(value) || value < least || value > most) refuse("SETTING_OUT_OF_RANGE", name);
  return value;
}

// https everywhere; http only for 127.0.0.1.
function address(value: unknown, originOnly: boolean, name: string): string {
  const source = text(value, /^https?:\/\/[^\s]{1,500}$/u, name);
  const url = URL.canParse(source) ? new URL(source) : refuse("SETTING_OUT_OF_RANGE", name);
  if (url.protocol === "http:" && url.hostname !== HERE) refuse("SETTING_NEEDS_TLS", name);
  if (url.username || url.password || url.search || url.hash || (originOnly && url.pathname !== "/")) refuse("SETTING_OUT_OF_RANGE", name);
  return originOnly ? url.origin : url.href;
}

// Null also when the system does not say, for a folder that may not be read.
function look(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function file(folder: string, value: unknown, name: string, secret = false): string {
  const path = resolve(folder, text(value, /^[^\0]+$/u, name));
  let open: number;
  try {
    // Without waiting, should somebody have put a pipe there.
    open = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    return refuse((error as NodeJS.ErrnoException).code === "EACCES" ? "SETTING_FILE_UNREADABLE" : "SETTING_FILE_MISSING", name);
  }
  try {
    // Asked of the open file, so that what was looked at is what is read.
    const state = fstatSync(open);
    if (!state.isFile()) refuse("SETTING_FILE_MISSING", name);
    if (state.size > MOST_BYTES || (secret && state.mode & OPEN_TO_OTHERS)) refuse("SETTING_FILE_REFUSED", name);
    return readFileSync(open, "utf8");
  } finally {
    closeSync(open);
  }
}

// Whom a call to this address trusts: the named file alone, never the certificates that the system or Node brings along.
function trust(folder: string, to: string, value: unknown, oldest: Trust["minVersion"], name: string): Trust | null {
  if (!to.startsWith("https:")) return null;
  if (value === undefined) refuse("SETTING_MISSING", name);
  const ca = file(folder, value, name).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu) ?? [];
  try {
    for (const one of ca) new X509Certificate(one);
  } catch {
    refuse("SETTING_FILE_REFUSED", name);
  }
  if (ca.length === 0) refuse("SETTING_FILE_REFUSED", name);
  return Object.freeze({ ca: Object.freeze(ca), minVersion: oldest });
}

function listening(folder: string, root: Members): Listening {
  const listenAddress = root.listenAddress ?? HERE;
  if (typeof listenAddress !== "string") refuse("SETTING_WRONG_TYPE", "listenAddress");
  // In numbers: a name would have to be looked up, and could lead to another place than was meant.
  if (!isIP(listenAddress) || listenAddress.includes("%")) refuse("SETTING_OUT_OF_RANGE", "listenAddress");
  const callPort = whole(root.callPort, 1_024, 65_535, "callPort");
  const healthPort = whole(root.healthPort, 1_024, 65_535, "healthPort");
  if (callPort === healthPort) refuse("SETTING_OUT_OF_RANGE", "healthPort");
  const [certificate, key] = [root.tlsCertificateFile, root.tlsKeyFile];
  if (certificate === undefined && key === undefined) {
    if (listenAddress !== HERE) refuse("SETTING_NEEDS_TLS", "listenAddress");
    return Object.freeze({ address: listenAddress, callPort, healthPort, tls: null });
  }
  if (certificate === undefined) refuse("SETTING_MISSING", "tlsCertificateFile");
  if (key === undefined) refuse("SETTING_MISSING", "tlsKeyFile");
  const tls = { cert: file(folder, certificate, "tlsCertificateFile"), key: file(folder, key, "tlsKeyFile", true) };
  try {
    // Refuses a key that does not fit the certificate, and one with a password.
    createSecureContext(tls);
    new X509Certificate(tls.cert);
  } catch {
    refuse("SETTING_FILE_REFUSED", "tlsCertificateFile");
  }
  return Object.freeze({ address: listenAddress, callPort, healthPort, tls: Object.freeze(tls) });
}

// All six or none: a program that is missing here would be missing on the page without a word. A health answer does not say whose it is,
// so one address for two programs, or this console's own, would show a "ready" of somebody else.
function programs(value: unknown, ownHealthPort: unknown): readonly Installed[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) refuse("SETTING_WRONG_TYPE", "programs");
  const read = value.map((item: unknown, index): Installed => {
    const within = `programs number ${index + 1}.`;
    const one = members(item, ["name", "healthAddress", "version", "sourceCommit"], [], within);
    const name = PROGRAM_NAMES.find((known) => known === one.name) ?? refuse("SETTING_OUT_OF_RANGE", `${within}name`);
    // Health has no TLS by agreement, so this is the one plain address that may lead to another machine, and only to a name of the installation.
    const healthAddress = text(one.healthAddress, /^http:\/\/(?:127\.0\.0\.1|planeon-[a-z0-9-]{1,50}):[1-9]\d{1,4}$/u, `${within}healthAddress`);
    if (!URL.canParse(healthAddress) || healthAddress === `http://${HERE}:${String(ownHealthPort)}`) refuse("SETTING_OUT_OF_RANGE", `${within}healthAddress`);
    return Object.freeze({
      name,
      healthAddress,
      version: one.version === null ? null : text(one.version, /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/u, `${within}version`),
      sourceCommit: text(one.sourceCommit, /^[0-9a-f]{40}$/u, `${within}sourceCommit`),
    });
  });
  const different = (values: readonly string[]): boolean => new Set(values).size === PROGRAM_NAMES.length;
  if (read.length !== PROGRAM_NAMES.length || !different(read.map((one) => one.name)) || !different(read.map((one) => one.healthAddress))) refuse("SETTING_OUT_OF_RANGE", "programs");
  return Object.freeze(read);
}

// The bank says yes or no, for a yes can sign a person out of its other programs too. There is no default.
function endSession(signIn: Members): string | null {
  const wanted = signIn.endSignInSession;
  if (typeof wanted !== "boolean") refuse("SETTING_WRONG_TYPE", "signIn.endSignInSession");
  if (wanted && signIn.endSessionEndpoint === undefined) refuse("SETTING_MISSING", "signIn.endSessionEndpoint");
  if (!wanted && signIn.endSessionEndpoint !== undefined) refuse("SETTING_OUT_OF_RANGE", "signIn.endSessionEndpoint");
  return wanted ? address(signIn.endSessionEndpoint, false, "signIn.endSessionEndpoint") : null;
}

export function readSettings(folder: string | undefined): StartSettings {
  if (!folder || !look(folder)?.isDirectory()) refuse("SETTINGS_FOLDER_UNREADABLE");
  let source: string;
  try {
    source = file(folder, "settings.json", "");
  } catch (error) {
    if (!(error instanceof SettingRefused)) throw error;
    return refuse(error.reason.replace("SETTING_", "SETTINGS_"));
  }
  let value: unknown;
  try {
    value = parseJsonNoDuplicates(source, MOST_BYTES);
  } catch {
    refuse("SETTINGS_FILE_MALFORMED");
  }
  const root = members(value, ["schemaVersion", "publicAddress", "gatewayAddress", "routeId", "waitMs", "signIn", "callPort", "healthPort"], ["listenAddress", "tlsCertificateFile", "tlsKeyFile", "trustedCaFile", "programs"]);
  const signIn = members(root.signIn, ["authorizationEndpoint", "tokenEndpoint", "clientId", "scope", "endSignInSession"], ["trustedCaFile", "endSessionEndpoint"], "signIn.");
  if (root.schemaVersion !== "planeon.control.ask-settings/v2") refuse("SETTING_OUT_OF_RANGE", "schemaVersion");
  const gatewayAddress = address(root.gatewayAddress, true, "gatewayAddress");
  const tokenEndpoint = address(signIn.tokenEndpoint, false, "signIn.tokenEndpoint");
  return Object.freeze({
    page: Object.freeze({
      publicAddress: address(root.publicAddress, true, "publicAddress"),
      gatewayAddress,
      gatewayTrust: trust(folder, gatewayAddress, root.trustedCaFile, "TLSv1.3", "trustedCaFile"),
      routeId: text(root.routeId, /^(?=.{1,128}$)[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/u, "routeId"),
      waitMs: whole(root.waitMs, 100, 120_000, "waitMs"),
      programs: programs(root.programs, root.healthPort),
      signIn: Object.freeze({
        authorizationEndpoint: address(signIn.authorizationEndpoint, false, "signIn.authorizationEndpoint"),
        tokenEndpoint,
        // The customer's service, outside the installation: a CA of its own, and TLS 1.2 at least.
        tokenTrust: trust(folder, tokenEndpoint, signIn.trustedCaFile, "TLSv1.2", "signIn.trustedCaFile"),
        clientId: text(signIn.clientId, /^[\x21-\x7e]{1,256}$/u, "signIn.clientId"),
        scope: text(signIn.scope, /^[\x20-\x7e]{1,512}$/u, "signIn.scope"),
        endSessionEndpoint: endSession(signIn),
      }),
    }),
    listening: listening(folder, root),
  });
}

// serve.mjs makes this object before it loads Next.js, whose start hook and routes are bundles of their own.
export interface Run { tell(read: StartSettings): void; page?: AskSettings }
const RUN = Symbol.for("planeon.control.run");
export const theRun = (): Run | undefined => (globalThis as unknown as Record<symbol, Run | undefined>)[RUN];

// Null when the console was started without serve.mjs: then the page is not set up.
export const askSettings = (): AskSettings | null => theRun()?.page ?? null;
