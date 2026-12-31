<script setup lang="ts">
/**
 * 首页视图（对照 iOS DiscoverView.swift & Android HomeScreen / strings_home.xml）
 * - 分时问候 + 日期星期 + 刷新
 * - 继续播放（读取最近播放与喜马拉雅续播进度）
 * - 快捷入口（我喜欢、我的音乐、一起听、自定义音源）
 * - 跨平台在线发现（真实调用 searchPlaylists / searchTracks，失败显中文提示与重试，绝不编造假数据）
 */
import { computed, onMounted, ref } from 'vue';
import {
  PLATFORMS,
  player,
  searchPlaylists,
  searchTracks,
  type PlatformId,
  type Track,
} from '../../core';
import {
  appStore,
  enqueueTrack,
  getMergedRecentTracks,
  getXimalayaResumeForTrack,
  isTrackLiked,
  navigate,
  playTrackList,
  searchInputRef,
  toggleLikeTrack,
  trackKey,
} from '../state/appStore';
import {
  formatGreeting,
  formatTime,
  getPlatformColor,
  getPlatformLabel,
  isXimalayaPlatform,
  toChineseError,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

interface DiscoverPlaylistItem {
  id: string;
  platform: PlatformId;
  title: string;
  cover?: string;
  trackCount?: number;
}

const greeting = ref(formatGreeting());
const selectedPlatform = ref<PlatformId>(PLATFORMS[0]?.id ?? ('kugou' as PlatformId));
const discoverTopic = ref('热歌');

const topics = [
  { label: '热门精选', query: '热歌' },
  { label: '推荐新歌', query: '新歌' },
  { label: '治愈轻音乐', query: '轻音乐' },
  { label: 'ACG 精选', query: 'ACG' },
  { label: '有声书 · 播客', query: '有声书' },
];

const loading = ref(false);
const discoverError = ref('');
const discoverWarning = ref('');
const discoverPlaylists = ref<DiscoverPlaylistItem[]>([]);
const discoverTracks = ref<Track[]>([]);

const recentTracks = computed(() => getMergedRecentTracks().slice(0, 12));
const enabledSourcesCount = computed(() => appStore.sources.filter((s) => s.enabled).length);
const loggedInCount = computed(
  () => Object.values(appStore.accounts).filter((a) => a && a.cookie).length,
);

let fetchToken = 0;

async function loadDiscoverFeed(): Promise<void> {
  greeting.value = formatGreeting();
  const token = ++fetchToken;
  loading.value = true;
  discoverError.value = '';
  discoverWarning.value = '';

  try {
    const [plRes, trRes] = await Promise.allSettled([
      searchPlaylists(selectedPlatform.value, discoverTopic.value),
      searchTracks(selectedPlatform.value, discoverTopic.value, 1),
    ]);
    if (token !== fetchToken) return;

    const pls = plRes.status === 'fulfilled' ? plRes.value.slice(0, 8) : [];
    const trs = trRes.status === 'fulfilled' ? trRes.value.slice(0, 12) : [];

    discoverPlaylists.value = pls;
    discoverTracks.value = trs;

    if (plRes.status === 'rejected' && trRes.status !== 'rejected') {
      discoverWarning.value = '推荐歌单加载失败，仅展示歌曲结果，可点「刷新推荐」重试';
    } else if (trRes.status === 'rejected' && plRes.status !== 'rejected') {
      discoverWarning.value = '趋势歌曲加载失败，仅展示歌单结果，可点「刷新推荐」重试';
    }
    if (plRes.status === 'rejected' && trRes.status === 'rejected') {
      discoverError.value = toChineseError(
        trRes.reason || plRes.reason,
        '拉取首页发现内容失败，请检查网络或切换平台重试',
      );
    }
  } catch (err) {
    if (token !== fetchToken) return;
    discoverError.value = toChineseError(err, '拉取首页发现内容失败');
  } finally {
    if (token === fetchToken) loading.value = false;
  }
}

function switchPlatform(id: PlatformId): void {
  if (selectedPlatform.value === id) return;
  selectedPlatform.value = id;
  void loadDiscoverFeed();
}

function switchTopic(query: string): void {
  if (discoverTopic.value === query) return;
  discoverTopic.value = query;
  void loadDiscoverFeed();
}

function openRemotePlaylist(item: DiscoverPlaylistItem): void {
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

function focusGlobalSearch(): void {
  searchInputRef.value?.focus();
}

onMounted(() => {
  void loadDiscoverFeed();
});
</script>

<template>
  <div class="home-page">
    <!-- 分时问候头部 -->
    <section class="home-hero">
      <div class="hero-left">
        <h1 class="hero-title">{{ greeting.title }}</h1>
        <p class="hero-sub">
          {{ greeting.subtitle }} · 已登录 {{ loggedInCount }} 个平台 · 已启用 {{ enabledSourcesCount }} 个音源
        </p>
      </div>
      <div class="hero-actions">
        <button type="button" class="btn btn-tonal" @click="focusGlobalSearch">
          <Icons name="search" :size="16" />
          顶栏搜索
        </button>
        <button type="button" class="btn btn-outline" :disabled="loading" @click="loadDiscoverFeed">
          <Icons name="refresh" :size="16" :class="{ spin: loading }" />
          刷新推荐
        </button>
      </div>
    </section>

    <!-- 快捷入口（对齐移动端快捷卡片） -->
    <section class="quick-grid">
      <button type="button" class="quick-card" @click="navigate({ name: 'liked' })">
        <div class="quick-icon" style="background: rgba(230, 73, 111, 0.14); color: #e6496f">
          <Icons name="heart-filled" :size="20" />
        </div>
        <div class="quick-info">
          <div class="quick-name">我喜欢的音乐</div>
          <div class="quick-desc">{{ appStore.likedTracks.length }} 首收藏曲目</div>
        </div>
      </button>

      <button type="button" class="quick-card" @click="navigate({ name: 'library', tab: 'recent' })">
        <div class="quick-icon" style="background: var(--accent-soft); color: var(--accent)">
          <Icons name="clock" :size="20" />
        </div>
        <div class="quick-info">
          <div class="quick-name">继续播放</div>
          <div class="quick-desc">{{ recentTracks.length }} 条最近收听</div>
        </div>
      </button>

      <button type="button" class="quick-card" @click="navigate({ name: 'together' })">
        <div class="quick-icon" style="background: rgba(37, 155, 107, 0.14); color: #259b6b">
          <Icons name="together" :size="20" />
        </div>
        <div class="quick-info">
          <div class="quick-name">一起听</div>
          <div class="quick-desc">
            {{ appStore.together.connected ? `房间 ${appStore.together.room}` : '云端同步房间' }}
          </div>
        </div>
      </button>

      <button
        type="button"
        class="quick-card"
        @click="navigate({ name: 'settings', section: 'sources' })"
      >
        <div class="quick-icon" style="background: rgba(104, 66, 181, 0.14); color: #7e57c2">
          <Icons name="waveform" :size="20" />
        </div>
        <div class="quick-info">
          <div class="quick-name">自定义音源</div>
          <div class="quick-desc">启用 {{ enabledSourcesCount }} / {{ appStore.sources.length }}</div>
        </div>
      </button>
    </section>

    <!-- 继续播放横向卡片 -->
    <section v-if="recentTracks.length" class="home-section">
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
          <CoverImage :src="track.cover" :alt="track.title" :size="116" :radius="12" />
          <div class="continue-title ellipsis">{{ track.title }}</div>
          <div class="continue-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
          <span
            v-if="getXimalayaResumeForTrack(track)"
            class="badge badge-accent resume-tag"
          >
            续播 {{ formatTime(getXimalayaResumeForTrack(track)?.positionSec) }}
          </span>
        </button>
      </div>
    </section>

    <!-- 跨平台在线发现 -->
    <section class="home-section">
      <div class="section-head wrap">
        <h2>在线发现 · {{ getPlatformLabel(selectedPlatform) }}</h2>
        <div class="topic-row">
          <button
            v-for="t in topics"
            :key="t.query"
            type="button"
            class="chip"
            :class="{ active: discoverTopic === t.query }"
            @click="switchTopic(t.query)"
          >
            {{ t.label }}
          </button>
        </div>
      </div>

      <div class="platform-bar">
        <button
          v-for="p in PLATFORMS"
          :key="p.id"
          type="button"
          class="chip"
          :class="{ active: selectedPlatform === p.id }"
          @click="switchPlatform(p.id)"
        >
          <span
            class="p-dot"
            :style="{ background: selectedPlatform === p.id ? 'currentColor' : getPlatformColor(p.id) }"
          />
          {{ p.label }}
        </button>
      </div>

      <div v-if="loading" class="home-state card-subtle">
        <Icons name="loader" :size="20" class="spin" />
        <span>正在为你加载 {{ getPlatformLabel(selectedPlatform) }} 推荐内容…</span>
      </div>

      <div v-else-if="discoverError" class="home-error card-subtle">
        <Icons name="alert" :size="20" />
        <div class="home-error-body">
          <strong>首页推荐加载失败</strong>
          <p>{{ discoverError }}</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" @click="loadDiscoverFeed">
          重试
        </button>
      </div>

      <template v-else>
        <div v-if="discoverWarning" class="home-state card-subtle">
          <Icons name="alert" :size="18" />
          <span>{{ discoverWarning }}</span>
        </div>
        <!-- 推荐歌单 / 喜马拉雅专辑 -->
        <div v-if="discoverPlaylists.length" class="sub-block">
          <h3 class="sub-title">
            {{ isXimalayaPlatform(selectedPlatform) ? '精选专辑' : '推荐歌单' }}
          </h3>
          <div class="discover-pl-grid">
            <button
              v-for="pl in discoverPlaylists"
              :key="`${pl.platform}_${pl.id}`"
              type="button"
              class="pl-card card"
              @click="openRemotePlaylist(pl)"
            >
              <CoverImage :src="pl.cover" :alt="pl.title" :size="64" :radius="10" />
              <div class="pl-card-meta">
                <div class="pl-card-title">{{ pl.title }}</div>
                <div class="pl-card-sub">
                  {{ getPlatformLabel(pl.platform) }}
                  <template v-if="pl.trackCount"> · {{ pl.trackCount }} 首</template>
                </div>
              </div>
            </button>
          </div>
        </div>

        <!-- 推荐歌曲 -->
        <div v-if="discoverTracks.length" class="sub-block">
          <div class="sub-head">
            <h3 class="sub-title">
              {{ isXimalayaPlatform(selectedPlatform) ? '热门声音' : '趋势歌曲' }}
            </h3>
            <button
              type="button"
              class="btn btn-tonal btn-sm"
              @click="playTrackList(discoverTracks, 0)"
            >
              <Icons name="play" :size="14" />
              播放全部
            </button>
          </div>

          <div class="discover-tracks-grid">
            <div
              v-for="(track, idx) in discoverTracks"
              :key="`${trackKey(track)}_${idx}`"
              class="song-mini-card"
              :class="{ playing: trackKey(player.state.current) === trackKey(track) }"
              @click="playTrackList(discoverTracks, idx)"
            >
              <CoverImage :src="track.cover" :alt="track.title" :size="48" :radius="9" />
              <div class="song-mini-info">
                <div class="song-mini-title ellipsis">{{ track.title }}</div>
                <div class="song-mini-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
              </div>
              <div class="song-mini-ops" @click.stop>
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
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="!discoverPlaylists.length && !discoverTracks.length"
          class="home-state card-subtle"
        >
          <span>当前平台暂无返回结果，可切换上方平台或使用顶栏搜索探索更多音乐。</span>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.home-page {
  display: flex;
  flex-direction: column;
  gap: 26px;
  max-width: 1220px;
}

.home-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 26px;
  border-radius: var(--radius-lg);
  background: linear-gradient(135deg, var(--header-grad-start), var(--header-grad-end));
  backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--shadow-card);
  color: var(--header-text);
  flex-wrap: wrap;
}

