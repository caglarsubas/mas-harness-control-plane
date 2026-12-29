import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { SetupPartClosed } from "../../../../components/release/SetupPartClosed";
import { resolveQuestionnaireStage } from "../../../../lib/questionnaire/page-resolution";
import { routeQuestionnaireRuntime } from "../../../../lib/questionnaire/runtime";
import { SETUP_PART_IN_RELEASE } from "../../../../lib/release/setup-part";
import { pageSessionContext } from "../../../../lib/security/page-session";
import { QuestionnaireJourney } from "./QuestionnaireJourney";

export default async function QuestionnaireStagePage(props: {
  readonly params: Promise<{ readonly sessionId: string; readonly stageId: string }>;
}) {
  if (!SETUP_PART_IN_RELEASE) return <SetupPartClosed title="Guided setup" />;
  const { sessionId, stageId } = await props.params;
  const runtime = routeQuestionnaireRuntime;
  const context = pageSessionContext(runtime.authenticator, await headers(), runtime.nowEpoch());
  if (!context || !resolveQuestionnaireStage(runtime, context, sessionId, stageId)) notFound();
  return <QuestionnaireJourney sessionId={sessionId} stageId={stageId} />;
}
