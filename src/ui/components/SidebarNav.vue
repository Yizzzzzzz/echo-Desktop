<script setup lang="ts">
/**
 * 左侧可收起导航栏：
 * 1. 无单独搜索页、无自定义音源入口（自定义音源只在设置里）
 * 2. 展开态：品牌标识 / 主导航（首页、探索、我的音乐）/ 独立分组（我喜欢、本地和下载 + 固定歌单）/ 可折叠歌单区（平文字「自建歌单 | 收藏歌单」切换 + 右侧 + 行内真新建）
 * 3. 收起态：顶部 logo、首页、探索、我的音乐、分隔线、我喜欢、本地和下载、+（真新建歌单）；底部头像 → 一起听 → 听歌统计 → 设置 → 展开
 * 4. 底部固定顺序不重排：一起听 (0) → 听歌统计 (1) → 设置 (2) → 收起/展开 (3)，展开横排左到右、收起竖排上到下连续平滑移动
 * 5. 账号卡位于底部按钮上方，真实头像/用户名（无登录态用占位），点击打开各平台扫码登录弹窗
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  appStore,
  createLocalPlaylist,
  currentRoute,
  getActiveTogetherSummary,
  getPrimaryLoggedInAccount,
  isAnyTogetherConnected,
  isPlatformLikedPlaylist,
  navigate,
  openAccountQrModal,
  refreshAllLoggedInProfiles,
  showToast,
  unpinPlaylist,
  updateSettings,
} from '../state/appStore';
import { buildCompactPlaylistEntries } from '../utils/compactPlaylists';
import { getPlatformColor, getPlatformLabel, getQrLoginPlatforms } from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';

const RAIL_ICON_SIZE = 19;
const RAIL_COVER_SIZE = 30;
const RAIL_COVER_RADIUS = 7;

const route = computed(() => currentRoute());
const collapsed = computed(() => appStore.settings.sidebarCollapsed);
const playlistsExpanded = computed(() => appStore.settings.playlistsExpanded);
const playlistTab = computed(() => appStore.settings.sidebarPlaylistTab);

const compactPlaylists = computed(() =>
  buildCompactPlaylistEntries(
    appStore.pinnedPlaylists,
    appStore.localPlaylists,
    appStore.favoritePlaylists,
  ),
);

const hasCompactPlaylists = computed(() => compactPlaylists.value.length > 0);

const inlineCreateOpen = ref(false);
const inlinePlaylistName = ref('');
const inlineInputRef = ref<HTMLInputElement | null>(null);
const tabAnimating = ref(false);
const avatarFailed = ref(false);

let tabAnimTimer: number | null = null;

const totalQrPlatforms = computed(() => getQrLoginPlatforms().length);

const loggedInAccountsCount = computed(
  () => Object.values(appStore.accounts).filter((a) => a && a.cookie).length,
);

const primaryAccount = computed(() => getPrimaryLoggedInAccount());

const primaryAvatarUrl = computed(() => {
  const acc = primaryAccount.value as (typeof primaryAccount.value & { avatar?: string }) | null;
  return acc?.avatar?.trim() || '';
});

watch(primaryAvatarUrl, () => {
  avatarFailed.value = false;
});

const accountDisplayName = computed(() => {
  if (!primaryAccount.value) return '未登录账号';
  return (
    primaryAccount.value.nickname?.trim() ||
    `${getPlatformLabel(primaryAccount.value.platform)}用户`
  );
});

const accountSubtitle = computed(() => {
  if (loggedInAccountsCount.value === 0) return '点击扫码登录各平台';
  const errCount = Object.keys(appStore.accountProfileErrors).length;
  if (errCount > 0) return `已连接 ${loggedInAccountsCount.value} 平台 · ${errCount} 项资料异常`;
  return `已连接 ${loggedInAccountsCount.value} / ${totalQrPlatforms.value} 平台`;
});

const activeUtilityIndex = computed(() => {
  const name = route.value.name;
  if (name === 'together') return 0;
  if (name === 'stats') return 1;
  if (name === 'settings') return 2;
  return -1;
});

const activeDownloadsCount = computed(
  () => appStore.downloads.filter((d) => d.status === 'downloading').length,
);

function toggleSidebar(): void {
  const next = !collapsed.value;
  if (next && inlineCreateOpen.value) {
    inlineCreateOpen.value = false;
    inlinePlaylistName.value = '';
  }
  updateSettings('sidebarCollapsed', next);
}

function togglePlaylistsSection(): void {
  updateSettings('playlistsExpanded', !playlistsExpanded.value);
}

function switchPlaylistTab(next: 'created' | 'collected'): void {
  if (playlistTab.value === next) return;
  updateSettings('sidebarPlaylistTab', next);
  tabAnimating.value = false;
  if (tabAnimTimer !== null) window.clearTimeout(tabAnimTimer);
  void nextTick(() => {
    tabAnimating.value = true;
    tabAnimTimer = window.setTimeout(() => {
      tabAnimating.value = false;
    }, 240);
  });
}

function toggleInlineCreate(): void {
  if (inlineCreateOpen.value) {
    inlineCreateOpen.value = false;
    inlinePlaylistName.value = '';
    return;
  }
  if (!playlistsExpanded.value) {
    updateSettings('playlistsExpanded', true);
  }
  if (playlistTab.value !== 'created') {
    updateSettings('sidebarPlaylistTab', 'created');
  }
  inlineCreateOpen.value = true;
  void nextTick(() => {
    inlineInputRef.value?.focus();
  });
}

function submitInlineCreate(): void {
  const res = createLocalPlaylist(inlinePlaylistName.value);
  if (!res.ok || !res.playlist) {
    showToast(res.error || '创建歌单失败', 'error');
    inlineInputRef.value?.focus();
    return;
  }
  inlinePlaylistName.value = '';
  inlineCreateOpen.value = false;
  navigate({ name: 'playlist', playlistId: res.playlist.id });
}

function cancelInlineCreate(): void {
  inlinePlaylistName.value = '';
  inlineCreateOpen.value = false;
}

function openCreatePlaylistFromCollapsed(): void {
  appStore.createPlaylistModalOpen = true;
}

onBeforeUnmount(() => {
  if (tabAnimTimer !== null) window.clearTimeout(tabAnimTimer);
});
</script>

<template>
  <aside
    id="leftRail"
    class="left-rail"
    :class="{ 'is-collapsed': collapsed, 'is-light': !appStore.effectiveDark }"
    aria-label="主导航"
  >
    <!-- 顶部品牌标识（兼窗口左上角拖动区） -->
    <div class="brand-header" data-tauri-drag-region>
      <button
        type="button"
        class="brand-logo"
        title="Echo 首页"
        aria-label="Echo 首页"
        @click="navigate({ name: 'home' })"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="9" width="2.8" height="6" rx="1.4" fill="currentColor" opacity="0.55" />
          <rect x="7.8" y="5" width="2.8" height="14" rx="1.4" fill="currentColor" />
          <rect x="12.6" y="3" width="2.8" height="18" rx="1.4" fill="var(--accent)" />
          <rect x="17.4" y="7" width="2.8" height="10" rx="1.4" fill="currentColor" />
        </svg>
      </button>
      <div class="brand-title-wrap" :aria-hidden="collapsed" data-tauri-drag-region>
        <div class="brand-name" data-tauri-drag-region>Echo</div>
      </div>
    </div>

    <!-- 中部导航区：收起态图标轨 + 展开态主导航、喜欢与固定、本地歌单 -->
    <div class="rail-middle">
      <!-- 收起态顶部快捷导航：首页、探索、我的音乐、分隔线、我喜欢、本地和下载、分隔线、+（新建歌单）、歌单封面纵向滚动区 -->
      <nav
        class="rail-compact-nav"
        aria-label="收起态快捷导航"
        :aria-hidden="!collapsed"
        :inert="!collapsed || undefined"
      >
        <div class="rail-compact-fixed">
          <button
            type="button"
            class="rail-compact-btn"
            :aria-current="route.name === 'home' ? 'page' : undefined"
            title="首页"
            aria-label="首页"
            @click="navigate({ name: 'home' })"
          >
            <Icons name="home" :size="RAIL_ICON_SIZE" />
          </button>

          <button
            type="button"
            class="rail-compact-btn"
            :aria-current="route.name === 'discover' ? 'page' : undefined"
            title="探索"
            aria-label="探索"
            @click="navigate({ name: 'discover', tab: 'square' })"
          >
            <Icons name="compass" :size="RAIL_ICON_SIZE" />
          </button>

          <button
            type="button"
            class="rail-compact-btn"
            :aria-current="route.name === 'library' ? 'page' : undefined"
            title="我的音乐"
            aria-label="我的音乐"
            @click="navigate({ name: 'library' })"
          >
            <Icons name="library" :size="RAIL_ICON_SIZE" />
          </button>

          <div class="rail-compact-divider" aria-hidden="true" />

          <button
            type="button"
            class="rail-compact-btn"
            :aria-current="route.name === 'liked' ? 'page' : undefined"
            title="我喜欢"
            aria-label="我喜欢"
            @click="navigate({ name: 'liked' })"
          >
            <Icons name="heart-filled" style="color: #e11d48" :size="RAIL_ICON_SIZE" />
          </button>

          <button
            type="button"
            class="rail-compact-btn"
            :aria-current="route.name === 'downloads' ? 'page' : undefined"
            title="本地和下载"
            aria-label="本地和下载"
            @click="navigate({ name: 'downloads' })"
          >
            <Icons name="download" :size="RAIL_ICON_SIZE" />
          </button>

          <div class="rail-compact-divider" aria-hidden="true" />

          <button
            type="button"
            class="rail-compact-btn"
            title="新建歌单"
            aria-label="新建歌单"
            @click="openCreatePlaylistFromCollapsed"
          >
            <Icons name="plus" :size="RAIL_ICON_SIZE" />
          </button>
        </div>

        <div
          v-if="hasCompactPlaylists"
          class="rail-compact-playlists"
          aria-label="歌单快捷列表"
        >
          <template v-for="entry in compactPlaylists" :key="entry.key">
            <button
              v-if="entry.kind === 'local'"
              type="button"
              class="rail-compact-btn rail-compact-pl-btn"
              :title="entry.playlist.name"
              :aria-label="entry.playlist.name"
              :aria-current="
                route.name === 'playlist' && route.playlistId === entry.playlist.id
                  ? 'page'
                  : undefined
              "
              @click="navigate({ name: 'playlist', playlistId: entry.playlist.id })"
            >
              <span class="rail-compact-pl-thumb" aria-hidden="true">
                <CoverImage
                  :src="entry.playlist.tracks[0]?.cover"
                  :alt="entry.playlist.name"
                  :size="RAIL_COVER_SIZE"
                  :radius="RAIL_COVER_RADIUS"
                />
              </span>
            </button>

            <button
              v-else
              type="button"
              class="rail-compact-btn rail-compact-pl-btn"
              :title="`${entry.playlist.title} · ${getPlatformLabel(entry.playlist.platform)}`"
              :aria-label="`${entry.playlist.title} · ${getPlatformLabel(entry.playlist.platform)}`"
              :aria-current="
                route.name === 'remote-playlist' &&
                route.playlist.id === entry.playlist.id &&
                route.playlist.platform === entry.playlist.platform
                  ? 'page'
                  : undefined
              "
              @click="navigate({ name: 'remote-playlist', playlist: entry.playlist })"
            >
              <span class="rail-compact-pl-thumb" aria-hidden="true">
                <CoverImage
                  :src="entry.playlist.cover"
                  :alt="entry.playlist.title"
                  :size="RAIL_COVER_SIZE"
                  :radius="RAIL_COVER_RADIUS"
                />
              </span>
            </button>
          </template>
        </div>
      </nav>

      <!-- 展开态导航与可折叠歌单区 -->
      <div class="rail-scroll-area">
        <div
          class="rail-expanded-content"
          :aria-hidden="collapsed"
          :inert="collapsed || undefined"
        >
          <nav aria-label="功能模块">
            <ul class="nav-list">
              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'home' ? 'page' : undefined"
                  title="首页"
                  @click="navigate({ name: 'home' })"
                >
                  <Icons name="home" :size="RAIL_ICON_SIZE" />
                  <span class="nav-label">首页</span>
                </button>
              </li>

              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'discover' ? 'page' : undefined"
                  title="探索"
                  @click="navigate({ name: 'discover', tab: 'square' })"
                >
                  <Icons name="compass" :size="RAIL_ICON_SIZE" />
                  <span class="nav-label">探索</span>
                </button>
              </li>

              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'library' ? 'page' : undefined"
                  title="我的音乐"
                  @click="navigate({ name: 'library' })"
                >
                  <Icons name="library" :size="RAIL_ICON_SIZE" />
                  <span class="nav-label">我的音乐</span>
                </button>
              </li>
            </ul>
          </nav>

          <!-- 独立分类（横线隔开）：我喜欢 + 本地和下载 + 固定的第三方平台歌单与收藏 -->
          <section class="rail-pinned-section" aria-label="我喜欢、本地和下载与固定歌单">
            <ul class="nav-list">
              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'liked' ? 'page' : undefined"
                  title="我喜欢"
                  @click="navigate({ name: 'liked' })"
                >
                  <Icons name="heart-filled" style="color: #e11d48" :size="RAIL_ICON_SIZE" />
                  <span class="nav-label">我喜欢</span>
                  <span class="nav-count tabular">{{ appStore.likedTracks.length }}</span>
                </button>
              </li>

              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'downloads' ? 'page' : undefined"
                  title="本地和下载"
                  @click="navigate({ name: 'downloads' })"
                >
                  <Icons name="download" :size="RAIL_ICON_SIZE" />
                  <span class="nav-label">本地和下载</span>
                  <span v-if="activeDownloadsCount > 0" class="nav-count tabular">
                    {{ activeDownloadsCount }}
                  </span>
                </button>
              </li>

              <li
                v-for="pin in appStore.pinnedPlaylists"
                :key="`pin_${pin.platform}_${pin.id}`"
                class="rail-pin-row"
              >
                <button
                  type="button"
                  class="rail-pl-item rail-pin-btn"
                  :title="`${pin.title} · ${getPlatformLabel(pin.platform)}`"
                  :aria-current="
                    route.name === 'remote-playlist' &&
                    route.playlist.id === pin.id &&
                    route.playlist.platform === pin.platform
                      ? 'page'
                      : undefined
                  "
                  @click="navigate({ name: 'remote-playlist', playlist: pin })"
                >
                  <span class="rail-pl-thumb" aria-hidden="true">
                    <CoverImage
                      :src="pin.cover"
                      :alt="pin.title"
                      :size="RAIL_COVER_SIZE"
                      :radius="RAIL_COVER_RADIUS"
                    />
                  </span>
                  <span class="rail-pl-name"><span v-if="isPlatformLikedPlaylist(pin)" class="badge badge-danger">{{ getPlatformLabel(pin.platform) }}喜欢</span> {{ pin.title }}</span>
                  <span
                    class="rail-pl-dot"
                    :style="{ background: getPlatformColor(pin.platform) }"
                    :title="getPlatformLabel(pin.platform)"
                  />
                </button>
                <button
                  type="button"
                  class="rail-unpin-btn"
                  title="取消固定"
                  :aria-label="`取消固定 ${pin.title}`"
                  @click.stop="unpinPlaylist(pin.platform, pin.id)"
                >
                  <Icons name="x" :size="12" />
                </button>
              </li>
            </ul>
          </section>

          <!-- 可折叠本地歌单区：平文字「自建歌单 | 收藏歌单」切换 + 右侧 + 真新建（仅本地创建/收藏，无同步按钮） -->
          <section class="rail-playlists" aria-label="歌单导航">
            <div class="rail-pl-header">
              <div class="rail-pl-left">
                <button
                  type="button"
                  class="rail-pl-collapse-btn"
                  :aria-expanded="playlistsExpanded"
                  aria-controls="railPlaylistBody"
                  title="展开或收起歌单列表"
                  aria-label="展开或收起歌单列表"
                  @click="togglePlaylistsSection"
                >
                  <Icons name="chevron-down" :size="13" />
                </button>

                <div class="rail-pl-tabs" role="tablist" aria-label="歌单分类切换">
                  <button
                    type="button"
                    class="rail-pl-tab"
                    role="tab"
                    :aria-selected="playlistTab === 'created'"
                    @click="switchPlaylistTab('created')"
                  >
                    自建歌单
                  </button>
                  <span class="rail-pl-divider" aria-hidden="true">|</span>
                  <button
                    type="button"
                    class="rail-pl-tab"
                    role="tab"
                    :aria-selected="playlistTab === 'collected'"
                    @click="switchPlaylistTab('collected')"
                  >
                    收藏歌单
                  </button>
                </div>
              </div>

              <div class="rail-pl-head-ops">
                <button
                  type="button"
                  class="rail-pl-add-btn"
                  :class="{ 'is-open': inlineCreateOpen }"
                  title="新建自建歌单"
                  aria-label="新建自建歌单"
                  :aria-expanded="inlineCreateOpen"
                  @click="toggleInlineCreate"
                >
                  <Icons name="plus" :size="RAIL_ICON_SIZE" />
                </button>
              </div>
            </div>

            <div
              id="railPlaylistBody"
              class="rail-pl-body"
              :data-expanded="playlistsExpanded"
              :aria-hidden="!playlistsExpanded"
              :inert="!playlistsExpanded || undefined"
            >
              <div class="rail-pl-body-inner">
                <!-- 行内新建歌单表单 -->
                <div
                  class="rail-pl-create-wrap"
                  :class="{ 'is-open': inlineCreateOpen }"
                  :aria-hidden="!inlineCreateOpen"
                  :inert="!inlineCreateOpen || undefined"
                >
                  <div class="rail-pl-create-wrap-inner">
                    <form class="rail-pl-create-form" @submit.prevent="submitInlineCreate">
                      <label for="railNewPlaylistInput" class="sr-only">输入新歌单名称</label>
                      <input
                        id="railNewPlaylistInput"
                        ref="inlineInputRef"
                        v-model="inlinePlaylistName"
                        class="rail-pl-create-input"
                        type="text"
                        placeholder="输入新歌单名称..."
                        maxlength="32"
                        autocomplete="off"
                        @keydown.esc.stop="cancelInlineCreate"
                      />
                      <button
                        type="submit"
                        class="rail-pl-create-action is-confirm"
                        title="确认创建"
                        aria-label="确认创建歌单"
                      >
                        <Icons name="check" :size="14" />
                      </button>
                      <button
                        type="button"
                        class="rail-pl-create-action"
                        title="取消创建"
                        aria-label="取消创建歌单"
                        @click="cancelInlineCreate"
                      >
                        <Icons name="x" :size="14" />
                      </button>
                    </form>
                  </div>
                </div>

                <!-- 仅本地自建歌单 -->
                <ul
                  v-if="playlistTab === 'created'"
                  class="rail-pl-list"
                  :class="{ 'is-tab-entering': tabAnimating }"
                >
                  <li v-for="pl in appStore.localPlaylists" :key="pl.id">
                    <button
                      type="button"
                      class="rail-pl-item"
                      :title="pl.name"
                      :aria-current="
                        route.name === 'playlist' && route.playlistId === pl.id
                          ? 'page'
                          : undefined
                      "
                      @click="navigate({ name: 'playlist', playlistId: pl.id })"
                    >
                      <span class="rail-pl-thumb" aria-hidden="true">
                        <CoverImage
                          :src="pl.tracks[0]?.cover"
                          :alt="pl.name"
                          :size="RAIL_COVER_SIZE"
                          :radius="RAIL_COVER_RADIUS"
                        />
                      </span>
                      <span class="rail-pl-name">{{ pl.name }}</span>
                      <span class="rail-pl-count tabular">{{ pl.tracks.length }}</span>
                    </button>
                  </li>

                  <li v-if="!appStore.localPlaylists.length" class="rail-pl-empty">
                    暂无本地自建歌单，点右侧「+」新建
                  </li>
                </ul>

                <!-- 仅本地收藏歌单 -->
                <ul
                  v-else
                  class="rail-pl-list"
                  :class="{ 'is-tab-entering': tabAnimating }"
                >
                  <li
                    v-for="fav in appStore.favoritePlaylists"
                    :key="`local_fav_${fav.platform}_${fav.id}`"
                  >
                    <button
                      type="button"
                      class="rail-pl-item"
                      :title="`${fav.title} · ${getPlatformLabel(fav.platform)}（本地收藏）`"
                      :aria-current="
                        route.name === 'remote-playlist' &&
                        route.playlist.id === fav.id &&
                        route.playlist.platform === fav.platform
                          ? 'page'
                          : undefined
                      "
                      @click="navigate({ name: 'remote-playlist', playlist: fav })"
                    >
                      <span class="rail-pl-thumb" aria-hidden="true">
                        <CoverImage
                          :src="fav.cover"
                          :alt="fav.title"
                          :size="RAIL_COVER_SIZE"
                          :radius="RAIL_COVER_RADIUS"
                        />
                      </span>
                      <span class="rail-pl-name"><span v-if="isPlatformLikedPlaylist(fav)" class="badge badge-danger">{{ getPlatformLabel(fav.platform) }}喜欢</span> {{ fav.title }}</span>
                      <span v-if="fav.trackCount" class="rail-pl-count tabular">
                        {{ fav.trackCount }}
                      </span>
                    </button>
                  </li>

                  <li v-if="!appStore.favoritePlaylists.length" class="rail-pl-empty">
                    暂无本地收藏歌单，在歌单详情页点击收藏后显示
                  </li>
                </ul>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>

    <!-- 底部固定结构：账号卡（上方） + 固定 4 按钮条（一起听 → 听歌统计 → 设置 → 收起/展开） -->
    <div class="rail-bottom">
      <div class="account-card-row">
        <button
          type="button"
          class="account-card"
          aria-haspopup="dialog"
          :title="`${accountDisplayName} · ${accountSubtitle}`"
          :aria-label="`${accountDisplayName}，${accountSubtitle}，点击打开各平台扫码登录`"
          @click="openAccountQrModal()"
        >
          <div class="account-avatar" :class="{ 'is-guest': !primaryAccount }" aria-hidden="true">
            <img
              v-if="primaryAvatarUrl && !avatarFailed"
              :src="primaryAvatarUrl"
              :alt="accountDisplayName"
              class="account-avatar-img"
              referrerpolicy="no-referrer"
              @error="avatarFailed = true"
            />
            <span v-else-if="primaryAccount">
              {{ accountDisplayName.slice(0, 1).toUpperCase() }}
            </span>
            <Icons v-else name="user" :size="17" />
          </div>

          <div class="account-meta" :aria-hidden="collapsed">
            <div class="account-title">{{ accountDisplayName }}</div>
            <div class="account-sub">
              <span
                class="status-dot"
                :class="{
                  'is-offline': loggedInAccountsCount === 0,
                  'is-warn': Object.keys(appStore.accountProfileErrors).length > 0,
                }"
                aria-hidden="true"
              />
              <span class="ellipsis">{{ accountSubtitle }}</span>
            </div>
          </div>
        </button>

        <button
          v-if="!collapsed && loggedInAccountsCount > 0"
          type="button"
          class="account-refresh-btn"
          :disabled="appStore.refreshingProfiles"
          title="手动刷新已登录平台头像与用户名"
          aria-label="手动刷新账号资料"
          @click="refreshAllLoggedInProfiles()"
        >
          <Icons name="refresh" :size="13" :class="{ spin: appStore.refreshingProfiles }" />
        </button>
      </div>

      <!-- 底部 4 按钮固定顺序（展开横排左到右、收起竖排上到下，DOM 顺序不变、连续平滑移动） -->
      <nav class="rail-utility-bar" aria-label="快捷功能入口">
        <span
          class="rail-utility-indicator"
          :class="{ 'is-visible': !collapsed && activeUtilityIndex >= 0 }"
          :style="{ '--active-idx': Math.max(0, activeUtilityIndex) }"
          aria-hidden="true"
        />

        <!-- 0: 一起听 -->
        <button
          type="button"
          class="rail-utility-btn"
          style="--u-idx: 0"
          :aria-current="route.name === 'together' ? 'page' : undefined"
          :title="isAnyTogetherConnected() ? getActiveTogetherSummary() : '一起听'"
          aria-label="一起听"
          @click="navigate({ name: 'together' })"
        >
          <Icons name="together" :size="16" />
          <span v-if="isAnyTogetherConnected()" class="utility-live-dot" aria-hidden="true" />
        </button>

        <!-- 1: 听歌统计 -->
        <button
          type="button"
          class="rail-utility-btn"
          style="--u-idx: 1"
          :aria-current="route.name === 'stats' ? 'page' : undefined"
          title="听歌统计"
          aria-label="听歌统计"
          @click="navigate({ name: 'stats' })"
        >
          <Icons name="stats" :size="16" />
        </button>

        <!-- 2: 设置 -->
        <button
          type="button"
          class="rail-utility-btn"
          style="--u-idx: 2"
          :aria-current="route.name === 'settings' ? 'page' : undefined"
          title="设置"
          aria-label="设置"
          @click="navigate({ name: 'settings' })"
        >
          <Icons name="settings" :size="16" />
        </button>

        <!-- 3: 收起 / 展开 -->
        <button
          type="button"
          class="rail-utility-btn"
          style="--u-idx: 3"
          aria-controls="leftRail"
          :aria-expanded="!collapsed"
          :title="collapsed ? '展开侧栏' : '收起侧栏'"
          :aria-label="collapsed ? '展开侧栏' : '收起侧栏'"
          @click="toggleSidebar"
        >
          <Icons name="sidebar" :size="16" />
        </button>
      </nav>
    </div>
  </aside>
</template>

<style scoped>
.left-rail {
  --rail-icon-size: 19px;
  --rail-row-h: 40px;
  --rail-row-gap: 6px;
  --rail-cover-size: 30px;
  --rail-cover-radius: 7px;
  --rail-compact-btn-w: 44px;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--chrome-panel-bg);
  border-right: 1px solid var(--border);
  padding: 14px 11px 12px;
  overflow: hidden;
  z-index: 15;
  transition: padding var(--dur-rail) var(--ease-rail);
}

.brand-header {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 2px 3.5px 14px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 12px;
  overflow: hidden;
  flex-shrink: 0;
  -webkit-app-region: drag;
  transition:
    gap var(--dur-rail) var(--ease-rail),
    padding var(--dur-rail) var(--ease-rail),
    margin-bottom var(--dur-rail) var(--ease-rail);
}

.brand-logo {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--color-muted);
  color: var(--color-fg);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.brand-logo:hover {
  background: var(--color-muted-hover);
}

.brand-logo:active {
  transform: scale(0.98);
}

.brand-title-wrap {
  min-width: 0;
  flex: 1 1 0;
  max-width: 170px;
  overflow: hidden;
  white-space: nowrap;
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity var(--dur-rail-fade) var(--ease-rail),
    max-width var(--dur-rail) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail);
}

.brand-name {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.01em;
  line-height: 1.15;
  color: var(--color-fg);
  display: flex;
  align-items: center;
  gap: 6px;
}

.brand-tag {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--color-muted);
  color: var(--color-fg-muted);
}

.brand-sub {
  font-size: 11px;
  color: var(--color-fg-subtle);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rail-middle {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.rail-scroll-area {
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 2px;
  padding-bottom: 6px;
  transition: padding-right var(--dur-rail) var(--ease-rail);
}

/* Collapsed compact navigation: fixed top buttons + scrollable playlist covers */
.rail-compact-nav {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 45px;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--rail-row-gap);
  padding-top: 2px;
  opacity: 0;
  transform: translateX(4px);
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity var(--dur-rail-fade-out) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear var(--dur-rail-fade-out);
}

