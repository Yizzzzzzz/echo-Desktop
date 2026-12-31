<script setup lang="ts">
/**
 * 发现页：歌单广场分类（网易云 tags / 热门 / 最新 / 精品）+ 官方榜单（网易云全部榜单 + 核心榜 + B站音乐榜）
 */
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  biliMusicRankPeriods,
  biliMusicRankTracks,
  neteaseChartTracks,
  neteaseHighQualityPlaylists,
  neteasePlaylistTags,
  neteaseTopPlaylists,
  neteaseToplists,
  player,
  type BiliMusicRankPeriod,
  type NeteaseHomePlaylist,
  type PlaylistResult,
  type Track,
} from '../../core';
import {
  appStore,
  currentRoute,
  enqueueTrack,
  isTrackLiked,
  navigate,
  playTrackList,
  replaceCurrentRoute,
  requestDownloadTrack,
  toggleLikeTrack,
  trackKey,
} from '../state/appStore';
import { formatPlayCount, formatTime, toChineseError } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

const activeTab = ref<'square' | 'charts'>('square');

// 歌单广场状态
const tags = ref<string[]>(['全部']);
const selectedTag = ref('全部');
const squareMode = ref<'hot' | 'new' | 'hq'>('hot');
const squareState = reactive({
  items: [] as NeteaseHomePlaylist[],
  loading: false,
  loadingMore: false,
  error: '',
  offset: 0,
  hasMore: true,
});
let squareToken = 0;

// 官方榜单状态
const toplistsState = reactive({
  items: [] as PlaylistResult[],
  loading: false,
  loaded: false,
  error: '',
});

const quickCharts: { id: 'top_soaring' | 'top_hot' | 'top_new' | 'personal_radar'; label: string }[] = [
  { id: 'top_soaring', label: '飙升榜' },
  { id: 'top_hot', label: '热歌榜' },
  { id: 'top_new', label: '新歌榜' },
  { id: 'personal_radar', label: '私人雷达' },
];
const activeQuickChart = ref<'top_soaring' | 'top_hot' | 'top_new' | 'personal_radar'>('top_soaring');
const quickChartState = reactive({
  tracks: [] as Track[],
  loading: false,
  error: '',
});
let quickChartToken = 0;

// B站音乐榜
const biliListType = ref<1 | 2>(1);
const biliState = reactive({
  periods: [] as BiliMusicRankPeriod[],
  selectedPeriodId: null as number | null,
  tracks: [] as Track[],
  loading: false,
  error: '',
  loaded: false,
});
let biliToken = 0;

watch(
  () => currentRoute(),
  (r) => {
    if (r.name === 'discover' && r.tab) {
      activeTab.value = r.tab;
    }
  },
  { immediate: true },
);

watch(activeTab, (tab) => {
  const r = currentRoute();
  if (r.name === 'discover' && r.tab !== tab) {
    replaceCurrentRoute({ name: 'discover', tab });
  }
  if (tab === 'charts') {
    if (!toplistsState.loaded && !toplistsState.loading) void loadToplists();
    if (!quickChartState.tracks.length && !quickChartState.loading) void loadQuickChart(activeQuickChart.value);
    if (!biliState.loaded && !biliState.loading) void loadBiliRank(biliListType.value);
  }
});

async function loadTags(): Promise<void> {
  try {
    const list = await neteasePlaylistTags();
    tags.value = ['全部', ...list.filter((t) => t && t !== '全部')];
  } catch {
    // 保留默认分类标签
  }
}

async function loadSquare(reset = true): Promise<void> {
  const token = ++squareToken;
  if (reset) {
    squareState.loading = true;
    squareState.error = '';
    squareState.offset = 0;
  } else {
    if (squareState.loadingMore || !squareState.hasMore) return;
    squareState.loadingMore = true;
  }
  try {
    let list: NeteaseHomePlaylist[];
    if (squareMode.value === 'hq') {
      const before = reset ? 0 : (squareState.items.at(-1)?.updateTime ?? 0);
      list = await neteaseHighQualityPlaylists(selectedTag.value, 30, before);
    } else {
      const offset = reset ? 0 : squareState.offset;
      list = await neteaseTopPlaylists(selectedTag.value, squareMode.value, 30, offset);
    }
    if (token !== squareToken) return;
    if (reset) {
      squareState.items = list;
      squareState.offset = list.length;
    } else {
      const seen = new Set(squareState.items.map((x) => x.id));
      const fresh = list.filter((x) => !seen.has(x.id));
      squareState.items = [...squareState.items, ...fresh];
      squareState.offset += list.length;
    }
    squareState.hasMore = list.length >= 24;
  } catch (err) {
    if (token !== squareToken) return;
    squareState.error = toChineseError(err, '加载歌单广场失败');
  } finally {
    if (token === squareToken) {
      squareState.loading = false;
      squareState.loadingMore = false;
    }
  }
}

