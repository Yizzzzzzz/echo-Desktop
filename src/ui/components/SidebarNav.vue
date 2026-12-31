<script setup lang="ts">
/**
 * 左侧可收起导航栏：
 * 1. 无单独搜索页、无自定义音源入口（自定义音源只在设置里）
 * 2. 展开态：品牌标识 / 音乐库（首页、我的音乐、我喜欢的音乐）/ 可折叠歌单区（平文字「自建歌单 | 收藏歌单」切换 + 右侧 + 行内真新建）
 * 3. 收起态：顶部 logo、首页、音乐、分隔线、+（真新建歌单）；底部头像 → 一起听 → 听歌统计 → 设置 → 展开
 * 4. 底部固定顺序不重排：一起听 (0) → 听歌统计 (1) → 设置 (2) → 收起/展开 (3)，展开横排左到右、收起竖排上到下连续平滑移动
 * 5. 账号卡位于底部按钮上方，真实头像/用户名（无登录态用占位），点击打开各平台扫码登录弹窗
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { AccountPlaylist, PlatformId } from '../../core';
import {
  appStore,
  createLocalPlaylist,
  currentRoute,
  getActiveTogetherSummary,
  getPrimaryLoggedInAccount,
  isAnyTogetherConnected,
  navigate,
  openAccountQrModal,
  refreshAllLoggedInProfiles,
  showToast,
  syncAllLoggedInPlaylists,
  syncPlatformPlaylists,
  updateSettings,
} from '../state/appStore';
import { getPlatformColor, getPlatformLabel, getQrLoginPlatforms, isXimalayaPlatform } from '../utils/format';
import CoverImage from './CoverImage.vue';
import Icons from './Icons.vue';

const route = computed(() => currentRoute());
const collapsed = computed(() => appStore.settings.sidebarCollapsed);
const playlistsExpanded = computed(() => appStore.settings.playlistsExpanded);
const playlistTab = computed(() => appStore.settings.sidebarPlaylistTab);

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

const loggedInPlatforms = computed<PlatformId[]>(() =>
  getQrLoginPlatforms()
    .map((p) => p.id)
    .filter((id) => Boolean(appStore.accounts[id]?.cookie)),
);

const anyPlaylistSyncing = computed(() =>
  loggedInPlatforms.value.some((p) => appStore.syncedPlaylists[p]?.loading),
);

const playlistSyncErrors = computed(() =>
  loggedInPlatforms.value
    .map((p) => ({
      platform: p,
      label: getPlatformLabel(p),
      error: appStore.syncedPlaylists[p]?.error || '',
    }))
    .filter((x) => Boolean(x.error)),
);

const syncedCreatedPlaylists = computed<AccountPlaylist[]>(() => {
  const out: AccountPlaylist[] = [];
  for (const p of loggedInPlatforms.value) {
    const items = appStore.syncedPlaylists[p]?.items ?? [];
    const liked = items.filter((i) => i.kind === 'liked');
    const created = items.filter((i) => i.kind === 'created' || i.kind === 'other');
    out.push(...liked, ...created);
  }
  return out;
});

const syncedFavoritePlaylists = computed<AccountPlaylist[]>(() => {
  const out: AccountPlaylist[] = [];
  for (const p of loggedInPlatforms.value) {
    const items = appStore.syncedPlaylists[p]?.items ?? [];
    out.push(...items.filter((i) => i.kind === 'favorite'));
  }
  return out;
});

function openSyncedPlaylist(pl: AccountPlaylist): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: pl.id,
      platform: pl.platform,
      title: pl.title,
      cover: pl.cover,
      trackCount: pl.trackCount,
      isXimalayaAlbum: isXimalayaPlatform(pl.platform),
      syncedKind: pl.kind,
    },
  });
}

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
        <div class="brand-name" data-tauri-drag-region>
          Echo <span class="brand-tag">PC</span>
        </div>
        <div class="brand-sub" data-tauri-drag-region>多平台聚合声场工作台</div>
      </div>
    </div>

    <!-- 中部导航区：收起态图标轨 + 展开态完整音乐库与歌单 -->
    <div class="rail-middle">
      <!-- 收起态顶部快捷导航：首页、音乐、分隔线、+（新建歌单，真功能） -->
      <nav
        class="rail-compact-nav"
        aria-label="收起态快捷导航"
        :aria-hidden="!collapsed"
        :inert="!collapsed || undefined"
      >
        <button
          type="button"
          class="rail-compact-btn"
          :aria-current="route.name === 'home' ? 'page' : undefined"
          title="首页"
          aria-label="首页"
          @click="navigate({ name: 'home' })"
        >
          <Icons name="home" :size="19" />
        </button>

        <button
          type="button"
          class="rail-compact-btn"
          :aria-current="route.name === 'library' || route.name === 'liked' ? 'page' : undefined"
          title="我的音乐"
          aria-label="我的音乐"
          @click="navigate({ name: 'library' })"
        >
          <Icons name="library" :size="19" />
        </button>

        <div class="rail-compact-divider" aria-hidden="true" />

        <button
          type="button"
          class="rail-compact-btn"
          title="新建歌单"
          aria-label="新建歌单"
          @click="openCreatePlaylistFromCollapsed"
        >
          <Icons name="plus" :size="19" />
        </button>
      </nav>

      <!-- 展开态导航与可折叠歌单区 -->
      <div class="rail-scroll-area">
        <div
          class="rail-expanded-content"
          :aria-hidden="collapsed"
          :inert="collapsed || undefined"
        >
          <div class="nav-section-label">音乐库</div>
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
                  <Icons name="home" :size="18" />
                  <span class="nav-label">首页</span>
                </button>
              </li>

              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'discover' ? 'page' : undefined"
                  title="歌单广场与官方榜单"
                  @click="navigate({ name: 'discover', tab: 'square' })"
                >
                  <Icons name="compass" :size="18" />
                  <span class="nav-label">广场与榜单</span>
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
                  <Icons name="library" :size="18" />
                  <span class="nav-label">我的音乐</span>
                  <span v-if="activeDownloadsCount > 0" class="nav-count tabular">
                    {{ activeDownloadsCount }}
                  </span>
                </button>
              </li>

              <li>
                <button
                  type="button"
                  class="nav-btn"
                  :aria-current="route.name === 'liked' ? 'page' : undefined"
                  title="我喜欢的音乐"
                  @click="navigate({ name: 'liked' })"
                >
                  <Icons name="heart" :size="18" />
                  <span class="nav-label">我喜欢的音乐</span>
                  <span class="nav-count tabular">{{ appStore.likedTracks.length }}</span>
                </button>
              </li>
            </ul>
          </nav>

          <!-- 可折叠歌单区：平文字「自建歌单 | 收藏歌单」切换 + 右侧 + 真新建 -->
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
                  v-if="loggedInPlatforms.length"
                  type="button"
                  class="rail-pl-add-btn"
                  :disabled="anyPlaylistSyncing"
                  title="同步已登录平台歌单"
                  aria-label="同步已登录平台歌单"
                  @click="syncAllLoggedInPlaylists()"
                >
                  <Icons name="refresh" :size="13" :class="{ spin: anyPlaylistSyncing }" />
                </button>
                <button
                  type="button"
                  class="rail-pl-add-btn"
                  :class="{ 'is-open': inlineCreateOpen }"
                  title="新建自建歌单"
                  aria-label="新建自建歌单"
                  :aria-expanded="inlineCreateOpen"
                  @click="toggleInlineCreate"
                >
                  <Icons name="plus" :size="15" />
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

                <!-- 平台同步状态与真实错误提示（不假空） -->
                <div
                  v-if="anyPlaylistSyncing && !syncedCreatedPlaylists.length && !syncedFavoritePlaylists.length"
                  class="rail-pl-sync-hint"
                >
                  <Icons name="loader" :size="12" class="spin" />
                  <span>正在同步平台歌单…</span>
                </div>

                <div
                  v-for="errItem in playlistSyncErrors"
                  :key="`sync_err_${errItem.platform}`"
                  class="rail-pl-sync-err"
                  role="alert"
                >
                  <div class="rail-pl-sync-err-text">
                    <strong>{{ errItem.label }}同步失败</strong>
                    <span>{{ errItem.error }}</span>
                  </div>
                  <button
                    type="button"
                    class="rail-pl-retry-btn"
                    @click="syncPlatformPlaylists(errItem.platform)"
                  >
                    重试
                  </button>
                </div>

                <!-- 自建歌单列表（本地自建 + 平台同步自建/喜欢） -->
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
                          :size="24"
                          :radius="5"
                        />
                      </span>
                      <span class="rail-pl-name">{{ pl.name }}</span>
                      <span class="rail-pl-count tabular">{{ pl.tracks.length }}</span>
                    </button>
                  </li>

                  <li v-if="syncedCreatedPlaylists.length" class="rail-pl-group-label">
                    平台自建与喜欢（只读同步）
                  </li>
                  <li
                    v-for="pl in syncedCreatedPlaylists"
                    :key="`sync_c_${pl.platform}_${pl.id}`"
                  >
                    <button
                      type="button"
                      class="rail-pl-item"
                      :title="`${pl.title} · ${getPlatformLabel(pl.platform)}${pl.kind === 'liked' ? '（喜欢）' : ''}`"
                      :aria-current="
                        route.name === 'remote-playlist' &&
                        route.playlist.id === pl.id &&
                        route.playlist.platform === pl.platform
                          ? 'page'
                          : undefined
                      "
                      @click="openSyncedPlaylist(pl)"
                    >
                      <span class="rail-pl-thumb" aria-hidden="true">
                        <CoverImage :src="pl.cover" :alt="pl.title" :size="24" :radius="5" />
                      </span>
                      <span class="rail-pl-name">{{ pl.title }}</span>
                      <span
                        v-if="pl.kind === 'liked'"
                        class="rail-pl-tag is-liked"
                        title="平台喜欢歌单"
                      >
                        喜欢
                      </span>
                      <span
                        class="rail-pl-dot"
                        :style="{ background: getPlatformColor(pl.platform) }"
                        :title="getPlatformLabel(pl.platform)"
                      />
                      <span v-if="pl.trackCount != null" class="rail-pl-count tabular">
                        {{ pl.trackCount }}
                      </span>
                    </button>
                  </li>

                  <li
                    v-if="
                      !appStore.localPlaylists.length &&
                      !syncedCreatedPlaylists.length &&
                      !anyPlaylistSyncing &&
                      !playlistSyncErrors.length
                    "
                    class="rail-pl-empty"
                  >
                    暂无自建歌单，点右侧「+」新建或登录平台同步
                  </li>
                </ul>

                <!-- 收藏歌单列表（本地收藏 + 平台同步收藏） -->
                <ul
                  v-else
                  class="rail-pl-list"
                  :class="{ 'is-tab-entering': tabAnimating }"
                >
                  <li
                    v-if="appStore.favoritePlaylists.length && syncedFavoritePlaylists.length"
                    class="rail-pl-group-label"
                  >
                    本地收藏
                  </li>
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
                          :size="24"
                          :radius="5"
                        />
                      </span>
                      <span class="rail-pl-name">{{ fav.title }}</span>
                      <span v-if="fav.trackCount" class="rail-pl-count tabular">
                        {{ fav.trackCount }}
                      </span>
                    </button>
                  </li>

                  <li v-if="syncedFavoritePlaylists.length" class="rail-pl-group-label">
                    平台收藏（只读同步）
                  </li>
                  <li
                    v-for="pl in syncedFavoritePlaylists"
                    :key="`sync_f_${pl.platform}_${pl.id}`"
                  >
                    <button
                      type="button"
                      class="rail-pl-item"
                      :title="`${pl.title} · ${getPlatformLabel(pl.platform)}（平台同步）`"
                      :aria-current="
                        route.name === 'remote-playlist' &&
                        route.playlist.id === pl.id &&
                        route.playlist.platform === pl.platform
                          ? 'page'
                          : undefined
                      "
                      @click="openSyncedPlaylist(pl)"
                    >
                      <span class="rail-pl-thumb" aria-hidden="true">
                        <CoverImage :src="pl.cover" :alt="pl.title" :size="24" :radius="5" />
                      </span>
                      <span class="rail-pl-name">{{ pl.title }}</span>
                      <span
                        class="rail-pl-dot"
                        :style="{ background: getPlatformColor(pl.platform) }"
                        :title="getPlatformLabel(pl.platform)"
                      />
                      <span v-if="pl.trackCount != null" class="rail-pl-count tabular">
                        {{ pl.trackCount }}
                      </span>
                    </button>
                  </li>

                  <li
                    v-if="
                      !appStore.favoritePlaylists.length &&
                      !syncedFavoritePlaylists.length &&
                      !anyPlaylistSyncing &&
                      !playlistSyncErrors.length
                    "
                    class="rail-pl-empty"
                  >
                    暂无收藏歌单，在歌单页收藏或登录平台同步后显示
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
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--chrome-panel-bg);
  backdrop-filter: blur(var(--blur-chrome));
  -webkit-backdrop-filter: blur(var(--blur-chrome));
  border-right: 1px solid var(--border);
  padding: 14px 11px calc(var(--dock-h) + 12px);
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
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.brand-logo:hover {
  background: var(--color-muted-hover);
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
    opacity var(--dur-rail-fade) var(--ease-rail) 60ms,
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
  transition: padding-right var(--dur-rail) var(--ease-rail);
}

/* Collapsed compact top navigation: Home, Music, Divider, + */
.rail-compact-nav {
  position: absolute;
  top: 0;
  left: 0;
  width: 45px;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
  opacity: 0;
  transform: translateX(6px);
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 130ms var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear 140ms;
}

