<script setup lang="ts">
/**
 * 听歌统计看板（对照 iOS PlayStatsView.swift & Android PlaybackStatsScreen.kt）
 * - 数据来自核心 getStats() + 本地详细播放事件（用于星期/小时听歌节律）
 * - 总览指标、各平台占比柱状图、星期/24小时节律、最近播放排行
 * - 三步确认清空本地详细节律记录（与移动端高风险清理确认逻辑对齐）
 */
import { computed, ref } from 'vue';
import { getStats } from '../../core';
import { appStore, clearLocalPlayEvents, playTrackList, trackKey } from '../state/appStore';
import {
  formatDurationChinese,
  formatTime,
  getPlatformColor,
  getPlatformLabel,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

const rhythmMode = ref<'weekday' | 'hourly'>('weekday');
const clearStep = ref<0 | 1 | 2 | 3>(0);

const stats = computed(() => {
  void appStore.statsVersion;
  try {
    return getStats();
  } catch {
    return { totalPlays: 0, totalSeconds: 0, byPlatform: {} as Record<string, number>, recent: [] };
  }
});

const platformEntries = computed(() => {
  const entries = Object.entries(stats.value.byPlatform || {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const max = entries[0]?.[1] ?? 1;
  return entries.map(([platform, count]) => ({
    platform,
    label: getPlatformLabel(platform),
    color: getPlatformColor(platform),
    count,
    percent: Math.max(6, Math.round((count / max) * 100)),
  }));
});

const weekdayLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

const rhythmBars = computed(() => {
  const events = appStore.playEvents;
  if (rhythmMode.value === 'weekday') {
    const counts = new Array<number>(7).fill(0);
    for (const ev of events) {
      const day = new Date(ev.playedAt).getDay();
      const idx = day === 0 ? 6 : day - 1;
      counts[idx] += 1;
    }
    const max = Math.max(1, ...counts);
    return counts.map((count, i) => ({
      label: weekdayLabels[i],
      count,
      heightPct: Math.round((count / max) * 100),
    }));
  }

  const counts = new Array<number>(24).fill(0);
  for (const ev of events) {
    const h = new Date(ev.playedAt).getHours();
    counts[h] += 1;
  }
  const max = Math.max(1, ...counts);
  return counts.map((count, i) => ({
    label: `${String(i).padStart(2, '0')}`,
    count,
    heightPct: Math.round((count / max) * 100),
  }));
});

const topArtists = computed(() => {
  const map = new Map<string, { artist: string; plays: number; seconds: number }>();
  for (const ev of appStore.playEvents) {
    const key = (ev.artist || '未知歌手').trim();
    const cur = map.get(key) ?? { artist: key, plays: 0, seconds: 0 };
    cur.plays += 1;
    cur.seconds += ev.seconds;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.plays - a.plays || b.seconds - a.seconds).slice(0, 10);
});

function executeClearEvents(): void {
  clearLocalPlayEvents();
  clearStep.value = 0;
}
</script>

<template>
  <div class="stats-page">
    <header class="page-head">
      <div>
        <h1>听歌统计</h1>
        <p class="page-sub">基于真实播放记录汇总收听次数、累计时长、平台分布与时间节律</p>
      </div>
      <button
        v-if="appStore.playEvents.length"
        type="button"
        class="btn btn-outline btn-sm"
        @click="clearStep = 1"
      >
        <Icons name="trash" :size="15" />
        清空节律记录
      </button>
    </header>

    <!-- 总览指标卡片 -->
    <section class="metrics-grid">
      <div class="metric-card card">
        <span class="metric-label">累计播放次数</span>
        <strong class="metric-value">{{ stats.totalPlays }}</strong>
        <span class="metric-sub">次完整/有效播放</span>
      </div>
      <div class="metric-card card">
        <span class="metric-label">累计收听时长</span>
        <strong class="metric-value">{{ formatDurationChinese(stats.totalSeconds) }}</strong>
        <span class="metric-sub">约 {{ Math.round(stats.totalSeconds) }} 秒</span>
      </div>
      <div class="metric-card card">
        <span class="metric-label">覆盖音乐平台</span>
        <strong class="metric-value">{{ platformEntries.length }}</strong>
        <span class="metric-sub">已产生收听记录</span>
      </div>
      <div class="metric-card card">
        <span class="metric-label">最近收听曲目</span>
        <strong class="metric-value">{{ stats.recent.length }}</strong>
        <span class="metric-sub">详细事件 {{ appStore.playEvents.length }} 条</span>
      </div>
    </section>

    <div class="stats-two-col">
      <!-- 各平台播放分布 -->
      <section class="card panel">
        <h2 class="panel-title">平台播放分布</h2>
        <div v-if="platformEntries.length" class="platform-bars">
          <div v-for="item in platformEntries" :key="item.platform" class="pbar-row">
            <div class="pbar-head">
              <span>{{ item.label }}</span>
              <span class="pbar-count">{{ item.count }} 次</span>
            </div>
            <div class="pbar-track">
              <div
                class="pbar-fill"
                :style="{ width: `${item.percent}%`, background: item.color }"
              />
            </div>
          </div>
        </div>
        <div v-else class="empty-muted">暂无平台播放分布数据，开始听歌后自动统计。</div>
      </section>

      <!-- 听歌节律（星期 / 小时） -->
      <section class="card panel">
        <div class="panel-head">
          <h2 class="panel-title">听歌时间节律</h2>
          <div class="segmented">
            <button
              type="button"
              class="seg-btn"
              :class="{ active: rhythmMode === 'weekday' }"
              @click="rhythmMode = 'weekday'"
            >
              按星期
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ active: rhythmMode === 'hourly' }"
              @click="rhythmMode = 'hourly'"
            >
              24 小时
            </button>
          </div>
        </div>

        <div class="rhythm-chart" :class="{ hourly: rhythmMode === 'hourly' }">
          <div
            v-for="bar in rhythmBars"
            :key="bar.label"
            class="rhythm-col"
            :title="`${bar.label}：${bar.count} 次`"
          >
            <div class="rhythm-bar-wrap">
              <div
                class="rhythm-bar"
                :style="{ height: `${Math.max(bar.count > 0 ? 10 : 3, bar.heightPct)}%` }"
                :class="{ zero: bar.count === 0 }"
              />
            </div>
            <span class="rhythm-label">{{ bar.label }}</span>
          </div>
        </div>
      </section>
    </div>

    <div class="stats-two-col">
      <!-- 最近播放曲目 -->
      <section class="card panel">
        <div class="panel-head">
          <h2 class="panel-title">最近播放统计</h2>
          <button
            v-if="stats.recent.length"
            type="button"
            class="btn btn-tonal btn-sm"
            @click="playTrackList(stats.recent, 0)"
          >
            播放全部
          </button>
        </div>

        <div v-if="stats.recent.length" class="rank-list">
          <div
            v-for="(track, idx) in stats.recent.slice(0, 15)"
            :key="`${trackKey(track)}_${idx}`"
            class="rank-row"
            @click="playTrackList(stats.recent, idx)"
          >
            <span class="rank-num">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="8" />
            <div class="rank-meta">
              <div class="rank-title ellipsis">{{ track.title }}</div>
              <div class="rank-sub ellipsis">
                {{ track.artist || '未知歌手' }} · {{ getPlatformLabel(track.platform) }}
              </div>
            </div>
            <span class="rank-extra">{{ formatTime(track.durationSec) }}</span>
          </div>
        </div>
        <div v-else class="empty-muted">暂无最近播放记录</div>
      </section>

      <!-- 常听歌手 Top 10 -->
      <section class="card panel">
        <h2 class="panel-title">常听歌手排行</h2>
        <div v-if="topArtists.length" class="rank-list">
          <div v-for="(item, idx) in topArtists" :key="item.artist" class="rank-row static">
            <span class="rank-num">{{ idx + 1 }}</span>
            <div class="rank-meta">
              <div class="rank-title ellipsis">{{ item.artist }}</div>
              <div class="rank-sub">{{ formatDurationChinese(item.seconds) }}</div>
            </div>
            <span class="badge badge-accent">{{ item.plays }} 次</span>
          </div>
        </div>
        <div v-else class="empty-muted">暂无歌手排行数据，持续播放后自动生成。</div>
      </section>
    </div>

    <!-- 三步确认清空弹窗（对齐 iOS/Android 播放统计防误触设计） -->
    <Teleport to="body">
      <div v-if="clearStep > 0" class="modal-backdrop" @click.self="clearStep = 0">
        <div class="modal-panel" style="max-width: 420px">
          <div class="modal-header">
            <h3 class="modal-title">
              {{
                clearStep === 1
                  ? '清空详细节律记录'
                  : clearStep === 2
                    ? '再次确认'
                    : '最后确认'
              }}
            </h3>
            <button type="button" class="btn-icon" @click="clearStep = 0">
              <Icons name="x" :size="18" />
            </button>
          </div>
          <div class="modal-body">
            <p v-if="clearStep === 1" class="confirm-text">
              将删除本地记录的 {{ appStore.playEvents.length }} 条时间节律与歌手明细数据，此操作不可恢复。是否继续？
            </p>
            <p v-else-if="clearStep === 2" class="confirm-text">
              注意：该操作将清空按星期/24小时节律与歌手明细，核心汇总统计仍保留。确认继续吗？
            </p>
            <p v-else class="confirm-text" style="color: var(--danger)">
              这是最后一次确认：点击下方按钮后将立即清除本地详细播放事件。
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
              确认清空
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
  gap: 20px;
  max-width: 1160px;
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
}

.page-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
}

