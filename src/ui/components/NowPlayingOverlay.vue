<script setup lang="ts">
/**
 * 沉浸式毛玻璃播放页与逐字歌词 / 喜马拉雅字幕舞台
 * - 视觉对齐演示页 .stage-overlay（34px 面板毛玻璃 + 封面氛围径向光晕）
 * - 保留完整核心功能：QQ QRC 逐词高亮、点击歌词行跳转、手动滚动 4 秒不抢焦点、喜马拉雅专辑直达与禁下载、音源信息检测、情绪进度条
 */
import { computed, nextTick, ref, watch } from 'vue';
import { fetchLyrics, player, resolveTrack, type LyricLine } from '../../core';
import {
  appStore,
  broadcastTogetherState,
  isTrackLiked,
  navigate,
  showToast,
  startDownloadTrack,
  toggleLikeTrack,
  trackKey,
  updateSettings,
} from '../state/appStore';
import {
  formatTime,
  getPlatformColor,
  getPlatformLabel,
  isTauriRuntime,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';
import MoodProgressBar from './MoodProgressBar.vue';
import WindowControls from './WindowControls.vue';

const lyrics = ref<LyricLine[]>([]);
const lyricsLoading = ref(false);
const lyricsError = ref('');
const lyricFontSize = ref<'sm' | 'md' | 'lg'>('md');
const lyricsContainerRef = ref<HTMLElement | null>(null);
const resolvedSourceHint = ref('');
const probingSource = ref(false);

let lyricsReqToken = 0;
let manualScrollUntil = 0;

const current = computed(() => player.state.current);
const isXimalaya = computed(() => isXimalayaPlatform(current.value?.platform));
const hasWordTiming = computed(() => lyrics.value.some((l) => l.words && l.words.length > 0));
const tauriEnv = computed(() => isTauriRuntime());

const activeLineIndex = computed(() => {
  if (!lyrics.value.length) return -1;
  const pos = player.state.positionSec + 0.12;
  let active = -1;
  for (let i = 0; i < lyrics.value.length; i++) {
    if (lyrics.value[i].timeSec <= pos) {
      active = i;
    } else {
      break;
    }
  }
  return active;
});

const modeIcon = computed(() => {
  if (player.state.mode === 'shuffle') return 'shuffle';
  if (player.state.mode === 'repeat-one') return 'repeat-one';
  return 'repeat';
});

const modeLabel = computed(() => {
  if (player.state.mode === 'shuffle') return '随机播放';
  if (player.state.mode === 'repeat-one') return '单曲循环';
  return '顺序播放';
});

function cycleMode(): void {
  const order = ['sequence', 'shuffle', 'repeat-one'] as const;
  const next = order[(order.indexOf(player.state.mode) + 1) % order.length];
  player.setMode(next);
}

async function loadLyricsForCurrent(): Promise<void> {
  const track = current.value;
  if (!track) {
    lyrics.value = [];
    lyricsError.value = '';
    return;
  }
  const token = ++lyricsReqToken;
  lyricsLoading.value = true;
  lyricsError.value = '';
  try {
    const lines = await fetchLyrics(track);
    if (token !== lyricsReqToken) return;
    lyrics.value = [...lines].sort((a, b) => a.timeSec - b.timeSec);
  } catch (err) {
    if (token !== lyricsReqToken) return;
    lyrics.value = [];
    lyricsError.value = toChineseError(err, '获取歌词失败');
  } finally {
    if (token === lyricsReqToken) {
      lyricsLoading.value = false;
    }
  }
}

function wordProgress(line: LyricLine, lineIndex: number, wordIndex: number): number {
  const words = line.words;
  if (!words || !words.length) return 0;
  const pos = player.state.positionSec;
  const start = words[wordIndex].timeSec;
  let end = words[wordIndex + 1]?.timeSec;
  if (end === undefined) {
    const nextLineTime = lyrics.value[lineIndex + 1]?.timeSec;
    end = nextLineTime && nextLineTime > start ? Math.min(nextLineTime, start + 2.5) : start + 0.8;
  }
  if (pos <= start) return 0;
  if (pos >= end || end <= start) return 1;
  return (pos - start) / (end - start);
}

function seekToLine(line: LyricLine): void {
  player.seek(line.timeSec);
  broadcastTogetherState('seek');
}

function handleManualScroll(): void {
  manualScrollUntil = Date.now() + 4000;
}

function openXimalayaAlbum(): void {
  const track = current.value;
  const albumId = track?.raw?.albumId?.trim();
  if (!track || !albumId) return;
  appStore.nowPlayingOpen = false;
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: albumId,
      platform: track.platform,
      title: track.album || track.title,
      cover: track.cover,
      isXimalayaAlbum: true,
    },
  });
}

