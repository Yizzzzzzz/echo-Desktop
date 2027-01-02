<script setup lang="ts">
import { computed, ref } from 'vue';
import { addNeteasePlaylistTracks } from '../../core';
import {
  addTracksToLiked,
  addTracksToPlaylist,
  appStore,
  createLocalPlaylist,
  navigate,
  showToast,
  syncPlatformPlaylists,
} from '../state/appStore';
import { toChineseError } from '../utils/format';
import Icons from './Icons.vue';

const newName = ref('');
const createError = ref('');
const remoteBusyId = ref('');
const remoteError = ref('');

const canAddToNetease = computed(() => {
  const list = appStore.addToPlaylistTracks;
  if (!list?.length) return false;
  if (!appStore.accounts.netease?.cookie) return false;
  return list.every((t) => t.platform === 'netease' && /^[1-9]\d*$/.test(t.platformId));
});

const neteaseCreatedPlaylists = computed(() => {
  const items = appStore.syncedPlaylists.netease?.items ?? [];
  return items.filter((p) => p.kind === 'created' || p.kind === 'liked');
});

function closeAddModal(): void {
  appStore.addToPlaylistTracks = null;
  appStore.onAddedToLiked = null;
  newName.value = '';
  createError.value = '';
  remoteError.value = '';
  remoteBusyId.value = '';
}

function handleAddToLiked(): void {
  if (!appStore.addToPlaylistTracks || !addTracksToLiked(appStore.addToPlaylistTracks)) return;
  appStore.onAddedToLiked?.();
  closeAddModal();
}

function closeCreateModal(): void {
  appStore.createPlaylistModalOpen = false;
  newName.value = '';
  createError.value = '';
}

function handleAddTo(playlistId: string): void {
  if (!appStore.addToPlaylistTracks) return;
  addTracksToPlaylist(playlistId, appStore.addToPlaylistTracks);
  closeAddModal();
}

async function handleAddToNetease(playlistId: string, title: string): Promise<void> {
  if (!appStore.addToPlaylistTracks || remoteBusyId.value) return;
  remoteBusyId.value = playlistId;
  remoteError.value = '';
  try {
    const songIds = appStore.addToPlaylistTracks.map((t) => t.platformId);
    await addNeteasePlaylistTracks(playlistId, songIds);
    showToast(`已添加到网易云歌单「${title}」`, 'success');
    void syncPlatformPlaylists('netease', { silent: true });
    closeAddModal();
  } catch (err) {
    remoteError.value = toChineseError(err, '写入网易云歌单失败');
  } finally {
    remoteBusyId.value = '';
  }
}

function handleCreateAndAdd(): void {
  createError.value = '';
  const res = createLocalPlaylist(newName.value);
  if (!res.ok || !res.playlist) {
    createError.value = res.error || '创建失败';
    return;
  }
  if (appStore.addToPlaylistTracks) {
    addTracksToPlaylist(res.playlist.id, appStore.addToPlaylistTracks);
    closeAddModal();
  } else {
    const newId = res.playlist.id;
    closeCreateModal();
    navigate({ name: 'playlist', playlistId: newId });
  }
}
</script>

