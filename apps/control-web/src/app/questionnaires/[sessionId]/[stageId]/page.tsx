import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { resolveQuestionnaireStage } from "../../../../lib/questionnaire/page-resolution";
import { routeQuestionnaireRuntime } from "../../../../lib/questionnaire/runtime";
import { pageSessionContext } from "../../../../lib/security/page-session";
import { QuestionnaireJourney } from "./QuestionnaireJourney";

export default async function QuestionnaireStagePage({
  params,
}: {
  readonly params: Promise<{ readonly sessionId: string; readonly stageId: string }>;
}) {
  const { sessionId, stageId } = await params;
  const runtime = routeQuestionnaireRuntime;
  const context = pageSessionContext(runtime.authenticator, await headers(), runtime.nowEpoch());
  if (!context || !resolveQuestionnaireStage(runtime, context, sessionId, stageId)) notFound();
  return <QuestionnaireJourney sessionId={sessionId} stageId={stageId} />;
}
