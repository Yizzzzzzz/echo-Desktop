<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import {
  PLAYBACK_RATE_PRESETS,
  formatPlaybackRate,
  player,
  supportedQualitiesForTrack,
  type QualityLevel,
} from '../../core';
import {
  appStore,
  openTrackPlaylistModal,
  broadcastTogetherState,
  getActiveTogetherSummary,
  getSleepTimerLabel,
  isAnyTogetherConnected,
  isTrackLiked,
  navigate,
  isTrackDownloading,
  requestDownloadTrack,
  setPlaybackSpeed,
  showToast,
  switchCurrentAudioQuality,
  toggleLikeTrack,
} from '../state/appStore';
import {
  getPlatformColor,
  getPlatformLabel,
  isLocalPlatform,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';
import MoodProgressBar from './MoodProgressBar.vue';
import VolumeControl from './VolumeControl.vue';

const current = computed(() => player.state.current);
const isXimalaya = computed(() => isXimalayaPlatform(current.value?.platform));
const isLocal = computed(() => isLocalPlatform(current.value?.platform));
const sleepLabel = computed(() => getSleepTimerLabel());
const rateLabel = computed(() => formatPlaybackRate(player.state.playbackRate));
const supportedQualities = computed(() => supportedQualitiesForTrack(current.value));
const activeQualityLabel = computed(() => {
  if (player.state.quality === 'flac') return 'FLAC';
  if (player.state.quality === '128k') return '128K';
  return '320K';
});

const openPopover = ref<'speed' | 'quality' | null>(null);

const qualityChoices: { id: QualityLevel; label: string; sub: string }[] = [
  { id: '128k', label: '标准 128K', sub: '流畅省流' },
  { id: '320k', label: '高品 320K', sub: '均衡清晰' },
  { id: 'flac', label: '无损 FLAC', sub: '视平台与音源支持' },
];

function closePopoverOnOutside(e: MouseEvent): void {
  const target = e.target as HTMLElement | null;
  if (target?.closest('.bar-pop-wrap')) return;
  openPopover.value = null;
  document.removeEventListener('mousedown', closePopoverOnOutside, true);
}

function togglePopover(kind: 'speed' | 'quality'): void {
  if (openPopover.value === kind) {
    openPopover.value = null;
    document.removeEventListener('mousedown', closePopoverOnOutside, true);
    return;
  }
  openPopover.value = kind;
  document.addEventListener('mousedown', closePopoverOnOutside, true);
}

function pickRate(rate: number): void {
  setPlaybackSpeed(rate);
  openPopover.value = null;
  document.removeEventListener('mousedown', closePopoverOnOutside, true);
}

async function pickQuality(level: QualityLevel): Promise<void> {
  openPopover.value = null;
  document.removeEventListener('mousedown', closePopoverOnOutside, true);
  if (level === player.state.quality) return;
  await switchCurrentAudioQuality(level);
}

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', closePopoverOnOutside, true);
});

const modeMeta = computed(() => {
  switch (player.state.mode) {
    case 'shuffle':
      return { icon: 'shuffle', label: '随机播放', next: 'repeat-one' as const };
    case 'repeat-one':
      return { icon: 'repeat-one', label: '单曲循环', next: 'sequence' as const };
    default:
      return { icon: 'repeat', label: '顺序播放', next: 'shuffle' as const };
  }
});

function cycleMode(): void {
  const next = modeMeta.value.next;
  player.setMode(next);
  if (player.state.mode !== next) {
    showToast('一起听听众无权切换播放模式', 'error');
    return;
  }
  const labelMap = {
    sequence: '顺序播放',
    shuffle: '随机播放',
    'repeat-one': '单曲循环',
  };
  showToast(`已切换为${labelMap[next]}`, 'info', 1800);
}

