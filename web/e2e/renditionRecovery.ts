import { expect, type Locator, type Page } from "@playwright/test";

export async function position(player: Locator, page: Page, paused: boolean) {
  await player.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.playbackRate = 0.5;
    v.currentTime = 1.25;
  });
  await expect
    .poll(() =>
      player.evaluate(
        (v: HTMLVideoElement) =>
          !v.seeking && v.readyState >= 2 && v.currentTime >= 1.24,
      ),
    )
    .toBe(true);
  if (!paused) {
    await page
      .locator(".video-player")
      .getByRole("button", { name: "재생", exact: true })
      .click();
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(1.35);
  }
}

export async function resumed(
  player: Locator,
  paused: boolean,
  height: number,
) {
  await expect
    .poll(
      () =>
        player.evaluate((v: HTMLVideoElement) =>
          v.readyState >= 2 && !v.seeking ? v.videoHeight : 0,
        ),
      { timeout: 10000 },
    )
    .toBe(height);
  const time = () => player.evaluate((v: HTMLVideoElement) => v.currentTime);
  const start = await time();
  if (paused) expect(start).toBeCloseTo(1.25, 1);
  else {
    expect(start).toBeGreaterThan(1.3);
    await expect.poll(time).toBeGreaterThan(start + 0.1);
  }
  expect(await player.evaluate((v: HTMLVideoElement) => v.paused)).toBe(paused);
}

// Damage the IDR payload after authentication, keeping its length, sync flag and NAL header.
export async function corruptCopies(page: Page) {
  await page.evaluate(() => {
    const idr = 5;
    const mdat = 0x6d646174;
    function corruptIdr(
      bytes: Uint8Array,
      view: DataView,
      offset: number,
      end: number,
    ) {
      for (let i = offset; i + 5 <= end;) {
        const n = view.getUint32(i);
        if (!n || i + 4 + n > end) break;
        if ((bytes[i + 4]! & 31) === idr) bytes.fill(255, i + 5, i + 4 + n);
        i += 4 + n;
      }
    }
    function corrupt(data: BufferSource) {
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      for (let pos = 0; pos + 8 <= bytes.length;) {
        const size = view.getUint32(pos);
        if (size < 8 || pos + size > bytes.length) break;
        if (view.getUint32(pos + 4) === mdat)
          corruptIdr(bytes, view, pos + 8, pos + size);
        pos += size;
      }
    }
    SourceBuffer.prototype.appendBuffer = new Proxy(
      // The proxy forwards the original SourceBuffer receiver via Reflect.apply.
      // oxlint-disable-next-line typescript/unbound-method
      SourceBuffer.prototype.appendBuffer,
      {
        apply(target, source, args: [BufferSource]) {
          if (
            document.querySelector<HTMLSelectElement>(".quality-picker select")
              ?.value !== "original"
          )
            corrupt(args[0]);
          return Reflect.apply(target, source, args);
        },
      },
    );
  });
}
