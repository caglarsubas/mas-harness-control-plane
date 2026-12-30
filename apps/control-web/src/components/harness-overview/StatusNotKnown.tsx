import { planeDefinition, PLANES, type HarnessDefinition, type PlaneDefinition } from "../../lib/harness-status/taxonomy";
import styles from "./overview.module.css";

interface StatusNotKnownProps {
  readonly title: string;
  readonly lede: string;
  readonly planes?: readonly PlaneDefinition[];
  readonly harness?: HarnessDefinition;
}

function NotKnown({ name }: { readonly name: string }) {
  return <strong data-object={name} data-state="NOT_KNOWN">Not known</strong>;
}

// Shown for as long as no real status has reached this console. It takes names only, so it cannot show a state.
export function StatusNotKnown({ title, lede, planes = [], harness }: StatusNotKnownProps) {
  const whole = planes.length === PLANES.length;
  const parent = harness && planeDefinition(harness.planeId);
  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <a className={styles.brand} href="/overview">Planeon <span>Harness control</span></a>
      </header>
      <main className={styles.main} id="main-content" tabIndex={-1}>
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
            <p>This console has not received a status from the operator. Not known says nothing good or bad about a harness.</p>
          </div>
          {harness && <dl><div><dt>Status</dt><dd><NotKnown name={harness.name} /></dd></div></dl>}
        </section>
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
      </main>
    </div>
  );
}