async function handleToggle(): Promise<void> {
  try {
    await player.toggle();
    broadcastTogetherState(player.state.playing ? 'play' : 'pause');
  } catch (err) {
    showToast(`播放控制失败：${toChineseError(err)}`, 'error');
  }
}

async function handlePrev(): Promise<void> {
  try {
    await player.prev();
    broadcastTogetherState('play');
  } catch (err) {
    showToast(`切换上一首失败：${toChineseError(err)}`, 'error');
  }
}

async function handleNext(): Promise<void> {
  try {
    await player.next(false);
    broadcastTogetherState('play');
  } catch (err) {
    showToast(`切换下一首失败：${toChineseError(err)}`, 'error');
  }
}

function handleSeek(sec: number): void {
  player.seek(sec);
  broadcastTogetherState('seek');
}

async function inspectAudioSource(): Promise<void> {
  const track = current.value;
  if (!track || probingSource.value) return;
  const playing = player.resolved;
  if (playing) {
    const ext = playing.extension ? ` · ${playing.extension.toUpperCase()}` : '';
    resolvedSourceHint.value = `${playing.sourceName}${ext}`;
    showToast(`当前播放音源：${resolvedSourceHint.value}`, 'success');
    return;
  }
  probingSource.value = true;
  try {
    const qualityMap = { standard: '128k', high: '320k', 'very-high': '320k', lossless: 'flac' } as const;
    const resolved = await resolveTrack(track, qualityMap[appStore.settings.audioQuality]);
    const ext = resolved.extension ? ` · ${resolved.extension.toUpperCase()}` : '';
    resolvedSourceHint.value = `${resolved.sourceName}${ext}`;
    showToast(`当前可用音源：${resolvedSourceHint.value}`, 'success');
  } catch (err) {
    resolvedSourceHint.value = '';
    showToast(`检测音源失败：${toChineseError(err)}`, 'error');
  } finally {
    probingSource.value = false;
  }
}

watch(
  () => trackKey(player.state.current),
  () => {
    resolvedSourceHint.value = '';
    void loadLyricsForCurrent();
  },
  { immediate: true },
);