async function handleToggle(): Promise<void> {
  if (!current.value) {
    showToast('当前没有可播放的曲目，请先从首页、歌单或顶栏搜索选择歌曲', 'info');
    return;
  }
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

function openNowPlaying(focusLyrics = false): void {
  if (!current.value) {
    showToast('暂无正在播放的歌曲', 'info', 2000);
    return;
  }
  appStore.nowPlayingFocusLyrics = focusLyrics;
  appStore.nowPlayingOpen = true;
}
</script>

<template>
  <footer class="player-bar" aria-label="底部播放控制坞">
    <!-- 顶部全宽情绪进度条（含高潮标记占位逻辑） -->
    <div class="bar-progress-wrap">
      <MoodProgressBar
        :track="current"
        :position-sec="player.state.positionSec"
        :duration-sec="player.state.durationSec"
        :loading="player.state.loading"
        compact
        @seek="handleSeek"
      />
    </div>

    <div class="bar-body">
      <!-- 左侧：封面与曲目信息 -->
      <div class="bar-left">
        <button
          type="button"
          class="bar-cover-btn"
          :title="current ? '展开沉浸式逐字歌词舞台' : '暂无播放'"
          :aria-label="current ? '展开沉浸式逐字歌词舞台' : '暂无播放'"
          @click="openNowPlaying(false)"
        >
          <CoverImage :src="current?.cover" :alt="current?.title || '封面'" :size="52" :radius="10" />
          <span v-if="current" class="cover-hover-mask">
            <Icons name="chevron-up" :size="18" />
          </span>
        </button>

        <div class="bar-track-meta">
          <div class="bar-title-row">
            <button
              type="button"
              class="bar-title ellipsis"
              @click="openNowPlaying(false)"
            >
              {{ current?.title || '暂无播放' }}
            </button>
            <span
              v-if="current"
              class="platform-pill"
              :style="{ color: getPlatformColor(current.platform) }"
            >
              {{ getPlatformLabel(current.platform) }}
            </span>
          </div>
          <div class="bar-sub-row ellipsis">
            <span v-if="player.state.error" class="bar-error" :title="player.state.error">
              播放异常：{{ player.state.error }}
            </span>
            <span v-else-if="current">
              {{ current.artist || '未知歌手' }}
              <template v-if="current.album"> · {{ current.album }}</template>
            </span>
            <span v-else>从顶栏搜索或歌单选择一首歌曲开始收听</span>
          </div>
        </div>

        <button
          v-if="current"
          type="button"
          class="btn-icon"
          :class="{ 'is-liked': isTrackLiked(current) }"
          :title="isTrackLiked(current) ? '取消喜欢' : '添加到我喜欢'"
          :aria-label="isTrackLiked(current) ? '取消喜欢' : '添加到我喜欢'"
          :aria-pressed="isTrackLiked(current)"
          @click="toggleLikeTrack(current)"
        >
          <Icons :name="isTrackLiked(current) ? 'heart-filled' : 'heart'" :size="17" />
        </button>
      </div>

      <!-- 中部：播放控制 -->
      <div class="bar-center">
        <div class="transport-row">
          <button
            type="button"
            class="btn-icon"
            :class="{ active: player.state.mode !== 'sequence' }"
            :title="modeMeta.label"
            :aria-label="modeMeta.label"
            @click="cycleMode"
          >
            <Icons :name="modeMeta.icon" :size="16" />
          </button>

          <button
            type="button"
            class="btn-icon"
            title="上一首"
            aria-label="上一首"
            :disabled="!player.state.queue.length"
            @click="handlePrev"
          >
            <Icons name="prev" :size="18" />
          </button>

          <button
            type="button"
            class="play-main-btn"
            :title="player.state.playing ? '暂停 (Space)' : '播放 (Space)'"
            :aria-label="player.state.playing ? '暂停' : '播放'"
            :aria-pressed="player.state.playing"
            @click="handleToggle"
          >
            <Icons v-if="player.state.loading" name="loader" :size="20" class="spin" />
            <Icons v-else :name="player.state.playing ? 'pause' : 'play'" :size="20" />
          </button>

          <button
            type="button"
            class="btn-icon"
            title="下一首"
            aria-label="下一首"
            :disabled="!player.state.queue.length"
            @click="handleNext"
          >
            <Icons name="next" :size="18" />
          </button>

          <VolumeControl v-if="!appStore.nowPlayingOpen || !current" />
        </div>
      </div>

      <!-- 右侧：一起听、音质、倍速、睡眠定时、加歌单、下载、队列 -->
      <div class="bar-right">
        <button
          v-if="isAnyTogetherConnected()"
          type="button"
          class="badge badge-success together-pill"
          title="正在一起听，点击管理房间"
          @click="navigate({ name: 'together' })"
        >
          {{ getActiveTogetherSummary() }}
        </button>

        <!-- 快捷音质徽标 -->
        <div v-if="current && supportedQualities.length" class="bar-pop-wrap">
          <button
            type="button"
            class="bar-mini-pill tabular"
            :class="{ active: player.state.quality === 'flac' }"
            :disabled="player.state.switchingAudio"
            :title="`切换音质（当前 ${activeQualityLabel}）`"
            :aria-label="`切换音质，当前 ${activeQualityLabel}`"
            :aria-expanded="openPopover === 'quality'"
            @click="togglePopover('quality')"
          >
            {{ player.state.switchingAudio ? '切换中' : activeQualityLabel }}
          </button>
          <div v-if="openPopover === 'quality'" class="bar-popover" role="menu" aria-label="选择播放音质">
            <button
              v-for="q in qualityChoices"
              :key="q.id"
              type="button"
              class="bar-pop-item"
              :class="{ active: player.state.quality === q.id }"
              :disabled="!supportedQualities.includes(q.id)"
              @click="pickQuality(q.id)"
            >
              <span>{{ q.label }}</span>
              <span class="bar-pop-sub">{{ supportedQualities.includes(q.id) ? q.sub : '不支持' }}</span>
            </button>
          </div>
        </div>

        <!-- 倍速快捷切换 -->
        <div class="bar-pop-wrap">
          <button
            type="button"
            class="bar-mini-pill tabular"
            :class="{ active: player.state.playbackRate !== 1 }"
            :title="`播放倍速（当前 ${rateLabel}，保持原音调）`"
            :aria-label="`播放倍速，当前 ${rateLabel}`"
            :aria-expanded="openPopover === 'speed'"
            @click="togglePopover('speed')"
          >
            {{ rateLabel }}
          </button>
          <div v-if="openPopover === 'speed'" class="bar-popover bar-popover-speed" role="menu" aria-label="选择播放倍速">
            <button
              v-for="r in PLAYBACK_RATE_PRESETS"
              :key="r"
              type="button"
              class="bar-pop-item tabular"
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
          class="bar-sleep-btn"
          :class="{ active: Boolean(appStore.sleepTimer) }"
          :title="sleepLabel ? `睡眠定时：${sleepLabel}` : '睡眠定时'"
          :aria-label="sleepLabel ? `睡眠定时剩余 ${sleepLabel}` : '打开睡眠定时'"
          @click="appStore.sleepTimerModalOpen = true"
        >
          <Icons name="moon" :size="15" />
          <span v-if="sleepLabel" class="bar-sleep-text tabular">{{ sleepLabel }}</span>
        </button>

        <button
          type="button"
          class="btn-icon"
          :disabled="!current"
          title="添加到本地歌单"
          aria-label="添加到本地歌单"
          @click="current && openTrackPlaylistModal(current)"
        >
          <Icons name="playlist-add" :size="17" />
        </button>

        <button
          v-if="!isXimalaya && !isLocal"
          type="button"
          class="btn-icon"
          :disabled="!current || isTrackDownloading(current)"
          title="下载当前曲目"
          aria-label="下载当前曲目"
          @click="current && requestDownloadTrack(current)"
        >
          <Icons name="download" :size="17" />
        </button>
        <button
          v-else-if="isXimalaya"
          type="button"
          class="btn-icon is-restricted"
          disabled
          title="喜马拉雅源因版权限制禁止下载"
          aria-label="喜马拉雅源因版权限制禁止下载"
        >
          <Icons name="ban" :size="16" />
        </button>

        <button
          type="button"
          class="btn-icon"
          :class="{ active: appStore.queueOpen }"
          :title="`播放队列（${player.state.queue.length} 首）`"
          :aria-label="`播放队列（${player.state.queue.length} 首）`"
          :aria-expanded="appStore.queueOpen"
          @click="appStore.queueOpen = !appStore.queueOpen"
        >
          <Icons name="queue" :size="18" />
        </button>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.player-bar {
  position: relative;
  margin-left: var(--rail-w);
  width: auto;
  height: var(--dock-h);
  flex-shrink: 0;
  z-index: 45;
  display: flex;
  flex-direction: column;
  background: var(--chrome-dock-bg);
  border-top: 1px solid var(--border);
  transition: margin-left var(--dur-rail) var(--ease-rail);
}

.bar-progress-wrap {
  position: absolute;
  top: -12px;
  left: 0;
  right: 0;
  padding: 0 2px;
  z-index: 3;
}

.bar-body {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(200px, 1.1fr) minmax(220px, auto) minmax(240px, 1.2fr);
  align-items: center;
  gap: 12px;
  padding: 6px 18px 4px;
}

.bar-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.bar-cover-btn {
  position: relative;
  border-radius: 10px;
  flex-shrink: 0;
  display: inline-flex;
  transition: opacity var(--dur-fast) var(--ease-standard);
}

.bar-cover-btn:hover {
  opacity: 0.92;
}

.cover-hover-mask {
  position: absolute;
  inset: 0;
  border-radius: 10px;
  background: rgba(5, 6, 18, 0.48);
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-standard);
}

