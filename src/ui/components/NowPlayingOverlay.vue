<script setup lang="ts">
/**
 * 沉浸式毛玻璃播放页与逐字歌词 / 喜马拉雅字幕舞台
 * - 视觉对齐演示页 .stage-overlay（34px 面板毛玻璃 + 封面氛围径向光晕）
 * - 保留完整核心功能：QQ QRC 逐词高亮、点击歌词行跳转、手动滚动 4 秒不抢焦点、喜马拉雅专辑直达与禁下载、音源信息检测、情绪进度条
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  PLAYBACK_RATE_PRESETS,
  availableLyricModes,
  fetchLyrics,
  formatLyricOffset,
  formatPlaybackRate,
  getTrackLyricOffset,
  listManualSourceOptions,
  player,
  resolveEffectiveLyricMode,
  supportedQualitiesForTrack,
  type LyricDisplayMode,
  type LyricLine,
  type ManualSourceTarget,
  type QualityLevel,
} from '../../core';
import {
  appStore,
  openTrackPlaylistModal,
  broadcastTogetherState,
  dislikeTrack,
  getSleepTimerLabel,
  isTrackLiked,
  navigate,
  isTrackDownloading,
  requestDownloadTrack,
  setCurrentTrackLyricOffset,
  setPlaybackSpeed,
  showToast,
  switchCurrentAudioQuality,
  switchCurrentAudioSource,
  toggleLikeTrack,
  trackKey,
  updateSettings,
} from '../state/appStore';
import {
  formatTime,
  getPlatformBadgeStyle,
  getPlatformLabel,
  isLocalPlatform,
  isTauriRuntime,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';
import VolumeControl from './VolumeControl.vue';
import MoodProgressBar from './MoodProgressBar.vue';
import WindowControls from './WindowControls.vue';

const lyrics = ref<LyricLine[]>([]);
const lyricsLoading = ref(false);
const lyricsError = ref('');
const lyricFontSize = ref<'sm' | 'md' | 'lg'>('md');
const lyricsContainerRef = ref<HTMLElement | null>(null);
const openPopover = ref<'source' | 'quality' | 'speed' | 'offset' | null>(null);

let lyricsReqToken = 0;
let manualScrollUntil = 0;

const current = computed(() => player.state.current);
const isXimalaya = computed(() => isXimalayaPlatform(current.value?.platform));
const isLocal = computed(() => isLocalPlatform(current.value?.platform));
const hasWordTiming = computed(() => lyrics.value.some((l) => l.words && l.words.length > 0));
const tauriEnv = computed(() => isTauriRuntime());

const trackLyricOffset = computed(() => {
  void appStore.lyricOffsetVersion;
  return getTrackLyricOffset(current.value);
});

const lyricModeChoices = computed(() => availableLyricModes(lyrics.value));
const effectiveLyricMode = computed<LyricDisplayMode>(() =>
  resolveEffectiveLyricMode(appStore.settings.lyricDisplayMode, lyrics.value),
);

const lyricModeLabelMap: Record<LyricDisplayMode, string> = {
  original: '原文',
  bilingual: '双语',
  translation: '翻译',
  romanization: '音译',
};

const manualSourceOptions = computed(() => {
  void appStore.sources;
  return listManualSourceOptions(current.value);
});

const supportedQualities = computed(() => supportedQualitiesForTrack(current.value));
const activeQualityLabel = computed(() => {
  if (player.state.quality === 'flac') return 'FLAC';
  if (player.state.quality === '128k') return '128K';
  return '320K';
});

const activeSourceDisplay = computed(() => {
  const s = player.state.activeSource;
  if (!s) return '切换音源';
  const ext = s.extension ? ` · ${s.extension.toUpperCase()}` : '';
  return `${s.name}${ext}`;
});

const sleepLabel = computed(() => getSleepTimerLabel());
const rateLabel = computed(() => formatPlaybackRate(player.state.playbackRate));

const qualityChoices: { id: QualityLevel; label: string; sub: string }[] = [
  { id: '128k', label: '标准 128K', sub: '流畅省流' },
  { id: '320k', label: '高品 320K', sub: '均衡清晰' },
  { id: 'flac', label: '无损 FLAC', sub: '视平台与音源支持' },
];

const activeLineIndex = computed(() => {
  if (!lyrics.value.length) return -1;
  const pos = player.state.positionSec + trackLyricOffset.value + 0.12;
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

function closePopoverOutside(e: MouseEvent): void {
  const target = e.target as HTMLElement | null;
  if (target?.closest('.np-pop-wrap')) return;
  openPopover.value = null;
  document.removeEventListener('mousedown', closePopoverOutside, true);
}

function togglePopover(kind: 'source' | 'quality' | 'speed' | 'offset'): void {
  if (openPopover.value === kind) {
    openPopover.value = null;
    document.removeEventListener('mousedown', closePopoverOutside, true);
    return;
  }
  openPopover.value = kind;
  document.addEventListener('mousedown', closePopoverOutside, true);
}

function closePopover(): void {
  openPopover.value = null;
  document.removeEventListener('mousedown', closePopoverOutside, true);
}

function cycleLyricMode(): void {
  const modes = lyricModeChoices.value;
  if (modes.length <= 1) return;
  const idx = modes.indexOf(effectiveLyricMode.value);
  const next = modes[(idx + 1) % modes.length];
  updateSettings('lyricDisplayMode', next);
}

function nudgeOffset(delta: number): void {
  if (!current.value) return;
  setCurrentTrackLyricOffset(current.value, trackLyricOffset.value + delta);
}

function resetOffset(): void {
  if (!current.value) return;
  setCurrentTrackLyricOffset(current.value, 0);
}

async function pickSource(target: ManualSourceTarget): Promise<void> {
  closePopover();
  await switchCurrentAudioSource(target);
}

async function pickQuality(level: QualityLevel): Promise<void> {
  closePopover();
  if (level === player.state.quality) return;
  await switchCurrentAudioQuality(level);
}

function pickRate(rate: number): void {
  setPlaybackSpeed(rate);
  closePopover();
}

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', closePopoverOutside, true);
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
  const pos = player.state.positionSec + trackLyricOffset.value;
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
  player.seek(Math.max(0, line.timeSec - trackLyricOffset.value));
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

watch(
  () => trackKey(player.state.current),
  () => {
    closePopover();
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
          <span class="np-source-badge badge-platform" :style="getPlatformBadgeStyle(current.platform)">
            {{ getPlatformLabel(current.platform) }}
          </span>
          <span v-if="isXimalaya" class="np-source-badge">喜马拉雅 · 断点续播 / 字幕</span>
          <span v-else-if="hasWordTiming && appStore.settings.preferWordLyrics" class="np-source-badge is-accent">
            逐字歌词
          </span>
        </div>

        <div class="np-drag-spacer" data-tauri-drag-region />

        <div class="np-header-right">
          <!-- 翻译/音译/双语切换：仅当当前歌词有译文或音译数据时显示 -->
          <button
            v-if="lyricModeChoices.length > 1"
            type="button"
            class="np-chip-btn"
            :class="{ active: effectiveLyricMode !== 'original' }"
            title="切换歌词语言模式（原文 / 双语 / 翻译 / 音译）"
            @click="cycleLyricMode"
          >
            <Icons name="translate" :size="13" />
            <span>{{ lyricModeLabelMap[effectiveLyricMode] }}</span>
          </button>

          <!-- 歌词单曲偏移微调 -->
          <div v-if="lyrics.length && !isXimalaya" class="np-pop-wrap">
            <button
              type="button"
              class="np-chip-btn tabular"
              :class="{ active: trackLyricOffset !== 0 }"
              title="调整当前歌曲歌词时间偏移（持久化到单曲）"
              :aria-expanded="openPopover === 'offset'"
              @click="togglePopover('offset')"
            >
              偏移 {{ formatLyricOffset(trackLyricOffset) }}
            </button>
            <div v-if="openPopover === 'offset'" class="np-popover np-popover-down np-offset-pop">
              <div class="np-pop-head">单曲歌词偏移（正值提前）</div>
              <div class="np-offset-controls">
                <button type="button" class="np-offset-btn tabular" @click="nudgeOffset(-0.5)">-0.5s</button>
                <button type="button" class="np-offset-btn tabular" @click="nudgeOffset(-0.1)">-0.1s</button>
                <button type="button" class="np-offset-btn" :disabled="trackLyricOffset === 0" @click="resetOffset">重置</button>
                <button type="button" class="np-offset-btn tabular" @click="nudgeOffset(0.1)">+0.1s</button>
                <button type="button" class="np-offset-btn tabular" @click="nudgeOffset(0.5)">+0.5s</button>
              </div>
            </div>
          </div>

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
              title="播放队列"
              aria-label="播放队列"
              @click="appStore.queueOpen = !appStore.queueOpen"
            >
              <Icons name="queue" :size="15" />
              <span>播放队列</span>
            </button>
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
              @click="openTrackPlaylistModal(current)"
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

            <!-- 手动切音源（保进度） -->
            <div class="np-pop-wrap">
              <button
                type="button"
                class="np-action-pill"
                :disabled="player.state.switchingAudio || manualSourceOptions.length <= 1"
                title="手动切换播放音源（保留当前进度）"
                :aria-expanded="openPopover === 'source'"
                @click="togglePopover('source')"
              >
                <Icons :name="player.state.switchingAudio ? 'loader' : 'waveform'" :size="15" :class="{ spin: player.state.switchingAudio }" />
                <span>{{ player.state.switchingAudio ? '切换中…' : activeSourceDisplay }}</span>
              </button>
              <div v-if="openPopover === 'source'" class="np-popover np-popover-up" role="menu" aria-label="切换音源">
                <div class="np-pop-head">手动切换音源（保持播放进度）</div>
                <button
                  v-for="(opt, idx) in manualSourceOptions"
                  :key="`${opt.kind}_${idx}`"
                  type="button"
                  class="np-pop-item"
                  @click="pickSource(opt.target)"
                >
                  <span class="ellipsis">{{ opt.label }}</span>
                </button>
              </div>
            </div>

            <!-- 音质徽标快捷切换 -->
            <div v-if="supportedQualities.length" class="np-pop-wrap">
              <button
                type="button"
                class="np-action-pill tabular"
                :class="{ active: player.state.quality === 'flac' }"
                :disabled="player.state.switchingAudio"
                title="快捷切换音质（失败自动回退）"
                :aria-expanded="openPopover === 'quality'"
                @click="togglePopover('quality')"
              >
                <span>音质 · {{ activeQualityLabel }}</span>
              </button>
              <div v-if="openPopover === 'quality'" class="np-popover np-popover-up" role="menu" aria-label="切换音质">
                <button
                  v-for="q in qualityChoices"
                  :key="q.id"
                  type="button"
                  class="np-pop-item"
                  :class="{ active: player.state.quality === q.id }"
                  :disabled="!supportedQualities.includes(q.id)"
                  @click="pickQuality(q.id)"
                >
                  <span>{{ q.label }}</span>
                  <span class="np-pop-sub">{{ supportedQualities.includes(q.id) ? q.sub : '不支持' }}</span>
                </button>
              </div>
            </div>

            <!-- 倍速切换 -->
            <div class="np-pop-wrap">
              <button
                type="button"
                class="np-action-pill tabular"
                :class="{ active: player.state.playbackRate !== 1 }"
                title="切换播放倍速（保持原音调）"
                :aria-expanded="openPopover === 'speed'"
                @click="togglePopover('speed')"
              >
                <Icons name="speed" :size="15" />
                <span>{{ rateLabel }}</span>
              </button>
              <div v-if="openPopover === 'speed'" class="np-popover np-popover-up np-speed-pop" role="menu" aria-label="播放倍速">
                <button
                  v-for="r in PLAYBACK_RATE_PRESETS"
                  :key="r"
                  type="button"
                  class="np-pop-item tabular"
                  :class="{ active: player.state.playbackRate === r }"
                  @click="pickRate(r)"
                >
                  <span>{{ formatPlaybackRate(r) }}</span>
                  <Icons v-if="player.state.playbackRate === r" name="check" :size="14" />
                </button>
              </div>
            </div>

            <!-- 睡眠定时 -->
            <button
              type="button"
              class="np-action-pill tabular"
              :class="{ active: Boolean(appStore.sleepTimer) }"
              title="设置睡眠定时"
              @click="appStore.sleepTimerModalOpen = true"
            >
              <Icons name="moon" :size="15" />
              <span>{{ sleepLabel || '定时' }}</span>
            </button>

            <!-- 不喜欢屏蔽 -->
            <button
              type="button"
              class="np-action-pill"
              title="不喜欢这首歌并屏蔽跳过"
              @click="dislikeTrack(current)"
            >
              <Icons name="thumbs-down" :size="15" />
              <span>不喜欢</span>
            </button>

            <button
              v-if="!isXimalaya && !isLocal"
              type="button"
              class="np-action-pill"
              :disabled="isTrackDownloading(current)"
              title="下载到本地"
              @click="requestDownloadTrack(current)"
            >
              <Icons name="download" :size="15" />
              <span>下载</span>
            </button>
            <button
              v-else-if="isXimalaya"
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
              <span class="lyric-body">
                <span class="lyric-text">
                  <template v-if="effectiveLyricMode === 'translation' && line.translation">
                    {{ line.translation }}
                  </template>
                  <template
                    v-else-if="appStore.settings.preferWordLyrics && line.words && line.words.length && idx === activeLineIndex"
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
                <span
                  v-if="effectiveLyricMode === 'bilingual' && line.translation"
                  class="lyric-subtext"
                >
                  {{ line.translation }}
                </span>
                <span
                  v-else-if="effectiveLyricMode === 'romanization' && line.romanization"
                  class="lyric-subtext"
                >
                  {{ line.romanization }}
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- 底部播放控制条 -->
      <footer class="np-footer">
        <div class="np-progress-row">
          <MoodProgressBar
            :track="current"
            :position-sec="player.state.positionSec"
            :duration-sec="player.state.durationSec"
            :loading="player.state.loading"
            @seek="handleSeek"
          />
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
          <VolumeControl />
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
  background: var(--color-bg);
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
  border-left: 1px solid var(--border);
  flex-shrink: 0;
}

.stage-tag {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  padding: 3px 9px;
  border-radius: 6px;
  background: var(--color-muted);
  color: var(--color-fg-muted);
}

.np-source-badge {
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--color-card);
  color: var(--color-fg-muted);
}

.np-source-badge.is-accent {
  border-color: transparent;
  color: var(--accent);
  background: var(--accent-soft);
}

.np-icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.np-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.np-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 500;
  color: var(--color-fg-muted);
  background: var(--color-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.np-pop-wrap {
  position: relative;
}

.np-popover {
  position: absolute;
  right: 0;
  min-width: 196px;
  max-height: 280px;
  overflow-y: auto;
  padding: 6px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--color-card);
  box-shadow: var(--shadow-dropdown);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 120;
  text-align: left;
  animation: motionPopIn var(--motion-duration-fast) var(--motion-ease) both;
}

.np-popover-down {
  top: calc(100% + 8px);
}

.np-popover-up {
  bottom: calc(100% + 8px);
  left: 50%;
  right: auto;
  transform: translateX(-50%);
}

.np-speed-pop {
  min-width: 116px;
}

.np-offset-pop {
  min-width: 284px;
  padding: 10px;
}

.np-pop-head {
  font-size: 11px;
  color: var(--color-fg-subtle);
  padding: 4px 8px 6px;
}

.np-pop-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  color: var(--color-fg);
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.np-pop-item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.np-pop-item.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.np-pop-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.np-pop-sub {
  font-size: 11px;
  color: var(--color-fg-subtle);
}

.np-offset-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  justify-content: space-between;
}

.np-offset-btn {
  flex: 1;
  height: 30px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  color: var(--color-fg);
  font-size: 12px;
  font-weight: 600;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.np-offset-btn:hover:not(:disabled) {
  background: var(--color-muted-hover);
}

.np-offset-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.np-action-pill.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.lyric-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.lyric-subtext {
  font-size: 0.62em;
  line-height: 1.45;
  font-weight: 500;
  color: var(--color-fg-muted);
  opacity: 0.88;
}

.np-chip-btn:hover {
  background: var(--color-muted-hover);
  color: var(--color-fg);
}

.np-chip-btn.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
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
  border-radius: 20px;
  overflow: hidden;
  border: 1px solid var(--border);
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
  padding: 0 12px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  color: var(--color-fg);
  font-size: 12.5px;
  font-weight: 500;
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.np-action-pill:hover:not(:disabled) {
  background: var(--color-muted-hover);
}

.np-action-pill.liked {
  background: rgba(244, 63, 94, 0.16);
  color: #FB7185;
}

.np-action-pill.is-restricted {
  background: var(--color-destructive-soft);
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
    background-color var(--dur-fast) var(--ease-standard);
}

.lyric-line:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.lyric-line.passed {
  opacity: 0.62;
}

.lyric-line.active {
  color: var(--color-fg);
  font-weight: 700;
  background: var(--surface-active);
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

.np-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.np-play-btn {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.np-play-btn:hover {
  background: var(--color-accent-hover);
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
    background: var(--color-card);
    border: 1px solid var(--border);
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