.rail-compact-fixed {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--rail-row-gap);
  flex-shrink: 0;
}

.rail-compact-playlists {
  width: 100%;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--rail-row-gap);
  padding-bottom: 4px;
  scrollbar-width: none;
}

.rail-compact-playlists::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.rail-compact-btn {
  width: var(--rail-compact-btn-w);
  height: var(--rail-row-h);
  border-radius: var(--radius-sm);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--color-fg-muted);
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-compact-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-compact-btn:active {
  transform: scale(0.98);
}

.rail-compact-btn:focus-visible {
  outline: 2px solid var(--color-ring);
  outline-offset: -2px;
}

.rail-compact-btn[aria-current='page'] {
  background: var(--surface-active);
  color: var(--color-fg);
}

.rail-compact-pl-thumb {
  width: var(--rail-cover-size);
  height: var(--rail-cover-size);
  border-radius: var(--rail-cover-radius);
  overflow: hidden;
  display: inline-flex;
  flex-shrink: 0;
}

.rail-compact-divider {
  width: 24px;
  height: 1px;
  background: var(--border);
  margin: 4px 0;
  flex-shrink: 0;
}

.rail-expanded-content {
  width: 100%;
  min-width: calc(var(--rail-w-expanded) - 30px);
  padding-top: 2px;
  opacity: 1;
  transform: translateX(0);
  visibility: visible;
  pointer-events: auto;
  transition:
    opacity var(--dur-rail-fade) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear 0s;
}

