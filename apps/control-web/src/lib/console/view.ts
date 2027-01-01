import { headers } from "next/headers";

import { endToken, findSession } from "../ask/session";
import { askSettings } from "../ask/settings";
import { askAccess, type Counts, type Loaded, type Unknown } from "./access";
import { lastLook, lookingSince, type Seen } from "./looking";
import type { Installed } from "./programs";

export interface Installation {
  readonly now: number;
  /** When this console began to look, or null when the installation has not named its programs. */
  readonly since: number | null;
  readonly programs: readonly (Pick<Installed, "name" | "version" | "sourceCommit"> & { readonly seen: Seen | null })[];
  readonly counts: Counts | Unknown;
  readonly documents: Loaded | Unknown;
}

/** "signin" is the word that a sign-in or sign-out leaves in the address. */
export type View = { readonly signin?: string } & ({ readonly state: "ALLOWED"; readonly installation: Installation } | { readonly state: "NOT_SET_UP" | "SIGNED_OUT" | "NOT_ALLOWED" | "NOT_KNOWN" });

export type Query = Promise<Readonly<Record<string, string | string[] | undefined>>>;

// What one person sees of the status pages, decided for this one page view and kept nowhere.
export async function viewFor(query: Query): Promise<View> {
  const { signin: word } = await query;
  const signin = typeof word === "string" ? word : undefined;
  const settings = askSettings();
  if (!settings) return { state: "NOT_SET_UP" };
  const cookie = (await headers()).get("cookie");
  const session = findSession(cookie);
  if (!session) return { state: "SIGNED_OUT", signin };
  const access = await askAccess(settings, session);
  if (access.state === "SIGNED_OUT") endToken(cookie);
  if (access.state !== "ALLOWED") return { state: access.state, signin };
  const now = Date.now();
  return {
    state: "ALLOWED", signin,
    installation: {
      now, since: lookingSince(), counts: access.counts, documents: access.documents,
      programs: settings.programs.map(({ name, version, sourceCommit }) => ({ name, version, sourceCommit, seen: lastLook(name, now) })),
    },
  };
}
