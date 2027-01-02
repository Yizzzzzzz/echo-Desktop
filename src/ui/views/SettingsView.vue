<script setup lang="ts">
/**
 * 设置页（横屏/车机双栏主从布局：左主菜单 + 右二级设置详情）：
 * - 左侧固定分类导航（外观 / 播放与歌词 / 自定义音源 / 平台账号 / 首页排序 / 通用与数据 / 更新与关于），
 *   窄屏自动切换为横向滚动分类栏，保持图标与文案清晰可读
 * - 右侧仅呈现当前选中分类的完整设置项，切换动效与全应用统一动效基准一致
 * - 保留全部既有设置项、读写逻辑、存储 key 与更新检查逻辑，所有确认操作已迁移至居中弹窗服务
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { checkUpdate, currentVersion, type PcUpdate } from '../../core/updates';
import {
  GLOBAL_SHORTCUT_BINDINGS,
  PLAYBACK_RATE_PRESETS,
  formatPlaybackRate,
  player,
  type HomeGroup,
  type LyricDisplayMode,
  type PlatformId,
  type SourceScript,
} from '../../core';
import {
  appStore,
  beginInAppUpdate,
  clearAllBlocked,
  clearIgnoredUpdateVersion,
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
  openUpdateModal,
  refreshAccounts,
  refreshAllLoggedInProfiles,
  refreshPlatformAccountProfile,
  refreshSources,
  replaceCurrentRoute,
  resetHomeSectionOrder,
  savePlatformAccount,
  setPlaybackSpeed,
  showToast,
  syncShortcutSettings,
  THEME_PRESETS,
  unblockArtist,
  unblockTrack,
  updateHomeSectionOrder,
  updateSettings,
  type AudioQualityPref,
  type ColorModePref,
} from '../state/appStore';
import { confirmDialog } from '../state/dialog';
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

export type SettingCategoryId =
  | 'appearance'
  | 'playback'
  | 'sources'
  | 'accounts'
  | 'home-order'
  | 'general'
  | 'about';

interface SettingCategoryDef {
  id: SettingCategoryId;
  label: string;
  desc: string;
  icon: string;
  keywords: string[];
}

const SETTING_CATEGORIES: SettingCategoryDef[] = [
  {
    id: 'appearance',
    label: '外观',
    desc: '桌面主题、明暗模式、强调色与动态效果偏好',
    icon: 'palette',
    keywords: ['外观', '主题', '跟随系统', '午夜', 'OLED', '深色', '浅色', '封面取色', '强调色', '情绪进度条', '高潮', '动效', '减少动态'],
  },
  {
    id: 'playback',
    label: '播放与歌词',
    desc: '音质、倍速、歌词模式、屏蔽管理、媒体键与快捷键',
    icon: 'waveform',
    keywords: ['播放', '音质', '倍速', '速度', '歌词', '逐字', '翻译', '音译', '双语', '偏移', '喜马拉雅', '续播', '断点', '屏蔽', '不喜欢', '黑名单', '快捷键', '媒体键'],
  },
  {
    id: 'sources',
    label: '自定义音源',
    desc: '管理 LX 音源脚本、探活与内置兜底策略',
    icon: 'sliders',
    keywords: ['自定义音源', '音源', '脚本', 'LX', '探活', '默认音源', 'GD', '兜底'],
  },
  {
    id: 'accounts',
    label: '平台账号',
    desc: '扫码登录、粘贴 Cookie 与同步各平台个人资料',
    icon: 'user',
    keywords: ['账号', '登录', '扫码', 'Cookie', 'QQ', '酷狗', '网易云', 'B站', '哔哩哔哩', '喜马拉雅'],
  },
  {
    id: 'home-order',
    label: '首页排序',
    desc: '调整国内与国际首页各栏目展示顺序',
    icon: 'sort',
    keywords: ['首页', '栏目', '排序', '顺序', '推荐', '国际首页', 'YouTube'],
  },
  {
    id: 'general',
    label: '通用与数据',
    desc: '桌面关闭行为、歌单备份与搜索历史管理',
    icon: 'folder',
    keywords: ['通用', '关闭', '托盘', '退出', '后台', '数据', '备份', '歌单备份', '搜索历史'],
  },
  {
    id: 'about',
    label: '更新与关于',
    desc: '版本信息、三丰云更新检查与运行环境',
    icon: 'settings',
    keywords: ['更新', '版本', '检查更新', '安装包', '环境', 'Tauri', '预览', '关于'],
  },
];

function resolveCategoryFromRoute(): SettingCategoryId {
  const r = currentRoute();
  if (r.name === 'settings' && r.section) {
    if (r.section === 'system') return 'about';
    const matched = SETTING_CATEGORIES.find((c) => c.id === r.section);
    if (matched) return matched.id;
  }
  return 'appearance';
}

const activeCategory = ref<SettingCategoryId>(resolveCategoryFromRoute());
const searchQuery = ref('');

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

const visibleCategories = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return SETTING_CATEGORIES;
  return SETTING_CATEGORIES.filter(
    (cat) =>
      cat.label.toLowerCase().includes(q) ||
      cat.desc.toLowerCase().includes(q) ||
      cat.keywords.some((k) => k.toLowerCase().includes(q) || q.includes(k.toLowerCase())),
  );
});

const currentCategoryMeta = computed(
  () => SETTING_CATEGORIES.find((c) => c.id === activeCategory.value) ?? SETTING_CATEGORIES[0],
);

watch(visibleCategories, (list) => {
  if (!list.length) return;
  if (!list.some((c) => c.id === activeCategory.value)) {
    selectCategory(list[0].id);
  }
});

function syncRouteSection(id: SettingCategoryId): void {
  const r = currentRoute();
  if (r.name !== 'settings' || r.section === id) return;
  replaceCurrentRoute({ name: 'settings', section: id });
}

function selectCategory(id: SettingCategoryId): void {
  if (activeCategory.value !== id) {
    activeCategory.value = id;
  }
  syncRouteSection(id);
}

function handleCategoryKeydown(event: KeyboardEvent, index: number): void {
  const list = visibleCategories.value;
  if (!list.length) return;
  let nextIdx = -1;
  if (event.key === 'ArrowDown') {
    nextIdx = (index + 1) % list.length;
  } else if (event.key === 'ArrowUp') {
    nextIdx = (index - 1 + list.length) % list.length;
  } else if (event.key === 'Home') {
    nextIdx = 0;
  } else if (event.key === 'End') {
    nextIdx = list.length - 1;
  }
  if (nextIdx >= 0) {
    event.preventDefault();
    selectCategory(list[nextIdx].id);
    const target = document.getElementById(`settings-tab-${list[nextIdx].id}`);
    target?.focus();
  }
}

function categoryMetaBadge(id: SettingCategoryId): string {
  if (id === 'accounts') return `${loggedInCount.value}/${qrPlatforms.value.length}`;
  if (id === 'sources') return `${enabledSourcesCount.value}/${appStore.sources.length}`;
  if (id === 'about') return available.value ? '有更新' : `v${currentVersion}`;
  return '';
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
const available = computed<PcUpdate | null>(() => appStore.update.available);

async function checkVersion() {
  checking.value = true;
  updateStatus.value = '检查中…';
  try {
    const found = await checkUpdate();
    appStore.update.available = found;
    updateStatus.value = found ? `发现新版 ${found.version}` : '已是最新版本';
  } catch (error) {
    updateStatus.value = `检查失败：${error instanceof Error ? error.message : error}`;
  } finally {
    checking.value = false;
  }
}

function startUpdateInstall(update: PcUpdate): void {
  openUpdateModal(update);
  void beginInAppUpdate();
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

const lyricModeOptions: { id: LyricDisplayMode; label: string }[] = [
  { id: 'original', label: '仅原文' },
  { id: 'bilingual', label: '双语' },
  { id: 'translation', label: '仅翻译' },
  { id: 'romanization', label: '音译' },
];

const blockedCount = computed(
  () => appStore.blocklist.tracks.length + appStore.blocklist.artists.length,
);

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

async function confirmLogout(platform: PlatformId): Promise<void> {
  const confirmed = await confirmDialog({
    title: '退出平台账号',
    message: `确定要退出${getPlatformLabel(platform)}账号并清除本地凭据吗？`,
    confirmText: '退出登录',
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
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

async function confirmRestoreDefaults(): Promise<void> {
  if (appStore.sources.length === 0) {
    void handleRestoreDefaultSources();
    return;
  }
  const confirmed = await confirmDialog({
    title: '恢复默认音源',
    message:
      '将从默认源仓库动态获取目录并恢复缺失的默认音源（含新增文件夹），不会删除你已导入的其他音源。是否继续？',
    confirmText: '继续恢复',
    cancelText: '取消',
  });
  if (confirmed) {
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

async function confirmDeleteSelectedSources(): Promise<void> {
  const ids = [...selectedSourceIds.value];
  if (!ids.length) return;
  const confirmed = await confirmDialog({
    title: '批量删除音源',
    message: `确定删除选中的 ${ids.length} 个自定义音源吗？默认音源可通过「恢复默认音源」重新获取，非默认音源删除后需重新导入。`,
    confirmText: `删除 (${ids.length})`,
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
    handleDeleteSources(ids);
    selectedSourceIds.value = new Set();
    sourceSelecting.value = false;
  }
}

async function confirmDeleteSingleSource(src: SourceScript): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除自定义音源',
    message: `确定要删除音源「${src.name}」吗？`,
    confirmText: '删除音源',
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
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

function syncCategoryFromRoute(): void {
  const r = currentRoute();
  if (r.name !== 'settings') return;
  const next = resolveCategoryFromRoute();
  if (activeCategory.value !== next) {
    activeCategory.value = next;
  }
}

function handleLocalModalEsc(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (cookieModalPlatform.value) {
    cookieModalPlatform.value = null;
  } else if (importMode.value && !importBusy.value) {
    importMode.value = null;
  } else if (inspectingSource.value) {
    inspectingSource.value = null;
  }
}

watch(() => currentRoute(), syncCategoryFromRoute);

onMounted(() => {
  refreshAccounts();
  refreshSources();
  syncCategoryFromRoute();
  window.addEventListener('keydown', handleLocalModalEsc);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleLocalModalEsc);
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
          placeholder="搜索设置分类（如 音源、扫码、主题、更新）…"
          aria-label="搜索设置项"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="btn-icon search-clear-btn"
          title="清空搜索"
          aria-label="清空搜索"
          @click="searchQuery = ''"
        >
          <Icons name="x" :size="13" />
        </button>
      </div>
    </header>

    <!-- 横屏/车机双栏布局：左侧主菜单 + 右侧二级设置详情 -->
    <div class="settings-split">
      <nav
        class="settings-menu card"
        role="tablist"
        aria-label="设置主分类"
        aria-orientation="vertical"
      >
        <button
          v-for="(cat, idx) in visibleCategories"
          :id="`settings-tab-${cat.id}`"
          :key="cat.id"
          type="button"
          role="tab"
          class="settings-menu-item"
          :class="{ active: activeCategory === cat.id }"
          :aria-selected="activeCategory === cat.id"
          :aria-controls="`settings-panel-${cat.id}`"
          :tabindex="activeCategory === cat.id ? 0 : -1"
          @click="selectCategory(cat.id)"
          @keydown="handleCategoryKeydown($event, idx)"
        >
          <span class="settings-menu-icon" aria-hidden="true">
            <Icons :name="cat.icon" :size="17" />
          </span>
          <span class="settings-menu-label ellipsis">{{ cat.label }}</span>
          <span
            v-if="categoryMetaBadge(cat.id)"
            class="settings-menu-meta tabular"
            :class="{ 'is-highlight': cat.id === 'about' && Boolean(available) }"
          >
            {{ categoryMetaBadge(cat.id) }}
          </span>
        </button>

        <div v-if="!visibleCategories.length" class="settings-menu-empty">
          无匹配分类
        </div>
      </nav>

      <section
        class="settings-detail card"
        :aria-label="visibleCategories.length ? `${currentCategoryMeta.label}设置` : '设置搜索结果'"
      >
        <div v-if="!visibleCategories.length" class="settings-empty-pane">
          <Icons name="search" :size="24" />
          <p>未找到与「{{ searchQuery.trim() }}」相关的设置项</p>
          <button type="button" class="btn btn-outline btn-sm" @click="searchQuery = ''">
            清除搜索词
          </button>
        </div>

        <Transition v-else name="settings-pane" mode="out-in">
          <div
            :id="`settings-panel-${activeCategory}`"
            :key="activeCategory"
            class="settings-pane-body"
            role="tabpanel"
            :aria-labelledby="`settings-tab-${activeCategory}`"
          >
            <div class="pane-head">
              <div class="pane-head-icon" aria-hidden="true">
                <Icons :name="currentCategoryMeta.icon" :size="18" />
              </div>
              <div class="pane-head-text">
                <h2>{{ currentCategoryMeta.label }}</h2>
                <p class="section-desc">{{ currentCategoryMeta.desc }}</p>
              </div>
            </div>

            <!-- 1. 外观与主题 -->
            <template v-if="activeCategory === 'appearance'">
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
            </template>

            <!-- 2. 播放与歌词 -->
            <template v-else-if="activeCategory === 'playback'">
              <div class="setting-row wrap">
                <div>
                  <div class="setting-label">默认播放与下载音质</div>
                  <div class="setting-hint">播放页与底部播放栏也可快捷切换 128K / 320K / FLAC。</div>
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

              <div class="setting-row wrap">
                <div>
                  <div class="setting-label">播放倍速（保持原音调）</div>
                  <div class="setting-hint">自动持久化，重启后保留当前倍速档位。</div>
                </div>
                <div class="quality-row">
                  <button
                    v-for="r in PLAYBACK_RATE_PRESETS"
                    :key="r"
                    type="button"
                    class="chip tabular"
                    :class="{ active: player.state.playbackRate === r }"
                    @click="setPlaybackSpeed(r)"
                  >
                    {{ formatPlaybackRate(r) }}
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
                  :aria-checked="appStore.settings.preferWordLyrics"
                  role="switch"
                  @click="updateSettings('preferWordLyrics', !appStore.settings.preferWordLyrics)"
                >
                  <span class="switch-thumb" />
                </button>
              </div>

              <div class="setting-row wrap">
                <div>
                  <div class="setting-label">默认歌词语言模式</div>
                  <div class="setting-hint">仅在当前歌曲包含对应翻译或音译数据时生效，无数据时自动显示原文。</div>
                </div>
                <div class="quality-row">
                  <button
                    v-for="m in lyricModeOptions"
                    :key="m.id"
                    type="button"
                    class="chip"
                    :class="{ active: appStore.settings.lyricDisplayMode === m.id }"
                    @click="updateSettings('lyricDisplayMode', m.id)"
                  >
                    {{ m.label }}
                  </button>
                </div>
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
                    :aria-checked="appStore.settings.ximalayaResumeEnabled"
                    role="switch"
                    @click="updateSettings('ximalayaResumeEnabled', !appStore.settings.ximalayaResumeEnabled)"
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>
              </div>

              <!-- 媒体键与全局快捷键 -->
              <div class="sub-block card-subtle">
                <div class="sub-block-head">
                  <div>
                    <div class="setting-label">媒体键与全局快捷键</div>
                    <div class="setting-hint">控制键盘媒体键与后台全局快捷键（播放暂停、上一首、下一首）。</div>
                  </div>
                  <button type="button" class="btn btn-ghost btn-sm" @click="syncShortcutSettings">
                    重新同步
                  </button>
                </div>

                <div class="setting-row">
                  <div>
                    <div class="setting-label">启用系统媒体键</div>
                    <div class="setting-hint">响应键盘多媒体键及系统媒体控制面板（SMTC / MPRIS）。</div>
                  </div>
                  <button
                    type="button"
                    class="switch"
                    :class="{ checked: appStore.settings.mediaKeysEnabled }"
                    :aria-checked="appStore.settings.mediaKeysEnabled"
                    role="switch"
                    @click="updateSettings('mediaKeysEnabled', !appStore.settings.mediaKeysEnabled)"
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>

                <div class="setting-row">
                  <div>
                    <div class="setting-label">启用全局快捷键（后台生效）</div>
                    <div class="setting-hint">窗口最小化或切到后台时依然可用。</div>
                  </div>
                  <button
                    type="button"
                    class="switch"
                    :class="{ checked: appStore.settings.globalShortcutsEnabled }"
                    :aria-checked="appStore.settings.globalShortcutsEnabled"
                    role="switch"
                    @click="updateSettings('globalShortcutsEnabled', !appStore.settings.globalShortcutsEnabled)"
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>

                <div class="shortcut-list">
                  <div v-for="b in GLOBAL_SHORTCUT_BINDINGS" :key="b.action" class="shortcut-item">
                    <span>{{ b.label }}</span>
                    <kbd class="kbd">{{ b.accelerator }}</kbd>
                  </div>
                </div>

                <p v-if="appStore.shortcutStatus.error" class="setting-hint" style="color: var(--danger)">
                  全局快捷键注册异常：{{ appStore.shortcutStatus.error }}
                </p>
                <p
                  v-else-if="appStore.shortcutStatus.warnings.length"
                  class="setting-hint"
                >
                  {{ appStore.shortcutStatus.warnings[0] }}
                </p>
              </div>

              <!-- 不喜欢与屏蔽管理 -->
              <div class="sub-block card-subtle">
                <div class="sub-block-head">
                  <div>
                    <div class="setting-label">不喜欢与屏蔽管理</div>
                    <div class="setting-hint">
                      已屏蔽 {{ appStore.blocklist.tracks.length }} 首歌曲、{{ appStore.blocklist.artists.length }} 位歌手。
                    </div>
                  </div>
                  <button
                    v-if="blockedCount > 0"
                    type="button"
                    class="btn btn-outline btn-sm"
                    @click="clearAllBlocked"
                  >
                    全部恢复
                  </button>
                </div>

                <div class="setting-row">
                  <div>
                    <div class="setting-label">播放列表与自动切歌时跳过已屏蔽内容</div>
                  </div>
                  <button
                    type="button"
                    class="switch"
                    :class="{ checked: appStore.settings.skipBlockedTracks }"
                    :aria-checked="appStore.settings.skipBlockedTracks"
                    role="switch"
                    @click="updateSettings('skipBlockedTracks', !appStore.settings.skipBlockedTracks)"
                  >
                    <span class="switch-thumb" />
                  </button>
                </div>

                <div v-if="appStore.blocklist.artists.length" class="blocked-group">
                  <div class="blocked-group-title">已屏蔽歌手</div>
                  <div class="blocked-chips">
                    <span v-for="a in appStore.blocklist.artists" :key="a.normalized" class="blocked-chip">
                      <span>{{ a.name }}</span>
                      <button
                        type="button"
                        class="blocked-restore-btn"
                        :aria-label="`恢复歌手 ${a.name}`"
                        @click="unblockArtist(a.normalized)"
                      >
                        恢复
                      </button>
                    </span>
                  </div>
                </div>

                <div v-if="appStore.blocklist.tracks.length" class="blocked-group">
                  <div class="blocked-group-title">已屏蔽歌曲</div>
                  <div class="blocked-tracks-list">
                    <div v-for="t in appStore.blocklist.tracks" :key="t.key" class="blocked-track-row">
                      <div class="min-w-0">
                        <div class="blocked-track-title ellipsis">{{ t.title }}</div>
                        <div class="blocked-track-sub ellipsis">{{ t.artist }} · {{ getPlatformLabel(t.platform) }}</div>
                      </div>
                      <button type="button" class="btn btn-ghost btn-sm" @click="unblockTrack(t.key)">
                        恢复
                      </button>
                    </div>
                  </div>
                </div>

                <div v-if="blockedCount === 0" class="setting-hint">
                  暂无已屏蔽歌曲或歌手。可在歌曲「更多」菜单或播放页点击「不喜欢」添加。
                </div>
              </div>
            </template>

            <!-- 3. 自定义音源 -->
            <template v-else-if="activeCategory === 'sources'">
              <div class="pane-summary-line">
                已启用 {{ enabledSourcesCount }} / 共 {{ appStore.sources.length }} 个音源 · 请仅导入可信的 LX 脚本
              </div>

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
                      :aria-checked="src.enabled"
                      role="switch"
                      :title="src.enabled ? '停用该音源' : '启用该音源'"
                      @click="handleToggleSource(src.id, !src.enabled)"
                    >
                      <span class="switch-thumb" />
                    </button>
                    <button
                      type="button"
                      class="btn-icon"
                      title="删除音源"
                      aria-label="删除音源"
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
            </template>

            <!-- 4. 第三方平台账号 -->
            <template v-else-if="activeCategory === 'accounts'">
              <div class="accounts-top-bar">
                <span class="pane-summary-line">
                  已连接 {{ loggedInCount }} / {{ qrPlatforms.length }} 个平台
                </span>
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
            </template>

            <!-- 5. 首页栏目排序 -->
            <template v-else-if="activeCategory === 'home-order'">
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
            </template>

            <!-- 6. 通用与数据 -->
            <template v-else-if="activeCategory === 'general'">
              <div v-if="tauriEnv" class="setting-row wrap">
                <div>
                  <div class="setting-label">关闭窗口时</div>
                  <div class="setting-hint">最小化到托盘后继续播放。</div>
                </div>
                <div class="segmented">
                  <button
                    v-for="option in closeOptions"
                    :key="option.id"
                    type="button"
                    class="seg-btn"
                    :class="{ active: appStore.settings.closeMode === option.id }"
                    :aria-pressed="appStore.settings.closeMode === option.id"
                    @click="updateSettings('closeMode', option.id)"
                  >
                    {{ option.label }}
                  </button>
                </div>
              </div>

              <div class="setting-row wrap">
                <div>
                  <div class="setting-label">本地歌单与历史数据</div>
                  <div class="setting-hint">导出本地自建、喜欢与收藏歌单为 JSON 文件，或清空搜索记录。</div>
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
            </template>

            <!-- 7. 更新与关于 -->
            <template v-else-if="activeCategory === 'about'">
              <div class="setting-row wrap">
                <div>
                  <div class="setting-label">当前版本 {{ currentVersion }}</div>
                  <div class="setting-hint" role="status">{{ updateStatus || '从三丰云检查桌面版更新。' }}</div>
                </div>
                <div class="inline-right">
                  <button type="button" class="btn btn-outline btn-sm" :disabled="checking" @click="checkVersion">
                    {{ checking ? '检查中…' : '检查更新' }}
                  </button>
                  <button
                    v-if="available"
                    type="button"
                    class="btn btn-primary btn-sm"
                    @click="startUpdateInstall(available)"
                  >
                    立即更新
                  </button>
                </div>
              </div>

              <div v-if="appStore.update.ignoredVersion" class="setting-row">
                <div>
                  <div class="setting-label">已忽略启动更新提醒</div>
                  <div class="setting-hint">已忽略版本 v{{ appStore.update.ignoredVersion }}</div>
                </div>
                <button type="button" class="btn btn-ghost btn-sm" @click="clearIgnoredUpdateVersion">
                  恢复提醒
                </button>
              </div>

              <div v-if="available" class="setting-hint release-notes card-subtle">
                <time :datetime="available.publishedAt">{{ available.publishedAt }}</time>
                <div>{{ available.notes }}</div>
                <div v-if="available.sha256" class="tabular">SHA-256 {{ available.sha256 }}</div>
              </div>

              <div class="setting-row">
                <div>
                  <div class="setting-label">当前运行环境</div>
                </div>
                <span class="badge" :class="tauriEnv ? 'badge-success' : 'badge-warning'">
                  {{ tauriEnv ? 'Tauri 桌面端' : '网页预览模式' }}
                </span>
              </div>
            </template>
          </div>
        </Transition>
      </section>
    </div>

    <!-- 弹窗（与全局统一动效基准一致） -->
    <Teleport to="body">
      <Transition name="motion-modal">
        <div
          v-if="cookieModalPlatform"
          class="modal-backdrop"
          @click.self="cookieModalPlatform = null"
        >
          <div class="modal-panel" role="dialog" aria-modal="true">
            <div class="modal-header">
              <h3 class="modal-title">粘贴 {{ getPlatformLabel(cookieModalPlatform) }} Cookie</h3>
              <button type="button" class="btn-icon" aria-label="关闭" @click="cookieModalPlatform = null">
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

      <Transition name="motion-modal">
        <div v-if="importMode" class="modal-backdrop" @click.self="!importBusy && (importMode = null)">
          <div class="modal-panel" role="dialog" aria-modal="true">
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
              <button
                type="button"
                class="btn-icon"
                aria-label="关闭"
                :disabled="importBusy"
                @click="importMode = null"
              >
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

      <Transition name="motion-modal">
        <div v-if="inspectingSource" class="modal-backdrop" @click.self="inspectingSource = null">
          <div class="modal-panel" style="width: min(680px, 100%)" role="dialog" aria-modal="true">
            <div class="modal-header">
              <h3 class="modal-title">音源详情 · {{ inspectingSource.name }}</h3>
              <button type="button" class="btn-icon" aria-label="关闭" @click="inspectingSource = null">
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
  max-width: 1120px;
}

.settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.sub-block {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  margin-top: 6px;
}

.sub-block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.shortcut-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 8px;
}

.shortcut-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-card);
  border: 1px solid var(--border);
  font-size: 12.5px;
}

.kbd {
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--color-muted);
  border: 1px solid var(--border);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--color-fg);
}

.blocked-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.blocked-group-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-fg-muted);
}

.blocked-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.blocked-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--color-card);
  border: 1px solid var(--border);
  font-size: 12.5px;
}

.blocked-restore-btn {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--accent);
}

.blocked-restore-btn:hover {
  text-decoration: underline;
}

.blocked-tracks-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}

.blocked-track-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-card);
  border: 1px solid var(--border);
}

.blocked-track-title {
  font-size: 13px;
  font-weight: 600;
}

.blocked-track-sub {
  font-size: 11.5px;
  color: var(--color-fg-muted);
}

.settings-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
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
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease),
    background-color var(--motion-duration-fast) var(--motion-ease);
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

.search-clear-btn {
  width: 22px;
  height: 22px;
}

/* ==================== Landscape / Car-Mode Master-Detail Split ==================== */
.settings-split {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.settings-menu {
  position: sticky;
  top: 0;
  padding: 8px;
  border-radius: var(--radius-lg);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.settings-menu-item {
  position: relative;
  width: 100%;
  min-height: 42px;
  padding: 0 12px;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  gap: 10px;
  text-align: left;
  color: var(--color-fg-muted);
  font-size: 13.5px;
  font-weight: 500;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease),
    color var(--motion-duration-fast) var(--motion-ease),
    transform var(--motion-duration-fast) var(--motion-ease);
}

.settings-menu-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 999px;
  background: var(--accent);
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity var(--motion-duration-fast) var(--motion-ease),
    transform var(--motion-duration) var(--motion-ease);
}

