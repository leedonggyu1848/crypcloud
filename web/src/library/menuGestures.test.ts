import { expect, vi, test, afterEach } from "vitest";
import { createLongPressController } from "./longPress";
afterEach(() => {
  vi.useRealTimers();
});

test("an extended hold suppresses the click after release, not the next tap", () => {
  vi.useFakeTimers();
  const trigger = vi.fn();
  const gesture = createLongPressController(trigger);
  const point = { x: 10, y: 10 };
  gesture.start(1, point, "file");
  vi.advanceTimersByTime(3000);
  gesture.end(1);
  expect(trigger).toHaveBeenCalledTimes(1);
  expect(gesture.consumeSuppressedClick()).toBe(true);
  expect(gesture.consumeSuppressedClick()).toBe(false);
  gesture.start(2, point, "file");
  vi.advanceTimersByTime(600);
  gesture.end(2);
  gesture.start(3, point, "other file");
  expect(gesture.consumeSuppressedClick()).toBe(false);
});
