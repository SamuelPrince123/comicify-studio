import type { Settings, StyleId } from "./types.ts";
import { normalizeSettings } from "./types.ts";

function clampByte(value: number): number {
  if (value < 0) return 0;
  if (value > 255) return 255;
  return value;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const span = edge1 - edge0 || 1;
  const t = Math.min(1, Math.max(0, (value - edge0) / span));
  return t * t * (3 - 2 * t);
}

function blurHorizontal(src: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(src.length);
  const windowSize = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const row = y * width;
    for (let i = -radius; i <= radius; i++) {
      const x = i < 0 ? 0 : i >= width ? width - 1 : i;
      const p = (row + x) * 4;
      sumR += src[p];
      sumG += src[p + 1];
      sumB += src[p + 2];
    }
    for (let x = 0; x < width; x++) {
      const p = (row + x) * 4;
      dst[p] = sumR / windowSize;
      dst[p + 1] = sumG / windowSize;
      dst[p + 2] = sumB / windowSize;
      dst[p + 3] = 255;
      const removeX = x - radius;
      const addX = x + radius + 1;
      const pRemove = (row + (removeX < 0 ? 0 : removeX)) * 4;
      const pAdd = (row + (addX >= width ? width - 1 : addX)) * 4;
      sumR += src[pAdd] - src[pRemove];
      sumG += src[pAdd + 1] - src[pRemove + 1];
      sumB += src[pAdd + 2] - src[pRemove + 2];
    }
  }
  return dst;
}

function blurVertical(src: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(src.length);
  const windowSize = radius * 2 + 1;
  for (let x = 0; x < width; x++) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let i = -radius; i <= radius; i++) {
      const y = i < 0 ? 0 : i >= height ? height - 1 : i;
      const p = (y * width + x) * 4;
      sumR += src[p];
      sumG += src[p + 1];
      sumB += src[p + 2];
    }
    for (let y = 0; y < height; y++) {
      const p = (y * width + x) * 4;
      dst[p] = sumR / windowSize;
      dst[p + 1] = sumG / windowSize;
      dst[p + 2] = sumB / windowSize;
      dst[p + 3] = 255;
      const removeY = y - radius;
      const addY = y + radius + 1;
      const pRemove = ((removeY < 0 ? 0 : removeY) * width + x) * 4;
      const pAdd = ((addY >= height ? height - 1 : addY) * width + x) * 4;
      sumR += src[pAdd] - src[pRemove];
      sumG += src[pAdd + 1] - src[pRemove + 1];
      sumB += src[pAdd + 2] - src[pRemove + 2];
    }
  }
  return dst;
}

function boxBlur(src: Uint8ClampedArray, width: number, height: number, radius: number, passes: number): Uint8ClampedArray {
  const r = Math.max(1, radius);
  let current = src;
  for (let pass = 0; pass < passes; pass++) {
    current = blurVertical(blurHorizontal(current, width, height, r), width, height, r);
  }
  return current;
}

function downsampleHalf(src: Uint8ClampedArray, width: number, height: number): { data: Uint8ClampedArray; width: number; height: number } {
  const dw = Math.max(1, Math.floor(width / 2));
  const dh = Math.max(1, Math.floor(height / 2));
  const dst = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = y * 2;
    const sy2 = Math.min(height - 1, sy + 1);
    for (let x = 0; x < dw; x++) {
      const sx = x * 2;
      const sx2 = Math.min(width - 1, sx + 1);
      const i00 = (sy * width + sx) * 4;
      const i10 = (sy * width + sx2) * 4;
      const i01 = (sy2 * width + sx) * 4;
      const i11 = (sy2 * width + sx2) * 4;
      const o = (y * dw + x) * 4;
      dst[o] = (src[i00] + src[i10] + src[i01] + src[i11]) >> 2;
      dst[o + 1] = (src[i00 + 1] + src[i10 + 1] + src[i01 + 1] + src[i11 + 1]) >> 2;
      dst[o + 2] = (src[i00 + 2] + src[i10 + 2] + src[i01 + 2] + src[i11 + 2]) >> 2;
      dst[o + 3] = 255;
    }
  }
  return { data: dst, width: dw, height: dh };
}

