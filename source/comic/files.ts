const EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function isSupportedImage(file: { name: string; type: string }): boolean {
  if (TYPES.has(file.type)) return true;
  return EXTENSIONS.test(file.name);
}

type Entry = FileSystemEntry;

function readFile(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    entry.file(
      (file) => resolve(file),
      () => resolve(null),
    );
  });
}

function readBatch(reader: FileSystemDirectoryReader): Promise<Entry[]> {
  return new Promise((resolve) => {
    reader.readEntries(
      (entries) => resolve(entries),
      () => resolve([]),
    );
  });
}

async function collect(entry: Entry, into: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await readFile(entry as FileSystemFileEntry);
    if (file && isSupportedImage(file)) into.push(file);
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: Entry[] = [];
  for (;;) {
    const batch = await readBatch(reader);
    if (batch.length === 0) break;
    children.push(...batch);
  }
  for (const child of children) await collect(child, into);
}

export async function filesFromList(list: FileList | File[]): Promise<{ images: File[]; skipped: number }> {
  const images: File[] = [];
  let skipped = 0;
  for (const file of list) {
    if (isSupportedImage(file)) images.push(file);
    else skipped += 1;
  }
  return { images, skipped };
}

export async function filesFromDataTransfer(transfer: DataTransfer): Promise<{ images: File[]; skipped: number }> {
  const items = Array.from(transfer.items ?? []);
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is FileSystemEntry => Boolean(entry));
  if (entries.length > 0) {
    const images: File[] = [];
    for (const entry of entries) await collect(entry, images);
    const dropped = Array.from(transfer.files ?? []);
    const skipped = dropped.length > 0 ? dropped.filter((file) => !isSupportedImage(file)).length : 0;
    return { images, skipped };
  }
  return filesFromList(Array.from(transfer.files ?? []));
}
