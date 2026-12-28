function paintFrame(width: number, height: number, portrait: boolean): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not draw the demo still.");

  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, "#16315f");
  sky.addColorStop(0.42, "#d4654e");
  sky.addColorStop(1, "#f0c56a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "#ffe6b0";
  ctx.beginPath();
  ctx.arc(width * 0.72, height * 0.28, Math.min(width, height) * 0.09, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#1d2a22";
  ctx.beginPath();
  ctx.moveTo(0, height * 0.62);
  ctx.quadraticCurveTo(width * 0.25, height * 0.48, width * 0.48, height * 0.66);
  ctx.quadraticCurveTo(width * 0.72, height * 0.84, width, height * 0.58);
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.fill();

  const blockW = portrait ? width * 0.28 : width * 0.16;
  ctx.fillStyle = "#1a1614";
  ctx.fillRect(width * 0.08, height * 0.46, blockW, height * 0.42);
  ctx.fillStyle = "#f2c56e";
  const cols = 3;
  const rows = portrait ? 6 : 4;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      ctx.fillRect(
        width * 0.1 + x * (blockW / 3.4),
        height * 0.5 + y * (height * 0.055),
        blockW * 0.16,
        height * 0.032,
      );
    }
  }

  const cx = width * (portrait ? 0.62 : 0.46);
  const cy = height * (portrait ? 0.42 : 0.48);
  const head = Math.min(width, height) * (portrait ? 0.11 : 0.09);
  ctx.fillStyle = "#2a211c";
  ctx.fillRect(cx - head * 1.05, cy - head * 1.35, head * 2.1, head * 0.55);
  ctx.fillStyle = "#f0c2a0";
  ctx.beginPath();
  ctx.ellipse(cx, cy, head * 0.82, head, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1a1a1a";
  ctx.beginPath();
  ctx.arc(cx - head * 0.32, cy - head * 0.05, head * 0.08, 0, Math.PI * 2);
  ctx.arc(cx + head * 0.32, cy - head * 0.05, head * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#7a3040";
  ctx.lineWidth = Math.max(2, head * 0.06);
  ctx.beginPath();
  ctx.arc(cx, cy + head * 0.28, head * 0.22, 0.15, Math.PI - 0.15);
  ctx.stroke();
  ctx.fillStyle = "#c0392b";
  ctx.fillRect(cx - head * 0.9, cy + head * 1.05, head * 1.8, head * 2.3);
  return canvas;
}

async function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("Could not save the demo still."))), "image/png");
  });
  return new File([blob], name, { type: "image/png" });
}

export async function createDemoStills(): Promise<File[]> {
  const wide = await canvasFile(paintFrame(1280, 720, false), "demo-landscape.png");
  const tall = await canvasFile(paintFrame(720, 1280, true), "demo-portrait.png");
  return [wide, tall];
}
