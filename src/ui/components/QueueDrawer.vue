<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { player } from '../../core';
import { appStore, moveQueueTrack, playTrackList, showToast, trackKey } from '../state/appStore';
import { formatTime, getPlatformBadgeStyle, getPlatformLabel } from '../utils/format';
import CoverImage from './CoverImage.vue';
import TrackMenu from './TrackMenu.vue';
import Icons from './Icons.vue';

const listEl = ref<HTMLElement | null>(null);
const flashIndex = ref<number | null>(null);
const dragFromIndex = ref<number | null>(null);
const dragOverIndex = ref<number | null>(null);
let justDragged = false;

const hasCurrentInQueue = computed(
  () => player.state.index >= 0 && player.state.index < player.state.queue.length,
);

function removeAt(idx: number): void {
  if (idx < 0 || idx >= player.state.queue.length) return;
  const wasCurrent = idx === player.state.index;
  const remaining = player.state.queue.filter((_, i) => i !== idx);
  if (wasCurrent) {
    if (remaining.length) {
      void playTrackList(remaining, Math.min(idx, remaining.length - 1));
    } else {
      void player.playTracks([]);
    }
    return;
  }
  player.state.queue.splice(idx, 1);
  if (idx < player.state.index) {
    player.state.index -= 1;
  }
}

function clearQueue(): void {
  if (!player.state.queue.length) return;
  void player.playTracks([]);
  showToast('已清空播放队列', 'info');
}

function handleDragStart(idx: number, event: DragEvent): void {
  dragFromIndex.value = idx;
  dragOverIndex.value = idx;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(idx));
  }
}

function handleDragOver(idx: number, event: DragEvent): void {
  if (dragFromIndex.value === null) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  dragOverIndex.value = idx;
}

function handleDrop(idx: number, event: DragEvent): void {
  event.preventDefault();
  const from = dragFromIndex.value;
  dragFromIndex.value = null;
  dragOverIndex.value = null;
  if (from === null || from === idx) return;
  justDragged = true;
  window.setTimeout(() => { justDragged = false; }, 120);
  moveQueueTrack(from, idx);
}

function handleDragEnd(): void {
  dragFromIndex.value = null;
  dragOverIndex.value = null;
}

function handleRowClick(idx: number): void {
  if (justDragged) return;
  void playTrackList(player.state.queue, idx);
}

async function locateCurrent(): Promise<void> {
  if (!hasCurrentInQueue.value) return;
  await nextTick();
  const row = listEl.value?.querySelector(`[data-queue-idx="${player.state.index}"]`);
  if (row) {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashIndex.value = player.state.index;
    window.setTimeout(() => {
      if (flashIndex.value === player.state.index) flashIndex.value = null;
    }, 1100);
  }
}
</script>

<template>
  <Transition name="drawer">
    <div
      v-if="appStore.queueOpen"
      class="queue-backdrop"
      :class="{ 'over-stage': appStore.nowPlayingOpen }"
      @click.self="appStore.queueOpen = false"
    >
      <aside class="queue-drawer" aria-label="播放队列">
        <div class="queue-header">
          <div>
            <h3>播放队列</h3>
            <span class="queue-count tabular">共 {{ player.state.queue.length }} 首 · 拖动可调整顺序</span>
          </div>
          <div class="queue-header-actions">
            <button
              v-if="player.state.queue.length"
              type="button"
              class="btn btn-ghost btn-sm"
              @click="clearQueue"
            >
              清空
            </button>
            <button
              type="button"
              class="btn-icon"
              title="关闭队列"
              aria-label="关闭播放队列"
              @click="appStore.queueOpen = false"
            >
              <Icons name="x" :size="18" />
            </button>
          </div>
        </div>

        <div ref="listEl" class="queue-list">
          <div
            v-for="(track, idx) in player.state.queue"
            :key="`${trackKey(track)}_${idx}`"
            :data-queue-idx="idx"
            class="queue-row"
            :class="{
              playing: idx === player.state.index,
              flash: flashIndex === idx,
              dragging: dragFromIndex === idx,
              'drop-above': dragOverIndex === idx && dragFromIndex !== null && dragFromIndex > idx,
              'drop-below': dragOverIndex === idx && dragFromIndex !== null && dragFromIndex < idx,
            }"
            draggable="true"
            @dragstart="handleDragStart(idx, $event)"
            @dragover="handleDragOver(idx, $event)"
            @drop="handleDrop(idx, $event)"
            @dragend="handleDragEnd"
            @click="handleRowClick(idx)"
          >
            <span class="queue-grip" title="拖动排序" aria-hidden="true">
              <Icons name="grip" :size="14" />
            </span>
            <span class="queue-idx tabular">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="38" :radius="8" />
            <div class="queue-info">
              <div class="queue-title ellipsis">{{ track.title }}</div>
              <div class="queue-sub">
                <span class="ellipsis">{{ track.artist || '未知歌手' }}</span>
                <span class="badge badge-platform queue-platform-badge" :style="getPlatformBadgeStyle(track.platform)">
                  {{ getPlatformLabel(track.platform) }}
                </span>
              </div>
            </div>
            <div class="queue-move-ops" @click.stop>
              <button
                type="button"
                class="queue-move-btn"
                :disabled="idx === 0"
                title="上移一位"
                :aria-label="`将 ${track.title} 上移一位`"
                @click="moveQueueTrack(idx, idx - 1)"
              >
                <Icons name="arrow-up" :size="12" />
              </button>
              <button
                type="button"
                class="queue-move-btn"
                :disabled="idx === player.state.queue.length - 1"
                title="下移一位"
                :aria-label="`将 ${track.title} 下移一位`"
                @click="moveQueueTrack(idx, idx + 1)"
              >
                <Icons name="arrow-down" :size="12" />
              </button>
            </div>
            <span class="queue-dur tabular">{{ formatTime(track.durationSec) }}</span>
            <TrackMenu :track="track" remove-label="从队列移除" @remove="removeAt(idx)" />
          </div>

          <div v-if="!player.state.queue.length" class="queue-empty">
            播放队列为空，去挑选喜欢的歌曲吧。
          </div>
        </div>

        <button
          v-if="hasCurrentInQueue"
          type="button"
          class="queue-locate-btn"
          title="定位到正在播放的歌曲"
          aria-label="定位到正在播放的歌曲"
          @click="locateCurrent"
        >
          <Icons name="locate" :size="18" />
        </button>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.queue-backdrop {
  position: fixed;
  inset: 0 0 var(--dock-h) 0;
  z-index: 110;
  background: rgba(5, 6, 18, 0.34);
  display: flex;
  justify-content: flex-end;
}