function upsample(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const fy = ((y + 0.5) * sh) / dh - 0.5;
    let y0 = Math.floor(fy);
    if (y0 < 0) y0 = 0;
    let y1 = y0 + 1;
    if (y1 > sh - 1) y1 = sh - 1;
    if (y0 > sh - 1) y0 = sh - 1;
    const ty = Math.min(1, Math.max(0, fy - y0));
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    for (let x = 0; x < dw; x++) {
      const fx = ((x + 0.5) * sw) / dw - 0.5;
      let x0 = Math.floor(fx);
      if (x0 < 0) x0 = 0;
      let x1 = x0 + 1;
      if (x1 > sw - 1) x1 = sw - 1;
      if (x0 > sw - 1) x0 = sw - 1;
      const tx = Math.min(1, Math.max(0, fx - x0));
      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const o = (y * dw + x) * 4;
      const invTx = 1 - tx;
      const invTy = 1 - ty;
      dst[o] = (src[i00] * invTx + src[i10] * tx) * invTy + (src[i01] * invTx + src[i11] * tx) * ty;
      dst[o + 1] = (src[i00 + 1] * invTx + src[i10 + 1] * tx) * invTy + (src[i01 + 1] * invTx + src[i11 + 1] * tx) * ty;
      dst[o + 2] = (src[i00 + 2] * invTx + src[i10 + 2] * tx) * invTy + (src[i01 + 2] * invTx + src[i11 + 2] * tx) * ty;
      dst[o + 3] = 255;
    }
  }
  return dst;
}

function luminanceMap(src: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const lum = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = (src[p] * 77 + src[p + 1] * 150 + src[p + 2] * 29) >> 8;
  }
  return lum;
}

function sobel(lum: Uint8Array, width: number, height: number): Uint8Array {
  const mag = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const tl = lum[i - width - 1];
      const tc = lum[i - width];
      const tr = lum[i - width + 1];
      const ml = lum[i - 1];
      const mr = lum[i + 1];
      const bl = lum[i + width - 1];
      const bc = lum[i + width];
      const br = lum[i + width + 1];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const value = Math.hypot(gx, gy) * 0.55;
      mag[i] = value > 255 ? 255 : value;
    }
  }
  return mag;
}

function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      let max = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          const value = mask[row + xx];
          if (value > max) max = value;
        }
      }
      out[y * width + x] = max;
    }
  }
  return out;
}

function applyAdjustments(data: Uint8ClampedArray, style: StyleId, settings: Settings): void {
  const sat = 0.75 + (settings.color / 100) * 1.15;
  let contrast = 0.62 + (settings.contrast / 100) * 0.92;
  if (style === "comic") contrast *= 1.14;
  const bright = (settings.brightness - 50) * 1.7;
  const comic = style === "comic";
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] + bright;
    let g = data[i + 1] + bright;
    let b = data[i + 2] + bright;
    r = (r - 128) * contrast + 128;
    g = (g - 128) * contrast + 128;
    b = (b - 128) * contrast + 128;
    const y = (clampByte(r) * 77 + clampByte(g) * 150 + clampByte(b) * 29) >> 8;
    r = y + (r - y) * sat;
    g = y + (g - y) * sat;
    b = y + (b - y) * sat;
    if (style === "classic") {
      r *= 1.035;
      b *= 0.96;
    } else if (y < 78) {
      const crush = ((78 - y) / 78) * 0.28;
      r *= 1 - crush;
      g *= 1 - crush;
      b *= 1 - crush;
    }
    if (comic && r + g + b > 520) {
      r = 128 + (r - 128) * 1.06;
      g = 128 + (g - 128) * 1.06;
      b = 128 + (b - 128) * 1.06;
    }
    data[i] = clampByte(r);
    data[i + 1] = clampByte(g);
    data[i + 2] = clampByte(b);
    data[i + 3] = 255;
  }
}

function smoothColor(base: Uint8ClampedArray, width: number, height: number, radius: number, passes: number): Uint8ClampedArray {
  if (width < 8 || height < 8) {
    return boxBlur(base, width, height, 1, 1);
  }
  const small = downsampleHalf(base, width, height);
  const blurred = boxBlur(small.data, small.width, small.height, radius, passes);
  return upsample(blurred, small.width, small.height, width, height);
}

function posterizeValue(value: number, levels: number): number {
  const step = 255 / (levels - 1);
  return Math.round(value / step) * step;
}