async function loadToplists(): Promise<void> {
  toplistsState.loading = true;
  toplistsState.error = '';
  try {
    toplistsState.items = await neteaseToplists();
    toplistsState.loaded = true;
  } catch (err) {
    toplistsState.error = toChineseError(err, '加载网易云官方榜单失败');
  } finally {
    toplistsState.loading = false;
  }
}

async function loadQuickChart(id: typeof activeQuickChart.value): Promise<void> {
  activeQuickChart.value = id;
  const token = ++quickChartToken;
  quickChartState.loading = true;
  quickChartState.error = '';
  try {
    const tracks = await neteaseChartTracks(id);
    if (token !== quickChartToken) return;
    quickChartState.tracks = tracks.slice(0, 20);
  } catch (err) {
    if (token !== quickChartToken) return;
    quickChartState.error = toChineseError(err, '加载榜单曲目失败');
  } finally {
    if (token === quickChartToken) quickChartState.loading = false;
  }
}

async function loadBiliRank(listType: 1 | 2, periodId?: number): Promise<void> {
  biliListType.value = listType;
  const token = ++biliToken;
  biliState.loading = true;
  biliState.error = '';
  try {
    let targetId = periodId;
    if (targetId == null) {
      const periods = await biliMusicRankPeriods(listType);
      if (token !== biliToken) return;
      biliState.periods = periods;
      targetId = periods[0]?.id;
    }
    if (targetId == null) {
      biliState.tracks = [];
      biliState.selectedPeriodId = null;
      biliState.loaded = true;
      return;
    }
    biliState.selectedPeriodId = targetId;
    const list = await biliMusicRankTracks(targetId);
    if (token !== biliToken) return;
    biliState.tracks = list.slice(0, 20);
    biliState.loaded = true;
  } catch (err) {
    if (token !== biliToken) return;
    biliState.error = toChineseError(err, '加载 B 站音乐榜失败');
  } finally {
    if (token === biliToken) biliState.loading = false;
  }
}

function selectTag(tag: string): void {
  if (selectedTag.value === tag) return;
  selectedTag.value = tag;
  void loadSquare(true);
}

function selectMode(mode: 'hot' | 'new' | 'hq'): void {
  if (squareMode.value === mode) return;
  squareMode.value = mode;
  void loadSquare(true);
}

function openPlaylist(pl: PlaylistResult): void {
  navigate({
    name: 'remote-playlist',
    playlist: {
      id: pl.id,
      platform: pl.platform,
      title: pl.title,
      cover: pl.cover,
      trackCount: pl.trackCount,
    },
  });
}

function handlePeriodSelect(e: Event): void {
  const val = Number((e.target as HTMLSelectElement).value);
  if (Number.isFinite(val) && val > 0) {
    void loadBiliRank(biliListType.value, val);
  }
}

const activeQuickChartLabel = computed(
  () => quickCharts.find((c) => c.id === activeQuickChart.value)?.label ?? '榜单',
);

onMounted(() => {
  void loadTags();
  void loadSquare(true);
  if (activeTab.value === 'charts') {
    void loadToplists();
    void loadQuickChart(activeQuickChart.value);
    void loadBiliRank(biliListType.value);
  }
});
</script>

