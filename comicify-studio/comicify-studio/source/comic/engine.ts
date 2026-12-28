import type { Settings, StyleId, WorkerResponse } from "./types";
import { MAX_EDGE } from "./types";

type Waiter = {
  resolve: (blob: Blob) => void;
  reject: (error: Error) => void;
};

type Job = {
  id: string;
  bitmap: ImageBitmap;
  style: StyleId;
  settings: Settings;
  resolve: (blob: Blob) => void;
  reject: (error: Error) => void;
};

type Slot = {
  worker: Worker;
  busy: boolean;
  jobId: string | null;
};

function nextId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `frame-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function cancelled(): DOMException {
  return new DOMException("Conversion cancelled.", "AbortError");
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export class ProcessPool {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private waiters = new Map<string, Waiter>();
  private dead = false;

  constructor(size: number) {
    const count = Math.min(3, Math.max(1, size));
    for (let i = 0; i < count; i++) this.slots.push(this.makeSlot());
  }

  private makeSlot(): Slot {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    const slot: Slot = { worker, busy: false, jobId: null };
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      const waiter = this.waiters.get(data.id);
      this.waiters.delete(data.id);
      slot.busy = false;
      slot.jobId = null;
      if (waiter) {
        if (data.ok) waiter.resolve(data.blob);
        else waiter.reject(new Error(data.error));
      }
      this.pump();
    };
    worker.onerror = () => {
      const id = slot.jobId;
      slot.busy = false;
      slot.jobId = null;
      if (id) {
        const waiter = this.waiters.get(id);
        this.waiters.delete(id);
        waiter?.reject(new Error("This image could not be processed."));
      }
      if (!this.dead) this.pump();
    };
    return slot;
  }

  process(bitmap: ImageBitmap, style: StyleId, settings: Settings): Promise<Blob> {
    if (this.dead) {
      bitmap.close();
      return Promise.reject(cancelled());
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ id: nextId(), bitmap, style, settings, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.dead) return;
    for (const slot of this.slots) {
      if (slot.busy) continue;
      const job = this.queue.shift();
      if (!job) return;
      slot.busy = true;
      slot.jobId = job.id;
      this.waiters.set(job.id, { resolve: job.resolve, reject: job.reject });
      slot.worker.postMessage(
        {
          id: job.id,
          bitmap: job.bitmap,
          style: job.style,
          settings: job.settings,
          maxEdge: MAX_EDGE,
        },
        [job.bitmap],
      );
    }
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    for (const job of this.queue) {
      job.bitmap.close();
      job.reject(cancelled());
    }
    this.queue = [];
    for (const waiter of this.waiters.values()) waiter.reject(cancelled());
    this.waiters.clear();
    for (const slot of this.slots) slot.worker.terminate();
    this.slots = [];
  }
}
