import { notFound } from "next/navigation";

import { Guarded } from "../../../components/console/Guarded";
import { StatusNotKnown } from "../../../components/harness-overview/StatusNotKnown";
import { viewFor, type Query } from "../../../lib/console/view";
import { resolveHarnessProjection } from "../../../lib/harness-status/page-resolution";

export default async function HarnessPage({ params, searchParams }: { readonly params: Promise<{ readonly harnessId: string }>; readonly searchParams: Query }) {
  const { harnessId } = await params;
  const known = resolveHarnessProjection(harnessId);
  if (!known) notFound();
  const { id, name, purpose } = known.definition;
  return (
    <Guarded view={await viewFor(searchParams)} title={name} to={`/harnesses/${id}`}>
      <StatusNotKnown title={name} lede={purpose} harness={known.definition} />
    </Guarded>
  );
}
