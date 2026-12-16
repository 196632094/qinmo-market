// 自定义主题色：把任意颜色换算成 Tailwind 用的 primary-50~900 色阶。
// 变量格式是 "r g b"，配合 tailwind.config.js 里的 rgb(var(--primary-600) / <alpha-value>)。

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

export const normalizeHex = (value: string): string | null => {
  const raw = String(value || '').trim();
  const match = raw.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return null;
  const digits = match[1].toLowerCase();
  return `#${digits.length === 3 ? digits.split('').map(d => d + d).join('') : digits}`;
};

const hexToRgb = (hex: string): [number, number, number] => {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
};

const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  const hue = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  if (s === 0) {
    const gray = Math.round(l * 255);
    return [gray, gray, gray];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue(p, q, h + 1 / 3) * 255),
    Math.round(hue(p, q, h) * 255),
    Math.round(hue(p, q, h - 1 / 3) * 255),
  ];
};

// 选中的颜色原样作为 600（按钮、链接的主色），其余档位只调明度
export const buildPrimaryPalette = (hex: string): Record<string, string> => {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const stops: Record<string, number> = {
    50: 0.97,
    100: 0.93,
    200: 0.85,
    300: 0.75,
    400: 0.64,
    500: clamp(l + 0.06),
    600: l,
    700: clamp(l - 0.08),
    800: clamp(l - 0.16),
    900: clamp(l - 0.24),
  };
  const palette: Record<string, string> = {};
  for (const [stop, lightness] of Object.entries(stops)) {
    const [pr, pg, pb] = hslToRgb(h, s, lightness);
    palette[`--primary-${stop}`] = `${pr} ${pg} ${pb}`;
  }
  return palette;
};