.queue-backdrop.over-stage {
  inset: 0;
}

.queue-drawer {
  position: relative;
  width: min(392px, 92vw);
  height: 100%;
  background: var(--color-bg-elevated);
  border-left: 1px solid var(--border);
  box-shadow: var(--shadow-dropdown);
  display: flex;
  flex-direction: column;
}

.queue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border);
}

.queue-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.queue-count {
  font-size: 12px;
  color: var(--color-fg-muted);
}

.queue-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.queue-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 10px 68px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.queue-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard), opacity var(--dur-fast) var(--ease-standard);
}

.queue-row:hover {
  background: var(--surface-hover);
}

.queue-row.playing {
  background: var(--surface-active);
}

.queue-row.dragging {
  opacity: 0.45;
}

.queue-row.drop-above {
  box-shadow: inset 0 2px 0 0 var(--accent);
}

.queue-row.drop-below {
  box-shadow: inset 0 -2px 0 0 var(--accent);
}

.queue-row.flash {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.queue-grip {
  color: var(--color-fg-subtle);
  cursor: grab;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  opacity: 0.55;
}

.queue-row:hover .queue-grip {
  opacity: 1;
}

.queue-grip:active {
  cursor: grabbing;
}

.queue-idx {
  width: 20px;
  text-align: center;
  font-size: 12px;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.queue-row.playing .queue-idx,
.queue-row.playing .queue-title {
  color: var(--accent);
  font-weight: 600;
}

.queue-info {
  flex: 1;
  min-width: 0;
}

.queue-title {
  font-size: 13px;
  font-weight: 600;
}

.queue-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11.5px;
  color: var(--color-fg-muted);
}

.queue-platform-badge {
  font-size: 10px;
  padding: 1px 5px;
  flex-shrink: 0;
}

.queue-move-ops {
  display: flex;
  flex-direction: column;
  gap: 2px;
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-standard);
}

.queue-row:hover .queue-move-ops,
.queue-row:focus-within .queue-move-ops {
  opacity: 1;
}

.queue-move-btn {
  width: 20px;
  height: 16px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-fg-muted);
}

.queue-move-btn:hover:not(:disabled) {
  background: var(--surface-active);
  color: var(--color-fg);
}

.queue-move-btn:disabled {
  opacity: 0.25;
  cursor: not-allowed;
}

.queue-dur {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.queue-empty {
  padding: 48px 16px;
  text-align: center;
  color: var(--color-fg-muted);
}

.queue-locate-btn {
  position: absolute;
  right: 18px;
  bottom: 18px;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--color-card);
  color: var(--accent);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-dropdown);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.queue-locate-btn:hover {
  background: var(--accent);
  color: var(--accent-contrast);
  border-color: transparent;
}

.drawer-enter-active {
  transition: opacity var(--motion-duration) var(--motion-ease);
}

.drawer-leave-active {
  transition: opacity var(--motion-duration-exit) var(--motion-ease-exit);
}

.drawer-enter-active .queue-drawer {
  transition: transform var(--motion-duration) var(--motion-ease);
}

.drawer-leave-active .queue-drawer {
  transition: transform var(--motion-duration-exit) var(--motion-ease-exit);
}

.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
}

.drawer-enter-from .queue-drawer,
.drawer-leave-to .queue-drawer {
  transform: translate3d(100%, 0, 0);
}
</style>
