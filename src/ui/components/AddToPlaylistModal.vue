<script setup lang="ts">
import { ref } from 'vue';
import {
  addTracksToPlaylist,
  appStore,
  createLocalPlaylist,
  navigate,
} from '../state/appStore';
import Icons from './Icons.vue';

const newName = ref('');
const createError = ref('');

function closeAddModal(): void {
  appStore.addToPlaylistTracks = null;
  newName.value = '';
  createError.value = '';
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
  <div
    v-if="appStore.addToPlaylistTracks"
    class="modal-backdrop"
    @click.self="closeAddModal"
  >
    <div class="modal-panel" role="dialog" aria-modal="true" aria-label="添加到歌单">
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
            placeholder="输入新歌单名称并直接添加…"
            @keyup.enter="handleCreateAndAdd"
          />
          <button type="button" class="btn btn-primary" @click="handleCreateAndAdd">
            新建并添加
          </button>
        </div>
        <p v-if="createError" class="field-error">{{ createError }}</p>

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
      </div>
    </div>
  </div>

  <!-- 单独新建歌单弹窗 -->
  <div
    v-else-if="appStore.createPlaylistModalOpen"
    class="modal-backdrop"
    @click.self="closeCreateModal"
  >
    <div class="modal-panel" role="dialog" aria-modal="true" aria-label="新建本地歌单">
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
  max-height: 280px;
  overflow-y: auto;
}

.pl-pick-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--glass-surface-control);
  border: 1px solid var(--glass-edge);
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}

.pl-pick-row:hover {
  background: var(--glass-surface-row-active);
  border-color: var(--glass-edge-strong);
  color: var(--color-fg);
}

.pl-pick-name {
  flex: 1;
  font-weight: 600;
}

.pl-pick-empty {
  padding: 20px;
  text-align: center;
  color: var(--color-fg-muted);
  font-size: 13px;
}
</style>
