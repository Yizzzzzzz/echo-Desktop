<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { player } from './core';
import {
  appStore,
  broadcastTogetherState,
  currentRoute,
  initAppStore,
  searchInputRef,
  showToast,
} from './ui/state/appStore';
import { toChineseError } from './ui/utils/format';
import AddToPlaylistModal from './ui/components/AddToPlaylistModal.vue';
import NowPlayingOverlay from './ui/components/NowPlayingOverlay.vue';
import PlayerBar from './ui/components/PlayerBar.vue';
import QrLoginModal from './ui/components/QrLoginModal.vue';
import QueueDrawer from './ui/components/QueueDrawer.vue';
import SidebarNav from './ui/components/SidebarNav.vue';
import ToastHost from './ui/components/ToastHost.vue';
import TopSearchBar from './ui/components/TopSearchBar.vue';
import HomeView from './ui/views/HomeView.vue';
import LibraryView from './ui/views/LibraryView.vue';
import ListenTogetherView from './ui/views/ListenTogetherView.vue';
import PlaylistView from './ui/views/PlaylistView.vue';
import SettingsView from './ui/views/SettingsView.vue';
import StatsView from './ui/views/StatsView.vue';

initAppStore();

const route = computed(() => currentRoute());

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function handleGlobalShortcuts(e: KeyboardEvent): void {
  // Ctrl+K 或 Cmd+K 聚焦顶栏搜索框
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
    return;
  }

  // Esc 依次关闭弹窗 / 播放页 / 队列抽屉
  if (e.key === 'Escape') {
    if (appStore.qrModalPlatform) {
      appStore.qrModalPlatform = null;
    } else if (appStore.addToPlaylistTracks) {
      appStore.addToPlaylistTracks = null;
    } else if (appStore.createPlaylistModalOpen) {
      appStore.createPlaylistModalOpen = false;
    } else if (appStore.queueOpen) {
      appStore.queueOpen = false;
    } else if (appStore.nowPlayingOpen) {
      appStore.nowPlayingOpen = false;
    }
    return;
  }

  if (isTypingTarget(e.target)) return;

  if (e.key === '/') {
    e.preventDefault();
    searchInputRef.value?.focus();
    return;
  }

  const targetEl = e.target instanceof HTMLElement ? e.target : null;
  if (e.code === 'Space' && targetEl?.closest('button, a, [role="slider"]')) return;
  if (e.code === 'Space' && player.state.current) {
    e.preventDefault();
    void player
      .toggle()
      .then(() => broadcastTogetherState(player.state.playing ? 'play' : 'pause'))
      .catch((err) => showToast(`播放控制失败：${toChineseError(err)}`, 'error'));
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalShortcuts);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalShortcuts);
});
</script>

<template>
  <div class="echo-shell" :class="{ 'sidebar-collapsed': appStore.settings.sidebarCollapsed }">
    <!-- 左侧可收起导航栏 -->
    <SidebarNav />

    <!-- 右侧主内容列（顶栏搜索 + 页面视口） -->
    <div class="echo-main-column">
      <TopSearchBar />

      <main class="echo-viewport">
        <HomeView v-if="route.name === 'home'" />
        <LibraryView v-else-if="route.name === 'library'" />
        <PlaylistView
          v-else-if="
            route.name === 'liked' ||
            route.name === 'playlist' ||
            route.name === 'remote-playlist'
          "
        />
        <ListenTogetherView v-else-if="route.name === 'together'" />
        <StatsView v-else-if="route.name === 'stats'" />
        <SettingsView v-else-if="route.name === 'settings'" />
      </main>
    </div>

    <!-- 底部播放栏（含情绪进度条与高潮标记占位逻辑） -->
    <PlayerBar />

    <!-- 播放队列侧滑抽屉 -->
    <QueueDrawer />

    <!-- 全屏沉浸播放页与逐字歌词 -->
    <NowPlayingOverlay />

    <!-- 全局弹窗：五平台扫码登录 / 添加到歌单 / 新建歌单 -->
    <QrLoginModal />
    <AddToPlaylistModal />

    <!-- 全局中文提示条 -->
    <ToastHost />
  </div>
</template>
