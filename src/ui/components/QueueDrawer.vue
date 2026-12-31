<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { player } from '../../core';
import { appStore, playTrackList, showToast, trackKey } from '../state/appStore';
import { formatTime, getPlatformLabel } from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';

const listEl = ref<HTMLElement | null>(null);
const flashIndex = ref<number | null>(null);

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
            <span class="queue-count tabular">共 {{ player.state.queue.length }} 首</span>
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
            }"
            @click="playTrackList(player.state.queue, idx)"
          >
            <span class="queue-idx tabular">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="8" />
            <div class="queue-info">
              <div class="queue-title ellipsis">{{ track.title }}</div>
              <div class="queue-sub ellipsis">
                {{ track.artist || '未知歌手' }} · {{ getPlatformLabel(track.platform) }}
              </div>
            </div>
            <span class="queue-dur tabular">{{ formatTime(track.durationSec) }}</span>
            <button
              type="button"
              class="btn-icon queue-rm"
              title="从队列移除"
              aria-label="从队列移除"
              @click.stop="removeAt(idx)"
            >
              <Icons name="x" :size="14" />
            </button>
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
  width: min(372px, 92vw);
  height: 100%;
  background: var(--glass-surface-panel);
  backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  border-left: 1px solid var(--glass-edge-strong);
  box-shadow: var(--glass-inset-top), -18px 0 48px rgba(2, 3, 14, 0.45);
  display: flex;
  flex-direction: column;
}

.queue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  border-bottom: 1px solid var(--glass-edge);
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
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.queue-row:hover {
  background: var(--glass-surface-row-hover);
  border-color: var(--glass-edge);
  transform: translateX(2px);
}

.queue-row.playing {
  background: var(--glass-surface-row-active);
  border-color: var(--glass-edge-strong);
  box-shadow: var(--glass-inset-soft);
}

.queue-row.flash {
  box-shadow: 0 0 0 2px var(--accent);
}

.queue-idx {
  width: 24px;
  text-align: center;
  font-size: 12px;
  color: var(--color-fg-subtle);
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
  font-size: 11.5px;
  color: var(--color-fg-muted);
}

.queue-dur {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
}

.queue-rm {
  opacity: 0;
  width: 28px;
  height: 28px;
}

.queue-row:hover .queue-rm {
  opacity: 1;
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
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: var(--glass-surface-overlay);
  backdrop-filter: blur(var(--blur-overlay));
  color: var(--accent);
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--shadow-dropdown);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform var(--dur-fast) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard);
}

.queue-locate-btn:hover {
  background: var(--accent);
  color: var(--accent-contrast);
  transform: scale(1.06);
}

.drawer-enter-active,
.drawer-leave-active {
  transition: opacity var(--dur-medium) var(--ease-emphasized-decel);
}

.drawer-enter-active .queue-drawer,
.drawer-leave-active .queue-drawer {
  transition: transform var(--dur-medium) var(--ease-emphasized-decel);
}

.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
}

.drawer-enter-from .queue-drawer,
.drawer-leave-to .queue-drawer {
  transform: translateX(100%);
}
</style>