.nav-section-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: var(--color-fg-subtle);
  padding: 4px 10px 6px;
}

.nav-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--rail-row-gap);
}

.nav-btn {
  width: 100%;
  height: var(--rail-row-h);
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 0 10px 0 calc(22.5px - var(--rail-icon-size) / 2);
  border-radius: var(--radius-sm);
  color: var(--color-fg-muted);
  font-size: 14px;
  font-weight: 500;
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.nav-btn :deep(svg) {
  flex-shrink: 0;
}

.nav-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.nav-btn:active {
  transform: scale(0.98);
}

.nav-btn[aria-current='page'] {
  background: var(--surface-active);
  color: var(--color-fg);
  font-weight: 600;
}

.nav-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-count {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--color-fg-subtle);
}

.nav-btn[aria-current='page'] .nav-count {
  color: var(--color-fg-muted);
}

/* Dedicated Liked & Pinned Section (Separated by horizontal line) */
.rail-pinned-section {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.rail-pin-row {
  position: relative;
  display: flex;
  align-items: center;
}

.rail-pl-item.rail-pin-btn {
  padding-right: 28px;
}

.rail-unpin-btn {
  position: absolute;
  right: 4px;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-subtle);
  opacity: 0;
  transition:
    opacity var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pin-row:hover .rail-unpin-btn,
.rail-unpin-btn:focus-visible {
  opacity: 1;
}

.rail-unpin-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-unpin-btn:active {
  transform: scale(0.96);
}

/* Collapsible Playlists Section — Flat Text Tabs (No Glass) */
.rail-playlists {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.rail-pl-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 2px 2px 6px;
}

.rail-pl-left {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.rail-pl-collapse-btn {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-collapse-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-pl-collapse-btn:active {
  transform: scale(0.98);
}

.rail-pl-collapse-btn :deep(svg) {
  transition: transform var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-collapse-btn[aria-expanded='false'] :deep(svg) {
  transform: rotate(-90deg);
}

.rail-pl-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.rail-pl-tab {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-fg-subtle);
  padding: 3px 6px;
  border-radius: 6px;
  white-space: nowrap;
  background: transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-tab:hover {
  color: var(--color-fg);
  background: var(--surface-hover);
}

.rail-pl-tab:active {
  transform: scale(0.98);
}

.rail-pl-tab[aria-selected='true'] {
  color: var(--color-fg);
  font-weight: 700;
  background: var(--surface-active);
}

.rail-pl-divider {
  font-size: 10.5px;
  color: var(--color-fg-subtle);
  opacity: 0.4;
  user-select: none;
  pointer-events: none;
}

.rail-pl-head-ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.rail-pl-sync-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  font-size: 11.5px;
  color: var(--color-fg-subtle);
}

.rail-pl-sync-err {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 8px;
  margin: 4px 0;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 11.5px;
  line-height: 1.4;
}

.rail-pl-sync-err-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  word-break: break-word;
}

.rail-pl-retry-btn {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--color-card);
  color: var(--color-fg);
  font-size: 11px;
  font-weight: 600;
}

.rail-pl-retry-btn:hover {
  background: var(--color-muted-hover);
}

.rail-pl-group-label {
  padding: 7px 8px 3px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--color-fg-subtle);
  letter-spacing: 0.02em;
}

