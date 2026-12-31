<script setup lang="ts">
/**
 * 设置页（严格按 BRIEF 定稿：自定义音源在设置页分区）
 * 对照 Android SettingsScreen / SettingsCustomSourcesSection.kt 与 iOS SettingsView / AudioSourcesView / PlatformAccountsView：
 * 1. 顶部设置搜索过滤
 * 2. 第三方平台账号（五平台扫码登录 + Cookie 导入兜底 + 退出清理）
 * 3. 自定义音源分区（粘贴脚本 / 链接导入 / 批量导入 / 一键探活 / 恢复默认音源 / 多选删除 / 开关 / GD兜底说明 / 查看脚本）
 * 4. 外观与主题（浅色/深色/跟随系统、6 套平台预设主题、封面取色只作强调色、情绪进度条与高潮标记占位）
 * 5. 播放与歌词（默认音质、逐字歌词优先、喜马拉雅断点续播）
 * 6. 数据与运行环境（Tauri / 网页预览提示、导出本地歌单 JSON、清理搜索历史）
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { PlatformId, SourceScript } from '../../core';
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
  refreshSources,
  savePlatformAccount,
  showToast,
  THEME_PRESETS,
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

const qrPlatforms = computed(() => getQrLoginPlatforms());
const tauriEnv = computed(() => isTauriRuntime());

const enabledSourcesCount = computed(() => appStore.sources.filter((s) => s.enabled).length);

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
        <p class="page-sub">管理第三方平台扫码登录、自定义音源、外观主题与播放偏好</p>
      </div>
      <div class="settings-search">
        <Icons name="search" :size="15" />
        <input
          v-model="searchQuery"
          type="text"
          class="settings-search-input"
          placeholder="搜索设置项或关键词（如 音源、扫码、封面取色）…"
        />
        <button v-if="searchQuery" type="button" class="btn-icon" @click="searchQuery = ''">
          <Icons name="x" :size="13" />
        </button>
      </div>
    </header>

    <!-- 1. 第三方平台账号（五平台扫码登录） -->
    <section
      v-if="matchesSection(['账号', '登录', '扫码', 'Cookie', 'QQ', '酷狗', '网易云', 'B站', '哔哩哔哩', '喜马拉雅'])"
      id="settings-accounts"
      class="card section-card"
    >
      <div class="section-title-row">
        <div>
          <h2>第三方平台登录</h2>
          <p class="section-desc">
            支持 QQ音乐、酷狗、网易云、哔哩哔哩、喜马拉雅五平台扫码登录与 Cookie 手动导入
          </p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" @click="refreshAccounts">
          <Icons name="refresh" :size="14" />
          刷新状态
        </button>
      </div>

      <div class="accounts-grid">
        <div v-for="p in qrPlatforms" :key="p.id" class="account-tile card-subtle">
          <div class="acc-top">
            <span class="acc-dot" :style="{ background: getPlatformColor(p.id) }" />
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
              type="button"
              class="btn btn-outline btn-sm"
              @click="openCookieModal(p.id)"
            >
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
    </section>

    <!-- 2. 自定义音源分区（BRIEF 明确要求：自定义音源在设置页分区） -->
    <section
      v-if="matchesSection(['自定义音源', '音源', '脚本', 'LX', '探活', '默认音源', 'GD', '兜底'])"
      id="settings-sources"
      class="card section-card"
    >
      <div class="section-title-row">
        <div>
          <h2>自定义音源</h2>
          <p class="section-desc">
            已启用 {{ enabledSourcesCount }} / 共 {{ appStore.sources.length }} 个自定义音源 ·
            支持 LX 脚本 Worker 执行、默认源目录动态恢复与一键探活（超时自动关闭，可用自动开启）
          </p>
        </div>

        <button
          v-if="appStore.sources.length"
          type="button"
          class="btn btn-outline btn-sm"
          @click="
            sourceSelecting = !sourceSelecting;
            selectedSourceIds = new Set();
          "
        >
          {{ sourceSelecting ? '退出多选' : '多选删除' }}
        </button>
      </div>

      <!-- 多选工具条或主操作栏 -->
      <div v-if="sourceSelecting" class="source-toolbar select-mode">
        <span class="select-count">已选 {{ selectedSourceIds.size }} / {{ appStore.sources.length }} 个音源</span>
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
      </div>

      <p v-if="appStore.sourcesNotice" class="source-notice">
        {{ appStore.sourcesNotice }}
      </p>

      <!-- GD音乐台兜底源说明 -->
      <div class="gd-banner card-subtle">
        <div>
          <strong>GD音乐台兜底源 · 内置</strong>
          <p class="section-desc">
            播放竞速（直链 / 自定义源 / 跨平台并行）无结果时自动触发兜底，失败自动探活重试。
          </p>
        </div>
        <span class="badge badge-accent">内置兜底</span>
      </div>

      <!-- 音源列表 -->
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
        <p>暂无自定义音源，可点击「恢复默认音源」动态拉取默认源，或自行粘贴/链接导入脚本。</p>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="appStore.sourcesBusy"
          @click="confirmRestoreDefaults"
        >
          恢复默认音源
        </button>
      </div>
    </section>

    <!-- 3. 外观与主题 -->
    <section
      v-if="matchesSection(['主题', '外观', '毛玻璃', '午夜', 'OLED', '深色', '浅色', '封面取色', '强调色', '情绪进度条', '高潮', '动效', '减少动态'])"
      id="settings-appearance"
      class="card section-card"
    >
      <h2>外观与毛玻璃主题</h2>

      <div class="glass-theme-block">
        <div class="setting-label">桌面毛玻璃主题</div>
        <div class="setting-hint">支持午夜 OLED、极夜纯黑与晨曦浅色三种分级毛玻璃视觉方案</div>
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
            <div class="theme-card-desc">{{ t.desc }}</div>
          </button>
        </div>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label">跟随系统明暗</div>
          <div class="setting-hint">可切换为跟随操作系统深浅色模式或固定当前主题</div>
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
          <div class="setting-label">封面取色（强调色与氛围光晕）</div>
          <div class="setting-hint">
            从当前播放专辑封面提取主色作为按钮与高亮强调色，并柔和点缀毛玻璃背景光晕
          </div>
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
          <div class="setting-hint">
            在底部播放栏与播放页展示情绪色带与可点击跳转的高潮鼓起段
          </div>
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
          <div class="setting-label">减少动态效果（Reduced Motion）</div>
          <div class="setting-hint">
            关闭界面过渡动画与逐字扫光动效（同时自动尊重系统 prefers-reduced-motion 设置）
          </div>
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
    </section>

    <!-- 4. 播放与歌词 -->
    <section
      v-if="matchesSection(['播放', '音质', '歌词', '逐字', '喜马拉雅', '续播', '断点'])"
      id="settings-playback"
      class="card section-card"
    >
      <h2>播放与歌词</h2>

      <div class="setting-row wrap">
        <div>
          <div class="setting-label">音源检测目标音质</div>
          <div class="setting-hint">当前播放与下载引擎固定优先请求 320kbps，此项仅用于沉浸页手动检测音源时指定探测档位</div>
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
          <div class="setting-hint">存在逐词时间轴（如 QQ 音乐 QRC）时启用平滑逐字高亮</div>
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
          <div class="setting-hint">自动记住喜马拉雅节目播放进度，下次点击直接续播（不缓存音频文件）</div>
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
    </section>

    <!-- 5. 数据与运行环境 -->
    <section
      v-if="matchesSection(['数据', '备份', '搜索历史', '环境', 'Tauri', '预览', '关于'])"
      id="settings-system"
      class="card section-card"
    >
      <h2>数据与运行环境</h2>

      <div class="setting-row">
        <div>
          <div class="setting-label">当前运行环境</div>
          <div class="setting-hint">
            {{
              tauriEnv
                ? 'Tauri 2 桌面客户端环境，支持原生文件下载与完整网络请求能力。'
                : '当前处于浏览器网页预览模式，原生文件系统下载与跨域请求会按降级模式运行。'
            }}
          </div>
        </div>
        <span class="badge" :class="tauriEnv ? 'badge-success' : 'badge-warning'">
          {{ tauriEnv ? 'Tauri 桌面端' : '网页预览模式' }}
        </span>
      </div>

      <div class="setting-row">
        <div>
          <div class="setting-label">本地歌单与历史数据</div>
          <div class="setting-hint">
            导出本地歌单、我喜欢与收藏歌单为 JSON 文件，或清理顶栏搜索历史
          </div>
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
    </section>

    <!-- Cookie 手动导入弹窗 -->
    <Teleport to="body">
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

      <!-- 自定义音源导入弹窗 -->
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

      <!-- 音源脚本详情查看弹窗 -->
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
    </Teleport>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1040px;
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
  width: min(340px, 100%);
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: var(--glass-surface-control);
  border: 1px solid var(--glass-edge);
  box-shadow: var(--glass-inset-soft);
  color: var(--color-fg-muted);
}

.settings-search:focus-within {
  border-color: var(--color-secondary);
  background: var(--glass-surface-card-strong);
}

.glass-theme-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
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
  border: 2px solid var(--glass-edge);
  background: var(--glass-surface-control);
  box-shadow: var(--glass-inset-soft);
  text-align: left;
  transition:
    border-color var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard),
    transform var(--dur-fast) var(--ease-standard);
}

.theme-card-btn:hover {
  border-color: var(--glass-edge-strong);
  transform: translateY(-1px);
}

.theme-card-btn[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--glass-surface-row-active);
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

.theme-card-desc {
  font-size: 11.5px;
  color: var(--color-fg-muted);
  margin-top: 3px;
  line-height: 1.45;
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

.section-card {
  padding: 20px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.section-card h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 700;
}

.section-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.section-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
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
  padding-top: 12px;
  border-top: 1px solid var(--border);
}

.setting-row:first-of-type {
  border-top: none;
  padding-top: 0;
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

.inline-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--glass-surface-control);
  border: 1px solid var(--glass-edge);
}

.seg-btn {
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 12.5px;
  color: var(--color-fg-muted);
}

.seg-btn.active {
  background: var(--glass-surface-card-strong);
  color: var(--color-fg);
  font-weight: 600;
  box-shadow: var(--glass-inset-soft);
}

.preset-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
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
  padding: 7px 14px;
  border-radius: var(--radius-pill);
  background: var(--glass-surface-control);
  border: 1.5px solid var(--glass-edge);
  font-size: 13px;
  font-weight: 500;
  color: var(--color-fg-muted);
  transition: border-color var(--dur-fast) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.preset-chip:hover {
  border-color: var(--glass-edge-strong);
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
</style>
