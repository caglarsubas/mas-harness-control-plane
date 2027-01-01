// Next.js calls this once when the server starts, and does not wait for it: serve.mjs does.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { readAtStart } = await import("./lib/ask/start");
    readAtStart();
  }
}