.rail-pl-tag {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
}

.rail-pl-tag.is-liked {
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
}

.rail-pl-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.account-card-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.account-card-row .account-card {
  flex: 1;
  min-width: 0;
}

.account-refresh-btn {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.account-refresh-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.account-refresh-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.status-dot.is-warn {
  background: var(--color-warning);
}

.rail-pl-add-btn {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-muted);
  flex-shrink: 0;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-add-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-pl-add-btn:active {
  transform: scale(0.98);
}

.rail-pl-add-btn :deep(svg) {
  transition: transform var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-add-btn.is-open {
  background: var(--surface-active);
  color: var(--accent);
}

.rail-pl-add-btn.is-open :deep(svg) {
  transform: rotate(45deg);
}

.rail-pl-body {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows var(--dur-medium) var(--ease-emphasized-decel),
    opacity var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-body[data-expanded='false'] {
  grid-template-rows: 0fr;
  opacity: 0;
  pointer-events: none;
  transition:
    grid-template-rows var(--dur-exit) var(--ease-emphasized-accel),
    opacity var(--dur-fast) var(--ease-standard-accel);
}

.rail-pl-body-inner {
  overflow: hidden;
  min-height: 0;
}

.rail-pl-create-wrap {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--dur-exit) var(--ease-emphasized-accel),
    opacity var(--dur-fast) var(--ease-standard-accel);
}

.rail-pl-create-wrap.is-open {
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows var(--dur-medium) var(--ease-emphasized-decel),
    opacity var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-create-wrap-inner {
  overflow: hidden;
  min-height: 0;
}

.rail-pl-create-form {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 2px 8px;
}

.rail-pl-create-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: var(--color-muted);
  color: var(--color-fg);
  font-size: 12px;
  outline: none;
  transition:
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard);
}

.rail-pl-create-input:focus {
  border-color: var(--accent);
  background: var(--color-card);
}

.rail-pl-create-input::placeholder {
  color: var(--color-fg-subtle);
}

.rail-pl-create-action {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--color-fg-muted);
  background: var(--color-muted);
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-create-action:hover {
  background: var(--color-muted-hover);
  color: var(--color-fg);
}

.rail-pl-create-action:active {
  transform: scale(0.98);
}

.rail-pl-create-action.is-confirm {
  background: var(--accent);
  color: var(--accent-contrast);
}

.rail-pl-create-action.is-confirm:hover {
  background: var(--color-accent-hover);
}

.rail-pl-list {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--rail-row-gap);
}

