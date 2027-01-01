<script setup lang="ts">
/**
 * 首页视图 — 分类名称、顺序、接口来源对齐安卓端（HomeScreen.kt / HomeSectionOrder.kt / strings_home.xml）：
 * 大栏目默认顺序：
 * 1. CONTINUE    — 继续播放（本地最近播放与喜马拉雅续播进度）
 * 2. RADAR       — 私人雷达、雷达歌单（5 个官方 ID）、每日推荐（登录态）、私人 FM（登录态）
 * 3. TRENDING    — 热力与榜单：热力飙升 / 推荐新歌 / 热歌榜 / 新歌榜
 * 4. RECOMMENDED — 推荐歌单：为你推荐 / 每日推荐歌单（登录态）/ 精品歌单 / 热门歌单 / ACG 歌单
 * 5. BILIBILI    — Bilibili 音乐榜（热门榜 / 原创榜）与 Bilibili 音乐热门
 *
 * 所有在线数据均真实调用 src/core/home.ts 与 playlistTracks，绝不编造假数据；
 * 登录态接口未登录时展示「请登录后启用」空态；各分区独立加载与错误重试。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  biliMusicHot,
  biliMusicRankPeriods,
  biliMusicRankTracks,
  neteaseDailyPlaylists,
  neteaseDailySongs,
  neteaseHighQualityPlaylists,
  neteaseNewSongs,
  neteasePersonalFM,
  neteasePersonalizedPlaylists,
  neteaseTopPlaylists,
  player,
  playlistTracks,
  youtubeHome,
  type BiliMusicRankPeriod,
  type NeteaseHomePlaylist,
  type PlatformId,
  type Track,
  type YoutubeHomeItem,
  type YoutubeHomeShelf,
} from '../../core';
import {
  appStore,
  enqueueTrack,
  getMergedRecentTracks,
  getXimalayaResumeForTrack,
  isTrackLiked,
  navigate,
  openAccountQrModal,
  playTrackList,
  toggleLikeTrack,
  trackKey,
} from '../state/appStore';
import {
  formatGreeting,
  formatPlayCount,
  formatTime,
  getPlatformLabel,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import TrackMenu from '../components/TrackMenu.vue';
import Icons from '../components/Icons.vue';

interface SectionLoadState<T> {
  items: T[];
  loading: boolean;
  error: string;
  loaded: boolean;
}

interface BiliRankTabState {
  periods: BiliMusicRankPeriod[];
  selectedPeriodId: number | null;
  items: Track[];
  loading: boolean;
  error: string;
  loaded: boolean;
}

type TrendingTabId = 'top_soaring' | 'personalized_new_songs' | 'top_hot' | 'top_new';
type RecommendedTabId =
  | 'personalized'
  | 'daily_resource'
  | 'high_quality'
  | 'hot_playlists'
  | 'acg_playlists';
type BiliRankTabId = 'hot' | 'original';

interface TrendingTabMeta {
  id: TrendingTabId;
  label: string;
  playlistId?: string;
}

interface RecommendedTabMeta {
  id: RecommendedTabId;
  label: string;
  requiresLogin?: boolean;
}

interface BiliRankTabMeta {
  id: BiliRankTabId;
  label: string;
  listType: 1 | 2;
}

const PREVIEW_LIMIT = 12;

/** 安卓 NeteaseHomeRecommendations.kt 中的官方网易云榜单与雷达 ID */
const NETEASE_PRIVATE_RADAR_ID = '3136952023';

const RADAR_PLAYLISTS: { id: string; title: string }[] = [
  { id: '5320167908', title: '时光雷达' },
  { id: '5362359247', title: '宝藏雷达' },
  { id: '5300458264', title: '新歌雷达' },
  { id: '5327906368', title: '乐迷雷达' },
  { id: '5341776086', title: '神秘雷达' },
];

/** 顺序严格对齐安卓 HomeTrendingSubSectionIds.DEFAULT_ORDER */
const TRENDING_TABS: TrendingTabMeta[] = [
  { id: 'top_soaring', label: '热力飙升', playlistId: '19723756' },
  { id: 'personalized_new_songs', label: '推荐新歌' },
  { id: 'top_hot', label: '热歌榜', playlistId: '3778678' },
  { id: 'top_new', label: '新歌榜', playlistId: '3779629' },
];

/** 顺序严格对齐安卓 HomeRecommendedSubSectionIds.DEFAULT_ORDER */
const RECOMMENDED_TABS: RecommendedTabMeta[] = [
  { id: 'personalized', label: '为你推荐' },
  { id: 'daily_resource', label: '每日推荐歌单', requiresLogin: true },
  { id: 'high_quality', label: '精品歌单' },
  { id: 'hot_playlists', label: '热门歌单' },
  { id: 'acg_playlists', label: 'ACG 歌单' },
];

const BILI_RANK_TABS: BiliRankTabMeta[] = [
  { id: 'hot', label: '热门榜', listType: 1 },
  { id: 'original', label: '原创榜', listType: 2 },
];

const greeting = ref(formatGreeting());
const homeMode = ref<'domestic' | 'international'>('domestic');

// 按设置页保存的顺序渲染各栏目分组
const majorOrder = computed(() => appStore.homeOrders.major);
const radarOrder = computed(() => appStore.homeOrders.radar);
const internationalOrder = computed(() => appStore.homeOrders.international);
const feedKindOrder = computed(() => appStore.homeOrders.feed);

const orderedTrendingTabs = computed<TrendingTabMeta[]>(() => {
  const map = new Map(TRENDING_TABS.map((t) => [t.id, t]));
  return appStore.homeOrders.trending
    .map((id) => map.get(id as TrendingTabId))
    .filter((x): x is TrendingTabMeta => Boolean(x));
});

const orderedRecommendedTabs = computed<RecommendedTabMeta[]>(() => {
  const map = new Map(RECOMMENDED_TABS.map((t) => [t.id, t]));
  return appStore.homeOrders.recommended
    .map((id) => map.get(id as RecommendedTabId))
    .filter((x): x is RecommendedTabMeta => Boolean(x));
});

// YouTube 国际首页状态
const ytHome = reactive({
  shelves: [] as YoutubeHomeShelf[],
  continuation: undefined as string | undefined,
  loading: false,
  loadingMore: false,
  loaded: false,
  error: '',
});
let ytHomeToken = 0;

function ytKindLabel(kind: YoutubeHomeItem['kind']): string {
  if (kind === 'track') return '单曲';
  if (kind === 'playlist') return '歌单';
  if (kind === 'album') return '专辑';
  return '歌手';
}

const ytSpotlightItems = computed<YoutubeHomeItem[]>(() => {
  const firstShelf = ytHome.shelves[0];
  return firstShelf ? firstShelf.items.slice(0, 6) : [];
});

const ytFeedShelves = computed<YoutubeHomeShelf[]>(() => {
  const priority = feedKindOrder.value;
  const rank = (kind: YoutubeHomeItem['kind']) => {
    const idx = priority.indexOf(kind);
    return idx === -1 ? 99 : idx;
  };
  const rest = ytHome.shelves.length > 1 ? ytHome.shelves.slice(1) : ytHome.shelves;
  return rest.map((shelf) => ({
    ...shelf,
    items: [...shelf.items].sort((a, b) => rank(a.kind) - rank(b.kind)),
  }));
});

