import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { FolderOpen, Images, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import { createDemoStills } from "./comic/demo";
import { isAbortError, ProcessPool } from "./comic/engine";
import { filesFromDataTransfer, filesFromList } from "./comic/files";
import { bitmapToPng } from "./comic/raster";
import {
  DEFAULT_SETTINGS,
  outputFileName,
  PREVIEW_EDGE,
  type LoadLevel,
  type Settings,
  type StyleId,
} from "./comic/types";
import { downloadBlob, zipImages } from "./comic/zip-export";

type ItemStatus = "loading" | "ready" | "processing" | "done" | "failed";

type QueueItem = {
  id: string;
  file: File;
  name: string;
  width: number;
  height: number;
  thumbUrl: string;
  status: ItemStatus;
  error?: string;
  resultUrl?: string;
  resultBlob?: Blob;
  resultName?: string;
};

const STORAGE_KEY = "comicify-studio-settings-v1";

const STYLE_COPY: Record<StyleId, { title: string; body: string; swatch: string }> = {
  classic: {
    title: "Classic Cartoon",
    body: "Clean outlines, bright color, and smooth illustrated regions.",
    swatch: "swatch-classic",
  },
  comic: {
    title: "Comic Book",
    body: "Black ink, hard shadows, flat color, and halftone dots.",
    swatch: "swatch-comic",
  },
};

function nextId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `img-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function makeThumb(file: File): Promise<{ url: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, 280 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not read this image.");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("Could not read this image."))), "image/jpeg", 0.72);
    });
    return { url: URL.createObjectURL(blob), width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

function releaseItem(item: QueueItem): void {
  if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
  if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
}

export function StudioApp() {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [style, setStyle] = useState<StyleId>("classic");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [concurrency, setConcurrency] = useState<LoadLevel>(2);
  const [hydrated, setHydrated] = useState(false);
  const [phase, setPhase] = useState<"idle" | "running" | "done" | "cancelled">("idle");
  const [doneCount, setDoneCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [runTotal, setRunTotal] = useState(0);
  const [note, setNote] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const poolRef = useRef<ProcessPool | null>(null);
  const runRef = useRef(0);
  const dragDepth = useRef(0);

  useEffect(() => {
    const node = folderRef.current;
    if (!node) return;
    node.setAttribute("webkitdirectory", "");
    node.setAttribute("directory", "");
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { style?: StyleId; settings?: Partial<Settings>; concurrency?: LoadLevel };
        if (parsed.style === "classic" || parsed.style === "comic") setStyle(parsed.style);
        if (parsed.settings) {
          setSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
        }
        if (parsed.concurrency === 1 || parsed.concurrency === 2 || parsed.concurrency === 3) {
          setConcurrency(parsed.concurrency);
        }
      }
    } catch {
      /* keep defaults */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ style, settings, concurrency }));
  }, [hydrated, style, settings, concurrency]);

  useEffect(() => {
    return () => {
      poolRef.current?.destroy();
    };
  }, []);

  const first = items[0];
  const previewFile = first?.file;
  const previewId = first?.id;
  useEffect(() => {
    if (!previewFile || !previewId || phase === "running") return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const bitmap = await createImageBitmap(previewFile, { imageOrientation: "from-image" });
        if (cancelled) {
          bitmap.close();
          return;
        }
        const { blob } = await bitmapToPng(bitmap, style, settings, PREVIEW_EDGE);
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        setPreviewUrl((current) => {
          if (current) URL.revokeObjectURL(current);
          return url;
        });
      } catch {
        if (!cancelled) {
          setPreviewUrl((current) => {
            if (current) URL.revokeObjectURL(current);
            return null;
          });
        }
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [previewFile, previewId, style, settings, phase]);

  const running = phase === "running";
  const finished = doneCount + failedCount;
  const percent = runTotal === 0 ? 0 : Math.round((finished / runTotal) * 100);
  const successes = useMemo(() => items.filter((item) => item.resultBlob && item.resultName), [items]);
  const compareItem = items.find((item) => item.id === compareId && item.resultUrl) ?? null;

  function patch(id: string, partial: Partial<QueueItem>): void {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...partial } : item)));
  }

  async function addFiles(files: File[], skipped: number): Promise<void> {
    if (running) return;
    if (files.length === 0) {
      setNote(skipped > 0 ? `Skipped ${skipped} files that were not JPG, PNG, or WebP.` : "No images found.");
      return;
    }
    setNote(skipped > 0 ? `Added ${files.length} images. Skipped ${skipped} unsupported files.` : "");
    const seeded: QueueItem[] = files.map((file) => ({
      id: nextId(),
      file,
      name: file.name,
      width: 0,
      height: 0,
      thumbUrl: "",
      status: "loading",
    }));
    setItems((current) => [...current, ...seeded]);
    let cursor = 0;
    async function worker(): Promise<void> {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= seeded.length) return;
        const item = seeded[index];
        try {
          const thumb = await makeThumb(item.file);
          setItems((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    thumbUrl: thumb.url,
                    width: thumb.width,
                    height: thumb.height,
                    status: entry.status === "loading" ? "ready" : entry.status,
                  }
                : entry,
            ),
          );
        } catch (error) {
          setItems((current) =>
            current.map((entry) =>
              entry.id === item.id && entry.status === "loading"
                ? { ...entry, status: "failed", error: error instanceof Error ? error.message : "Could not read this image." }
                : entry,
            ),
          );
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
  }

  async function onInput(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const list = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (list.length === 0) return;
    const { images, skipped } = await filesFromList(list);
    await addFiles(images, skipped);
  }

  function removeItem(id: string): void {
    if (running) return;
    setItems((current) => {
      const target = current.find((item) => item.id === id);
      if (target) releaseItem(target);
      return current.filter((item) => item.id !== id);
    });
    if (compareId === id) setCompareId(null);
  }

  function clearAll(): void {
    if (running) return;
    setItems((current) => {
      current.forEach(releaseItem);
      return [];
    });
    setCompareId(null);
    setPhase("idle");
    setDoneCount(0);
    setFailedCount(0);
    setRunTotal(0);
    setNote("");
  }

  function clearResults(): void {
    if (running) return;
    setItems((current) =>
      current.map((item) => {
        if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
        if (item.status === "done" || item.status === "failed") {
          return { ...item, status: item.thumbUrl ? "ready" : "failed", resultUrl: undefined, resultBlob: undefined, resultName: undefined, error: undefined };
        }
        return item;
      }),
    );
    setCompareId(null);
    setPhase("idle");
    setDoneCount(0);
    setFailedCount(0);
    setRunTotal(0);
  }

  function updateSetting(key: keyof Settings, value: number): void {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  async function convertAll(): Promise<void> {
    const queue = items.filter((item) => item.file);
    if (queue.length === 0 || running) return;
    const runId = runRef.current + 1;
    runRef.current = runId;
    setPhase("running");
    setDoneCount(0);
    setFailedCount(0);
    setRunTotal(queue.length);
    setNote("");
    setItems((current) =>
      current.map((item) => {
        if (item.resultUrl) URL.revokeObjectURL(item.resultUrl);
        return {
          ...item,
          status: item.status === "loading" ? "loading" : "ready",
          error: undefined,
          resultUrl: undefined,
          resultBlob: undefined,
          resultName: undefined,
        };
      }),
    );

    const pool = new ProcessPool(concurrency);
    poolRef.current = pool;
    let cursor = 0;
    let done = 0;
    let failed = 0;

    async function loop(): Promise<void> {
      for (;;) {
        if (runRef.current !== runId) return;
        const index = cursor;
        cursor += 1;
        if (index >= queue.length) return;
        const item = queue[index];
        patch(item.id, { status: "processing", error: undefined });
        try {
          const bitmap = await createImageBitmap(item.file, { imageOrientation: "from-image" });
          if (runRef.current !== runId) {
            bitmap.close();
            return;
          }
          const blob = await pool.process(bitmap, style, settings);
          if (runRef.current !== runId) return;
          const url = URL.createObjectURL(blob);
          patch(item.id, { status: "done", resultBlob: blob, resultUrl: url, resultName: outputFileName(item.name, style) });
          done += 1;
          setDoneCount(done);
        } catch (error) {
          if (runRef.current !== runId || isAbortError(error)) return;
          failed += 1;
          setFailedCount(failed);
          patch(item.id, {
            status: "failed",
            error: error instanceof Error ? error.message : "Could not convert this image.",
          });
        }
      }
    }

    const workers = Array.from({ length: concurrency }, () => loop());
    await Promise.all(workers);
    pool.destroy();
    if (poolRef.current === pool) poolRef.current = null;
    if (runRef.current !== runId) {
      setItems((current) => current.map((item) => (item.status === "processing" ? { ...item, status: "ready" } : item)));
      setPhase("cancelled");
      setNote("Stopped. Finished images stay in the results.");
      return;
    }
    setPhase("done");
  }

  function cancel(): void {
    if (!running) return;
    runRef.current += 1;
    poolRef.current?.destroy();
    poolRef.current = null;
  }

  async function downloadAll(): Promise<void> {
    if (successes.length === 0 || zipping) return;
    setZipping(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      const blob = await zipImages(successes.map((item) => ({ name: item.resultName!, blob: item.resultBlob! })));
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      downloadBlob(blob, `comicify-${style}-${stamp}.zip`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not build the ZIP file.");
    } finally {
      setZipping(false);
    }
  }

  async function loadDemo(): Promise<void> {
    const files = await createDemoStills();
    await addFiles(files, 0);
  }

  const readyCount = items.length;

  return (
    <div className="min-h-dvh bg-desk text-fg">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex items-center gap-4">
            <Logo />
            <div>
              <p className="text-xs font-medium tracking-widest text-muted uppercase">On this device</p>
              <h1 className="font-display text-4xl leading-none text-fg sm:text-5xl">Comicify Studio</h1>
            </div>
          </div>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Turn movie stills and photos into classic cartoons or comic-book panels. These are ordinary image
            filters — smoothing, flatter color, ink lines, and halftone — not generative AI. Pictures never leave
            this browser.
          </p>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 pb-28 sm:px-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:pb-10">
        <section className="flex min-w-0 flex-col gap-4">
          <div
            className={`rounded-3xl border border-dashed px-5 py-8 text-center ${dragOver ? "border-accent bg-card-2" : "border-line bg-card"}`}
            onDragEnter={(event) => {
              event.preventDefault();
              dragDepth.current += 1;
              setDragOver(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDragLeave={() => {
              dragDepth.current = Math.max(0, dragDepth.current - 1);
              if (dragDepth.current === 0) setDragOver(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              dragDepth.current = 0;
              setDragOver(false);
              if (running) return;
              void filesFromDataTransfer(event.dataTransfer).then(({ images, skipped }) => addFiles(images, skipped));
            }}
          >
            <p className="font-display text-3xl text-fg">Drop images or a folder</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
              JPG, JPEG, PNG, and WebP. There is no daily quota and no image-count cap. Large batches are converted a
              few at a time.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button type="button" className="btn-primary" onClick={() => fileRef.current?.click()} disabled={running}>
                <Images className="size-4" aria-hidden="true" />
                Browse images
              </button>
              <button type="button" className="btn-ghost" onClick={() => folderRef.current?.click()} disabled={running}>
                <FolderOpen className="size-4" aria-hidden="true" />
                Choose folder
              </button>
              <button type="button" className="btn-ghost" onClick={() => void loadDemo()} disabled={running}>
                Try demo stills
              </button>
            </div>
            <input
              ref={fileRef}
              data-testid="file-input"
              className="hidden"
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              multiple
              onChange={(event) => void onInput(event)}
            />
            <input
              ref={folderRef}
              data-testid="folder-input"
              className="hidden"
              type="file"
              multiple
              onChange={(event) => void onInput(event)}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-fg">
              <span className="font-semibold tabular-nums">{readyCount}</span>{" "}
              {readyCount === 1 ? "image selected" : "images selected"}
            </p>
            <button type="button" className="btn-ghost" onClick={clearAll} disabled={running || items.length === 0}>
              <Trash2 className="size-4" aria-hidden="true" />
              Clear all
            </button>
          </div>

          {note ? <p className="text-sm text-muted">{note}</p> : null}

          {items.length > 0 ? (
            <ul className="grid max-h-[28rem] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4">
              {items.map((item) => (
                <li key={item.id} className="relative min-w-0">
                  <div className="aspect-square overflow-hidden rounded-2xl border border-line bg-card">
                    {item.thumbUrl ? (
                      <img loading="lazy" decoding="async" src={item.thumbUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-muted">Reading</div>
                    )}
                    {item.status === "processing" ? (
                      <div className="absolute inset-0 flex items-center justify-center bg-desk/70">
                        <Loader2 className="size-6 animate-spin text-fg" aria-hidden="true" />
                      </div>
                    ) : null}
                    {item.status === "failed" ? (
                      <div className="absolute inset-x-0 bottom-0 bg-accent px-2 py-1 text-xs text-accent-ink">Failed</div>
                    ) : null}
                    {item.status === "done" ? (
                      <div className="absolute inset-x-0 bottom-0 bg-card/90 px-2 py-1 text-xs text-fg">Ready</div>
                    ) : null}
                  </div>
                  <p className="mt-1 truncate text-xs text-muted" title={item.name}>
                    {item.name}
                  </p>
                  <button
                    type="button"
                    className="absolute top-1 right-1 flex size-11 items-center justify-center rounded-full bg-desk/80 text-fg"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => removeItem(item.id)}
                    disabled={running}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-line bg-card px-4 py-6 text-sm leading-relaxed text-muted">
              Add a folder of frames, then convert the whole set. Portrait and landscape images keep their shape.
            </p>
          )}
        </section>

        <section className="flex min-w-0 flex-col gap-4">
          <div>
            <h2 className="text-sm font-semibold tracking-widest text-muted uppercase">Style</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(Object.keys(STYLE_COPY) as StyleId[]).map((id) => {
                const selected = style === id;
                const copy = STYLE_COPY[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setStyle(id)}
                    disabled={running}
                    className={`rounded-2xl border p-3 text-left ${selected ? "border-accent bg-card-2" : "border-line bg-card"}`}
                  >
                    <span className={`mb-3 block h-20 rounded-xl ${copy.swatch}`} aria-hidden="true" />
                    <span className="block font-display text-2xl text-fg">{copy.title}</span>
                    <span className="mt-1 block text-sm leading-relaxed text-muted">{copy.body}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:border-t max-lg:border-line max-lg:bg-desk max-lg:p-3">
            {running ? (
              <button type="button" className="btn-primary w-full" data-testid="cancel" onClick={cancel}>
                Cancel · {percent}%
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary w-full"
                data-testid="convert"
                disabled={items.length === 0}
                onClick={() => void convertAll()}
              >
                Convert all images
              </button>
            )}
          </div>

          <div className="rounded-3xl border border-line bg-card p-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold tracking-widest text-muted uppercase">Adjustments</h2>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setSettings(DEFAULT_SETTINGS)}
                disabled={running}
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                Reset settings
              </button>
            </div>
            <div className="mt-2 grid gap-3">
              <Slider label="Cartoon intensity" value={settings.intensity} disabled={running} onChange={(value) => updateSetting("intensity", value)} />
              <Slider label="Outline strength" value={settings.outline} disabled={running} onChange={(value) => updateSetting("outline", value)} />
              <Slider label="Color intensity" value={settings.color} disabled={running} onChange={(value) => updateSetting("color", value)} />
              <Slider label="Contrast" value={settings.contrast} disabled={running} onChange={(value) => updateSetting("contrast", value)} />
              <Slider label="Brightness" value={settings.brightness} disabled={running} onChange={(value) => updateSetting("brightness", value)} />
            </div>
            <div className="mt-4">
              <p className="text-sm font-medium text-fg">Processing load</p>
              <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Processing load">
                {(
                  [
                    [1, "Gentle"],
                    [2, "Balanced"],
                    [3, "Faster"],
                  ] as const
                ).map(([level, label]) => (
                  <button
                    key={level}
                    type="button"
                    role="radio"
                    aria-checked={concurrency === level}
                    disabled={running}
                    onClick={() => setConcurrency(level)}
                    className={`rounded-full border px-3 py-2 text-sm ${concurrency === level ? "border-accent bg-accent text-accent-ink" : "border-line text-fg"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Balanced is the right start on an 8 GB Windows laptop. Only a few images are decoded at once.
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-3xl border border-line bg-card">
            <div className="flex items-center justify-between px-4 py-3">
              <h2 className="text-sm font-semibold text-fg">First-image preview</h2>
              <p className="text-xs text-muted">{style === "classic" ? "Classic Cartoon" : "Comic Book"}</p>
            </div>
            <div className="flex min-h-48 items-center justify-center bg-desk">
              {previewUrl ? (
                <img loading="lazy" decoding="async" src={previewUrl} alt="Filtered preview of the first image" className="max-h-72 w-full object-contain" />
              ) : (
                <p className="px-6 text-center text-sm text-muted">Add an image to preview the current style.</p>
              )}
            </div>
          </div>
        </section>

        <section className="lg:col-span-2" aria-live="polite">
          {phase !== "idle" || successes.length > 0 ? (
            <div className="rounded-3xl border border-line bg-card p-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="font-display text-3xl text-fg">Conversion</h2>
                  <p className="mt-1 text-sm text-muted" data-testid="progress-label">
                    {percent}% · {doneCount} completed · {failedCount} failed
                    {runTotal > 0 ? ` · ${runTotal} total` : ""}
                  </p>
                </div>
                {running ? (
                  <button type="button" className="btn-ghost" onClick={cancel}>
                    Cancel
                  </button>
                ) : null}
              </div>
              <div
                className="mt-4 h-3 overflow-hidden rounded-full bg-line"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                data-testid="progress"
              >
                <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
              </div>
              {items.some((item) => item.status === "failed" && item.error) ? (
                <ul className="mt-4 grid gap-1 text-sm text-muted">
                  {items
                    .filter((item) => item.status === "failed" && item.error)
                    .map((item) => (
                      <li key={item.id}>
                        {item.name}: {item.error}
                      </li>
                    ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </section>

        {successes.length > 0 ? (
          <section className="lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-3xl text-fg">Results</h2>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-ghost" onClick={clearResults} disabled={running}>
                  Clear results
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  data-testid="download-zip"
                  onClick={() => void downloadAll()}
                  disabled={zipping || running}
                >
                  {zipping ? "Preparing ZIP…" : "Download all as ZIP"}
                </button>
              </div>
            </div>
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="results">
              {successes.map((item) => (
                <li key={item.id} className="overflow-hidden rounded-3xl border border-line bg-card">
                  <div className="flex h-56 items-center justify-center bg-desk">
                    <img loading="lazy" decoding="async" src={item.resultUrl} alt={`Converted ${item.name}`} className="max-h-56 w-full object-contain" />
                  </div>
                  <div className="flex flex-col gap-3 p-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-fg" title={item.resultName}>
                        {item.resultName}
                      </p>
                      <p className="text-xs text-muted">
                        {item.width && item.height ? `${item.width} × ${item.height}` : item.name}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-ghost" onClick={() => setCompareId(item.id)}>
                        Compare
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => item.resultBlob && item.resultName && downloadBlob(item.resultBlob, item.resultName)}
                      >
                        Download
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>

      <p className="mx-auto max-w-6xl px-4 pb-24 text-center text-xs leading-relaxed text-muted sm:px-6 lg:pb-8">
        Works best in Chrome or Edge. Very large images are filtered at 2048px on the long side, then scaled back to
        the original pixel size. Clear results when you are finished to free memory.
      </p>

      {compareItem?.resultUrl ? (
        <CompareDialog
          file={compareItem.file}
          resultUrl={compareItem.resultUrl}
          name={compareItem.name}
          onClose={() => setCompareId(null)}
        />
      ) : null}
    </div>
  );
}

function Slider({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-fg">{label}</span>
        <span className="text-sm tabular-nums text-muted">{value}</span>
      </span>
      <input
        className="studio-range"
        type="range"
        min={0}
        max={100}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 48 48" className="size-12 shrink-0" aria-hidden="true">
      <rect x="3" y="3" width="42" height="42" rx="12" className="fill-card stroke-line" strokeWidth="2" />
      <path d="M14 33V16h8.2c4.7 0 7.6 2.7 7.6 6.7S26.9 29.4 22.2 29.4H18V33H14Z" className="fill-fg" />
      <circle cx="34" cy="16" r="3" className="fill-accent" />
    </svg>
  );
}

function CompareDialog({
  file,
  resultUrl,
  name,
  onClose,
}: {
  file: File;
  resultUrl: string;
  name: string;
  onClose: () => void;
}) {
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setBeforeUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-desk/80 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`Compare ${name}`}
    >
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-line bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-display text-2xl text-fg">Before and after</h2>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <figure className="overflow-hidden rounded-2xl bg-desk">
            {beforeUrl ? <img loading="lazy" decoding="async" src={beforeUrl} alt={`Original ${name}`} className="max-h-[60vh] w-full object-contain" /> : null}
            <figcaption className="px-3 py-2 text-sm text-muted">Before</figcaption>
          </figure>
          <figure className="overflow-hidden rounded-2xl bg-desk">
            <img loading="lazy" decoding="async" src={resultUrl} alt={`Converted ${name}`} className="max-h-[60vh] w-full object-contain" />
            <figcaption className="px-3 py-2 text-sm text-muted">After</figcaption>
          </figure>
        </div>
      </div>
    </div>
  );
}
