import { renderComic } from "./process";
import type { Settings, StyleId } from "./types";

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: AnyCanvas): AnyContext {
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as AnyContext | null;
  if (!ctx) throw new Error("Could not start the image canvas.");
  return ctx;
}

async function canvasToPng(canvas: AnyCanvas): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type: "image/png" });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the PNG."))), "image/png");
  });
}

export async function bitmapToPng(
  bitmap: ImageBitmap,
  style: StyleId,
  settings: Settings,
  maxEdge: number,
): Promise<{ blob: Blob; width: number; height: number }> {
  const sourceWidth = bitmap.width;
  const sourceHeight = bitmap.height;
  if (sourceWidth < 1 || sourceHeight < 1) {
    bitmap.close();
    throw new Error("The image has no pixels.");
  }
  try {
    const edge = Math.max(sourceWidth, sourceHeight);
    const scale = edge > maxEdge ? maxEdge / edge : 1;
    const workWidth = Math.max(1, Math.round(sourceWidth * scale));
    const workHeight = Math.max(1, Math.round(sourceHeight * scale));
    const work = createCanvas(workWidth, workHeight);
    const ctx = context2d(work);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, workWidth, workHeight);
    const image = ctx.getImageData(0, 0, workWidth, workHeight);
    image.data.set(renderComic(image.data, workWidth, workHeight, style, settings));
    ctx.putImageData(image, 0, 0);

    if (scale === 1) {
      const blob = await canvasToPng(work);
      return { blob, width: sourceWidth, height: sourceHeight };
    }

    const full = createCanvas(sourceWidth, sourceHeight);
    const fullCtx = context2d(full);
    fullCtx.imageSmoothingEnabled = true;
    fullCtx.imageSmoothingQuality = "high";
    fullCtx.drawImage(work as CanvasImageSource, 0, 0, sourceWidth, sourceHeight);
    const blob = await canvasToPng(full);
    return { blob, width: sourceWidth, height: sourceHeight };
  } finally {
    bitmap.close();
  }
}
