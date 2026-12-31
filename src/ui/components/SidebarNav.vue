<script setup lang="ts">
/**
 * 左侧毛玻璃导航轨（严格对齐演示页定稿与 BRIEF-1231 要求）：
 * 1. 无单独搜索页、无自定义音源入口（自定义音源只在设置里）
 * 2. 展开态：品牌标识 / 音乐库（首页、我的音乐、我喜欢的音乐）/ 可折叠歌单区（「自建歌单 | 收藏歌单」滑块切换 + 右侧 + 行内真新建）
 * 3. 收起态：顶部 logo、首页、音乐、分隔线、+（真新建歌单）；底部头像 → 一起听 → 听歌统计 → 设置 → 展开
 * 4. 底部固定顺序不重排：一起听 (0) → 听歌统计 (1) → 设置 (2) → 收起/展开 (3)，展开横排左到右、收起竖排上到下连续平滑移动
 * 5. 账号卡位于底部按钮上方，真实头像/用户名（无登录态用占位），点击打开各平台扫码登录弹窗
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  appStore,
  createLocalPlaylist,
  currentRoute,
  getPrimaryLoggedInAccount,
  navigate,
  openAccountQrModal,
  showToast,
  updateSettings,
} from '../state/appStore';
import { getPlatformLabel, getQrLoginPlatforms } from '../utils/format';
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

const tabCreatedRef = ref<HTMLButtonElement | null>(null);
const tabCollectedRef = ref<HTMLButtonElement | null>(null);
const sliderX = ref(2);
const sliderW = ref(56);

let syncTimer: number | null = null;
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

function syncTabSlider(): void {
  const btn = playlistTab.value === 'created' ? tabCreatedRef.value : tabCollectedRef.value;
  if (!btn) return;
  sliderX.value = btn.offsetLeft;
  sliderW.value = btn.offsetWidth;
}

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
    syncTabSlider();
    tabAnimating.value = true;
    tabAnimTimer = window.setTimeout(() => {
      tabAnimating.value = false;
    }, 300);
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
    syncTabSlider();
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

watch(collapsed, (isCollapsed) => {
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  if (!isCollapsed) {
    requestAnimationFrame(syncTabSlider);
    syncTimer = window.setTimeout(syncTabSlider, 300);
  }
});

watch(playlistTab, () => {
  void nextTick(syncTabSlider);
});

onMounted(() => {
  void nextTick(() => {
    requestAnimationFrame(syncTabSlider);
  });
  window.addEventListener('resize', syncTabSlider);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncTabSlider);
  if (syncTimer !== null) window.clearTimeout(syncTimer);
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
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="9" width="2.8" height="6" rx="1.4" fill="#A5B4FC" />
          <rect x="7.8" y="5" width="2.8" height="14" rx="1.4" fill="#F8FAFC" />
          <rect x="12.6" y="3" width="2.8" height="18" rx="1.4" fill="#22C55E" />
          <rect x="17.4" y="7" width="2.8" height="10" rx="1.4" fill="#F8FAFC" />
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

          <!-- 可折叠歌单区：「自建歌单 | 收藏歌单」切换 + 右侧 + 真新建 -->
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
                  <span
                    class="rail-pl-tab-slider"
                    aria-hidden="true"
                    :style="{
                      '--tab-x': `${sliderX}px`,
                      '--tab-w': `${sliderW}px`,
                    }"
                  />
                  <button
                    ref="tabCreatedRef"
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
                    ref="tabCollectedRef"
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

                <!-- 自建歌单列表 -->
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
                  <li v-if="!appStore.localPlaylists.length" class="rail-pl-empty">
                    暂无自建歌单，点右侧「+」新建
                  </li>
                </ul>

                <!-- 收藏歌单列表 -->
                <ul
                  v-else
                  class="rail-pl-list"
                  :class="{ 'is-tab-entering': tabAnimating }"
                >
                  <li
                    v-for="fav in appStore.favoritePlaylists"
                    :key="`${fav.platform}_${fav.id}`"
                  >
                    <button
                      type="button"
                      class="rail-pl-item"
                      :title="`${fav.title} · ${getPlatformLabel(fav.platform)}`"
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
                  <li v-if="!appStore.favoritePlaylists.length" class="rail-pl-empty">
                    暂无收藏歌单，在歌单页点收藏后显示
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
              :class="{ 'is-offline': loggedInAccountsCount === 0 }"
              aria-hidden="true"
            />
            <span class="ellipsis">{{ accountSubtitle }}</span>
          </div>
        </div>
      </button>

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
          :title="appStore.together.connected ? `一起听 · 房间 ${appStore.together.room}` : '一起听'"
          aria-label="一起听"
          @click="navigate({ name: 'together' })"
        >
          <Icons name="together" :size="16" />
          <span v-if="appStore.together.connected" class="utility-live-dot" aria-hidden="true" />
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
  background: var(--glass-surface-panel);
  backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-panel)) saturate(var(--glass-saturate));
  border-right: 1px solid var(--glass-edge);
  box-shadow: var(--shadow-panel);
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
  border-bottom: 1px solid var(--glass-edge);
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
  border-radius: 11px;
  background: linear-gradient(135deg, var(--color-secondary), var(--color-primary));
  border: 1px solid var(--glass-edge-strong);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
  box-shadow: var(--glass-inset-top), 0 6px 18px rgba(67, 56, 202, 0.36);
  transition: transform var(--dur-fast) var(--ease-standard), filter var(--dur-fast) var(--ease-standard);
}

.brand-logo:hover {
  filter: brightness(1.08);
  transform: scale(1.03);
}

.brand-logo:active {
  transform: scale(0.95);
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
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 0.02em;
  line-height: 1.15;
  color: var(--color-fg);
  display: flex;
  align-items: center;
  gap: 6px;
}

.brand-tag {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--color-secondary-soft);
  color: var(--color-fg);
  border: 1px solid var(--glass-edge-strong);
}

.brand-sub {
  font-size: 11px;
  color: var(--color-fg-muted);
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
  transform: translateX(6px) scale(0.95);
  visibility: hidden;
  pointer-events: none;
  transition:
    opacity 130ms var(--ease-rail),
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear 140ms;
}

.rail-compact-btn {
  width: 44px;
  height: 42px;
  border-radius: 11px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-muted);
  border: 1px solid transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    box-shadow var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-compact-btn:hover {
  background: var(--glass-surface-row-hover);
  border-color: var(--glass-edge);
  color: var(--color-fg);
}

.rail-compact-btn:active {
  transform: scale(0.93);
}

.rail-compact-btn:focus-visible {
  outline: 2px solid var(--color-ring);
  outline-offset: -2px;
}

.rail-compact-btn[aria-current='page'] {
  background: var(--glass-surface-row-active);
  border-color: var(--glass-edge-strong);
  box-shadow: var(--glass-inset-soft), 0 4px 14px rgba(4, 4, 18, 0.18);
  color: var(--color-fg);
}

.left-rail.is-light .rail-compact-btn[aria-current='page'] {
  color: #1E1B4B;
}

.rail-compact-divider {
  width: 28px;
  height: 1px;
  background: var(--glass-edge);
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
  letter-spacing: 0.06em;
  color: var(--color-fg-subtle);
  padding: 4px 10px 6px;
  text-transform: uppercase;
}

.nav-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 9px 11px;
  border-radius: var(--radius-sm);
  color: var(--color-fg-muted);
  font-size: 13.5px;
  font-weight: 500;
  text-align: left;
  border: 1px solid transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard),
    box-shadow var(--dur-fast) var(--ease-standard);
}

.nav-btn:hover {
  background: var(--glass-surface-row-hover);
  border-color: var(--glass-edge);
  color: var(--color-fg);
  transform: translateX(2px);
}

.nav-btn:active:not(:disabled) {
  transform: scale(0.975);
}

.nav-btn[aria-current='page'] {
  background: var(--glass-surface-row-active);
  color: var(--color-fg);
  border-color: var(--glass-edge-strong);
  box-shadow: var(--glass-inset-soft), 0 4px 14px rgba(4, 4, 18, 0.14);
  font-weight: 600;
}

.left-rail.is-light .nav-btn[aria-current='page'] {
  color: #1E1B4B;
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
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background: var(--glass-surface-control);
  color: var(--color-fg-muted);
}

.nav-btn[aria-current='page'] .nav-count {
  background: var(--color-secondary);
  color: #F8FAFC;
}

/* Collapsible Playlists Section */
.rail-playlists {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--glass-edge);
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
  background: var(--glass-surface-row-hover);
  color: var(--color-fg);
}

