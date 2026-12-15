const DISPOSABLE_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;

export function disposableOrigin(origin = process.env.E2E_ORIGIN): string {
  if (!origin || !DISPOSABLE_ORIGIN.test(origin))
    throw Error("Use disposable localhost");
  return origin;
}