.hero-title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
}

.hero-sub {
  margin: 6px 0 0;
  font-size: 13.5px;
  color: var(--header-subtext);
}

.hero-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.quick-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
}

.quick-card {
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-card);
  backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge);
  box-shadow: var(--shadow-card);
  text-align: left;
  transition: transform var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard);
}

.quick-card:hover {
  transform: translateY(-2px);
  border-color: var(--glass-edge-strong);
  background: var(--glass-surface-card-strong);
}

.quick-icon {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.quick-name {
  font-size: 14.5px;
  font-weight: 600;
}

.quick-desc {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.home-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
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
  font-size: 18px;
  font-weight: 700;
}

.continue-strip {
  display: flex;
  gap: 14px;
  overflow-x: auto;
  padding-bottom: 6px;
}

.continue-card {
  width: 134px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-card);
  backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge);
  box-shadow: var(--shadow-card);
  text-align: left;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), transform var(--dur-fast) var(--ease-standard);
}

.continue-card:hover {
  background: var(--glass-surface-card-strong);
  border-color: var(--glass-edge-strong);
  transform: translateY(-2px);
}

.continue-title {
  font-size: 13px;
  font-weight: 600;
}

.continue-artist {
  font-size: 11.5px;
  color: var(--text-secondary);
}

