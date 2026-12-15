import { mark } from "./failureStep";
import { expect, test, vi } from "vitest";
import {
  configureDiagnostics,
  consentToDiagnostics,
  report,
  failed,
  recovered,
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
      referrerPolicy: "no-referrer",
      headers: new Headers({
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": "csrf",
      }),
    }),
  );
  expect(dispatchEvent).not.toHaveBeenCalled();
  setCsrf("another-token", "another-account");
  configureDiagnostics(true);
  expect(consentToDiagnostics()).toBe(false);
  configureDiagnostics(false);
  expect(consentToDiagnostics()).toBe(false);
  setCsrf("");
  vi.unstubAllGlobals();
});

test("one fixed summary survives nested errors, rate limits, withdrawal, cancellation and failed delivery", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(1e9);
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockRejectedValue(TypeError("offline"));
  vi.stubGlobal("fetch", fetcher);
  setCsrf("token", "member");
  configureDiagnostics(true);
  recovered("AAC_UNSUPPORTED");
  consentToDiagnostics(true);
  failed(new DOMException("private", "AbortError"), "PLAYBACK");
  failed(Error("private"), "PUBLISH", AbortSignal.abort());
  expect(fetcher).not.toHaveBeenCalled();
  const inner = mark(Error("filename /?id=private"), "VERIFY_PART");
  const error = mark(Error("private stack", { cause: inner }), "SEGMENT_LOAD");
  failed(error, "PLAYBACK");
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/telemetry",
    expect.objectContaining({
      body: JSON.stringify({ v: 2, first: "VERIFY_PART", site: "VERIFY_PART" }),
    }),
  );
  now.mockReturnValue(1e9 + 6000);
  failed(error, "PLAYBACK");
  consentToDiagnostics(false);
  recovered("AVC_UNSUPPORTED");
  expect(fetcher).toHaveBeenCalledTimes(1);
  consentToDiagnostics(true);
  recovered("AAC_UNSUPPORTED");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fetcher).toHaveBeenCalledTimes(2);
  configureDiagnostics(false);
  setCsrf("");
});