<template>
  <div class="discover-page">
    <header class="page-head">
      <div>
        <h1>广场与榜单</h1>
        <p class="page-sub">浏览网易云分类歌单广场、全部官方榜单与 Bilibili 音乐周榜</p>
      </div>
      <div class="mode-switch" role="tablist" aria-label="发现视图">
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: activeTab === 'square' }"
          :aria-selected="activeTab === 'square'"
          @click="activeTab = 'square'"
        >
          歌单广场
        </button>
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: activeTab === 'charts' }"
          :aria-selected="activeTab === 'charts'"
          @click="activeTab = 'charts'"
        >
          官方榜单
        </button>
      </div>
    </header>

    <!-- 歌单广场 -->
    <template v-if="activeTab === 'square'">
      <section class="card panel">
        <div class="panel-head wrap">
          <div class="mode-switch" role="tablist" aria-label="歌单排序">
            <button
              type="button"
              role="tab"
              class="mode-btn"
              :class="{ active: squareMode === 'hot' }"
              @click="selectMode('hot')"
            >
              最热
            </button>
            <button
              type="button"
              role="tab"
              class="mode-btn"
              :class="{ active: squareMode === 'new' }"
              @click="selectMode('new')"
            >
              最新
            </button>
            <button
              type="button"
              role="tab"
              class="mode-btn"
              :class="{ active: squareMode === 'hq' }"
              @click="selectMode('hq')"
            >
              精品歌单
            </button>
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            :disabled="squareState.loading"
            @click="loadSquare(true)"
          >
            <Icons name="refresh" :size="14" :class="{ spin: squareState.loading }" />
            刷新
          </button>
        </div>

        <div class="tags-strip">
          <button
            v-for="tag in tags.slice(0, 28)"
            :key="tag"
            type="button"
            class="chip"
            :class="{ active: selectedTag === tag }"
            @click="selectTag(tag)"
          >
            {{ tag }}
          </button>
        </div>
      </section>

      <div v-if="squareState.loading && !squareState.items.length" class="state-box card-subtle">
        <Icons name="loader" :size="18" class="spin" />
        <span>正在加载「{{ selectedTag }}」歌单…</span>
      </div>

      <div v-else-if="squareState.error" class="err-box" role="alert">
        <span>{{ squareState.error }}</span>
        <button type="button" class="btn btn-outline btn-sm" @click="loadSquare(true)">重试</button>
      </div>

      <template v-else-if="squareState.items.length">
        <div class="pl-grid">
          <button
            v-for="pl in squareState.items"
            :key="`sq_${pl.id}`"
            type="button"
            class="pl-card card"
            @click="openPlaylist(pl)"
          >
            <CoverImage :src="pl.cover" :alt="pl.title" :size="60" :radius="8" />
            <div class="pl-meta">
              <div class="pl-title">{{ pl.title }}</div>
              <div class="pl-sub">
                <template v-if="formatPlayCount(pl.playCount)">
                  {{ formatPlayCount(pl.playCount) }}播放
                </template>
                <template v-if="pl.trackCount"> · {{ pl.trackCount }} 首</template>
              </div>
            </div>
          </button>
        </div>

        <div v-if="squareState.hasMore" class="load-more-row">
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="squareState.loadingMore"
            @click="loadSquare(false)"
          >
            {{ squareState.loadingMore ? '加载中…' : '加载更多歌单' }}
          </button>
        </div>
      </template>

      <div v-else class="state-box card-subtle">当前分类暂无返回歌单。</div>
    </template>

    <!-- 官方榜单 -->
    <template v-else>
      <!-- 网易云核心榜单直览 -->
      <section class="card panel">
        <div class="panel-head wrap">
          <div class="title-with-tabs">
            <h2>网易云核心榜单</h2>
            <div class="mode-switch">
              <button
                v-for="c in quickCharts"
                :key="c.id"
                type="button"
                class="mode-btn"
                :class="{ active: activeQuickChart === c.id }"
                @click="loadQuickChart(c.id)"
              >
                {{ c.label }}
              </button>
            </div>
          </div>
          <button
            v-if="quickChartState.tracks.length"
            type="button"
            class="btn btn-tonal btn-sm"
            @click="playTrackList(quickChartState.tracks, 0)"
          >
            <Icons name="play" :size="13" />
            播放 {{ activeQuickChartLabel }}
          </button>
        </div>

        <div v-if="quickChartState.loading" class="state-box card-subtle">
          <Icons name="loader" :size="16" class="spin" /> 正在加载{{ activeQuickChartLabel }}…
        </div>
        <div v-else-if="quickChartState.error" class="err-box" role="alert">
          <span>{{ quickChartState.error }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadQuickChart(activeQuickChart)">
            重试
          </button>
        </div>
        <div v-else class="tracks-grid">
          <div
            v-for="(track, idx) in quickChartState.tracks"
            :key="`qc_${trackKey(track)}_${idx}`"
            class="song-row"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(quickChartState.tracks, idx)"
          >
            <span class="rank-num tabular">{{ idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="7" />
            <div class="song-meta">
              <div class="ellipsis song-title">{{ track.title }}</div>
              <div class="ellipsis song-sub">{{ track.artist || '未知歌手' }}</div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                type="button"
                class="btn-icon"
                :class="{ active: isTrackLiked(track) }"
                title="喜欢"
                @click="toggleLikeTrack(track)"
              >
                <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="14" />
              </button>
              <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                <Icons name="queue" :size="14" />
              </button>
              <button type="button" class="btn-icon" title="下载" @click="requestDownloadTrack(track)">
                <Icons name="download" :size="14" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 网易云全部官方榜单 -->
      <section class="card panel">
        <div class="panel-head">
          <h2>网易云全部官方榜单</h2>
          <button type="button" class="btn btn-ghost btn-sm" @click="loadToplists">
            <Icons name="refresh" :size="14" :class="{ spin: toplistsState.loading }" />
            刷新
          </button>
        </div>

        <div v-if="toplistsState.loading && !toplistsState.items.length" class="state-box card-subtle">
          <Icons name="loader" :size="16" class="spin" /> 正在加载全部官方榜单…
        </div>
        <div v-else-if="toplistsState.error" class="err-box" role="alert">
          <span>{{ toplistsState.error }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="loadToplists">重试</button>
        </div>
        <div v-else class="pl-grid">
          <button
            v-for="item in toplistsState.items"
            :key="`tl_${item.id}`"
            type="button"
            class="pl-card card-subtle"
            @click="openPlaylist(item)"
          >
            <CoverImage :src="item.cover" :alt="item.title" :size="54" :radius="8" />
            <div class="pl-meta">
              <div class="pl-title">{{ item.title }}</div>
              <div class="pl-sub">
                网易云榜单
                <template v-if="item.trackCount != null"> · {{ item.trackCount }} 首</template>
              </div>
            </div>
          </button>
        </div>
      </section>

      <!-- Bilibili 音乐周榜 -->
      <section class="card panel">
        <div class="panel-head wrap">
          <div class="title-with-tabs">
            <h2>Bilibili 音乐榜</h2>
            <div class="mode-switch">
              <button
                type="button"
                class="mode-btn"
                :class="{ active: biliListType === 1 }"
                @click="loadBiliRank(1)"
              >
                热门榜
              </button>
              <button
                type="button"
                class="mode-btn"
                :class="{ active: biliListType === 2 }"
                @click="loadBiliRank(2)"
              >
                原创榜
              </button>
            </div>
            <select
              v-if="biliState.periods.length > 1"
              class="period-select"
              :value="biliState.selectedPeriodId ?? ''"
              @change="handlePeriodSelect"
            >
              <option v-for="p in biliState.periods.slice(0, 20)" :key="p.id" :value="p.id">
                第 {{ p.periodNumber || p.id }} 期
              </option>
            </select>
          </div>
          <button
            v-if="biliState.tracks.length"
            type="button"
            class="btn btn-tonal btn-sm"
            @click="playTrackList(biliState.tracks, 0)"
          >
            <Icons name="play" :size="13" />
            播放全部
          </button>
        </div>

        <div v-if="biliState.loading" class="state-box card-subtle">
          <Icons name="loader" :size="16" class="spin" /> 正在加载 B 站音乐榜…
        </div>
        <div v-else-if="biliState.error" class="err-box" role="alert">
          <span>{{ biliState.error }}</span>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="loadBiliRank(biliListType, biliState.selectedPeriodId ?? undefined)"
          >
            重试
          </button>
        </div>
        <div v-else class="tracks-grid">
          <div
            v-for="(track, idx) in biliState.tracks"
            :key="`br_${trackKey(track)}_${idx}`"
            class="song-row"
            :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
            @click="playTrackList(biliState.tracks, idx)"
          >
            <span class="rank-num tabular">{{ track.raw?.rank || idx + 1 }}</span>
            <CoverImage :src="track.cover" :alt="track.title" :size="40" :radius="7" />
            <div class="song-meta">
              <div class="ellipsis song-title">{{ track.title }}</div>
              <div class="ellipsis song-sub">
                {{ track.artist || '哔哩哔哩' }}
                <template v-if="track.durationSec"> · {{ formatTime(track.durationSec) }}</template>
              </div>
            </div>
            <div class="song-ops" @click.stop>
              <button
                v-if="/^BV/i.test(track.platformId)"
                type="button"
                class="btn-icon"
                title="查看分P"
                @click="appStore.biliPartsModal = { bvid: track.platformId, title: track.title }"
              >
                <Icons name="layers" :size="14" />
              </button>
              <button type="button" class="btn-icon" title="加入队列" @click="enqueueTrack(track)">
                <Icons name="queue" :size="14" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.discover-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1200px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.page-head h1 {
  margin: 0;
  font-size: 22px;
}

.page-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.mode-switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
}

.mode-btn {
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-fg-muted);
}

.mode-btn:hover {
  color: var(--color-fg);
}

.mode-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.panel {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.panel-head.wrap {
  flex-wrap: wrap;
}

.panel-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.title-with-tabs {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.tags-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.period-select {
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--color-muted);
  color: var(--color-fg);
  font-size: 12px;
}

.pl-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 10px;
}

.pl-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);
}

.pl-card:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.pl-meta {
  flex: 1;
  min-width: 0;
}

.pl-title {
  font-size: 13.5px;
  font-weight: 600;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pl-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 3px;
}

.tracks-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 8px;
}

.song-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
  cursor: pointer;
}

.song-row:hover {
  background: var(--color-muted-hover);
}

.song-row.playing {
  background: var(--surface-active);
}

.rank-num {
  width: 22px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.song-meta {
  flex: 1;
  min-width: 0;
}

.song-title {
  font-size: 13.5px;
  font-weight: 600;
}

.song-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.song-ops {
  display: flex;
  align-items: center;
  gap: 2px;
}

.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  color: var(--text-secondary);
  font-size: 13px;
}

.err-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 13px;
}

.load-more-row {
  display: flex;
  justify-content: center;
  padding: 6px 0;
}
</style>
