import { z } from "zod";
import { playbackDurationsSchema } from "../api/schemas";
import { MAX_PLAYBACK_COPIES } from "../shared/playbackQuality";

const timescale = 1_000_000;
const opened = z.object({
  id: z.uuid(),
  durations: playbackDurationsSchema,
  codecs: z.string().regex(/^avc1\.[a-fA-F0-9]{6}(,mp4a\.40\.[1-9]\d?)?$/),
  bandwidth: z.int().positive().max(0xffffffff),
});

function timeline(durations: number[]) {
  let end = 0;
  const entries = durations.map((seconds) => {
    // segment.worker writes decimal seconds with up to six fractional digits.
    const ticks = Math.round(seconds * timescale);
    const start = end;
    end += ticks;
    if (
      ticks < 1 ||
      ticks / timescale !== seconds ||
      !Number.isSafeInteger(end)
    )
      throw Error("잘못된 DASH 구간 시간");
    return `<S t="${start}" d="${ticks}"/>`;
  });
  const duration =
    Math.floor(end / timescale) +
    "." +
    String(end % timescale).padStart(6, "0");
  return { duration, entries: entries.join("") };
}

// Only supply timelines from loadRendition and codecs from its verified init.
export function buildDash(copies: readonly z.input<typeof opened>[]) {
  const rows = z.array(opened).min(1).max(MAX_PLAYBACK_COPIES).parse(copies);
  const ids = rows.map((row) => row.id);
  if (new Set(ids).size !== ids.length) throw Error("중복된 재생 사본");
  const representations: string[] = [];
  const { durations, codecs: firstCodecs } = rows[0]!;
  for (const [
    slot,
    { durations: values, codecs, bandwidth },
  ] of rows.entries()) {
    if (
      codecs.split(",")[1] !== firstCodecs.split(",")[1] ||
      values.length !== durations.length ||
      values.some((d, i) => d !== durations[i])
    )
      throw Error("화질별 재생 구간 불일치");
    representations.push(
      `<Representation id="${slot}" bandwidth="${bandwidth}" codecs="${codecs}"/>`,
    );
  }
  const { duration, entries } = timeline(durations);
  const mpd = `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:full:2011" type="static" mediaPresentationDuration="PT${duration}S" minBufferTime="PT2S">
  <Period start="PT0S">
    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">
      <SegmentTemplate timescale="${timescale}" startNumber="1" initialization="crypcloud://local/$RepresentationID$/0.m4s" media="crypcloud://local/$RepresentationID$/$Number$.m4s">
        <SegmentTimeline>${entries}</SegmentTimeline>
      </SegmentTemplate>
      ${representations.join("\n      ")}
    </AdaptationSet>
  </Period>
</MPD>`;

  const count = durations.length;
  function resolve(reference: string) {
    const match = /^crypcloud:\/\/local\/(0|[1-9]\d*)\/(0|[1-9]\d*)\.m4s$/.exec(
      reference,
    );
    if (!match) throw Error("잘못된 DASH 참조");
    const id = ids[Number(match[1])];
    const index = Number(match[2]);
    if (!id || index > count) throw Error("잘못된 DASH 구간");
    return { id, index };
  }
  return { mpd, resolve };
}
