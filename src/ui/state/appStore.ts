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
  recordPlay,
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
import { isXimalayaPlatform, toChineseError } from '../utils/format';

export type ThemePresetId =
  | 'qqGreen'
  | 'neteaseRed'
  | 'kugouBlue'
  | 'bilibiliPink'
  | 'deepBlack'
  | 'wisteria';

export type ColorModePref = 'system' | 'light' | 'dark';
export type AudioQualityPref = 'standard' | 'high' | 'very-high' | 'lossless';

export interface ThemePresetMeta {
  id: ThemePresetId;
  name: string;
  lightSwatch: string;
  darkSwatch: string;
}

export const THEME_PRESETS: ThemePresetMeta[] = [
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
  colorMode: ColorModePref;
  themePreset: ThemePresetId;
  coverAccentEnabled: boolean;
  moodProgressEnabled: boolean;
  preferWordLyrics: boolean;
  audioQuality: AudioQualityPref;
  ximalayaResumeEnabled: boolean;
  sidebarCollapsed: boolean;
  playlistsExpanded: boolean;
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
  colorMode: 'system',
  themePreset: 'qqGreen',
  coverAccentEnabled: true,
  moodProgressEnabled: true,
  preferWordLyrics: true,
  audioQuality: 'high',
  ximalayaResumeEnabled: true,
  sidebarCollapsed: false,
  playlistsExpanded: true,
  togetherServer: 'wss://echo-together.example.com',
  togetherNickname: '',
};

let toastSeq = 1;
let togetherLogSeq = 1;
let initialized = false;
let togetherConn: { send: (e: any) => void; close: () => void } | null = null;
let suppressTogetherBroadcast = false;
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
  addToPlaylistTracks: null as Track[] | null,
  createPlaylistModalOpen: false,

  // 持久化设置
  settings: {
    ...DEFAULT_SETTINGS,
    ...loadJSON<Partial<PersistedSettings>>(KEYS.settings, {}),
  } as PersistedSettings,

  // 当前封面取色结果（仅作强调色）
  effectiveDark: false,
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

