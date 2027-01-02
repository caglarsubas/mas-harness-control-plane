// The built page behind serve.mjs, and calls over TLS. These tests open ports on this machine and make certificates with its openssl,
// so the offline check cannot run them. They stand outside tests/, because an older command of the check runs everything in there. Build the page first (docs/ask.md); without a build they fail.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttp, request as httpRequest } from "node:http";
import { createServer as createHttps, request as httpsRequest } from "node:https";
import { connect, createServer as createPlain, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as connectTls } from "node:tls";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { open, ServiceAway, type Trust } from "../apps/control-web/src/lib/ask/call";

const BUILT = join(import.meta.dirname, "../apps/control-web/.next/standalone/apps/control-web");
const HERE = "127.0.0.1";
const folder = mkdtempSync(join(tmpdir(), "serve-"));
const at = (name: string): string => join(folder, name);
const read = (name: string): string => readFileSync(at(name), "utf8");

const openssl = (...words: string[]): void => { execFileSync("openssl", words, { cwd: folder, stdio: "ignore" }); };
function authority(name: string): void {
  openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1", "-subj", `/CN=${name}`, "-keyout", `${name}.key`, "-out", `${name}.crt`);
}
function certificate(name: string, by: string, names: string, commonName = name): void {
  writeFileSync(at(`${name}.ext`), `${names && `subjectAltName=${names}\n`}basicConstraints=critical,CA:FALSE\n`);
  openssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-subj", `/CN=${commonName}`, "-keyout", `${name}.key`, "-out", `${name}.csr`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${by}.crt`, "-CAkey", `${by}.key`, "-CAcreateserial", "-days", "1", "-extfile", `${name}.ext`, "-out", `${name}.crt`);
}

async function freePort(): Promise<number> {
  const server = createPlain();
  await new Promise<void>((done) => { server.listen(0, HERE, done); });
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => { server.close(done); });
  return port;
}

interface Program { readonly process: ChildProcess; readonly calls: number; readonly health: number; readonly said: () => string; readonly ended: Promise<number | null> }
const programs: ChildProcess[] = [];

async function start(change: object = {}, startFile = "serve.mjs", more: Record<string, string> = {}): Promise<Program> {
  const [calls, health] = [await freePort(), await freePort()];
  const settings = mkdtempSync(at("settings-"));
  writeFileSync(join(settings, "settings.json"), JSON.stringify({
    schemaVersion: "planeon.control.ask-settings/v2", callPort: calls, healthPort: health, publicAddress: `https://${HERE}:${calls}`, gatewayAddress: `http://${HERE}:1`,
    routeId: "answer.general", waitMs: 1_000, tlsCertificateFile: at("page.crt"), tlsKeyFile: at("page.key"),
    signIn: { authorizationEndpoint: `http://${HERE}:1/authorize`, tokenEndpoint: `http://${HERE}:1/token`, clientId: "control-web", scope: "openid", endSignInSession: false }, ...change,
  }));
  const program = spawn(process.execPath, [join(BUILT, startFile)], { env: { PATH: process.env.PATH ?? "", NEXT_TELEMETRY_DISABLED: "1", PLANEON_SETTINGS_DIR: settings, PORT: String(calls), HOSTNAME: HERE, ...more } as NodeJS.ProcessEnv });
  programs.push(program);
  let said = "";
  for (const stream of [program.stdout, program.stderr]) stream.on("data", (part: Buffer) => { said += part.toString(); });
  return { process: program, calls, health, said: () => said, ended: new Promise((done) => { program.once("exit", done); }) };
}
async function up(change: object = {}): Promise<Program> {
  const program = await start(change);
  await expect.poll(program.said, { timeout: 15_000 }).toContain('"msg":"LISTENING"');
  return program;
}

interface Answer { readonly status: number; readonly headers: Record<string, unknown>; readonly text: string }
function get(address: string, more: object = {}): Promise<Answer> {
  return new Promise((done, fail) => {
    const send = address.startsWith("https:") ? httpsRequest : httpRequest;
    send(address, { agent: false, ca: read("ca.crt"), timeout: 5_000, ...more } as object, (response) => {
      let text = "";
      response.on("data", (part: Buffer) => { text += part.toString(); });
      response.on("end", () => { done({ status: response.statusCode!, headers: response.headers, text }); });
    }).on("error", fail).on("timeout", function late(this: { destroy(error: Error): void }) { this.destroy(new Error("timeout")); }).end();
  });
}
const answers = (port: number): Promise<boolean> => new Promise((done) => {
  const say = (yes: boolean): void => { socket.destroy(); done(yes); };
  const socket = connect(port, HERE, () => { say(true); }).on("error", () => { say(false); }).setTimeout(200, () => { say(false); });
});

