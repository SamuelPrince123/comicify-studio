import { bitmapToPng } from "./comic/raster";
import type { WorkerRequest, WorkerResponse } from "./comic/types";

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

scope.onmessage = async (event) => {
  const message = event.data;
  try {
    const { blob } = await bitmapToPng(message.bitmap, message.style, message.settings, message.maxEdge);
    scope.postMessage({ id: message.id, ok: true, blob });
  } catch (error) {
    scope.postMessage({
      id: message.id,
      ok: false,
      error: error instanceof Error ? error.message : "Could not process this image.",
    });
  }
};
