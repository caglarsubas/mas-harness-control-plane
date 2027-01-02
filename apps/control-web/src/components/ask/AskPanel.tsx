import type { AskPageState } from "../../lib/ask/page-state";
import { AskForm } from "./AskForm";
import styles from "./ask.module.css";
import { SignIn, StillSignedIn } from "./SignIn";

export function AskPanel({ state, mark = "", signin }: { readonly state: AskPageState; readonly mark?: string; readonly signin?: string }) {
  return (
    <div className={styles.shell}>
      <main className={styles.main} id="main-content" tabIndex={-1}>
        <h1>Ask your documents</h1>
        {state === "NOT_SET_UP" && <p>This page is not set up yet. Your administrator can do that.</p>}
        {state === "SIGNED_OUT" && <SignIn signin={signin} to="/ask" purpose="Sign in to ask a question about your organization's documents." />}
        {state === "SIGNED_IN" && (
          <>
            <StillSignedIn signin={signin} />
            <AskForm mark={mark} />
          </>
        )}
      </main>
    </div>
  );
}
