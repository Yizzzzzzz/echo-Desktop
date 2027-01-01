<script setup lang="ts">
/**
 * 设置页（参考 NeriPlayer 分组卡片与平滑过渡动画，保持纯色背景与平按钮无玻璃）：
 * - 顶部快速分组导航胶囊 + 设置搜索过滤
 * - 可平滑折叠/展开的分组卡片（第三方平台账号、自定义音源、外观与主题、播放与歌词、首页栏目排序、数据与运行环境）
 * - 保留所有既有功能，尊重 reduced-motion
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { checkUpdate, currentVersion, type PcUpdate } from '../../core/updates';
import type { HomeGroup, PlatformId, SourceScript } from '../../core';
import {
  appStore,
  clearSearchHistory,
  clearXimalayaResumes,
  currentRoute,
  GLASS_THEMES,
  handleDeleteSources,
  handleImportSource,
  handleProbeSources,
  handleRestoreDefaultSources,
  handleToggleSource,
  logoutPlatformAccount,
  openAccountQrModal,
  refreshAccounts,
  refreshAllLoggedInProfiles,
  refreshPlatformAccountProfile,
  refreshSources,
  resetHomeSectionOrder,
  savePlatformAccount,
  showToast,
  THEME_PRESETS,
  updateHomeSectionOrder,
  updateSettings,
  type AudioQualityPref,
  type ColorModePref,
} from '../state/appStore';
import {
  formatProbeInfo,
  formatSourceOrigin,
  getPlatformColor,
  getPlatformLabel,
  getQrLoginPlatforms,
  isTauriRuntime,
  toChineseError,
} from '../utils/format';
import Icons from '../components/Icons.vue';

type SettingGroupId = 'accounts' | 'sources' | 'appearance' | 'playback' | 'home-order' | 'system';

const searchQuery = ref('');

// 分组折叠状态（默认全部展开，搜索时自动展开命中组，点击卡片头部可平滑收起/展开）
const expandedGroups = reactive<Record<SettingGroupId, boolean>>({
  accounts: true,
  sources: true,
  appearance: true,
  playback: true,
  'home-order': false,
  system: true,
});

const SETTING_GROUPS: { id: SettingGroupId; label: string; icon: string }[] = [
  { id: 'accounts', label: '平台账号', icon: 'user' },
  { id: 'sources', label: '自定义音源', icon: 'sliders' },
  { id: 'appearance', label: '外观主题', icon: 'palette' },
  { id: 'playback', label: '播放与歌词', icon: 'waveform' },
  { id: 'home-order', label: '首页排序', icon: 'sort' },
  { id: 'system', label: '数据与环境', icon: 'settings' },
];

// 账号 Cookie 粘贴弹窗
const cookieModalPlatform = ref<PlatformId | null>(null);
const cookieDraft = ref('');
const nicknameDraft = ref('');

// 自定义音源弹窗与多选状态
const importMode = ref<'paste' | 'url' | 'batch' | null>(null);
const importInput = ref('');
const importBusy = ref(false);
const importFeedback = ref('');
const inspectingSource = ref<SourceScript | null>(null);

const sourceSelecting = ref(false);
const selectedSourceIds = ref<Set<string>>(new Set());
const avatarFailedMap = reactive<Record<string, boolean>>({});
const activeOrderGroup = ref<HomeGroup>('major');

const HOME_ORDER_GROUPS: { id: HomeGroup; label: string }[] = [
  { id: 'major', label: '国内首页主栏目' },
  { id: 'radar', label: '私人雷达分组' },
  { id: 'trending', label: '热力与榜单标签' },
  { id: 'recommended', label: '推荐歌单标签' },
  { id: 'international', label: '国际首页主栏目' },
  { id: 'feed', label: '国际推荐流类型' },
];

const HOME_SECTION_LABELS: Record<string, string> = {
  continue: '继续播放',
  radar: '私人雷达与每日推荐',
  trending: '热力与榜单',
  recommended: '推荐歌单',
  bilibili: 'Bilibili 音乐榜与热门',
  personal_radar: '私人雷达',
  radar_playlists: '雷达歌单',
  daily_recommend: '每日推荐',
  private_fm: '私人 FM',
  top_soaring: '热力飙升',
  personalized_new_songs: '推荐新歌',
  top_hot: '热歌榜',
  top_new: '新歌榜',
  personalized: '为你推荐',
  daily_resource: '每日推荐歌单',
  high_quality: '精品歌单',
  hot_playlists: '热门歌单',
  acg_playlists: 'ACG 歌单',
  spotlight: '国际精选焦点',
  feed: 'YouTube 推荐栏目流',
  track: '单曲',
  playlist: '歌单',
  album: '专辑',
  artist: '歌手 / 艺人',
};

const currentOrderItems = computed(() => appStore.homeOrders[activeOrderGroup.value] ?? []);

function toggleGroup(id: SettingGroupId): void {
  expandedGroups[id] = !expandedGroups[id];
}

function isGroupExpanded(id: SettingGroupId): boolean {
  if (searchQuery.value.trim()) return true;
  return expandedGroups[id];
}

async function jumpToGroup(id: SettingGroupId): Promise<void> {
  expandedGroups[id] = true;
  await nextTick();
  document.getElementById(`settings-${id}`)?.scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
}

function moveHomeSection(index: number, delta: -1 | 1): void {
  const list = [...currentOrderItems.value];
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= list.length) return;
  const [moved] = list.splice(index, 1);
  list.splice(nextIndex, 0, moved);
  updateHomeSectionOrder(activeOrderGroup.value, list);
}

watch(
  () => appStore.accounts,
  () => {
    for (const k of Object.keys(avatarFailedMap)) {
      avatarFailedMap[k] = false;
    }
  },
  { deep: true },
);

const qrPlatforms = computed(() => getQrLoginPlatforms());
const tauriEnv = computed(() => isTauriRuntime());
const closeOptions = [
  { id: 'exit', label: '直接退出' },
  { id: 'tray', label: '最小化到托盘' },
  { id: 'ask', label: '每次询问' },
] as const;
const checking = ref(false);
const updateStatus = ref('');
const available = ref<PcUpdate | null>(null);

async function checkVersion() {
  checking.value = true;
  available.value = null;
  updateStatus.value = '检查中…';
  try {
    available.value = await checkUpdate();
    updateStatus.value = available.value ? `发现新版 ${available.value.version}` : '已是最新版本';
  } catch (error) {
    updateStatus.value = `检查失败：${error instanceof Error ? error.message : error}`;
  } finally {
    checking.value = false;
  }
}

async function downloadUpdate(url: string) {
  try {
    if (tauriEnv.value) await invoke('open_update', { url });
    else window.open(url, '_blank', 'noopener,noreferrer');
  } catch (error) {
    showToast(`打开下载链接失败：${error}`, 'error');
  }
}

const enabledSourcesCount = computed(() => appStore.sources.filter((s) => s.enabled).length);
const loggedInCount = computed(
  () => qrPlatforms.value.filter((p) => Boolean(appStore.accounts[p.id]?.cookie)).length,
);

const colorModes: { id: ColorModePref; label: string }[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

const qualityOptions: { id: AudioQualityPref; label: string; desc: string }[] = [
  { id: 'standard', label: '标准', desc: '128kbps · 省流量与快速缓冲' },
  { id: 'high', label: '较高', desc: '320kbps · 平衡音质与速度' },
  { id: 'very-high', label: '极高', desc: '优先高码率音频' },
  { id: 'lossless', label: '无损', desc: 'FLAC · 需对应平台或音源支持' },
];

function matchesSection(keywords: string[]): boolean {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return true;
  return keywords.some((k) => k.toLowerCase().includes(q) || q.includes(k.toLowerCase()));
}

function openCookieModal(platform: PlatformId): void {
  const existing = appStore.accounts[platform];
  cookieModalPlatform.value = platform;
  cookieDraft.value = '';
  nicknameDraft.value = existing?.nickname ?? '';
}

function submitCookieModal(): void {
  const platform = cookieModalPlatform.value;
  if (!platform) return;
  const cookie = cookieDraft.value.trim();
  if (!cookie) {
    showToast('请输入有效的 Cookie 内容', 'error');
    return;
  }
  try {
    savePlatformAccount({
      platform,
      cookie,
      nickname: nicknameDraft.value.trim() || undefined,
    });
    showToast(`已保存${getPlatformLabel(platform)} Cookie`, 'success');
    cookieModalPlatform.value = null;
  } catch {
    // 已由 savePlatformAccount 显示中文错误
  }
}

function confirmLogout(platform: PlatformId): void {
  if (window.confirm(`确定要退出${getPlatformLabel(platform)}账号并清除本地凭据吗？`)) {
    logoutPlatformAccount(platform);
  }
}

/* ==================== 自定义音源交互 ==================== */

