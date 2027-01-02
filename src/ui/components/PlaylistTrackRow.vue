<script setup lang="ts">
import type { Track } from '../../core';
import { formatTime } from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';
import TrackMenu from './TrackMenu.vue';

const props = defineProps<{
  track: Track;
  index: number;
  trackKeyStr: string;
  playing: boolean;
  liked: boolean;
  blocked?: boolean;
  flashing: boolean;
  multiSelect: boolean;
  selected: boolean;
  resumeSec?: number;
  removeLabel?: string;
  platformLabel: string;
  platformBadgeStyle: Record<string, string>;
}>();

const emit = defineEmits<{
  play: [index: number];
  'toggle-select': [key: string];
  'toggle-like': [track: Track];
  enqueue: [track: Track];
  'open-bili-parts': [track: Track];
  remove: [track: Track];
}>();

function handleMainClick(): void {
  if (props.multiSelect) emit('toggle-select', props.trackKeyStr);
  else emit('play', props.index);
}
</script>

<template>
  <div
    :data-track-key="trackKeyStr"
    class="track-row"
    :class="{
      playing,
      'is-blocked': blocked,
      'locate-flash': flashing,
    }"
    @dblclick="emit('play', index)"
  >
    <div class="track-index">
      <input
        v-if="multiSelect"
        type="checkbox"
        :checked="selected"
        @change="emit('toggle-select', trackKeyStr)"
      />
      <span v-else>{{ index + 1 }}</span>
    </div>

    <CoverImage :src="track.cover" :alt="track.title" :size="42" :radius="8" />

    <div class="track-title-col" @click="handleMainClick">
      <div class="track-title ellipsis">
        {{ track.title }}
        <span
          v-if="blocked"
          class="badge badge-danger"
          style="margin-left: 6px; font-size: 10px"
        >
          已屏蔽
        </span>
        <span
          v-if="resumeSec && resumeSec > 0"
          class="badge badge-accent"
          style="margin-left: 6px"
        >
          已听至 {{ formatTime(resumeSec) }}
        </span>
      </div>
      <div class="track-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
    </div>

    <div class="track-col-album ellipsis muted">{{ track.album || '—' }}</div>

    <div class="track-col-platform">
      <span class="badge badge-platform" :style="platformBadgeStyle">{{ platformLabel }}</span>
    </div>

    <div class="muted tabular">{{ formatTime(track.durationSec) }}</div>

    <div class="track-actions">
      <button
        v-if="track.platform === 'bilibili' && /^BV/i.test(track.platformId)"
        type="button"
        class="btn-icon"
        title="查看视频分P"
        aria-label="查看视频分P"
        @click="emit('open-bili-parts', track)"
      >
        <Icons name="layers" :size="15" />
      </button>
      <button
        type="button"
        class="btn-icon"
        :class="{ 'is-liked': liked }"
        :title="liked ? '取消喜欢' : '加入我喜欢'"
        :aria-label="liked ? '取消喜欢' : '加入我喜欢'"
        :aria-pressed="liked"
        @click="emit('toggle-like', track)"
      >
        <Icons :name="liked ? 'heart-filled' : 'heart'" :size="15" />
      </button>
      <button
        type="button"
        class="btn-icon"
        title="加入播放队列"
        aria-label="加入播放队列"
        @click="emit('enqueue', track)"
      >
        <Icons name="queue" :size="15" />
      </button>
      <TrackMenu
        :track="track"
        :remove-label="removeLabel"
        @remove="emit('remove', track)"
      />
    </div>
  </div>
</template>
