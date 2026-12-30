import { notFound } from "next/navigation";

import { StatusNotKnown } from "../../../components/harness-overview/StatusNotKnown";
import { resolveHarnessProjection } from "../../../lib/harness-status/page-resolution";

export default async function HarnessPage({ params }: { readonly params: Promise<{ readonly harnessId: string }> }) {
  const { harnessId } = await params;
  const known = resolveHarnessProjection(harnessId);
  if (!known) notFound();
  return <StatusNotKnown title={known.definition.name} lede={known.definition.purpose} harness={known.definition} />;
}
