export type StyleId = "classic" | "comic";

export type Settings = {
  intensity: number;
  outline: number;
  color: number;
  contrast: number;
  brightness: number;
};

export type LoadLevel = 1 | 2 | 3;

export const DEFAULT_SETTINGS: Settings = {
  intensity: 58,
  outline: 46,
  color: 64,
  contrast: 56,
  brightness: 50,
};

export const MAX_EDGE = 2048;
export const PREVIEW_EDGE = 480;

export type WorkerRequest = {
  id: string;
  bitmap: ImageBitmap;
  style: StyleId;
  settings: Settings;
  maxEdge: number;
};

export type WorkerResponse =
  | { id: string; ok: true; blob: Blob }
  | { id: string; ok: false; error: string };

export function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, value));
}

export function normalizeSettings(input: Partial<Settings> | null | undefined): Settings {
  return {
    intensity: clampUnit(input?.intensity ?? DEFAULT_SETTINGS.intensity, DEFAULT_SETTINGS.intensity),
    outline: clampUnit(input?.outline ?? DEFAULT_SETTINGS.outline, DEFAULT_SETTINGS.outline),
    color: clampUnit(input?.color ?? DEFAULT_SETTINGS.color, DEFAULT_SETTINGS.color),
    contrast: clampUnit(input?.contrast ?? DEFAULT_SETTINGS.contrast, DEFAULT_SETTINGS.contrast),
    brightness: clampUnit(input?.brightness ?? DEFAULT_SETTINGS.brightness, DEFAULT_SETTINGS.brightness),
  };
}

export function outputFileName(original: string, style: StyleId): string {
  const clean = original.replace(/\\/g, "/").split("/").pop() || "image";
  const dot = clean.lastIndexOf(".");
  const base = (dot > 0 ? clean.slice(0, dot) : clean).trim() || "image";
  const suffix = style === "classic" ? "_cartoon" : "_comic";
  return `${base}${suffix}.png`;
}

export function uniqueFileName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  let next = `${base}-${n}${ext}`;
  while (used.has(next)) {
    n += 1;
    next = `${base}-${n}${ext}`;
  }
  used.add(next);
  return next;
}