function openImportModal(mode: 'paste' | 'url' | 'batch'): void {
  importMode.value = mode;
  importInput.value = '';
  importFeedback.value = '';
}

async function submitImportSource(): Promise<void> {
  const raw = importInput.value.trim();
  if (!raw) {
    importFeedback.value = '请输入脚本内容或链接';
    return;
  }
  importBusy.value = true;
  importFeedback.value = '';

  try {
    if (importMode.value === 'batch') {
      const urls = Array.from(
        new Set(
          raw
            .split(/[\s,，]+/)
            .map((s) => s.trim())
            .filter((s) => /^https?:\/\//i.test(s)),
        ),
      );
      if (!urls.length) {
        importFeedback.value = '未识别到有效的 http:// 或 https:// 链接';
        return;
      }
      let okCount = 0;
      const errors: string[] = [];
      for (const u of urls) {
        try {
          await handleImportSource(u);
          okCount += 1;
        } catch (err) {
          errors.push(`${u}：${toChineseError(err)}`);
        }
      }
      if (errors.length === 0) {
        showToast(`批量导入完成：成功 ${okCount} 个音源`, 'success');
        importMode.value = null;
      } else {
        importFeedback.value = `成功 ${okCount} / ${urls.length} 个，失败 ${errors.length} 个：${errors[0]}`;
        showToast(`批量导入部分失败（成功 ${okCount} / ${urls.length}）`, 'error');
      }
      return;
    }

    if (importMode.value === 'url' && !/^https?:\/\//i.test(raw)) {
      importFeedback.value = '请输入以 http:// 或 https:// 开头的脚本链接';
      return;
    }

    await handleImportSource(raw);
    importMode.value = null;
  } catch (err) {
    importFeedback.value = `导入失败：${toChineseError(err)}`;
  } finally {
    importBusy.value = false;
  }
}

function confirmRestoreDefaults(): void {
  if (
    appStore.sources.length === 0 ||
    window.confirm(
      '将从默认源仓库动态获取目录并恢复缺失的默认音源（含新增文件夹），不会删除你已导入的其他音源。是否继续？',
    )
  ) {
    void handleRestoreDefaultSources();
  }
}

function toggleSelectSource(id: string): void {
  const next = new Set(selectedSourceIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedSourceIds.value = next;
}

function toggleSelectAllSources(): void {
  if (selectedSourceIds.value.size === appStore.sources.length) {
    selectedSourceIds.value = new Set();
  } else {
    selectedSourceIds.value = new Set(appStore.sources.map((s) => s.id));
  }
}

function confirmDeleteSelectedSources(): void {
  const ids = [...selectedSourceIds.value];
  if (!ids.length) return;
  if (
    window.confirm(
      `确定删除选中的 ${ids.length} 个自定义音源吗？默认音源可通过「恢复默认音源」重新获取，非默认音源删除后需重新导入。`,
    )
  ) {
    handleDeleteSources(ids);
    selectedSourceIds.value = new Set();
    sourceSelecting.value = false;
  }
}

function confirmDeleteSingleSource(src: SourceScript): void {
  if (window.confirm(`确定要删除音源「${src.name}」吗？`)) {
    handleDeleteSources([src.id]);
  }
}

function exportLocalPlaylistsBackup(): void {
  try {
    const payload = {
      exportedAt: new Date().toISOString(),
      likedTracks: appStore.likedTracks,
      localPlaylists: appStore.localPlaylists,
      favoritePlaylists: appStore.favoritePlaylists,
      pinnedPlaylists: appStore.pinnedPlaylists,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `echo-pc-playlists-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出本地歌单备份文件', 'success');
  } catch (err) {
    showToast(`导出失败：${toChineseError(err)}`, 'error');
  }
}

async function scrollToRequestedSection(): Promise<void> {
  const r = currentRoute();
  if (r.name === 'settings' && r.section) {
    const sec = r.section as SettingGroupId;
    if (sec in expandedGroups) {
      expandedGroups[sec] = true;
    }
    await nextTick();
    document.getElementById(`settings-${r.section}`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }
}

watch(() => currentRoute(), () => void scrollToRequestedSection());

onMounted(() => {
  refreshAccounts();
  refreshSources();
  void scrollToRequestedSection();
});
</script>

<template>
  <div class="settings-page">
    <header class="settings-head">
      <div>
        <h1>设置</h1>
      </div>
      <div class="settings-search">
        <Icons name="search" :size="15" />
        <input
          v-model="searchQuery"
          type="text"
          class="settings-search-input"
          placeholder="搜索设置项（如 音源、扫码、主题）…"
        />
        <button v-if="searchQuery" type="button" class="btn-icon" @click="searchQuery = ''">
          <Icons name="x" :size="13" />
        </button>
      </div>
    </header>

    <!-- 分组快捷定位条（NeriPlayer 风格胶囊导航） -->
    <nav class="settings-nav-pills" aria-label="设置分组快捷跳转">
      <button
        v-for="g in SETTING_GROUPS"
        :key="g.id"
        type="button"
        class="settings-nav-pill"
        @click="jumpToGroup(g.id)"
      >
        <Icons :name="g.icon" :size="14" />
        <span>{{ g.label }}</span>
      </button>
    </nav>

    <!-- 1. 第三方平台账号 -->
    <section
      v-if="matchesSection(['账号', '登录', '扫码', 'Cookie', 'QQ', '酷狗', '网易云', 'B站', '哔哩哔哩', '喜马拉雅'])"
      id="settings-accounts"
      class="card group-card"
      style="--stagger: 0"
    >
      <button
        type="button"
        class="group-header"
        :aria-expanded="isGroupExpanded('accounts')"
        @click="toggleGroup('accounts')"
      >
        <span class="group-icon-badge">
          <Icons name="user" :size="17" />
        </span>
        <div class="group-header-text">
          <h2>第三方平台登录</h2>
          <p class="section-desc">
            已连接 {{ loggedInCount }} / {{ qrPlatforms.length }} 个平台
          </p>
        </div>
        <span class="group-chevron" :class="{ rotated: !isGroupExpanded('accounts') }">
          <Icons name="chevron-down" :size="16" />
        </span>
      </button>

      <div class="group-collapse" :data-expanded="isGroupExpanded('accounts')">
        <div class="group-collapse-inner">
          <div class="group-body">
            <div class="group-sub-ops">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="appStore.refreshingProfiles"
                @click="refreshAllLoggedInProfiles()"
              >
                <Icons name="refresh" :size="14" :class="{ spin: appStore.refreshingProfiles }" />
                {{ appStore.refreshingProfiles ? '刷新中…' : '刷新全部资料' }}
              </button>
              <button type="button" class="btn btn-ghost btn-sm" @click="refreshAccounts">
                重新读取
              </button>
            </div>

            <div class="accounts-grid">
              <div v-for="p in qrPlatforms" :key="p.id" class="account-tile card-subtle">
                <div class="acc-top">
                  <div class="acc-avatar" :style="{ borderColor: getPlatformColor(p.id) }">
                    <img
                      v-if="appStore.accounts[p.id]?.avatar && !avatarFailedMap[p.id]"
                      :src="appStore.accounts[p.id]?.avatar"
                      :alt="appStore.accounts[p.id]?.nickname || p.label"
                      class="acc-avatar-img"
                      referrerpolicy="no-referrer"
                      @error="avatarFailedMap[p.id] = true"
                    />
                    <span v-else-if="appStore.accounts[p.id]?.cookie">
                      {{ (appStore.accounts[p.id]?.nickname || p.label).slice(0, 1).toUpperCase() }}
                    </span>
                    <span v-else class="acc-dot" :style="{ background: getPlatformColor(p.id) }" />
                  </div>
                  <div class="acc-info">
                    <div class="acc-name">{{ p.label }}</div>
                    <div class="acc-status">
                      <template v-if="appStore.accounts[p.id]?.cookie">
                        <span class="badge badge-success">已登录</span>
                        <span class="acc-nick ellipsis">
                          {{ appStore.accounts[p.id]?.nickname || '已保存凭据' }}
                        </span>
                      </template>
                      <span v-else class="muted">未登录</span>
                    </div>
                    <div v-if="appStore.accountProfileErrors[p.id]" class="acc-profile-err">
                      资料异常：{{ appStore.accountProfileErrors[p.id] }}
                    </div>
                  </div>
                </div>

                <div class="acc-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    @click="openAccountQrModal(p.id, { forceRescan: Boolean(appStore.accounts[p.id]?.cookie) })"
                  >
                    <Icons name="qr" :size="14" />
                    {{ appStore.accounts[p.id]?.cookie ? '重新扫码' : '扫码登录' }}
                  </button>
                  <button
                    v-if="appStore.accounts[p.id]?.cookie"
                    type="button"
                    class="btn btn-outline btn-sm"
                    :disabled="Boolean(appStore.refreshingPlatformProfile[p.id])"
                    @click="refreshPlatformAccountProfile(p.id)"
                  >
                    <Icons
                      name="refresh"
                      :size="13"
                      :class="{ spin: Boolean(appStore.refreshingPlatformProfile[p.id]) }"
                    />
                    刷新资料
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" @click="openCookieModal(p.id)">
                    粘贴 Cookie
                  </button>
                  <button
                    v-if="appStore.accounts[p.id]?.cookie"
                    type="button"
                    class="btn btn-danger btn-sm"
                    @click="confirmLogout(p.id)"
                  >
                    退出
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 2. 自定义音源 -->
    <section
      v-if="matchesSection(['自定义音源', '音源', '脚本', 'LX', '探活', '默认音源', 'GD', '兜底'])"
      id="settings-sources"
      class="card group-card"
      style="--stagger: 1"
    >
      <button
        type="button"
        class="group-header"
        :aria-expanded="isGroupExpanded('sources')"
        @click="toggleGroup('sources')"
      >
        <span class="group-icon-badge">
          <Icons name="sliders" :size="17" />
        </span>
        <div class="group-header-text">
          <h2>自定义音源</h2>
          <p class="section-desc">
            已启用 {{ enabledSourcesCount }} / 共 {{ appStore.sources.length }} 个音源 · 请仅导入可信的 LX 脚本
          </p>
        </div>
        <span class="group-chevron" :class="{ rotated: !isGroupExpanded('sources') }">
          <Icons name="chevron-down" :size="16" />
        </span>
      </button>

      <div class="group-collapse" :data-expanded="isGroupExpanded('sources')">
        <div class="group-collapse-inner">
          <div class="group-body">
            <div v-if="sourceSelecting" class="source-toolbar select-mode">
              <span class="select-count">
                已选 {{ selectedSourceIds.size }} / {{ appStore.sources.length }} 个音源
              </span>
              <div class="toolbar-btns">
                <button type="button" class="btn btn-outline btn-sm" @click="toggleSelectAllSources">
                  {{ selectedSourceIds.size === appStore.sources.length ? '取消全选' : '全选' }}
                </button>
                <button
                  type="button"
                  class="btn btn-danger btn-sm"
                  :disabled="!selectedSourceIds.size"
                  @click="confirmDeleteSelectedSources"
                >
                  删除所选 ({{ selectedSourceIds.size }})
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  @click="
                    sourceSelecting = false;
                    selectedSourceIds = new Set();
                  "
                >
                  完成
                </button>
              </div>
            </div>

            <div v-else class="source-toolbar">
              <button type="button" class="btn btn-tonal btn-sm" @click="openImportModal('paste')">
                <Icons name="code" :size="15" />
                粘贴脚本
              </button>
              <button type="button" class="btn btn-tonal btn-sm" @click="openImportModal('url')">
                <Icons name="plus" :size="15" />
                链接导入
              </button>
              <button type="button" class="btn btn-outline btn-sm" @click="openImportModal('batch')">
                批量导入链接
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="appStore.sourcesProbing || !appStore.sources.length"
                @click="handleProbeSources"
              >
                <Icons name="refresh" :size="14" :class="{ spin: appStore.sourcesProbing }" />
                {{ appStore.sourcesProbing ? '探活中…' : '一键探活' }}
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="appStore.sourcesBusy"
                @click="confirmRestoreDefaults"
              >
                {{ appStore.sourcesBusy ? '恢复中…' : '恢复默认音源' }}
              </button>
              <button
                v-if="appStore.sources.length"
                type="button"
                class="btn btn-ghost btn-sm"
                @click="
                  sourceSelecting = true;
                  selectedSourceIds = new Set();
                "
              >
                多选删除
              </button>
            </div>

            <p v-if="appStore.sourcesNotice" class="source-notice">
              {{ appStore.sourcesNotice }}
            </p>

            <div class="gd-banner card-subtle">
              <div>
                <strong>GD 音乐台</strong>
                <p class="section-desc">
                  其他音源无法播放时自动尝试。
                </p>
              </div>
              <span class="badge badge-accent">内置兜底</span>
            </div>

            <div v-if="appStore.sources.length" class="sources-list">
              <div
                v-for="(src, idx) in appStore.sources"
                :key="src.id"
                class="source-row card-subtle"
              >
                <input
                  v-if="sourceSelecting"
                  type="checkbox"
                  :checked="selectedSourceIds.has(src.id)"
                  @change="toggleSelectSource(src.id)"
                />
                <span v-else class="source-idx">#{{ idx + 1 }}</span>

                <div class="source-main">
                  <div class="source-name-row">
                    <strong class="ellipsis">{{ src.name }}</strong>
                    <span class="badge">{{ formatSourceOrigin(src.origin) }}</span>
                    <span
                      v-if="src.probe !== undefined"
                      class="badge"
                      :class="
                        formatProbeInfo(src.probe).status === 'ok'
                          ? 'badge-success'
                          : formatProbeInfo(src.probe).status === 'timeout'
                            ? 'badge-warning'
                            : formatProbeInfo(src.probe).status === 'fail'
                              ? 'badge-danger'
                              : ''
                      "
                    >
                      {{ formatProbeInfo(src.probe).label }}
                    </span>
                  </div>
                  <div class="source-id ellipsis">{{ src.id }}</div>
                </div>

                <div class="source-ops">
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    @click="inspectingSource = src"
                  >
                    查看详情
                  </button>
                  <button
                    type="button"
                    class="switch"
                    :class="{ checked: src.enabled }"
                    :title="src.enabled ? '停用该音源' : '启用该音源'"
                    @click="handleToggleSource(src.id, !src.enabled)"
                  >
                    <span class="switch-thumb" />
                  </button>
                  <button
                    type="button"
                    class="btn-icon"
                    title="删除音源"
                    @click="confirmDeleteSingleSource(src)"
                  >
                    <Icons name="trash" :size="15" />
                  </button>
                </div>
              </div>
            </div>

            <div v-else class="empty-sources card-subtle">
              <p>暂无自定义音源</p>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="appStore.sourcesBusy"
                @click="confirmRestoreDefaults"
              >
                恢复默认音源
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 3. 外观与主题 -->
    <section
      v-if="matchesSection(['主题', '跟随系统', '外观', '午夜', 'OLED', '深色', '浅色', '封面取色', '强调色', '情绪进度条', '高潮', '动效', '减少动态'])"
      id="settings-appearance"
      class="card group-card"
      style="--stagger: 2"
    >
      <button
        type="button"
        class="group-header"
        :aria-expanded="isGroupExpanded('appearance')"
        @click="toggleGroup('appearance')"
      >
        <span class="group-icon-badge">
          <Icons name="palette" :size="17" />
        </span>
        <div class="group-header-text">
          <h2>外观与主题</h2>
        </div>
        <span class="group-chevron" :class="{ rotated: !isGroupExpanded('appearance') }">
          <Icons name="chevron-down" :size="16" />
        </span>
      </button>

      <div class="group-collapse" :data-expanded="isGroupExpanded('appearance')">
        <div class="group-collapse-inner">
          <div class="group-body">
            <div class="glass-theme-block">
              <div class="setting-label">桌面主题</div>
              <div class="theme-cards">
                <button
                  v-for="t in GLASS_THEMES"
                  :key="t.id"
                  type="button"
                  class="theme-card-btn"
                  :aria-pressed="appStore.settings.glassTheme === t.id && appStore.settings.colorMode !== 'system'"
                  @click="updateSettings('glassTheme', t.id)"
                >
                  <div class="theme-swatches">
                    <span v-for="(sw, idx) in t.swatches" :key="idx" :style="{ background: sw }" />
                  </div>
                  <div class="theme-card-name">{{ t.name }}</div>
                </button>
              </div>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">明暗模式</div>
              </div>
              <div class="segmented">
                <button
                  v-for="m in colorModes"
                  :key="m.id"
                  type="button"
                  class="seg-btn"
                  :class="{ active: appStore.settings.colorMode === m.id }"
                  @click="updateSettings('colorMode', m.id)"
                >
                  {{ m.label }}
                </button>
              </div>
            </div>

            <div class="preset-block">
              <div class="setting-label">强调色预设</div>
              <div class="preset-grid">
                <button
                  v-for="preset in THEME_PRESETS"
                  :key="preset.id"
                  type="button"
                  class="preset-chip"
                  :class="{ active: appStore.settings.themePreset === preset.id }"
                  @click="updateSettings('themePreset', preset.id)"
                >
                  <span
                    class="swatch"
                    :style="{
                      background: appStore.effectiveDark ? preset.darkSwatch : preset.lightSwatch,
                    }"
                  />
                  <span>{{ preset.name }}</span>
                </button>
              </div>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">封面取色（仅作强调色）</div>
              </div>
              <div class="inline-right">
                <span
                  v-if="appStore.settings.coverAccentEnabled && appStore.extractedAccent"
                  class="swatch"
                  :style="{ background: appStore.extractedAccent.hex }"
                  :title="`当前提取强调色：${appStore.extractedAccent.hex}`"
                />
                <button
                  type="button"
                  class="switch"
                  :class="{ checked: appStore.settings.coverAccentEnabled }"
                  :aria-checked="appStore.settings.coverAccentEnabled"
                  role="switch"
                  @click="updateSettings('coverAccentEnabled', !appStore.settings.coverAccentEnabled)"
                >
                  <span class="switch-thumb" />
                </button>
              </div>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">情绪进度条与高潮标记（占位预览）</div>
              </div>
              <button
                type="button"
                class="switch"
                :class="{ checked: appStore.settings.moodProgressEnabled }"
                :aria-checked="appStore.settings.moodProgressEnabled"
                role="switch"
                @click="updateSettings('moodProgressEnabled', !appStore.settings.moodProgressEnabled)"
              >
                <span class="switch-thumb" />
              </button>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">减少动态效果</div>
              </div>
              <button
                type="button"
                class="switch"
                :class="{ checked: appStore.settings.reducedMotion }"
                :aria-checked="appStore.settings.reducedMotion"
                role="switch"
                @click="updateSettings('reducedMotion', !appStore.settings.reducedMotion)"
              >
                <span class="switch-thumb" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 4. 播放与歌词 -->
    <section
      v-if="matchesSection(['播放', '音质', '歌词', '逐字', '喜马拉雅', '续播', '断点'])"
      id="settings-playback"
      class="card group-card"
      style="--stagger: 3"
    >
      <button
        type="button"
        class="group-header"
        :aria-expanded="isGroupExpanded('playback')"
        @click="toggleGroup('playback')"
      >
        <span class="group-icon-badge">
          <Icons name="waveform" :size="17" />
        </span>
        <div class="group-header-text">
          <h2>播放与歌词</h2>
        </div>
        <span class="group-chevron" :class="{ rotated: !isGroupExpanded('playback') }">
          <Icons name="chevron-down" :size="16" />
        </span>
      </button>

      <div class="group-collapse" :data-expanded="isGroupExpanded('playback')">
        <div class="group-collapse-inner">
          <div class="group-body">
            <div class="setting-row wrap">
              <div>
                <div class="setting-label">音源检测目标音质</div>
                <div class="setting-hint">仅用于手动检测，不影响播放和下载。</div>
              </div>
              <div class="quality-row">
                <button
                  v-for="q in qualityOptions"
                  :key="q.id"
                  type="button"
                  class="chip"
                  :class="{ active: appStore.settings.audioQuality === q.id }"
                  :title="q.desc"
                  @click="updateSettings('audioQuality', q.id)"
                >
                  {{ q.label }}
                </button>
              </div>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">优先使用逐字歌词</div>
              </div>
              <button
                type="button"
                class="switch"
                :class="{ checked: appStore.settings.preferWordLyrics }"
                @click="updateSettings('preferWordLyrics', !appStore.settings.preferWordLyrics)"
              >
                <span class="switch-thumb" />
              </button>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">喜马拉雅断点续播</div>
              </div>
              <div class="inline-right">
                <button type="button" class="btn btn-ghost btn-sm" @click="clearXimalayaResumes">
                  清空进度
                </button>
                <button
                  type="button"
                  class="switch"
                  :class="{ checked: appStore.settings.ximalayaResumeEnabled }"
                  @click="updateSettings('ximalayaResumeEnabled', !appStore.settings.ximalayaResumeEnabled)"
                >
                  <span class="switch-thumb" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 5. 首页栏目排序 -->
    <section
      v-if="matchesSection(['首页', '栏目', '排序', '顺序', '推荐', '国际首页', 'YouTube'])"
      id="settings-home-order"
      class="card group-card"
      style="--stagger: 4"
    >
      <button
        type="button"
        class="group-header"
        :aria-expanded="isGroupExpanded('home-order')"
        @click="toggleGroup('home-order')"
      >
        <span class="group-icon-badge">
          <Icons name="sort" :size="17" />
        </span>
        <div class="group-header-text">
          <h2>首页栏目排序</h2>
        </div>
        <span class="group-chevron" :class="{ rotated: !isGroupExpanded('home-order') }">
          <Icons name="chevron-down" :size="16" />
        </span>
      </button>

      <div class="group-collapse" :data-expanded="isGroupExpanded('home-order')">
        <div class="group-collapse-inner">
          <div class="group-body">
            <div class="order-top-row">
              <div class="order-group-tabs" role="tablist" aria-label="首页排序分组">
                <button
                  v-for="g in HOME_ORDER_GROUPS"
                  :key="g.id"
                  type="button"
                  role="tab"
                  class="chip"
                  :class="{ active: activeOrderGroup === g.id }"
                  :aria-selected="activeOrderGroup === g.id"
                  @click="activeOrderGroup = g.id"
                >
                  {{ g.label }}
                </button>
              </div>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="resetHomeSectionOrder(activeOrderGroup)"
              >
                恢复该组默认
              </button>
            </div>


            <div class="order-list">
              <div
                v-for="(itemId, idx) in currentOrderItems"
                :key="`${activeOrderGroup}_${itemId}`"
                class="order-row card-subtle"
              >
                <span class="order-rank tabular">{{ idx + 1 }}</span>
                <div class="order-label-wrap">
                  <strong>{{ HOME_SECTION_LABELS[itemId] || itemId }}</strong>
                  <span class="order-key tabular">{{ itemId }}</span>
                </div>
                <div class="order-ops">
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    :disabled="idx === 0"
                    title="上移"
                    aria-label="上移"
                    @click="moveHomeSection(idx, -1)"
                  >
                    <Icons name="arrow-up" :size="14" />
                    上移
                  </button>
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    :disabled="idx === currentOrderItems.length - 1"
                    title="下移"
                    aria-label="下移"
                    @click="moveHomeSection(idx, 1)"
                  >
                    <Icons name="arrow-down" :size="14" />
                    下移
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 6. 数据与运行环境 -->
    <section
      v-if="matchesSection(['更新', '版本', '关闭', '托盘', '退出', '数据', '备份', '搜索历史', '环境', 'Tauri', '预览', '关于'])"
      id="settings-system"
      class="card group-card"
      style="--stagger: 5"
    >
      <button
        type="button"
        class="group-header"
        :aria-expanded="isGroupExpanded('system')"
        @click="toggleGroup('system')"
      >
        <span class="group-icon-badge">
          <Icons name="settings" :size="17" />
        </span>
        <div class="group-header-text">
          <h2>数据与运行环境</h2>
        </div>
        <span class="group-chevron" :class="{ rotated: !isGroupExpanded('system') }">
          <Icons name="chevron-down" :size="16" />
        </span>
      </button>

      <div class="group-collapse" :data-expanded="isGroupExpanded('system')">
        <div class="group-collapse-inner">
          <div class="group-body">
            <div class="setting-row wrap">
              <div>
                <div class="setting-label">当前版本 {{ currentVersion }}</div>
                <div class="setting-hint" role="status">{{ updateStatus || '从三丰云检查桌面版更新。' }}</div>
              </div>
              <div class="inline-right">
                <button class="btn btn-outline btn-sm" :disabled="checking" @click="checkVersion">
                  {{ checking ? '检查中…' : '检查更新' }}
                </button>
                <button v-if="available" class="btn btn-primary btn-sm" @click="downloadUpdate(available.downloadUrl)">
                  下载安装包
                </button>
              </div>
            </div>
            <div v-if="available" class="setting-hint release-notes">
              <time :datetime="available.publishedAt">{{ available.publishedAt }}</time>
              <div>{{ available.notes }}</div>
              <div v-if="available.sha256">SHA-256 {{ available.sha256 }}</div>
            </div>

            <div v-if="tauriEnv" class="setting-row wrap">
              <div>
                <div class="setting-label">关闭窗口时</div>
                <div class="setting-hint">最小化到托盘后继续播放。</div>
              </div>
              <div class="segmented">
                <button v-for="option in closeOptions" :key="option.id" class="seg-btn"
                  :class="{ active: appStore.settings.closeMode === option.id }"
                  :aria-pressed="appStore.settings.closeMode === option.id"
                  @click="updateSettings('closeMode', option.id)">
                  {{ option.label }}
                </button>
              </div>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">当前运行环境</div>
              </div>
              <span class="badge" :class="tauriEnv ? 'badge-success' : 'badge-warning'">
                {{ tauriEnv ? 'Tauri 桌面端' : '网页预览模式' }}
              </span>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">本地歌单与历史数据</div>
              </div>
              <div class="inline-right">
                <button type="button" class="btn btn-outline btn-sm" @click="exportLocalPlaylistsBackup">
                  导出歌单备份
                </button>
                <button type="button" class="btn btn-ghost btn-sm" @click="clearSearchHistory">
                  清空搜索历史
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 弹窗（带平滑淡入缩放过渡） -->
    <Teleport to="body">
      <Transition name="modal-pop">
        <div
          v-if="cookieModalPlatform"
          class="modal-backdrop"
          @click.self="cookieModalPlatform = null"
        >
          <div class="modal-panel">
            <div class="modal-header">
              <h3 class="modal-title">粘贴 {{ getPlatformLabel(cookieModalPlatform) }} Cookie</h3>
              <button type="button" class="btn-icon" @click="cookieModalPlatform = null">
                <Icons name="x" :size="18" />
              </button>
            </div>
            <div class="modal-body">
              <label class="setting-label">昵称（可选）</label>
              <input
                v-model="nicknameDraft"
                type="text"
                class="input"
                placeholder="便于在侧栏账号卡辨识"
              />
              <label class="setting-label">Cookie 内容</label>
              <textarea
                v-model="cookieDraft"
                class="textarea"
                placeholder="请粘贴完整的平台 Cookie 字符串…"
              />
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-ghost" @click="cookieModalPlatform = null">
                取消
              </button>
              <button type="button" class="btn btn-primary" @click="submitCookieModal">
                保存凭据
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <Transition name="modal-pop">
        <div v-if="importMode" class="modal-backdrop" @click.self="importMode = null">
          <div class="modal-panel">
            <div class="modal-header">
              <h3 class="modal-title">
                {{
                  importMode === 'paste'
                    ? '粘贴自定义音源脚本'
                    : importMode === 'url'
                      ? '通过链接导入音源'
                      : '批量导入音源链接'
                }}
              </h3>
              <button type="button" class="btn-icon" @click="importMode = null">
                <Icons name="x" :size="18" />
              </button>
            </div>
            <div class="modal-body">
              <input
                v-if="importMode === 'url'"
                v-model="importInput"
                type="url"
                class="input"
                placeholder="https://example.com/source.js"
              />
              <textarea
                v-else
                v-model="importInput"
                class="textarea"
                style="min-height: 180px"
                :placeholder="
                  importMode === 'paste'
                    ? '在此粘贴完整的 LX 音源 JS 脚本内容…'
                    : '每行输入一个 http:// 或 https:// 音源脚本链接，支持空格或逗号分隔…'
                "
              />
              <p v-if="importFeedback" class="import-feedback">{{ importFeedback }}</p>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-ghost" :disabled="importBusy" @click="importMode = null">
                取消
              </button>
              <button
                type="button"
                class="btn btn-primary"
                :disabled="importBusy"
                @click="submitImportSource"
              >
                {{ importBusy ? '正在导入…' : '确认导入' }}
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <Transition name="modal-pop">
        <div v-if="inspectingSource" class="modal-backdrop" @click.self="inspectingSource = null">
          <div class="modal-panel" style="width: min(680px, 100%)">
            <div class="modal-header">
              <h3 class="modal-title">音源详情 · {{ inspectingSource.name }}</h3>
              <button type="button" class="btn-icon" @click="inspectingSource = null">
                <Icons name="x" :size="18" />
              </button>
            </div>
            <div class="modal-body">
              <div class="inspect-meta">
                <span class="badge">ID：{{ inspectingSource.id }}</span>
                <span class="badge">来源：{{ formatSourceOrigin(inspectingSource.origin) }}</span>
                <span class="badge">状态：{{ inspectingSource.enabled ? '已启用' : '已停用' }}</span>
              </div>
              <pre class="code-preview">{{ inspectingSource.text }}</pre>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-primary" @click="inspectingSource = null">关闭</button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 1020px;
}

.settings-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.settings-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}

.page-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.settings-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(320px, 100%);
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: var(--color-muted);
  border: 1px solid transparent;
  color: var(--color-fg-muted);
  transition: border-color var(--dur-fast) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard);
}

.settings-search:focus-within {
  border-color: var(--border-strong);
  background: var(--color-card);
}

.settings-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 13px;
  color: var(--text);
}

/* Quick Jump Group Pills */
.settings-nav-pills {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.settings-nav-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  border-radius: var(--radius-pill);
  background: var(--color-card);
  border: 1px solid var(--border);
  color: var(--color-fg-muted);
  font-size: 12.5px;
  font-weight: 500;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.settings-nav-pill:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--color-fg);
}

/* NeriPlayer-inspired Collapsible Grouped Card with Smooth Stagger & Accordion Motion */
.group-card {
  overflow: hidden;
  border-radius: var(--radius-lg);
  animation: groupReveal 240ms var(--ease-emphasized-decel) both;
  animation-delay: calc(var(--stagger, 0) * 35ms);
  transition: border-color var(--dur-fast) var(--ease-standard);
}

.group-card:hover {
  border-color: var(--border-strong);
}

@keyframes groupReveal {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.group-header {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 20px;
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.group-header:hover {
  background: var(--surface-subtle);
}

.group-icon-badge {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}

.group-header-text {
  flex: 1;
  min-width: 0;
}

.group-header-text h2 {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--color-fg);
}

.group-chevron {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-grid;
  place-items: center;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
  transition: transform var(--dur-medium) var(--ease-emphasized-decel), color var(--dur-fast) var(--ease-standard);
}

.group-chevron.rotated {
  transform: rotate(-90deg);
}

.group-collapse {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows 260ms var(--ease-emphasized-decel),
    opacity 180ms var(--ease-standard);
}

.group-collapse[data-expanded='false'] {
  grid-template-rows: 0fr;
  opacity: 0;
  pointer-events: none;
  transition:
    grid-template-rows 200ms var(--ease-emphasized-accel),
    opacity 140ms var(--ease-standard-accel);
}

.group-collapse-inner {
  overflow: hidden;
  min-height: 0;
}

.group-body {
  padding: 4px 20px 20px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.group-sub-ops {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
}

.section-desc {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.glass-theme-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 12px;
}

.theme-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 10px;
  margin-top: 8px;
}

.theme-card-btn {
  padding: 13px;
  border-radius: var(--radius-md);
  border: 1.5px solid var(--border);
  background: var(--color-muted);
  text-align: left;
  transition:
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.theme-card-btn:hover {
  background: var(--color-muted-hover);
  border-color: var(--border-strong);
  transform: translateY(-1px);
}

.theme-card-btn[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--surface-active);
}

.theme-swatches {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}

.theme-swatches span {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  border: 1px solid rgba(128, 128, 128, 0.35);
}

.theme-card-name {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--color-fg);
}


.accounts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 10px;
}

.account-tile {
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.account-tile:hover {
  background: var(--color-muted-hover);
}

.acc-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.acc-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.acc-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1.5px solid var(--border-strong);
  background: var(--color-card);
  color: var(--color-fg);
  font-size: 14px;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  overflow: hidden;
}

.acc-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.acc-profile-err {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--color-destructive);
  line-height: 1.4;
}

.order-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 12px;
}

.order-group-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.order-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.order-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
}

.order-rank {
  width: 24px;
  font-size: 12.5px;
  color: var(--text-muted);
  text-align: center;
}

.order-label-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.order-key {
  font-size: 11.5px;
  color: var(--text-muted);
}

.order-ops {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.acc-info {
  flex: 1;
  min-width: 0;
}

.acc-name {
  font-size: 14.5px;
  font-weight: 600;
}

.acc-status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: 12px;
}

.acc-nick {
  color: var(--text-secondary);
}

.muted {
  color: var(--text-muted);
}

.acc-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* 自定义音源 */
.source-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 12px;
}

.source-toolbar.select-mode {
  justify-content: space-between;
  padding: 10px 14px;
  margin-top: 12px;
  border-radius: var(--radius-md);
  background: var(--accent-soft);
}

.select-count {
  font-size: 13px;
  font-weight: 600;
  color: var(--accent);
}

.toolbar-btns {
  display: flex;
  align-items: center;
  gap: 8px;
}

.source-notice {
  margin: 0;
  font-size: 12.5px;
  color: var(--accent);
}

.gd-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
}

.sources-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.source-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.source-row:hover {
  background: var(--color-muted-hover);
}

.source-idx {
  font-size: 12px;
  color: var(--text-muted);
  width: 28px;
  font-variant-numeric: tabular-nums;
}

.source-main {
  flex: 1;
  min-width: 0;
}

.source-name-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.source-id {
  font-size: 11.5px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  margin-top: 2px;
}

.source-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.empty-sources {
  padding: 24px 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.empty-sources p {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

/* 通用设置行 */
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}

.group-body > .setting-row:first-child {
  border-top: none;
  padding-top: 12px;
}

.setting-row.wrap {
  flex-wrap: wrap;
}

.setting-label {
  font-size: 14px;
  font-weight: 600;
}

.setting-hint {
  font-size: 12.5px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.release-notes {
  white-space: pre-line;
  overflow-wrap: anywhere;
  user-select: text;
}

.inline-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  gap: 2px;
}

.seg-btn {
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 12.5px;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.seg-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.preset-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}

.preset-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.preset-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 13px;
  border-radius: var(--radius-pill);
  background: var(--color-muted);
  border: 1.5px solid transparent;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-fg-muted);
  transition:
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.preset-chip:hover {
  background: var(--color-muted-hover);
  color: var(--color-fg);
}

.preset-chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.swatch {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(0, 0, 0, 0.14);
  flex-shrink: 0;
}

.quality-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.import-feedback {
  margin: 0;
  font-size: 12.5px;
  color: var(--danger);
}

.inspect-meta {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.code-preview {
  margin: 0;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--surface-low);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
  max-height: 360px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
}

/* Modal Pop Transition */
.modal-pop-enter-active {
  transition: opacity var(--dur-medium) var(--ease-emphasized-decel);
}
.modal-pop-leave-active {
  transition: opacity var(--dur-exit) var(--ease-emphasized-accel);
}
.modal-pop-enter-active .modal-panel {
  transition: transform var(--dur-medium) var(--ease-emphasized-decel);
}
.modal-pop-leave-active .modal-panel {
  transition: transform var(--dur-exit) var(--ease-emphasized-accel);
}
.modal-pop-enter-from,
.modal-pop-leave-to {
  opacity: 0;
}
.modal-pop-enter-from .modal-panel,
.modal-pop-leave-to .modal-panel {
  transform: scale(0.96) translateY(6px);
}
</style>
