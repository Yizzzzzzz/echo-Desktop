/**
 * 情绪进度条与高潮标记占位渲染逻辑
 * 对照安卓 MoodPalette.kt / strings_mood.xml 与 iOS MoodProgressRendering.swift：
 * - 17 种标准音乐情绪标签与深浅色自适应配色
 * - 高潮鼓起段（ChorusSpan）与点击跳转位置
 * - 当前一期核心未包含本地 PCM 音频分析管线，因此在曲目时长 >= 45s 时提供确定性占位高潮段与情绪色带，
 *   并在 UI 提示中明确标注为「占位预览」，便于后续接入真实音频分析结果无缝替换。
 */

import type { Track } from '../../core';

export type MusicMoodKey =
  | 'happy'
  | 'energetic'
  | 'euphoric'
  | 'passionate'
  | 'confident'
  | 'sweet'
  | 'romantic'
  | 'healing'
  | 'relaxed'
  | 'calm'
  | 'dreamy'
  | 'longing'
  | 'lonely'
  | 'sad'
  | 'heartbroken'
  | 'melancholy'
  | 'tense';

export interface MoodDefinition {
  key: MusicMoodKey;
  label: string;
  lightColor: string;
  darkColor: string;
}

export interface ChorusSpanPlaceholder {
  startSec: number;
  endSec: number;
  peakSec: number;
  startFrac: number;
  endFrac: number;
  peakFrac: number;
  isPrimary: boolean;
}

export interface MoodProgressPreview {
  primary: MoodDefinition;
  secondary: MoodDefinition;
  spans: ChorusSpanPlaceholder[];
  isPlaceholder: boolean;
}

export const MOOD_DEFINITIONS: Record<MusicMoodKey, MoodDefinition> = {
  happy: { key: 'happy', label: '欢快', lightColor: '#D49A1A', darkColor: '#F3C853' },
  energetic: { key: 'energetic', label: '动感', lightColor: '#DE6E18', darkColor: '#FFA152' },
  euphoric: { key: 'euphoric', label: '亢奋', lightColor: '#D63876', darkColor: '#FF75A8' },
  passionate: { key: 'passionate', label: '激昂', lightColor: '#CE4227', darkColor: '#FF7C62' },
  confident: { key: 'confident', label: '自信', lightColor: '#9E3EC8', darkColor: '#D182F7' },
  sweet: { key: 'sweet', label: '甜蜜', lightColor: '#D46273', darkColor: '#FFA1AF' },
  romantic: { key: 'romantic', label: '浪漫', lightColor: '#CF4D68', darkColor: '#FF869E' },
  healing: { key: 'healing', label: '治愈', lightColor: '#259B6B', darkColor: '#5ED9A6' },
  relaxed: { key: 'relaxed', label: '放松', lightColor: '#24949B', darkColor: '#67D3DA' },
  calm: { key: 'calm', label: '安静', lightColor: '#457FB3', darkColor: '#82B9EE' },
  dreamy: { key: 'dreamy', label: '梦幻', lightColor: '#8654C4', darkColor: '#BA92F2' },
  longing: { key: 'longing', label: '思念', lightColor: '#A94B8B', darkColor: '#DE88C1' },
  lonely: { key: 'lonely', label: '孤独', lightColor: '#675AB8', darkColor: '#A398EA' },
  sad: { key: 'sad', label: '伤感', lightColor: '#4765B8', darkColor: '#85A2F0' },
  heartbroken: { key: 'heartbroken', label: '心碎', lightColor: '#AE3347', darkColor: '#E57485' },
  melancholy: { key: 'melancholy', label: '忧郁', lightColor: '#6B6082', darkColor: '#A59AB8' },
  tense: { key: 'tense', label: '紧张', lightColor: '#759624', darkColor: '#B5D65A' },
};

