<script setup lang="ts">
/**
 * 沉浸式播放页与逐字歌词 / 喜马拉雅字幕视图
 * 对照 iOS FullPlayerView.swift / LyricsView.swift 与 Android NowPlayingScreen / LyricsScreen：
 * - 左侧大封面 + 曲目信息 + 收藏 / 加歌单 / 下载（喜马拉雅禁用） / 所属专辑 / 队列
 * - 右侧逐字歌词优先（QQ QRC 逐词高亮），点击歌词行定位播放，手动滚动 4 秒内不抢焦点
 * - 底部集成情绪进度条（含高潮标记占位）与完整播放控制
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
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';
import MoodProgressBar from './MoodProgressBar.vue';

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
  // 正在播放时直接读 player 已解析的音源，不再额外竞速解析冒充「当前音源」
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
      aria-label="正在播放"
    >
      <!-- 背景微弱氛围层（仅使用强调色点缀，保持深色沉浸可读性） -->
      <div class="np-atmosphere" />

      <!-- 顶栏 -->
      <header class="np-header">
        <button
          type="button"
          class="np-icon-btn"
          title="收起播放页 (Esc)"
          @click="appStore.nowPlayingOpen = false"
        >
          <Icons name="chevron-down" :size="22" />
        </button>

        <div class="np-header-center">
          <span class="np-source-badge" :style="{ borderColor: getPlatformColor(current.platform) }">
            {{ getPlatformLabel(current.platform) }}
          </span>
          <span v-if="isXimalaya" class="np-source-badge">喜马拉雅 · 断点续播 / 字幕</span>
          <span v-else-if="hasWordTiming && appStore.settings.preferWordLyrics" class="np-source-badge">
            逐字歌词
          </span>
        </div>

        <div class="np-header-right">
          <button
            type="button"
            class="np-chip-btn"
            :class="{ active: appStore.settings.preferWordLyrics }"
            title="切换逐字高亮显示"
            @click="updateSettings('preferWordLyrics', !appStore.settings.preferWordLyrics)"
          >
            逐字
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
            @click="loadLyricsForCurrent"
          >
            <Icons name="refresh" :size="17" :class="{ spin: lyricsLoading }" />
          </button>
        </div>
      </header>

      <!-- 主体双栏：左封面信息 + 右逐字歌词/字幕 -->
      <div class="np-main">
        <div class="np-left">
          <div class="np-cover-wrap">
            <CoverImage :src="current.cover" :alt="current.title" :size="300" :radius="20" />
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

          <div class="np-actions">
            <button
              type="button"
              class="np-action-pill"
              :class="{ liked: isTrackLiked(current) }"
              @click="toggleLikeTrack(current)"
            >
              <Icons :name="isTrackLiked(current) ? 'heart-filled' : 'heart'" :size="16" />
              <span>{{ isTrackLiked(current) ? '已喜欢' : '喜欢' }}</span>
            </button>

            <button
              type="button"
              class="np-action-pill"
              @click="appStore.addToPlaylistTracks = [current]"
            >
              <Icons name="playlist-add" :size="16" />
              <span>加入歌单</span>
            </button>

            <button
              v-if="isXimalaya && current.raw?.albumId"
              type="button"
              class="np-action-pill"
              @click="openXimalayaAlbum"
            >
              <Icons name="playlist" :size="16" />
              <span>打开专辑</span>
            </button>

            <button
              type="button"
              class="np-action-pill"
              :disabled="probingSource"
              title="查看当前曲目解析到的可用音源"
              @click="inspectAudioSource"
            >
              <Icons name="waveform" :size="16" />
              <span>{{ probingSource ? '检测中…' : resolvedSourceHint || '音源信息' }}</span>
            </button>

            <button
              v-if="!isXimalaya"
              type="button"
              class="np-action-pill"
              title="下载到本地"
              @click="startDownloadTrack(current)"
            >
              <Icons name="download" :size="16" />
              <span>下载</span>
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
              <span class="lyric-time">{{ formatTime(line.timeSec) }}</span>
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
          <span class="np-time">{{ formatTime(player.state.positionSec) }}</span>
          <MoodProgressBar
            :track="current"
            :position-sec="player.state.positionSec"
            :duration-sec="player.state.durationSec"
            on-dark-surface
            @seek="handleSeek"
          />
          <span class="np-time">{{ formatTime(player.state.durationSec) }}</span>
        </div>

        <div class="np-controls">
          <button type="button" class="np-icon-btn" :title="modeLabel" @click="cycleMode">
            <Icons :name="modeIcon" :size="19" />
          </button>
          <button type="button" class="np-icon-btn" title="上一首" @click="handlePrev">
            <Icons name="prev" :size="22" />
          </button>
          <button type="button" class="np-play-btn" :title="player.state.playing ? '暂停' : '播放'" @click="handleToggle">
            <Icons v-if="player.state.loading" name="loader" :size="24" class="spin" />
            <Icons v-else :name="player.state.playing ? 'pause' : 'play'" :size="24" />
          </button>
          <button type="button" class="np-icon-btn" title="下一首" @click="handleNext">
            <Icons name="next" :size="22" />
          </button>
          <button
            type="button"
            class="np-icon-btn"
            title="播放队列"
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
  background: #101215;
  color: #f4f6f8;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.np-atmosphere {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 22% 35%, rgba(var(--accent-rgb), 0.28), transparent 55%),
    radial-gradient(circle at 80% 75%, rgba(var(--accent-rgb), 0.16), transparent 52%),
    linear-gradient(180deg, rgba(20, 23, 28, 0.92), rgba(11, 13, 16, 0.98));
  pointer-events: none;
}

.np-header,
.np-main,
.np-footer {
  position: relative;
  z-index: 1;
}

.np-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 28px;
}

.np-header-center,
.np-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.np-source-badge {
  font-size: 12px;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.88);
}

.np-icon-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.84);
  transition: background-color 0.15s ease, color 0.15s ease;
}

.np-icon-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}

.np-chip-btn {
  padding: 5px 11px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  color: rgba(255, 255, 255, 0.78);
  background: rgba(255, 255, 255, 0.08);
}

.np-chip-btn.active {
  background: var(--accent);
  color: var(--accent-contrast);
  font-weight: 600;
}

.np-main {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(280px, 0.95fr) minmax(320px, 1.25fr);
  gap: 36px;
  padding: 12px 56px 16px;
  align-items: center;
}

.np-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 20px;
}

.np-cover-wrap {
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  border-radius: 20px;
}

.np-meta {
  max-width: 400px;
}

.np-title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.3;
}

.np-artist {
  margin: 6px 0 0;
  font-size: 14.5px;
  color: rgba(255, 255, 255, 0.72);
}

.np-error {
  margin: 8px 0 0;
  font-size: 12.5px;
  color: #ff8e8e;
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
  padding: 7px 14px;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.9);
  font-size: 13px;
  transition: background-color 0.15s ease;
}

.np-action-pill:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.18);
}

.np-action-pill.liked {
  background: rgba(230, 73, 111, 0.25);
  color: #ff8aa8;
}

.np-lyrics-col {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  padding: 28px 16px;
  mask-image: linear-gradient(to bottom, transparent 0%, black 12%, black 88%, transparent 100%);
}

.lyrics-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: rgba(255, 255, 255, 0.56);
  font-size: 15px;
}

.lyrics-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 36% 0;
}

.lyric-line {
  display: flex;
  align-items: baseline;
  gap: 14px;
  text-align: left;
  padding: 6px 12px;
  border-radius: var(--radius-md);
  color: rgba(255, 255, 255, 0.42);
  transition: color 0.2s ease, transform 0.2s ease, background-color 0.16s ease;
}

.lyric-line:hover {
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.78);
}

.lyric-line.passed {
  color: rgba(255, 255, 255, 0.55);
}

.lyric-line.active {
  color: #ffffff;
  font-weight: 700;
  transform: scale(1.02);
  transform-origin: left center;
}

.lyric-time {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.34);
  width: 42px;
  flex-shrink: 0;
}

.fs-sm .lyric-text {
  font-size: 17px;
  line-height: 1.55;
}

.fs-md .lyric-text {
  font-size: 22px;
  line-height: 1.5;
}

.fs-lg .lyric-text {
  font-size: 27px;
  line-height: 1.45;
}

.lyric-word {
  display: inline;
  background: linear-gradient(
    90deg,
    var(--accent) 0%,
    var(--accent) var(--word-fill, 0%),
    rgba(255, 255, 255, 0.48) var(--word-fill, 0%),
    rgba(255, 255, 255, 0.48) 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.np-footer {
  padding: 12px 56px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.np-progress-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.np-time {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.65);
  font-variant-numeric: tabular-nums;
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
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8px 24px rgba(var(--accent-rgb), 0.42);
}

.overlay-up-enter-active,
.overlay-up-leave-active {
  transition: opacity 0.22s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.overlay-up-enter-from,
.overlay-up-leave-to {
  opacity: 0;
  transform: translateY(28px);
}

@media (max-width: 860px) {
  .np-main {
    grid-template-columns: 1fr;
    padding: 8px 20px;
    gap: 16px;
  }
  .np-footer {
    padding: 10px 20px 18px;
  }
}
</style>
