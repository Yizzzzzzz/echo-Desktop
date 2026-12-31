import { reactive, ref, watch } from 'vue';
import {
  deleteSources,
  downloadTrack,
  getAccounts,
  getStats,
  importSource,
  joinTogether,
  listSources,
  loadJSON,
  player,
  probeSources,
  removeAccount,
  restoreDefaultSources,
  saveAccount,
  saveJSON,
  setSourceEnabled,
  type AccountState,
  type PlatformId,
  type Playlist,
  type SourceScript,
  type Track,
} from '../../core';
import { extractCoverAccent, type ExtractedAccent } from '../utils/coverColor';
import { getQrLoginPlatforms, isXimalayaPlatform, toChineseError } from '../utils/format';

export type GlassThemeId = 'midnight' | 'oled' | 'light';

export type ThemePresetId =
  | 'echoDefault'
  | 'qqGreen'
  | 'neteaseRed'
  | 'kugouBlue'
  | 'bilibiliPink'
  | 'deepBlack'
  | 'wisteria';

export type ColorModePref = 'system' | 'light' | 'dark';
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
    name: '午夜 OLED（推荐）',
    desc: '深靛蓝午夜底色与毛玻璃光晕，长时间聆听舒适聚焦',
    swatches: ['#0D0E21', '#4F46E5', '#22C55E'],
  },
  {
    id: 'oled',
    name: '极夜纯黑',
    desc: '纯黑 OLED 低光节能，极致深邃对比度',
    swatches: ['#000000', '#5B53F0', '#22C55E'],
  },
  {
    id: 'light',
    name: '晨曦浅色',
    desc: '高透光雾面浅色玻璃，明亮清晰阅读体验',
    swatches: ['#EAEEF8', '#4338CA', '#15803D'],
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
}

export type RouteTarget =
  | { name: 'home' }
  | { name: 'library'; tab?: string }
  | { name: 'liked' }
  | { name: 'playlist'; playlistId: string }
  | { name: 'remote-playlist'; playlist: RemotePlaylistRef }
  | { name: 'together' }
  | { name: 'stats' }
  | { name: 'settings'; section?: string };

export interface DownloadRecord {
  id: string;
  track: Track;
  status: 'downloading' | 'done' | 'error';
  savedPath?: string;
  error?: string;
  updatedAt: number;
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
  searchHistory: 'echo.pc.searchHistory.v1',
  downloads: 'echo.pc.downloads.v1',
  ximalayaResumes: 'echo.pc.ximalayaResumes.v1',
  playEvents: 'echo.pc.playEvents.v1',
  recentTracks: 'echo.pc.recentTracks.v1',
};

const DEFAULT_SETTINGS: PersistedSettings = {
  glassTheme: 'midnight',
  colorMode: 'dark',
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
  // Migrate older persisted settings seamlessly to default Midnight glass theme
  if (!saved.glassTheme) {
    merged.glassTheme = saved.colorMode === 'light' ? 'light' : 'midnight';
  }
  if (!saved.themePreset) {
    merged.themePreset = 'echoDefault';
  }
  return merged;
}

let toastSeq = 1;
let togetherLogSeq = 1;
let initialized = false;
let togetherConn: { send: (e: any) => void; close: () => void } | null = null;
let lastTrackedPosition = 0;
let pendingResumeSeek: { trackKey: string; sec: number } | null = null;

