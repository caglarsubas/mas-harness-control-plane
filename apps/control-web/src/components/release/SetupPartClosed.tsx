export function SetupPartClosed({ title }: { readonly title: string }) {
  return (
    <main id="main-content" tabIndex={-1}>
      <h1>{title}</h1>
      <p>Not in this release: the guided setup comes with a later release.</p>
      <p><a href="/overview">Back to the overview</a></p>
    </main>
  );
}