beforeAll(() => {
  authority("ca");
  authority("foreign");
  certificate("page", "ca", `IP:${HERE},DNS:planeon-ask-page`);
  certificate("gateway", "ca", `IP:${HERE},DNS:planeon-experience-gateway`);
  certificate("other-name", "ca", "DNS:planeon-knowledge");
  certificate("name-beside", "ca", "DNS:localhost", "another");
  certificate("no-name", "ca", "", "localhost");
  certificate("name-in-cn", "ca", `IP:${HERE}`, "localhost");
  certificate("foreigner", "foreign", `IP:${HERE}`);
  openssl("ec", "-in", "page.key", "-aes256", "-passout", "pass:made-up", "-out", "locked.key");
}, 30_000);
afterEach(() => { for (const program of programs.splice(0)) program.kill("SIGKILL"); });
afterAll(() => { vi.unstubAllEnvs(); });

describe("the page behind serve.mjs", () => {
  beforeAll(() => {
    if (!existsSync(join(BUILT, "server.js"))) throw new Error("build the page first");
    copyFileSync(join(import.meta.dirname, "../apps/control-web/serve.mjs"), join(BUILT, "serve.mjs"));
  });

  it("serves the page and its files over TLS 1.3, and the health words on a port of their own", async () => {
    const page = await up();
    const shown = await get(`https://${HERE}:${page.calls}/ask`);
    expect([shown.status, shown.headers["content-security-policy"]]).toEqual([200, "frame-ancestors 'none'"]);
    expect(shown.text).toContain("Ask your documents");
    const style = /\/_next\/static\/[^"]+\.css/u.exec(shown.text)![0];
    expect((await get(`https://${HERE}:${page.calls}${style}`)).status).toBe(200);
    expect((await get(`https://${HERE}:${page.calls}/signin`)).headers.location).toMatch(new RegExp(`^http://${HERE}:1/authorize\\?`, "u"));
    const live = await get(`http://${HERE}:${page.health}/health/live`);
    expect([live.status, live.text]).toEqual([200, '{"status":"alive"}']);
    const ready = await get(`http://${HERE}:${page.health}/health/ready`);
    expect([ready.status, ready.text]).toEqual([200, '{"status":"ready"}']);
  }, 30_000);

  it("speaks nothing else on the port for calls", async () => {
    const page = await up();
    const address = `https://${HERE}:${page.calls}/ask`;
    await expect(get(address.replace("https", "http"))).rejects.toThrow();
    await expect(get(address, { maxVersion: "TLSv1.2" })).rejects.toThrow();
    await expect(get(address, { ca: read("foreign.crt") })).rejects.toThrow();
    const agreed = await new Promise<unknown>((done, fail) => {
      const socket = connectTls({ port: page.calls, host: HERE, ca: read("ca.crt"), ALPNProtocols: ["h2", "http/1.1"] }, () => { done([socket.getProtocol(), socket.alpnProtocol]); socket.destroy(); }).on("error", fail);
    });
    expect(agreed).toEqual(["TLSv1.3", "http/1.1"]);
    for (const path of ["/health/live", "/health/ready", "/%68ealth/live", "/health", "/health/live?a=1"]) expect((await get(`https://${HERE}:${page.calls}${path}`)).status).toBe(404);
    expect((await get(address)).status).toBe(200);
  }, 30_000);

  it("says nothing but the two words on the health port", async () => {
    const page = await up();
    const health = `http://${HERE}:${page.health}`;
    for (const path of ["/", "/ask", "/signin", "/health", "/health/live/", "/health/live?a=1", "/_next/static/x"]) {
      const answer = await get(health + path);
      expect([path, answer.status, answer.text]).toEqual([path, 404, ""]);
    }
    for (const method of ["POST", "HEAD", "DELETE"]) expect((await get(`${health}/health/live`, { method })).status).toBe(405);
  }, 30_000);

  it("answers others while 20 callers never finish their greeting", async () => {
    const page = await up();
    const silent = Array.from({ length: 20 }, () => connect(page.calls, HERE).on("error", () => {}));
    try {
      const began = performance.now();
      expect((await get(`https://${HERE}:${page.calls}/ask`)).status).toBe(200);
      expect(performance.now() - began).toBeLessThan(2_000);
    } finally { for (const socket of silent) socket.destroy(); }
  }, 30_000);

  it("lets a slow caller go within 10 seconds, wherever it stops", async () => {
    // Stands in for the sign-in service and the gateway: only for somebody who is signed in does the page wait for the body.
    const made = createHttp((request, response) => {
      request.resume();
      response.writeHead(request.url === "/token" ? 200 : 201, { "content-type": "application/json" });
      response.end(JSON.stringify(request.url === "/token" ? { access_token: "made-token-of-no-worth", token_type: "Bearer", expires_in: 300 } : { sessionId: "session.made", state: "CREATED" }));
    });
    await new Promise<void>((done) => { made.listen(0, HERE, done); });
    const address = `http://${HERE}:${(made.address() as AddressInfo).port}`;
    const page = await up({ gatewayAddress: address, signIn: { authorizationEndpoint: `${address}/authorize`, tokenEndpoint: `${address}/token`, clientId: "control-web", scope: "openid", endSignInSession: false } });
    const own = `https://${HERE}:${page.calls}`;
    const cookie = (answer: Answer): string => (answer.headers["set-cookie"] as string[]).map((one) => one.split(";", 1)[0]!).filter((one) => !one.endsWith("=")).join("; ");
    const sent = await get(`${own}/signin`);
    const back = await get(`${own}/signin/return?code=made&state=${new URL(String(sent.headers.location)).searchParams.get("state")}`, { headers: { cookie: cookie(sent) } });
    expect(back.headers.location).toBe(`${own}/ask`);
    // The caller reads what comes, or it would never see that the page has hung up.
    const gone = (after: number, words: string | null): Promise<number> => new Promise((done) => {
      const began = performance.now();
      const line = connect(page.calls, HERE).on("error", () => {}).on("close", () => { done(performance.now() - began); });
      if (words !== null) setTimeout(() => { const caller = connectTls({ socket: line, ca: read("ca.crt"), servername: "planeon-ask-page" }, () => { caller.write(words); }).on("error", () => {}).resume(); }, after);
    });
    const head = "POST /ask/question HTTP/1.1\r\nhost: x\r\n";
    const half = "content-type: application/json\r\ncontent-length: 100\r\n\r\n{";
    const times = await Promise.all([gone(0, null), gone(0, ""), gone(3_000, head), gone(3_000, head + half), gone(3_000, `${head}origin: ${own}\r\ncookie: ${cookie(back)}\r\n${half}`)]);
    made.close();
    for (const time of times) expect(time).toBeLessThan(10_500);
  }, 30_000);

  it("lets a caller go who does not read what it asked for, and one who reads a little now and then", async () => {
    const page = await up({ tlsCertificateFile: undefined, tlsKeyFile: undefined, publicAddress: `http://${HERE}:1` });
    // The largest script, so that fewer requests than one connection may have ask for much.
    const chunks = join(BUILT, ".next/static/chunks");
    const [script, length] = readdirSync(chunks).filter((name) => name.endsWith(".js")).map((name) => [name, statSync(join(chunks, name)).size] as const).sort((a, b) => b[1] - a[1])[0]!;
    const times = 90;
    expect(length).toBeGreaterThan(200_000);
    const caller = (reads: boolean) => {
      const line = connect(page.calls, HERE).on("error", () => {});
      const over = new Promise<void>((done) => { line.on("close", () => { done(); }); });
      line.pause();
      line.write(`GET /_next/static/chunks/${script} HTTP/1.1\r\nhost: x\r\n\r\n`.repeat(times));
      const sip = setInterval(() => { if (reads) line.read(Math.min(line.readableLength, 100_000)); }, 1_000);
      return { async rest(): Promise<number> {
        clearInterval(sip);
        let bytes = 0;
        line.on("data", (part: Buffer) => { bytes += part.length; });
        line.resume();
        await over;
        return bytes;
      } };
    };
    const callers = [caller(false), caller(true)];
    // waitMs is one second here, and 30 more are given.
    await new Promise((done) => { setTimeout(done, 33_000); });
    for (const one of callers) expect(await one.rest()).toBeLessThan((times * length) / 2);
    expect((await get(`http://${HERE}:${page.calls}/ask`)).status).toBe(200);
  }, 90_000);

  // The start hook looks and the pages read, and Next.js builds the two as bundles of their own.
  it("shows on the overview what its own start hook has seen of six programs", async () => {
    const asked: string[] = [];
    const names = ["experience-gateway", "policy-decision", "orchestration-api", "orchestration-worker", "retrieval-service", "model-service"];
    // Each has a port of its own, for the settings refuse one address for two programs. The first one is the gateway and the sign-in service too.
    const neighbours = names.map(() => createHttp((request, response) => {
      asked.push(request.url!);
      const words: Record<string, object> = {
        "/token": { access_token: "made-up", token_type: "Bearer", expires_in: 300 },
        "/experience/v1/sessions": { sessionId: "session.a" },
        "/experience/v1/status": { questions: null, questionsReason: "RECORD_NOT_READ", documents: { count: 0, newest: null }, documentsReason: null },
        "/health/ready": { status: "ready" },
      };
      request.resume();
      response.writeHead(request.url === "/experience/v1/sessions" ? 201 : 200, { "content-type": "application/json" }).end(JSON.stringify(words[request.url!]));
    }));
    await Promise.all(neighbours.map((one) => new Promise<void>((done) => { one.listen(0, HERE, done); })));
    try {
      const addresses = neighbours.map((one) => `http://${HERE}:${(one.address() as AddressInfo).port}`);
      const address = addresses[0]!;
      const { calls } = await up({
        gatewayAddress: address, programs: names.map((name, index) => ({ name, healthAddress: addresses[index], version: null, sourceCommit: "0".repeat(40) })),
        signIn: { authorizationEndpoint: `${address}/authorize`, tokenEndpoint: `${address}/token`, clientId: "control-web", scope: "openid", endSignInSession: false },
      });
      await expect.poll(() => asked.length).toBe(6);
      const pages = `https://${HERE}:${calls}`;
      const cookie = (answer: Answer): string => (answer.headers["set-cookie"] as string[]).map((one) => one.split(";", 1)[0]!).filter((one) => !one.endsWith("=")).join("; ");
      expect((await get(`${pages}/overview`)).text).not.toContain("data-program");
      const start = await get(`${pages}/signin?to=/overview`);
      const state = new URL(String(start.headers.location)).searchParams.get("state")!;
      const back = await get(`${pages}/signin/return?code=a&state=${state}`, { headers: { cookie: cookie(start) } });
      expect(back.headers.location).toBe(`${pages}/overview`);
      const { text, headers } = await get(`${pages}/overview`, { headers: { cookie: cookie(back) } });
      expect(text.match(/data-program="[a-z-]+" data-state="READY"/gu)).toHaveLength(6);
      expect(headers["x-frame-options"]).toBe("DENY");
      expect(headers["cache-control"]).toMatch(/no-store/u);
      for (const path of ["/planes/runtime", "/harnesses/runtime.experience"]) {
        const other = await get(`${pages}${path}`, { headers: { cookie: cookie(back) } });
        expect(other.text).toContain("data-object");
        expect(other.headers["cache-control"]).toMatch(/no-store/u);
      }
      expect(asked.filter((one) => one === "/health/ready")).toHaveLength(6);
    } finally { for (const one of neighbours) { one.close(); one.closeAllConnections(); } }
  });

  it("answers 100 requests on one connection, then hangs up", async () => {
    const page = await up({ tlsCertificateFile: undefined, tlsKeyFile: undefined, publicAddress: `http://${HERE}:1` });
    const said = await new Promise<string>((done) => {
      let text = "";
      const line = connect(page.calls, HERE).on("error", () => {}).on("close", () => { done(text); }).on("data", (part: Buffer) => { text += part.toString(); });
      line.write("GET /health/live HTTP/1.1\r\nhost: x\r\n\r\n".repeat(150));
    });
    expect(said.match(/HTTP\/1\.1 404/gu)).toHaveLength(100);
    expect((await get(`http://${HERE}:${page.calls}/ask`)).status).toBe(200);
  }, 30_000);

  it("stops with 0 when told to", async () => {
    const page = await up();
    page.process.kill("SIGTERM");
    expect(await page.ended).toBe(0);
    expect(page.said()).toContain('"msg":"STOPPED"');
  }, 30_000);

  it.each<[string, object]>([
    ["SETTING_NEEDS_TLS", { listenAddress: "0.0.0.0", tlsCertificateFile: undefined, tlsKeyFile: undefined }],
    ["SETTING_FILE_REFUSED", { tlsKeyFile: at("gateway.key") }],
    ["SETTING_FILE_REFUSED", { tlsKeyFile: at("locked.key") }],
    ["SETTING_OUT_OF_RANGE", { waitMs: 1 }],
  ])("ends with 64 before a port is open: %s %o", async (reason, change) => {
    const page = await start(change);
    let opened = false;
    let over = false;
    const watching = (async () => { while (!over) { opened ||= await answers(page.calls) || await answers(page.health); await new Promise((done) => { setTimeout(done, 1); }); } })();
    const code = await page.ended;
    over = true;
    await watching;
    expect([code, opened]).toEqual([64, false]);
    expect(page.said()).toContain(`"reason":"${reason}"`);
  }, 30_000);

  it("does not wait for a pipe in place of settings.json", async () => {
    const settings = mkdtempSync(at("settings-"));
    execFileSync("mkfifo", [join(settings, "settings.json")]);
    const page = await start({}, "serve.mjs", { PLANEON_SETTINGS_DIR: settings });
    expect(await page.ended).toBe(64);
    expect(page.said()).toContain("SETTINGS_FILE_MISSING");
  }, 30_000);

  it("starts without TLS on this machine alone", async () => {
    const page = await up({ tlsCertificateFile: undefined, tlsKeyFile: undefined });
    expect((await get(`http://${HERE}:${page.calls}/ask`)).status).toBe(200);
  }, 30_000);

  it("ends with 65 when somebody listens there", async () => {
    const taken = createPlain();
    await new Promise<void>((done) => { taken.listen(0, HERE, done); });
    try {
      const page = await start({ callPort: (taken.address() as AddressInfo).port });
      expect(await page.ended).toBe(65);
      expect(page.said()).toContain('"setting":"callPort"');
    } finally { taken.close(); }
  }, 30_000);

  it("does not start with settings under Next.js's own start file", async () => {
    const page = await start({}, "server.js");
    expect(await page.ended).toBe(64);
    expect(page.said()).toContain("START_FILE_REFUSED");
  }, 30_000);

  it("has the settings of the build that Next.js's own start file has", () => {
    const line = readFileSync(join(BUILT, "server.js"), "utf8").split("\n").find((text) => text.startsWith("const nextConfig = "))!;
    const { config } = JSON.parse(readFileSync(join(BUILT, ".next/required-server-files.json"), "utf8")) as { config: { distDir: string } };
    // The same folder, written in two ways.
    expect(config.distDir).toBe(".next");
    expect(JSON.parse(line.slice("const nextConfig = ".length).replace(/;$/u, ""))).toEqual({ ...config, distDir: "./.next" });
    expect(readdirSync(BUILT)).toContain("serve.mjs");
  });
});

describe("a call that goes out", () => {
  const servers: Server[] = [];
  afterEach(() => { for (const server of servers.splice(0)) server.close(); });
  async function service(name: string, more: object = {}): Promise<string> {
    const server = createHttps({ cert: read(`${name}.crt`), key: read(`${name}.key`), ...more }, (_request, response) => { response.end("{}"); });
    servers.push(server);
    await new Promise<void>((done) => { server.listen(0, HERE, done); });
    return `https://${HERE}:${(server.address() as AddressInfo).port}/`;
  }
  const trusting = (minVersion: Trust["minVersion"] = "TLSv1.3"): Trust => ({ ca: [read("ca.crt")], minVersion });
  const call = async (address: string, trust: Trust | null = trusting()): Promise<number | undefined> => {
    const response = await open(address, { trust, method: "GET", headers: {}, signal: AbortSignal.timeout(3_000) });
    response.resume();
    return response.statusCode;
  };

  it("reaches a service with a certificate from the named authority", async () => {
    expect(await call(await service("gateway"))).toBe(200);
  });

  it("refuses a foreign authority, another name and an older TLS, whatever the variables say", async () => {
    const addresses = [await service("foreigner"), await service("other-name"), await service("gateway", { maxVersion: "TLSv1.2" })];
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    try {
      for (const address of addresses) await expect(call(address)).rejects.toBeInstanceOf(ServiceAway);
    } finally { vi.unstubAllEnvs(); }
  });

  it("wants the name among the alternative names, never in the common name alone", async () => {
    const named = async (name: string): Promise<string> => (await service(name)).replace(HERE, "localhost");
    expect(await call(await named("name-beside"))).toBe(200);
    for (const name of ["no-name", "name-in-cn"]) await expect(call(await named(name))).rejects.toBeInstanceOf(ServiceAway);
  });

  it("takes TLS 1.2 where the customer's sign-in service is meant", async () => {
    const address = await service("gateway", { maxVersion: "TLSv1.2" });
    expect(await call(address, trusting("TLSv1.2"))).toBe(200);
  });

  it("never falls back to plain http", async () => {
    const server = createHttp((_request, response) => { response.end("{}"); });
    servers.push(server);
    await new Promise<void>((done) => { server.listen(0, HERE, done); });
    await expect(call(`https://${HERE}:${(server.address() as AddressInfo).port}/`)).rejects.toBeInstanceOf(ServiceAway);
  });
});
