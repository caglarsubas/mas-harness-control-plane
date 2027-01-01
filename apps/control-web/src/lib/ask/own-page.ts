import type { AskSettings } from "./settings";

// Whether a request comes from this console's own page. The set public address decides, never the host that the caller wrote.
export function fromOwnPage(settings: AskSettings, request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return request.headers.get("origin") === settings.publicAddress
    && (site === null || site === "same-origin")
    && request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() === "application/json";
}

const BODY_BYTES = 16_384;

// The body as text, or null as soon as it is longer than its bound, whatever length was announced.
export async function bodyOf(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > BODY_BYTES) {
      reader.cancel().catch(() => {});
      return null;
    }
    parts.push(next.value);
  }
  // Refuses bytes that are no UTF-8. A lenient reader would put another sign in their place, and the question would not be the one that was asked.
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts));
}