.rail-compact-btn {
  width: 44px;
  height: 40px;
  border-radius: var(--radius-sm);
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-muted);
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.rail-compact-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-compact-btn:focus-visible {
  outline: 2px solid var(--color-ring);
  outline-offset: -2px;
}

.rail-compact-btn[aria-current='page'] {
  background: var(--surface-active);
  color: var(--color-fg);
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
  opacity: 1;
  transform: translateX(0);
  visibility: visible;
  pointer-events: auto;
  transition:
    opacity var(--dur-rail-fade) var(--ease-rail) 70ms,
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
  gap: 2px;
}

.nav-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: var(--radius-sm);
  color: var(--color-fg-muted);
  font-size: 13.5px;
  font-weight: 500;
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.nav-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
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
  font-size: 11px;
  color: var(--color-fg-subtle);
}

.nav-btn[aria-current='page'] .nav-count {
  color: var(--color-fg-muted);
}

/* Collapsible Playlists Section — Flat Text Tabs (No Glass) */
.rail-playlists {
  margin-top: 14px;
  padding-top: 12px;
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
    color var(--dur-fast) var(--ease-standard);
}

.rail-pl-collapse-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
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
  font-size: 12px;
  font-weight: 500;
  color: var(--color-fg-subtle);
  padding: 3px 6px;
  border-radius: 6px;
  white-space: nowrap;
  background: transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.rail-pl-tab:hover {
  color: var(--color-fg);
  background: var(--surface-hover);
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
}

