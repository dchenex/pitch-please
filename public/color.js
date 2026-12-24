const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrastWithWhite = (rgb) => 1.05 / (luminance(rgb) + 0.05);

/** The average color of RGBA pixel data. Colorful pixels count most, so a cover's black or white background doesn't wash it out. */
export function average(data) {
  const sum = [0, 0, 0];
  let all = 0;
  for (let i = 0; i < data.length; i += 4) {
    const rgb = [data[i], data[i + 1], data[i + 2]];
    const weight = .03 + ((Math.max(...rgb) - Math.min(...rgb)) / 255) ** 2;
    all += weight;
    for (let c = 0; c < 3; c++) sum[c] += rgb[c] * weight;
  }
  return sum.map((total) => total / all);
}

/**
 * The page is a tad darker than the cover's color. A bright one is
 * darkened further, only as far as white text needs to stay readable.
 */
export function shades(rgb) {
  let panel = rgb.map((v) => Math.max(v, 14));
  while (contrastWithWhite(panel) < 4.8) panel = panel.map((v) => v * 0.96);
  return { panel: panel.map(Math.round), page: panel.map((v) => Math.round(v * 0.82)) };
}

const known = new Map();
/** The colors for a song, read from its album cover. Null when it can't be read, or is nearly black. */
export function pictureShades(address) {
  if (!known.has(address)) {
    known.set(address, (async () => {
      const image = new Image();
      image.src = address;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, 32, 32);
      const color = average(context.getImageData(0, 0, 32, 32).data);
      return Math.max(...color) < 45 ? null : shades(color);
    })().catch(() => { known.delete(address); return null; }));
  }
  return known.get(address);
}