.metric-card {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.metric-label {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.metric-value {
  font-size: 24px;
  font-weight: 700;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

.metric-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}

.stats-two-col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.panel {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.panel-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
}

.segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--glass-surface-control);
  border: 1px solid var(--glass-edge);
}

.seg-btn {
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--color-fg-muted);
}

.seg-btn.active {
  background: var(--glass-surface-card-strong);
  color: var(--color-fg);
  font-weight: 600;
  box-shadow: var(--glass-inset-soft);
}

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
  font-size: 13px;
}

.pbar-count {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.pbar-track {
  height: 8px;
  border-radius: 999px;
  background: var(--surface-low);
  overflow: hidden;
}

.pbar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.25s ease;
}

.rhythm-chart {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 8px;
  height: 170px;
  align-items: end;
  padding-top: 8px;
}

.rhythm-chart.hourly {
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 3px;
}

.rhythm-col {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.rhythm-bar-wrap {
  flex: 1;
  width: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.rhythm-bar {
  width: 100%;
  max-width: 24px;
  border-radius: 6px 6px 2px 2px;
  background: var(--accent);
  transition: height 0.25s ease;
}

.rhythm-bar.zero {
  background: var(--surface-high);
}

.rhythm-label {
  font-size: 10.5px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.rank-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rank-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.rank-row:not(.static):hover {
  background: var(--glass-surface-row-hover);
}

.rank-row.static {
  cursor: default;
}

.rank-num {
  width: 22px;
  text-align: center;
  font-weight: 700;
  font-size: 13px;
  color: var(--text-muted);
}

.rank-meta {
  flex: 1;
  min-width: 0;
}

.rank-title {
  font-size: 13.5px;
  font-weight: 600;
}

.rank-sub,
.rank-extra {
  font-size: 12px;
  color: var(--text-secondary);
}

.empty-muted {
  padding: 28px 12px;
  text-align: center;
  color: var(--text-muted);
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
