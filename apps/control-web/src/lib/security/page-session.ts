import { ControlError, type TenantContext } from "../foundation/contracts";
import type { RequestAuthenticator } from "../questionnaire/runtime";

export interface PageHeaderList {
  get(name: string): string | null;
}

// Builds a never-fetched Request from the incoming cookie header only and asks the existing authenticator (mutation false).
export function pageSessionContext(authenticator: RequestAuthenticator, headerList: PageHeaderList, nowEpoch: number): TenantContext | null {
  const cookie = headerList.get("cookie");
  if (!cookie) return null;
  const request = new Request("https://control.invalid/", { headers: { cookie } });
  try {
    return authenticator.authenticate(request, false, nowEpoch);
  } catch (error) {
    if (error instanceof ControlError) return null;
    throw error;
  }
}
