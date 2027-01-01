import type { ReactNode } from "react";

import type { View } from "../../lib/console/view";
import styles from "../ask/ask.module.css";
import { SignIn } from "../ask/SignIn";
import { SignedInPage } from "../ask/SignedIn";

const WHY = Object.freeze({
  NOT_ALLOWED: "You may not see this. Your bank decides who may.",
  NOT_KNOWN: "This console cannot ask right now whether you may see this. So it shows nothing, and says neither yes nor no. Try again in a few minutes.",
});

/** Shows a status page to those who may see it, and to everybody else one plain sentence. "to" is this page's own address. */
export function Guarded({ view, title, to, children }: { readonly view: View; readonly title: string; readonly to: string; readonly children: ReactNode }) {
  if (view.state === "ALLOWED") return children;
  return (
    <div className={styles.shell}>
      <main className={styles.main} id="main-content" tabIndex={-1} data-view={view.state}>
        <h1>{title}</h1>
        {view.state === "NOT_SET_UP" && <p>This page is not set up yet. Your administrator can do that.</p>}
        {view.state === "SIGNED_OUT" && <SignIn signin={view.signin} to={to} purpose="Sign in to see the state of this installation." />}
        {(view.state === "NOT_ALLOWED" || view.state === "NOT_KNOWN") && (
          <SignedInPage>
            <p className={styles.notice} role="status">{WHY[view.state]}</p>
            <p><a href="/ask">Ask your documents</a></p>
          </SignedInPage>
        )}
      </main>
    </div>
  );
}
