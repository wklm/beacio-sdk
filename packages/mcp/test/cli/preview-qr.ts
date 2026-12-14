import jsQR from 'jsqr';

// Rasterize exactly what a terminal prints, including both half-block rows.
// An independent decoder checks the final payload, with no camera or network.
export function decodeQR(text: string): string | undefined {
  const rows = text.split('\n').filter(Boolean);
  const scale = 6;
  const width = rows[0].length * scale;
  const height = rows.length * scale * 2;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    const row = rows[Math.floor(y / (scale * 2))];
    const half = Math.floor(y / scale) % 2 === 0 ? '▀' : '▄';
    for (let x = 0; x < width; x++) {
      const glyph = row[Math.floor(x / scale)];
      if (glyph === '█' || glyph === half) {
        const offset = (y * width + x) * 4;
        pixels.fill(0, offset, offset + 3);
      }
    }
  }
  return jsQR(pixels, width, height)?.data;
}
