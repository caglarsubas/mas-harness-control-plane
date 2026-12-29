import { SetupPartClosed } from "../../../components/release/SetupPartClosed";
import { SETUP_PART_IN_RELEASE } from "../../../lib/release/setup-part";
import { QuestionnaireCatalogue } from "../QuestionnaireCatalogue";

// Rendered for each request: no shared cache may keep this answer past an upgrade.
export const dynamic = "force-dynamic";

export default function QuestionnairesPage() {
  if (!SETUP_PART_IN_RELEASE) return <SetupPartClosed title="Guided setup" />;
  return <QuestionnaireCatalogue />;
}
