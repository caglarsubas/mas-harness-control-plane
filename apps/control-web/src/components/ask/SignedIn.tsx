"use client";

import { useEffect, useRef, useState } from "react";

import type { Outcome } from "../../lib/ask/outcomes";
import styles from "./ask.module.css";

const WAIT_MS = 130_000;

export function post<Reply extends { readonly outcome: string } = Outcome>(path: string, body: object, signal?: AbortSignal, longest = WAIT_MS): Promise<Reply | Outcome> {
  return new Promise((done) => {
    const request = new XMLHttpRequest();
    const away = () => done({ outcome: "UNAVAILABLE" });
    request.open("POST", path);
    request.setRequestHeader("content-type", "application/json");
    request.responseType = "json";
    request.timeout = Math.min(WAIT_MS, longest);
    request.onload = () => {
      const reply = request.response as Reply | null;
      if (reply && typeof reply.outcome === "string") done(reply); else away();
    };
    request.onerror = away;
    request.ontimeout = away;
    request.onabort = away;
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(JSON.stringify(body));
  });
}

// What a tab says to this console's other tabs in the same browser. Nothing else is ever said there.
const TABS = "planeon-ask";
const LEFT = "signed out";
const ENDED = "/ask?signin=ended";

/** For a page that goes away when its person signs out, in this tab or in another one. "clear" takes from it what is shown. Gives the call for this tab. */
export function useLeaving(clear: () => void): (next?: string) => void {
  const tabs = useRef<BroadcastChannel | null>(null);

  function leave(next = ENDED): void {
    clear();
    location.assign(next);
  }

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(TABS);
    channel.onmessage = ({ data }) => { if (data === LEFT) leave(); };
    tabs.current = channel;
    return () => channel.close();
  }, []);

  return (next) => { tabs.current?.postMessage(LEFT); leave(next); };
}

/** All that stays of a page after a sign-out: the next page may be slow, or never come. */
export function SignedOutHere() {
  return <p className={styles.notice} role="status">You are signed out here.</p>;
}

/** "left" gets the address of the sign-in service's own sign-out, if the bank wants the person to go on there. "trying" hears when a sign-out begins, and when it has failed. */
export function SignedIn({ left, trying }: { readonly left: (next?: string) => void; readonly trying?: (underWay: boolean) => void }) {
  const [failed, setFailed] = useState(false);

  async function signOut(): Promise<void> {
    trying?.(true);
    const reply = await post<{ readonly outcome: "SIGNED_OUT"; readonly next?: string }>("/signout", {});
    if (reply.outcome === "SIGNED_OUT") return left("next" in reply ? reply.next : undefined);
    setFailed(true);
    trying?.(false);
  }

  return (
    <div className={styles.person}>
      <p>You are signed in.</p>
      <button type="button" id="sign-out" onClick={() => void signOut()}>Sign out</button>
      {failed && <p role="alert">You could not be signed out. Try again.</p>}
    </div>
  );
}

/**
 * A page that the server has drawn for a signed-in person. After the sign-out nothing of it stays, however long the next page takes.
 * Out of sight it is emptied, and at the next look the server draws it anew: somebody else may have signed in at this browser meanwhile.
 * Until then nothing stands here, for whether the person is still signed in is what the server is asked.
 */
export function SignedInPage({ children }: { readonly children: React.ReactNode }) {
  const [stands, setStands] = useState<"STATE" | "NOTHING" | "SIGNED_OUT">("STATE");
  const emptied = useRef(false);
  // From the press of the button on: a page that is loaded anew under a sign-out would tell no other tab and go on to nowhere.
  const leaving = useRef(false);
  const left = useLeaving(() => { leaving.current = true; setStands("SIGNED_OUT"); });

  function trying(underWay: boolean): void {
    leaving.current = underWay;
    if (!underWay && emptied.current && document.visibilityState !== "hidden") location.reload();
  }

  useEffect(() => {
    const empty = (): void => { emptied.current = true; setStands((now) => now === "SIGNED_OUT" ? now : "NOTHING"); };
    // Emptied at both turns: a page that was drawn out of sight has seen the second one alone.
    const turned = (): void => { empty(); if (document.visibilityState !== "hidden" && !leaving.current) location.reload(); };
    // The Back button may bring a page that the browser has kept.
    const back = ({ persisted }: PageTransitionEvent): void => { if (persisted) { empty(); location.reload(); } };
    document.addEventListener("visibilitychange", turned);
    window.addEventListener("pageshow", back);
    return () => { document.removeEventListener("visibilitychange", turned); window.removeEventListener("pageshow", back); };
  }, []);

  if (stands === "SIGNED_OUT") return <SignedOutHere />;
  return stands === "NOTHING" ? null : <><SignedIn left={left} trying={trying} />{children}</>;
}
