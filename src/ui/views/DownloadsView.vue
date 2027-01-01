<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  appStore, cancelDownloadTask, openDownloadsFolder, playDownloadedRecord, removeDownloadRecord,
} from '../state/appStore';
import { getPlatformLabel } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';
import TrackMenu from '../components/TrackMenu.vue';

const tabs = ['本地歌曲', '下载管理'] as const;
const active = ref<typeof tabs[number]>('本地歌曲');
const filterQuery = ref('');
const normalizedQuery = computed(() => filterQuery.value.trim().toLowerCase());

const filteredDownloads = computed(() => {
  const q = normalizedQuery.value;
  const records = active.value === '本地歌曲'
    ? appStore.downloads.filter(rec => rec.status === 'done' && rec.savedPath)
    : appStore.downloads;
  if (!q) return records;
  return records.filter(
    (rec) =>
      rec.track.title.toLowerCase().includes(q) ||
      (rec.track.artist ?? '').toLowerCase().includes(q) ||
      getPlatformLabel(rec.track.platform).toLowerCase().includes(q),
  );
});
</script>

<template>
  <div class="downloads">
    <div class="content-head">
      <div>
        <h2>本地和下载</h2>
        <p class="section-hint">
          本地歌曲来自已完成的下载。移除记录会从列表中移除歌曲，保留磁盘文件。
        </p>
      </div>
      <div class="head-ops">
        <button type="button" class="btn btn-outline btn-sm" @click="openDownloadsFolder">
          <Icons name="folder" :size="15" />
          打开下载目录
        </button>
      </div>
    </div>

    <div class="toolbar">
      <button v-for="tab in tabs" :key="tab" type="button" class="btn btn-sm"
        :class="active === tab ? 'btn-tonal' : 'btn-ghost'" :aria-pressed="active === tab" @click="active = tab">
        {{ tab }}
      </button>
      <input v-model="filterQuery" type="search" class="input" placeholder="搜索歌曲、歌手或平台" aria-label="搜索本地和下载" />
    </div>
    <div v-if="filteredDownloads.length" class="download-list">
      <div v-for="rec in filteredDownloads" :key="rec.id" class="dl-row card">
        <CoverImage :src="rec.track.cover" :alt="rec.track.title" :size="46" :radius="9" />
        <div class="dl-info">
          <div class="dl-title ellipsis">{{ rec.track.title }}</div>
          <div class="dl-sub ellipsis">
            {{ rec.track.artist }} · {{ getPlatformLabel(rec.track.platform) }}
          </div>
          <div
            v-if="rec.status === 'done' && rec.savedPath"
            class="dl-path ellipsis"
            :title="rec.savedPath"
          >
            本地文件：{{ rec.savedPath }}
          </div>
          <div v-else-if="rec.status === 'error'" class="dl-err">
            失败原因：{{ rec.error || '未知错误' }}
          </div>
          <div v-else-if="rec.status === 'cancelled'" class="dl-cancelled">
            {{ rec.error || '下载已取消并清理临时文件' }}
          </div>
        </div>

        <span
          class="badge"
          :class="
            rec.status === 'done'
              ? 'badge-success'
              : rec.status === 'error'
                ? 'badge-danger'
                : rec.status === 'cancelled'
                  ? 'badge-warning'
                  : 'badge-accent'
          "
        >
          {{
            rec.status === 'done'
              ? '已完成'
              : rec.status === 'error'
                ? '下载失败'
                : rec.status === 'cancelled'
                  ? '已取消'
                  : rec.cancelling
                    ? '取消中…'
                    : '下载中…'
          }}
        </span>

        <div class="dl-actions">
          <button
            v-if="rec.status === 'downloading'"
            type="button"
            class="btn btn-danger btn-sm"
            :disabled="rec.cancelling || !rec.transferId"
            @click="cancelDownloadTask(rec.id)"
          >
            {{ rec.cancelling ? '取消中…' : '取消下载' }}
          </button>

          <button
            v-if="rec.status === 'done' && rec.savedPath"
            type="button"
            class="btn btn-tonal btn-sm"
            @click="playDownloadedRecord(rec)"
          >
            <Icons name="play" :size="13" />
            本地播放
          </button>

          <TrackMenu :track="rec.track" :downloading="rec.status === 'downloading'"
            :download-label="rec.status === 'error' ? '重试' : rec.status === 'downloading' ? '下载中…' : '重新下载'"
            :remove-label="rec.status === 'downloading' ? undefined : '移除记录'"
            @remove="removeDownloadRecord(rec.id)" />
        </div>
      </div>
    </div>
    <div v-else class="empty-box card-subtle">
      {{ filterQuery ? '没有匹配的记录。' : active === '本地歌曲' ? '暂无本地歌曲，下载完成后可在这里播放。' : '暂无下载记录。' }}
    </div>
  </div>
</template>

<style scoped>
.downloads {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 1220px;
}
.toolbar {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.toolbar input { max-width: 300px; }
.content-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.content-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.section-hint {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.head-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.download-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dl-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  flex-wrap: wrap;
}

.dl-info {
  flex: 1;
  min-width: 200px;
}

.dl-title {
  font-size: 14px;
  font-weight: 600;
}

.dl-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.dl-path {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 3px;
}

.dl-err {
  font-size: 12px;
  color: var(--danger);
  margin-top: 3px;
}

.dl-cancelled {
  font-size: 12px;
  color: var(--warning);
  margin-top: 3px;
}

.dl-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.empty-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13.5px;
}

</style>
