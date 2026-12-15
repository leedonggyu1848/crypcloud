import { activeAccount } from "./http";
import { stepOf, type Step } from "./failureStep";
import { reportFailure, type ReportSite } from "./generated/client";

let allowed = false;
let consentingAccount = "";
let last = -Infinity;

export function configureDiagnostics(enabled: boolean) {
  allowed = enabled;
  if (!enabled || consentingAccount !== activeAccount()) consentingAccount = "";
}

export function diagnosticsEnabled() {
  return allowed;
}

export function consentToDiagnostics(value?: boolean) {
  if (value !== undefined)
    consentingAccount = allowed && value ? activeAccount() : "";
  return !!consentingAccount && consentingAccount === activeAccount();
}

function send(body: Parameters<typeof reportFailure>[0]) {
  if (!consentToDiagnostics() || performance.now() - last < 6000) return;
  last = performance.now();
  void deliver(body).catch(() => undefined);
}

async function deliver(body: Parameters<typeof reportFailure>[0]) {
  await reportFailure(body, {
    signal: AbortSignal.timeout(3000),
    referrerPolicy: "no-referrer",
  });
}

export function report(site: ReportSite) {
  send({ v: 1, site });
}

const reported = new WeakSet<Error>();

export function failed(
  error: unknown,
  fallback?: Step,
  signal?: AbortSignal,
  first?: Step,
) {
  if (signal?.aborted) return;
  const site = stepOf(error) ?? fallback;
  if (!site) return;
  if (error instanceof Error) {
    if (error.name === "AbortError" || reported.has(error)) return;
    reported.add(error);
  }
  send({ v: 2, first: first ?? site, site });
}

export function recovered(first: Step) {
  send({ v: 2, first, site: "FFMPEG_RECOVERED" });
}