.resume-tag {
  align-self: flex-start;
}

.topic-row,
.platform-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.p-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.home-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 36px 20px;
  color: var(--text-secondary);
}

.home-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 18px;
  border-color: var(--danger);
  color: var(--danger);
}

.home-error-body {
  flex: 1;
}

.home-error-body p {
  margin: 3px 0 0;
  color: var(--text);
  font-size: 13px;
}

.sub-block {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sub-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-secondary);
}

.discover-pl-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
}

.pl-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  text-align: left;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.pl-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
}

.pl-card-meta {
  flex: 1;
  min-width: 0;
}

.pl-card-title {
  font-size: 13.5px;
  font-weight: 600;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pl-card-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 4px;
}

.discover-tracks-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 10px;
}

.song-mini-card {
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
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), transform var(--dur-fast) var(--ease-standard);
}

.song-mini-card:hover {
  background: var(--glass-surface-row-hover);
  border-color: var(--glass-edge-strong);
  transform: translateX(2px);
}

.song-mini-card.playing {
  background: var(--glass-surface-row-active);
  border-color: var(--glass-edge-strong);
}

.song-mini-info {
  flex: 1;
  min-width: 0;
}

.song-mini-title {
  font-size: 13.5px;
  font-weight: 600;
}

.song-mini-artist {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.song-mini-ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
