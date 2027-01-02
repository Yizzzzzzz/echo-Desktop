<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { player } from './core';
import {
  appStore,
  broadcastTogetherState,
  currentRoute,
  initAppStore,
  showToast,
} from './ui/state/appStore';
import { dispatchGlobalShortcut } from './ui/utils/globalShortcuts';
import { toChineseError } from './ui/utils/format';
import AddToPlaylistModal from './ui/components/AddToPlaylistModal.vue';
import DesktopClose from './ui/components/DesktopClose.vue';
import DialogHost from './ui/components/DialogHost.vue';
import BiliPartsModal from './ui/components/BiliPartsModal.vue';
import NowPlayingOverlay from './ui/components/NowPlayingOverlay.vue';
import PlayerBar from './ui/components/PlayerBar.vue';
import QrLoginModal from './ui/components/QrLoginModal.vue';
import QueueDrawer from './ui/components/QueueDrawer.vue';
import SidebarNav from './ui/components/SidebarNav.vue';
import SleepTimerModal from './ui/components/SleepTimerModal.vue';
import ToastHost from './ui/components/ToastHost.vue';
import TopSearchBar from './ui/components/TopSearchBar.vue';
import UpdateModal from './ui/components/UpdateModal.vue';
import AlbumView from './ui/views/AlbumView.vue';
import CreatorView from './ui/views/CreatorView.vue';
import DiscoverView from './ui/views/DiscoverView.vue';
import HomeView from './ui/views/HomeView.vue';
import DownloadsView from './ui/views/DownloadsView.vue';
import LibraryView from './ui/views/LibraryView.vue';
import ListenTogetherView from './ui/views/ListenTogetherView.vue';
import PlaylistView from './ui/views/PlaylistView.vue';
import SettingsView from './ui/views/SettingsView.vue';
import StatsView from './ui/views/StatsView.vue';

initAppStore();

const route = computed(() => currentRoute());
const initialRailNoTransition = ref(true);
const isRailAnimating = ref(false);
const viewStageRef = ref<HTMLElement | null>(null);
let railAnimTimer: number | null = null;
let stageFlipAnim: Animation | null = null;

watch(
  () => appStore.settings.sidebarCollapsed,
  (collapsed) => {
    if (initialRailNoTransition.value || typeof window === 'undefined') return;
    isRailAnimating.value = true;
    if (railAnimTimer !== null) window.clearTimeout(railAnimTimer);
    railAnimTimer = window.setTimeout(() => {
      isRailAnimating.value = false;
      railAnimTimer = null;
    }, 340);

    // GPU-only FLIP glide on the content stage so toggling the sidebar never reflows hundreds of rows per frame.
    const reduced =
      appStore.settings.reducedMotion ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const stage = viewStageRef.value;
    if (!reduced && stage && typeof stage.animate === 'function') {
      const shell = stage.closest('.echo-shell');
      const cs = shell ? getComputedStyle(shell) : null;
      const expandedW = Number.parseFloat(cs?.getPropertyValue('--rail-w-expanded') || '236') || 236;
      const collapsedW = Number.parseFloat(cs?.getPropertyValue('--rail-w-collapsed') || '68') || 68;
      const delta = collapsed ? expandedW - collapsedW : -(expandedW - collapsedW);
      stageFlipAnim?.cancel();
      stageFlipAnim = stage.animate(
        [
          { transform: `translate3d(${delta}px, 0, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: 320,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        },
      );
      stageFlipAnim.onfinish = () => {
        stageFlipAnim = null;
      };
      stageFlipAnim.oncancel = () => {
        stageFlipAnim = null;
      };
    }
  },
);

const routeStageKey = computed(() => {
  const r = route.value;
  if (r.name === 'playlist') return `playlist:${r.playlistId}`;
  if (r.name === 'remote-playlist') return `remote:${r.playlist.platform}:${r.playlist.id}`;
  if (r.name === 'creator') return `creator:${r.platform}:${r.id}`;
  if (r.name === 'album') return `album:${r.platform}:${r.id}`;
  return r.name;
});

function handleGlobalShortcuts(e: KeyboardEvent): void {
  dispatchGlobalShortcut(e, togglePlayback);
}

function togglePlayback(): void {
  if (!player.state.current) return;
  void player
    .toggle()
    .then(() => broadcastTogetherState(player.state.playing ? 'play' : 'pause'))
    .catch((err) => showToast(`播放控制失败：${toChineseError(err)}`, 'error'));
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalShortcuts);
  requestAnimationFrame(() => {
    initialRailNoTransition.value = false;
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalShortcuts);
  if (railAnimTimer !== null) window.clearTimeout(railAnimTimer);
  stageFlipAnim?.cancel();
});
</script>

<template>
  <a href="#main-content" class="skip-link">跳转到主工作区</a>

  <div
    class="echo-shell"
    :class="{
      'rail-collapsed': appStore.settings.sidebarCollapsed,
      'rail-no-transition': initialRailNoTransition,
      'is-rail-animating': isRailAnimating,
    }"
  >
    <!-- 左侧可收起导航栏（贴底延伸至界面最底部，不被播放栏遮挡） -->
    <SidebarNav />

    <!-- 右侧主内容列（毛玻璃顶栏搜索 + 页面视口 + 底部播放坞） -->
    <div class="echo-main-column">
      <TopSearchBar />

      <main id="main-content" class="echo-viewport" tabindex="-1">
        <div ref="viewStageRef" :key="routeStageKey" class="view-stage">
          <HomeView v-if="route.name === 'home'" />
          <DiscoverView v-else-if="route.name === 'discover'" />
          <CreatorView v-else-if="route.name === 'creator'" />
          <AlbumView v-else-if="route.name === 'album'" />
          <DownloadsView v-else-if="route.name === 'downloads'" />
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
        </div>
      </main>

      <!-- 底部播放坞（位于主内容列底部，不遮挡侧栏底部账号区） -->
      <PlayerBar />
    </div>

    <!-- 播放队列抽屉 -->
    <QueueDrawer />

    <!-- 全屏沉浸播放页与逐字歌词舞台 -->
    <NowPlayingOverlay />

    <!-- 全局弹窗：五平台扫码登录 / 添加到歌单 / 新建歌单 / B站分P / 睡眠定时 -->
    <QrLoginModal />
    <AddToPlaylistModal />
    <BiliPartsModal />
    <SleepTimerModal />

    <!-- 应用内居中提示 / 确认弹窗（最高层级，不被其他弹窗/抽屉遮挡） -->
    <UpdateModal />
    <DialogHost />

    <!-- 全局中文提示条 -->
    <DesktopClose @toggle="togglePlayback" />
    <ToastHost />
  </div>
</template>
