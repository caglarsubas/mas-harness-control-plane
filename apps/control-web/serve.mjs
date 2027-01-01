// The start file of control-web, in place of Next.js's own server.js, which speaks plain http and opens its port before the settings are read.
// It asks Next.js for its request handler, as a custom server does, and opens two ports: the pages with TLS 1.3, and the health words without.
// It lies beside the folder .next, in the built output too.
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Next.js does not promise that a custom server works with the standalone output. It was tried with this version, so another one is refused.
const NEXT = "16.3.3";
const CODES = { STOPPED: 0, NOT_FORESEEN: 1, SETTING_REFUSED: 64, LISTENER_REFUSED: 65, STOP_TOO_LONG: 67, LIBRARY_MISMATCH: 68 };
const HOOK_MS = 20_000;
const STOP_MS = 25_000;
// Beside waitMs, the page's own calls take 25 seconds at most: the sign-in's token, and two at the gateway.
const REPLY_MS = 30_000;

const say = (msg, more = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), level: "INFO", msg, ...more }));
function end(word, more = {}) {
  say(word, { ...more, code: CODES[word] });
  process.exit(CODES[word]);
}

let app;
let calls;
let state = "STARTING";

function stop() {
  if (state === "STOPPING") return;
  const listening = state === "READY";
  state = "STOPPING";
  if (!listening) end("STOPPED");
  setTimeout(() => end("STOP_TOO_LONG"), STOP_MS);
  calls.close(async () => {
    await app.close();
    end("STOPPED");
  });
}

// Alive, ready, or one word why not. Nothing else is ever said on this port.
function health(request, response) {
  const asked = { "/health/live": () => ({ status: "alive" }), "/health/ready": () => (state === "READY" ? { status: "ready" } : { status: "not_ready", reasonCode: state }) }[request.url];
  const words = asked && request.method === "GET" ? asked() : null;
  const body = words ? JSON.stringify(words) : "";
  response.writeHead(words ? (words.reasonCode ? 503 : 200) : asked ? 405 : 404, {
    "cache-control": "no-store", connection: "close", "content-length": Buffer.byteLength(body), ...(body && { "content-type": "application/json" }),
  }).end(request.method === "HEAD" ? "" : body);
}

// The console's own health routes say more than those words, so they stay closed here, however the address is written.
function isHealth(url) {
  try {
    return /^(?:https?:\/\/[^/]*)?\/+health(?:\/|$)/iu.test(decodeURIComponent(url.split("?", 1)[0]));
  } catch {
    return false;
  }
}

const page = (handler, longest) => (request, response) => {
  // For a caller who does not read, or reads a byte now and then. Node itself has no limit there.
  const late = setTimeout(() => request.socket.destroy(), longest);
  response.once("close", () => clearTimeout(late));
  if (state === "STOPPING") response.setHeader("connection", "close");
  if (isHealth(request.url)) {
    response.writeHead(404, { "content-length": 0 }).end();
    return;
  }
  // What a caller says about the way it came is not believed.
  for (const name of Object.keys(request.headers)) if (name === "forwarded" || name === "x-real-ip" || name.startsWith("x-forwarded-")) delete request.headers[name];
  handler(request, response).catch(() => response.destroy());
};

const listen = (server, port, host, setting) => new Promise((done) => {
  server.once("error", (error) => end("LISTENER_REFUSED", { setting, reason: error.code }));
  server.listen({ port, host, exclusive: true }, done);
});

async function start() {
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, stop);
  const folder = dirname(fileURLToPath(import.meta.url));
  const need = createRequire(import.meta.url);
  if (need("next/package.json").version !== NEXT) end("LIBRARY_MISMATCH");
  process.chdir(folder);
  process.env.NODE_ENV = "production";
  // As server.js does: the built output holds no next.config.
  process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(JSON.parse(readFileSync(join(folder, ".next/required-server-files.json"), "utf8")).config);

  // The start hook reads the settings and tells them here; with a wrong one it ends the process before any port is open.
  const run = {};
  const told = new Promise((done) => { run.tell = done; });
  globalThis[Symbol.for("planeon.control.run")] = run;
  const silent = setTimeout(() => end("NOT_FORESEEN", { reason: "START_HOOK_SILENT" }), HOOK_MS);
  // The emitter takes the listener for protocol changes that Next.js would put on our own server: there are none here.
  app = need("next")({ dev: false, dir: folder, httpServer: new EventEmitter() });
  await app.prepare();
  const { page: settings, listening } = await told;
  clearTimeout(silent);
  run.page = settings;

  // A caller has 10 seconds in all: 4 to agree on TLS, 5 for head and body together, and 1 until the next look at the clock.
  const limits = { headersTimeout: 5_000, requestTimeout: 5_000, keepAliveTimeout: 5_000, connectionsCheckingInterval: 1_000 };
  const words = createServer(limits, health);
  words.maxConnections = 32;
  const pages = page(app.getRequestHandler(), settings.waitMs + REPLY_MS);
  calls = listening.tls
    ? createTlsServer({ ...limits, ...listening.tls, minVersion: "TLSv1.3", ALPNProtocols: ["http/1.1"], handshakeTimeout: 4_000 }, pages)
    : createServer(limits, pages);
  calls.maxConnections = 512;
  // So that nobody lines up requests without end on one connection. A browser opens another one after these.
  calls.maxRequestsPerSocket = 100;
  await listen(words, listening.healthPort, listening.address, "healthPort");
  await listen(calls, listening.callPort, listening.address, "callPort");
  if (state === "STARTING") state = "READY";
  say("LISTENING", { callsWithTls: listening.tls !== null, thisMachineOnly: listening.address === "127.0.0.1", node: process.versions.node, openssl: process.versions.openssl });
}

start().catch((error) => end("NOT_FORESEEN", { reason: error?.name }));