function computeDarkMode(): boolean {
  if (appStore.settings.colorMode === 'dark') return true;
  if (appStore.settings.colorMode === 'light') return false;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export function applyThemeToDocument(): void {
  if (typeof document === 'undefined') return;
  const dark = computeDarkMode();
  appStore.effectiveDark = dark;
  const root = document.documentElement;
  root.setAttribute('data-color-mode', dark ? 'dark' : 'light');
  root.setAttribute('data-theme', appStore.settings.themePreset);

  // 封面取色仅作强调色，不改动页面底色和容器背景
  if (appStore.settings.coverAccentEnabled && appStore.extractedAccent) {
    root.style.setProperty('--accent', appStore.extractedAccent.hex);
    root.style.setProperty('--accent-rgb', appStore.extractedAccent.rgb);
    root.style.setProperty('--accent-contrast', appStore.extractedAccent.contrast);
    root.style.setProperty('--accent-soft', `rgba(${appStore.extractedAccent.rgb}, ${dark ? 0.19 : 0.13})`);
    root.style.setProperty('--accent-soft-hover', `rgba(${appStore.extractedAccent.rgb}, ${dark ? 0.28 : 0.21})`);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-rgb');
    root.style.removeProperty('--accent-contrast');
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
  // 防止异步竞态覆盖新曲目
  if (player.state.current?.cover === cover) {
    appStore.extractedAccent = accent;
    applyThemeToDocument();
  }
}

export function updateSettings<K extends keyof PersistedSettings>(key: K, value: PersistedSettings[K]): void {
  appStore.settings[key] = value;
  persistSettings();
  if (key === 'colorMode' || key === 'themePreset' || key === 'coverAccentEnabled') {
    applyThemeToDocument();
    void refreshCoverAccentForCurrentTrack();
  }
}

/* ==================== 账号管理 ==================== */

export function refreshAccounts(): void {
  try {
    appStore.accounts = { ...getAccounts() };
  } catch (err) {
    showToast(`读取账号状态失败：${toChineseError(err)}`, 'error');
  }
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
    appStore.sourcesNotice = `探活完成：已启用 ${enabledCount} / 共 ${updated.length} 个音源（超时自动关闭，可用自动开启）`;
    showToast(appStore.sourcesNotice, 'success');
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

  // 检查喜马拉雅断点续播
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
  const rec: DownloadRecord = {
    id,
    track: { ...track },
    status: 'downloading',
    updatedAt: Date.now(),
  };
  appStore.downloads.unshift(rec);
  saveJSON(KEYS.downloads, appStore.downloads.slice(0, 200));
  showToast(`正在下载「${track.title}」…`, 'info');

  try {
    const savedPath = await downloadTrack(track);
    rec.status = 'done';
    rec.savedPath = savedPath;
    rec.updatedAt = Date.now();
    saveJSON(KEYS.downloads, appStore.downloads.slice(0, 200));
    showToast(savedPath ? `下载完成：${savedPath}` : `「${track.title}」下载完成`, 'success');
  } catch (err) {
    const msg = toChineseError(err, '下载失败');
    rec.status = 'error';
    rec.error = msg;
    rec.updatedAt = Date.now();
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
  const server = opts.server.trim();
  const room = opts.room.trim().toUpperCase();
  const name = opts.name.trim() || 'Echo听友';

  if (!server || !/^(wss?|https?):\/\//i.test(server)) {
    appStore.together.error = '服务器地址格式无效，请输入 ws://、wss://、http:// 或 https:// 开头地址';
    showToast(appStore.together.error, 'error');
    return;
  }
  if (!room) {
    appStore.together.error = '请输入房间号';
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
  appStore.together.notice = '正在连接云端一起听房间…';
  appStore.together.server = server;
  appStore.together.room = room;
  appStore.together.nickname = name;
  appStore.together.role = opts.role;
  appStore.together.members = [{ id: 'self', name, role: opts.role }];
  pushTogetherLog(`尝试以${opts.role === 'host' ? '房主' : '听众'}身份连接房间 ${room} (${server})`);

  try {
    togetherConn = joinTogether({
      server,
      room,
      name,
      onEvent: (event: any) => handleTogetherEvent(event),
    });
    // 如果底层同步建立未抛错，先进入等待服务端事件确认状态；部分实现无单独 open 事件，收到任意正常事件即置为 connected
    window.setTimeout(() => {
      if (togetherConn && appStore.together.connecting && !appStore.together.error) {
        appStore.together.connecting = false;
        appStore.together.connected = true;
        appStore.together.notice = `已加入房间 ${room}`;
        pushTogetherLog(`房间 ${room} 连接已就绪`, 'sync');
        if (opts.role === 'host' && player.state.current) {
          broadcastTogetherState('sync');
        }
      }
    }, 600);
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
  appStore.together.notice = '';
  if (!silent && prevRoom) {
    pushTogetherLog(`已离开房间 ${prevRoom}`);
    showToast(`已退出一起听房间 ${prevRoom}`, 'info');
  }
}

export function broadcastTogetherState(action: 'play' | 'pause' | 'seek' | 'sync'): void {
  if (!togetherConn || !appStore.together.connected || suppressTogetherBroadcast) return;
  if (appStore.together.role === 'listener' && !appStore.together.allowListenerControl) return;
  try {
    togetherConn.send({
      type: action,
      room: appStore.together.room,
      sender: appStore.together.nickname,
      track: player.state.current,
      playing: player.state.playing,
      positionSec: player.state.positionSec,
      sentAt: Date.now(),
    });
    pushTogetherLog(`已广播同步事件：${action}`, 'sync');
  } catch (err) {
    const msg = `同步发送失败：${toChineseError(err)}`;
    appStore.together.error = msg;
    pushTogetherLog(msg, 'error');
    showToast(msg, 'error');
  }
}

function handleTogetherEvent(event: any): void {
  if (!event || typeof event !== 'object') return;
  const type = String(event.type ?? event.event ?? '').toLowerCase();

  if (type === 'error') {
    const msg = toChineseError(event.message ?? event.error, '一起听连接异常');
    appStore.together.connecting = false;
    appStore.together.error = msg;
    pushTogetherLog(`连接错误：${msg}`, 'error');
    showToast(`一起听异常：${msg}`, 'error');
    return;
  }

  if (type === 'close' || type === 'disconnected') {
    appStore.together.connecting = false;
    appStore.together.connected = false;
    appStore.together.notice = '连接已断开';
    pushTogetherLog('与服务器的连接已断开', 'error');
    return;
  }

  if (type === 'open' || type === 'connected' || type === 'joined') {
    appStore.together.connecting = false;
    appStore.together.connected = true;
    appStore.together.error = '';
    appStore.together.notice = `已连接房间 ${appStore.together.room}`;
    if (event.name && event.name !== appStore.together.nickname) {
      pushTogetherLog(`用户 ${event.name} 加入了房间`);
    } else {
      pushTogetherLog('已连接到一起听服务器', 'sync');
    }
  }

  if (Array.isArray(event.members)) {
    appStore.together.members = event.members.map((m: any, idx: number) =>
      typeof m === 'string'
        ? { id: `${idx}_${m}`, name: m }
        : { id: String(m.id ?? idx), name: String(m.name ?? m.nickname ?? '成员'), role: m.role },
    );
  }

  if (type === 'left' && event.name) {
    pushTogetherLog(`用户 ${event.name} 离开了房间`);
    return;
  }

  if (type === 'play' || type === 'pause' || type === 'seek' || type === 'sync' || type === 'state') {
    if (event.sender && event.sender === appStore.together.nickname) return;
    suppressTogetherBroadcast = true;
    const remoteTrack = event.track as Track | undefined;
    const remotePos = typeof event.positionSec === 'number' ? event.positionSec : undefined;
    const remotePlaying = typeof event.playing === 'boolean' ? event.playing : type === 'play';

    const finish = () => {
      window.setTimeout(() => {
        suppressTogetherBroadcast = false;
      }, 300);
    };

    if (remoteTrack && trackKey(remoteTrack) !== trackKey(player.state.current)) {
      pushTogetherLog(`同步切歌：${remoteTrack.title} - ${remoteTrack.artist}`, 'sync');
      void player
        .playTracks([remoteTrack], 0)
        .then(() => {
          if (remotePos !== undefined) player.seek(remotePos);
          if (!remotePlaying && player.state.playing) void player.toggle();
        })
        .catch((err) => showToast(`一起听同步切歌失败：${toChineseError(err)}`, 'error'))
        .finally(finish);
      return;
    }

    if (remotePos !== undefined && Math.abs(player.state.positionSec - remotePos) > 1.8) {
      player.seek(remotePos);
      pushTogetherLog(`同步进度至 ${Math.floor(remotePos)} 秒`, 'sync');
    }
    if (type === 'pause' && player.state.playing) {
      void player.toggle();
      pushTogetherLog('远端已暂停播放', 'sync');
    } else if (type === 'play' && !player.state.playing && player.state.current) {
      void player.toggle();
      pushTogetherLog('远端已继续播放', 'sync');
    }
    finish();
  }
}

/* ==================== 全局初始化与播放器监听 ==================== */

export function initAppStore(): void {
  if (initialized) return;
  initialized = true;

  applyThemeToDocument();
  refreshAccounts();
  refreshSources();

  // 系统浅色/深色变化响应
  if (typeof window !== 'undefined' && window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener?.('change', () => {
      if (appStore.settings.colorMode === 'system') {
        applyThemeToDocument();
        void refreshCoverAccentForCurrentTrack();
      }
    });
  }

  // 监听曲目切换：封面取色、统计落盘、最近播放
  watch(
    () => player.state.current,
    (nextTrack, prevTrack) => {
      // 上一曲累计时长上报核心 stats
      if (prevTrack && lastTrackedPosition >= 3) {
        const sec = Math.round(lastTrackedPosition);
        try {
          recordPlay(prevTrack, sec);
        } catch {
          // 忽略核心统计异常，不影响播放
        }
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

  // 监听播放进度：断点续播 & 时长累计
  let lastResumeSavedAt = 0;
  watch(
    () => player.state.positionSec,
    (pos) => {
      const cur = player.state.current;
      if (!cur) return;

      // 触发喜马拉雅待续播跳转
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

      // 喜马拉雅每 4 秒记录一次续播进度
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

  // 监听播放器错误，确保中文真实提示不沉默
  watch(
    () => player.state.error,
    (errMsg) => {
      if (errMsg) {
        showToast(`播放失败：${toChineseError(errMsg)}`, 'error', 4800);
      }
    },
  );
}