.rail-pl-collapse-btn :deep(svg) {
  transition: transform var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-collapse-btn[aria-expanded='false'] :deep(svg) {
  transform: rotate(-90deg);
}

.rail-pl-tabs {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 7px;
  background: var(--glass-surface-row-hover);
  border: 1px solid var(--glass-edge);
  min-width: 0;
}

.rail-pl-tab-slider {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 0;
  border-radius: 5px;
  background: var(--glass-surface-row-active);
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--glass-inset-soft);
  pointer-events: none;
  z-index: 0;
  transform: translateX(var(--tab-x, 2px));
  width: var(--tab-w, 56px);
  transition:
    transform var(--dur-medium) var(--ease-emphasized-decel),
    width var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-tab-slider::after {
  content: "";
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: -1px;
  height: 2px;
  border-radius: 99px;
  background: var(--accent);
}

.rail-pl-tab {
  position: relative;
  z-index: 1;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--color-fg-subtle);
  padding: 2px 5px;
  border-radius: 5px;
  white-space: nowrap;
  transition: color var(--dur-fast) var(--ease-standard);
}

.rail-pl-tab:hover {
  color: var(--color-fg);
}

.rail-pl-tab[aria-selected='true'] {
  color: var(--color-fg);
  font-weight: 700;
}