.account-refresh-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--color-fg);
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
    color var(--dur-fast) var(--ease-standard);
}

.rail-pl-add-btn:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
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
    opacity var(--dur-fast) var(--ease-standard);
}

.rail-pl-body[data-expanded='false'] {
  grid-template-rows: 0fr;
  opacity: 0;
  pointer-events: none;
  transition:
    grid-template-rows 200ms var(--ease-emphasized-accel),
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
    opacity var(--dur-fast) var(--ease-standard);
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
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.rail-pl-create-action:hover {
  background: var(--color-muted-hover);
  color: var(--color-fg);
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
  gap: 2px;
}

.rail-pl-list.is-tab-entering {
  animation: tabListReveal var(--dur-medium) var(--ease-emphasized-decel);
}

@keyframes tabListReveal {
  from {
    opacity: 0;
    transform: translateY(3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.rail-pl-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  color: var(--color-fg-muted);
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.rail-pl-item:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.rail-pl-item[aria-current='page'] {
  background: var(--surface-active);
  color: var(--color-fg);
  font-weight: 600;
}

.rail-pl-thumb {
  width: 24px;
  height: 24px;
  border-radius: 5px;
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
  font-size: 11px;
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
    background-color var(--dur-fast) var(--ease-standard);
}

.account-card:hover {
  background: var(--surface-hover);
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
    opacity var(--dur-rail-fade) var(--ease-rail) 60ms,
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
    color var(--dur-fast) var(--ease-standard);
}

.rail-utility-btn:hover {
  background: var(--surface-hover);
  color: var(--utility-fg-hover);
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
  padding: 14px 11px calc(var(--dock-h) + 12px);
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
  transform: translateX(-6px);
  pointer-events: none;
  transition:
    opacity 130ms var(--ease-rail),
    max-width var(--dur-rail) var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail);
}

.left-rail.is-collapsed .rail-scroll-area {
  overflow: hidden;
  padding-right: 0;
}

.left-rail.is-collapsed .rail-expanded-content {
  opacity: 0;
  transform: translateX(-8px);
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 140ms var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear 150ms;
}

.left-rail.is-collapsed .rail-compact-nav {
  opacity: 1;
  transform: translateX(0);
  visibility: visible;
  pointer-events: auto;
  transition:
    opacity 180ms var(--ease-rail) 60ms,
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
  transform: translateX(-6px);
  pointer-events: none;
  transition:
    opacity 130ms var(--ease-rail),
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
</style>
