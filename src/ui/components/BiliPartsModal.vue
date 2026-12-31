<script setup lang="ts">
/**
 * B 站视频分 P 选择弹窗（接入 biliVideoParts）
 */
import { ref, watch } from 'vue';
import { biliVideoParts, player, type Track } from '../../core';
import {
  appStore,
  enqueueTrack,
  playTrackList,
  requestDownloadTrack,
  trackKey,
} from '../state/appStore';
import { formatTime, toChineseError } from '../utils/format';
import Icons from './Icons.vue';

const parts = ref<Track[]>([]);
const loading = ref(false);
const error = ref('');
let token = 0;

function closeModal(): void {
  appStore.biliPartsModal = null;
}

async function loadParts(): Promise<void> {
  const modal = appStore.biliPartsModal;
  if (!modal) return;
  const req = ++token;
  loading.value = true;
  error.value = '';
  parts.value = [];
  try {
    const list = await biliVideoParts(modal.bvid);
    if (req !== token) return;
    parts.value = list;
  } catch (err) {
    if (req !== token) return;
    error.value = toChineseError(err, '读取 B 站分 P 列表失败');
  } finally {
    if (req === token) loading.value = false;
  }
}

watch(
  () => appStore.biliPartsModal?.bvid,
  (bvid) => {
    if (bvid) void loadParts();
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="appStore.biliPartsModal" class="modal-backdrop" @click.self="closeModal">
    <div class="modal-panel" role="dialog" aria-modal="true" aria-label="B站视频分P列表">
      <div class="modal-header">
        <div class="min-w-0">
          <h3 class="modal-title ellipsis">{{ appStore.biliPartsModal.title }}</h3>
          <span class="bvid-sub tabular">{{ appStore.biliPartsModal.bvid }}</span>
        </div>
        <button type="button" class="btn-icon" aria-label="关闭" @click="closeModal">
          <Icons name="x" :size="18" />
        </button>
      </div>

      <div class="modal-body">
        <div v-if="loading" class="state-box">
          <Icons name="loader" :size="18" class="spin" /> 正在读取视频分 P…
        </div>
        <div v-else-if="error" class="err-box" role="alert">
          <span>{{ error }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadParts">重试</button>
        </div>
        <template v-else-if="parts.length">
          <div class="parts-head">
            <span class="badge">共 {{ parts.length }} 个分 P</span>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              @click="playTrackList(parts, 0)"
            >
              <Icons name="play" :size="13" />
              顺序播放全部
            </button>
          </div>
          <div class="parts-list">
            <div
              v-for="(part, idx) in parts"
              :key="`bp_${trackKey(part)}_${idx}`"
              class="part-row"
              :class="{ playing: trackKey(player.state.current) === trackKey(part) }"
            >
              <span class="part-idx tabular">P{{ part.raw?.p || idx + 1 }}</span>
              <button
                type="button"
                class="part-title ellipsis"
                @click="playTrackList(parts, idx)"
              >
                {{ part.title }}
              </button>
              <span class="part-dur tabular">{{ formatTime(part.durationSec) }}</span>
              <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(part)">
                <Icons name="queue" :size="14" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="下载该分P"
                @click="requestDownloadTrack(part)"
              >
                <Icons name="download" :size="14" />
              </button>
            </div>
          </div>
        </template>
        <div v-else class="state-box">未找到可播放分 P。</div>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-outline btn-sm" @click="closeModal">关闭</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.min-w-0 {
  min-width: 0;
}

.bvid-sub {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
}

.parts-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.parts-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 360px;
  overflow-y: auto;
}

.part-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
}

.part-row.playing {
  background: var(--surface-active);
}

.part-idx {
  font-size: 11.5px;
  color: var(--accent);
  font-weight: 600;
  flex-shrink: 0;
}

.part-title {
  flex: 1;
  min-width: 0;
  text-align: left;
  font-size: 13px;
  color: var(--color-fg);
}

.part-dur {
  font-size: 11.5px;
  color: var(--color-fg-muted);
  flex-shrink: 0;
}

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  color: var(--color-fg-muted);
}

.err-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 12.5px;
}
</style>
