import { notFound } from "next/navigation";

import { StatusNotKnown } from "../../../components/harness-overview/StatusNotKnown";
import { resolveOrganizationProjection } from "../../../lib/harness-status/page-resolution";

export default async function OrganizationOverviewPage({ params }: { readonly params: Promise<{ readonly organizationId: string }> }) {
  const { organizationId } = await params;
  const known = resolveOrganizationProjection(organizationId);
  if (!known) notFound();
  // Not reached while the console knows no organization.
  return <StatusNotKnown title="Organization" lede="" />;
}