.left-rail.is-light .rail-pl-tab[aria-selected='true'] {
  color: #1E1B4B;
}

.rail-pl-divider {
  position: relative;
  z-index: 1;
  font-size: 10px;
  color: var(--color-fg-subtle);
  opacity: 0.42;
  user-select: none;
  pointer-events: none;
}

.rail-pl-add-btn {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-muted);
  flex-shrink: 0;
  border: 1px solid transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard);
}

.rail-pl-add-btn:hover {
  background: var(--glass-surface-row-hover);
  border-color: var(--glass-edge);
  color: var(--accent);
}

.rail-pl-add-btn :deep(svg) {
  transition: transform var(--dur-medium) var(--ease-emphasized-decel);
}

.rail-pl-add-btn.is-open {
  background: var(--glass-surface-row-active);
  border-color: var(--glass-edge-strong);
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
    grid-template-rows 220ms var(--ease-emphasized-accel),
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
  border: 1px solid var(--color-secondary);
  background: var(--glass-surface-card-strong);
  color: var(--color-fg);
  font-size: 12px;
  outline: none;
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
  background: var(--glass-surface-control);
  transition: filter var(--dur-fast) var(--ease-standard), transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-create-action.is-confirm {
  background: var(--accent);
  color: var(--accent-contrast);
}

.rail-pl-create-action:hover {
  filter: brightness(1.08);
}

.rail-pl-list {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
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
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  color: var(--color-fg-muted);
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-pl-item:hover {
  background: var(--glass-surface-row-hover);
  border-color: var(--glass-edge);
  color: var(--color-fg);
  transform: translateX(2px);
}

.rail-pl-item[aria-current='page'] {
  background: var(--glass-surface-row-active);
  border-color: var(--glass-edge-strong);
  box-shadow: var(--glass-inset-soft), 0 4px 12px rgba(4, 4, 18, 0.14);
  color: var(--color-fg);
  font-weight: 600;
}

.left-rail.is-light .rail-pl-item[aria-current='page'] {
  color: #1E1B4B;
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

/* Bottom Area: Account Card + Fixed 4-Button Utility Bar */
.rail-bottom {
  flex-shrink: 0;
  padding-top: 10px;
  margin-top: 8px;
  border-top: 1px solid var(--glass-edge);
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: gap var(--dur-rail) var(--ease-rail), padding-top var(--dur-rail) var(--ease-rail);
}

.account-card {
  width: 100%;
  height: 56px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-card);
  backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge);
  box-shadow: var(--shadow-card);
  text-align: left;
  overflow: hidden;
  transition:
    height var(--dur-rail) var(--ease-rail),
    padding var(--dur-rail) var(--ease-rail),
    gap var(--dur-rail) var(--ease-rail),
    border-radius var(--dur-rail) var(--ease-rail),
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.account-card:hover {
  border-color: var(--glass-edge-strong);
  background: var(--glass-surface-card-strong);
  transform: translateY(-1px);
}

.account-card:active {
  transform: scale(0.975);
}

.account-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: linear-gradient(135deg, #3730A3 0%, #4F46E5 52%, #15803D 100%);
  color: #FFFFFF;
  font-size: 15px;
  font-weight: 800;
  border: 1.5px solid rgba(255, 255, 255, 0.24);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 4px 12px rgba(4, 6, 20, 0.28);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  overflow: hidden;
}

.account-avatar.is-guest {
  background: linear-gradient(135deg, var(--color-muted), var(--color-primary));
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
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
}

.status-dot.is-offline {
  background: var(--color-fg-subtle);
}

/* Fixed 4-Icon Utility Bar: [0: 一起听, 1: 听歌统计, 2: 设置, 3: 收起/展开] */
.rail-utility-bar {
  position: relative;
  width: 100%;
  height: 46px;
  border-radius: 11px;
  background: var(--glass-surface-utility);
  backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge);
  box-shadow: var(--glass-inset-soft), 0 6px 18px rgba(3, 4, 16, 0.24);
  overflow: hidden;
  transition:
    height var(--dur-rail) var(--ease-rail),
    border-radius var(--dur-rail) var(--ease-rail),
    background-color var(--dur-rail) var(--ease-rail),
    border-color var(--dur-rail) var(--ease-rail);
}

.rail-utility-indicator {
  position: absolute;
  top: 5px;
  left: 5px;
  width: calc((100% - 22px) / 4);
  height: 34px;
  border-radius: 7px;
  background: var(--utility-indicator-bg);
  border: 1px solid var(--utility-indicator-border);
  box-shadow: var(--glass-inset-soft);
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

.rail-utility-indicator::after {
  content: "";
  position: absolute;
  left: 28%;
  right: 28%;
  bottom: 2px;
  height: 2px;
  border-radius: 99px;
  background: var(--utility-fg-active);
}

.rail-utility-btn {
  position: absolute;
  top: 5px;
  left: calc(5px + var(--u-idx, 0) * ((100% - 22px) / 4 + 4px));
  width: calc((100% - 22px) / 4);
  height: 34px;
  z-index: 1;
  border-radius: 7px;
  display: inline-grid;
  place-items: center;
  color: var(--utility-fg);
  border: 1px solid transparent;
  transition:
    top var(--dur-rail) var(--ease-rail),
    left var(--dur-rail) var(--ease-rail),
    width var(--dur-rail) var(--ease-rail),
    height var(--dur-rail) var(--ease-rail),
    border-radius var(--dur-rail) var(--ease-rail),
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.rail-utility-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--utility-fg-hover);
  transform: translateY(-1px);
}

.rail-utility-btn:active {
  transform: translateY(0) scale(0.93);
}

.rail-utility-btn[aria-current='page'] {
  color: var(--utility-fg-active);
}

.rail-utility-btn:focus-visible {
  outline: 2px solid #FFFFFF;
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
  box-shadow: 0 0 0 2px rgba(8, 9, 26, 0.72);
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
  transform: translateX(0) scale(1);
  visibility: visible;
  pointer-events: auto;
  transition:
    opacity 200ms var(--ease-rail) 70ms,
    transform var(--dur-rail) var(--ease-rail),
    visibility 0s linear 0s;
}

.left-rail.is-collapsed .rail-bottom {
  gap: 10px;
}

.left-rail.is-collapsed .account-card {
  height: 44px;
  padding: 3px 3.5px;
  gap: 0;
  border-radius: 12px;
}

.left-rail.is-collapsed .account-card:hover {
  transform: none;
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
  height: 172px;
  border-radius: 12px;
}

.left-rail.is-collapsed .rail-utility-indicator {
  opacity: 0;
}

.left-rail.is-collapsed .rail-utility-btn {
  top: calc(4px + var(--u-idx, 0) * 42px);
  left: 3px;
  width: calc(100% - 6px);
  height: 36px;
  border-radius: 9px;
}

.left-rail.is-collapsed .rail-utility-btn:hover {
  transform: none;
}

.left-rail.is-collapsed .rail-utility-btn[aria-current='page'] {
  background: var(--utility-indicator-bg);
  border-color: var(--utility-indicator-border);
  box-shadow: var(--glass-inset-soft);
  color: var(--utility-fg-active);
}

@media (prefers-reduced-motion: reduce) {
  .nav-btn:hover,
  .rail-pl-item:hover,
  .rail-utility-btn:hover,
  .account-card:hover {
    transform: none !important;
  }
}
</style>