.settings-menu-item:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.settings-menu-item:active {
  transform: scale(var(--motion-scale-press));
}

.settings-menu-item.active {
  background: var(--surface-active);
  color: var(--color-fg);
  font-weight: 600;
}

.settings-menu-item.active::before {
  opacity: 1;
  transform: scaleY(1);
}

.settings-menu-icon {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  color: var(--color-fg-subtle);
  transition: color var(--motion-duration-fast) var(--motion-ease);
}

.settings-menu-item.active .settings-menu-icon {
  color: var(--accent);
}

.settings-menu-label {
  flex: 1;
  min-width: 0;
}

.settings-menu-meta {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--color-muted);
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.settings-menu-meta.is-highlight {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.settings-menu-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--color-fg-subtle);
}

.settings-detail {
  border-radius: var(--radius-lg);
  padding: 20px 24px 24px;
  min-height: 440px;
}

.settings-empty-pane {
  min-height: 320px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--color-fg-muted);
  text-align: center;
}

.settings-empty-pane p {
  margin: 0;
  font-size: 13.5px;
}

.settings-pane-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pane-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border);
}

.pane-head-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}

.pane-head-text {
  min-width: 0;
}

.pane-head-text h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 700;
  color: var(--color-fg);
}

.section-desc {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.pane-summary-line {
  font-size: 12.5px;
  color: var(--text-secondary);
}

/* Unified Motion Transition for Right Detail Pane */
.settings-pane-enter-active {
  transition:
    opacity var(--motion-duration) var(--motion-ease),
    transform var(--motion-duration) var(--motion-ease);
}

.settings-pane-leave-active {
  transition:
    opacity var(--motion-duration-exit) var(--motion-ease-exit),
    transform var(--motion-duration-exit) var(--motion-ease-exit);
}

.settings-pane-enter-from {
  opacity: 0;
  transform: translate3d(0, var(--motion-shift-sm), 0);
}

.settings-pane-leave-to {
  opacity: 0;
  transform: translate3d(0, calc(var(--motion-shift-sm) * -1), 0);
}

/* ==================== Category Content Styles ==================== */
.glass-theme-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.theme-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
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
    border-color var(--motion-duration-fast) var(--motion-ease),
    background-color var(--motion-duration-fast) var(--motion-ease),
    transform var(--motion-duration-fast) var(--motion-ease);
}

