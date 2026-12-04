import { ControlError, type TenantContext } from "../foundation/contracts";
import type { QuestionnaireRuntime } from "./runtime";

// True only if the tenant's session exists and its admitted pack holds the stage; any refusal gives false.
export function resolveQuestionnaireStage(runtime: QuestionnaireRuntime, context: TenantContext, sessionId: string, stageId: string): boolean {
  try {
    const session = runtime.sessions.read(context, sessionId).body;
    const pack = runtime.packs.require(session.packId, session.packVersion);
    return pack.stages.some((stage) => stage.id === stageId);
  } catch (error) {
    if (error instanceof ControlError) return false;
    throw error;
  }
}
