<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  groupLocalByAlbum,
  groupLocalByArtist,
  player,
  type LocalAlbumGroup,
  type LocalArtistGroup,
} from '../../core';
import {
  appStore,
  cancelDownloadTask,
  clearLocalMusicLibrary,
  importLocalMusicBrowserFiles,
  importLocalMusicFiles,
  importLocalMusicFolder,
  importLocalMusicPath,
  openDownloadsFolder,
  playDownloadedRecord,
  playShuffledTracks,
  playTrackList,
  removeDownloadRecord,
  removeLocalMusicItem,
  trackKey,
} from '../state/appStore';
import { confirmDialog } from '../state/dialog';
import { formatTime, getPlatformBadgeStyle, getPlatformLabel, isTauriRuntime } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';
import TrackMenu from '../components/TrackMenu.vue';

const tabs = ['本地歌曲', '下载管理'] as const;
const active = ref<typeof tabs[number]>('本地歌曲');
const localViewMode = ref<'songs' | 'artists' | 'albums'>('songs');
const selectedArtist = ref<string | null>(null);
const selectedAlbum = ref<string | null>(null);
const filterQuery = ref('');
const pathScanOpen = ref(false);
const pathScanInput = ref('');
const browserFileInput = ref<HTMLInputElement | null>(null);
const browserFolderInput = ref<HTMLInputElement | null>(null);

const tauriEnv = computed(() => isTauriRuntime());
const normalizedQuery = computed(() => filterQuery.value.trim().toLowerCase());
const currentPlayingKey = computed(() => trackKey(player.state.current));

const filteredLocalItems = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return appStore.localMusic;
  return appStore.localMusic.filter(
    (item) =>
      item.track.title.toLowerCase().includes(q) ||
      item.track.artist.toLowerCase().includes(q) ||
      (item.track.album ?? '').toLowerCase().includes(q) ||
      item.fileName.toLowerCase().includes(q),
  );
});

const localArtistGroups = computed<LocalArtistGroup[]>(() => groupLocalByArtist(filteredLocalItems.value));
const localAlbumGroups = computed<LocalAlbumGroup[]>(() => groupLocalByAlbum(filteredLocalItems.value));

const activeArtistGroup = computed(() =>
  selectedArtist.value ? localArtistGroups.value.find((g) => g.name === selectedArtist.value) ?? null : null,
);
const activeAlbumGroup = computed(() =>
  selectedAlbum.value ? localAlbumGroups.value.find((g) => g.name === selectedAlbum.value) ?? null : null,
);

const totalLocalBytes = computed(() =>
  appStore.localMusic.reduce((sum, item) => sum + (item.fileSize || 0), 0),
);

const filteredDownloads = computed(() => {
  const q = normalizedQuery.value;
  const records =
    active.value === '本地歌曲'
      ? appStore.downloads.filter((rec) => rec.status === 'done' && rec.savedPath)
      : appStore.downloads;
  if (!q) return records;
  return records.filter(
    (rec) =>
      rec.track.title.toLowerCase().includes(q) ||
      (rec.track.artist ?? '').toLowerCase().includes(q) ||
      getPlatformLabel(rec.track.platform).toLowerCase().includes(q),
  );
});

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

function handleImportFiles(): void {
  if (tauriEnv.value) {
    void importLocalMusicFiles();
  } else {
    browserFileInput.value?.click();
  }
}

function handleImportFolder(): void {
  if (tauriEnv.value) {
    void importLocalMusicFolder();
  } else {
    browserFolderInput.value?.click();
  }
}

async function handleScanTypedPath(): Promise<void> {
  const path = pathScanInput.value.trim();
  if (!path) return;
  const report = await importLocalMusicPath(path);
  if (report && report.imported > 0) {
    pathScanInput.value = '';
    pathScanOpen.value = false;
  }
}

async function onBrowserFilesPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = input.files;
  if (files && files.length) {
    await importLocalMusicBrowserFiles(Array.from(files));
  }
  input.value = '';
}

function switchLocalMode(mode: 'songs' | 'artists' | 'albums'): void {
  localViewMode.value = mode;
  selectedArtist.value = null;
  selectedAlbum.value = null;
}

