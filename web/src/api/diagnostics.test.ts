import { expect, test, vi } from "vitest";
import {
  configureDiagnostics,
  consentToDiagnostics,
  report,
} from "./diagnostics";
import { setCsrf } from "./http";

test("reports require both opt-ins and cannot trigger logout or recursive reporting", async () => {
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window", { dispatchEvent });
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  setCsrf("csrf", "member");
  consentToDiagnostics(true);
  configureDiagnostics(true);
  report("RENDER");
  expect(fetcher).not.toHaveBeenCalled();
  consentToDiagnostics(true);
  report("VERIFY_PART");
  report("RENDER");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(
    "/api/telemetry",
    expect.objectContaining({
      body: JSON.stringify({ v: 1, site: "VERIFY_PART" }),
      method: "POST",
    }),
  );
  expect(dispatchEvent).not.toHaveBeenCalled();
  configureDiagnostics(false);
  expect(consentToDiagnostics()).toBe(false);
  setCsrf("");
  vi.unstubAllGlobals();
});
