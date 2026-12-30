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
  <footer class="player-bar">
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
          :title="current ? '展开播放页与歌词' : '暂无播放'"
          @click="openNowPlaying(false)"
        >
          <CoverImage :src="current?.cover" :alt="current?.title || '封面'" :size="50" :radius="10" />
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
          :class="{ active: isTrackLiked(current) }"
          :title="isTrackLiked(current) ? '取消喜欢' : '添加到我喜欢'"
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
            @click="cycleMode"
          >
            <Icons :name="modeMeta.icon" :size="16" />
          </button>

          <button
            type="button"
            class="btn-icon"
            title="上一首"
            :disabled="!player.state.queue.length"
            @click="handlePrev"
          >
            <Icons name="prev" :size="18" />
          </button>

          <button
            type="button"
            class="play-main-btn"
            :title="player.state.playing ? '暂停' : '播放'"
            @click="handleToggle"
          >
            <Icons v-if="player.state.loading" name="loader" :size="20" class="spin" />
            <Icons v-else :name="player.state.playing ? 'pause' : 'play'" :size="20" />
          </button>

          <button
            type="button"
            class="btn-icon"
            title="下一首"
            :disabled="!player.state.queue.length"
            @click="handleNext"
          >
            <Icons name="next" :size="18" />
          </button>

          <span class="time-readout">
            {{ formatTime(player.state.positionSec) }} / {{ formatTime(player.state.durationSec) }}
          </span>
        </div>
      </div>

      <!-- 右侧：歌词、一起听、下载、音量、队列 -->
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
          title="歌词与播放详情"
          @click="openNowPlaying(true)"
        >
          <Icons name="lyrics" :size="17" />
        </button>

        <button
          type="button"
          class="btn-icon"
          :disabled="!current"
          title="添加到本地歌单"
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
          @click="current && startDownloadTrack(current)"
        >
          <Icons name="download" :size="17" />
        </button>

        <div class="volume-box">
          <button
            type="button"
            class="btn-icon"
            :title="player.state.volume === 0 ? '恢复音量' : '静音'"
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
            aria-label="音量"
            @input="handleVolumeInput"
          />
        </div>

        <button
          type="button"
          class="btn-icon"
          :class="{ active: appStore.queueOpen }"
          :title="`播放队列（${player.state.queue.length} 首）`"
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
  grid-column: 1 / -1;
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--glass-bg);
  backdrop-filter: blur(16px);
  border-top: 1px solid var(--border);
  z-index: 70;
}

.bar-progress-wrap {
  position: absolute;
  top: -6px;
  left: 0;
  right: 0;
  padding: 0 2px;
  z-index: 2;
}

.bar-body {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(220px, 1.15fr) auto minmax(220px, 1.15fr);
  align-items: center;
  gap: 16px;
  padding: 8px 20px 6px;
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
}

.cover-hover-mask {
  position: absolute;
  inset: 0;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.45);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.16s ease;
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
  font-weight: 600;
  color: var(--text);
  text-align: left;
  max-width: 100%;
}

.bar-title:hover {
  color: var(--accent);
}

.platform-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--surface-low);
  flex-shrink: 0;
}

.bar-sub-row {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.bar-error {
  color: var(--danger);
}

.bar-center {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.transport-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.play-main-btn {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 14px rgba(var(--accent-rgb), 0.34);
  transition: transform 0.12s ease, filter 0.14s ease;
}

.play-main-btn:hover {
  filter: brightness(1.07);
}

.play-main-btn:active {
  transform: scale(0.95);
}

.time-readout {
  margin-left: 6px;
  font-size: 12px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  min-width: 82px;
}

.bar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.together-pill {
  cursor: pointer;
  margin-right: 4px;
}

.volume-box {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0 4px;
}

.volume-slider {
  width: 78px;
  accent-color: var(--accent);
  cursor: pointer;
}

@media (max-width: 900px) {
  .bar-body {
    grid-template-columns: minmax(140px, 1fr) auto auto;
    padding: 8px 12px 6px;
  }
  .time-readout,
  .volume-slider {
    display: none;
  }
}
</style>
