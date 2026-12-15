import { expect, test } from "vitest";
import { buildDash } from "./dash";
import single from "../../scripts/fixtures/single.mpd?raw";
import aligned from "../../scripts/fixtures/aligned.mpd?raw";

const a = crypto.randomUUID();
const b = crypto.randomUUID();
function copy(id: string, durations = [4.000001, 5, 0.000001]) {
  return {
    id,
    durations,
    codecs: "avc1.640028,mp4a.40.2",
    bandwidth: 2_000_000,
  };
}

test("keep legacy muxed VOD boundaries exact and metadata private", () => {
  const rows = [copy(a)];
  const { mpd, resolve } = buildDash(rows);
  expect(mpd).toBe(single.trim());
  rows[0]!.id = b;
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
  for (const secret of [a, "http", "/api/"]) expect(mpd).not.toContain(secret);
  expect(resolve("crypcloud://local/0/3.m4s")).toEqual({ id: a, index: 3 });
});

test("one aligned timeline routes init and media to each authenticated copy", () => {
  const { mpd, resolve } = buildDash([
    copy(a),
    { ...copy(b), codecs: "avc1.4d401f,mp4a.40.2", bandwidth: 900000 },
  ]);
  expect(mpd.match(/<SegmentTimeline>/g)).toHaveLength(1);
  expect(mpd).toBe(aligned.trim());
  expect(() =>
    buildDash([copy(a), { ...copy(b), codecs: "avc1.4d401f" }]),
  ).toThrow();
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

test("reject alternate references and out-of-range parts", () => {
  const { resolve } = buildDash([copy(a)]);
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

test("allow the base copy and all three qualities, but no extra representation", () => {
  const rows = Array.from({ length: 4 }, () => copy(crypto.randomUUID()));
  expect(buildDash(rows).mpd.match(/<Representation /g)).toHaveLength(4);
  expect(() => buildDash([...rows, copy(crypto.randomUUID())])).toThrow();
});

test("require distinct copies and XML-safe representation fields", () => {
  for (const rows of [
    [],
    [copy(a), copy(a)],
    [copy("invalid")],
    [{ ...copy(a), codecs: 'avc1.123456" x="' }],
    [{ ...copy(a), bandwidth: 0 }],
    [{ ...copy(a), bandwidth: 2 ** 32 }],
  ])
    expect(() => buildDash(rows)).toThrow();
});

test("reject drift even with equal totals and fail on unrepresentable durations", () => {
  for (const values of [
    [4, 5.000001, 0.000001],
    [4.000001, 5],
  ])
    expect(() => buildDash([copy(a), copy(b, values)])).toThrow();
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
    expect(() => buildDash([copy(a, values)])).toThrow();
  const singleSegment = buildDash([
    { ...copy(a, [1.000001]), codecs: "avc1.42E01E" },
  ]);
  expect(singleSegment.mpd).toContain("PT1.000001S");
  expect(singleSegment.resolve("crypcloud://local/0/0.m4s")).toEqual({
    id: a,
    index: 0,
  });
  expect(singleSegment.resolve("crypcloud://local/0/1.m4s")).toEqual({
    id: a,
    index: 1,
  });
  expect(() => singleSegment.resolve("crypcloud://local/0/2.m4s")).toThrow();
  const maxSegments = buildDash([copy(a, Array<number>(19_999).fill(1))]);
  expect(maxSegments.mpd).toContain("PT19999.000000S");
  expect(maxSegments.resolve("crypcloud://local/0/0.m4s")).toEqual({
    id: a,
    index: 0,
  });
  expect(maxSegments.resolve("crypcloud://local/0/19999.m4s")).toEqual({
    id: a,
    index: 19_999,
  });
  expect(() => maxSegments.resolve("crypcloud://local/0/20000.m4s")).toThrow();
});