watch(
  () => [activeLineIndex.value, appStore.nowPlayingOpen],
  async ([idx, open]) => {
    if (!open || typeof idx !== 'number' || idx < 0) return;
    if (Date.now() < manualScrollUntil) return;
    await nextTick();
    const el = lyricsContainerRef.value?.querySelector(`[data-lyric-idx="${idx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
);
</script>

<template>
  <Transition name="overlay-up">
    <section
      v-if="appStore.nowPlayingOpen && current"
      class="np-overlay"
      :class="{ 'is-reduced-motion': appStore.settings.reducedMotion }"
      role="dialog"
      aria-modal="true"
      aria-label="沉浸式逐字歌词舞台"
    >
      <!-- 顶栏（兼无边框窗口拖动区与窗口控制按钮） -->
      <header class="np-header" data-tauri-drag-region>
        <div class="np-header-left">
          <button
            type="button"
            class="np-icon-btn"
            title="收起播放页 (Esc)"
            aria-label="收起沉浸式逐字歌词舞台"
            @click="appStore.nowPlayingOpen = false"
          >
            <Icons name="chevron-down" :size="22" />
          </button>
          <span class="stage-tag">沉浸式逐字歌词舞台</span>
          <span class="np-source-badge" :style="{ borderColor: getPlatformColor(current.platform) }">
            {{ getPlatformLabel(current.platform) }}
          </span>
          <span v-if="isXimalaya" class="np-source-badge">喜马拉雅 · 断点续播 / 字幕</span>
          <span v-else-if="hasWordTiming && appStore.settings.preferWordLyrics" class="np-source-badge is-accent">
            逐字歌词
          </span>
        </div>

        <div class="np-drag-spacer" data-tauri-drag-region />

        <div class="np-header-right">
          <button
            type="button"
            class="np-chip-btn"
            :class="{ active: appStore.settings.preferWordLyrics }"
            title="切换逐字高亮显示"
            @click="updateSettings('preferWordLyrics', !appStore.settings.preferWordLyrics)"
          >
            逐字：{{ appStore.settings.preferWordLyrics ? '开' : '关' }}
          </button>
          <button
            type="button"
            class="np-chip-btn"
            title="切换歌词字号"
            @click="lyricFontSize = lyricFontSize === 'sm' ? 'md' : lyricFontSize === 'md' ? 'lg' : 'sm'"
          >
            字号：{{ lyricFontSize === 'sm' ? '小' : lyricFontSize === 'md' ? '中' : '大' }}
          </button>
          <button
            type="button"
            class="np-icon-btn"
            title="重新获取歌词"
            aria-label="重新获取歌词"
            @click="loadLyricsForCurrent"
          >
            <Icons name="refresh" :size="17" :class="{ spin: lyricsLoading }" />
          </button>
          <button
            type="button"
            class="np-chip-btn"
            @click="appStore.nowPlayingOpen = false"
          >
            退出 (Esc)
          </button>

          <div v-if="tauriEnv" class="window-controls-slot">
            <WindowControls />
          </div>
        </div>
      </header>

      <!-- 主体双栏：左封面信息 + 右逐字歌词/字幕 -->
      <div class="np-main">
        <div class="np-left">
          <div class="np-track-head">
            <div class="np-cover-wrap">
              <CoverImage :src="current.cover" :alt="current.title" :size="300" :radius="22" />
            </div>

            <div class="np-meta">
              <h1 class="np-title">{{ current.title }}</h1>
              <p class="np-artist">
                {{ current.artist || '未知歌手' }}
                <template v-if="current.album"> · {{ current.album }}</template>
              </p>
              <p v-if="player.state.error" class="np-error">
                播放异常：{{ player.state.error }}
              </p>
            </div>
          </div>

          <div class="np-actions">
            <button
              type="button"
              class="np-action-pill"
              :class="{ liked: isTrackLiked(current) }"
              @click="toggleLikeTrack(current)"
            >
              <Icons :name="isTrackLiked(current) ? 'heart-filled' : 'heart'" :size="15" />
              <span>{{ isTrackLiked(current) ? '已喜欢' : '喜欢' }}</span>
            </button>

            <button
              type="button"
              class="np-action-pill"
              @click="appStore.addToPlaylistTracks = [current]"
            >
              <Icons name="playlist-add" :size="15" />
              <span>加入歌单</span>
            </button>

            <button
              v-if="isXimalaya && current.raw?.albumId"
              type="button"
              class="np-action-pill"
              @click="openXimalayaAlbum"
            >
              <Icons name="playlist" :size="15" />
              <span>打开专辑</span>
            </button>

            <button
              type="button"
              class="np-action-pill"
              :disabled="probingSource"
              title="查看当前曲目解析到的可用音源"
              @click="inspectAudioSource"
            >
              <Icons name="waveform" :size="15" />
              <span>{{ probingSource ? '检测中…' : resolvedSourceHint || '音源信息' }}</span>
            </button>

            <button
              v-if="!isXimalaya"
              type="button"
              class="np-action-pill"
              title="下载到本地"
              @click="startDownloadTrack(current)"
            >
              <Icons name="download" :size="15" />
              <span>下载</span>
            </button>
            <button
              v-else
              type="button"
              class="np-action-pill is-restricted"
              disabled
              title="喜马拉雅源因版权限制禁止下载"
            >
              <Icons name="ban" :size="15" />
              <span>禁下载</span>
            </button>
          </div>
        </div>

        <div
          ref="lyricsContainerRef"
          class="np-lyrics-col"
          :class="`fs-${lyricFontSize}`"
          @wheel.passive="handleManualScroll"
          @touchstart.passive="handleManualScroll"
        >
          <div v-if="lyricsLoading" class="lyrics-empty">
            <Icons name="loader" :size="22" class="spin" />
            <span>正在获取{{ isXimalaya ? '字幕文稿' : '逐字歌词' }}…</span>
          </div>

          <div v-else-if="lyricsError" class="lyrics-empty">
            <Icons name="alert" :size="22" />
            <span>{{ lyricsError }}</span>
            <button type="button" class="np-action-pill" @click="loadLyricsForCurrent">
              重新获取
            </button>
          </div>

          <div v-else-if="!lyrics.length" class="lyrics-empty">
            <span>{{ isXimalaya ? '该节目暂无可用字幕或歌词' : '暂无歌词' }}</span>
          </div>

          <div v-else class="lyrics-list">
            <button
              v-for="(line, idx) in lyrics"
              :key="`${idx}_${line.timeSec}`"
              :data-lyric-idx="idx"
              type="button"
              class="lyric-line"
              :class="{
                active: idx === activeLineIndex,
                passed: idx < activeLineIndex,
              }"
              @click="seekToLine(line)"
            >
              <span class="lyric-time tabular">{{ formatTime(line.timeSec) }}</span>
              <span class="lyric-text">
                <template
                  v-if="appStore.settings.preferWordLyrics && line.words && line.words.length && idx === activeLineIndex"
                >
                  <span
                    v-for="(w, wi) in line.words"
                    :key="wi"
                    class="lyric-word"
                    :style="`--word-fill: ${Math.round(wordProgress(line, idx, wi) * 100)}%`"
                  >
                    {{ w.text }}
                  </span>
                </template>
                <template v-else>
                  {{ line.text }}
                </template>
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- 底部播放控制条 -->
      <footer class="np-footer">
        <div class="np-progress-row">
          <span class="np-time tabular">{{ formatTime(player.state.positionSec) }}</span>
          <MoodProgressBar
            :track="current"
            :position-sec="player.state.positionSec"
            :duration-sec="player.state.durationSec"
            :on-dark-surface="appStore.effectiveDark"
            @seek="handleSeek"
          />
          <span class="np-time tabular">{{ formatTime(player.state.durationSec) }}</span>
        </div>

        <div class="np-controls">
          <button type="button" class="np-icon-btn" :title="modeLabel" :aria-label="modeLabel" @click="cycleMode">
            <Icons :name="modeIcon" :size="19" />
          </button>
          <button type="button" class="np-icon-btn" title="上一首" aria-label="上一首" @click="handlePrev">
            <Icons name="prev" :size="22" />
          </button>
          <button
            type="button"
            class="np-play-btn"
            :title="player.state.playing ? '暂停' : '播放'"
            :aria-label="player.state.playing ? '暂停' : '播放'"
            @click="handleToggle"
          >
            <Icons v-if="player.state.loading" name="loader" :size="24" class="spin" />
            <Icons v-else :name="player.state.playing ? 'pause' : 'play'" :size="24" />
          </button>
          <button type="button" class="np-icon-btn" title="下一首" aria-label="下一首" @click="handleNext">
            <Icons name="next" :size="22" />
          </button>
          <button
            type="button"
            class="np-icon-btn"
            title="播放队列"
            aria-label="播放队列"
            @click="appStore.queueOpen = !appStore.queueOpen"
          >
            <Icons name="queue" :size="20" />
          </button>
        </div>
      </footer>
    </section>
  </Transition>
</template>

<style scoped>
.np-overlay {
  position: fixed;
  inset: 0;
  z-index: 95;
  background:
    radial-gradient(640px 480px at 22% 28%, color-mix(in srgb, var(--ambient-c1) 46%, transparent), transparent 68%),
    radial-gradient(560px 420px at 80% 72%, color-mix(in srgb, var(--ambient-c2) 32%, transparent), transparent 66%),
    var(--glass-surface-stage);
  backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  color: var(--color-fg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 18px 34px 24px;
}

.np-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 44px;
  flex-shrink: 0;
  -webkit-app-region: drag;
}

.np-header-left,
.np-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.np-header-left {
  min-width: 0;
}

.np-header-right {
  flex-shrink: 0;
}

.np-drag-spacer {
  flex: 1 1 16px;
  min-width: 16px;
  align-self: stretch;
  -webkit-app-region: drag;
}

.np-header-left,
.np-header-right,
.window-controls-slot,
.np-header button,
.np-header input {
  -webkit-app-region: no-drag;
}

.window-controls-slot {
  display: inline-flex;
  align-items: center;
  margin-left: 4px;
  padding-left: 8px;
  border-left: 1px solid var(--glass-edge);
  flex-shrink: 0;
}

.stage-tag {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 3px 9px;
  border-radius: 6px;
  background: var(--color-secondary-soft);
  border: 1px solid var(--glass-edge-strong);
  color: var(--color-fg);
}

.np-source-badge {
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--glass-edge-strong);
  background: var(--glass-surface-card);
  color: var(--color-fg-muted);
}

.np-source-badge.is-accent {
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  color: var(--accent);
  background: var(--accent-soft);
}

.np-icon-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.np-icon-btn:hover {
  background: var(--glass-surface-row-hover);
  color: var(--color-fg);
}

.np-chip-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 600;
  color: var(--color-fg-muted);
  background: var(--glass-surface-card);
  border: 1px solid var(--glass-edge);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.np-chip-btn:hover {
  background: var(--glass-surface-card-strong);
  color: var(--color-fg);
}

.np-chip-btn.active {
  background: var(--accent);
  border-color: transparent;
  color: var(--accent-contrast);
}

.np-main {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(260px, 380px) minmax(0, 1fr);
  gap: 44px;
  max-width: 1220px;
  width: 100%;
  margin: 0 auto;
  align-items: center;
}

.np-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 18px;
}

.np-track-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
  width: 100%;
}

.np-cover-wrap {
  box-shadow: var(--glass-inset-top), 0 24px 64px rgba(0, 0, 0, 0.52);
  border-radius: 22px;
  overflow: hidden;
  border: 1px solid var(--glass-edge-strong);
}

.np-meta {
  max-width: 380px;
}

.np-title {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  line-height: 1.3;
}

.np-artist {
  margin: 6px 0 0;
  font-size: 14px;
  color: var(--color-fg-muted);
}

.np-error {
  margin: 8px 0 0;
  font-size: 12.5px;
  color: var(--color-destructive);
}

.np-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.np-action-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  border-radius: var(--radius-pill);
  background: var(--glass-surface-card);
  border: 1px solid var(--glass-edge);
  color: var(--color-fg);
  font-size: 12.5px;
  font-weight: 500;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}

.np-action-pill:hover:not(:disabled) {
  background: var(--glass-surface-card-strong);
  border-color: var(--glass-edge-strong);
}

.np-action-pill.liked {
  background: rgba(244, 63, 94, 0.22);
  border-color: rgba(244, 63, 94, 0.45);
  color: #FB7185;
}

.np-action-pill.is-restricted {
  background: var(--color-destructive-soft);
  border-color: rgba(239, 68, 68, 0.35);
  color: var(--color-destructive);
}

.np-lyrics-col {
  height: 62vh;
  min-height: 0;
  overflow-y: auto;
  padding: 28px 16px;
  mask-image: linear-gradient(180deg, transparent 0%, #000 12%, #000 88%, transparent 100%);
  -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 12%, #000 88%, transparent 100%);
}

.lyrics-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--color-fg-muted);
  font-size: 15px;
}

.lyrics-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 28% 0;
}

.lyric-line {
  display: flex;
  align-items: baseline;
  gap: 14px;
  text-align: left;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  color: var(--color-fg-muted);
  transition:
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard);
}

.lyric-line:hover {
  background: var(--glass-surface-row-hover);
  color: var(--color-fg);
  transform: translateX(3px);
}

.lyric-line.passed {
  opacity: 0.62;
}

.lyric-line.active {
  color: var(--color-fg);
  font-weight: 800;
  background: var(--glass-surface-row-active);
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--glass-inset-soft);
}

.lyric-time {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
  width: 44px;
  flex-shrink: 0;
}

.fs-sm .lyric-text {
  font-size: 18px;
  line-height: 1.5;
}

.fs-md .lyric-text {
  font-size: 24px;
  line-height: 1.45;
}

.fs-md .lyric-line.active .lyric-text {
  font-size: 28px;
}

.fs-lg .lyric-text {
  font-size: 28px;
  line-height: 1.45;
}

.fs-lg .lyric-line.active .lyric-text {
  font-size: 32px;
}

.lyric-word {
  display: inline;
  background: linear-gradient(
    90deg,
    var(--accent) 0%,
    var(--accent) var(--word-fill, 0%),
    var(--color-fg-muted) var(--word-fill, 0%),
    var(--color-fg-muted) 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

@media (prefers-reduced-motion: reduce) {
  .lyric-word {
    background: none !important;
    color: var(--accent) !important;
  }
}

.np-overlay.is-reduced-motion .lyric-word {
  background: none !important;
  color: var(--accent) !important;
}

.np-footer {
  max-width: 720px;
  width: 100%;
  margin: 10px auto 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.np-progress-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.np-time {
  font-size: 12px;
  color: var(--color-fg-muted);
  min-width: 44px;
  text-align: center;
}

.np-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.np-play-btn {
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--glass-inset-soft), 0 8px 24px rgba(var(--accent-rgb), 0.42);
  transition: transform var(--dur-fast) var(--ease-standard), filter var(--dur-fast) var(--ease-standard);
}

.np-play-btn:hover {
  filter: brightness(1.07);
  transform: scale(1.05);
}

.overlay-up-enter-active {
  transition:
    opacity var(--dur-medium) var(--ease-emphasized-decel),
    transform var(--dur-medium) var(--ease-emphasized-decel);
}

.overlay-up-leave-active {
  transition:
    opacity var(--dur-exit) var(--ease-emphasized-accel),
    transform var(--dur-exit) var(--ease-emphasized-accel);
}

.overlay-up-enter-from,
.overlay-up-leave-to {
  opacity: 0;
  transform: translateY(18px) scale(0.985);
}

@media (max-width: 900px) {
  .np-overlay {
    padding: 12px 18px 16px;
  }
  .stage-tag {
    display: none;
  }
  .np-main {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 12px;
    align-items: stretch;
    padding-top: 8px;
  }
  .np-left {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    text-align: left;
    gap: 10px 14px;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--glass-surface-card);
    border: 1px solid var(--glass-edge);
  }
  .np-track-head {
    flex-direction: row;
    align-items: center;
    gap: 12px;
    flex: 1 1 240px;
    min-width: 0;
    width: auto;
  }
  .np-cover-wrap {
    flex-shrink: 0;
    border-radius: 12px;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
  }
  .np-cover-wrap :deep(.cover-box) {
    width: 60px !important;
    height: 60px !important;
    border-radius: 12px !important;
  }
  .np-meta {
    flex: 1;
    min-width: 0;
    max-width: none;
  }
  .np-title {
    font-size: 16px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .np-artist {
    margin-top: 3px;
    font-size: 12.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .np-actions {
    justify-content: flex-start;
    gap: 6px;
  }
  .np-action-pill {
    height: 30px;
    padding: 0 10px;
    font-size: 12px;
  }
  .np-lyrics-col {
    height: 100%;
    padding: 14px 10px;
  }
}
</style>