async function loadYoutubeHome(reset = true): Promise<void> {
  if (reset) {
    if (ytHome.loading) return;
    ytHome.loading = true;
    ytHome.error = '';
  } else {
    if (ytHome.loadingMore || !ytHome.continuation) return;
    ytHome.loadingMore = true;
    ytHome.error = '';
  }
  const token = ++ytHomeToken;
  try {
    const res = await youtubeHome(reset ? undefined : ytHome.continuation);
    if (token !== ytHomeToken) return;
    ytHome.shelves = reset ? res.shelves : [...ytHome.shelves, ...res.shelves];
    ytHome.continuation = res.continuation;
    ytHome.loaded = true;
  } catch (err) {
    if (token !== ytHomeToken) return;
    ytHome.error = toChineseError(err, '加载 YouTube 国际首页失败，请检查网络或代理环境');
  } finally {
    if (token === ytHomeToken) {
      ytHome.loading = false;
      ytHome.loadingMore = false;
    }
  }
}

function switchHomeMode(mode: 'domestic' | 'international'): void {
  if (homeMode.value === mode) return;
  homeMode.value = mode;
  if (mode === 'international' && !ytHome.loaded && !ytHome.loading) {
    void loadYoutubeHome(true);
  }
}

function handleYoutubeItemClick(item: YoutubeHomeItem, shelf: YoutubeHomeShelf): void {
  // 契约：只将 track 类型传给播放器
  if (item.kind === 'track' && item.track) {
    const tracks = shelf.items
      .filter((x): x is YoutubeHomeItem & { track: Track } => x.kind === 'track' && Boolean(x.track))
      .map((x) => x.track);
    const idx = tracks.findIndex((t) => t.id === item.track!.id);
    void playTrackList(tracks.length ? tracks : [item.track], Math.max(0, idx));
    return;
  }
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: item.id,
      platform: 'youtube',
      title: item.title,
      cover: item.cover,
      isXimalayaAlbum: false,
    },
  });
}

const recentTracks = computed(() => getMergedRecentTracks().slice(0, 12));
const neteaseCookie = computed(() => (appStore.accounts.netease?.cookie ?? '').trim());
const neteaseSignedIn = computed(() => /(?:^|;\s*)MUSIC_U=[^;\s]+/.test(neteaseCookie.value));

// 展开控制（各区块独立）
const expanded = reactive({
  radar: false,
  daily: false,
  fm: false,
  trending: false,
  recommended: false,
  biliRank: false,
  biliHot: false,
});

// 2.1 私人雷达
const radarSongs = reactive<SectionLoadState<Track>>({
  items: [],
  loading: false,
  error: '',
  loaded: false,
});

// 2.3 每日推荐（登录态）
const dailySongs = reactive<SectionLoadState<Track>>({
  items: [],
  loading: false,
  error: '',
  loaded: false,
});

// 2.4 私人 FM（登录态）
const personalFm = reactive<SectionLoadState<Track>>({
  items: [],
  loading: false,
  error: '',
  loaded: false,
});

// 3. 热力与榜单（按 Tab 缓存）
const activeTrendingId = ref<TrendingTabId>('top_soaring');
const trendingStates = reactive<Record<TrendingTabId, SectionLoadState<Track>>>({
  top_soaring: { items: [], loading: false, error: '', loaded: false },
  personalized_new_songs: { items: [], loading: false, error: '', loaded: false },
  top_hot: { items: [], loading: false, error: '', loaded: false },
  top_new: { items: [], loading: false, error: '', loaded: false },
});

const activeTrendingMeta = computed(
  () => TRENDING_TABS.find((t) => t.id === activeTrendingId.value) ?? TRENDING_TABS[0],
);
const activeTrendingState = computed(() => trendingStates[activeTrendingId.value]);

// 4. 推荐歌单（按 Tab 缓存）
const activeRecommendedId = ref<RecommendedTabId>('personalized');
const recommendedStates = reactive<Record<RecommendedTabId, SectionLoadState<NeteaseHomePlaylist>>>({
  personalized: { items: [], loading: false, error: '', loaded: false },
  daily_resource: { items: [], loading: false, error: '', loaded: false },
  high_quality: { items: [], loading: false, error: '', loaded: false },
  hot_playlists: { items: [], loading: false, error: '', loaded: false },
  acg_playlists: { items: [], loading: false, error: '', loaded: false },
});

const activeRecommendedMeta = computed(
  () => RECOMMENDED_TABS.find((t) => t.id === activeRecommendedId.value) ?? RECOMMENDED_TABS[0],
);
const activeRecommendedState = computed(() => recommendedStates[activeRecommendedId.value]);

// 5.1 Bilibili 音乐榜（热门榜 / 原创榜，独立状态与期数）
const activeBiliRankId = ref<BiliRankTabId>('hot');
const biliRankStates = reactive<Record<BiliRankTabId, BiliRankTabState>>({
  hot: { periods: [], selectedPeriodId: null, items: [], loading: false, error: '', loaded: false },
  original: {
    periods: [],
    selectedPeriodId: null,
    items: [],
    loading: false,
    error: '',
    loaded: false,
  },
});

const activeBiliRankMeta = computed(
  () => BILI_RANK_TABS.find((t) => t.id === activeBiliRankId.value) ?? BILI_RANK_TABS[0],
);
const activeBiliRankState = computed(() => biliRankStates[activeBiliRankId.value]);

// 5.2 Bilibili 音乐热门
const biliHotSongs = reactive<SectionLoadState<Track>>({
  items: [],
  loading: false,
  error: '',
  loaded: false,
});

const anyLoading = computed(
  () =>
    (homeMode.value === 'international'
      ? ytHome.loading
      : radarSongs.loading ||
        dailySongs.loading ||
        personalFm.loading ||
        activeTrendingState.value.loading ||
        activeRecommendedState.value.loading ||
        activeBiliRankState.value.loading ||
        biliHotSongs.loading),
);

// 独立竞态令牌
let radarToken = 0;
let dailyToken = 0;
let fmToken = 0;
const trendingTokens: Record<TrendingTabId, number> = {
  top_soaring: 0,
  personalized_new_songs: 0,
  top_hot: 0,
  top_new: 0,
};
const recommendedTokens: Record<RecommendedTabId, number> = {
  personalized: 0,
  daily_resource: 0,
  high_quality: 0,
  hot_playlists: 0,
  acg_playlists: 0,
};
const biliRankTokens: Record<BiliRankTabId, number> = {
  hot: 0,
  original: 0,
};
let biliHotToken = 0;

function needsReloginMessage(message: string): boolean {
  return /重新登录|请先登录/.test(message);
}

function visibleSlice<T>(items: T[], isExpanded: boolean): T[] {
  return isExpanded ? items : items.slice(0, PREVIEW_LIMIT);
}

