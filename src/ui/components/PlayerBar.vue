<script setup lang="ts">
import { computed, ref } from 'vue';
import { player } from '../../core';
import {
  appStore,
  broadcastTogetherState,
  isTrackLiked,
  navigate,
  showToast,
  startDownloadTrack,
  toggleLikeTrack,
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

const prevVolume = ref(0.8);

const current = computed(() => player.state.current);
const isXimalaya = computed(() => isXimalayaPlatform(current.value?.platform));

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

function handleVolumeInput(e: Event): void {
  const v = Number((e.target as HTMLInputElement).value);
  player.setVolume(v);
  if (v > 0) prevVolume.value = v;
}

function toggleMute(): void {
  if (player.state.volume > 0) {
    prevVolume.value = player.state.volume;
    player.setVolume(0);
  } else {
    player.setVolume(prevVolume.value > 0 ? prevVolume.value : 0.8);
  }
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

      <!-- 中部：播放控制与时间 -->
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

          <button
            type="button"
            class="btn-icon"
            :class="{ active: appStore.nowPlayingOpen }"
            :disabled="!current"
            title="逐字歌词舞台 (L)"
            aria-label="打开逐字歌词舞台"
            @click="openNowPlaying(true)"
          >
            <Icons name="lyrics" :size="17" />
          </button>
        </div>

        <div class="time-readout tabular">
          {{ formatTime(player.state.positionSec) }} / {{ formatTime(player.state.durationSec) }}
        </div>
      </div>

      <!-- 右侧：一起听、加歌单、下载、音量、队列 -->
      <div class="bar-right">
        <button
          v-if="appStore.together.connected"
          type="button"
          class="badge badge-success together-pill"
          title="正在一起听，点击管理房间"
          @click="navigate({ name: 'together' })"
        >
          一起听 · {{ appStore.together.room }}
        </button>

        <button
          type="button"
          class="btn-icon"
          :disabled="!current"
          title="添加到本地歌单"
          aria-label="添加到本地歌单"
          @click="current && (appStore.addToPlaylistTracks = [current])"
        >
          <Icons name="playlist-add" :size="17" />
        </button>

        <button
          v-if="!isXimalaya"
          type="button"
          class="btn-icon"
          :disabled="!current"
          title="下载当前曲目"
          aria-label="下载当前曲目"
          @click="current && startDownloadTrack(current)"
        >
          <Icons name="download" :size="17" />
        </button>
        <button
          v-else
          type="button"
          class="btn-icon is-restricted"
          disabled
          title="喜马拉雅源因版权限制禁止下载"
          aria-label="喜马拉雅源因版权限制禁止下载"
        >
          <Icons name="ban" :size="16" />
        </button>

        <div class="volume-box">
          <button
            type="button"
            class="btn-icon"
            :title="player.state.volume === 0 ? '恢复音量' : '静音'"
            :aria-label="player.state.volume === 0 ? '恢复音量' : '静音'"
            @click="toggleMute"
          >
            <Icons :name="player.state.volume === 0 ? 'volume-mute' : 'volume'" :size="17" />
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            :value="player.state.volume"
            class="volume-slider"
            :style="{ '--vol-pct': `${Math.round(player.state.volume * 100)}%` }"
            aria-label="音量"
            @input="handleVolumeInput"
          />
        </div>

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
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: var(--dock-h);
  z-index: 60;
  display: flex;
  flex-direction: column;
  background: var(--glass-surface-dock);
  backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  border-top: 1px solid var(--glass-edge-strong);
  box-shadow: var(--shadow-dock);
}

.bar-progress-wrap {
  position: absolute;
  top: -6px;
  left: 0;
  right: 0;
  padding: 0 2px;
  z-index: 3;
}

.bar-body {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(210px, 1.15fr) minmax(240px, auto) minmax(210px, 1.15fr);
  align-items: center;
  gap: 14px;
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
  box-shadow: 0 4px 14px rgba(3, 4, 16, 0.28);
  transition: transform var(--dur-fast) var(--ease-standard);
}

.bar-cover-btn:hover {
  transform: scale(1.04);
}

.bar-cover-btn:active {
  transform: scale(0.95);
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

.bar-cover-btn:hover .cover-hover-mask {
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
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--glass-surface-control);
  border: 1px solid var(--glass-edge);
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
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--glass-inset-soft), 0 4px 18px rgba(var(--accent-rgb), 0.42);
  transition:
    transform var(--dur-fast) var(--ease-standard),
    filter var(--dur-fast) var(--ease-standard);
}

.play-main-btn:hover {
  filter: brightness(1.07);
  transform: scale(1.06);
}

.play-main-btn:active {
  transform: scale(0.92);
}

.time-readout {
  font-size: 11px;
  color: var(--color-fg-muted);
  line-height: 1.2;
}

.bar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.together-pill {
  cursor: pointer;
  margin-right: 4px;
}

.volume-box {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 2px;
}

.volume-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 78px;
  height: 5px;
  border-radius: 99px;
  background: linear-gradient(
    90deg,
    var(--accent) 0%,
    var(--accent) var(--vol-pct, 80%),
    var(--glass-surface-control) var(--vol-pct, 80%),
    var(--glass-surface-control) 100%
  );
  cursor: pointer;
}

.volume-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--color-fg);
  border: 2px solid var(--accent);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.42);
}

@media (max-width: 960px) {
  .bar-body {
    grid-template-columns: minmax(140px, 1fr) auto auto;
    padding: 6px 12px 4px;
  }
  .volume-slider {
    display: none;
  }
}
</style>
