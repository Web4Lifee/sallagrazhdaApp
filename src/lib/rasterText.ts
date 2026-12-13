/**
 * Text drawn as a black-and-white picture for the thermal printer, so it can print smaller than
 * the printer's own fonts (many cheap printers have only one size). Web only: it draws on a canvas.
 */

export type Bitmap = {
  /** Bytes per row; each byte is 8 dots, the leftmost in the highest bit. */
  widthBytes: number;
  height: number;
  /** 1 = black. */
  data: Uint8Array;
};

/** Below this brightness (0–255) a dot prints black. A little generous, so thin strokes stay. */
const INK = 160;

/**
 * `text` wrapped to `maxWidth` dots and drawn `fontPx` dots high. Null where there is no canvas
 * (the phone app), so the caller can print it another way.
 */
export function textBitmap(text: string, maxWidth: number, fontPx: number): Bitmap | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const font = `600 ${fontPx}px sans-serif`;
  ctx.font = font;
  const lines = wrapToWidth(text, maxWidth, (s) => ctx.measureText(s).width);
  if (!lines.length) return null;

  const lineHeight = Math.round(fontPx * 1.3);
  canvas.width = maxWidth;
  canvas.height = lines.length * lineHeight;
  // Resizing a canvas resets its drawing state, so set everything again.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  ctx.font = font;
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, 0, i * lineHeight + lineHeight / 2));

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const rowBytes = Math.ceil(canvas.width / 8);
  const packed = new Uint8Array(rowBytes * canvas.height);
  let usedBytes = 1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const p = (y * canvas.width + x) * 4;
      if ((pixels[p]! + pixels[p + 1]! + pixels[p + 2]!) / 3 < INK) {
        packed[y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
        usedBytes = Math.max(usedBytes, (x >> 3) + 1);
      }
    }
  }

  // Send only as wide as the text reaches: less to send over Bluetooth.
  const data = new Uint8Array(usedBytes * canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    data.set(packed.subarray(y * rowBytes, y * rowBytes + usedBytes), y * usedBytes);
  }
  return { widthBytes: usedBytes, height: canvas.height, data };
}

/** Splits text into lines no wider than `maxWidth`, at spaces where possible. */
function wrapToWidth(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ').filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // A word wider than the paper: cut it where it no longer fits.
      line = '';
      for (const ch of word) {
        if (line && measure(line + ch) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += ch;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}
