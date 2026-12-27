"use client";

import styles from "./overview.module.css";

export function StatusError({ reset }: { readonly reset: () => void }) {
  return <main className={styles.empty} id="main-content" tabIndex={-1}><h1>This page could not be opened.</h1><p>This says nothing good or bad about a harness. You can try again.</p><button type="button" onClick={reset}>Try again</button></main>;
}

export function StatusLoading({ label = "Loading the overview" }: { readonly label?: string }) {
  return <main className={styles.loading} id="main-content" tabIndex={-1} aria-live="polite" aria-busy="true"><h1>{label}</h1><div className={styles.loadingBar} aria-hidden="true" /></main>;
}
