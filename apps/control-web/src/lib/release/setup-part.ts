import { randomUUID } from "node:crypto";

import { boundedError } from "../foundation/contracts";
import { secureJsonResponse } from "../security/http";

// The guided setup (questionnaires, demands, profiles, bundles, approvals, operations) is not in the first release.
// Source, never a setting: nobody can open it in a running release.
// Opening it here opens the pages and routes only. Fixed texts then need a change too, in app/operations/page.tsx,
// app/approvals/page.tsx, and components/harness-overview/: OverviewPage.tsx, render-document.ts, and DetailPages.tsx
// (NOT_IN_CONSOLE). The links to the setup part that left the last three and OperatorPortfolio.tsx come back by hand.
export const SETUP_PART_IN_RELEASE: boolean = false;

// Wraps a setup route's whole body, so a closed route reads no session, id or body and answers every caller alike.
export function setupRoute(handler: () => Promise<Response>, open: boolean = SETUP_PART_IN_RELEASE): Promise<Response> {
  if (open) return handler();
  return Promise.resolve(secureJsonResponse(404, boundedError("NOT_IN_THIS_RELEASE", randomUUID())));
}
