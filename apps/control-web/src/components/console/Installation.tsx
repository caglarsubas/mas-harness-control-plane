import type { Seen } from "../../lib/console/looking";
import { PROGRAMS } from "../../lib/console/programs";
import type { Installation as State } from "../../lib/console/view";
import { StillSignedIn } from "../ask/SignIn";
import styles from "./console.module.css";

// The closed words of the programs. A word that is not here is shown as another reason, for nobody has said what it means.
const REASONS: Readonly<Record<string, string>> = Object.freeze({
  STARTING: "it is starting",
  STOPPING: "it is stopping",
  DEPENDENCY_UNAVAILABLE: "it cannot do its work right now",
  DATABASE_UNAVAILABLE: "it cannot reach its database",
  INDEX_UNAVAILABLE: "it cannot reach its index",
  LOAD_AGAIN: "its documents must be loaded again",
  RECORD_NOT_WRITABLE: "it cannot write its record",
  BACKEND_UNAVAILABLE: "it cannot reach the AI model",
});

// The gateway's words for a part of its own answer.
const UNKNOWN: Readonly<Record<string, string>> = Object.freeze({
  RECORD_NOT_WRITABLE: "the gateway cannot write its record right now, so its numbers could be wrong",
  RECORD_NOT_READ: "the gateway could not read its record when it started",
  SOURCE_SERVICE_UNAVAILABLE: "the gateway got no answer from the retrieval-service",
});

const meaning = (words: Readonly<Record<string, string>>, word: string): string => Object.hasOwn(words, word) ? words[word]! : "another reason";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "UTC" });
// With the day only where it is another one. All times are UTC, as the page says.
const full = (time: number): string => `${day.format(time)}, ${clock.format(time)}`;
const at = (time: number, now: number): string => day.format(time) === day.format(now) ? clock.format(time) : full(time);

function words(seen: Seen | null, now: number, since: number): { readonly state: "READY" | "NOT_READY" | "NOT_KNOWN"; readonly name: string; readonly more: string } {
  if (!seen) return { state: "NOT_KNOWN", name: "Not known", more: now >= since && now - since <= 45_000 ? "this console has just begun to look" : "no look from the last 45 seconds, by this console's clock" };
  const times = `each time since ${at(seen.since, now)}, last tried at ${at(seen.at, now)}`;
  if (seen.look.state === "READY") return { state: "READY", name: "Ready", more: times };
  if (seen.look.state === "NOT_READY") return { state: "NOT_READY", name: "Not ready", more: `${meaning(REASONS, seen.look.reason)}; ${times}` };
  return { state: "NOT_KNOWN", name: "Not known", more: `${seen.look.state === "NO_ANSWER" ? "no answer in 2 seconds" : "an answer that nobody agreed on"}; ${times}` };
}

const COUNTED = [["taken", "Taken"], ["answered", "Answered"], ["notAnswered", "Not answered"], ["withheld", "Withheld at the last check"], ["endedOtherwise", "Ended otherwise"], ["noEndSeen", "No end seen"]] as const;

/** What this console really knows. Every fact stands with its source, and what is not known stands with its reason. */
export function Installation({ installation: { now, since, programs, counts, documents }, signin }: { readonly installation: State; readonly signin?: string }) {
  return (
    <section className={styles.installation} aria-labelledby="installation">
      <StillSignedIn signin={signin} />
      <h2 id="installation">This installation</h2>
      <p>As of {full(now)}. All times are UTC. Load the page again for a newer state.</p>

      <h3>Programs, as each program says itself</h3>
      {since === null ? <p data-part="programs" data-state="NOT_KNOWN">Not known: the installation has not named its programs to this console.</p> : (
        <>
          <p>This console asks each program every 15 seconds. It has done so since {at(since, now)}, and knows nothing from before. The versions are those of the release&apos;s list when this console was started.</p>
          <ul className={styles.programs} data-part="programs">
            {programs.map(({ name, version, sourceCommit, seen }) => {
              const said = words(seen, now, since);
              return (
                <li key={name}>
                  <h4>{name}</h4>
                  <p>{PROGRAMS[name]}</p>
                  <p><strong data-program={name} data-state={said.state}>{said.name}</strong>: {said.more}</p>
                  <p>Installed version, by the release&apos;s list: {version ?? "none, only a source"}, source {sourceCommit.slice(0, 8)}</p>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <h3>Loaded documents</h3>
      {"reason" in documents ? <p data-part="documents" data-state="NOT_KNOWN">Not known: {meaning(UNKNOWN, documents.reason)}.</p>
        : documents.newest === null ? <p data-part="documents">No document is loaded, so no question can get an answer.</p>
          : <p data-part="documents">In use for the search: {documents.count}. The newest is version <code>{documents.newest.version.slice(7, 15)}</code>, loaded {at(documents.newest.loadedAt, now)}.</p>}

      <h3>Questions</h3>
      {"reason" in counts ? <p data-part="questions" data-state="NOT_KNOWN">Not known: {meaning(UNKNOWN, counts.reason)}.</p> : (
        <>
          <p>From {full(counts.from)} to {full(counts.to)}, by the gateway&apos;s record. Numbers alone: this console gets no question and no name.</p>
          <dl className={styles.counts} data-part="questions">
            {COUNTED.map(([name, label]) => <div key={name}><dt>{label}</dt><dd data-count={name}>{counts[name]}</dd></div>)}
          </dl>
          <p>Each question that was taken stands in one of the five numbers after it. &quot;Ended otherwise&quot;: the task failed or was stopped, or the answer went out without its text. &quot;No end seen&quot;: the question is still under way, or its end is not in the record, for example because the person signed out or the gateway was stopped hard.</p>
          <p>Refused before a task was made: <strong data-count="refused">{counts.refused}</strong>. That is every such refusal, not only a missing right.</p>
          {counts.unreadLines > 0 && <p>Entries of the gateway&apos;s record left out of these numbers: <strong data-count="unreadLines">{counts.unreadLines}</strong>. They were damaged, or their time lies in the future, for example because the computer&apos;s clock was set back. So a question may be missing above, or stand under &quot;No end seen&quot; although it has ended.</p>}
        </>
      )}

      <h3>What this console cannot know</h3>
      <p>When a program was started, and whether the version that runs is the installed one. How good the answers are. The state of the database, the sign-in service and the policy engine by themselves: each only shows in the program that needs it.</p>
    </section>
  );
}