function formatPeriodOption(period: BiliMusicRankPeriod): string {
  const num = period.periodNumber > 0 ? `第 ${period.periodNumber} 期` : `期数 #${period.id}`;
  if (period.publishTimeSec > 0) {
    const d = new Date(period.publishTimeSec * 1000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${num}（${y}-${m}-${day}）`;
  }
  return num;
}

function biliRankSourceLabel(track: Track): string {
  if (track.raw?.source === 'mv') return '官方 MV';
  if (track.raw?.source === 'upload') return '投稿视频';
  return '';
}

function biliHotMetaText(track: Track): string {
  const parts: string[] = [];
  if (track.artist) parts.push(track.artist);
  if (track.raw?.tname) parts.push(track.raw.tname);
  const plays = formatPlayCount(track.raw?.play);
  if (plays) parts.push(`${plays}播放`);
  return parts.join(' · ') || '哔哩哔哩';
}

function playlistMetaText(pl: NeteaseHomePlaylist): string {
  const parts: string[] = [];
  const plays = formatPlayCount(pl.playCount);
  if (plays) parts.push(`${plays}播放`);
  if (typeof pl.trackCount === 'number' && pl.trackCount > 0) parts.push(`${pl.trackCount} 首`);
  if (!parts.length) parts.push(getPlatformLabel(pl.platform));
  return parts.join(' · ');
}

async function loadRadarSongs(force = false): Promise<void> {
  if (!force && (radarSongs.loaded || radarSongs.loading)) return;
  const token = ++radarToken;
  radarSongs.loading = true;
  radarSongs.error = '';
  try {
    const list = await playlistTracks('netease', NETEASE_PRIVATE_RADAR_ID);
    if (token !== radarToken) return;
    radarSongs.items = list.slice(0, 30);
    radarSongs.loaded = true;
  } catch (err) {
    if (token !== radarToken) return;
    radarSongs.error = toChineseError(err, '加载私人雷达失败，请检查网络或登录后重试');
  } finally {
    if (token === radarToken) radarSongs.loading = false;
  }
}

async function loadDailySongs(force = false): Promise<void> {
  if (!neteaseSignedIn.value) {
    dailyToken++;
    dailySongs.items = [];
    dailySongs.error = '';
    dailySongs.loading = false;
    dailySongs.loaded = false;
    return;
  }
  if (!force && (dailySongs.loaded || dailySongs.loading)) return;
  const token = ++dailyToken;
  dailySongs.loading = true;
  dailySongs.error = '';
  try {
    const list = await neteaseDailySongs(true);
    if (token !== dailyToken) return;
    dailySongs.items = list.slice(0, 30);
    dailySongs.loaded = true;
  } catch (err) {
    if (token !== dailyToken) return;
    dailySongs.error = toChineseError(err, '加载每日推荐失败，请检查网络或网易云登录状态');
  } finally {
    if (token === dailyToken) dailySongs.loading = false;
  }
}

async function loadPersonalFm(force = false): Promise<void> {
  if (!neteaseSignedIn.value) {
    fmToken++;
    personalFm.items = [];
    personalFm.error = '';
    personalFm.loading = false;
    personalFm.loaded = false;
    return;
  }
  if (!force && (personalFm.loaded || personalFm.loading)) return;
  const token = ++fmToken;
  personalFm.loading = true;
  personalFm.error = '';
  try {
    const list = await neteasePersonalFM(18);
    if (token !== fmToken) return;
    personalFm.items = list;
    personalFm.loaded = true;
  } catch (err) {
    if (token !== fmToken) return;
    personalFm.error = toChineseError(err, '加载私人 FM 失败，请检查网络或网易云登录状态');
  } finally {
    if (token === fmToken) personalFm.loading = false;
  }
}

async function loadTrendingTab(id: TrendingTabId, force = false): Promise<void> {
  const state = trendingStates[id];
  if (!force && (state.loaded || state.loading)) return;
  const meta = TRENDING_TABS.find((t) => t.id === id);
  if (!meta) return;
  const token = ++trendingTokens[id];
  state.loading = true;
  state.error = '';
  try {
    const list =
      id === 'personalized_new_songs'
        ? await neteaseNewSongs(30)
        : await playlistTracks('netease', meta.playlistId!);
    if (token !== trendingTokens[id]) return;
    state.items = list.slice(0, 30);
    state.loaded = true;
  } catch (err) {
    if (token !== trendingTokens[id]) return;
    state.error = toChineseError(err, `加载${meta.label}失败，请检查网络后重试`);
  } finally {
    if (token === trendingTokens[id]) state.loading = false;
  }
}

async function loadRecommendedTab(id: RecommendedTabId, force = false): Promise<void> {
  const state = recommendedStates[id];
  const meta = RECOMMENDED_TABS.find((t) => t.id === id);
  if (!meta) return;

  if (meta.requiresLogin && !neteaseSignedIn.value) {
    recommendedTokens[id]++;
    state.items = [];
    state.error = '';
    state.loading = false;
    state.loaded = false;
    return;
  }

  if (!force && (state.loaded || state.loading)) return;
  const token = ++recommendedTokens[id];
  state.loading = true;
  state.error = '';
  try {
    let list: NeteaseHomePlaylist[];
    if (id === 'personalized') {
      list = await neteasePersonalizedPlaylists(30);
    } else if (id === 'daily_resource') {
      list = await neteaseDailyPlaylists();
    } else if (id === 'high_quality') {
      list = await neteaseHighQualityPlaylists('全部', 30, 0);
    } else if (id === 'hot_playlists') {
      list = await neteaseTopPlaylists('全部', 'hot', 30, 0);
    } else {
      list = await neteaseTopPlaylists('ACG', 'hot', 30, 0);
    }
    if (token !== recommendedTokens[id]) return;
    state.items = list.slice(0, 30);
    state.loaded = true;
  } catch (err) {
    if (token !== recommendedTokens[id]) return;
    state.error = toChineseError(err, `加载${meta.label}失败，请检查网络后重试`);
  } finally {
    if (token === recommendedTokens[id]) state.loading = false;
  }
}

async function loadBiliRank(
  id: BiliRankTabId,
  force = false,
  targetPeriodId?: number,
): Promise<void> {
  const state = biliRankStates[id];
  const meta = BILI_RANK_TABS.find((t) => t.id === id);
  if (!meta) return;
  if (!force && targetPeriodId == null && (state.loaded || state.loading)) return;
  const token = ++biliRankTokens[id];
  const prevPeriodId = state.selectedPeriodId;
  const switchingPeriod = targetPeriodId != null && targetPeriodId !== prevPeriodId;
  if (switchingPeriod) {
    state.items = [];
    state.loaded = false;
    state.selectedPeriodId = targetPeriodId;
    expanded.biliRank = false;
  }
  state.loading = true;
  state.error = '';
  try {
    let periodId = targetPeriodId ?? state.selectedPeriodId;
    if (force || !state.periods.length || periodId == null) {
      const periods = await biliMusicRankPeriods(meta.listType);
      if (token !== biliRankTokens[id]) return;
      state.periods = periods;
      if (!periods.length) {
        state.selectedPeriodId = null;
        state.items = [];
        state.loaded = true;
        return;
      }
      const nextPeriodId =
        targetPeriodId != null && periods.some((p) => p.id === targetPeriodId)
          ? targetPeriodId
          : periods[0].id;
      if (prevPeriodId != null && nextPeriodId !== prevPeriodId) {
        state.items = [];
        state.loaded = false;
      }
      periodId = nextPeriodId;
      state.selectedPeriodId = periodId;
    } else {
      state.selectedPeriodId = periodId;
    }

    const list = await biliMusicRankTracks(periodId);
    if (token !== biliRankTokens[id]) return;
    state.items = list.slice(0, 30);
    state.loaded = true;
  } catch (err) {
    if (token !== biliRankTokens[id]) return;
    if (switchingPeriod || (prevPeriodId != null && state.selectedPeriodId !== prevPeriodId)) {
      state.items = [];
      state.loaded = false;
    }
    state.error = toChineseError(err, `加载 Bilibili 音乐榜（${meta.label}）失败，请稍后重试`);
  } finally {
    if (token === biliRankTokens[id]) state.loading = false;
  }
}

async function loadBiliHot(force = false): Promise<void> {
  if (!force && (biliHotSongs.loaded || biliHotSongs.loading)) return;
  const token = ++biliHotToken;
  biliHotSongs.loading = true;
  biliHotSongs.error = '';
  try {
    const list = await biliMusicHot();
    if (token !== biliHotToken) return;
    biliHotSongs.items = list.slice(0, 30);
    biliHotSongs.loaded = true;
  } catch (err) {
    if (token !== biliHotToken) return;
    biliHotSongs.error = toChineseError(err, '加载 Bilibili 音乐热门失败，请检查网络后重试');
  } finally {
    if (token === biliHotToken) biliHotSongs.loading = false;
  }
}

function selectTrendingTab(id: TrendingTabId): void {
  activeTrendingId.value = id;
  expanded.trending = false;
  void loadTrendingTab(id, false);
}

function selectRecommendedTab(id: RecommendedTabId): void {
  activeRecommendedId.value = id;
  expanded.recommended = false;
  void loadRecommendedTab(id, false);
}

function selectBiliRankTab(id: BiliRankTabId): void {
  activeBiliRankId.value = id;
  expanded.biliRank = false;
  void loadBiliRank(id, false);
}

function handleBiliPeriodChange(event: Event): void {
  const value = Number((event.target as HTMLSelectElement).value);
  if (!Number.isFinite(value) || value <= 0) return;
  void loadBiliRank(activeBiliRankId.value, false, value);
}

function refreshHome(): void {
  greeting.value = formatGreeting();
  if (homeMode.value === 'international') {
    void loadYoutubeHome(true);
    return;
  }
  for (const key of Object.keys(trendingStates) as TrendingTabId[]) {
    trendingStates[key].loaded = false;
  }
  for (const key of Object.keys(recommendedStates) as RecommendedTabId[]) {
    recommendedStates[key].loaded = false;
  }
  for (const key of Object.keys(biliRankStates) as BiliRankTabId[]) {
    biliRankStates[key].loaded = false;
  }
  void Promise.allSettled([
    loadRadarSongs(true),
    loadDailySongs(true),
    loadPersonalFm(true),
    loadTrendingTab(activeTrendingId.value, true),
    loadRecommendedTab(activeRecommendedId.value, true),
    loadBiliRank(activeBiliRankId.value, true),
    loadBiliHot(true),
  ]);
}

function openNeteasePlaylist(id: string, title: string, cover?: string, trackCount?: number): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id,
      platform: 'netease' as PlatformId,
      title,
      cover,
      trackCount,
      isXimalayaAlbum: false,
    },
  });
}

function openRemotePlaylist(item: NeteaseHomePlaylist): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: item.id,
      platform: item.platform,
      title: item.title,
      cover: item.cover,
      trackCount: item.trackCount,
      isXimalayaAlbum: isXimalayaPlatform(item.platform),
    },
  });
}

// 网易云登录态或账号 Cookie 变化时，立即清空并重载全部个性化栏目，避免退出/切换后旧数据残留
watch(neteaseCookie, () => {
  radarToken++;
  dailyToken++;
  fmToken++;
  trendingTokens.personalized_new_songs++;
  recommendedTokens.personalized++;
  recommendedTokens.daily_resource++;

  radarSongs.items = [];
  radarSongs.error = '';
  radarSongs.loading = false;
  radarSongs.loaded = false;

  dailySongs.items = [];
  dailySongs.error = '';
  dailySongs.loading = false;
  dailySongs.loaded = false;

  personalFm.items = [];
  personalFm.error = '';
  personalFm.loading = false;
  personalFm.loaded = false;

  trendingStates.personalized_new_songs.items = [];
  trendingStates.personalized_new_songs.error = '';
  trendingStates.personalized_new_songs.loading = false;
  trendingStates.personalized_new_songs.loaded = false;

  recommendedStates.personalized.items = [];
  recommendedStates.personalized.error = '';
  recommendedStates.personalized.loading = false;
  recommendedStates.personalized.loaded = false;

  recommendedStates.daily_resource.items = [];
  recommendedStates.daily_resource.error = '';
  recommendedStates.daily_resource.loading = false;
  recommendedStates.daily_resource.loaded = false;

  const reloads: Promise<unknown>[] = [loadRadarSongs(true)];
  if (activeTrendingId.value === 'personalized_new_songs') {
    reloads.push(loadTrendingTab('personalized_new_songs', true));
  }
  if (activeRecommendedId.value === 'personalized') {
    reloads.push(loadRecommendedTab('personalized', true));
  }
  if (neteaseSignedIn.value) {
    reloads.push(loadDailySongs(true), loadPersonalFm(true));
    if (activeRecommendedId.value === 'daily_resource') {
      reloads.push(loadRecommendedTab('daily_resource', true));
    }
  }
  void Promise.allSettled(reloads);
});

onMounted(() => {
  if (orderedTrendingTabs.value.length) {
    activeTrendingId.value = orderedTrendingTabs.value[0].id;
  }
  if (orderedRecommendedTabs.value.length) {
    activeRecommendedId.value = orderedRecommendedTabs.value[0].id;
  }
  void Promise.allSettled([
    loadRadarSongs(false),
    loadDailySongs(false),
    loadPersonalFm(false),
    loadTrendingTab(activeTrendingId.value, false),
    loadRecommendedTab(activeRecommendedId.value, false),
    loadBiliRank(activeBiliRankId.value, false),
    loadBiliHot(false),
  ]);
});
</script>

<template>
  <div class="home-page">
    <!-- 简洁分时问候顶栏（纯色背景，无渐变装饰卡片） -->
    <header class="home-header">
      <div class="header-left">
        <h1 class="home-title">{{ greeting.title }}</h1>
        <p class="home-sub">
          {{ greeting.subtitle }}
        </p>
      </div>
      <div class="header-right-ops">
        <div class="home-mode-tabs" role="tablist" aria-label="首页内容源">
          <button
            type="button"
            role="tab"
            class="home-mode-btn"
            :class="{ active: homeMode === 'domestic' }"
            :aria-selected="homeMode === 'domestic'"
            @click="switchHomeMode('domestic')"
          >
            国内首页
          </button>
          <button
            type="button"
            role="tab"
            class="home-mode-btn"
            :class="{ active: homeMode === 'international' }"
            :aria-selected="homeMode === 'international'"
            @click="switchHomeMode('international')"
          >
            <Icons name="globe" :size="13" />
            YouTube 国际首页
          </button>
        </div>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          title="前往探索"
          @click="navigate({ name: 'discover', tab: 'square' })"
        >
          <Icons name="compass" :size="14" />
          探索
        </button>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          title="调整首页栏目顺序"
          @click="navigate({ name: 'settings', section: 'home-order' })"
        >
          <Icons name="sort" :size="14" />
          栏目排序
        </button>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="anyLoading"
          title="刷新首页推荐"
          @click="refreshHome"
        >
          <Icons name="refresh" :size="15" :class="{ spin: anyLoading }" />
          刷新推荐
        </button>
      </div>
    </header>

    <!-- ==================== YouTube 国际首页模式 ==================== -->
    <template v-if="homeMode === 'international'">
      <div v-if="ytHome.loading && !ytHome.shelves.length" class="section-state">
        <Icons name="loader" :size="18" class="spin" />
        <span>正在加载 YouTube Music 国际首页…</span>
      </div>

      <div v-else-if="ytHome.error && !ytHome.shelves.length" class="section-error" role="alert">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ ytHome.error }}</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadYoutubeHome(true)">
          重试
        </button>
      </div>

      <template v-else>
        <div v-if="ytHome.error" class="section-error" role="alert">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">加载更多失败：{{ ytHome.error }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="loadYoutubeHome(!ytHome.shelves.length)"
          >
            重试
          </button>
        </div>

        <template v-for="intSec in internationalOrder" :key="`int_${intSec}`">
          <!-- 国际精选焦点 -->
          <section v-if="intSec === 'spotlight' && ytSpotlightItems.length" class="home-section">
            <div class="section-head">
              <h2>{{ ytHome.shelves[0]?.title || '国际精选焦点' }}</h2>
              <span class="badge">YouTube Music · 匿名会话</span>
            </div>
            <div class="playlists-grid">
              <button
                v-for="(item, idx) in ytSpotlightItems"
                :key="`yt_spot_${item.kind}_${item.id}_${idx}`"
                type="button"
                class="pl-card"
                @click="handleYoutubeItemClick(item, ytHome.shelves[0])"
              >
                <CoverImage :src="item.cover" :alt="item.title" :size="60" :radius="8" />
                <div class="pl-card-meta">
                  <div class="pl-card-title">{{ item.title }}</div>
                  <div class="pl-card-sub ellipsis">
                    <span class="badge" style="margin-right: 4px">{{ ytKindLabel(item.kind) }}</span>
                    {{ item.subtitle || 'YouTube Music' }}
                  </div>
                </div>
              </button>
            </div>
          </section>

          <!-- 继续播放（国际首页共享本地最近播放） -->
          <section v-else-if="intSec === 'continue' && recentTracks.length" class="home-section">
            <div class="section-head">
              <h2>继续播放</h2>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                @click="navigate({ name: 'library', tab: 'recent' })"
              >
                查看全部
              </button>
            </div>
            <div class="continue-strip">
              <button
                v-for="(track, idx) in recentTracks"
                :key="`yt_cont_${trackKey(track)}_${idx}`"
                type="button"
                class="continue-card"
                @click="playTrackList(recentTracks, idx)"
              >
                <CoverImage :src="track.cover" :alt="track.title" :size="116" :radius="10" />
                <div class="continue-title ellipsis">{{ track.title }}</div>
                <div class="continue-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
              </button>
            </div>
          </section>

          <!-- YouTube 推荐栏目流 -->
          <template v-else-if="intSec === 'feed'">
            <section
              v-for="(shelf, sIdx) in ytFeedShelves"
              :key="`yt_shelf_${sIdx}_${shelf.title}`"
              class="home-section"
            >
              <div class="section-head">
                <h2>{{ shelf.title || `推荐栏目 ${sIdx + 1}` }}</h2>
                <span class="badge">{{ shelf.items.length }} 项</span>
              </div>
              <div class="playlists-grid">
                <button
                  v-for="(item, iIdx) in shelf.items"
                  :key="`yt_${sIdx}_${item.kind}_${item.id}_${iIdx}`"
                  type="button"
                  class="pl-card"
                  @click="handleYoutubeItemClick(item, shelf)"
                >
                  <CoverImage :src="item.cover" :alt="item.title" :size="56" :radius="8" />
                  <div class="pl-card-meta">
                    <div class="pl-card-title">{{ item.title }}</div>
                    <div class="pl-card-sub ellipsis">
                      <span class="badge" style="margin-right: 4px">{{ ytKindLabel(item.kind) }}</span>
                      {{ item.subtitle || 'YouTube Music' }}
                    </div>
                  </div>
                </button>
              </div>
            </section>

            <div v-if="ytHome.continuation" class="yt-load-more">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="ytHome.loadingMore"
                @click="loadYoutubeHome(false)"
              >
                <Icons v-if="ytHome.loadingMore" name="loader" :size="14" class="spin" />
                {{ ytHome.loadingMore ? '正在加载更多栏目…' : '加载更多国际推荐栏目' }}
              </button>
            </div>
          </template>
        </template>
      </template>
    </template>

    <!-- ==================== 国内首页模式（严格按 majorOrder 排序） ==================== -->
    <template v-else>
      <template v-for="secId in majorOrder" :key="`major_${secId}`">
        <!-- 1. 继续播放 (CONTINUE) -->
        <section v-if="secId === 'continue' && recentTracks.length" class="home-section">
          <div class="section-head">
            <h2>继续播放</h2>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              @click="navigate({ name: 'library', tab: 'recent' })"
            >
              查看全部
            </button>
          </div>
          <div class="continue-strip">
            <button
              v-for="(track, idx) in recentTracks"
              :key="`${trackKey(track)}_${idx}`"
              type="button"
              class="continue-card"
              @click="playTrackList(recentTracks, idx)"
            >
              <CoverImage :src="track.cover" :alt="track.title" :size="116" :radius="10" />
              <div class="continue-title ellipsis">{{ track.title }}</div>
              <div class="continue-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
              <span v-if="getXimalayaResumeForTrack(track)" class="badge badge-accent resume-tag">
                续播 {{ formatTime(getXimalayaResumeForTrack(track)?.positionSec) }}
              </span>
            </button>
          </div>
        </section>

        <!-- 2. 雷达与每日推荐组 (RADAR，按 radarOrder 排序) -->
        <template v-else-if="secId === 'radar'">
          <template v-for="radarId in radarOrder" :key="`radar_${radarId}`">
            <!-- 2.1 私人雷达 -->
            <section v-if="radarId === 'personal_radar'" class="home-section">
      <div class="section-head">
        <h2>私人雷达</h2>
        <div class="section-ops">
          <button
            v-if="radarSongs.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.radar = !expanded.radar"
          >
            {{ expanded.radar ? '收起' : `展开全部 (${radarSongs.items.length})` }}
          </button>
          <button
            v-if="radarSongs.items.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="playTrackList(radarSongs.items, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click="openNeteasePlaylist(NETEASE_PRIVATE_RADAR_ID, '私人雷达')"
          >
            查看全部
          </button>
        </div>
      </div>

      <div v-if="radarSongs.loading && !radarSongs.items.length" class="section-state">
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载私人雷达…</span>
      </div>

      <div v-else-if="radarSongs.error && !radarSongs.items.length" class="section-error">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ radarSongs.error }}</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadRadarSongs(true)">
          重试
        </button>
      </div>

      <template v-else-if="radarSongs.items.length">
        <div v-if="radarSongs.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ radarSongs.error }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="radarSongs.loading"
            @click="loadRadarSongs(true)"
          >
            重试
          </button>
        </div>

        <div class="tracks-grid">
          <div
            v-for="(track, idx) in visibleSlice(radarSongs.items, expanded.radar)"
            :key="`radar_${trackKey(track)}_${idx}`"
            class="song-card"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(radarSongs.items, idx)"
          >
            <CoverImage :src="track.cover" :alt="track.title" :size="46" :radius="8" />
            <div class="song-info">
              <div class="song-title ellipsis">{{ track.title }}</div>
              <div class="song-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
      </template>

      <div v-else class="section-state">
        <span>暂无私人雷达曲目，登录网易云账号后体验更佳。</span>
      </div>
    </section>

    <!-- 2.2 雷达歌单 (RADAR: radar_playlists) -->
    <section v-else-if="radarId === 'radar_playlists'" class="home-section">
      <div class="section-head">
        <h2>雷达歌单</h2>
      </div>
      <div class="radar-strip">
        <button
          v-for="item in RADAR_PLAYLISTS"
          :key="item.id"
          type="button"
          class="radar-card"
          @click="openNeteasePlaylist(item.id, item.title)"
        >
          <span class="radar-badge">雷达</span>
          <span class="radar-name">{{ item.title }}</span>
          <span class="radar-source">网易云官方</span>
        </button>
      </div>
    </section>

    <!-- 2.3 每日推荐 (RADAR: daily_recommend，需网易云登录) -->
    <section v-else-if="radarId === 'daily_recommend'" class="home-section">
      <div class="section-head">
        <h2>每日推荐</h2>
        <div class="section-ops">
          <button
            v-if="neteaseSignedIn && dailySongs.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.daily = !expanded.daily"
          >
            {{ expanded.daily ? '收起' : `展开全部 (${dailySongs.items.length})` }}
          </button>
          <button
            v-if="neteaseSignedIn && dailySongs.items.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="playTrackList(dailySongs.items, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
        </div>
      </div>

      <div v-if="!neteaseSignedIn" class="section-login-empty">
        <Icons name="lock" :size="16" />
        <div class="login-empty-copy">
          <strong>请登录后启用</strong>
          <span>登录网易云音乐账号后即可获取专属每日推荐歌曲</span>
        </div>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="openAccountQrModal('netease')"
        >
          登录网易云
        </button>
      </div>

      <div v-else-if="dailySongs.loading && !dailySongs.items.length" class="section-state">
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载每日推荐…</span>
      </div>

      <div v-else-if="dailySongs.error && !dailySongs.items.length" class="section-error">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ dailySongs.error }}</span>
        <button
          v-if="needsReloginMessage(dailySongs.error)"
          type="button"
          class="btn btn-outline btn-sm"
          @click="openAccountQrModal('netease', { forceRescan: true })"
        >
          重新登录
        </button>
        <button type="button" class="btn btn-outline btn-sm" @click="loadDailySongs(true)">
          重试
        </button>
      </div>

      <template v-else-if="dailySongs.items.length">
        <div v-if="dailySongs.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ dailySongs.error }}</span>
          <button
            v-if="needsReloginMessage(dailySongs.error)"
            type="button"
            class="btn btn-outline btn-sm"
            @click="openAccountQrModal('netease', { forceRescan: true })"
          >
            重新登录
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="dailySongs.loading"
            @click="loadDailySongs(true)"
          >
            重试
          </button>
        </div>

        <div class="tracks-grid">
          <div
            v-for="(track, idx) in visibleSlice(dailySongs.items, expanded.daily)"
            :key="`daily_${trackKey(track)}_${idx}`"
            class="song-card"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(dailySongs.items, idx)"
          >
            <CoverImage :src="track.cover" :alt="track.title" :size="46" :radius="8" />
            <div class="song-info">
              <div class="song-title ellipsis">{{ track.title }}</div>
              <div class="song-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
      </template>

      <div v-else class="section-state">
        <span>今日暂无每日推荐返回，可点击重试刷新。</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadDailySongs(true)">
          重试
        </button>
      </div>
    </section>

    <!-- 2.4 私人 FM (RADAR: private_fm，需网易云登录) -->
    <section v-else-if="radarId === 'private_fm'" class="home-section">
      <div class="section-head">
        <h2>私人 FM</h2>
        <div class="section-ops">
          <button
            v-if="neteaseSignedIn && personalFm.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.fm = !expanded.fm"
          >
            {{ expanded.fm ? '收起' : `展开全部 (${personalFm.items.length})` }}
          </button>
          <button
            v-if="neteaseSignedIn"
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="personalFm.loading"
            @click="loadPersonalFm(true)"
          >
            <Icons name="refresh" :size="13" :class="{ spin: personalFm.loading }" />
            换一批
          </button>
          <button
            v-if="neteaseSignedIn && personalFm.items.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="playTrackList(personalFm.items, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
        </div>
      </div>

      <div v-if="!neteaseSignedIn" class="section-login-empty">
        <Icons name="lock" :size="16" />
        <div class="login-empty-copy">
          <strong>请登录后启用</strong>
          <span>登录网易云音乐账号后即可开启私人 FM 漫游推荐</span>
        </div>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="openAccountQrModal('netease')"
        >
          登录网易云
        </button>
      </div>

      <div v-else-if="personalFm.loading && !personalFm.items.length" class="section-state">
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载私人 FM…</span>
      </div>

      <div v-else-if="personalFm.error && !personalFm.items.length" class="section-error">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ personalFm.error }}</span>
        <button
          v-if="needsReloginMessage(personalFm.error)"
          type="button"
          class="btn btn-outline btn-sm"
          @click="openAccountQrModal('netease', { forceRescan: true })"
        >
          重新登录
        </button>
        <button type="button" class="btn btn-outline btn-sm" @click="loadPersonalFm(true)">
          重试
        </button>
      </div>

      <template v-else-if="personalFm.items.length">
        <div v-if="personalFm.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ personalFm.error }}</span>
          <button
            v-if="needsReloginMessage(personalFm.error)"
            type="button"
            class="btn btn-outline btn-sm"
            @click="openAccountQrModal('netease', { forceRescan: true })"
          >
            重新登录
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="personalFm.loading"
            @click="loadPersonalFm(true)"
          >
            重试
          </button>
        </div>

        <div class="tracks-grid">
          <div
            v-for="(track, idx) in visibleSlice(personalFm.items, expanded.fm)"
            :key="`fm_${trackKey(track)}_${idx}`"
            class="song-card"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(personalFm.items, idx)"
          >
            <CoverImage :src="track.cover" :alt="track.title" :size="46" :radius="8" />
            <div class="song-info">
              <div class="song-title ellipsis">{{ track.title }}</div>
              <div class="song-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
      </template>

      <div v-else class="section-state">
        <span>暂无私人 FM 曲目，可点击「换一批」重试。</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadPersonalFm(true)">
          重试
        </button>
      </div>
    </section>
          </template>
        </template>

    <!-- 3. 热力与榜单 (TRENDING)：按 orderedTrendingTabs 排序 -->
    <section v-else-if="secId === 'trending'" class="home-section">
      <div class="section-head wrap">
        <div class="section-title-tabs">
          <h2>热力与榜单</h2>
          <div class="inline-tabs" role="tablist" aria-label="热力与榜单分类">
            <button
              v-for="tab in orderedTrendingTabs"
              :key="tab.id"
              type="button"
              role="tab"
              class="inline-tab"
              :aria-selected="activeTrendingId === tab.id"
              @click="selectTrendingTab(tab.id)"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>

        <div class="section-ops">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click="navigate({ name: 'discover', tab: 'charts' })"
          >
            全部榜单
          </button>
          <button
            v-if="activeTrendingState.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.trending = !expanded.trending"
          >
            {{ expanded.trending ? '收起' : `展开全部 (${activeTrendingState.items.length})` }}
          </button>
          <button
            v-if="activeTrendingState.items.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="playTrackList(activeTrendingState.items, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
          <button
            v-if="activeTrendingMeta.playlistId"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="openNeteasePlaylist(activeTrendingMeta.playlistId, activeTrendingMeta.label)"
          >
            查看全部
          </button>
        </div>
      </div>

      <div v-if="activeTrendingState.loading && !activeTrendingState.items.length" class="section-state">
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载{{ activeTrendingMeta.label }}…</span>
      </div>

      <div v-else-if="activeTrendingState.error && !activeTrendingState.items.length" class="section-error">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ activeTrendingState.error }}</span>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadTrendingTab(activeTrendingId, true)"
        >
          重试
        </button>
      </div>

      <template v-else-if="activeTrendingState.items.length">
        <div v-if="activeTrendingState.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ activeTrendingState.error }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="activeTrendingState.loading"
            @click="loadTrendingTab(activeTrendingId, true)"
          >
            重试
          </button>
        </div>

        <div class="tracks-grid">
          <div
            v-for="(track, idx) in visibleSlice(activeTrendingState.items, expanded.trending)"
            :key="`${activeTrendingId}_${trackKey(track)}_${idx}`"
            class="song-card"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(activeTrendingState.items, idx)"
          >
            <span v-if="activeTrendingMeta.playlistId" class="song-rank tabular">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="44" :radius="8" />
            <div class="song-info">
              <div class="song-title ellipsis">{{ track.title }}</div>
              <div class="song-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
      </template>

      <div v-else class="section-state">
        <span>当前分类暂无返回曲目，可点击重试。</span>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadTrendingTab(activeTrendingId, true)"
        >
          重试
        </button>
      </div>
    </section>

    <!-- 4. 推荐歌单 (RECOMMENDED)：按 orderedRecommendedTabs 排序 -->
    <section v-else-if="secId === 'recommended'" class="home-section">
      <div class="section-head wrap">
        <div class="section-title-tabs">
          <h2>推荐歌单</h2>
          <div class="inline-tabs" role="tablist" aria-label="推荐歌单分类">
            <button
              v-for="tab in orderedRecommendedTabs"
              :key="tab.id"
              type="button"
              role="tab"
              class="inline-tab"
              :aria-selected="activeRecommendedId === tab.id"
              @click="selectRecommendedTab(tab.id)"
            >
              <Icons v-if="tab.requiresLogin && !neteaseSignedIn" name="lock" :size="12" />
              {{ tab.label }}
            </button>
          </div>
        </div>

        <div class="section-ops">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click="navigate({ name: 'discover', tab: 'square' })"
          >
            歌单广场
          </button>
          <button
            v-if="activeRecommendedState.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.recommended = !expanded.recommended"
          >
            {{ expanded.recommended ? '收起' : `展开全部 (${activeRecommendedState.items.length})` }}
          </button>
        </div>
      </div>

      <div
        v-if="activeRecommendedMeta.requiresLogin && !neteaseSignedIn"
        class="section-login-empty"
      >
        <Icons name="lock" :size="16" />
        <div class="login-empty-copy">
          <strong>请登录后启用</strong>
          <span>登录网易云音乐账号后即可查看每日推荐歌单</span>
        </div>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="openAccountQrModal('netease')"
        >
          登录网易云
        </button>
      </div>

      <div
        v-else-if="activeRecommendedState.loading && !activeRecommendedState.items.length"
        class="section-state"
      >
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载{{ activeRecommendedMeta.label }}…</span>
      </div>

      <div
        v-else-if="activeRecommendedState.error && !activeRecommendedState.items.length"
        class="section-error"
      >
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ activeRecommendedState.error }}</span>
        <button
          v-if="needsReloginMessage(activeRecommendedState.error)"
          type="button"
          class="btn btn-outline btn-sm"
          @click="openAccountQrModal('netease', { forceRescan: true })"
        >
          重新登录
        </button>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadRecommendedTab(activeRecommendedId, true)"
        >
          重试
        </button>
      </div>

      <template v-else-if="activeRecommendedState.items.length">
        <div v-if="activeRecommendedState.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ activeRecommendedState.error }}</span>
          <button
            v-if="needsReloginMessage(activeRecommendedState.error)"
            type="button"
            class="btn btn-outline btn-sm"
            @click="openAccountQrModal('netease', { forceRescan: true })"
          >
            重新登录
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="activeRecommendedState.loading"
            @click="loadRecommendedTab(activeRecommendedId, true)"
          >
            重试
          </button>
        </div>

        <div class="playlists-grid">
          <button
            v-for="pl in visibleSlice(activeRecommendedState.items, expanded.recommended)"
            :key="`${activeRecommendedId}_${pl.platform}_${pl.id}`"
            type="button"
            class="pl-card"
            @click="openRemotePlaylist(pl)"
          >
            <CoverImage :src="pl.cover" :alt="pl.title" :size="60" :radius="8" />
            <div class="pl-card-meta">
              <div class="pl-card-title">{{ pl.title }}</div>
              <div class="pl-card-sub">{{ playlistMetaText(pl) }}</div>
            </div>
          </button>
        </div>
      </template>

      <div v-else class="section-state">
        <span>暂无{{ activeRecommendedMeta.label }}内容，可点击重试。</span>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadRecommendedTab(activeRecommendedId, true)"
        >
          重试
        </button>
      </div>
    </section>

    <!-- 5. Bilibili 板块 (BILIBILI) -->
    <template v-else-if="secId === 'bilibili'">
    <!-- 5.1 Bilibili 音乐榜 (BILIBILI: 热门榜 / 原创榜) -->
    <section class="home-section">
      <div class="section-head wrap">
        <div class="section-title-tabs">
          <h2>Bilibili 音乐榜</h2>
          <div class="inline-tabs" role="tablist" aria-label="Bilibili 音乐榜类型">
            <button
              v-for="tab in BILI_RANK_TABS"
              :key="tab.id"
              type="button"
              role="tab"
              class="inline-tab"
              :aria-selected="activeBiliRankId === tab.id"
              @click="selectBiliRankTab(tab.id)"
            >
              {{ tab.label }}
            </button>
          </div>
          <select
            v-if="activeBiliRankState.periods.length > 1"
            class="period-select"
            aria-label="选择榜单期数"
            :value="activeBiliRankState.selectedPeriodId ?? ''"
            :disabled="activeBiliRankState.loading"
            @change="handleBiliPeriodChange"
          >
            <option
              v-for="period in activeBiliRankState.periods.slice(0, 20)"
              :key="period.id"
              :value="period.id"
            >
              {{ formatPeriodOption(period) }}
            </option>
          </select>
          <span v-else-if="activeBiliRankState.periods.length === 1" class="badge">
            {{ formatPeriodOption(activeBiliRankState.periods[0]) }}
          </span>
        </div>

        <div class="section-ops">
          <button
            v-if="activeBiliRankState.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.biliRank = !expanded.biliRank"
          >
            {{ expanded.biliRank ? '收起' : `展开全部 (${activeBiliRankState.items.length})` }}
          </button>
          <button
            v-if="activeBiliRankState.items.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="playTrackList(activeBiliRankState.items, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
        </div>
      </div>

      <div v-if="activeBiliRankState.loading && !activeBiliRankState.items.length" class="section-state">
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载 Bilibili 音乐榜（{{ activeBiliRankMeta.label }}）…</span>
      </div>

      <div v-else-if="activeBiliRankState.error && !activeBiliRankState.items.length" class="section-error">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ activeBiliRankState.error }}</span>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadBiliRank(activeBiliRankId, true, activeBiliRankState.selectedPeriodId ?? undefined)"
        >
          重试
        </button>
      </div>

      <template v-else-if="activeBiliRankState.items.length">
        <div v-if="activeBiliRankState.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ activeBiliRankState.error }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="activeBiliRankState.loading"
            @click="loadBiliRank(activeBiliRankId, true, activeBiliRankState.selectedPeriodId ?? undefined)"
          >
            重试
          </button>
        </div>

        <div class="tracks-grid">
          <div
            v-for="(track, idx) in visibleSlice(activeBiliRankState.items, expanded.biliRank)"
            :key="`bili_rank_${activeBiliRankId}_${trackKey(track)}_${idx}`"
            class="song-card"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(activeBiliRankState.items, idx)"
          >
            <span class="song-rank tabular">{{ track.raw?.rank || idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="44" :radius="8" />
            <div class="song-info">
              <div class="song-title ellipsis">{{ track.title }}</div>
              <div class="song-artist ellipsis">
                {{ track.raw?.singer || track.artist || '哔哩哔哩' }}
                <template v-if="biliRankSourceLabel(track)">
                  · {{ biliRankSourceLabel(track) }}
                </template>
                <template v-if="track.durationSec"> · {{ formatTime(track.durationSec) }}</template>
              </div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
      </template>

      <div v-else class="section-state">
        <span>当前期数暂无可播放曲目，可切换期数或重试。</span>
        <button
          type="button"
          class="btn btn-outline btn-sm"
          @click="loadBiliRank(activeBiliRankId, true, activeBiliRankState.selectedPeriodId ?? undefined)"
        >
          重试
        </button>
      </div>
    </section>

    <!-- 5.2 Bilibili 音乐热门 (BILIBILI: biliMusicHot) -->
    <section class="home-section">
      <div class="section-head">
        <h2>Bilibili 音乐热门</h2>
        <div class="section-ops">
          <button
            v-if="biliHotSongs.items.length > PREVIEW_LIMIT"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="expanded.biliHot = !expanded.biliHot"
          >
            {{ expanded.biliHot ? '收起' : `展开全部 (${biliHotSongs.items.length})` }}
          </button>
          <button
            v-if="biliHotSongs.items.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="playTrackList(biliHotSongs.items, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
        </div>
      </div>

      <div v-if="biliHotSongs.loading && !biliHotSongs.items.length" class="section-state">
        <Icons name="loader" :size="17" class="spin" />
        <span>正在加载 Bilibili 音乐热门…</span>
      </div>

      <div v-else-if="biliHotSongs.error && !biliHotSongs.items.length" class="section-error">
        <Icons name="alert" :size="16" />
        <span class="section-error-text">{{ biliHotSongs.error }}</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadBiliHot(true)">
          重试
        </button>
      </div>

      <template v-else-if="biliHotSongs.items.length">
        <div v-if="biliHotSongs.error" class="section-error">
          <Icons name="alert" :size="16" />
          <span class="section-error-text">刷新失败：{{ biliHotSongs.error }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="biliHotSongs.loading"
            @click="loadBiliHot(true)"
          >
            重试
          </button>
        </div>

        <div class="tracks-grid">
          <div
            v-for="(track, idx) in visibleSlice(biliHotSongs.items, expanded.biliHot)"
            :key="`bili_hot_${trackKey(track)}_${idx}`"
            class="song-card"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(biliHotSongs.items, idx)"
          >
            <span class="song-rank tabular">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="44" :radius="8" />
            <div class="song-info">
              <div class="song-title ellipsis">{{ track.title }}</div>
              <div class="song-artist ellipsis">{{ biliHotMetaText(track) }}</div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                :title="isTrackLiked(track) ? '取消喜欢' : '喜欢'"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
              </button>
              <button
                type="button"
                class="btn-icon"
                title="加入播放队列"
                @click="enqueueTrack(track)"
              >
                <Icons name="queue" :size="15" />
              </button>
              <TrackMenu :track="track" />
            </div>
          </div>
        </div>
      </template>

      <div v-else class="section-state">
        <span>暂无 Bilibili 音乐热门内容，可点击重试。</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadBiliHot(true)">
          重试
        </button>
      </div>
    </section>
    </template>
      </template>
    </template>
  </div>
</template>

<style scoped>
.home-page {
  display: flex;
  flex-direction: column;
  gap: 28px;
  max-width: 1200px;
}

.home-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 4px;
  flex-wrap: wrap;
}

.header-right-ops {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.home-mode-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
}

.home-mode-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.home-mode-btn:hover {
  color: var(--color-fg);
}

.home-mode-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.yt-load-more {
  display: flex;
  justify-content: center;
  padding: 6px 0 10px;
}

.home-title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--color-fg);
}

.home-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--color-fg-muted);
}

.home-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-head.wrap {
  flex-wrap: wrap;
}

.section-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--color-fg);
}

.section-title-tabs {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.section-ops {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

/* Flat inline text tabs (no glass, no border) */
.inline-tabs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.inline-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-fg-muted);
  background: transparent;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.inline-tab:hover {
  background: var(--surface-hover);
  color: var(--color-fg);
}

.inline-tab[aria-selected='true'] {
  background: var(--surface-active);
  color: var(--color-fg);
  font-weight: 600;
}

.period-select {
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--color-muted);
  color: var(--color-fg-muted);
  font-size: 12px;
  outline: none;
}

.period-select:focus {
  border-color: var(--accent);
  color: var(--color-fg);
}

/* Continue Playing Strip */
.continue-strip {
  display: flex;
  gap: 12px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.continue-card {
  width: 132px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid var(--border);
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.continue-card:hover {
  background: var(--surface-hover);
}

.continue-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-fg);
}

.continue-artist {
  font-size: 11.5px;
  color: var(--color-fg-muted);
}

.resume-tag {
  align-self: flex-start;
}

/* Radar Playlists Strip */
.sub-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 6px;
}

.sub-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-fg-muted);
}

.radar-strip {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 10px;
}

.radar-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 13px 14px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid var(--border);
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard);
}

.radar-card:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.radar-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--accent-soft);
  color: var(--accent);
}

.radar-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-fg);
}

.radar-source {
  font-size: 11.5px;
  color: var(--color-fg-subtle);
}

/* Flat Track Cards Grid */
.tracks-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 8px;
}

.song-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-card);
  border: 1px solid var(--border);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard);
}

.song-card:hover {
  background: var(--surface-hover);
}

.song-card.playing {
  background: var(--surface-active);
}

.song-rank {
  width: 22px;
  text-align: center;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-fg-subtle);
  flex-shrink: 0;
}

.song-card.playing .song-rank,
.song-card.playing .song-title {
  color: var(--accent);
}

.song-info {
  flex: 1;
  min-width: 0;
}

.song-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-fg);
}

.song-artist {
  font-size: 12px;
  color: var(--color-fg-muted);
  margin-top: 2px;
}

.song-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0.72;
  transition: opacity var(--dur-fast) var(--ease-standard);
}

.song-card:hover .song-ops,
.song-card.playing .song-ops {
  opacity: 1;
}

/* Flat Playlists Grid */
.playlists-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 10px;
}

.pl-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid var(--border);
  text-align: left;
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    border-color var(--dur-fast) var(--ease-standard);
}

.pl-card:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.pl-card-meta {
  flex: 1;
  min-width: 0;
}

.pl-card-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-fg);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pl-card-sub {
  font-size: 12px;
  color: var(--color-fg-muted);
  margin-top: 4px;
}

/* Login-required, Loading & Error States */
.section-login-empty {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: var(--color-card);
  border: 1px solid var(--border);
  color: var(--color-fg-muted);
  flex-wrap: wrap;
}

.login-empty-copy {
  flex: 1;
  min-width: 180px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12.5px;
}

.login-empty-copy strong {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-fg);
}

.section-state {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 14px;
  border-radius: var(--radius-md);
  background: var(--color-muted);
  color: var(--color-fg-muted);
  font-size: 13px;
}

.section-error {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 13px;
  flex-wrap: wrap;
}

.section-error-text {
  flex: 1;
  min-width: 180px;
  color: var(--color-fg);
}
</style>
