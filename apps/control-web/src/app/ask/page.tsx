import { headers } from "next/headers";

import { AskPanel } from "../../components/ask/AskPanel";
import { askPageState } from "../../lib/ask/page-state";
import { findSession } from "../../lib/ask/session";

export const dynamic = "force-dynamic";

export default async function AskPage({ searchParams }: { readonly searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { signin } = await searchParams;
  const cookie = (await headers()).get("cookie");
  return <AskPanel state={askPageState(cookie)} mark={findSession(cookie)?.mark} signin={typeof signin === "string" ? signin : undefined} />;
}
