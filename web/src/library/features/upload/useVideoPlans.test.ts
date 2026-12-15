import { expect, test, vi } from "vitest";
import { makeFile } from "../../menuFixture";
import { isVideoItem } from "../../usePreview";
import { isVideo } from "./useVideoPlans";

test.each([
  ["clip.MP4", "", true, true],
  ["clip.mov", "", true, true],
  ["clip.M4V", "", true, true],
  ["clip.WebM", "", true, true],
  ["clip.mkv", "application/octet-stream", true, true],
  ["clip.mp4.txt", "", false, false],
  ["clip.OGV", "", false, true],
  ["clip.ogv", "video/ogg", true, true],
  ["clip", "video/mp4", true, true],
  ["clip", "Video/MP4", false, true],
  ["clip", "", false, false],
] as const)("%s (%s) video detection", (name, mime, upload, preview) => {
  const file = new File([], name);
  // The File constructor would lowercase the mixed-case test value.
  vi.spyOn(file, "type", "get").mockReturnValue(mime);
  expect(isVideo(file)).toBe(upload);
  expect(isVideoItem(makeFile("stored", { display: name, mime }))).toBe(
    preview,
  );
});