.rail-pl-list.is-tab-entering {
  animation: tabListReveal var(--dur-medium) var(--ease-emphasized-decel);
}

@keyframes tabListReveal {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.rail-pl-item {
  width: 100%;
  height: var(--rail-row-h);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px 0 calc(22.5px - var(--rail-cover-size) / 2);
  border-radius: var(--radius-sm);
  color: var(--color-fg-muted);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-item:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-pl-item:active {
  transform: scale(0.98);
}

.rail-pl-item[aria-current='page'] {
  background: var(--surface-active);
  color: var(--color-fg);
  font-weight: 600;
}

.rail-pl-thumb {
  width: var(--rail-cover-size);
  height: var(--rail-cover-size);
  border-radius: var(--rail-cover-radius);
  overflow: hidden;
  flex-shrink: 0;
  display: inline-flex;
}

.rail-pl-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rail-pl-count {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.rail-pl-item[aria-current='page'] .rail-pl-count {
  color: var(--accent);
}

.rail-pl-empty {
  padding: 10px 8px;
  font-size: 12px;
  color: var(--color-fg-subtle);
  line-height: 1.5;
}

/* Bottom Area: Flat Account Card + Fixed 4-Button Utility Bar */
.rail-bottom {
  flex-shrink: 0;
  padding-top: 10px;
  margin-top: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: gap var(--dur-rail) var(--ease-rail), padding-top var(--dur-rail) var(--ease-rail);
}

.account-card {
  width: 100%;
  height: 52px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  background: transparent;
  text-align: left;
  overflow: hidden;
  transition:
    height var(--dur-rail) var(--ease-rail),
    padding var(--dur-rail) var(--ease-rail),
    gap var(--dur-rail) var(--ease-rail),
    background-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.account-card:hover {
  background: var(--surface-hover);
}

.account-card:active {
  transform: scale(0.98);
}

.account-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 14px;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  overflow: hidden;
}

.account-avatar.is-guest {
  background: var(--color-muted);
  color: var(--color-fg-muted);
}

.account-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.account-meta {
  min-width: 0;
  flex: 1 1 0;
  max-width: 164px;
  overflow: hidden;
  white-space: nowrap;
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity var(--dur-rail-fade) var(--ease-rail),
    max-width var(--dur-rail) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail);
}

.account-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.account-sub {
  font-size: 11.5px;
  color: var(--color-fg-muted);
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
}

.status-dot.is-offline {
  background: var(--color-fg-subtle);
}

/* Fixed 4-Icon Utility Bar: [0: 一起听, 1: 听歌统计, 2: 设置, 3: 收起/展开] — Flat */
.rail-utility-bar {
  position: relative;
  width: 100%;
  height: 42px;
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  overflow: hidden;
  transition:
    height var(--dur-rail) var(--ease-rail),
    border-radius var(--dur-rail) var(--ease-rail),
    background-color var(--dur-rail) var(--ease-rail);
}

.rail-utility-indicator {
  position: absolute;
  top: 4px;
  left: 4px;
  width: calc((100% - 20px) / 4);
  height: 34px;
  border-radius: 6px;
  background: var(--surface-active);
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  transform: translateX(calc(var(--active-idx, 0) * (100% + 4px)));
  transition:
    transform var(--dur-rail) var(--ease-rail),
    opacity var(--dur-fast) var(--ease-standard),
    width var(--dur-rail) var(--ease-rail);
}

.rail-utility-indicator.is-visible {
  opacity: 1;
}

.rail-utility-btn {
  position: absolute;
  top: 4px;
  left: calc(4px + var(--u-idx, 0) * ((100% - 20px) / 4 + 4px));
  width: calc((100% - 20px) / 4);
  height: 34px;
  z-index: 1;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--utility-fg);
  transition:
    top var(--dur-rail) var(--ease-rail),
    left var(--dur-rail) var(--ease-rail),
    width var(--dur-rail) var(--ease-rail),
    height var(--dur-rail) var(--ease-rail),
    border-radius var(--dur-rail) var(--ease-rail),
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-utility-btn:hover {
  background: var(--surface-hover);
  color: var(--utility-fg-hover);
}

.rail-utility-btn:active {
  transform: scale(0.98);
}

.rail-utility-btn[aria-current='page'] {
  color: var(--utility-fg-active);
}

.rail-utility-btn:focus-visible {
  outline: 2px solid var(--color-ring);
  outline-offset: -2px;
}

.utility-live-dot {
  position: absolute;
  top: 6px;
  right: 8px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

/* ==================== Collapsed Sidebar Rail State (68px) ==================== */
.left-rail.is-collapsed {
  padding: 14px 11px 12px;
}

.left-rail.is-collapsed .brand-header {
  padding: 2px 3.5px 14px;
  gap: 0;
  margin-bottom: 12px;
}

.left-rail.is-collapsed .brand-title-wrap {
  opacity: 0;
  max-width: 0;
  flex: 0 0 0;
  transform: translateX(-4px);
  pointer-events: none;
  transition:
    opacity var(--dur-rail-fade-out) var(--ease-rail),
    max-width var(--dur-rail) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail);
}

.left-rail.is-collapsed .rail-scroll-area {
  overflow: hidden;
  padding-right: 0;
}

.left-rail.is-collapsed .rail-expanded-content {
  opacity: 0;
  transform: translateX(-4px);
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity var(--dur-rail-fade-out) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear var(--dur-rail-fade-out);
}

.left-rail.is-collapsed .rail-compact-nav {
  opacity: 1;
  transform: translateX(0);
  visibility: visible;
  pointer-events: auto;
  transition:
    opacity var(--dur-rail-fade) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear 0s;
}

.left-rail.is-collapsed .rail-bottom {
  gap: 8px;
}

.left-rail.is-collapsed .account-card {
  height: 44px;
  padding: 5px 5.5px;
  gap: 0;
  border-radius: var(--radius-sm);
}

.left-rail.is-collapsed .account-meta {
  opacity: 0;
  max-width: 0;
  flex: 0 0 0;
  transform: translateX(-4px);
  pointer-events: none;
  transition:
    opacity var(--dur-rail-fade-out) var(--ease-rail),
    max-width var(--dur-rail) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail);
}

.left-rail.is-collapsed .rail-utility-bar {
  height: 168px;
  border-radius: var(--radius-sm);
}

.left-rail.is-collapsed .rail-utility-indicator {
  opacity: 0;
}

.left-rail.is-collapsed .rail-utility-btn {
  top: calc(4px + var(--u-idx, 0) * 40px);
  left: 3px;
  width: calc(100% - 6px);
  height: 36px;
  border-radius: 6px;
}

.left-rail.is-collapsed .rail-utility-btn[aria-current='page'] {
  background: var(--surface-active);
  color: var(--utility-fg-active);
}

/* Short window (e.g. 600px minHeight): tighten compact nav spacing and unify scrolling
   so '+' and all playlist covers stay reachable without nested scroll trapping.
   Normal heights (>= 720px) remain untouched. */
@media (max-height: 690px) {
  .rail-compact-nav {
    --rail-row-h: 34px;
    --rail-row-gap: 2px;
    padding-top: 1px;
    padding-bottom: 2px;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  .rail-compact-nav::-webkit-scrollbar {
    display: none;
    width: 0;
    height: 0;
  }

  .rail-compact-divider {
    margin: 2px 0;
  }

  .rail-compact-playlists {
    flex: 0 0 auto;
    overflow: visible;
    padding-bottom: 0;
  }
}
</style>
