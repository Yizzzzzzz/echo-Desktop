<script setup lang="ts">
/**
 * 左侧导航栏（严格遵循 BRIEF 定稿顺序）：
 * - 上方：首页、我的音乐
 * - 中部：可折叠歌单区（列出本地歌单 + 新建）
 * - 底部顺序：账号卡 → 一起听 → 听歌统计 → 设置 → 收起侧栏
 */
import { computed } from 'vue';
import {
  appStore,
  currentRoute,
  getPrimaryLoggedInAccount,
  navigate,
  updateSettings,
} from '../state/appStore';
import { getPlatformLabel } from '../utils/format';
import Icons from './Icons.vue';

const route = computed(() => currentRoute());
const collapsed = computed(() => appStore.settings.sidebarCollapsed);
const playlistsExpanded = computed(() => appStore.settings.playlistsExpanded);

const loggedInAccountsCount = computed(
  () => Object.values(appStore.accounts).filter((a) => a && a.cookie).length,
);

const primaryAccount = computed(() => getPrimaryLoggedInAccount());

const accountDisplayName = computed(() => {
  if (!primaryAccount.value) return '我的音乐库';
  return primaryAccount.value.nickname?.trim() || `${getPlatformLabel(primaryAccount.value.platform)}用户`;
});

const accountSubtitle = computed(() => {
  if (loggedInAccountsCount.value === 0) return '点击扫码登录账号';
  return `已登录 ${loggedInAccountsCount.value} 个平台`;
});

function toggleSidebar(): void {
  updateSettings('sidebarCollapsed', !collapsed.value);
}

function togglePlaylistsSection(): void {
  updateSettings('playlistsExpanded', !playlistsExpanded.value);
}
</script>

<template>
  <aside class="sidebar" :class="{ collapsed }">
    <!-- 品牌标识 -->
    <div class="sidebar-brand" @click="navigate({ name: 'home' })">
      <div class="brand-logo">
        <Icons name="waveform" :size="20" />
      </div>
      <div v-if="!collapsed" class="brand-text">
        <span class="brand-name">Echo</span>
        <span class="brand-sub">PC Music</span>
      </div>
    </div>

    <!-- 上方主导航：首页 / 我的音乐 -->
    <nav class="nav-group" aria-label="主导航">
      <button
        type="button"
        class="nav-item"
        :class="{ active: route.name === 'home' }"
        title="首页"
        @click="navigate({ name: 'home' })"
      >
        <Icons name="home" :size="19" />
        <span v-if="!collapsed" class="nav-label">首页</span>
      </button>

      <button
        type="button"
        class="nav-item"
        :class="{ active: route.name === 'library' || route.name === 'liked' }"
        title="我的音乐"
        @click="navigate({ name: 'library' })"
      >
        <Icons name="library" :size="19" />
        <span v-if="!collapsed" class="nav-label">我的音乐</span>
      </button>
    </nav>

    <!-- 中部可折叠歌单区：本地歌单 + 新建 -->
    <div class="playlists-area">
      <div v-if="!collapsed" class="playlists-header">
        <button
          type="button"
          class="playlists-toggle"
          @click="togglePlaylistsSection"
        >
          <Icons :name="playlistsExpanded ? 'chevron-down' : 'chevron-right'" :size="15" />
          <span>本地歌单</span>
          <span class="playlists-count">{{ appStore.localPlaylists.length }}</span>
        </button>
        <button
          type="button"
          class="btn-icon new-pl-btn"
          title="新建歌单"
          aria-label="新建歌单"
          @click="appStore.createPlaylistModalOpen = true"
        >
          <Icons name="plus" :size="16" />
        </button>
      </div>

      <div v-else class="collapsed-pl-actions">
        <button
          type="button"
          class="nav-item"
          title="新建歌单"
          @click="appStore.createPlaylistModalOpen = true"
        >
          <Icons name="plus" :size="19" />
        </button>
      </div>

      <div v-if="!collapsed && playlistsExpanded" class="playlists-scroll">
        <button
          type="button"
          class="pl-item"
          :class="{ active: route.name === 'liked' }"
          @click="navigate({ name: 'liked' })"
        >
          <Icons name="heart-filled" :size="15" class="pl-heart" />
          <span class="ellipsis pl-name">我喜欢的音乐</span>
          <span class="pl-count">{{ appStore.likedTracks.length }}</span>
        </button>

        <button
          v-for="pl in appStore.localPlaylists"
          :key="pl.id"
          type="button"
          class="pl-item"
          :class="{ active: route.name === 'playlist' && route.playlistId === pl.id }"
          @click="navigate({ name: 'playlist', playlistId: pl.id })"
        >
          <Icons name="playlist" :size="15" />
          <span class="ellipsis pl-name">{{ pl.name }}</span>
          <span class="pl-count">{{ pl.tracks.length }}</span>
        </button>

        <div v-if="!appStore.localPlaylists.length" class="pl-empty">
          暂无自建歌单，点右上角「+」新建
        </div>
      </div>
    </div>

    <!-- 底部固定顺序：账号卡 → 一起听 → 听歌统计 → 设置 → 收起侧栏 -->
    <div class="sidebar-bottom">
      <!-- 1. 账号卡 -->
      <button
        type="button"
        class="account-card"
        :class="{ collapsed }"
        :title="`${accountDisplayName} · ${accountSubtitle}`"
        @click="navigate({ name: 'settings', section: 'accounts' })"
      >
        <div class="account-avatar">
          <span v-if="primaryAccount">{{ accountDisplayName.slice(0, 1).toUpperCase() }}</span>
          <Icons v-else name="user" :size="17" />
        </div>
        <div v-if="!collapsed" class="account-meta">
          <div class="account-name ellipsis">{{ accountDisplayName }}</div>
          <div class="account-sub ellipsis">{{ accountSubtitle }}</div>
        </div>
      </button>

      <!-- 2. 一起听 -->
      <button
        type="button"
        class="nav-item"
        :class="{ active: route.name === 'together' }"
        title="一起听"
        @click="navigate({ name: 'together' })"
      >
        <span class="nav-icon-wrap">
          <Icons name="together" :size="18" />
          <span v-if="appStore.together.connected" class="live-dot" title="已连接房间" />
        </span>
        <span v-if="!collapsed" class="nav-label">一起听</span>
        <span v-if="!collapsed && appStore.together.connected" class="badge badge-success">
          {{ appStore.together.room }}
        </span>
      </button>

      <!-- 3. 听歌统计 -->
      <button
        type="button"
        class="nav-item"
        :class="{ active: route.name === 'stats' }"
        title="听歌统计"
        @click="navigate({ name: 'stats' })"
      >
        <Icons name="stats" :size="18" />
        <span v-if="!collapsed" class="nav-label">听歌统计</span>
      </button>

      <!-- 4. 设置 -->
      <button
        type="button"
        class="nav-item"
        :class="{ active: route.name === 'settings' }"
        title="设置"
        @click="navigate({ name: 'settings' })"
      >
        <Icons name="settings" :size="18" />
        <span v-if="!collapsed" class="nav-label">设置</span>
      </button>

      <!-- 5. 收起侧栏 -->
      <button
        type="button"
        class="nav-item collapse-btn"
        :title="collapsed ? '展开侧栏' : '收起侧栏'"
        @click="toggleSidebar"
      >
        <Icons name="sidebar" :size="18" />
        <span v-if="!collapsed" class="nav-label">收起侧栏</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg-elevated);
  border-right: 1px solid var(--border);
  padding: 12px 10px 10px;
  gap: 10px;
  overflow: hidden;
}