<template>
  <!-- 添加到歌单弹窗 -->
  <Teleport v-if="appStore.addToPlaylistTracks" to="body">
    <div
      style="z-index: 160"
      class="modal-backdrop motion-backdrop-in"
      @click.self="closeAddModal"
    >
      <div class="modal-panel motion-panel-in" role="dialog" aria-modal="true" aria-label="添加到歌单">
        <div class="modal-header">
          <h3 class="modal-title">
            添加到歌单（{{ appStore.addToPlaylistTracks.length }} 首）
          </h3>
          <button type="button" class="btn-icon" aria-label="关闭" @click="closeAddModal">
            <Icons name="x" :size="18" />
          </button>
        </div>

        <div class="modal-body">
          <div class="quick-create">
            <input
              v-model="newName"
              type="text"
              class="input"
              placeholder="输入新本地歌单名称并直接添加…"
              @keyup.enter="handleCreateAndAdd"
            />
            <button type="button" class="btn btn-primary" @click="handleCreateAndAdd">
              新建并添加
            </button>
          </div>
          <p v-if="createError" class="field-error">{{ createError }}</p>

          <button type="button" class="pl-pick-row" :disabled="!!remoteBusyId"
            @click="handleAddToLiked">
            <Icons name="heart-filled" :size="17" style="color: #e11d48" />
            <span class="pl-pick-name">我喜欢</span>
            <span class="badge tabular">{{ appStore.likedTracks.length }} 首</span>
          </button>
          <div class="group-heading">本地自建歌单</div>
          <div class="pl-pick-list">
            <button
              v-for="pl in appStore.localPlaylists"
              :key="pl.id"
              type="button"
              class="pl-pick-row"
              @click="handleAddTo(pl.id)"
            >
              <Icons name="playlist" :size="17" />
              <span class="ellipsis pl-pick-name">{{ pl.name }}</span>
              <span class="badge tabular">{{ pl.tracks.length }} 首</span>
            </button>
            <div v-if="!appStore.localPlaylists.length" class="pl-pick-empty">
              暂无本地歌单，请在上方输入名称新建。
            </div>
          </div>

          <!-- 网易云真实远端写入 -->
          <template v-if="canAddToNetease && neteaseCreatedPlaylists.length">
            <div class="group-heading">网易云自建歌单（同步写入远端）</div>
            <p v-if="remoteError" class="field-error" role="alert">{{ remoteError }}</p>
            <div class="pl-pick-list">
              <button
                v-for="pl in neteaseCreatedPlaylists"
                :key="`wy_${pl.id}`"
                type="button"
                class="pl-pick-row"
                :disabled="Boolean(remoteBusyId)"
                @click="handleAddToNetease(pl.id, pl.title)"
              >
                <Icons name="cloud" :size="16" />
                <span class="ellipsis pl-pick-name">{{ pl.title }}</span>
                <span v-if="remoteBusyId === pl.id" class="badge badge-accent">写入中…</span>
                <span v-else-if="pl.trackCount != null" class="badge tabular">{{ pl.trackCount }} 首</span>
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- 单独新建歌单弹窗 -->
  <div
    v-else-if="appStore.createPlaylistModalOpen"
    class="modal-backdrop motion-backdrop-in"
    @click.self="closeCreateModal"
  >
    <div class="modal-panel motion-panel-in" role="dialog" aria-modal="true" aria-label="新建本地歌单">
      <div class="modal-header">
        <h3 class="modal-title">新建自建歌单</h3>
        <button type="button" class="btn-icon" aria-label="关闭" @click="closeCreateModal">
          <Icons name="x" :size="18" />
        </button>
      </div>
      <div class="modal-body">
        <label for="newPlaylistNameInput" class="field-label">歌单名称</label>
        <input
          id="newPlaylistNameInput"
          v-model="newName"
          type="text"
          class="input"
          placeholder="例如：深夜轻音乐、通勤循环"
          autofocus
          @keyup.enter="handleCreateAndAdd"
        />
        <p v-if="createError" class="field-error">{{ createError }}</p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-ghost" @click="closeCreateModal">取消</button>
        <button type="button" class="btn btn-primary" @click="handleCreateAndAdd">创建歌单</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.quick-create {
  display: flex;
  gap: 8px;
}

.group-heading {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-fg-subtle);
  margin-top: 4px;
}

.field-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-fg-muted);
}

.field-error {
  margin: 0;
  font-size: 12.5px;
  color: var(--color-destructive);
}

.pl-pick-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 200px;
  overflow-y: auto;
}

.pl-pick-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.pl-pick-row:hover:not(:disabled) {
  background: var(--color-muted-hover);
  color: var(--color-fg);
}

.pl-pick-name {
  flex: 1;
  font-weight: 600;
}

.pl-pick-empty {
  padding: 18px;
  text-align: center;
  color: var(--color-fg-muted);
  font-size: 13px;
}
</style>
