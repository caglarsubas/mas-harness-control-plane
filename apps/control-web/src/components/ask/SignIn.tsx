import styles from "./ask.module.css";

const TROUBLE: Readonly<Record<string, string>> = Object.freeze({
  refused: "You could not be signed in.",
  unavailable: "Signing in does not work right now. Try again in a few minutes.",
  busy: "Too many of your questions are still open. Sign in again when they have ended.",
});

// After every sign-out, also one that went through the sign-in service: nobody here can see what that service did.
const LEFT: Readonly<Record<string, string>> = Object.freeze({
  ended: "You are signed out here. This page cannot see whether the sign-in service still knows you: it may sign you in again without a password.",
});

const wordsOf = (all: Readonly<Record<string, string>>, word: string | undefined): string | undefined => word !== undefined && Object.hasOwn(all, word) ? all[word] : undefined;

export function SignIn({ signin, to, purpose }: { readonly signin?: string; readonly to: string; readonly purpose: string }) {
  const [trouble, left] = [wordsOf(TROUBLE, signin), wordsOf(LEFT, signin)];
  return (
    <>
      {trouble && <p className={styles.notice} role="alert">{trouble}</p>}
      {left && <p className={styles.notice} role="status">{left}</p>}
      <p>{purpose}</p>
      {/* A plain link: the sign-in leaves this site, so no prefetch may start one. */}
      <a className={styles.primary} id="sign-in" href={to === "/ask" ? "/signin" : `/signin?to=${to}`}>Sign in</a>
    </>
  );
}

export function StillSignedIn({ signin }: { readonly signin?: string }) {
  return wordsOf(TROUBLE, signin) ? <p className={styles.notice} role="alert">A sign-in here did not work. You are signed in all the same.</p> : null;
}