const MOOD_LIST = Object.values(MOOD_DEFINITIONS);

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function inferMoodFromTitle(text: string): MusicMoodKey | null {
  const s = text.toLowerCase();
  if (/夜|晚安|眠|静|钢琴|轻音乐|睡眠|rain|night|calm/.test(s)) return 'calm';
  if (/梦|星|云|雾|海|dream|star/.test(s)) return 'dreamy';
  if (/爱|恋|吻|甜|心动|love|sweet/.test(s)) return 'romantic';
  if (/泪|伤|痛|离别|遗憾|失恋|sad|cry/.test(s)) return 'sad';
  if (/燃|摇滚|电音|dj|remix|rock|live|dance/.test(s)) return 'energetic';
  if (/治|暖|风|晴|光|夏|sun|heal/.test(s)) return 'healing';
  if (/孤|独|寂寞|alone|lonely/.test(s)) return 'lonely';
  if (/思|念|怀念|往事|回忆/.test(s)) return 'longing';
  return null;
}

/**
 * 为当前曲目生成占位情绪色与高潮区间（对齐移动端 45s-600s 有效时长窗口）
 */
export function buildMoodProgressPreview(
  track: Track | undefined,
  durationSec: number,
): MoodProgressPreview | null {
  if (!track || !Number.isFinite(durationSec) || durationSec < 45 || durationSec > 600) {
    return null;
  }

  const seed = hashString(`${track.platform}:${track.platformId}:${track.title}`);
  const titleHint = inferMoodFromTitle(`${track.title} ${track.album ?? ''}`);
  const primary = titleHint
    ? MOOD_DEFINITIONS[titleHint]
    : MOOD_LIST[seed % MOOD_LIST.length];
  const secondary = MOOD_LIST[(seed + 5) % MOOD_LIST.length];

  // 生成两段典型流行曲结构的高潮占位区间（首项为主高潮）
  const firstStartFrac = 0.27 + ((seed % 7) * 0.012);
  const firstLenFrac = 0.14 + (((seed >> 4) % 4) * 0.012);
  const secondStartFrac = 0.61 + (((seed >> 8) % 6) * 0.012);
  const secondLenFrac = 0.15 + (((seed >> 12) % 4) * 0.012);

  const makeSpan = (startFrac: number, lenFrac: number, isPrimary: boolean): ChorusSpanPlaceholder => {
    const clampedStart = Math.max(0.15, Math.min(0.8, startFrac));
    const clampedEnd = Math.min(0.94, clampedStart + lenFrac);
    const peakFrac = clampedStart + (clampedEnd - clampedStart) * 0.52;
    return {
      startFrac: clampedStart,
      endFrac: clampedEnd,
      peakFrac,
      startSec: clampedStart * durationSec,
      endSec: clampedEnd * durationSec,
      peakSec: peakFrac * durationSec,
      isPrimary,
    };
  };

  // 主高潮排首位（与安卓/iOS ChorusMarkers 语义一致：首项为主高潮）
  const spans: ChorusSpanPlaceholder[] = [
    makeSpan(secondStartFrac, secondLenFrac, true),
    makeSpan(firstStartFrac, firstLenFrac, false),
  ];

  return {
    primary,
    secondary,
    spans,
    isPlaceholder: true,
  };
}

// 对照 ChorusSwell 的平滑轮廓，次高潮高度减半，峰顶上下各抬高 3.2px。
// 只在曲目预览变化时构建，播放时仅移动颜色分界。
export function swellContour(spans: ChorusSpanPlaceholder[]): string {
  const points = [{ x: 0, lift: 0 }];
  for (const span of [...spans].sort((a, b) => a.startFrac - b.startFrac)) {
    for (let i = -16; i <= 16; i++) {
      const t = Math.abs(i) / 16;
      const edge = i < 0 ? span.startFrac : span.endFrac;
      const x = span.peakFrac + (edge - span.peakFrac) * t;
      const lift = (1 - t * t * (3 - 2 * t)) * (span.isPrimary ? 3.2 : 1.6);
      points.push({ x, lift });
    }
  }
  points.push({ x: 1, lift: 0 });
  const upper = points.map(({ x, lift }) => `${(100 * x).toFixed(3)}% ${(3.2 - lift).toFixed(2)}px`);
  const lower = points.reverse().map(({ x, lift }) =>
    `${(100 * x).toFixed(3)}% calc(100% - ${(3.2 - lift).toFixed(2)}px)`);
  return `polygon(${[...upper, ...lower].join(',')})`;
}
