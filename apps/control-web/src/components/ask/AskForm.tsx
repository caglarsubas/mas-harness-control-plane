"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { troubleWith, wordsFor, type Answered, type Outcome, type Passage, type Passages } from "../../lib/ask/outcomes";
import styles from "./ask.module.css";

const WAIT_MS = 130_000;

// One question may wait this long; the gateway ends it before. Each call stays short, so nothing between here and there cuts it.
const LONGEST_MS = 360_000;
const PAUSE_MS = 2_000;
// Ten calls a minute at most, for the gateway counts each one as a question of this person.
const APART_MS = 6_000;
const SLOW_MS = 60_000;

function post<Reply extends { readonly outcome: string } = Outcome>(path: string, body: object, signal?: AbortSignal, longest = WAIT_MS): Promise<Reply | Outcome> {
  return new Promise((done) => {
    const request = new XMLHttpRequest();
    const away = () => done({ outcome: "UNAVAILABLE" });
    request.open("POST", path);
    request.setRequestHeader("content-type", "application/json");
    request.responseType = "json";
    request.timeout = Math.min(WAIT_MS, longest);
    request.onload = () => {
      const reply = request.response as Reply | null;
      if (reply && typeof reply.outcome === "string") done(reply); else away();
    };
    request.onerror = away;
    request.ontimeout = away;
    request.onabort = away;
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(JSON.stringify(body));
  });
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done) => {
  const timer = setTimeout(done, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true });
});

// "arrived" once the page's server has said so. A question whose first call was cut off by the person may have arrived too, but nobody knows.
interface Question { readonly text: string; readonly key: string; arrived: boolean }

// While no answer has come back, the same key asks for the same question again: as long as the gateway's session is the same, it starts no second one.
async function askUntilItEnds(question: Question, mark: string, signal: AbortSignal): Promise<Outcome> {
  const start = Date.now();
  const left = (): number => LONGEST_MS - (Date.now() - start);
  for (;;) {
    const sent = Date.now();
    const rest = left();
    // Asked after each pause: a machine that slept wakes up late, and a call without time left would have no limit at all.
    if (rest <= 0) return { outcome: "NOT_IN_TIME" };
    const result = await post<Outcome>("/ask/question", { text: question.text, key: question.key, mark }, signal, rest);
    if (signal.aborted) return result;
    if (question.arrived && left() <= 0 && result.outcome === "UNAVAILABLE") return { outcome: "NOT_IN_TIME" };
    // Once the question has arrived, "too many calls" says nothing about it.
    if (result.outcome !== "NOT_IN_TIME" && !(question.arrived && result.outcome === "BUSY")) return result;
    question.arrived = true;
    const wait = Math.max(PAUSE_MS, APART_MS - (Date.now() - sent));
    if (left() <= wait) return { outcome: "NOT_IN_TIME" };
    await pause(wait, signal);
    if (signal.aborted) return result;
  }
}

// What a tab says to this page's other tabs in the same browser. Nothing else is ever said there.
const TABS = "planeon-ask";
const LEFT = "signed out";

function SignedIn({ left }: { readonly left: () => void }) {
  const [failed, setFailed] = useState(false);

  async function signOut(): Promise<void> {
    if ((await post("/signout", {})).outcome === "SIGNED_OUT") left(); else setFailed(true);
  }

  return (
    <div className={styles.person}>
      <p>You are signed in.</p>
      <button type="button" id="sign-out" onClick={() => void signOut()}>Sign out</button>
      {failed && <p role="alert">You could not be signed out. Try again.</p>}
    </div>
  );
}

// Both links after "You are signed out" lead to this page anew and not into a new sign-in, for that would end the one that another tab may have open.
function SignInEnded() {
  return (
    <div className={styles.notice} role="alert">
      <p>{wordsFor("SIGNED_OUT").words}</p>
      <a href="/ask">Sign in</a>
    </div>
  );
}

interface Shown { readonly asked: string; readonly result: Outcome; readonly passages?: readonly Passage[] }

// Puts the words under their answer, unless another question has taken its place meanwhile. Each source needs its own words.
export function withPassages(shown: Shown | null, result: Answered, reply: Passages | Outcome): Shown | null {
  if (shown?.result !== result) return shown;
  const whole = reply.outcome === "PASSAGES" && reply.passages.length === result.sources.length;
  return { ...shown, passages: whole ? reply.passages : result.sources.map(() => ({ state: "NOT_AVAILABLE" })) };
}

// Of a longer passage only the start is shown at first, so that the next source stays in sight.
const LINES = 8;

// Says how much more there is, and opens it.
export function Rest({ lines, whole, turn }: { readonly lines: number; readonly whole: boolean; readonly turn: () => void }) {
  if (lines <= LINES) return null;
  return (
    <>
      {!whole && <p>{LINES} of {lines} lines</p>}
      <button type="button" aria-expanded={whole} onClick={turn}>{whole ? "Show fewer lines" : "Show all lines"}</button>
    </>
  );
}

