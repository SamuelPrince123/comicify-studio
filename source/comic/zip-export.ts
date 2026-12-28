import { Zip, ZipPassThrough } from "fflate";
import { uniqueFileName } from "./types";

// Streams one image at a time into the archive so the page stays responsive
// and the images are not all copied into memory together.
export async function zipImages(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const used = new Set<string>();
  const parts: BlobPart[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else parts.push(new Blob([chunk as BlobPart]));
  });
  for (const file of files) {
    const entry = new ZipPassThrough(uniqueFileName(file.name.replace(/[\\/]/g, "_"), used));
    zip.add(entry);
    entry.push(new Uint8Array(await file.blob.arrayBuffer()), true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  zip.end();
  if (failure) throw failure;
  return new Blob(parts, { type: "application/zip" });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
