import { expect, it, vi } from "vitest";
import { trackVideo } from "./videoProgress";

it("interleaved video callbacks preserve both original and quality progress", () => {
  const report = vi.fn();
  const observe = vi.fn();
  const video = trackVideo(
    { file: new File([], "clip.mp4"), secure: true, status: "pending" },
    [360, 720],
    report,
    observe,
  );
  video.upload(0.2);
  video.process(0.4);
  video.upload(0.6);
  expect(report).toHaveBeenLastCalledWith(0.5);
  video.publish();
  video.process(0.7, [360]);
  expect(observe).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: "clip.mp4",
      original: 1,
      published: true,
      processed: 0.7,
      completed: [360],
    }),
  );
  expect(report).toHaveBeenLastCalledWith(0.85);
});
