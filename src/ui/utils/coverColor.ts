/**
 * 封面取色工具（参照 iOS CoverColorExtractor.swift 的 32x32 降采样 + 量化分桶 + HSB 钳制算法）
 * 严格遵循 BRIEF 规格：封面取色只作强调色（--accent），不篡改整体页面背景底色。
 */

export interface ExtractedAccent {
  hex: string;
  rgb: string;
  contrast: string;
}

const accentCache = new Map<string, ExtractedAccent | null>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToHsb(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function hsbToRgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

function relativeLuminance(r: number, g: number, b: number): number {
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function extractFromPixels(data: Uint8ClampedArray, isDark: boolean): ExtractedAccent | null {
  const buckets = new Map<number, { rSum: number; gSum: number; bSum: number; weight: number }>();
  const pixelCount = Math.floor(data.length / 4);

  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    if (data[off + 3] < 128) continue;
    const r = data[off] / 255;
    const g = data[off + 1] / 255;
    const b = data[off + 2] / 255;
    const [, s, v] = rgbToHsb(r, g, b);
    if (v < 0.12 || (v > 0.94 && s < 0.12) || s < 0.1) continue;

    const weight = 0.35 + s * 0.65;
    const key = ((data[off] >> 4) << 8) | ((data[off + 1] >> 4) << 4) | (data[off + 2] >> 4);
    const bucket = buckets.get(key) ?? { rSum: 0, gSum: 0, bSum: 0, weight: 0 };
    bucket.rSum += r * weight;
    bucket.gSum += g * weight;
    bucket.bSum += b * weight;
    bucket.weight += weight;
    buckets.set(key, bucket);
  }

  if (buckets.size === 0) return null;

  let best = { rSum: 0, gSum: 0, bSum: 0, weight: -1 };
  for (const b of buckets.values()) {
    if (b.weight > best.weight) best = b;
  }

  const [h, s, v] = rgbToHsb(
    clamp(best.rSum / best.weight, 0, 1),
    clamp(best.gSum / best.weight, 0, 1),
    clamp(best.bSum / best.weight, 0, 1),
  );

  // 根据深浅色模式钳制明度与饱和度，保证强调色可读且不刺眼
  const [cr, cg, cb] = hsbToRgb(
    h,
    clamp(s, 0.38, isDark ? 0.72 : 0.78),
    clamp(v, isDark ? 0.66 : 0.38, isDark ? 0.9 : 0.68),
  );

  const R = Math.round(cr * 255);
  const G = Math.round(cg * 255);
  const B = Math.round(cb * 255);
  const hex = `#${R.toString(16).padStart(2, '0')}${G.toString(16).padStart(2, '0')}${B.toString(16).padStart(2, '0')}`;
  const contrast = relativeLuminance(cr, cg, cb) > 0.42 ? '#111315' : '#ffffff';
  return { hex, rgb: `${R}, ${G}, ${B}`, contrast };
}

export async function extractCoverAccent(coverUrl: string | undefined, isDark: boolean): Promise<ExtractedAccent | null> {
  if (!coverUrl || typeof document === 'undefined') return null;
  const cacheKey = `${isDark ? 'dark' : 'light'}:${coverUrl}`;
  if (accentCache.has(cacheKey)) {
    return accentCache.get(cacheKey) ?? null;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    const finish = (result: ExtractedAccent | null) => {
      accentCache.set(cacheKey, result);
      resolve(result);
    };

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return finish(null);
        ctx.drawImage(img, 0, 0, 32, 32);
        const pixels = ctx.getImageData(0, 0, 32, 32).data;
        finish(extractFromPixels(pixels, isDark));
      } catch {
        // 跨域封面未返回 CORS 响应头时静默回退预设主题强调色，不报错干扰用户
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = coverUrl;
  });
}