.theme-card-btn:hover {
  background: var(--color-muted-hover);
  border-color: var(--border-strong);
  transform: translate3d(0, -1px, 0);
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

.accounts-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.group-sub-ops {
  display: flex;
  align-items: center;
  gap: 8px;
}

.accounts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 10px;
}

.account-tile {
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: background-color var(--motion-duration-fast) var(--motion-ease);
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

/* 首页排序 */
.order-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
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

/* 自定义音源 */
.source-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.source-toolbar.select-mode {
  justify-content: space-between;
  padding: 10px 14px;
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
  transition: background-color var(--motion-duration-fast) var(--motion-ease);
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

.pane-head + .setting-row {
  border-top: none;
  padding-top: 4px;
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
  padding: 12px 14px;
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
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease),
    color var(--motion-duration-fast) var(--motion-ease);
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
    border-color var(--motion-duration-fast) var(--motion-ease),
    background-color var(--motion-duration-fast) var(--motion-ease),
    color var(--motion-duration-fast) var(--motion-ease);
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

/* ==================== Narrow Window: Horizontal Scrollable Category Bar ==================== */
@media (max-width: 900px) {
  .settings-split {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .settings-menu {
    position: static;
    flex-direction: row;
    overflow-x: auto;
    gap: 6px;
    padding: 6px;
    scrollbar-width: none;
  }

  .settings-menu::-webkit-scrollbar {
    display: none;
    height: 0;
  }

  .settings-menu-item {
    width: auto;
    min-height: 36px;
    padding: 0 12px;
    flex-shrink: 0;
    white-space: nowrap;
  }

  .settings-menu-item::before {
    left: 10px;
    right: 10px;
    top: auto;
    bottom: 0;
    width: auto;
    height: 2.5px;
    transform: scaleX(0.4);
  }

  .settings-menu-item.active::before {
    transform: scaleX(1);
  }

  .settings-detail {
    padding: 16px;
    min-height: 320px;
  }
}
</style>
