<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { splitArtistNames, type Track } from '../../core';
import {
  blockArtist,
  dislikeTrack,
  isTrackDownloading,
  openTrackPlaylistModal,
  playNextTrack,
  requestDownloadTrack,
} from '../state/appStore';
import { isLocalPlatform, isXimalayaPlatform } from '../utils/format';
import Icons from './Icons.vue';

const props = defineProps<{ track: Track; removeLabel?: string; downloadLabel?: string; downloading?: boolean }>();
const emit = defineEmits<{ remove: [] }>();
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const position = ref<{ right: string; top?: string; bottom?: string }>();

const primaryArtist = computed(() => {
  const names = splitArtistNames(props.track.artist);
  const first = names[0] || '';
  return first && first !== '未知歌手' ? first : '';
});

function outside(event: Event) {
  const path = event.composedPath();
  if (trigger.value && path.includes(trigger.value)) return;
  if (panel.value && path.includes(panel.value)) return;
  close();
}

function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  close();
  trigger.value?.focus();
}

function close() {
  if (!position.value) return;
  position.value = undefined;
  document.removeEventListener('click', outside, true);
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('scroll', close, true);
  window.removeEventListener('resize', close);
  window.removeEventListener('keydown', escape, true);
}

function toggle(event: MouseEvent) {
  if (position.value || !trigger.value) return close();
  const rect = trigger.value.getBoundingClientRect();
  position.value = {
    right: Math.max(8, Math.min(innerWidth - 204, innerWidth - rect.right)) + 'px',
    ...(innerHeight - rect.bottom < 252
      ? { bottom: innerHeight - rect.top + 4 + 'px' }
      : { top: rect.bottom + 4 + 'px' }),
  };
  document.addEventListener('click', outside, true);
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('scroll', close, true);
  window.addEventListener('resize', close);
  window.addEventListener('keydown', escape, true);
  if (event.detail === 0) void nextTick(() => panel.value?.querySelector('button')?.focus({ preventScroll: true }));
}

function add() {
  openTrackPlaylistModal(props.track);
}

onBeforeUnmount(close);
</script>

<template>
  <button ref="trigger" type="button" class="btn-icon" title="更多操作"
    :aria-label="track.title + ' 的更多操作'" :aria-expanded="!!position" @click.stop="toggle" @dblclick.stop>
    <Icons name="more" :size="18" />
  </button>
  <Teleport to="body">
    <div v-if="position" ref="panel" class="track-menu" :style="position" @mousedown.stop @click.stop="close">
      <button type="button" @click="add"><Icons name="playlist-add" :size="15" />添加到歌单</button>
      <button v-if="isLocalPlatform(track.platform)" type="button" disabled>
        <Icons name="folder" :size="15" />本地音乐
      </button>
      <button v-else-if="isXimalayaPlatform(track.platform)" type="button" disabled>
        <Icons name="ban" :size="15" />喜马拉雅禁止下载
      </button>
      <button v-else type="button" :disabled="downloading || isTrackDownloading(track)" @click="requestDownloadTrack(track)">
        <Icons name="download" :size="15" />{{ downloadLabel || '下载' }}
      </button>
      <button v-if="removeLabel" type="button" class="remove" @click="emit('remove')">
        <Icons name="trash" :size="15" />{{ removeLabel }}
      </button>
      <div class="menu-divider" role="separator" />
      <button type="button" @click="playNextTrack(track)">
        <Icons name="play-next" :size="15" />下一首播放
      </button>
      <button type="button" @click="dislikeTrack(track)">
        <Icons name="thumbs-down" :size="15" />不喜欢这首歌
      </button>
      <button v-if="primaryArtist" type="button" @click="blockArtist(primaryArtist)">
        <Icons name="ban" :size="15" /><span class="ellipsis">屏蔽歌手：{{ primaryArtist }}</span>
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.track-menu {
  position: fixed;
  z-index: 150;
  width: 196px;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--color-card);
  color: var(--color-fg);
  box-shadow: var(--shadow-dropdown);
  animation: motionPopIn var(--motion-duration-fast) var(--motion-ease) both;
}
.track-menu button {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 9px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  text-align: left;
  transition: background-color var(--motion-duration-fast) var(--motion-ease);
}
.track-menu button:hover:not(:disabled) { background: var(--surface-hover); }
.menu-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
}
.remove { color: var(--color-destructive); }
</style>