function applyHalftone(data: Uint8ClampedArray, edges: Uint8Array, width: number, height: number, amount: number): void {
  const cell = width >= 900 ? 6 : 5;
  const half = (cell - 1) / 2;
  for (let y = 0; y < height; y++) {
    const cy = (y % cell) - half;
    const cy2 = cy * cy;
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (edges[p] > 52) continue;
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (lum > 206) continue;
      const darkness = (206 - lum) / 206;
      const cx = (x % cell) - half;
      const dist = Math.sqrt(cx * cx + cy2);
      const rad = darkness * half * (0.3 + amount * 0.95);
      if (dist <= rad) {
        const k = 0.22 + amount * 0.62;
        data[i] = r * (1 - k);
        data[i + 1] = g * (1 - k);
        data[i + 2] = b * (1 - k);
      } else if (darkness > 0.22) {
        const k = (darkness - 0.22) * amount * 0.5;
        data[i] = r + (246 - r) * k;
        data[i + 1] = g + (241 - g) * k;
        data[i + 2] = b + (232 - b) * k;
      }
    }
  }
}

/**
 * Classic cartoon and comic-book looks from ordinary filters:
 * color smoothing, posterization, ink edges, and (comic only) halftone dots.
 * This is not generative AI.
 */
export function renderComic(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  style: StyleId,
  rawSettings: Settings,
): Uint8ClampedArray {
  if (width < 1 || height < 1 || source.length !== width * height * 4) {
    throw new Error("Image data does not match the given dimensions.");
  }
  const settings = normalizeSettings(rawSettings);
  const base = new Uint8ClampedArray(source);
  applyAdjustments(base, style, settings);

  const intensity = settings.intensity / 100;
  const outline = settings.outline / 100;
  const radius = style === "classic" ? 2 + Math.round(intensity * 3) : 1 + Math.round(intensity * 2);
  const passes = style === "classic" ? 2 : 2;
  const smooth = smoothColor(base, width, height, radius, passes);
  const edges = sobel(luminanceMap(base, width, height), width, height);
  const inkEdges = style === "comic" && Math.min(width, height) >= 420 ? dilate(edges, width, height, 1) : edges;

  const levels = style === "classic" ? Math.max(6, Math.round(16 - intensity * 8)) : Math.max(4, Math.round(9 - intensity * 5));
  const detailScale = 1 - intensity * (style === "classic" ? 0.62 : 0.78);
  const out = new Uint8ClampedArray(base.length);

  for (let p = 0, i = 0; p < edges.length; p++, i += 4) {
    const keep = smoothstep(12, style === "classic" ? 58 : 42, edges[p]) * detailScale;
    const inv = 1 - keep;
    let r = smooth[i] * inv + base[i] * keep;
    let g = smooth[i + 1] * inv + base[i + 1] * keep;
    let b = smooth[i + 2] * inv + base[i + 2] * keep;
    const pr = posterizeValue(r, levels);
    const pg = posterizeValue(g, levels);
    const pb = posterizeValue(b, levels);
    if (style === "classic") {
      const face = smoothstep(18, 72, edges[p]) * 0.5;
      r = pr * (1 - face) + r * face;
      g = pg * (1 - face) + g * face;
      b = pb * (1 - face) + b * face;
    } else {
      r = pr;
      g = pg;
      b = pb;
    }
    const cut = (style === "classic" ? 28 : 16) - outline * 12;
    const gain = (style === "classic" ? 0.4 : 0.72) + outline * 0.34;
    let ink = smoothstep(cut, cut + (style === "classic" ? 40 : 28), inkEdges[p]) * gain;
    if (style === "classic") ink *= 0.84;
    const inkR = style === "classic" ? 32 : 8;
    const inkG = style === "classic" ? 20 : 8;
    const inkB = style === "classic" ? 16 : 12;
    out[i] = clampByte(r * (1 - ink) + inkR * ink);
    out[i + 1] = clampByte(g * (1 - ink) + inkG * ink);
    out[i + 2] = clampByte(b * (1 - ink) + inkB * ink);
    out[i + 3] = 255;
  }

  if (style === "comic") {
    applyHalftone(out, edges, width, height, 0.34 + intensity * 0.66);
  }
  return out;
}
