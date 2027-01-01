import { findSession } from "./session";
import { askSettings } from "./settings";

export type AskPageState = "NOT_SET_UP" | "SIGNED_OUT" | "SIGNED_IN";

export function askPageState(cookieHeader: string | null): AskPageState {
  if (!askSettings()) return "NOT_SET_UP";
  return findSession(cookieHeader) ? "SIGNED_IN" : "SIGNED_OUT";
}
