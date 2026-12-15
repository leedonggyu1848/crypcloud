import { expect, test, vi } from "vitest";
import { thumbnail } from "./thumbnail";

test.each([
  "image/png",
  "image/webp",
  "image/jpeg",
  "image/avif",
  "image/gif",
  "video/ogg",
])("start thumbnail decoding for %s without an extension", async (type) => {
  const file = new File([], "file", { type });
  const stop = Error("stop before browser decoding");
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    throw stop;
  });
  await expect(
    thumbnail(file, "id", new AbortController().signal),
  ).rejects.toBe(stop);
});

test.each([
  ["clip.mp4", ""],
  ["clip.ogv", "application/octet-stream"],
  ["clip", "Video/mp4"],
  ["picture.png", ""],
  ["picture.png", "Image/PNG"],
  ["picture.svg", "image/svg+xml"],
])("skip thumbnail decoding for %s (%s)", async (name, mime) => {
  const file = new File([], name);
  vi.spyOn(file, "type", "get").mockReturnValue(mime);
  const create = vi.spyOn(URL, "createObjectURL");
  await thumbnail(file, "id", new AbortController().signal);
  expect(create).not.toHaveBeenCalled();
});
