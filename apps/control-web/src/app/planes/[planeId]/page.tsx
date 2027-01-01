import { notFound } from "next/navigation";

import { Guarded } from "../../../components/console/Guarded";
import { StatusNotKnown } from "../../../components/harness-overview/StatusNotKnown";
import { viewFor, type Query } from "../../../lib/console/view";
import { resolvePlaneProjection } from "../../../lib/harness-status/page-resolution";

export default async function PlanePage({ params, searchParams }: { readonly params: Promise<{ readonly planeId: string }>; readonly searchParams: Query }) {
  const { planeId } = await params;
  const known = resolvePlaneProjection(planeId);
  if (!known) notFound();
  const { id, name, description } = known.definition;
  return (
    <Guarded view={await viewFor(searchParams)} title={name} to={`/planes/${id}`}>
      <StatusNotKnown title={name} lede={description} planes={[known.definition]} />
    </Guarded>
  );
}