.bar-cover-btn:hover .cover-hover-mask,
.bar-cover-btn:focus-visible .cover-hover-mask {
  opacity: 1;
}

.bar-track-meta {
  flex: 1;
  min-width: 0;
}

.bar-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bar-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--color-fg);
  text-align: left;
  max-width: 100%;
  transition: color var(--dur-fast) var(--ease-standard);
}

.bar-title:hover {
  color: var(--accent);
}

.platform-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--color-muted);
  flex-shrink: 0;
}

.bar-sub-row {
  font-size: 12px;
  color: var(--color-fg-muted);
  margin-top: 2px;
}

.bar-error {
  color: var(--color-destructive);
}

.is-liked {
  color: #F43F5E;
}

.bar-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.transport-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.play-main-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.play-main-btn:hover {
  background: var(--color-accent-hover);
}

.bar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.bar-pop-wrap {
  position: relative;
}

.bar-mini-pill {
  height: 26px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--color-muted);
  color: var(--color-fg-muted);
  font-size: 11px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}

.bar-mini-pill:hover:not(:disabled) {
  background: var(--color-muted-hover);
  color: var(--color-fg);
}

.bar-mini-pill.active {
  border-color: transparent;
  background: var(--accent-soft);
  color: var(--accent);
}

.bar-sleep-btn {
  height: 28px;
  padding: 0 7px;
  border-radius: var(--radius-sm);
  color: var(--color-fg-muted);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.bar-sleep-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.bar-sleep-btn.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.bar-sleep-text {
  font-size: 11px;
}

.bar-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  right: 0;
  min-width: 176px;
  padding: 5px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--color-card);
  box-shadow: var(--shadow-dropdown);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 90;
  animation: motionPopIn var(--motion-duration-fast) var(--motion-ease) both;
}

.bar-popover-speed {
  min-width: 112px;
}

.bar-pop-item {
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

.bar-pop-item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.bar-pop-item.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.bar-pop-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.bar-pop-sub {
  font-size: 11px;
  color: var(--color-fg-subtle);
}

.together-pill {
  cursor: pointer;
  margin-right: 4px;
}

@media (max-width: 960px) {
  .bar-body {
    grid-template-columns: minmax(140px, 1fr) auto auto;
    padding: 6px 12px 4px;
  }
}
</style>