function nowTimeStr(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function trackKey(track: Track | undefined | null): string {
  if (!track) return '';
  return `${track.platform}:${track.platformId || track.id}`;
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
  createPlaylistModalOpen: false,

  // 持久化设置
  settings: loadInitialSettings(),

  // 当前封面取色结果（仅作强调色与柔和氛围光晕）
  effectiveDark: true,
  extractedAccent: null as ExtractedAccent | null,

  // 本地资料库
  localPlaylists: loadJSON<Playlist[]>(KEYS.localPlaylists, []),
  likedTracks: loadJSON<Track[]>(KEYS.likedTracks, []),
  favoritePlaylists: loadJSON<RemotePlaylistRef[]>(KEYS.favoritePlaylists, []),
  searchHistory: loadJSON<string[]>(KEYS.searchHistory, []),
  downloads: loadJSON<DownloadRecord[]>(KEYS.downloads, []),
  ximalayaResumes: loadJSON<Record<string, XimalayaResumeEntry>>(KEYS.ximalayaResumes, {}),
  playEvents: loadJSON<PlayEventRecord[]>(KEYS.playEvents, []),
  localRecent: loadJSON<Track[]>(KEYS.recentTracks, []),

  // 核心账号与音源响应式镜像
  accounts: {} as Record<string, AccountState>,
  sources: [] as SourceScript[],
  sourcesBusy: false,
  sourcesProbing: false,
  sourcesNotice: '',

  // 统计刷新版本
  statsVersion: 0,

  // 一起听状态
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

function persistSettings(): void {
  saveJSON(KEYS.settings, appStore.settings);
}

function resolveEffectiveGlassTheme(): GlassThemeId {
  if (appStore.settings.colorMode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia) {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      if (!prefersDark) return 'light';
      return appStore.settings.glassTheme === 'oled' ? 'oled' : 'midnight';
    }
    return 'midnight';
  }
  return appStore.settings.glassTheme;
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

  // 封面取色仅作强调色与柔和环境光晕，不破坏毛玻璃基底可读性
  if (appStore.settings.coverAccentEnabled && appStore.extractedAccent) {
    root.style.setProperty('--accent', appStore.extractedAccent.hex);
    root.style.setProperty('--color-accent', appStore.extractedAccent.hex);
    root.style.setProperty('--accent-rgb', appStore.extractedAccent.rgb);
    root.style.setProperty('--accent-contrast', appStore.extractedAccent.contrast);
    root.style.setProperty('--color-on-accent', appStore.extractedAccent.contrast);
    root.style.setProperty('--accent-soft', `rgba(${appStore.extractedAccent.rgb}, ${dark ? 0.19 : 0.13})`);
    root.style.setProperty('--accent-soft-hover', `rgba(${appStore.extractedAccent.rgb}, ${dark ? 0.28 : 0.21})`);
    root.style.setProperty('--ambient-c2', appStore.extractedAccent.hex);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--color-accent');
    root.style.removeProperty('--accent-rgb');
    root.style.removeProperty('--accent-contrast');
    root.style.removeProperty('--color-on-accent');
    root.style.removeProperty('--accent-soft');
    root.style.removeProperty('--accent-soft-hover');
    root.style.removeProperty('--ambient-c2');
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
    refreshAccounts();
  } catch (err) {
    showToast(`保存账号失败：${toChineseError(err)}`, 'error');
    throw err;
  }
}

export function logoutPlatformAccount(platform: PlatformId): void {
  try {
    removeAccount(platform);
    refreshAccounts();
    showToast('已退出该平台账号并清除本地凭据', 'success');
  } catch (err) {
    showToast(`退出登录失败：${toChineseError(err)}`, 'error');
  }
}

export function getPrimaryLoggedInAccount(): AccountState | null {
  const entries = Object.values(appStore.accounts).filter((a) => a && a.cookie);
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
    appStore.sourcesNotice = `探活完成：可用 ${availableCount} 个，已启用 ${enabledCount} / 共 ${updated.length} 个音源（可用自动开启、不可用自动关闭；手动停用与全部超时时保持原状态）`;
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
    const remaining = deleteSources(ids);
    appStore.sources = [...remaining];
    showToast(`已删除 ${ids.length} 个音源`, 'success');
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

export function isTrackLiked(track: Track | undefined | null): boolean {
  if (!track) return false;
  const k = trackKey(track);
  return appStore.likedTracks.some((t) => trackKey(t) === k);
}

export function toggleLikeTrack(track: Track): void {
  const k = trackKey(track);
  const idx = appStore.likedTracks.findIndex((t) => trackKey(t) === k);
  if (idx >= 0) {
    appStore.likedTracks.splice(idx, 1);
    showToast(`已从「我喜欢的音乐」移除「${track.title}」`, 'info');
  } else {
    appStore.likedTracks.unshift({ ...track });
    showToast(`已收藏「${track.title}」到我喜欢`, 'success');
  }
  saveJSON(KEYS.likedTracks, appStore.likedTracks);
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
  appStore.localPlaylists.unshift(playlist);
  saveJSON(KEYS.localPlaylists, appStore.localPlaylists);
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
  target.name = name;
  saveJSON(KEYS.localPlaylists, appStore.localPlaylists);
  showToast(`歌单已重命名为「${name}」`, 'success');
  return { ok: true };
}

export function deleteLocalPlaylist(playlistId: string): void {
  const idx = appStore.localPlaylists.findIndex((p) => p.id === playlistId);
  if (idx < 0) return;
  const [removed] = appStore.localPlaylists.splice(idx, 1);
  saveJSON(KEYS.localPlaylists, appStore.localPlaylists);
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
  let added = 0;
  for (const t of tracks) {
    const k = trackKey(t);
    if (!existing.has(k)) {
      target.tracks.push({ ...t });
      existing.add(k);
      added++;
    }
  }
  saveJSON(KEYS.localPlaylists, appStore.localPlaylists);
  if (added > 0) {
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
  target.tracks = target.tracks.filter((t) => !trackKeys.has(trackKey(t)));
  saveJSON(KEYS.localPlaylists, appStore.localPlaylists);
  const removed = before - target.tracks.length;
  if (removed > 0) showToast(`已从歌单移除 ${removed} 首曲目`, 'info');
}

export function isFavoritePlaylist(platform: PlatformId, id: string): boolean {
  return appStore.favoritePlaylists.some((p) => p.platform === platform && p.id === id);
}

export function toggleFavoritePlaylist(refItem: RemotePlaylistRef): void {
  const idx = appStore.favoritePlaylists.findIndex((p) => p.platform === refItem.platform && p.id === refItem.id);
  if (idx >= 0) {
    appStore.favoritePlaylists.splice(idx, 1);
    showToast(`已取消收藏「${refItem.title}」`, 'info');
  } else {
    appStore.favoritePlaylists.unshift({ ...refItem });
    showToast(`已收藏歌单「${refItem.title}」`, 'success');
  }
  saveJSON(KEYS.favoritePlaylists, appStore.favoritePlaylists);
}

/* ==================== 搜索历史 ==================== */

export function pushSearchHistory(keyword: string): void {
  const clean = keyword.trim();
  if (!clean) return;
  appStore.searchHistory = [clean, ...appStore.searchHistory.filter((k) => k !== clean)].slice(0, 15);
  saveJSON(KEYS.searchHistory, appStore.searchHistory);
}

export function removeSearchHistoryItem(keyword: string): void {
  appStore.searchHistory = appStore.searchHistory.filter((k) => k !== keyword);
  saveJSON(KEYS.searchHistory, appStore.searchHistory);
}

export function clearSearchHistory(): void {
  appStore.searchHistory = [];
  saveJSON(KEYS.searchHistory, []);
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
  appStore.localRecent = [];
  saveJSON(KEYS.recentTracks, []);
  showToast('已清空本地最近播放记录', 'info');
}

export async function playTrackList(tracks: Track[], startIndex = 0): Promise<void> {
  if (!tracks.length) {
    showToast('当前列表没有可播放的曲目', 'error');
    return;
  }
  const safeIdx = Math.max(0, Math.min(startIndex, tracks.length - 1));
  const target = tracks[safeIdx];

  if (appStore.settings.ximalayaResumeEnabled && isXimalayaPlatform(target.platform)) {
    const saved = appStore.ximalayaResumes[trackKey(target)];
    if (saved && saved.positionSec > 5 && (!saved.durationSec || saved.positionSec < saved.durationSec - 5)) {
      pendingResumeSeek = { trackKey: trackKey(target), sec: saved.positionSec };
    } else {
      pendingResumeSeek = null;
    }
  } else {
    pendingResumeSeek = null;
  }

  try {
    await player.playTracks(tracks, safeIdx);
    pushLocalRecent(target);
    broadcastTogetherState('play');
  } catch (err) {
    showToast(`播放失败：${toChineseError(err)}`, 'error');
  }
}

export function enqueueTrack(track: Track): void {
  if (!player.state.queue.length) {
    void playTrackList([track], 0);
    return;
  }
  player.state.queue.push(track);
  showToast(`已将「${track.title}」加入播放队列`, 'success');
}

export async function startDownloadTrack(track: Track): Promise<void> {
  if (isXimalayaPlatform(track.platform)) {
    showToast('喜马拉雅节目禁止下载与本地音频缓存', 'error');
    return;
  }
  const id = `${trackKey(track)}_${Date.now()}`;
  const rec = reactive<DownloadRecord>({
    id,
    track: { ...track },
    status: 'downloading',
    updatedAt: Date.now(),
  });
  appStore.downloads.unshift(rec);
  saveJSON(KEYS.downloads, appStore.downloads.slice(0, 200));
  showToast(`正在下载「${track.title}」…`, 'info');

  try {
    const savedPath = await downloadTrack(track);
    const target = appStore.downloads.find((d) => d.id === id) ?? rec;
    target.status = 'done';
    target.savedPath = savedPath;
    target.updatedAt = Date.now();
    saveJSON(KEYS.downloads, appStore.downloads.slice(0, 200));
    showToast(savedPath ? `下载完成：${savedPath}` : `「${track.title}」下载完成`, 'success');
  } catch (err) {
    const msg = toChineseError(err, '下载失败');
    const target = appStore.downloads.find((d) => d.id === id) ?? rec;
    target.status = 'error';
    target.error = msg;
    target.updatedAt = Date.now();
    saveJSON(KEYS.downloads, appStore.downloads.slice(0, 200));
    showToast(`下载失败（${track.title}）：${msg}`, 'error');
  }
}

export function removeDownloadRecord(id: string): void {
  appStore.downloads = appStore.downloads.filter((d) => d.id !== id);
  saveJSON(KEYS.downloads, appStore.downloads);
}

export function clearXimalayaResumes(): void {
  appStore.ximalayaResumes = {};
  saveJSON(KEYS.ximalayaResumes, {});
  showToast('已清除全部喜马拉雅断点续播记录', 'info');
}

export function getXimalayaResumeForTrack(track: Track): XimalayaResumeEntry | null {
  if (!isXimalayaPlatform(track.platform)) return null;
  return appStore.ximalayaResumes[trackKey(track)] ?? null;
}

export function getLatestXimalayaResumeForAlbum(albumId: string): XimalayaResumeEntry | null {
  const matches = Object.values(appStore.ximalayaResumes)
    .filter((entry) => entry.albumId === albumId && entry.positionSec > 5)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return matches[0] ?? null;
}

export function clearLocalPlayEvents(): void {
  appStore.playEvents = [];
  saveJSON(KEYS.playEvents, []);
  appStore.statsVersion += 1;
  showToast('已清空本地详细播放节律记录', 'info');
}

/* ==================== 一起听（云房间 WebSocket 同步） ==================== */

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

export function broadcastTogetherState(_action: 'play' | 'pause' | 'seek' | 'sync'): void {
  // 同步由 core 内部完成：joinTogether 把 hooks 挂到 player.room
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

  if (type === 'room_closed' || event.state?.roomStatus === 'closed') {
    appStore.together.connecting = false;
    appStore.together.connected = false;
    appStore.together.role = 'none';
    appStore.together.members = [];
    appStore.together.notice = '房间已关闭';
    pushTogetherLog('一起听房间已关闭', 'error');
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

  if (appStore.downloads.some((d) => d.status === 'downloading')) {
    for (const d of appStore.downloads) {
      if (d.status === 'downloading') {
        d.status = 'error';
        d.error = '下载已中断（应用重启），可点击重试';
        d.updatedAt = Date.now();
      }
    }
    saveJSON(KEYS.downloads, appStore.downloads.slice(0, 200));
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

  watch(
    () => player.state.current,
    (nextTrack, prevTrack) => {
      if (prevTrack && lastTrackedPosition >= 3) {
        const sec = Math.round(lastTrackedPosition);
        appStore.playEvents.unshift({
          trackId: trackKey(prevTrack),
          platform: String(prevTrack.platform),
          title: prevTrack.title,
          artist: prevTrack.artist,
          playedAt: Date.now(),
          seconds: sec,
        });
        if (appStore.playEvents.length > 2000) appStore.playEvents.length = 2000;
        saveJSON(KEYS.playEvents, appStore.playEvents);
        appStore.statsVersion += 1;
      }

      lastTrackedPosition = 0;

      if (nextTrack) {
        pushLocalRecent(nextTrack);
        void refreshCoverAccentForCurrentTrack();
      } else {
        appStore.extractedAccent = null;
        applyThemeToDocument();
      }
    },
    { immediate: true },
  );

  let lastResumeSavedAt = 0;
  watch(
    () => player.state.positionSec,
    (pos) => {
      const cur = player.state.current;
      if (!cur) return;

      if (pendingResumeSeek && pendingResumeSeek.trackKey === trackKey(cur) && player.state.durationSec > 10) {
        const seekTarget = pendingResumeSeek.sec;
        pendingResumeSeek = null;
        player.seek(seekTarget);
        const mins = Math.floor(seekTarget / 60);
        const secs = Math.floor(seekTarget % 60);
        showToast(`已从 ${mins}:${String(secs).padStart(2, '0')} 断点续播`, 'info');
        return;
      }

      if (pos > lastTrackedPosition && pos - lastTrackedPosition < 15) {
        lastTrackedPosition = pos;
      }

      if (appStore.settings.ximalayaResumeEnabled && isXimalayaPlatform(cur.platform)) {
        const now = Date.now();
        if (now - lastResumeSavedAt > 4000 && pos > 3) {
          lastResumeSavedAt = now;
          const k = trackKey(cur);
          appStore.ximalayaResumes[k] = {
            trackId: k,
            albumId: cur.raw?.albumId,
            title: cur.title,
            artist: cur.artist,
            cover: cur.cover,
            positionSec: pos,
            durationSec: player.state.durationSec || cur.durationSec || 0,
            updatedAt: now,
            track: { ...cur },
          };
          saveJSON(KEYS.ximalayaResumes, appStore.ximalayaResumes);
        }
      }
    },
  );

  watch(
    () => player.state.error,
    (errMsg) => {
      if (errMsg) {
        showToast(`播放失败：${toChineseError(errMsg)}`, 'error', 4800);
      }
    },
  );
}
