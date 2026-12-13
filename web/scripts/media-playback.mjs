import { expect } from "@playwright/test";
/** @param {import("@playwright/test").Locator} play */
async function observeFirstFrame(play) {
  await play.evaluate((el) => {
    el.addEventListener(
      "click",
      () => {
        window.started = performance.now();
        const observer = new MutationObserver(() => {
          const video = document.querySelector(".video-player video");
          if (!video) return;
          observer.disconnect();
          video.requestVideoFrameCallback(() => {
            window.first = Math.round(performance.now() - window.started);
          });
        });
        observer.observe(document.body, { childList: true, subtree: true });
      },
      { once: true },
    );
    window.first = null;
  });
}
/** @param {import("@playwright/test").Page} page */
export async function measurePlayback(page, touch, audio) {
  const play = page.getByRole("button", { name: "재생", exact: true });
  await observeFirstFrame(play);
  await play.click();
  const video = page.locator(".video-player video");
  await page.waitForFunction(
    () =>
      window.first !== null ||
      document.querySelector("[role=dialog] [role=alert]"),
  );
  if (await page.getByRole("button", { name: "원본 다운로드" }).isVisible())
    return { fallback: true };
  if (await video.evaluate((v) => v.paused)) await play.click();
  await page.waitForFunction(
    () => document.querySelector("video").currentTime > 0.1,
  );
  const slider = page.getByRole("slider", { name: "재생 위치" });
  const width = await slider.evaluate((el) => el.clientWidth);
  const seek = async (fraction) => {
    const position = { x: Math.round(width * fraction), y: 10 };
    await slider.evaluate((el) => {
      window.latency = null;
      el.addEventListener(
        "input",
        () => {
          const start = performance.now();
          const target = Number(el.value);
          const v = document.querySelector("video");
          const frame = (_, meta) => {
            if (Math.abs(meta.mediaTime - target) < 0.5)
              window.latency = Math.round(performance.now() - start);
            else v.requestVideoFrameCallback(frame);
          };
          v.requestVideoFrameCallback(frame);
        },
        { once: true },
      );
    });
    if (touch) await slider.tap({ position });
    else await slider.click({ position });
    await page.waitForFunction(() => window.latency !== null);
    return page.evaluate(() => Number(window.latency));
  };
  let preview = false;
  if (!touch) {
    await slider.hover({ position: { x: Math.round(width * 0.6), y: 10 } });
    preview = await page
      .locator(".seek-preview canvas")
      .waitFor({ timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
  }
  const forward = await seek(0.76);
  const backward = await seek(0.23);
  if (touch) await expect(page.locator(".seek-preview canvas")).toHaveCount(0);
  const av = audio ? await video.evaluate(audioVideo) : undefined;
  return {
    av,
    first: await page.evaluate(() => Number(window.first)),
    forward,
    backward,
    preview,
  };
}

// Compare the onset of the generated white flash and tone in the same rAF.
// This observes decoded samples, not speaker/display output.
async function audioVideo(video) {
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  audio.createMediaElementSource(video).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const flashes = [],
    tones = [];
  let white = false,
    loud = false;
  try {
    if (audio.state !== "running") return null;
    const end = performance.now() + 2600;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      ctx.drawImage(video, 0, 0, 1, 1);
      const bright = ctx
        .getImageData(0, 0, 1, 1)
        .data.slice(0, 3)
        .every((value) => value > 235);
      analyser.getFloatTimeDomainData(samples);
      const sound = samples.some((value) => Math.abs(value) > 0.035);
      const now = performance.now();
      if (bright && !white) flashes.push(now);
      if (sound && !loud) tones.push(now);
      white = bright;
      loud = sound;
    }
    return flashes
      .map((flash) => tones.find((tone) => Math.abs(tone - flash) < 400))
      .map((tone, i) =>
        tone === undefined ? null : Math.round(tone - flashes[i]),
      );
  } finally {
    await audio.close();
  }
}