.sidebar-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px 10px;
  cursor: pointer;
}

.sidebar.collapsed .sidebar-brand {
  justify-content: center;
  padding: 6px 0 10px;
}

.brand-logo {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--accent);
  color: var(--accent-contrast);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.brand-name {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2px;
}

.brand-sub {
  font-size: 11px;
  color: var(--text-muted);
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 9px 12px;
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font-weight: 500;
  transition: background-color 0.15s ease, color 0.15s ease;
  text-align: left;
}

.sidebar.collapsed .nav-item {
  justify-content: center;
  padding: 10px 0;
}

.nav-item:hover {
  background: var(--surface-low);
  color: var(--text);
}

.nav-item.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.nav-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.live-dot {
  position: absolute;
  top: -2px;
  right: -3px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 0 2px var(--bg-elevated);
}

/* 可折叠歌单区 */
.playlists-area {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border);
  padding-top: 10px;
}

.playlists-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px 6px 8px;
}

.playlists-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.playlists-toggle:hover {
  color: var(--text);
}

.playlists-count {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--surface-low);
}

.new-pl-btn {
  width: 26px;
  height: 26px;
}

.playlists-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-right: 2px;
}

.pl-item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 13px;
  text-align: left;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.pl-item:hover {
  background: var(--surface-low);
  color: var(--text);
}

.pl-item.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.pl-heart {
  color: #e6496f;
  flex-shrink: 0;
}

.pl-name {
  flex: 1;
}

.pl-count {
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.pl-empty {
  padding: 10px 10px;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.5;
}

/* 底部区域：严格顺序 账号卡 → 一起听 → 听歌统计 → 设置 → 收起侧栏 */
.sidebar-bottom {
  display: flex;
  flex-direction: column;
  gap: 3px;
  border-top: 1px solid var(--border);
  padding-top: 10px;
  flex-shrink: 0;
}

.account-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  margin-bottom: 4px;
  border-radius: var(--radius-md);
  background: linear-gradient(135deg, var(--header-grad-start), var(--header-grad-end));
  color: var(--header-text);
  text-align: left;
  transition: filter 0.15s ease;
}

.account-card:hover {
  filter: brightness(0.97);
}

.account-card.collapsed {
  justify-content: center;
  padding: 8px 0;
}

.account-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  font-weight: 700;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.account-meta {
  flex: 1;
  min-width: 0;
}

.account-name {
  font-size: 13px;
  font-weight: 600;
}

.account-sub {
  font-size: 11px;
  color: var(--header-subtext);
}

.collapse-btn {
  margin-top: 2px;
  color: var(--text-muted);
}
</style>
