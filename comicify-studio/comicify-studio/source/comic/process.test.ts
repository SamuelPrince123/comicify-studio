import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderComic } from "./process.ts";
import { DEFAULT_SETTINGS, outputFileName, uniqueFileName, type Settings } from "./types.ts";

function makeScene(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const noise = ((x * 17 + y * 13) % 19) - 9;
      if (x < width * 0.45) {
        data[i] = 206 + noise;
        data[i + 1] = 154 + noise;
        data[i + 2] = 132 + noise;
      } else if (y < height * 0.4) {
        data[i] = 40 + (y % 5);
        data[i + 1] = 90;
        data[i + 2] = 170;
      } else {
        data[i] = 180;
        data[i + 1] = 48 + (x % 7);
        data[i + 2] = 42;
      }
      if (Math.abs(x - Math.floor(width * 0.45)) <= 1) {
        data[i] = 12;
        data[i + 1] = 10;
        data[i + 2] = 10;
      }
      data[i + 3] = 255;
    }
  }
  return data;
}

function stddev(data: Uint8ClampedArray, width: number, height: number): number {
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  const x1 = Math.floor(width * 0.3);
  const y0 = Math.floor(height * 0.2);
  const y1 = Math.floor(height * 0.8);
  for (let y = y0; y < y1; y++) {
    for (let x = 4; x < x1; x++) {
      const i = (y * width + x) * 4;
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      sum += lum;
      sumSq += lum * lum;
      count += 1;
    }
  }
  const mean = sum / count;
  return Math.sqrt(sumSq / count - mean * mean);
}

function meanAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  const pixels = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  }
  return sum / pixels;
}

describe("renderComic", () => {
  it("smooths flat noise and keeps both styles distinct", () => {
    const width = 96;
    const height = 64;
    const source = makeScene(width, height);
    const classic = renderComic(source, width, height, "classic", DEFAULT_SETTINGS);
    const comic = renderComic(source, width, height, "comic", DEFAULT_SETTINGS);
    assert.equal(classic.length, source.length);
    assert.equal(comic.length, source.length);
    assert.ok(stddev(classic, width, height) < stddev(source, width, height));
    assert.ok(meanAbsDiff(classic, comic) > 4);
    for (let i = 3; i < classic.length; i += 4) {
      assert.equal(classic[i], 255);
      assert.equal(comic[i], 255);
    }
  });

  it("responds to brightness and survives odd sizes", () => {
    const dark = { ...DEFAULT_SETTINGS, brightness: 0 } satisfies Settings;
    const bright = { ...DEFAULT_SETTINGS, brightness: 100 } satisfies Settings;
    const source = makeScene(31, 17);
    const low = renderComic(source, 31, 17, "classic", dark);
    const high = renderComic(source, 31, 17, "classic", bright);
    let lowSum = 0;
    let highSum = 0;
    for (let i = 0; i < low.length; i += 4) {
      lowSum += low[i] + low[i + 1] + low[i + 2];
      highSum += high[i] + high[i + 1] + high[i + 2];
    }
    assert.ok(highSum > lowSum);
    assert.doesNotThrow(() => renderComic(new Uint8ClampedArray(4), 1, 1, "comic", DEFAULT_SETTINGS));
  });

  it("converts a batch of frames without stopping on a bad buffer", () => {
    const failures: string[] = [];
    let completed = 0;
    for (let n = 0; n < 30; n++) {
      try {
        if (n === 7) throw new Error("unreadable frame");
        const frame = makeScene(48, 32);
        const style = n % 2 === 0 ? "classic" : "comic";
        const out = renderComic(frame, 48, 32, style, DEFAULT_SETTINGS);
        assert.equal(out.length, frame.length);
        completed += 1;
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "failed");
      }
    }
    assert.equal(completed, 29);
    assert.equal(failures.length, 1);
  });

  it("filters a larger frame quickly enough for laptop batches", () => {
    const frame = makeScene(640, 360);
    const started = Date.now();
    renderComic(frame, 640, 360, "classic", DEFAULT_SETTINGS);
    renderComic(frame, 640, 360, "comic", DEFAULT_SETTINGS);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 8000, `expected under 8s, took ${elapsed}ms`);
  });
});

describe("filenames", () => {
  it("adds a style suffix and keeps the original base name", () => {
    assert.equal(outputFileName("Shot 01.jpeg", "classic"), "Shot 01_cartoon.png");
    assert.equal(outputFileName("folder\\scene.webp", "comic"), "scene_comic.png");
  });

  it("avoids zip name collisions", () => {
    const used = new Set<string>();
    assert.equal(uniqueFileName("a_comic.png", used), "a_comic.png");
    assert.equal(uniqueFileName("a_comic.png", used), "a_comic-2.png");
  });
});