export function Quote({ text }: { readonly text: string }) {
  const [whole, setWhole] = useState(false);
  const [lines, setLines] = useState(0);
  const box = useRef<HTMLQuoteElement>(null);
  // How many lines a passage has depends on the screen, so they are counted again when its width changes.
  useEffect(() => {
    const quote = box.current!;
    const observer = new ResizeObserver(() => setLines(Math.round(quote.scrollHeight / Number.parseFloat(getComputedStyle(quote).lineHeight))));
    observer.observe(quote);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <blockquote ref={box} className={whole ? undefined : styles.start} style={whole ? undefined : { WebkitLineClamp: LINES }} dir="auto">{text}</blockquote>
      <Rest lines={lines} whole={whole} turn={() => setWhole(!whole)} />
    </>
  );
}

function Words({ passage }: { readonly passage: Passage | undefined }) {
  if (!passage) return <p>Getting the words of this source…</p>;
  if (passage.state === "NOT_AVAILABLE") return <p>The words of this source cannot be shown.</p>;
  return (
    <>
      {passage.state === "SUPERSEDED" && <p className={styles.newer}>A newer version of this document exists.</p>}
      <Quote text={passage.text} />
    </>
  );
}

export function Result({ asked, result, passages, again }: Shown & { readonly again: () => void }) {
  if (result.outcome === "ANSWERED") {
    return (
      <article data-outcome="ANSWERED">
        <h2>{asked}</h2>
        <p className={styles.answer} id="answer">{result.text}</p>
        <h3>{result.sources.length === 1 ? "The answer rests on this source" : "The answer rests on these sources"}</h3>
        <ol className={styles.sources} id="sources">
          {result.sources.map((source, index) => (
            <li key={`${source.sourceId} ${source.passage.start}`} data-source={source.sourceId} data-version={source.documentVersion} data-passage={`${source.passage.start}-${source.passage.end}`} data-words={passages?.[index]?.state ?? "WAITING"}>
              <Words passage={passages?.[index]} />
              <p title={source.passageDigest}>Document {source.sourceId}, version {source.documentVersion.replace(/^sha256:([0-9a-f]{8})[0-9a-f]{56}$/u, "$1")}, bytes {source.passage.start} to {source.passage.end}</p>
            </li>
          ))}
        </ol>
      </article>
    );
  }
  const { words, again: mayRepeat } = wordsFor(result.outcome);
  return (
    <div className={styles.notice} data-outcome={result.outcome}>
      <p>{words}</p>
      {mayRepeat && <button type="button" onClick={again}>Ask again</button>}
      {result.outcome === "SIGNED_OUT" && <a href="/ask">Sign in</a>}
    </div>
  );
}

// "mark" belongs to the sign-in that this page was drawn for.
export function AskForm({ mark }: { readonly mark: string }) {
  const [waiting, setWaiting] = useState(false);
  const [slow, setSlow] = useState(false);
  // Ends the waiting of this page alone; the question itself goes on.
  const wait = useRef<AbortController | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  // This page's sign-in ended by itself: an answer that is shown stays. It never comes back, for a new sign-in draws a new page.
  const [ended, setEnded] = useState(false);
  // The person signed out, here or in another tab: nothing stays.
  const [gone, setGone] = useState(false);
  const tabs = useRef<BroadcastChannel | null>(null);
  // The last question that was sent, while it may still be under way; every other end needs a new key.
  const open = useRef<Question | null>(null);

  function leave(): void {
    wait.current?.abort();
    setGone(true);
    location.assign("/ask?signin=ended");
  }

  useEffect(() => () => wait.current?.abort(), []);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(TABS);
    channel.onmessage = ({ data }) => { if (data === LEFT) leave(); };
    tabs.current = channel;
    return () => channel.close();
  }, []);

  async function ask(text: string): Promise<void> {
    if (waiting) return;
    // Nobody was asked, so neither the question before nor the sign-in is touched.
    const trouble = troubleWith(text);
    if (trouble) return setShown({ asked: text, result: trouble });
    const question = open.current?.text === text ? open.current : { text, key: crypto.randomUUID(), arrived: false };
    const { signal } = wait.current = new AbortController();
    open.current = question;
    setWaiting(true);
    setSlow(false);
    setShown(null);
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    const result = await askUntilItEnds(question, mark, signal);
    clearTimeout(timer);
    if (signal.aborted) return;
    open.current = ["UNAVAILABLE", "NOT_IN_TIME", "BUSY"].includes(result.outcome) ? question : null;
    setShown({ asked: text, result });
    if (result.outcome === "SIGNED_OUT") setEnded(true);
    setWaiting(false);
    // The answer never waits for its sources' words.
    if (result.outcome !== "ANSWERED") return;
    const reply = await post<Passages>("/ask/sources", { task: result.task, mark });
    setShown((now) => withPassages(now, result, reply));
    if (reply.outcome === "SIGNED_OUT") setEnded(true);
  }

  function stopWaiting(): void {
    wait.current?.abort();
    setWaiting(false);
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void ask(String(new FormData(event.currentTarget).get("question") ?? ""));
  }

  if (gone) return null;
  return (
    <>
      {!ended && <SignedIn left={() => { tabs.current?.postMessage(LEFT); leave(); }} />}
      {ended && shown?.result.outcome !== "SIGNED_OUT" && <SignInEnded />}
      <form className={styles.form} data-mark={mark} onSubmit={submit}>
        <label htmlFor="question">Your question</label>
        <textarea id="question" name="question" required aria-describedby="question-help" />
        <p id="question-help">An AI model writes the answer from your organization&apos;s documents. Check it against the source.</p>
        <button className={styles.primary} id="ask" type="submit" disabled={waiting}>Ask</button>
      </form>
      <section aria-live="polite" aria-busy={waiting} id="result">
        {waiting && (
          <div className={styles.notice}>
            <p>Looking for an answer…</p>
            {slow && <p>This can take a few minutes.</p>}
            <button type="button" id="stop" onClick={stopWaiting}>Stop waiting</button>
          </div>
        )}
        {shown && <Result {...shown} again={() => void ask(shown.asked)} />}
      </section>
    </>
  );
}
