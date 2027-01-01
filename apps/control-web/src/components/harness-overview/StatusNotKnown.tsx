import type { ReactNode } from "react";

import { planeDefinition, PLANES, type HarnessDefinition, type PlaneDefinition } from "../../lib/harness-status/taxonomy";
import { SignedInPage } from "../ask/SignedIn";
import styles from "./overview.module.css";

interface StatusNotKnownProps {
  readonly title: string;
  readonly lede: string;
  readonly planes?: readonly PlaneDefinition[];
  readonly harness?: HarnessDefinition;
  /** What the console knows about the installation itself. */
  readonly children?: ReactNode;
}

function NotKnown({ name }: { readonly name: string }) {
  return <strong data-object={name} data-state="NOT_KNOWN">Not known</strong>;
}

// Planes and harnesses for a signed-in person. It takes their names only, so it cannot show a state of one.
export function StatusNotKnown({ title, lede, planes = [], harness, children }: StatusNotKnownProps) {
  const whole = planes.length === PLANES.length;
  const parent = harness && planeDefinition(harness.planeId);
  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="/overview">Planeon <span>Harness control</span></a>
        <nav aria-label="Pages"><a href="/ask">Ask your documents</a></nav>
      </header>
      <main className={styles.main} id="main-content" tabIndex={-1}>
        <SignedInPage>
          {!whole && (
            <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
              <a href="/overview">Overview</a>
              {parent && <span><a href={`/planes/${parent.id}`}>{parent.name}</a></span>}
              <span aria-current="page">{title}</span>
            </nav>
          )}
          <section className={styles.detailHero}>
            <div>
              <h1>{title}</h1>
              <p>{lede}</p>
              <p>No program reports a state for a harness, so none is known. Not known says nothing good or bad about a harness.</p>
            </div>
            {harness && <dl><div><dt>Status</dt><dd><NotKnown name={harness.name} /></dd></div></dl>}
          </section>
          {children}
          {planes.length > 0 && (
            <section aria-labelledby="not-known-list">
              <div className={styles.mapHeading}><h2 id="not-known-list">{whole ? "Planes and harnesses" : "Harnesses in this plane"}</h2></div>
              <div className={styles.planeList}>
                {planes.map((plane) => (
                  <section key={plane.id}>
                    <header>
                      <h3>{whole ? <a href={`/planes/${plane.id}`}>{plane.name}</a> : plane.name}</h3>
                      <NotKnown name={plane.name} />
                    </header>
                    <ul>
                      {plane.harnesses.map((item) => (
                        <li key={item.id}>
                          <a href={`/harnesses/${item.id}`}>
                            <span className={styles.harnessNumber} aria-hidden="true">{item.number}</span>
                            <span><b>{item.name}</b><small>{item.purpose}</small></span>
                            <NotKnown name={item.name} />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </section>
          )}
        </SignedInPage>
      </main>
    </div>
  );
}
