<script setup lang="ts">
/**
 * 听歌统计看板（接入 src/core/listening.ts + src/core/store.ts 分桶数据）
 * - 统计口径：真实出声时长（暂停/缓冲/拖动/静音/零音量不计），单次收听满 30 秒或自然播完记 1 次
 * - 直接展示 getStats() 的 byDay（按天）、byHour（24 小时）、byTrack（按歌曲）时长与次数分桶
 * - 简洁纯色扁平样式，无渐变、无毛玻璃按钮
 */
import { computed, ref } from 'vue';
import { getStats, player, type Track } from '../../core';
import { appStore, clearAllListeningStats, playTrackList, trackKey } from '../state/appStore';
import {
  formatListeningDuration,
  formatTime,
  getPlatformBadgeStyle,
  getPlatformColor,
  getPlatformLabel,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import TrackMenu from '../components/TrackMenu.vue';
import Icons from '../components/Icons.vue';

interface BucketTotals {
  plays: number;
  seconds: number;
}

interface DayBarItem {
  key: string;
  shortLabel: string;
  plays: number;
  seconds: number;
  value: number;
  heightPct: number;
}

interface HourBarItem {
  hour: number;
  label: string;
  plays: number;
  seconds: number;
  value: number;
  heightPct: number;
}

interface WeekdayBarItem {
  dayIndex: number;
  label: string;
  plays: number;
  seconds: number;
  value: number;
  heightPct: number;
}

interface TrackBucketRow {
  id: string;
  title: string;
  artist: string;
  platform: string;
  cover?: string;
  plays: number;
  seconds: number;
  track?: Track;
}

type DayRange = '7d' | '14d' | '30d' | 'all';
type MetricMode = 'seconds' | 'plays';
type RhythmView = 'weekday' | 'hourly';

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const dayRange = ref<DayRange>('14d');
const dayMetric = ref<MetricMode>('seconds');
const rhythmView = ref<RhythmView>('weekday');
const rhythmMetric = ref<MetricMode>('seconds');
const trackSort = ref<MetricMode>('seconds');
const trackExpanded = ref(false);
const sideTab = ref<'recent' | 'artists'>('recent');
const selectedDayKey = ref<string | null>(null);
const selectedWeekday = ref<number | null>(null);
const selectedHour = ref<number | null>(null);
const clearStep = ref<0 | 1 | 2 | 3>(0);

function toLocalDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDateKeyWeekday(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  const day = d.getDay();
  return day === 0 ? 6 : day - 1;
}

function toTruePercent(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0;
  return Number(((value / max) * 100).toFixed(2));
}

function shortDateLabel(key: string): string {
  const parts = key.split('-');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}`;
  return key;
}

function safeBucket(raw: BucketTotals | undefined): BucketTotals {
  if (!raw) return { plays: 0, seconds: 0 };
  const plays = Number.isFinite(raw.plays) && raw.plays > 0 ? raw.plays : 0;
  const seconds = Number.isFinite(raw.seconds) && raw.seconds > 0 ? raw.seconds : 0;
  return { plays, seconds };
}

const stats = computed(() => {
  void appStore.statsVersion;
  try {
    const raw = getStats();
    return {
      totalPlays: raw.totalPlays || 0,
      totalSeconds: raw.totalSeconds || 0,
      byPlatform: raw.byPlatform ?? ({} as Record<string, number>),
      recent: Array.isArray(raw.recent) ? raw.recent : ([] as Track[]),
      byTrack: raw.byTrack ?? ({} as Record<string, BucketTotals>),
      byDay: raw.byDay ?? ({} as Record<string, BucketTotals>),
      byHour: raw.byHour ?? ({} as Record<string, BucketTotals>),
      byWeekday: raw.byWeekday ?? ({} as Record<string, BucketTotals>),
    };
  } catch {
    return {
      totalPlays: 0,
      totalSeconds: 0,
      byPlatform: {} as Record<string, number>,
      recent: [] as Track[],
      byTrack: {} as Record<string, BucketTotals>,
      byDay: {} as Record<string, BucketTotals>,
      byHour: {} as Record<string, BucketTotals>,
      byWeekday: {} as Record<string, BucketTotals>,
    };
  }
});

const hasAnyStats = computed(() => {
  const s = stats.value;
  return (
    s.totalPlays > 0 ||
    s.totalSeconds > 0 ||
    Object.keys(s.byTrack).length > 0 ||
    Object.keys(s.byDay).length > 0 ||
    Object.keys(s.byHour).length > 0 ||
    Object.keys(s.byWeekday).length > 0 ||
    Object.keys(s.byPlatform).length > 0 ||
    appStore.playEvents.length > 0
  );
});

const todayKey = computed(() => {
  void appStore.statsVersion;
  return toLocalDateKey(new Date());
});

const todayTotals = computed(() => safeBucket(stats.value.byDay[todayKey.value]));

const activeDaysCount = computed(
  () =>
    Object.values(stats.value.byDay).filter((b) => {
      const s = safeBucket(b);
      return s.seconds > 0 || s.plays > 0;
    }).length,
);

// 1) 按天分桶（byDay）
const dayBars = computed<DayBarItem[]>(() => {
  const byDay = stats.value.byDay;
  let keys: string[] = [];

  if (dayRange.value === 'all') {
    keys = Object.entries(byDay)
      .filter(([, b]) => {
        const s = safeBucket(b);
        return s.seconds > 0 || s.plays > 0;
      })
      .map(([k]) => k)
      .sort();
  } else {
    const days = dayRange.value === '7d' ? 7 : dayRange.value === '14d' ? 14 : 30;
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      keys.push(toLocalDateKey(d));
    }
  }

  const rows = keys.map((key) => {
    const b = safeBucket(byDay[key]);
    const value = dayMetric.value === 'seconds' ? b.seconds : b.plays;
    return { key, shortLabel: shortDateLabel(key), plays: b.plays, seconds: b.seconds, value };
  });

  const max = Math.max(0, ...rows.map((r) => r.value));
  return rows.map((r) => ({
    ...r,
    heightPct: toTruePercent(r.value, max),
  }));
});

const dayRangeTotals = computed(() => {
  let seconds = 0;
  let plays = 0;
  let peak: DayBarItem | null = null;
  for (const item of dayBars.value) {
    seconds += item.seconds;
    plays += item.plays;
    if (item.value > 0 && (!peak || item.value > peak.value)) peak = item;
  }
  return { seconds, plays, peak };
});

const activeDayDetail = computed(() => {
  if (selectedDayKey.value) {
    const found = dayBars.value.find((d) => d.key === selectedDayKey.value);
    if (found) return found;
  }
  return dayRangeTotals.value.peak;
});

// 2a) 按星期分布（优先直接读取 core getStats().byWeekday，周一为 0；若为空再回退 byDay / 本地事件）
const weekdayAggregation = computed(() => {
  const buckets = Array.from({ length: 7 }, () => ({ plays: 0, seconds: 0 }));
  let hasBucketData = false;

  for (let i = 0; i < 7; i++) {
    const b = safeBucket(stats.value.byWeekday[String(i)]);
    if (b.seconds > 0 || b.plays > 0) {
      hasBucketData = true;
      buckets[i].plays += b.plays;
      buckets[i].seconds += b.seconds;
    }
  }

  if (!hasBucketData) {
    for (const [key, raw] of Object.entries(stats.value.byDay)) {
      const idx = parseDateKeyWeekday(key);
      if (idx == null) continue;
      const b = safeBucket(raw);
      if (b.seconds > 0 || b.plays > 0) {
        hasBucketData = true;
        buckets[idx].plays += b.plays;
        buckets[idx].seconds += b.seconds;
      }
    }
  }

  let fromLegacyEvents = false;
  if (!hasBucketData && appStore.playEvents.length > 0) {
    fromLegacyEvents = true;
    for (const ev of appStore.playEvents) {
      const d = new Date(ev.playedAt);
      if (Number.isNaN(d.getTime())) continue;
      const day = d.getDay();
      const idx = day === 0 ? 6 : day - 1;
      buckets[idx].plays += 1;
      buckets[idx].seconds += Number.isFinite(ev.seconds) && ev.seconds > 0 ? ev.seconds : 0;
    }
  }

  const rows = buckets.map((b, dayIndex) => {
    const value = rhythmMetric.value === 'seconds' ? b.seconds : b.plays;
    return {
      dayIndex,
      label: WEEKDAY_LABELS[dayIndex],
      plays: b.plays,
      seconds: b.seconds,
      value,
    };
  });
  const max = Math.max(0, ...rows.map((r) => r.value));
  const bars: WeekdayBarItem[] = rows.map((r) => ({
    ...r,
    heightPct: toTruePercent(r.value, max),
  }));
  return { bars, fromLegacyEvents };
});

const weekdayBars = computed(() => weekdayAggregation.value.bars);

const peakWeekday = computed(() => {
  let peak: WeekdayBarItem | null = null;
  for (const item of weekdayBars.value) {
    if (item.value > 0 && (!peak || item.value > peak.value)) peak = item;
  }
  return peak;
});

const activeWeekdayDetail = computed(() => {
  if (selectedWeekday.value != null) {
    return weekdayBars.value[selectedWeekday.value] ?? null;
  }
  return peakWeekday.value;
});

// 2b) 24 小时分桶（byHour）
const hourBars = computed<HourBarItem[]>(() => {
  const byHour = stats.value.byHour;
  const rows = Array.from({ length: 24 }, (_, hour) => {
    const b = safeBucket(byHour[String(hour)]);
    const value = rhythmMetric.value === 'seconds' ? b.seconds : b.plays;
    return {
      hour,
      label: String(hour).padStart(2, '0'),
      plays: b.plays,
      seconds: b.seconds,
      value,
    };
  });
  const max = Math.max(0, ...rows.map((r) => r.value));
  return rows.map((r) => ({
    ...r,
    heightPct: toTruePercent(r.value, max),
  }));
});

const peakHour = computed(() => {
  let peak: HourBarItem | null = null;
  for (const item of hourBars.value) {
    if (item.value > 0 && (!peak || item.value > peak.value)) peak = item;
  }
  return peak;
});

const activeHourDetail = computed(() => {
  if (selectedHour.value != null) {
    return hourBars.value[selectedHour.value] ?? null;
  }
  return peakHour.value;
});

// 3) 曲目元信息索引（用于将 byTrack 的 trackIdentity 映射回真实歌曲信息）
const trackCatalog = computed(() => {
  const tracksById = new Map<string, Track>();
  const register = (t: Track | undefined | null) => {
    if (!t) return;
    const key = trackKey(t);
    if (key && !tracksById.has(key)) tracksById.set(key, t);
  };

  for (const t of stats.value.recent) register(t);
  for (const t of appStore.localRecent) register(t);
  register(player.state.current);
  for (const t of player.state.queue) register(t);
  for (const t of appStore.likedTracks) register(t);
  for (const pl of appStore.localPlaylists) {
    for (const t of pl.tracks) register(t);
  }
  for (const d of appStore.downloads) register(d.track);
  for (const r of Object.values(appStore.ximalayaResumes)) register(r.track);

  const eventFallback = new Map<string, { platform: string; title: string; artist: string }>();
  for (const ev of appStore.playEvents) {
    if (ev.trackId && !eventFallback.has(ev.trackId)) {
      eventFallback.set(ev.trackId, {
        platform: ev.platform,
        title: ev.title,
        artist: ev.artist,
      });
    }
  }

  return { tracksById, eventFallback };
});

// 4) 按歌曲分桶（byTrack）
const trackRankings = computed<TrackBucketRow[]>(() => {
  const { tracksById, eventFallback } = trackCatalog.value;
  const rows: TrackBucketRow[] = [];

  for (const [id, raw] of Object.entries(stats.value.byTrack)) {
    const { plays, seconds } = safeBucket(raw);
    if (plays <= 0 && seconds <= 0) continue;
    const track = tracksById.get(id);
    const ev = eventFallback.get(id);
    const [rawPlatform = '', ...rest] = id.split(':');
    const fallbackId = rest.join(':') || id;

    rows.push({
      id,
      title: track?.title || ev?.title || `曲目 ${fallbackId}`,
      artist: track?.artist || ev?.artist || '未知歌手',
      platform: track?.platform || ev?.platform || rawPlatform,
      cover: track?.cover,
      plays,
      seconds,
      track,
    });
  }

  return rows.sort((a, b) => {
    if (trackSort.value === 'seconds') {
      return b.seconds - a.seconds || b.plays - a.plays;
    }
    return b.plays - a.plays || b.seconds - a.seconds;
  });
});

const visibleTrackRankings = computed(() =>
  trackExpanded.value ? trackRankings.value : trackRankings.value.slice(0, 15),
);

const playableRankedTracks = computed(() =>
  trackRankings.value.flatMap((row) => (row.track ? [row.track] : [])),
);

function playRankedRow(row: TrackBucketRow): void {
  if (!row.track) return;
  const list = playableRankedTracks.value;
  const idx = list.findIndex((t) => trackKey(t) === row.id);
  if (idx >= 0) void playTrackList(list, idx);
}

// 5) 平台分布（融合 byPlatform 次数 + byTrack 时长）
const platformEntries = computed(() => {
  const map = new Map<string, { plays: number; seconds: number }>();

  for (const [platform, count] of Object.entries(stats.value.byPlatform || {})) {
    if (count > 0) {
      map.set(platform, { plays: count, seconds: 0 });
    }
  }
  for (const [id, raw] of Object.entries(stats.value.byTrack || {})) {
    const { seconds } = safeBucket(raw);
    if (seconds <= 0) continue;
    const platform = id.split(':')[0];
    if (!platform) continue;
    const cur = map.get(platform) ?? { plays: 0, seconds: 0 };
    cur.seconds += seconds;
    map.set(platform, cur);
  }

  const entries = [...map.entries()]
    .filter(([, v]) => v.plays > 0 || v.seconds > 0)
    .sort((a, b) => b[1].seconds - a[1].seconds || b[1].plays - a[1].plays);

  const hasSeconds = entries.some(([, v]) => v.seconds > 0);
  const maxMetric = Math.max(
    0,
    ...entries.map(([, v]) => (hasSeconds ? v.seconds : v.plays)),
  );

  return entries.map(([platform, v]) => {
    const metric = hasSeconds ? v.seconds : v.plays;
    return {
      platform,
      label: getPlatformLabel(platform),
      color: getPlatformColor(platform),
      plays: v.plays,
      seconds: v.seconds,
      percent: toTruePercent(metric, maxMetric),
    };
  });
});

// 统计口径校验：检测是否存在升级前旧版本保留的未分桶历史累计
const hasLegacyTotals = computed(() => {
  let bucketPlays = 0;
  let bucketSeconds = 0;
  for (const raw of Object.values(stats.value.byTrack)) {
    const b = safeBucket(raw);
    bucketPlays += b.plays;
    bucketSeconds += b.seconds;
  }
  return stats.value.totalPlays > bucketPlays || stats.value.totalSeconds > bucketSeconds + 1;
});

// 6) 常听歌手排行（优先基于 byTrack 真实出声分桶汇总）
const topArtists = computed(() => {
  const map = new Map<string, { artist: string; plays: number; seconds: number }>();
  for (const row of trackRankings.value) {
    const key = row.artist.trim();
    if (!key || key === '未知歌手') continue;
    const cur = map.get(key) ?? { artist: key, plays: 0, seconds: 0 };
    cur.plays += row.plays;
    cur.seconds += row.seconds;
    map.set(key, cur);
  }
  if (map.size === 0) {
    for (const ev of appStore.playEvents) {
      const key = (ev.artist || '未知歌手').trim();
      const cur = map.get(key) ?? { artist: key, plays: 0, seconds: 0 };
      cur.plays += 1;
      cur.seconds += ev.seconds;
      map.set(key, cur);
    }
  }
  return [...map.values()]
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, 12);
});

function getRecentTrackStats(track: Track): BucketTotals | null {
  const b = safeBucket(stats.value.byTrack[trackKey(track)]);
  return b.seconds > 0 || b.plays > 0 ? b : null;
}

function executeClearEvents(): void {
  clearAllListeningStats();
  selectedDayKey.value = null;
  selectedWeekday.value = null;
  selectedHour.value = null;
  clearStep.value = 0;
}
</script>

<template>
  <div class="stats-page">
    <header class="page-head">
      <div>
        <h1>听歌统计</h1>
        <p class="page-sub">
          新记录仅计入真实出声时长（暂停、缓冲、拖动、静音与零音量不计时），单次收听满 30 秒或自然播完记 1 次；旧版本已累计的播放次数与时长沿用原起播计次口径保留，不补算至分桶明细。
        </p>
      </div>
      <button
        v-if="hasAnyStats"
        type="button"
        class="btn btn-outline btn-sm"
        @click="clearStep = 1"
      >
        <Icons name="trash" :size="15" />
        清空听歌统计
      </button>
    </header>

    <!-- 总览指标卡片（纯色扁平） -->
    <section class="metrics-grid">
      <div class="metric-card card">
        <span class="metric-label">累计播放次数</span>
        <strong class="metric-value tabular">{{ stats.totalPlays }}</strong>
        <span class="metric-sub">
          今日 {{ todayTotals.plays }} 次 ·
          {{ hasLegacyTotals ? '含旧版起播计次累计，新记录满 30 秒/播完计次' : '新记录满 30 秒或自然播完计次' }}
        </span>
      </div>
      <div class="metric-card card">
        <span class="metric-label">累计收听时长</span>
        <strong class="metric-value tabular">{{ formatListeningDuration(stats.totalSeconds) }}</strong>
        <span class="metric-sub">
          今日 {{ formatListeningDuration(todayTotals.seconds) }} ·
          {{ hasLegacyTotals ? '含旧版历史累计，新记录按真实出声计时' : '按真实出声时长累计' }}
        </span>
      </div>
      <div class="metric-card card">
        <span class="metric-label">按歌曲 / 按天分桶</span>
        <strong class="metric-value tabular">{{ trackRankings.length }} 首</strong>
        <span class="metric-sub">已记录 {{ activeDaysCount }} 个活跃收听日</span>
      </div>
      <div class="metric-card card">
        <span class="metric-label">覆盖音乐平台</span>
        <strong class="metric-value tabular">{{ platformEntries.length }}</strong>
        <span class="metric-sub">最近播放 {{ stats.recent.length }} 首</span>
      </div>
    </section>

    <!-- 按天分桶：每日收听时长与次数 -->
    <section class="card panel">
      <div class="panel-head wrap">
        <div>
          <h2 class="panel-title">每日收听分桶（按天）</h2>
          <p class="panel-sub">
            区间合计：{{ formatListeningDuration(dayRangeTotals.seconds) }} · {{ dayRangeTotals.plays }} 次
            <template v-if="activeDayDetail">
              · {{ selectedDayKey ? '已选' : '峰值' }} {{ activeDayDetail.key }}（{{
                formatListeningDuration(activeDayDetail.seconds)
              }}
              · {{ activeDayDetail.plays }} 次）
            </template>
          </p>
        </div>

        <div class="panel-controls">
          <div class="segmented" role="tablist" aria-label="日期范围">
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: dayRange === '7d' }"
              @click="dayRange = '7d'; selectedDayKey = null"
            >
              近 7 天
            </button>
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: dayRange === '14d' }"
              @click="dayRange = '14d'; selectedDayKey = null"
            >
              近 14 天
            </button>
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: dayRange === '30d' }"
              @click="dayRange = '30d'; selectedDayKey = null"
            >
              近 30 天
            </button>
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: dayRange === 'all' }"
              @click="dayRange = 'all'; selectedDayKey = null"
            >
              全部日期
            </button>
          </div>

          <div class="segmented" role="tablist" aria-label="每日统计维度">
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: dayMetric === 'seconds' }"
              @click="dayMetric = 'seconds'"
            >
              按时长
            </button>
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: dayMetric === 'plays' }"
              @click="dayMetric = 'plays'"
            >
              按次数
            </button>
          </div>
        </div>
      </div>

      <div v-if="dayBars.length" class="day-chart-scroll">
        <div
          class="bar-chart"
          :style="{
            gridTemplateColumns: `repeat(${dayBars.length}, minmax(${dayBars.length > 20 ? 22 : 28}px, 1fr))`,
          }"
        >
          <button
            v-for="bar in dayBars"
            :key="bar.key"
            type="button"
            class="bar-col"
            :class="{ selected: selectedDayKey === bar.key }"
            :title="`${bar.key}：${formatListeningDuration(bar.seconds)} · ${bar.plays} 次`"
            @click="selectedDayKey = selectedDayKey === bar.key ? null : bar.key"
          >
            <div class="bar-wrap">
              <div
                v-if="bar.value > 0"
                class="bar-fill"
                :style="{ height: `${bar.heightPct}%` }"
              />
            </div>
            <span class="bar-label tabular">{{ bar.shortLabel }}</span>
          </button>
        </div>
      </div>
      <div v-else class="empty-muted">暂无按天分桶记录，播放音乐后按本地自然日自动累计。</div>
    </section>

    <div class="stats-two-col">
      <!-- 听歌时间节律：按星期分布 / 24 小时分布 -->
      <section class="card panel">
        <div class="panel-head wrap">
          <div>
            <h2 class="panel-title">
              {{ rhythmView === 'weekday' ? '按星期分布' : '24 小时分布' }}
            </h2>
            <p class="panel-sub">
              <template v-if="rhythmView === 'weekday'">
                <template v-if="activeWeekdayDetail">
                  {{ selectedWeekday != null ? '已选' : '峰值' }} {{ activeWeekdayDetail.label }}（{{
                    formatListeningDuration(activeWeekdayDetail.seconds)
                  }}
                  · {{ activeWeekdayDetail.plays }} 次）
                </template>
                <template v-else>按本地自然日汇总周一至周日收听分布</template>
                <template v-if="weekdayAggregation.fromLegacyEvents"> · 当前基于本地事件明细</template>
              </template>
              <template v-else>
                <template v-if="activeHourDetail">
                  {{ selectedHour != null ? '已选' : '峰值' }} {{ activeHourDetail.label }}:00–{{
                    activeHourDetail.label
                  }}:59（{{ formatListeningDuration(activeHourDetail.seconds) }} ·
                  {{ activeHourDetail.plays }} 次）
                </template>
                <template v-else>按跨整点切分记录每小时真实出声时长与次数</template>
              </template>
            </p>
          </div>
          <div class="panel-controls">
            <div class="segmented" role="tablist" aria-label="时间节律分组">
              <button
                type="button"
                role="tab"
                class="seg-btn"
                :class="{ active: rhythmView === 'weekday' }"
                @click="rhythmView = 'weekday'"
              >
                按星期
              </button>
              <button
                type="button"
                role="tab"
                class="seg-btn"
                :class="{ active: rhythmView === 'hourly' }"
                @click="rhythmView = 'hourly'"
              >
                24 小时
              </button>
            </div>
            <div class="segmented" role="tablist" aria-label="时间节律维度">
              <button
                type="button"
                role="tab"
                class="seg-btn"
                :class="{ active: rhythmMetric === 'seconds' }"
                @click="rhythmMetric = 'seconds'"
              >
                按时长
              </button>
              <button
                type="button"
                role="tab"
                class="seg-btn"
                :class="{ active: rhythmMetric === 'plays' }"
                @click="rhythmMetric = 'plays'"
              >
                按次数
              </button>
            </div>
          </div>
        </div>

        <div v-if="rhythmView === 'weekday'" class="bar-chart weekday">
          <button
            v-for="bar in weekdayBars"
            :key="bar.dayIndex"
            type="button"
            class="bar-col"
            :class="{ selected: selectedWeekday === bar.dayIndex }"
            :title="`${bar.label}：${formatListeningDuration(bar.seconds)} · ${bar.plays} 次`"
            @click="selectedWeekday = selectedWeekday === bar.dayIndex ? null : bar.dayIndex"
          >
            <div class="bar-wrap">
              <div
                v-if="bar.value > 0"
                class="bar-fill"
                :style="{ height: `${bar.heightPct}%` }"
              />
            </div>
            <span class="bar-label">{{ bar.label }}</span>
          </button>
        </div>

        <div v-else class="bar-chart hourly">
          <button
            v-for="bar in hourBars"
            :key="bar.hour"
            type="button"
            class="bar-col"
            :class="{ selected: selectedHour === bar.hour }"
            :title="`${bar.label}:00：${formatListeningDuration(bar.seconds)} · ${bar.plays} 次`"
            @click="selectedHour = selectedHour === bar.hour ? null : bar.hour"
          >
            <div class="bar-wrap">
              <div
                v-if="bar.value > 0"
                class="bar-fill"
                :style="{ height: `${bar.heightPct}%` }"
              />
            </div>
            <span class="bar-label tabular">{{ bar.hour % 3 === 0 ? bar.label : '' }}</span>
          </button>
        </div>
      </section>

      <!-- 各平台分布 -->
      <section class="card panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">平台收听分布</h2>
            <p class="panel-sub">汇总各平台累计次数（含旧版历史）与分桶真实出声时长</p>
          </div>
        </div>
        <div v-if="platformEntries.length" class="platform-bars">
          <div v-for="item in platformEntries" :key="item.platform" class="pbar-row">
            <div class="pbar-head">
              <span>{{ item.label }}</span>
              <span class="pbar-count tabular">
                <template v-if="item.seconds > 0">{{ formatListeningDuration(item.seconds) }} · </template>
                {{ item.plays }} 次
              </span>
            </div>
            <div class="pbar-track">
              <div
                v-if="item.percent > 0"
                class="pbar-fill"
                :style="{ width: `${item.percent}%`, background: item.color }"
              />
            </div>
          </div>
        </div>
        <div v-else class="empty-muted">暂无平台分布数据，开始听歌后自动统计。</div>
      </section>
    </div>

    <div class="stats-two-col">
      <!-- 按歌曲分桶（byTrack） -->
      <section class="card panel">
        <div class="panel-head wrap">
          <div>
            <h2 class="panel-title">歌曲收听排行（按歌曲）</h2>
            <p class="panel-sub">展示新口径分桶记录的曲目真实出声时长与有效播放次数</p>
          </div>
          <div class="panel-controls">
            <div class="segmented" role="tablist" aria-label="歌曲排序方式">
              <button
                type="button"
                role="tab"
                class="seg-btn"
                :class="{ active: trackSort === 'seconds' }"
                @click="trackSort = 'seconds'"
              >
                按时长
              </button>
              <button
                type="button"
                role="tab"
                class="seg-btn"
                :class="{ active: trackSort === 'plays' }"
                @click="trackSort = 'plays'"
              >
                按次数
              </button>
            </div>
            <button
              v-if="trackRankings.length > 15"
              type="button"
              class="btn btn-ghost btn-sm"
              @click="trackExpanded = !trackExpanded"
            >
              {{ trackExpanded ? '收起' : `全部 (${trackRankings.length})` }}
            </button>
          </div>
        </div>

        <div v-if="visibleTrackRankings.length" class="rank-list">
          <div
            v-for="(row, idx) in visibleTrackRankings"
            :key="row.id"
            class="rank-row"
            :class="{ static: !row.track }"
            @click="playRankedRow(row)"
          >
            <span class="rank-num tabular">{{ idx + 1 }}</span>
            <CoverImage :src="row.cover" :alt="row.title" :size="38" :radius="8" />
            <div class="rank-meta">
              <div class="rank-title ellipsis">{{ row.title }}</div>
              <div class="rank-sub">
                <span class="ellipsis">{{ row.artist }}</span>
                <span class="badge badge-platform rank-platform-badge" :style="getPlatformBadgeStyle(row.platform)">
                  {{ getPlatformLabel(row.platform) }}
                </span>
              </div>
            </div>
            <div class="rank-metrics">
              <span class="rank-duration tabular">{{ formatListeningDuration(row.seconds) }}</span>
              <span class="rank-plays tabular">{{ row.plays }} 次</span>
            </div>
            <TrackMenu v-if="row.track" :track="row.track" />
          </div>
        </div>
        <div v-else class="empty-muted">暂无歌曲分桶数据，听歌后自动按曲目累计时长与次数。</div>
      </section>

      <!-- 最近播放 / 常听歌手 -->
      <section class="card panel">
        <div class="panel-head wrap">
          <div class="segmented" role="tablist" aria-label="右侧明细切换">
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: sideTab === 'recent' }"
              @click="sideTab = 'recent'"
            >
              最近播放
            </button>
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: sideTab === 'artists' }"
              @click="sideTab = 'artists'"
            >
              常听歌手
            </button>
          </div>
          <button
            v-if="sideTab === 'recent' && stats.recent.length"
            type="button"
            class="btn btn-outline btn-sm"
            @click="playTrackList(stats.recent, 0)"
          >
            播放全部
          </button>
        </div>

        <template v-if="sideTab === 'recent'">
          <div v-if="stats.recent.length" class="rank-list">
            <div
              v-for="(track, idx) in stats.recent.slice(0, 15)"
              :key="`${trackKey(track)}_${idx}`"
              class="rank-row"
              @click="playTrackList(stats.recent, idx)"
            >
              <span class="rank-num tabular">{{ idx + 1 }}</span>
              <CoverImage :src="track.cover" :alt="track.title" :size="38" :radius="8" />
              <div class="rank-meta">
                <div class="rank-title ellipsis">{{ track.title }}</div>
                <div class="rank-sub">
                  <span class="ellipsis">{{ track.artist || '未知歌手' }}</span>
                  <span class="badge badge-platform rank-platform-badge" :style="getPlatformBadgeStyle(track.platform)">
                    {{ getPlatformLabel(track.platform) }}
                  </span>
                </div>
              </div>
              <div class="rank-metrics">
                <template v-if="getRecentTrackStats(track)">
                  <span class="rank-duration tabular">
                    {{ formatListeningDuration(getRecentTrackStats(track)!.seconds) }}
                  </span>
                  <span class="rank-plays tabular">
                    {{ getRecentTrackStats(track)!.plays }} 次
                  </span>
                </template>
                <span v-else class="rank-extra tabular">{{ formatTime(track.durationSec) }}</span>
              </div>
              <TrackMenu :track="track" />
            </div>
          </div>
          <div v-else class="empty-muted">暂无最近播放记录</div>
        </template>

        <template v-else>
          <div v-if="topArtists.length" class="rank-list">
            <div v-for="(item, idx) in topArtists" :key="item.artist" class="rank-row static">
              <span class="rank-num tabular">{{ idx + 1 }}</span>
              <div class="rank-meta">
                <div class="rank-title ellipsis">{{ item.artist }}</div>
                <div class="rank-sub tabular">{{ formatListeningDuration(item.seconds) }}</div>
              </div>
              <span class="badge badge-accent tabular">{{ item.plays }} 次</span>
            </div>
          </div>
          <div v-else class="empty-muted">暂无歌手排行数据，持续播放后自动汇总。</div>
        </template>
      </section>
    </div>

    <!-- 三步确认真实清空听歌统计弹窗 -->
    <Teleport to="body">
      <div v-if="clearStep > 0" class="modal-backdrop" @click.self="clearStep = 0">
        <div class="modal-panel" style="max-width: 420px">
          <div class="modal-header">
            <h3 class="modal-title">
              {{
                clearStep === 1
                  ? '清空全部听歌统计'
                  : clearStep === 2
                    ? '再次确认清空'
                    : '最后确认'
              }}
            </h3>
            <button type="button" class="btn-icon" @click="clearStep = 0">
              <Icons name="x" :size="18" />
            </button>
          </div>
          <div class="modal-body">
            <p v-if="clearStep === 1" class="confirm-text">
              将清空全部听歌统计数据，包括累计次数与时长、按歌曲/按天/按小时/按星期分桶、各平台统计以及本地事件明细。
            </p>
            <p v-else-if="clearStep === 2" class="confirm-text">
              清空后所有统计图表将归零且不可恢复；「最近播放」曲目列表会被独立保留，正在播放中的未提交时长也会同步截断。确认继续吗？
            </p>
            <p v-else class="confirm-text" style="color: var(--danger)">
              这是最后一次确认：点击下方按钮后将立即真实清空全部听歌统计数据（保留最近播放）。
            </p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" @click="clearStep = 0">取消</button>
            <button
              v-if="clearStep === 1"
              type="button"
              class="btn btn-outline"
              @click="clearStep = 2"
            >
              继续
            </button>
            <button
              v-else-if="clearStep === 2"
              type="button"
              class="btn btn-outline"
              @click="clearStep = 3"
            >
              我确定
            </button>
            <button v-else type="button" class="btn btn-danger" @click="executeClearEvents">
              确认真实清空
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.stats-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1180px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.page-head h1 {
  margin: 0;
  font-size: 22px;
  color: var(--color-fg);
}

.page-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--color-fg-muted);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
}

.metric-card {
  padding: 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.metric-label {
  font-size: 12.5px;
  color: var(--color-fg-muted);
}

.metric-value {
  font-size: 22px;
  font-weight: 700;
  color: var(--color-fg);
}

.metric-sub {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
}

.stats-two-col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.panel {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.panel-head.wrap {
  flex-wrap: wrap;
}

.panel-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.panel-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--color-fg);
}

.panel-sub {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--color-fg-muted);
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  gap: 2px;
}

.seg-btn {
  padding: 4px 9px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--color-fg-muted);
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.seg-btn:hover {
  color: var(--color-fg);
}

.seg-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

/* Flat bar charts (byDay & byHour) */
.day-chart-scroll {
  overflow-x: auto;
  padding-bottom: 2px;
}

.bar-chart {
  display: grid;
  gap: 6px;
  height: 164px;
  align-items: end;
  padding-top: 6px;
}

.bar-chart.weekday {
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 8px;
}

.bar-chart.hourly {
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 3px;
}

.bar-col {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 2px 1px;
  border-radius: 6px;
  background: transparent;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.bar-col:hover,
.bar-col.selected {
  background: var(--surface-hover);
}

.bar-wrap {
  flex: 1;
  width: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.bar-fill {
  width: 100%;
  max-width: 24px;
  border-radius: 4px 4px 2px 2px;
  background: var(--accent);
  transition: height var(--motion-duration) var(--motion-ease);
}

.bar-col.selected .bar-fill {
  background: var(--color-accent-hover);
}

.bar-label {
  font-size: 10.5px;
  color: var(--color-fg-subtle);
  white-space: nowrap;
  min-height: 14px;
}

.bar-col.selected .bar-label {
  color: var(--color-fg);
  font-weight: 600;
}

/* Platform bars */
.platform-bars {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.pbar-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.pbar-head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.pbar-count {
  color: var(--color-fg-muted);
  font-size: 12px;
}

.pbar-track {
  height: 7px;
  border-radius: 999px;
  background: var(--color-muted);
  overflow: hidden;
}

.pbar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width var(--motion-duration) var(--motion-ease);
}

/* Ranking lists */
.rank-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.rank-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.rank-row:not(.static):hover {
  background: var(--surface-hover);
}

.rank-row.static {
  cursor: default;
}

.rank-num {
  width: 22px;
  text-align: center;
  font-weight: 600;
  font-size: 12px;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.rank-meta {
  flex: 1;
  min-width: 0;
}

.rank-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-fg);
}

.rank-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  color: var(--color-fg-muted);
  margin-top: 1px;
}

.rank-platform-badge {
  font-size: 10px;
  padding: 1px 5px;
  flex-shrink: 0;
}

.rank-metrics {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  flex-shrink: 0;
}

.rank-duration {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-fg);
}

.rank-plays,
.rank-extra {
  font-size: 11.5px;
  color: var(--color-fg-muted);
}

.empty-muted {
  padding: 28px 12px;
  text-align: center;
  color: var(--color-fg-subtle);
  font-size: 13px;
}

.confirm-text {
  margin: 0;
  line-height: 1.6;
  font-size: 13.5px;
}

@media (max-width: 860px) {
  .stats-two-col {
    grid-template-columns: 1fr;
  }
}
</style>
