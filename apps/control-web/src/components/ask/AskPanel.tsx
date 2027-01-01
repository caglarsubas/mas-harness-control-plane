import type { AskPageState } from "../../lib/ask/page-state";
import { AskForm } from "./AskForm";
import styles from "./ask.module.css";

const SIGN_IN_WORDS: Readonly<Record<string, string>> = Object.freeze({
  refused: "You could not be signed in.",
  unavailable: "Signing in does not work right now. Try again in a few minutes.",
  busy: "Too many of your questions are still open. Sign in again when they have ended.",
});

const ENDED_WORDS = "You are signed out here, but the sign-in service may sign you in again without a password.";

export function AskPanel({ state, mark = "", signin }: { readonly state: AskPageState; readonly mark?: string; readonly signin?: string }) {
  const trouble = signin !== undefined && Object.hasOwn(SIGN_IN_WORDS, signin) ? SIGN_IN_WORDS[signin] : undefined;
  return (
    <div className={styles.shell}>
      <main className={styles.main} id="main-content" tabIndex={-1}>
        <h1>Ask your documents</h1>
        {state === "NOT_SET_UP" && <p>This page is not set up yet. Your administrator can do that.</p>}
        {state === "SIGNED_OUT" && (
          <>
            {trouble && <p className={styles.notice} role="alert">{trouble}</p>}
            {signin === "ended" && <p className={styles.notice} role="status">{ENDED_WORDS}</p>}
            <p>Sign in to ask a question about your organization&apos;s documents.</p>
            {/* A plain link: the sign-in leaves this site, so no prefetch may start one. */}
            <a className={styles.primary} id="sign-in" href="/signin">Sign in</a>
          </>
        )}
        {state === "SIGNED_IN" && (
          <>
            {trouble && <p className={styles.notice} role="alert">A sign-in here did not work. You are signed in all the same.</p>}
            <AskForm mark={mark} />
          </>
        )}
      </main>
    </div>
  );
}