async function confirmClearLocal(): Promise<void> {
  if (!appStore.localMusic.length) return;
  const confirmed = await confirmDialog({
    title: '清空本地音乐库',
    message: `确定要清空本地音乐库中的 ${appStore.localMusic.length} 条记录吗？不会删除磁盘上的原始音频文件。`,
    confirmText: '清空列表',
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
    clearLocalMusicLibrary();
    selectedArtist.value = null;
    selectedAlbum.value = null;
  }
}
</script>

<template>
  <div class="downloads">
    <div class="content-head">
      <div>
        <h2>本地和下载</h2>
        <p class="section-hint">
          支持导入本地音频文件或递归扫描文件夹（MP3 / FLAC / M4A / WAV / OGG / AAC），按歌曲、歌手与专辑浏览播放。
        </p>
      </div>
      <div class="head-ops">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="appStore.localMusicImporting"
          @click="handleImportFiles"
        >
          <Icons :name="appStore.localMusicImporting ? 'loader' : 'upload'" :size="15" :class="{ spin: appStore.localMusicImporting }" />
          导入音频文件
        </button>
        <button
          type="button"
          class="btn btn-tonal btn-sm"
          :disabled="appStore.localMusicImporting"
          @click="handleImportFolder"
        >
          <Icons name="folder" :size="15" />
          扫描文件夹
        </button>
        <button
          v-if="tauriEnv"
          type="button"
          class="btn btn-outline btn-sm"
          @click="pathScanOpen = !pathScanOpen"
        >
          输入路径扫描
        </button>
        <button type="button" class="btn btn-outline btn-sm" @click="openDownloadsFolder">
          <Icons name="folder" :size="15" />
          打开下载目录
        </button>
      </div>
    </div>

    <!-- 网页预览用隐藏文件选择器 -->
    <input
      ref="browserFileInput"
      type="file"
      multiple
      accept=".mp3,.flac,.m4a,.aac,.ogg,.wav,.opus,.webm,.lrc"
      style="display: none"
      @change="onBrowserFilesPicked"
    />
    <input
      ref="browserFolderInput"
      type="file"
      multiple
      webkitdirectory
      style="display: none"
      @change="onBrowserFilesPicked"
    />

    <!-- 手动输入本地目录/文件路径扫描条（桌面端） -->
    <div v-if="pathScanOpen && tauriEnv" class="path-scan-bar card-subtle">
      <input
        v-model="pathScanInput"
        type="text"
        class="input"
        placeholder="输入本地文件夹或音频文件的绝对路径（例如 D:\Music）…"
        @keyup.enter="handleScanTypedPath"
      />
      <button
        type="button"
        class="btn btn-primary btn-sm"
        :disabled="appStore.localMusicImporting || !pathScanInput.trim()"
        @click="handleScanTypedPath"
      >
        {{ appStore.localMusicImporting ? '扫描中…' : '开始扫描' }}
      </button>
      <button type="button" class="btn btn-ghost btn-sm" @click="pathScanOpen = false">
        取消
      </button>
    </div>

    <div class="toolbar">
      <button
        v-for="tab in tabs"
        :key="tab"
        type="button"
        class="btn btn-sm"
        :class="active === tab ? 'btn-tonal' : 'btn-ghost'"
        :aria-pressed="active === tab"
        @click="active = tab"
      >
        {{ tab }}
        <span v-if="tab === '本地歌曲' && (appStore.localMusic.length + filteredDownloads.length)" class="tab-count tabular">
          {{ appStore.localMusic.length + (active === '本地歌曲' ? filteredDownloads.length : appStore.downloads.filter((r) => r.status === 'done' && r.savedPath).length) }}
        </span>
      </button>
      <input
        v-model="filterQuery"
        type="search"
        class="input"
        placeholder="搜索歌曲、歌手、专辑或文件名"
        aria-label="搜索本地和下载"
      />
    </div>

    <!-- ==================== 1. 本地歌曲（本地导入音乐库 + 已完成下载） ==================== -->
    <template v-if="active === '本地歌曲'">
      <div v-if="appStore.localMusic.length" class="local-bar">
        <div class="local-sub-tabs" role="tablist" aria-label="本地音乐浏览方式">
          <button
            type="button"
            role="tab"
            class="chip"
            :class="{ active: localViewMode === 'songs' }"
            :aria-selected="localViewMode === 'songs'"
            @click="switchLocalMode('songs')"
          >
            歌曲 ({{ filteredLocalItems.length }})
          </button>
          <button
            type="button"
            role="tab"
            class="chip"
            :class="{ active: localViewMode === 'artists' }"
            :aria-selected="localViewMode === 'artists'"
            @click="switchLocalMode('artists')"
          >
            按歌手 ({{ localArtistGroups.length }})
          </button>
          <button
            type="button"
            role="tab"
            class="chip"
            :class="{ active: localViewMode === 'albums' }"
            :aria-selected="localViewMode === 'albums'"
            @click="switchLocalMode('albums')"
          >
            按专辑 ({{ localAlbumGroups.length }})
          </button>
        </div>

        <div class="local-ops">
          <span class="local-size tabular">{{ formatBytes(totalLocalBytes) }}</span>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="!filteredLocalItems.length"
            @click="playTrackList(filteredLocalItems.map((x) => x.track), 0)"
          >
            <Icons name="play" :size="14" />
            播放全部
          </button>
          <button
            type="button"
            class="btn btn-tonal btn-sm"
            :disabled="!filteredLocalItems.length"
            @click="playShuffledTracks(filteredLocalItems.map((x) => x.track))"
          >
            <Icons name="shuffle" :size="14" />
            随机播放
          </button>
          <button type="button" class="btn btn-ghost btn-sm" @click="confirmClearLocal">
            清空列表
          </button>
        </div>
      </div>

      <!-- 按歌曲列表（导入的本地音乐 + 已完成下载） -->
      <template v-if="localViewMode === 'songs'">
        <div v-if="filteredLocalItems.length || filteredDownloads.length" class="download-list">
          <div
            v-for="(item, idx) in filteredLocalItems"
            :key="item.id"
            class="dl-row card"
            :class="{ 'is-playing': currentPlayingKey === trackKey(item.track) }"
            @dblclick="playTrackList(filteredLocalItems.map((x) => x.track), idx)"
          >
            <span class="local-idx tabular">{{ idx + 1 }}</span>
            <CoverImage :src="item.track.cover" :alt="item.track.title" :size="44" :radius="9" />
            <div
              class="dl-info"
              style="cursor: pointer"
              @click="playTrackList(filteredLocalItems.map((x) => x.track), idx)"
            >
              <div class="dl-title ellipsis">{{ item.track.title }}</div>
              <div class="dl-sub ellipsis">
                <span>{{ item.track.artist }}</span>
                <template v-if="item.track.album"> · {{ item.track.album }}</template>
                <span class="badge badge-platform dl-platform-badge" :style="getPlatformBadgeStyle('local')">
                  {{ item.extension.toUpperCase() }}
                </span>
                <span v-if="item.lyrics" class="badge badge-accent" style="font-size: 10px">含歌词</span>
              </div>
              <div class="dl-path ellipsis" :title="item.path">{{ item.path }}</div>
            </div>
            <span class="muted tabular" style="font-size: 12px">{{ formatTime(item.track.durationSec) }}</span>
            <div class="dl-actions">
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playTrackList(filteredLocalItems.map((x) => x.track), idx)"
              >
                <Icons name="play" :size="13" />
                播放
              </button>
              <TrackMenu
                :track="item.track"
                remove-label="移出本地库"
                @remove="removeLocalMusicItem(item.id)"
              />
            </div>
          </div>

          <div v-for="rec in filteredDownloads" :key="rec.id" class="dl-row card">
            <CoverImage :src="rec.track.cover" :alt="rec.track.title" :size="46" :radius="9" />
            <div class="dl-info">
              <div class="dl-title ellipsis">{{ rec.track.title }}</div>
              <div class="dl-sub ellipsis">
                <span>{{ rec.track.artist }}</span>
                <span class="badge badge-platform dl-platform-badge" :style="getPlatformBadgeStyle(rec.track.platform)">
                  {{ getPlatformLabel(rec.track.platform) }}
                </span>
              </div>
              <div
                v-if="rec.savedPath"
                class="dl-path ellipsis"
                :title="rec.savedPath"
              >
                本地文件：{{ rec.savedPath }}
              </div>
            </div>

            <span class="badge badge-success">已完成</span>

            <div class="dl-actions">
              <button
                v-if="rec.savedPath"
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playDownloadedRecord(rec)"
              >
                <Icons name="play" :size="13" />
                本地播放
              </button>

              <TrackMenu
                :track="rec.track"
                download-label="重新下载"
                remove-label="移除记录"
                @remove="removeDownloadRecord(rec.id)"
              />
            </div>
          </div>
        </div>
        <div v-else class="empty-box card-subtle">
          {{ filterQuery ? '没有匹配的记录。' : '暂无本地歌曲，点击上方「导入音频文件」「扫描文件夹」或下载歌曲后可在这里播放。' }}
        </div>
      </template>

      <!-- 按歌手浏览 -->
      <template v-else-if="localViewMode === 'artists'">
        <div v-if="activeArtistGroup" class="group-detail">
          <div class="group-detail-head">
            <button type="button" class="btn btn-ghost btn-sm" @click="selectedArtist = null">
              <Icons name="chevron-left" :size="15" />
              返回歌手列表
            </button>
            <h3>{{ activeArtistGroup.name }}（{{ activeArtistGroup.items.length }} 首）</h3>
            <div class="head-ops">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                @click="playTrackList(activeArtistGroup.tracks, 0)"
              >
                <Icons name="play" :size="14" />
                播放全部
              </button>
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playShuffledTracks(activeArtistGroup.tracks)"
              >
                <Icons name="shuffle" :size="14" />
                随机播放
              </button>
            </div>
          </div>

          <div class="download-list">
            <div
              v-for="(item, idx) in activeArtistGroup.items"
              :key="item.id"
              class="dl-row card"
              :class="{ 'is-playing': currentPlayingKey === trackKey(item.track) }"
            >
              <span class="local-idx tabular">{{ idx + 1 }}</span>
              <div
                class="dl-info"
                style="cursor: pointer"
                @click="playTrackList(activeArtistGroup.tracks, idx)"
              >
                <div class="dl-title ellipsis">{{ item.track.title }}</div>
                <div class="dl-sub ellipsis">
                  <span>{{ item.track.album || '未分类专辑' }}</span>
                  <span class="badge badge-platform dl-platform-badge" :style="getPlatformBadgeStyle('local')">
                    {{ item.extension.toUpperCase() }}
                  </span>
                </div>
              </div>
              <span class="muted tabular" style="font-size: 12px">{{ formatTime(item.track.durationSec) }}</span>
              <TrackMenu
                :track="item.track"
                remove-label="移出本地库"
                @remove="removeLocalMusicItem(item.id)"
              />
            </div>
          </div>
        </div>

        <div v-else-if="localArtistGroups.length" class="group-grid">
          <button
            v-for="group in localArtistGroups"
            :key="group.name"
            type="button"
            class="group-card card"
            @click="selectedArtist = group.name"
          >
            <div class="group-avatar">{{ group.name.slice(0, 1).toUpperCase() }}</div>
            <div class="group-meta">
              <div class="group-name ellipsis">{{ group.name }}</div>
              <div class="group-sub">{{ group.items.length }} 首歌曲</div>
            </div>
            <Icons name="chevron-right" :size="16" class="muted" />
          </button>
        </div>
        <div v-else class="empty-box card-subtle">暂无可按歌手分组的本地歌曲。</div>
      </template>

      <!-- 按专辑浏览 -->
      <template v-else>
        <div v-if="activeAlbumGroup" class="group-detail">
          <div class="group-detail-head">
            <button type="button" class="btn btn-ghost btn-sm" @click="selectedAlbum = null">
              <Icons name="chevron-left" :size="15" />
              返回专辑列表
            </button>
            <h3>{{ activeAlbumGroup.name }} · {{ activeAlbumGroup.artist }}（{{ activeAlbumGroup.items.length }} 首）</h3>
            <div class="head-ops">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                @click="playTrackList(activeAlbumGroup.tracks, 0)"
              >
                <Icons name="play" :size="14" />
                播放全部
              </button>
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                @click="playShuffledTracks(activeAlbumGroup.tracks)"
              >
                <Icons name="shuffle" :size="14" />
                随机播放
              </button>
            </div>
          </div>

          <div class="download-list">
            <div
              v-for="(item, idx) in activeAlbumGroup.items"
              :key="item.id"
              class="dl-row card"
              :class="{ 'is-playing': currentPlayingKey === trackKey(item.track) }"
            >
              <span class="local-idx tabular">{{ idx + 1 }}</span>
              <div
                class="dl-info"
                style="cursor: pointer"
                @click="playTrackList(activeAlbumGroup.tracks, idx)"
              >
                <div class="dl-title ellipsis">{{ item.track.title }}</div>
                <div class="dl-sub ellipsis">
                  <span>{{ item.track.artist }}</span>
                  <span class="badge badge-platform dl-platform-badge" :style="getPlatformBadgeStyle('local')">
                    {{ item.extension.toUpperCase() }}
                  </span>
                </div>
              </div>
              <span class="muted tabular" style="font-size: 12px">{{ formatTime(item.track.durationSec) }}</span>
              <TrackMenu
                :track="item.track"
                remove-label="移出本地库"
                @remove="removeLocalMusicItem(item.id)"
              />
            </div>
          </div>
        </div>

        <div v-else-if="localAlbumGroups.length" class="group-grid">
          <button
            v-for="group in localAlbumGroups"
            :key="group.name"
            type="button"
            class="group-card card"
            @click="selectedAlbum = group.name"
          >
            <div class="group-avatar is-album">
              <Icons name="disc" :size="20" />
            </div>
            <div class="group-meta">
              <div class="group-name ellipsis">{{ group.name }}</div>
              <div class="group-sub ellipsis">{{ group.artist }} · {{ group.items.length }} 首</div>
            </div>
            <Icons name="chevron-right" :size="16" class="muted" />
          </button>
        </div>
        <div v-else class="empty-box card-subtle">暂无可按专辑分组的本地歌曲。</div>
      </template>
    </template>

    <!-- ==================== 2 & 3. 已下载歌曲 / 下载管理 ==================== -->
    <template v-else>
      <div v-if="filteredDownloads.length" class="download-list">
        <div v-for="rec in filteredDownloads" :key="rec.id" class="dl-row card">
          <CoverImage :src="rec.track.cover" :alt="rec.track.title" :size="46" :radius="9" />
          <div class="dl-info">
            <div class="dl-title ellipsis">{{ rec.track.title }}</div>
            <div class="dl-sub ellipsis">
              <span>{{ rec.track.artist }}</span>
              <span class="badge badge-platform dl-platform-badge" :style="getPlatformBadgeStyle(rec.track.platform)">
                {{ getPlatformLabel(rec.track.platform) }}
              </span>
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

            <TrackMenu
              :track="rec.track"
              :downloading="rec.status === 'downloading'"
              :download-label="rec.status === 'error' ? '重试' : rec.status === 'downloading' ? '下载中…' : '重新下载'"
              :remove-label="rec.status === 'downloading' ? undefined : '移除记录'"
              @remove="removeDownloadRecord(rec.id)"
            />
          </div>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        {{ filterQuery ? '没有匹配的记录。' : '暂无下载记录。' }}
      </div>
    </template>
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
.toolbar input {
  max-width: 300px;
}
.tab-count {
  margin-left: 4px;
  font-size: 11px;
  opacity: 0.78;
}
.path-scan-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  flex-wrap: wrap;
}
.path-scan-bar .input {
  flex: 1;
  min-width: 240px;
}
.local-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.local-sub-tabs,
.local-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.local-size {
  font-size: 12px;
  color: var(--color-fg-muted);
}
.local-idx {
  width: 24px;
  text-align: center;
  font-size: 12px;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}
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
  gap: 8px;
}
.dl-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 14px;
  flex-wrap: wrap;
}
.dl-row.is-playing {
  border-color: var(--accent);
}
.dl-row.is-playing .dl-title,
.dl-row.is-playing .local-idx {
  color: var(--accent);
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
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
  flex-wrap: wrap;
}
.dl-platform-badge {
  font-size: 10.5px;
  padding: 1px 6px;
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
.group-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 10px;
}
.group-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}
.group-card:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}
.group-avatar {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 700;
  font-size: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.group-avatar.is-album {
  border-radius: 10px;
}
.group-meta {
  flex: 1;
  min-width: 0;
}
.group-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-fg);
}
.group-sub {
  font-size: 12px;
  color: var(--color-fg-muted);
  margin-top: 2px;
}
.group-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.group-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.group-detail-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  flex: 1;
}
.empty-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13.5px;
}
</style>
