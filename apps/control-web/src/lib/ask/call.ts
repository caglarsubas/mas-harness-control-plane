import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { checkServerIdentity, type PeerCertificate } from "node:tls";

export class ServiceAway extends Error {}

/** Whom a call over https trusts: these certificates alone. */
export interface Trust { readonly ca: readonly string[]; readonly minVersion: "TLSv1.2" | "TLSv1.3" }

export interface Call {
  readonly trust: Trust | null;
  readonly method: "GET" | "POST" | "DELETE";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal;
  /** In place of Node's own lookup of the address's name. */
  readonly lookup?: LookupFunction;
}

// Node takes the common name when a certificate has no fitting kind of alternative name. Here the alternative names alone count.
const byAlternativeName = (name: string, certificate: PeerCertificate): Error | undefined =>
  checkServerIdentity(name, { ...certificate, subject: { ...certificate.subject, CN: "" } });

// One request, no redirect followed, no proxy, never back to plain http. Everything that is not an answer is ServiceAway, without the cause.
export function open(address: string, call: Call): Promise<IncomingMessage> {
  return new Promise((done, fail) => {
    const secure = address.startsWith("https:");
    // Without a list of its own a call would trust every authority that Node brings along.
    if (secure !== (call.trust !== null)) throw new Error("https needs its trust, http has none");
    const send = secure ? httpsRequest : httpRequest;
    // Said out loud, because NODE_TLS_REJECT_UNAUTHORIZED could turn the check off otherwise.
    const tls = call.trust === null ? {} : { ca: [...call.trust.ca], minVersion: call.trust.minVersion, rejectUnauthorized: true, checkServerIdentity: byAlternativeName };
    const length = call.body === undefined ? {} : { "content-length": String(Buffer.byteLength(call.body)) };
    const request = send(address, { method: call.method, headers: { ...call.headers, ...length }, signal: call.signal, agent: false, ...(call.lookup && { lookup: call.lookup }), ...tls }, done);
    const away = (): void => fail(new ServiceAway("no answer"));
    request.on("error", away);
    // A neighbour that wants another protocol, or hangs up without a word. After an answer this changes nothing.
    request.on("upgrade", (_response, socket) => { socket.destroy(); away(); });
    request.on("close", away);
    request.end(call.body);
  });
}

export async function readText(response: IncomingMessage, maximumBytes: number): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of response) {
    size += (part as Buffer).length;
    if (size > maximumBytes) throw new ServiceAway("too long");
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function readJson(response: IncomingMessage, maximumBytes: number): Promise<Readonly<Record<string, unknown>>> {
  try {
    const value = JSON.parse(await readText(response, maximumBytes)) as unknown;
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new ServiceAway("no object");
    return value as Readonly<Record<string, unknown>>;
  } catch {
    throw new ServiceAway("no JSON object");
  }
}
