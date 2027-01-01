export interface Source {
  readonly sourceId: string;
  readonly documentVersion: string;
  /** Bytes of the document's file, the end not included. */
  readonly passage: { readonly start: number; readonly end: number };
  readonly passageDigest: string;
}

/** What a source says, in the document's own words: only ever shown as plain text. NOT_AVAILABLE has no cause. */
export type Passage = { readonly state: "CURRENT" | "SUPERSEDED"; readonly text: string } | { readonly state: "NOT_AVAILABLE" };
export interface Passages { readonly outcome: "PASSAGES"; readonly passages: readonly Passage[] }

/** "task" is the question's id at the gateway, by which the page asks for the sources' words. */
export interface Answered { readonly outcome: "ANSWERED"; readonly text: string; readonly sources: readonly Source[]; readonly task: string }

export type Outcome =
  | Answered
  | { readonly outcome: OtherOutcome };

export type OtherOutcome = "REFUSED" | "NO_ANSWER" | "WITHHELD" | "EXPIRED" | "TEXT_REFUSED" | "TRY_LATER" | "BUSY" | "NOT_ANSWERED" | "SOURCES_UNCLEAR" | "NOT_IN_TIME" | "NOT_READ" | "UNAVAILABLE" | "SIGNED_OUT" | "INVALID" | "NOT_TEXT" | "TOO_LONG" | "NOT_FROM_PAGE";

// Unicode code points, in every script alike, so at most 8,000 bytes. The gateway, the task service and the knowledge service count the same way.
const MOST_CHARACTERS = 2_000;
// NUL, and half of a pair of surrogates: no service takes them. Nothing else is refused by its signs.
const NOT_TEXT = /[\0\p{Surrogate}]/u;

// What is wrong with a question before it is sent, or null. The page and its server ask the same.
export function troubleWith(text: string): { readonly outcome: "INVALID" | "NOT_TEXT" | "TOO_LONG" } | null {
  if (!text.trim()) return { outcome: "INVALID" };
  if (NOT_TEXT.test(text)) return { outcome: "NOT_TEXT" };
  return [...text].length > MOST_CHARACTERS ? { outcome: "TOO_LONG" } : null;
}

// "again" shows the button.
const WORDS: Readonly<Record<OtherOutcome, { readonly words: string; readonly again: boolean }>> = Object.freeze({
  REFUSED: { words: "You may not ask this. Your administrator decides who may.", again: false },
  NO_ANSWER: { words: "No answer with a source was found in the documents.", again: false },
  WITHHELD: { words: "This answer cannot be shown. You can ask again.", again: true },
  // Its time is over, or the gateway could not write its record of it: the frame is the same.
  EXPIRED: { words: "This answer is not available. You can ask again.", again: true },
  TEXT_REFUSED: { words: "This question was not accepted. Try other or fewer words.", again: false },
  TRY_LATER: { words: "There is no answer right now. You can ask again.", again: true },
  // Too many calls at once. The page itself waits and asks again if the question arrived before.
  BUSY: { words: "There is no answer right now. You can ask again.", again: true },
  NOT_ANSWERED: { words: "This question could not be answered.", again: false },
  SOURCES_UNCLEAR: { words: "An answer is not shown, because its sources are not clear. Try other words.", again: false },
  NOT_IN_TIME: { words: "Your question arrived, but no answer has come back yet. You can ask again.", again: true },
  // The gateway stopped looking for the result. An answer may exist, so the words do not say that there is none.
  NOT_READ: { words: "Your question arrived, but its result could not be read in time. You can ask again.", again: true },
  UNAVAILABLE: { words: "The answer service cannot be reached right now. You can ask again.", again: true },
  SIGNED_OUT: { words: "You are signed out. Sign in again to ask.", again: false },
  INVALID: { words: "Write a question first.", again: false },
  NOT_TEXT: { words: "This question holds a sign that cannot be read. Write it again.", again: false },
  TOO_LONG: { words: "This question is too long. Make it shorter.", again: false },
  NOT_FROM_PAGE: { words: "This question did not come from this page. Open the page again.", again: false },
});

export function wordsFor(outcome: OtherOutcome): { readonly words: string; readonly again: boolean } {
  return WORDS[outcome];
}
