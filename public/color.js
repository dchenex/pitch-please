const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrastWithWhite = (rgb) => 1.05 / (luminance(rgb) + 0.05);

/** The average color of RGBA pixel data. */
export function average(data) {
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  return sum.map((total) => total / (data.length / 4));
}

/**
 * The page is a tad darker than the video's average color. A bright video is
 * darkened further, only as far as white text needs to stay readable.
 */
export function shades(rgb) {
  let panel = rgb.map((v) => Math.max(v, 14));
  while (contrastWithWhite(panel) < 4.8) panel = panel.map((v) => v * 0.96);
  return { panel: panel.map(Math.round), page: panel.map((v) => Math.round(v * 0.82)) };
}

const known = new Map();
/** The colors for one video, read from its thumbnail. Null when it can't be read. */
export function videoShades(videoId) {
  if (!known.has(videoId)) {
    known.set(videoId, (async () => {
      const image = new Image();
      image.src = `/api/thumb/${videoId}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, 32, 18);
      return shades(average(context.getImageData(0, 0, 32, 18).data));
    })().catch(() => { known.delete(videoId); return null; }));
  }
  return known.get(videoId);
}
