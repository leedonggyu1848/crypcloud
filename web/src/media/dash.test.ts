import { expect, test, vi } from "vitest";
import { buildDash } from "./dash";

const source = crypto.randomUUID();
const a = crypto.randomUUID();
const b = crypto.randomUUID();
const salt = btoa("s".repeat(32));
const digest = "ab".repeat(32);
function copy(id: string, durations = [4.000001, 5, 0.000001]) {
  return {
    manifest: { source, id, salt, durations },
    digests: Array<string>(durations.length + 1).fill(digest),
    codecs: "avc1.640028,mp4a.40.2",
    bandwidth: 2_000_000,
  };
}

test("keep legacy muxed VOD boundaries exact and metadata private", async () => {
  const ids = [a];
  const { mpd, resolve } = await buildDash(source, ids, async (id) => copy(id));
  ids[0] = b;
  expect(mpd).toContain(
    'type="static" mediaPresentationDuration="PT9.000002S"',
  );
  expect(mpd).toContain('timescale="1000000" startNumber="1"');
  expect(mpd).toContain(
    '<S t="0" d="4000001"/><S t="4000001" d="5000000"/><S t="9000001" d="1"/>',
  );
  expect(mpd).toContain(
    '<Representation id="0" bandwidth="2000000" codecs="avc1.640028,mp4a.40.2"/>',
  );
  for (const secret of [a, source, salt, digest, "http", "/api/"])
    expect(mpd).not.toContain(secret);
  expect(resolve("crypcloud://local/0/3.m4s")).toEqual({ id: a, index: 3 });
});

test("one aligned timeline routes init and media to each authenticated copy", async () => {
  const { mpd, resolve } = await buildDash(source, [a, b], async (id) =>
    id === a
      ? copy(a)
      : { ...copy(b), codecs: "avc1.4d401f,mp4a.40.2", bandwidth: 900000 },
  );
  expect(mpd.match(/<SegmentTimeline>/g)).toHaveLength(1);
  await expect(
    buildDash(source, [a, b], async (id) =>
      id === a ? copy(a) : { ...copy(b), codecs: "avc1.4d401f" },
    ),
  ).rejects.toThrow();
  expect(mpd).toContain('<Representation id="1" bandwidth="900000"');
  for (const [slot, id] of [a, b].entries()) {
    for (const index of [0, 1, 2, 3]) {
      const attribute = index ? /media="([^"]+)"/ : /initialization="([^"]+)"/;
      const url = attribute
        .exec(mpd)![1]!
        .replace("$RepresentationID$", String(slot))
        .replace("$Number$", String(index));
      expect(resolve(url)).toEqual({ id, index });
    }
  }
});

test("reject alternate references and out-of-range parts", async () => {
  const { resolve } = await buildDash(source, [a], async (id) => copy(id));
  for (const path of [
    "1/0",
    "00/1",
    "0/01",
    "0/-1",
    "0/4",
    "0/1.1",
    "0/1e0",
    "0/../0/1",
    "0/%31",
    "0/9007199254740993",
  ])
    expect(() => resolve("crypcloud://local/" + path + ".m4s")).toThrow();
  const url = "crypcloud://local/0/1.m4s";
  for (const ref of [
    "https://local/0/1.m4s",
    url + "?x",
    url + "#",
    " " + url,
    url + "\n",
  ])
    expect(() => resolve(ref)).toThrow();
});

test("require authenticated, distinct copies bound to source and all parts", async () => {
  const open = vi.fn(async (id: string) => copy(id));
  for (const ids of [[], [a, a], ["invalid"]])
    await expect(buildDash(source, ids, open)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  await expect(
    buildDash(source, [a, b], async (id) => {
      if (id === b) throw Error("locked");
      return copy(id);
    }),
  ).rejects.toThrow("locked");
  await expect(buildDash(b, [a], open)).rejects.toThrow();
  for (const invalid of [
    copy(b),
    { ...copy(a), digests: [digest] },
    { ...copy(a), digests: [digest, digest, "", digest] },
    { ...copy(a), codecs: 'avc1.123456" x="' },
    { ...copy(a), bandwidth: 0 },
    { ...copy(a), bandwidth: 2 ** 32 },
  ])
    await expect(buildDash(source, [a], async () => invalid)).rejects.toThrow();
});

test("reject drift even with equal totals and fail on unrepresentable durations", async () => {
  for (const values of [
    [4, 5.000001, 0.000001],
    [4.000001, 5],
  ])
    await expect(
      buildDash(source, [a, b], async (id) =>
        id === a ? copy(id) : copy(id, values),
      ),
    ).rejects.toThrow();
  for (const values of [
    [],
    [0],
    [-1],
    [NaN],
    [Infinity],
    [0.0000001],
    [1.0000001],
    [5e9, 5e9],
    Array<number>(20000).fill(1),
  ])
    await expect(
      buildDash(source, [a], async (id) => copy(id, values)),
    ).rejects.toThrow();
  const { mpd } = await buildDash(source, [a], async (id) => ({
    ...copy(id, [1.000001]),
    codecs: "avc1.42E01E",
  }));
  expect(mpd).toContain("PT1.000001S");
});
