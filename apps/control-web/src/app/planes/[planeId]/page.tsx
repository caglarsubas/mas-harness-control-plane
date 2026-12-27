import { notFound } from "next/navigation";

import { StatusNotKnown } from "../../../components/harness-overview/StatusNotKnown";
import { resolvePlaneProjection } from "../../../lib/harness-status/page-resolution";

export default async function PlanePage({ params }: { readonly params: Promise<{ readonly planeId: string }> }) {
  const { planeId } = await params;
  const known = resolvePlaneProjection(planeId);
  if (!known) notFound();
  return <StatusNotKnown title={known.definition.name} lede={known.definition.description} planes={[known.definition]} />;
}
