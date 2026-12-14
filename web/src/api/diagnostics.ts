import { reportFailure, type ReportSite } from "./generated/client";

let allowed = false;
let consent = false;
let last = -Infinity;

export function configureDiagnostics(enabled: boolean) {
  allowed = enabled;
  if (!enabled) consent = false;
}

export function diagnosticsEnabled() {
  return allowed;
}

export function consentToDiagnostics(value?: boolean) {
  if (value !== undefined) consent = allowed && value;
  return consent;
}

export function report(site: ReportSite) {
  if (!allowed || !consent || performance.now() - last < 6000) return;
  last = performance.now();
  void reportFailure(
    { v: 1, site },
    { signal: AbortSignal.timeout(3000) },
  ).catch(() => undefined);
}
