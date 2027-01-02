// The six programs beside this console, by the names that the installation gives them.
export const PROGRAMS = Object.freeze({
  "experience-gateway": "Takes the questions and asks for the right to each",
  "policy-decision": "Decides who may do what",
  "orchestration-api": "Takes a question as a task",
  "orchestration-worker": "Works on the tasks",
  "retrieval-service": "Finds the passages in the documents",
  "model-service": "Runs the AI model",
} as const);

export type ProgramName = keyof typeof PROGRAMS;
export const PROGRAM_NAMES = Object.freeze(Object.keys(PROGRAMS)) as readonly ProgramName[];

/** What the installation says about a program; the program itself is not asked for it. The version is null where it runs from its source. */
export interface Installed { readonly name: ProgramName; readonly healthAddress: string; readonly version: string | null; readonly sourceCommit: string }
