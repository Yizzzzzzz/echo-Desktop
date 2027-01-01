import { reactive, ref, watch } from 'vue';
import {
  cancelDownload,
  clearListeningBuckets,
  deleteSources,
  discoverLanRooms,
  downloadTrack,
  getAccounts,
  getHomeSectionOrder,
  getStats,
  homeSectionDefaults,
  importSource,
  joinLanTogether,
  joinTogether,
  listSources,
  loadJSON,
  neteaseLikedSongIds,
  openDownloadDirectory,
  playDownloaded,
  player,
  probeSources,
  refreshAccountProfile,
  refreshMissingAccountProfiles,
  removeAccount,
  restoreDefaultSources,
  saveAccount,
  saveJSON,
  setHomeSectionOrder,
  setNeteaseSongLiked,
  setSourceEnabled,
  syncAccountPlaylists,
  type AccountPlaylist,
  type AccountState,
  type HomeGroup,
  type LanEvent,
  type LanRoom,
  type PlatformId,
  type Playlist,
  type SourceScript,
  type Track,
} from '../../core';
import { QQPlaylistSyncError } from '../../core/accountPlaylists';
import { clearLegacyResumes, clearRecent, trackIdentity } from '../../core/store';
import { onSourcesChanged } from '../../core/sources';
import { resumable } from '../../core/player';
import { extractCoverAccent, type ExtractedAccent } from '../utils/coverColor';
import {
  getPlatformLabel,
  getQrLoginPlatforms,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';

import { closeDecision, resolveTheme, themePreference, type CloseMode, type GlassThemeId, type ColorModePref } from '../../core/desktop';
export type { GlassThemeId, ColorModePref };

export type ThemePresetId =
  | 'echoDefault'
  | 'qqGreen'
  | 'neteaseRed'
  | 'kugouBlue'
  | 'bilibiliPink'
  | 'deepBlack'
  | 'wisteria';

export type AudioQualityPref = 'standard' | 'high' | 'very-high' | 'lossless';

export interface GlassThemeMeta {
  id: GlassThemeId;
  name: string;
  desc: string;
  swatches: [string, string, string];
}

export const GLASS_THEMES: GlassThemeMeta[] = [
  {
    id: 'midnight',
    name: '午夜深色',
    desc: '沉静纯色暗面与克制对比，长时间聆听舒适聚焦',
    swatches: ['#111318', '#1A1E29', '#22C55E'],
  },
  {
    id: 'oled',
    name: '极夜纯黑',
    desc: '纯黑 OLED 纯色背景，低光节能与高对比度',
    swatches: ['#000000', '#111318', '#22C55E'],
  },
  {
    id: 'light',
    name: '晨曦浅色',
    desc: '清爽浅色纯色表面，明亮清晰阅读体验',
    swatches: ['#F6F7F9', '#FFFFFF', '#15803D'],
  },
];

export interface ThemePresetMeta {
  id: ThemePresetId;
  name: string;
  lightSwatch: string;
  darkSwatch: string;
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  { id: 'echoDefault', name: 'Echo 翡翠（默认）', lightSwatch: '#15803D', darkSwatch: '#22C55E' },
  { id: 'qqGreen', name: 'QQ绿', lightSwatch: '#146B41', darkSwatch: '#31C27C' },
  { id: 'neteaseRed', name: '网易云红', lightSwatch: '#AE1B18', darkSwatch: '#FF6B63' },
  { id: 'kugouBlue', name: '酷狗蓝', lightSwatch: '#0760B0', darkSwatch: '#5CB8FF' },
  { id: 'bilibiliPink', name: 'B站粉', lightSwatch: '#A62452', darkSwatch: '#FF8AB0' },
  { id: 'deepBlack', name: '深邃黑', lightSwatch: '#1A1C1E', darkSwatch: '#E8EAED' },
  { id: 'wisteria', name: '紫藤', lightSwatch: '#6842B5', darkSwatch: '#C7B0FF' },
];

export interface RemotePlaylistRef {
  id: string;
  platform: PlatformId;
  title: string;
  cover?: string;
  trackCount?: number;
  isXimalayaAlbum?: boolean;
  syncedKind?: AccountPlaylist['kind'];
}

export type LibrarySection = AccountPlaylist['kind'] | 'playlist' | 'album'
  | 'netease-cloud' | 'netease-artists' | 'netease-albums' | 'bili-watchlater'
  | 'xm-liked' | 'xm-following' | 'xm-resume';

export type RouteTarget =
  | { name: 'home' }
  | { name: 'library'; tab?: string; section?: LibrarySection }
  | { name: 'downloads' }
  | { name: 'liked' }
  | { name: 'playlist'; playlistId: string }
  | { name: 'remote-playlist'; playlist: RemotePlaylistRef }
  | { name: 'discover'; tab?: 'square' | 'charts' }
  | {
      name: 'creator';
      platform: 'netease' | 'bilibili' | 'ximalaya';
      id: string;
      nameHint?: string;
      avatarHint?: string;
    }
  | {
      name: 'album';
      platform: 'netease';
      id: string;
      titleHint?: string;
      coverHint?: string;
    }
  | { name: 'together' }
  | { name: 'stats' }
  | { name: 'settings'; section?: string };

export interface DownloadRecord {
  id: string;
  transferId?: string;
  track: Track;
  status: 'downloading' | 'done' | 'error' | 'cancelled';
  cancelling?: boolean;
  savedPath?: string;
  error?: string;
  updatedAt: number;
}

export interface SyncedPlaylistBucket {
  items: AccountPlaylist[];
  loading: boolean;
  error: string;
  syncedAt: number;
}

export interface XimalayaResumeEntry {
  trackId: string;
  albumId?: string;
  title: string;
  artist: string;
  cover?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
  track: Track;
}

export interface PlayEventRecord {
  trackId: string;
  platform: string;
  title: string;
  artist: string;
  playedAt: number;
  seconds: number;
}

export interface ToastItem {
  id: number;
  type: 'info' | 'success' | 'error';
  message: string;
}

export interface TogetherLogItem {
  id: number;
  time: string;
  text: string;
  level: 'info' | 'error' | 'sync';
}

export interface TogetherMember {
  id: string;
  name: string;
  role?: string;
}

interface PersistedSettings {
  closeMode: CloseMode;
  glassTheme: GlassThemeId;
  colorMode: ColorModePref;
  themePreset: ThemePresetId;
  coverAccentEnabled: boolean;
  moodProgressEnabled: boolean;
  preferWordLyrics: boolean;
  reducedMotion: boolean;
  audioQuality: AudioQualityPref;
  ximalayaResumeEnabled: boolean;
  sidebarCollapsed: boolean;
  playlistsExpanded: boolean;
  sidebarPlaylistTab: 'created' | 'collected';
  togetherServer: string;
  togetherNickname: string;
}

const KEYS = {
  settings: 'echo.pc.settings.v1',
  localPlaylists: 'echo.pc.localPlaylists.v1',
  likedTracks: 'echo.pc.likedTracks.v1',
  favoritePlaylists: 'echo.pc.favoritePlaylists.v1',
  pinnedPlaylists: 'echo.pc.pinnedPlaylists.v1',
  searchHistory: 'echo.pc.searchHistory.v1',
  downloads: 'echo.pc.downloads.v1',
  ximalayaResumes: 'echo.pc.ximalayaResumes.v1',
  playEvents: 'echo.pc.playEvents.v1',
  recentTracks: 'echo.pc.recentTracks.v1',
};

const DEFAULT_SETTINGS: PersistedSettings = {
  glassTheme: 'midnight',
  colorMode: 'system',
  closeMode: 'ask',
  themePreset: 'echoDefault',
  coverAccentEnabled: true,
  moodProgressEnabled: true,
  preferWordLyrics: true,
  reducedMotion: false,
  audioQuality: 'high',
  ximalayaResumeEnabled: true,
  sidebarCollapsed: false,
  playlistsExpanded: true,
  sidebarPlaylistTab: 'created',
  togetherServer: '',
  togetherNickname: '',
};

function loadInitialSettings(): PersistedSettings {
  const saved = loadJSON<Partial<PersistedSettings>>(KEYS.settings, {});
  const merged: PersistedSettings = {
    ...DEFAULT_SETTINGS,
    ...saved,
  };
  Object.assign(merged, themePreference(saved));
  merged.closeMode = closeDecision(saved.closeMode);
  if (!saved.themePreset) {
    merged.themePreset = 'echoDefault';
  }
  return merged;
}

let toastSeq = 1;
let togetherLogSeq = 1;
let initialized = false;
let togetherConn: { send: (e: any) => void; close: () => void } | null = null;
let lanConn: {
  close(): void;
  control(type: 'play' | 'pause' | 'next' | 'previous' | 'seek' | 'sync', seconds?: number): void;
} | null = null;
const playlistSyncTokens: Record<string, number> = {};

function createTransferId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function loadAllHomeOrders(): Record<HomeGroup, string[]> {
  const groups = Object.keys(homeSectionDefaults) as HomeGroup[];
  const out = {} as Record<HomeGroup, string[]>;
  for (const g of groups) {
    try {
      out[g] = getHomeSectionOrder(g);
    } catch {
      out[g] = [...homeSectionDefaults[g]];
    }
  }
  return out;
}
function quality() {
  const pref = appStore.settings.audioQuality;
  return pref === 'standard' ? '128k' : pref === 'lossless' ? 'flac' : '320k';
}

function nowTimeStr(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function trackKey(track: Track | undefined | null): string {
  if (!track) return '';
  return trackIdentity(track);
}

export const appStore = reactive({
  // 导航历史栈
  history: [{ name: 'home' }] as RouteTarget[],
  historyIndex: 0,

  // 界面面板状态
  nowPlayingOpen: false,
  nowPlayingFocusLyrics: false,
  queueOpen: false,
  qrModalPlatform: null as PlatformId | null,
  qrModalForceRescan: false,
  addToPlaylistTracks: null as Track[] | null,
  onAddedToLiked: null as (() => void) | null,
  createPlaylistModalOpen: false,
  biliPartsModal: null as { bvid: string; title: string } | null,

  // 持久化设置
  settings: loadInitialSettings(),

  // 当前封面取色结果（仅作强调色与柔和氛围光晕）
  effectiveDark: true,
  extractedAccent: null as ExtractedAccent | null,

  // 本地资料库
  localPlaylists: loadJSON<Playlist[]>(KEYS.localPlaylists, []),
  likedTracks: loadJSON<Track[]>(KEYS.likedTracks, []),
  favoritePlaylists: loadJSON<RemotePlaylistRef[]>(KEYS.favoritePlaylists, []),
  pinnedPlaylists: loadJSON<RemotePlaylistRef[]>(KEYS.pinnedPlaylists, []),
  searchHistory: loadJSON<string[]>(KEYS.searchHistory, []),
  downloads: loadJSON<DownloadRecord[]>(KEYS.downloads, []),
  ximalayaResumes: loadJSON<Record<string, XimalayaResumeEntry>>(KEYS.ximalayaResumes, {}),
  playEvents: loadJSON<PlayEventRecord[]>(KEYS.playEvents, []),
  localRecent: loadJSON<Track[]>(KEYS.recentTracks, []),

  // 核心账号与音源响应式镜像
  accounts: {} as Record<string, AccountState>,
  accountProfileErrors: {} as Record<string, string>,
  refreshingProfiles: false,
  refreshingPlatformProfile: {} as Record<string, boolean>,
  syncedPlaylists: {} as Record<string, SyncedPlaylistBucket>,
  neteaseRemoteLikedIds: [] as string[],
  neteaseRemoteLikedLoaded: false,
  homeOrders: loadAllHomeOrders(),
  sources: [] as SourceScript[],
  sourcesBusy: false,
  sourcesProbing: false,
  sourcesNotice: '',

  // 统计刷新版本
  statsVersion: 0,

  // 一起听状态（云房间）
  together: {
    connected: false,
    connecting: false,
    role: 'none' as 'none' | 'host' | 'listener',
    server: '',
    room: '',
    nickname: '',
    allowListenerControl: true,
    joinSecret: '',
    members: [] as TogetherMember[],
    error: '',
    notice: '',
    logs: [] as TogetherLogItem[],
  },

  // 局域网一起听状态（LAN）
  lanTogether: {
    discovering: false,
    discoveredOnce: false,
    discoverError: '',
    rooms: [] as LanRoom[],
    status: 'idle' as
      | 'idle'
      | 'connecting'
      | 'syncing'
      | 'connected'
      | 'reconnecting'
      | 'closed'
      | 'error',
    address: '',
    roomId: '',
    nickname: '',
    members: [] as string[],
    queue: [] as Track[],
    error: '',
    notice: '',
    logs: [] as TogetherLogItem[],
  },

  // 通知 Toast
  toasts: [] as ToastItem[],
});

export const searchInputRef = ref<HTMLInputElement | null>(null);

export function setSearchInputEl(el: HTMLInputElement | null): void {
  searchInputRef.value = el;
}

export function currentRoute(): RouteTarget {
  return appStore.history[appStore.historyIndex] ?? { name: 'home' };
}

export function canGoBack(): boolean {
  return appStore.historyIndex > 0;
}

export function canGoForward(): boolean {
  return appStore.historyIndex < appStore.history.length - 1;
}

export function navigate(target: RouteTarget): void {
  const cur = currentRoute();
  if (JSON.stringify(cur) === JSON.stringify(target)) return;
  appStore.history = appStore.history.slice(0, appStore.historyIndex + 1);
  appStore.history.push(target);
  appStore.historyIndex = appStore.history.length - 1;
}

export function replaceCurrentRoute(target: RouteTarget): void {
  const cur = currentRoute();
  if (JSON.stringify(cur) === JSON.stringify(target)) return;
  appStore.history[appStore.historyIndex] = target;
}

export function goBack(): void {
  if (canGoBack()) appStore.historyIndex -= 1;
}

export function goForward(): void {
  if (canGoForward()) appStore.historyIndex += 1;
}

export function showToast(message: string, type: ToastItem['type'] = 'info', durationMs = 3400): void {
  const id = toastSeq++;
  appStore.toasts.push({ id, type, message });
  if (appStore.toasts.length > 4) {
    appStore.toasts.shift();
  }
  window.setTimeout(() => {
    const idx = appStore.toasts.findIndex((t) => t.id === id);
    if (idx !== -1) appStore.toasts.splice(idx, 1);
  }, durationMs);
}

export function dismissToast(id: number): void {
  const idx = appStore.toasts.findIndex((t) => t.id === id);
  if (idx !== -1) appStore.toasts.splice(idx, 1);
}

function persistLocal(write: () => void): boolean {
  try {
    write();
    return true;
  } catch (err) {
    showToast(`本地保存失败：${toChineseError(err)}`, 'error');
    return false;
  }
}

function persistSettings(): void {
  persistLocal(() => saveJSON(KEYS.settings, appStore.settings));
}

export function resolveEffectiveGlassTheme(): GlassThemeId {
  const dark = typeof window === 'undefined' || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true);
  return resolveTheme(appStore.settings.colorMode, appStore.settings.glassTheme, dark);
}

function computeDarkMode(): boolean {
  return resolveEffectiveGlassTheme() !== 'light';
}

export function applyThemeToDocument(): void {
  if (typeof document === 'undefined') return;
  const theme = resolveEffectiveGlassTheme();
  const dark = theme !== 'light';
  appStore.effectiveDark = dark;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-color-mode', dark ? 'dark' : 'light');
  root.setAttribute('data-accent-preset', appStore.settings.themePreset || 'echoDefault');

  if (appStore.settings.reducedMotion) {
    root.setAttribute('data-reduced-motion', 'true');
  } else {
    root.removeAttribute('data-reduced-motion');
  }

  // 封面取色仅作强调色，不影响纯色背景
  if (appStore.settings.coverAccentEnabled && appStore.extractedAccent) {
    root.style.setProperty('--accent', appStore.extractedAccent.hex);
    root.style.setProperty('--color-accent', appStore.extractedAccent.hex);
    root.style.setProperty('--color-accent-hover', appStore.extractedAccent.hex);
    root.style.setProperty('--accent-rgb', appStore.extractedAccent.rgb);
    root.style.setProperty('--accent-contrast', appStore.extractedAccent.contrast);
    root.style.setProperty('--color-on-accent', appStore.extractedAccent.contrast);
    root.style.setProperty('--accent-soft', `rgba(${appStore.extractedAccent.rgb}, ${dark ? 0.16 : 0.11})`);
    root.style.setProperty('--accent-soft-hover', `rgba(${appStore.extractedAccent.rgb}, ${dark ? 0.24 : 0.18})`);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--color-accent');
    root.style.removeProperty('--color-accent-hover');
    root.style.removeProperty('--accent-rgb');
    root.style.removeProperty('--accent-contrast');
    root.style.removeProperty('--color-on-accent');
    root.style.removeProperty('--accent-soft');
    root.style.removeProperty('--accent-soft-hover');
  }
}

export async function refreshCoverAccentForCurrentTrack(): Promise<void> {
  const cover = player.state.current?.cover;
  if (!appStore.settings.coverAccentEnabled || !cover) {
    appStore.extractedAccent = null;
    applyThemeToDocument();
    return;
  }
  const accent = await extractCoverAccent(cover, computeDarkMode());
  if (player.state.current?.cover === cover) {
    appStore.extractedAccent = accent;
    applyThemeToDocument();
  }
}

export function updateSettings<K extends keyof PersistedSettings>(key: K, value: PersistedSettings[K]): void {
  appStore.settings[key] = value;
  if (key === 'glassTheme') {
    appStore.settings.colorMode = value === 'light' ? 'light' : 'dark';
  } else if (key === 'colorMode') {
    if (value === 'light') {
      appStore.settings.glassTheme = 'light';
    } else if (value === 'dark' && appStore.settings.glassTheme === 'light') {
      appStore.settings.glassTheme = 'midnight';
    }
  }
  persistSettings();
  if (key === 'audioQuality') player.setQuality(quality());
  if (
    key === 'glassTheme' ||
    key === 'colorMode' ||
    key === 'themePreset' ||
    key === 'coverAccentEnabled' ||
    key === 'reducedMotion'
  ) {
    applyThemeToDocument();
    if (key !== 'reducedMotion') {
      void refreshCoverAccentForCurrentTrack();
    }
  }
}

/* ==================== 账号管理与扫码登录 ==================== */

export function refreshAccounts(): void {
  try {
    appStore.accounts = { ...getAccounts() };
  } catch (err) {
    showToast(`读取账号状态失败：${toChineseError(err)}`, 'error');
  }
}

export function openAccountQrModal(
  preferredPlatform?: PlatformId,
  opts?: { forceRescan?: boolean },
): void {
  appStore.qrModalForceRescan = Boolean(opts?.forceRescan);
  if (preferredPlatform) {
    appStore.qrModalPlatform = preferredPlatform;
    return;
  }
  const platforms = getQrLoginPlatforms();
  const firstUnlogged = platforms.find((p) => !appStore.accounts[p.id]?.cookie);
  appStore.qrModalPlatform = firstUnlogged?.id ?? platforms[0]?.id ?? 'qq';
}

export function savePlatformAccount(account: AccountState): void {
  try {
    saveAccount(account);
    if (appStore.accounts[account.platform]?.cookie !== account.cookie) {
      delete appStore.syncedPlaylists[account.platform];
    }
    delete appStore.accountProfileErrors[account.platform];
    refreshAccounts();
    void syncPlatformPlaylists(account.platform, { silent: true });
    if (account.platform === 'netease') {
      void syncNeteaseRemoteLikedIds();
    }
  } catch (err) {
    showToast(`保存账号失败：${toChineseError(err)}`, 'error');
    throw err;
  }
}

export function logoutPlatformAccount(platform: PlatformId): void {
  try {
    removeAccount(platform);
    delete appStore.accountProfileErrors[platform];
    playlistSyncTokens[platform] = (playlistSyncTokens[platform] ?? 0) + 1;
    delete appStore.syncedPlaylists[platform];
    if (platform === 'netease') {
      appStore.neteaseRemoteLikedIds = [];
      appStore.neteaseRemoteLikedLoaded = false;
    }
    refreshAccounts();
    showToast('已退出该平台账号并清除本地凭据', 'success');
  } catch (err) {
    showToast(`退出登录失败：${toChineseError(err)}`, 'error');
  }
}

export async function refreshPlatformAccountProfile(
  platform: PlatformId,
  opts?: { silent?: boolean },
): Promise<AccountState | null> {
  if (!appStore.accounts[platform]?.cookie) return null;
  if (appStore.refreshingPlatformProfile[platform]) return null;
  appStore.refreshingPlatformProfile[platform] = true;
  try {
    const updated = await refreshAccountProfile(platform);
    delete appStore.accountProfileErrors[platform];
    refreshAccounts();
    if (!opts?.silent) {
      showToast(`${getPlatformLabel(platform)}账号资料已更新`, 'success');
    }
    return updated;
  } catch (err) {
    // core 契约：有效部分可能已保存但缺字段仍会抛错，需重新读取最新账号状态
    refreshAccounts();
    const msg = toChineseError(err, '刷新账号资料失败');
    appStore.accountProfileErrors[platform] = msg;
    if (!opts?.silent) {
      showToast(`${getPlatformLabel(platform)}刷新资料失败：${msg}`, 'error', 4800);
    }
    return null;
  } finally {
    appStore.refreshingPlatformProfile[platform] = false;
  }
}

export async function runStartupProfileRefresh(): Promise<void> {
  if (appStore.refreshingProfiles) return;
  const loggedIn = Object.values(appStore.accounts).filter((a) => a && a.cookie);
  if (!loggedIn.length) return;
  appStore.refreshingProfiles = true;
  try {
    const results = await refreshMissingAccountProfiles();
    refreshAccounts();
    if (!results.length) return;
    const failed: string[] = [];
    for (const item of results) {
      if (item.error) {
        const msg = toChineseError(item.error, '获取头像或昵称失败');
        appStore.accountProfileErrors[item.platform] = msg;
        failed.push(`${getPlatformLabel(item.platform)}（${msg}）`);
      } else {
        delete appStore.accountProfileErrors[item.platform];
      }
    }
    if (failed.length) {
      showToast(`部分账号资料补拉失败：${failed.join('；')}`, 'error', 5600);
    }
  } catch (err) {
    showToast(`自动补拉账号资料失败：${toChineseError(err)}`, 'error', 4800);
  } finally {
    appStore.refreshingProfiles = false;
  }
}

export async function refreshAllLoggedInProfiles(): Promise<void> {
  if (appStore.refreshingProfiles) return;
  const loggedPlatforms = getQrLoginPlatforms()
    .map((p) => p.id)
    .filter((id) => Boolean(appStore.accounts[id]?.cookie));
  if (!loggedPlatforms.length) {
    showToast('当前没有已登录的平台账号', 'info');
    return;
  }
  appStore.refreshingProfiles = true;
  try {
    const failed: string[] = [];
    await Promise.all(
      loggedPlatforms.map(async (platform) => {
        const acc = await refreshPlatformAccountProfile(platform, { silent: true });
        if (!acc && appStore.accountProfileErrors[platform]) {
          failed.push(`${getPlatformLabel(platform)}（${appStore.accountProfileErrors[platform]}）`);
        }
      }),
    );
    if (failed.length) {
      showToast(`部分账号资料刷新失败：${failed.join('；')}`, 'error', 5600);
    } else {
      showToast(`已刷新 ${loggedPlatforms.length} 个平台账号资料`, 'success');
    }
  } finally {
    appStore.refreshingProfiles = false;
  }
}

export async function syncPlatformPlaylists(
  platform: PlatformId,
  opts?: { silent?: boolean },
): Promise<AccountPlaylist[]> {
  if (!appStore.accounts[platform]?.cookie) {
    delete appStore.syncedPlaylists[platform];
    return [];
  }
  const token = (playlistSyncTokens[platform] ?? 0) + 1;
  playlistSyncTokens[platform] = token;
  const existing = appStore.syncedPlaylists[platform];
  const bucket: SyncedPlaylistBucket = existing
    ? existing
    : reactive<SyncedPlaylistBucket>({ items: [], loading: false, error: '', syncedAt: 0 });
  appStore.syncedPlaylists[platform] = bucket;
  bucket.loading = true;
  bucket.error = '';

  try {
    const list = await syncAccountPlaylists(platform);
    if (playlistSyncTokens[platform] !== token || !appStore.accounts[platform]?.cookie) {
      return [];
    }
    bucket.items = list;
    bucket.error = '';
    bucket.syncedAt = Date.now();
    if (!opts?.silent) {
      showToast(`${getPlatformLabel(platform)}已同步 ${list.length} 个歌单`, 'success');
    }
    return list;
  } catch (err) {
    if (playlistSyncTokens[platform] !== token || !appStore.accounts[platform]?.cookie) {
      return [];
    }
    // QQ 两路独立，保留本次已成功的歌单。全部失败时沿用当前账号上次的列表。
    if (err instanceof QQPlaylistSyncError && err.items.length) {
      bucket.items = err.items;
      bucket.syncedAt = Date.now();
    }
    const msg = toChineseError(err, '同步平台歌单失败');
    bucket.error = msg;
    if (!opts?.silent) {
      showToast(`${getPlatformLabel(platform)}歌单同步失败：${msg}`, 'error', 4800);
    }
    return bucket.items;
  } finally {
    if (playlistSyncTokens[platform] === token) {
      bucket.loading = false;
    }
  }
}

export async function syncAllLoggedInPlaylists(opts?: { silent?: boolean }): Promise<void> {
  const loggedPlatforms = getQrLoginPlatforms()
    .map((p) => p.id)
    .filter((id) => Boolean(appStore.accounts[id]?.cookie));
  if (!loggedPlatforms.length) {
    if (!opts?.silent) showToast('暂无已登录平台可同步歌单', 'info');
    return;
  }
  await Promise.allSettled(
    loggedPlatforms.map((platform) => syncPlatformPlaylists(platform, { silent: true })),
  );
  if (!opts?.silent) {
    const errors = loggedPlatforms
      .map((p) => (appStore.syncedPlaylists[p]?.error ? getPlatformLabel(p) : ''))
      .filter(Boolean);
    if (errors.length) {
      showToast(`部分平台歌单同步失败（${errors.join('、')}），详情见「我的」`, 'error', 4600);
    } else {
      showToast(`已完成 ${loggedPlatforms.length} 个平台的歌单同步`, 'success');
    }
  }
}

export async function syncNeteaseRemoteLikedIds(): Promise<void> {
  if (!appStore.accounts.netease?.cookie) {
    appStore.neteaseRemoteLikedIds = [];
    appStore.neteaseRemoteLikedLoaded = false;
    return;
  }
  try {
    const ids = await neteaseLikedSongIds();
    if (!appStore.accounts.netease?.cookie) return;
    appStore.neteaseRemoteLikedIds = ids;
    appStore.neteaseRemoteLikedLoaded = true;
  } catch {
    // 非阻塞同步，失败不覆写已有状态
  }
}

export function isNeteaseRemoteLiked(track: Track | undefined | null): boolean {
  if (!track || track.platform !== 'netease') return false;
  return appStore.neteaseRemoteLikedIds.includes(track.platformId);
}

export async function toggleNeteaseRemoteLike(track: Track): Promise<void> {
  if (track.platform !== 'netease') return;
  if (!appStore.accounts.netease?.cookie) {
    showToast('请先登录网易云音乐账号后再同步红心', 'error');
    return;
  }
  const currentlyLiked = isNeteaseRemoteLiked(track);
  try {
    await setNeteaseSongLiked(track.platformId, !currentlyLiked);
    await syncNeteaseRemoteLikedIds();
    showToast(
      currentlyLiked
        ? `已取消网易云红心「${track.title}」`
        : `已同步红心到网易云「${track.title}」`,
      'success',
    );
  } catch (err) {
    showToast(`网易云红心操作失败：${toChineseError(err)}`, 'error', 4600);
  }
}

/* ==================== 首页栏目排序 ==================== */

export function updateHomeSectionOrder(group: HomeGroup, ids: readonly string[]): string[] {
  try {
    const next = setHomeSectionOrder(ids, group);
    appStore.homeOrders[group] = next;
    return next;
  } catch (err) {
    showToast(`保存首页排序失败：${toChineseError(err)}`, 'error');
    return appStore.homeOrders[group];
  }
}

export function resetHomeSectionOrder(group: HomeGroup): string[] {
  try {
    const next = setHomeSectionOrder([], group);
    appStore.homeOrders[group] = next;
    showToast('已恢复该分组默认排序', 'success');
    return next;
  } catch (err) {
    showToast(`恢复默认排序失败：${toChineseError(err)}`, 'error');
    return appStore.homeOrders[group];
  }
}

export function getPrimaryLoggedInAccount(): AccountState | null {
  const priority = getQrLoginPlatforms().map((p) => p.id);
  const entries = Object.values(appStore.accounts)
    .filter((a) => a && a.cookie)
    .sort((a, b) => {
      const scoreA = (a.avatar ? 2 : 0) + (a.nickname ? 1 : 0);
      const scoreB = (b.avatar ? 2 : 0) + (b.nickname ? 1 : 0);
      if (scoreA !== scoreB) return scoreB - scoreA;
      const ia = priority.indexOf(a.platform);
      const ib = priority.indexOf(b.platform);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  return entries[0] ?? null;
}

/* ==================== 自定义音源 ==================== */

export function refreshSources(): void {
  try {
    appStore.sources = [...listSources()];
  } catch (err) {
    showToast(`读取自定义音源失败：${toChineseError(err)}`, 'error');
  }
}

export async function handleRestoreDefaultSources(): Promise<void> {
  if (appStore.sourcesBusy) return;
  appStore.sourcesBusy = true;
  appStore.sourcesNotice = '正在从默认源目录拉取并恢复默认音源…';
  try {
    const updated = await restoreDefaultSources();
    appStore.sources = [...updated];
    appStore.sourcesNotice = `恢复完成，当前共 ${updated.length} 个自定义音源`;
    showToast(appStore.sourcesNotice, 'success');
  } catch (err) {
    const msg = `恢复默认音源失败：${toChineseError(err)}`;
    appStore.sourcesNotice = msg;
    showToast(msg, 'error');
  } finally {
    appStore.sourcesBusy = false;
  }
}

export async function handleProbeSources(): Promise<void> {
  if (appStore.sourcesProbing) return;
  appStore.sourcesProbing = true;
  appStore.sourcesNotice = '正在并行探活全部音源…';
  try {
    const updated = await probeSources();
    appStore.sources = [...updated];
    const enabledCount = updated.filter((s) => s.enabled).length;
    const availableCount = updated.filter((s) => s.probe?.status === 'available').length;
    appStore.sourcesNotice = `探活完成：可用 ${availableCount} 个，已启用 ${enabledCount} / 共 ${updated.length} 个音源（可用自动开启、不可用自动关闭；手动停用或全部失败时保持原状态）`;
    showToast(appStore.sourcesNotice, availableCount > 0 ? 'success' : 'error');
  } catch (err) {
    const msg = `一键探活失败：${toChineseError(err)}`;
    appStore.sourcesNotice = msg;
    showToast(msg, 'error');
  } finally {
    appStore.sourcesProbing = false;
  }
}

export async function handleImportSource(textOrUrl: string): Promise<SourceScript> {
  const created = await importSource(textOrUrl);
  refreshSources();
  showToast(`已导入音源「${created.name}」`, 'success');
  return created;
}

export function handleDeleteSources(ids: string[]): void {
  if (ids.length === 0) return;
  try {
    const before = listSources().length;
    const remaining = deleteSources(ids);
    appStore.sources = [...remaining];
    showToast(`已删除 ${before - remaining.length} 个音源`, before === remaining.length ? 'info' : 'success');
  } catch (err) {
    showToast(`删除音源失败：${toChineseError(err)}`, 'error');
  }
}

export function handleToggleSource(id: string, enabled: boolean): void {
  try {
    setSourceEnabled(id, enabled);
    refreshSources();
  } catch (err) {
    showToast(`切换音源状态失败：${toChineseError(err)}`, 'error');
  }
}

/* ==================== 歌单与收藏 ==================== */

function saveLibrary<K extends 'localPlaylists' | 'likedTracks' | 'favoritePlaylists' | 'pinnedPlaylists' | 'downloads' | 'searchHistory' | 'playEvents'>(key: K, next: typeof appStore[K]) {
  if (!persistLocal(() => saveJSON(KEYS[key], next))) return false;
  appStore[key] = next;
  return true;
}

function replacePlaylist(target: Playlist, changes: Partial<Playlist>) {
  return saveLibrary('localPlaylists', appStore.localPlaylists.map(p => p.id === target.id ? { ...p, ...changes } : p));
}

export function isTrackLiked(track: Track | undefined | null): boolean {
  if (!track) return false;
  const k = trackKey(track);
  return appStore.likedTracks.some((t) => trackKey(t) === k);
}

export function openTrackPlaylistModal(track: Track): void {
  appStore.onAddedToLiked = null;
  appStore.addToPlaylistTracks = [track];
}

export function addTracksToLiked(tracks: Track[]): boolean {
  const seen = new Set(appStore.likedTracks.map(trackKey));
  const additions: Track[] = [];
  for (const track of tracks) {
    const key = trackKey(track);
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push({ ...track });
  }
  if (!additions.length) {
    showToast('所选歌曲已在「我喜欢」中');
    return true;
  }
  if (!saveLibrary('likedTracks', [...additions, ...appStore.likedTracks])) return false;
  showToast(`已添加 ${additions.length} 首歌曲到「我喜欢」`, 'success');
  return true;
}

export function toggleLikeTrack(track: Track): void {
  const k = trackKey(track);
  const idx = appStore.likedTracks.findIndex((t) => trackKey(t) === k);
  const next = appStore.likedTracks.slice();
  if (idx >= 0) next.splice(idx, 1);
  else next.unshift({ ...track });
  if (!saveLibrary('likedTracks', next)) return;
  if (idx >= 0) showToast(`已从「我喜欢」移除「${track.title}」`, 'info');
  else showToast(`已收藏「${track.title}」到我喜欢`, 'success');
}

export function createLocalPlaylist(rawName: string): { ok: boolean; error?: string; playlist?: Playlist } {
  const name = rawName.trim();
  if (!name) return { ok: false, error: '歌单名称不能为空哦' };
  if (name === '我喜欢的音乐' || name === '我喜欢') {
    return { ok: false, error: `该名称已保留为「${name}」，请换一个名称` };
  }
  if (appStore.localPlaylists.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: '已存在同名歌单，请换一个名称' };
  }
  const playlist: Playlist = {
    id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    tracks: [],
  };
  if (!saveLibrary('localPlaylists', [playlist, ...appStore.localPlaylists])) return { ok: false, error: '歌单保存失败' };
  showToast(`已创建歌单「${name}」`, 'success');
  return { ok: true, playlist };
}

export function renameLocalPlaylist(playlistId: string, rawName: string): { ok: boolean; error?: string } {
  const name = rawName.trim();
  if (!name) return { ok: false, error: '歌单名称不能为空哦' };
  if (name === '我喜欢的音乐' || name === '我喜欢') {
    return { ok: false, error: `该名称已保留为「${name}」，请换一个名称` };
  }
  const target = appStore.localPlaylists.find((p) => p.id === playlistId);
  if (!target) return { ok: false, error: '未找到目标歌单' };
  if (appStore.localPlaylists.some((p) => p.id !== playlistId && p.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: '已存在同名歌单，请换一个名称' };
  }
  if (!replacePlaylist(target, { name })) return { ok: false, error: '歌单保存失败' };
  showToast(`歌单已重命名为「${name}」`, 'success');
  return { ok: true };
}

export function deleteLocalPlaylist(playlistId: string): void {
  const idx = appStore.localPlaylists.findIndex((p) => p.id === playlistId);
  if (idx < 0) return;
  const next = appStore.localPlaylists.slice();
  const [removed] = next.splice(idx, 1);
  if (!saveLibrary('localPlaylists', next)) return;
  const cur = currentRoute();
  if (cur.name === 'playlist' && cur.playlistId === playlistId) {
    navigate({ name: 'library' });
  }
  showToast(`已删除歌单「${removed.name}」`, 'info');
}

export function addTracksToPlaylist(playlistId: string, tracks: Track[]): number {
  const target = appStore.localPlaylists.find((p) => p.id === playlistId);
  if (!target) {
    showToast('目标歌单不存在', 'error');
    return 0;
  }
  const existing = new Set(target.tracks.map((t) => trackKey(t)));
  const next = target.tracks.slice();
  let added = 0;
  for (const t of tracks) {
    const k = trackKey(t);
    if (!existing.has(k)) {
      next.push({ ...t });
      existing.add(k);
      added++;
    }
  }
  if (added > 0) {
    if (!replacePlaylist(target, { tracks: next })) return 0;
    showToast(`已添加 ${added} 首曲目到「${target.name}」`, 'success');
  } else {
    showToast(`曲目已在「${target.name}」中`, 'info');
  }
  return added;
}

export function removeTracksFromPlaylist(playlistId: string, trackKeys: Set<string>): void {
  const target = appStore.localPlaylists.find((p) => p.id === playlistId);
  if (!target) return;
  const before = target.tracks.length;
  const tracks = target.tracks.filter((t) => !trackKeys.has(trackKey(t)));
  if (!replacePlaylist(target, { tracks })) return;
  const removed = before - tracks.length;
  if (removed > 0) showToast(`已从歌单移除 ${removed} 首曲目`, 'info');
}

export function isPlatformLikedPlaylist(item: RemotePlaylistRef): boolean {
  if (item.syncedKind) return item.syncedKind === 'liked';
  return !!appStore.syncedPlaylists[item.platform]?.items.some(
    p => p.kind === 'liked' && p.id === item.id,
  );
}

export function isFavoritePlaylist(platform: PlatformId, id: string): boolean {
  return appStore.favoritePlaylists.some((p) => p.platform === platform && p.id === id);
}

export function toggleFavoritePlaylist(refItem: RemotePlaylistRef): void {
  const idx = appStore.favoritePlaylists.findIndex((p) => p.platform === refItem.platform && p.id === refItem.id);
  const next = appStore.favoritePlaylists.slice();
  if (idx >= 0) next.splice(idx, 1);
  else next.unshift({ ...refItem });
  if (!saveLibrary('favoritePlaylists', next)) return;
  if (idx >= 0) showToast(`已取消收藏「${refItem.title}」`, 'info');
  else showToast(`已收藏歌单「${refItem.title}」`, 'success');
}

export function isPlaylistPinned(platform: PlatformId, id: string): boolean {
  return appStore.pinnedPlaylists.some((p) => p.platform === platform && p.id === id);
}

export function togglePinPlaylist(refItem: RemotePlaylistRef): void {
  const idx = appStore.pinnedPlaylists.findIndex(
    (p) => p.platform === refItem.platform && p.id === refItem.id,
  );
  const next = appStore.pinnedPlaylists.slice();
  if (idx >= 0) {
    next.splice(idx, 1);
  } else {
    next.push({ ...refItem });
  }
  if (!saveLibrary('pinnedPlaylists', next)) return;
  if (idx >= 0) showToast(`已从侧栏取消固定「${refItem.title}」`, 'info');
  else showToast(`已固定「${refItem.title}」到侧栏`, 'success');
}

export function unpinPlaylist(platform: PlatformId, id: string): void {
  const target = appStore.pinnedPlaylists.find((p) => p.platform === platform && p.id === id);
  if (!target) return;
  const next = appStore.pinnedPlaylists.filter((p) => !(p.platform === platform && p.id === id));
  if (!saveLibrary('pinnedPlaylists', next)) return;
  showToast(`已从侧栏取消固定「${target.title}」`, 'info');
}

/* ==================== 搜索历史 ==================== */

export function pushSearchHistory(keyword: string): void {
  const clean = keyword.trim();
  if (!clean) return;
  saveLibrary('searchHistory', [clean, ...appStore.searchHistory.filter((k) => k !== clean)].slice(0, 15));
}

export function removeSearchHistoryItem(keyword: string): void {
  saveLibrary('searchHistory', appStore.searchHistory.filter((k) => k !== keyword));
}

export function clearSearchHistory(): void {
  if (!saveLibrary('searchHistory', [])) return;
  showToast('已清空搜索历史', 'info');
}

/* ==================== 播放、下载与喜马拉雅断点续播 ==================== */

function pushLocalRecent(track: Track): void {
  const k = trackKey(track);
  appStore.localRecent = [{ ...track }, ...appStore.localRecent.filter((t) => trackKey(t) !== k)].slice(0, 100);
  saveJSON(KEYS.recentTracks, appStore.localRecent);
}

export function getMergedRecentTracks(): Track[] {
  let coreRecent: Track[] = [];
  try {
    coreRecent = getStats().recent ?? [];
  } catch {
    coreRecent = [];
  }
  const seen = new Set<string>();
  const merged: Track[] = [];
  for (const t of [...appStore.localRecent, ...coreRecent]) {
    const k = trackKey(t);
    if (!seen.has(k)) {
      seen.add(k);
      merged.push(t);
    }
  }
  return merged;
}

export function clearLocalRecentTracks(): void {
  if (!persistLocal(() => {
    saveJSON(KEYS.recentTracks, []);
    clearRecent();
  })) return;
  appStore.localRecent = [];
  appStore.statsVersion++;
  showToast('已清空本地最近播放记录', 'info');
}

export async function playTrackList(tracks: Track[], startIndex = 0): Promise<void> {
  if (!tracks.length) {
    showToast('当前列表没有可播放的曲目', 'error');
    return;
  }
  const safeIdx = Math.max(0, Math.min(Math.trunc(startIndex) || 0, tracks.length - 1));
  if (player.room && !player.room.allowed()) {
    showToast('当前房间不允许听众控制播放', 'error');
    return;
  }
  try {
    await player.playTracks(tracks, safeIdx);
  } catch (err) {
    showToast(`播放失败：${toChineseError(err)}`, 'error');
  }
}

export function enqueueTrack(track: Track): void {
  if (player.room && !player.room.allowed()) {
    showToast('当前房间不允许听众修改队列', 'error');
    return;
  }
  if (!player.state.queue.length) {
    void playTrackList([track], 0);
    return;
  }
  player.state.queue.push(track);
  showToast(`已将「${track.title}」加入播放队列`, 'success');
}

export function isTrackDownloading(track: Track): boolean {
  const key = trackKey(track);
  return appStore.downloads.some(d => d.status === 'downloading' && trackKey(d.track) === key);
}

export async function startDownloadTrack(track: Track, transferId?: string): Promise<void> {
  if (isXimalayaPlatform(track.platform)) {
    showToast('喜马拉雅节目禁止下载与本地音频缓存', 'error');
    return;
  }
  if (isTrackDownloading(track)) {
    showToast('该曲目正在下载', 'info');
    return;
  }
  const id = `${trackKey(track)}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const rec = reactive<DownloadRecord>({
    id,
    transferId,
    track: { ...track },
    status: 'downloading',
    cancelling: false,
    updatedAt: Date.now(),
  });
  const next = [rec, ...appStore.downloads];
  if (!saveLibrary('downloads', next.slice(0, 200))) return;
  showToast(`正在下载「${track.title}」…`, 'info');

  try {
    const savedPath = transferId
      ? await downloadTrack(track, quality(), transferId)
      : await downloadTrack(track, quality());
    rec.status = 'done';
    rec.cancelling = false;
    rec.savedPath = savedPath;
    rec.error = undefined;
    showToast(`下载完成：${savedPath}`, 'success');
  } catch (err) {
    const errMsg = toChineseError(err, '下载失败');
    if (rec.cancelling || /取消|cancel/i.test(errMsg)) {
      rec.status = 'cancelled';
      rec.error = errMsg;
      showToast(`已取消下载「${track.title}」`, 'info');
    } else {
      rec.status = 'error';
      rec.error = errMsg;
      showToast(`下载失败（${track.title}）：${rec.error}`, 'error');
    }
    rec.cancelling = false;
  }
  rec.updatedAt = Date.now();
  // Disk transfer and saving its history can fail independently.
  saveLibrary('downloads', appStore.downloads.slice());
}

/** UI 统一发起可取消下载：先生成并保留 transferId 再调用 downloadTrack */
export function requestDownloadTrack(track: Track): Promise<void> {
  return startDownloadTrack(track, createTransferId());
}

export async function cancelDownloadTask(recordId: string): Promise<void> {
  const rec = appStore.downloads.find((d) => d.id === recordId);
  if (!rec || rec.status !== 'downloading') return;
  if (!rec.transferId) {
    showToast('该下载记录缺少传输编号，无法取消', 'error');
    return;
  }
  if (rec.cancelling) return;
  rec.cancelling = true;
  try {
    await cancelDownload(rec.transferId);
    showToast(`正在取消下载「${rec.track.title}」，等待清理临时文件…`, 'info');
  } catch (err) {
    rec.cancelling = false;
    showToast(`取消下载失败：${toChineseError(err)}`, 'error', 4600);
  }
}

export async function playDownloadedRecord(rec: DownloadRecord): Promise<void> {
  if (!rec.savedPath) {
    showToast('该记录没有有效的本地文件路径', 'error');
    return;
  }
  if (player.room && !player.room.allowed()) {
    showToast('当前房间不允许听众控制播放', 'error');
    return;
  }
  try {
    await playDownloaded(rec.track, rec.savedPath);
  } catch (err) {
    showToast(`本地播放失败：${toChineseError(err)}`, 'error', 4800);
  }
}

export async function openDownloadsFolder(): Promise<void> {
  try {
    await openDownloadDirectory();
  } catch (err) {
    showToast(`打开下载目录失败：${toChineseError(err)}`, 'error', 4600);
  }
}

export function removeDownloadRecord(id: string): void {
  saveLibrary('downloads', appStore.downloads.filter((d) => d.id !== id));
}

export function clearXimalayaResumes(): void {
  if (!persistLocal(() => {
    clearLegacyResumes();
    saveJSON(KEYS.ximalayaResumes, {});
  })) return;
  appStore.ximalayaResumes = {};
  showToast('已清除全部喜马拉雅断点续播记录', 'info');
}

export function getXimalayaResumeForTrack(track: Track): XimalayaResumeEntry | null {
  if (!appStore.settings.ximalayaResumeEnabled || !isXimalayaPlatform(track.platform)) return null;
  return appStore.ximalayaResumes[trackKey(track)] ?? null;
}

export function getLatestXimalayaResumeForAlbum(albumId: string): XimalayaResumeEntry | null {
  if (!appStore.settings.ximalayaResumeEnabled) return null;
  const matches = Object.values(appStore.ximalayaResumes)
    .filter((entry) => entry.albumId === albumId && resumable(entry.positionSec, entry.durationSec))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return matches[0] ?? null;
}

export function clearLocalPlayEvents(): void {
  if (!saveLibrary('playEvents', [])) return;
  appStore.statsVersion += 1;
  showToast('已清空本地听歌事件明细', 'info');
}

export function clearAllListeningStats(): void {
  try {
    // 契约：先调用 clearListeningBuckets，成功后清内存 playEvents 并递增 statsVersion，不写回旧明细
    clearListeningBuckets();
    appStore.playEvents = [];
    appStore.statsVersion += 1;
    showToast('已清空全部听歌统计数据（已保留最近播放记录）', 'success');
  } catch (err) {
    showToast(`清空听歌统计失败：${toChineseError(err)}`, 'error', 4800);
  }
}

/* ==================== 一起听（云房间 + 局域网房间） ==================== */

export function isAnyTogetherConnected(): boolean {
  return (
    appStore.together.connected ||
    appStore.lanTogether.status === 'connected' ||
    appStore.lanTogether.status === 'syncing'
  );
}

export function getActiveTogetherSummary(): string {
  if (appStore.together.connected) {
    return `一起听 · ${appStore.together.members.length || 1}人`;
  }
  if (appStore.lanTogether.status === 'connected') {
    return `局域网 · ${appStore.lanTogether.members.length || 1}人`;
  }
  if (appStore.lanTogether.status === 'syncing' || appStore.lanTogether.status === 'reconnecting') {
    return appStore.lanTogether.status === 'reconnecting' ? '局域网重连中' : '局域网同步中';
  }
  return '一起听';
}

function pushLanLog(text: string, level: TogetherLogItem['level'] = 'info'): void {
  appStore.lanTogether.logs.unshift({
    id: togetherLogSeq++,
    time: nowTimeStr(),
    text,
    level,
  });
  if (appStore.lanTogether.logs.length > 60) {
    appStore.lanTogether.logs.length = 60;
  }
}

export async function discoverLanTogetherRooms(): Promise<LanRoom[]> {
  if (appStore.lanTogether.discovering) return appStore.lanTogether.rooms;
  appStore.lanTogether.discovering = true;
  appStore.lanTogether.discoverError = '';
  try {
    const rooms = await discoverLanRooms();
    appStore.lanTogether.rooms = rooms;
    appStore.lanTogether.discoveredOnce = true;
    pushLanLog(
      rooms.length ? `发现 ${rooms.length} 个局域网一起听房间` : '未发现广播中的局域网房间',
      'info',
    );
    return rooms;
  } catch (err) {
    const msg = toChineseError(err, '局域网房间发现失败');
    appStore.lanTogether.discoverError = msg;
    appStore.lanTogether.discoveredOnce = true;
    pushLanLog(`局域网发现失败：${msg}`, 'error');
    showToast(`局域网发现失败：${msg}`, 'error', 4600);
    return [];
  } finally {
    appStore.lanTogether.discovering = false;
  }
}

export function connectLanTogetherRoom(opts: {
  address: string;
  name: string;
  roomId?: string;
}): void {
  const address = opts.address.trim();
  const name = opts.name.trim() || 'Echo听友';
  const roomId = opts.roomId?.trim() || undefined;
  if (!address) {
    appStore.lanTogether.error = '请输入局域网房间地址（如 192.168.1.10:18080）';
    showToast(appStore.lanTogether.error, 'error');
    return;
  }

  // 契约：不要同时挂两个房间
  disconnectTogetherRoom(true);
  disconnectLanTogetherRoom(true);

  appStore.settings.togetherNickname = name;
  persistSettings();

  appStore.lanTogether.status = 'connecting';
  appStore.lanTogether.address = address;
  appStore.lanTogether.roomId = roomId || '';
  appStore.lanTogether.nickname = name;
  appStore.lanTogether.members = [];
  appStore.lanTogether.queue = [];
  appStore.lanTogether.error = '';
  appStore.lanTogether.notice = `正在连接局域网房间 ${address}…`;
  pushLanLog(`尝试连接局域网房间 ${address}${roomId ? `（${roomId}）` : ''}`);

  try {
    lanConn = joinLanTogether({
      address,
      name,
      roomId,
      onEvent: (event: LanEvent) => handleLanTogetherEvent(event),
    });
  } catch (err) {
    const msg = toChineseError(err, '加入局域网房间失败');
    appStore.lanTogether.status = 'error';
    appStore.lanTogether.error = msg;
    appStore.lanTogether.notice = '';
    pushLanLog(`加入失败：${msg}`, 'error');
    showToast(`加入局域网房间失败：${msg}`, 'error', 4800);
  }
}

export function disconnectLanTogetherRoom(silent = false): void {
  const hadConn = Boolean(lanConn);
  if (lanConn) {
    try {
      lanConn.close();
    } catch {
      // ignore close errors
    }
    lanConn = null;
  }
  const prevAddr = appStore.lanTogether.address;
  appStore.lanTogether.status = 'idle';
  appStore.lanTogether.members = [];
  appStore.lanTogether.queue = [];
  appStore.lanTogether.notice = '';
  if (!silent && hadConn) {
    pushLanLog(`已退出局域网房间 ${prevAddr}`);
    showToast('已退出局域网一起听房间', 'info');
  }
}

export function sendLanTogetherControl(
  type: 'play' | 'pause' | 'next' | 'previous' | 'seek' | 'sync',
  seconds?: number,
): void {
  if (!lanConn) {
    showToast('尚未连接局域网房间', 'error');
    return;
  }
  try {
    lanConn.control(type, seconds);
    const labelMap: Record<typeof type, string> = {
      play: '播放',
      pause: '暂停',
      next: '下一首',
      previous: '上一首',
      seek: '跳转进度',
      sync: '重新同步',
    };
    pushLanLog(`已发送局域网控制指令：${labelMap[type]}`, 'sync');
  } catch (err) {
    const msg = toChineseError(err, '局域网控制指令发送失败');
    appStore.lanTogether.error = msg;
    pushLanLog(`控制失败：${msg}`, 'error');
    showToast(`局域网控制失败：${msg}`, 'error', 4600);
  }
}

function handleLanTogetherEvent(event: LanEvent): void {
  if (!event) return;
  if (event.roomId) appStore.lanTogether.roomId = event.roomId;

  switch (event.type) {
    case 'connecting':
      appStore.lanTogether.status = 'connecting';
      appStore.lanTogether.error = '';
      appStore.lanTogether.notice = event.message || '正在连接局域网房间…';
      pushLanLog(appStore.lanTogether.notice);
      break;
    case 'syncing':
      appStore.lanTogether.status = 'syncing';
      appStore.lanTogether.error = '';
      appStore.lanTogether.notice = event.message || '正在校时与同步播放状态…';
      pushLanLog(appStore.lanTogether.notice, 'sync');
      break;
    case 'connected':
      appStore.lanTogether.status = 'connected';
      appStore.lanTogether.error = '';
      appStore.lanTogether.notice = event.message || '已同步局域网房间';
      pushLanLog(appStore.lanTogether.notice, 'sync');
      showToast('局域网一起听已同步', 'success', 2400);
      break;
    case 'reconnecting':
      appStore.lanTogether.status = 'reconnecting';
      appStore.lanTogether.notice = event.message || '连接中断，正在尝试重连…';
      pushLanLog(appStore.lanTogether.notice, 'error');
      break;
    case 'closed':
      lanConn = null;
      appStore.lanTogether.status = 'closed';
      appStore.lanTogether.members = [];
      appStore.lanTogether.notice = event.message || '局域网房间连接已关闭';
      pushLanLog(appStore.lanTogether.notice);
      break;
    case 'error': {
      const msg = toChineseError(event.message, '局域网房间连接异常');
      appStore.lanTogether.error = msg;
      if (appStore.lanTogether.status !== 'connected') {
        appStore.lanTogether.status = 'error';
      }
      pushLanLog(`错误：${msg}`, 'error');
      showToast(`局域网一起听异常：${msg}`, 'error', 4800);
      break;
    }
    case 'queue':
      if (Array.isArray(event.queue)) {
        appStore.lanTogether.queue = event.queue;
        pushLanLog(`已同步播放队列（${event.queue.length} 首）`, 'sync');
      }
      break;
    case 'room':
      if (Array.isArray(event.members)) {
        appStore.lanTogether.members = event.members;
      }
      if (event.message) {
        pushLanLog(event.message, 'sync');
      }
      break;
  }
}

function pushTogetherLog(text: string, level: TogetherLogItem['level'] = 'info'): void {
  appStore.together.logs.unshift({
    id: togetherLogSeq++,
    time: nowTimeStr(),
    text,
    level,
  });
  if (appStore.together.logs.length > 60) {
    appStore.together.logs.length = 60;
  }
}

export function connectTogetherRoom(opts: {
  server: string;
  room: string;
  name: string;
  role: 'host' | 'listener';
}): void {
  const rawRoom = opts.room.trim();
  const isInvite = /^echo(?:-debug)?:\/\/listen-together\//i.test(rawRoom);
  const room = isInvite ? rawRoom : rawRoom.toUpperCase();
  let server = opts.server.trim();
  if (/example\.com/i.test(server)) server = '';
  const name = opts.name.trim() || 'Echo听友';

  if (server && !/^(wss?|https?):\/\//i.test(server)) {
    appStore.together.error = '服务器地址格式无效，请输入 ws://、wss://、http:// 或 https:// 开头地址，或留空使用默认服务器';
    showToast(appStore.together.error, 'error');
    return;
  }
  if (opts.role === 'listener' && !room) {
    appStore.together.error = '请输入房间号，或粘贴邀请信息';
    showToast(appStore.together.error, 'error');
    return;
  }

  disconnectLanTogetherRoom(true);
  disconnectTogetherRoom(true);

  appStore.settings.togetherServer = server;
  appStore.settings.togetherNickname = name;
  persistSettings();

  appStore.together.connecting = true;
  appStore.together.connected = false;
  appStore.together.error = '';
  appStore.together.notice =
    opts.role === 'host' && !room ? '正在创建一起听房间…' : '正在连接云端一起听房间…';
  appStore.together.server = server;
  appStore.together.room = isInvite ? '' : room;
  appStore.together.nickname = name;
  appStore.together.role = 'none';
  appStore.together.members = [];
  appStore.together.joinSecret = '';
  pushTogetherLog(
    opts.role === 'host' && !room
      ? '尝试创建一起听房间'
      : `尝试加入一起听房间${isInvite ? '（邀请链接）' : ` ${room}`}`,
  );

  try {
    togetherConn = joinTogether({
      server,
      room,
      name,
      onEvent: (event: any) => handleTogetherEvent(event),
    });
  } catch (err) {
    const msg = `连接一起听房间失败：${toChineseError(err)}`;
    appStore.together.connecting = false;
    appStore.together.connected = false;
    appStore.together.role = 'none';
    appStore.together.error = msg;
    appStore.together.notice = '';
    pushTogetherLog(msg, 'error');
    showToast(msg, 'error');
  }
}

export function disconnectTogetherRoom(silent = false): void {
  if (togetherConn) {
    try {
      togetherConn.close();
    } catch {
      // ignore close errors
    }
    togetherConn = null;
  }
  const prevRoom = appStore.together.room;
  appStore.together.connected = false;
  appStore.together.connecting = false;
  appStore.together.role = 'none';
  appStore.together.members = [];
  appStore.together.joinSecret = '';
  appStore.together.notice = '';
  if (!silent && prevRoom) {
    pushTogetherLog(`已离开房间 ${prevRoom}`);
    showToast(`已退出一起听房间 ${prevRoom}`, 'info');
  }
}

/** @deprecated 播放控件仍调用此接口。播放器已发布播放、暂停和跳转事件。 */
export function broadcastTogetherState(action: 'play' | 'pause' | 'seek' | 'sync'): void {
  if (action === 'sync' && player.room && !player.room.listener()) player.room.publish('SET_QUEUE');
}

function handleTogetherEvent(event: any): void {
  if (!event || typeof event !== 'object') return;
  const type = String(event.type ?? '');

  if (type === 'error') {
    const msg = toChineseError(event.message ?? event.error, '一起听连接异常');
    const wasConnected = appStore.together.connected;
    appStore.together.connecting = false;
    if (!wasConnected) appStore.together.connected = false;
    appStore.together.error = msg;
    pushTogetherLog(`连接错误：${msg}`, 'error');
    showToast(`一起听异常：${msg}`, 'error');
    return;
  }

  if (type === 'room_closed' || type === 'disconnected' || event.state?.roomStatus === 'closed') {
    appStore.together.joinSecret = '';
    appStore.together.connecting = false;
    appStore.together.connected = false;
    appStore.together.role = 'none';
    appStore.together.members = [];
    appStore.together.notice = type === 'disconnected' ? '房间连接已断开' : '房间已关闭';
    pushTogetherLog(appStore.together.notice, 'error');
    return;
  }

  const state = event.state ?? event.result?.applied?.state;
  if (state && typeof state === 'object') {
    const firstConnect = !appStore.together.connected;
    appStore.together.connecting = false;
    appStore.together.connected = true;
    appStore.together.error = '';
    const roomId = String(event.roomId ?? state.roomId ?? appStore.together.room ?? '');
    if (roomId) appStore.together.room = roomId;
    if (event.server) appStore.together.server = event.server;
    appStore.together.allowListenerControl = state.settings?.allowMemberControl === true;
    if (typeof event.joinSecret === 'string' && event.joinSecret) {
      appStore.together.joinSecret = event.joinSecret;
    }
    const role = String(event.role ?? '').toLowerCase();
    if (role === 'controller' || role === 'host') appStore.together.role = 'host';
    else if (role) appStore.together.role = 'listener';
    else if (appStore.together.role === 'none') appStore.together.role = 'listener';
    if (Array.isArray(state.members)) {
      appStore.together.members = state.members.map((m: any, idx: number) =>
        typeof m === 'string'
          ? { id: `${idx}_${m}`, name: m }
          : {
              id: String(m.userUuid ?? m.id ?? idx),
              name: String(m.nickname ?? m.name ?? '成员'),
              role:
                String(m.role ?? '').toLowerCase() === 'controller' ||
                (state.controllerUserUuid && m.userUuid === state.controllerUserUuid)
                  ? 'host'
                  : 'listener',
            },
      );
    }
    appStore.together.notice = appStore.together.room
      ? `已加入房间 ${appStore.together.room}`
      : '已连接一起听房间';
    if (firstConnect) pushTogetherLog(appStore.together.notice, 'sync');
  }
}

/* ==================== 全局初始化与播放器监听 ==================== */

export function initAppStore(): void {
  if (initialized) return;
  initialized = true;

  applyThemeToDocument();
  refreshAccounts();
  refreshSources();
  appStore.homeOrders = loadAllHomeOrders();
  if (!appStore.localRecent.length && getStats().recent.length) appStore.localRecent = getStats().recent;
  void runStartupProfileRefresh();
  void syncAllLoggedInPlaylists({ silent: true });
  if (appStore.accounts.netease?.cookie) {
    void syncNeteaseRemoteLikedIds();
  }

  if (appStore.downloads.some((d) => d.status === 'downloading')) {
    for (const d of appStore.downloads) {
      if (d.status === 'downloading') {
        d.status = 'error';
        d.error = '下载已中断（应用重启），可点击重试';
        d.updatedAt = Date.now();
      }
    }
    saveLibrary('downloads', appStore.downloads.slice(0, 200));
  }

  if (typeof window !== 'undefined' && window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener?.('change', () => {
      if (appStore.settings.colorMode === 'system') {
        applyThemeToDocument();
        void refreshCoverAccentForCurrentTrack();
      }
    });
  }

  player.setQuality(quality());
  player.onStorageError = err => showToast(`保存播放记录失败：${toChineseError(err)}`, 'error');
  player.resume = {
    read(track) {
      if (!appStore.settings.ximalayaResumeEnabled) return 0;
      const entry = appStore.ximalayaResumes[trackKey(track)];
      const pos = loadJSON<number>('xm.resume.' + track.platformId, entry?.positionSec ?? 0);
      return resumable(pos, track.durationSec || entry?.durationSec || 0) ? pos : 0;
    },
    write(track, positionSec, durationSec) {
      if (!appStore.settings.ximalayaResumeEnabled) return;
      const trackId = trackKey(track);
      saveJSON('xm.resume.' + track.platformId, positionSec);
      if (!positionSec) delete appStore.ximalayaResumes[trackId];
      else appStore.ximalayaResumes[trackId] = {
        trackId, albumId: track.raw?.albumId, title: track.title, artist: track.artist,
        cover: track.cover, positionSec, durationSec, updatedAt: Date.now(), track: { ...track },
      };
      saveJSON(KEYS.ximalayaResumes, appStore.ximalayaResumes);
    },
  };
  player.restoreQueue();
  onSourcesChanged(items => {
    appStore.sources = items;
    player.sourcesChanged();
  });
  player.onListening = ({ track, recent, firstCount, countedAt, listenedMs }) => {
    appStore.statsVersion++;
    if (recent) pushLocalRecent(track);
    if (countedAt == null) return;
    const trackId = trackKey(track);
    if (firstCount) {
      appStore.playEvents.unshift({
        trackId, platform: track.platform, title: track.title, artist: track.artist,
        playedAt: countedAt, seconds: listenedMs / 1000,
      });
      if (appStore.playEvents.length > 2000) appStore.playEvents.length = 2000;
    } else {
      const event = appStore.playEvents[0];
      // A clear during playback must not resurrect a previously counted event.
      if (!event || event.trackId !== trackId || event.playedAt !== countedAt) return;
      event.seconds = listenedMs / 1000;
    }
    saveJSON(KEYS.playEvents, appStore.playEvents);
  };

  watch(() => player.state.current, () => void refreshCoverAccentForCurrentTrack(), { immediate: true });
  // QueueDrawer splices in place and adjusts the index synchronously. Observe
  // after both mutations, ignoring whole queue replacements by start/applyRoom.
  watch(() => ({ queue: player.state.queue, tracks: player.state.queue.slice(), index: player.state.index }),
    (next, prev) => {
      if (next.queue !== prev.queue || next.tracks.length === prev.tracks.length) return;
      if (player.room && !player.room.allowed()) {
        player.state.queue = prev.tracks;
        player.state.index = prev.index;
        showToast('当前房间不允许听众修改队列', 'error');
        return;
      }
      player.queueChanged();
    });

  watch(
    () => player.state.error,
    (errMsg) => {
      if (errMsg) {
        showToast(`播放失败：${toChineseError(errMsg)}`, 'error', 4800);
      }
    },
  );
}
