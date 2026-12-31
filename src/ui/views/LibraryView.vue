<script setup lang="ts">
/**
 * 我的音乐视图（对照 iOS MineView.swift & Android LibraryScreen / strings_library.xml）
 * - 平台渐变个人资料卡（昵称、听歌统计摘要、账号登录入口）
 * - 四等分快捷卡片：我喜欢的音乐 / 最近播放 / 本地歌单 / 下载记录
 * - 横向最近播放条
 * - 分类切换：本地歌单 / 收藏歌单 / 最近播放 / 下载记录 / 喜马拉雅续播
 */
import { computed, ref, watch } from 'vue';
import { getStats, player } from '../../core';
import {
  appStore,
  clearLocalRecentTracks,
  clearXimalayaResumes,
  currentRoute,
  deleteLocalPlaylist,
  enqueueTrack,
  getMergedRecentTracks,
  getPrimaryLoggedInAccount,
  isTrackLiked,
  navigate,
  openAccountQrModal,
  playTrackList,
  removeDownloadRecord,
  replaceCurrentRoute,
  startDownloadTrack,
  toggleFavoritePlaylist,
  toggleLikeTrack,
  trackKey,
} from '../state/appStore';
import {
  formatDurationChinese,
  formatTime,
  getPlatformLabel,
  isXimalayaPlatform,
} from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';
import LocatePlayingButton from '../components/LocatePlayingButton.vue';

const activeTab = ref<'local' | 'favorites' | 'recent' | 'downloads' | 'ximalaya'>('local');
const recentListEl = ref<HTMLElement | null>(null);
const flashTrackId = ref('');

watch(
  () => currentRoute(),
  (r) => {
    if (r.name === 'library' && r.tab) {
      if (['local', 'favorites', 'recent', 'downloads', 'ximalaya'].includes(r.tab)) {
        activeTab.value = r.tab as typeof activeTab.value;
      }
    }
  },
  { immediate: true },
);

watch(activeTab, (tab) => {
  const r = currentRoute();
  if (r.name === 'library' && r.tab !== tab) {
    replaceCurrentRoute({ name: 'library', tab });
  }
});

const primaryAccount = computed(() => getPrimaryLoggedInAccount());

const coreStats = computed(() => {
  void appStore.statsVersion;
  try {
    return getStats();
  } catch {
    return { totalPlays: 0, totalSeconds: 0, byPlatform: {}, recent: [] };
  }
});

const profileTitle = computed(() => {
  if (!primaryAccount.value) return '我的音乐库';
  return primaryAccount.value.nickname?.trim() || `${getPlatformLabel(primaryAccount.value.platform)}用户`;
});

const profileSubtitle = computed(() => {
  if (coreStats.value.totalPlays > 0 || primaryAccount.value) {
    return `累计播放 ${coreStats.value.totalPlays} 次 · ${formatDurationChinese(coreStats.value.totalSeconds)}`;
  }
  return '登录平台账号以同步歌单';
});

const recentTracks = computed(() => getMergedRecentTracks());

const ximalayaResumeList = computed(() =>
  Object.values(appStore.ximalayaResumes).sort((a, b) => b.updatedAt - a.updatedAt),
);

const currentInRecent = computed(() => {
  if (activeTab.value !== 'recent' || !player.state.current) return false;
  const curKey = trackKey(player.state.current);
  return recentTracks.value.some((t) => trackKey(t) === curKey);
});

function locateInRecent(): void {
  if (!player.state.current) return;
  const k = trackKey(player.state.current);
  const el = recentListEl.value?.querySelector(`[data-track-key="${CSS.escape(k)}"]`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashTrackId.value = k;
    window.setTimeout(() => {
      if (flashTrackId.value === k) flashTrackId.value = '';
    }, 1100);
  }
}

function confirmDeletePlaylist(id: string, name: string): void {
  if (window.confirm(`确定要删除本地歌单「${name}」吗？此操作不可恢复。`)) {
    deleteLocalPlaylist(id);
  }
}
</script>

<template>
  <div class="library-page">
    <!-- 顶部个人资料渐变卡片 -->
    <section class="profile-banner">
      <div class="profile-main">
        <div class="profile-avatar">
          <span v-if="primaryAccount">{{ profileTitle.slice(0, 1).toUpperCase() }}</span>
          <Icons v-else name="user" :size="24" />
        </div>
        <div>
          <h1 class="profile-name">{{ profileTitle }}</h1>
          <p class="profile-sub">{{ profileSubtitle }}</p>
        </div>
      </div>
      <div class="profile-actions">
        <button type="button" class="btn btn-tonal" @click="navigate({ name: 'stats' })">
          <Icons name="stats" :size="16" />
          播放统计
        </button>
        <button
          type="button"
          class="btn btn-primary"
          @click="openAccountQrModal()"
        >
          <Icons name="qr" :size="16" />
          扫码登录
        </button>
      </div>
    </section>

    <!-- 四等分快捷入口（对齐移动端 MineView 四宫格） -->
    <section class="shortcuts-grid">
      <button type="button" class="shortcut-card card" @click="navigate({ name: 'liked' })">
        <Icons name="heart-filled" :size="22" style="color: #e6496f" />
        <div class="shortcut-label">我喜欢的音乐</div>
        <div class="shortcut-count">{{ appStore.likedTracks.length }} 首</div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeTab = 'recent'">
        <Icons name="clock" :size="22" style="color: var(--accent)" />
        <div class="shortcut-label">最近播放</div>
        <div class="shortcut-count">{{ recentTracks.length }} 首</div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeTab = 'local'">
        <Icons name="playlist" :size="22" style="color: #1888f5" />
        <div class="shortcut-label">本地歌单</div>
        <div class="shortcut-count">{{ appStore.localPlaylists.length }} 个</div>
      </button>

      <button type="button" class="shortcut-card card" @click="activeTab = 'downloads'">
        <Icons name="download" :size="22" style="color: #259b6b" />
        <div class="shortcut-label">下载管理</div>
        <div class="shortcut-count">{{ appStore.downloads.length }} 条记录</div>
      </button>
    </section>

    <!-- 分类筛选条 -->
    <section class="tab-bar">
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'local' }"
        @click="activeTab = 'local'"
      >
        本地歌单 ({{ appStore.localPlaylists.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'favorites' }"
        @click="activeTab = 'favorites'"
      >
        收藏歌单 ({{ appStore.favoritePlaylists.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'recent' }"
        @click="activeTab = 'recent'"
      >
        最近播放 ({{ recentTracks.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'downloads' }"
        @click="activeTab = 'downloads'"
      >
        下载管理 ({{ appStore.downloads.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="{ active: activeTab === 'ximalaya' }"
        @click="activeTab = 'ximalaya'"
      >
        喜马拉雅续播 ({{ ximalayaResumeList.length }})
      </button>
    </section>

    <!-- 1. 本地歌单 -->
    <section v-if="activeTab === 'local'" class="tab-content">
      <div class="content-head">
        <h2>本地歌单</h2>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          @click="appStore.createPlaylistModalOpen = true"
        >
          <Icons name="plus" :size="15" />
          新建歌单
        </button>
      </div>

      <div class="playlist-cards-grid">
        <div
          class="pl-tile card liked-tile"
          @click="navigate({ name: 'liked' })"
        >
          <div class="liked-cover">
            <Icons name="heart-filled" :size="26" />
          </div>
          <div class="pl-tile-info">
            <div class="pl-tile-name">我喜欢的音乐</div>
            <div class="pl-tile-sub">{{ appStore.likedTracks.length }} 首歌曲</div>
          </div>
        </div>

        <div
          v-for="pl in appStore.localPlaylists"
          :key="pl.id"
          class="pl-tile card"
          @click="navigate({ name: 'playlist', playlistId: pl.id })"
        >
          <CoverImage
            :src="pl.tracks[0]?.cover"
            :alt="pl.name"
            :size="56"
            :radius="12"
          />
          <div class="pl-tile-info">
            <div class="pl-tile-name ellipsis">{{ pl.name }}</div>
            <div class="pl-tile-sub">{{ pl.tracks.length }} 首歌曲</div>
          </div>
          <button
            type="button"
            class="btn-icon"
            title="删除歌单"
            @click.stop="confirmDeletePlaylist(pl.id, pl.name)"
          >
            <Icons name="trash" :size="16" />
          </button>
        </div>
      </div>
    </section>

    <!-- 2. 收藏歌单 -->
    <section v-else-if="activeTab === 'favorites'" class="tab-content">
      <div class="content-head">
        <h2>收藏歌单与专辑</h2>
      </div>
      <div v-if="appStore.favoritePlaylists.length" class="playlist-cards-grid">
        <div
          v-for="fav in appStore.favoritePlaylists"
          :key="`${fav.platform}_${fav.id}`"
          class="pl-tile card"
          @click="navigate({ name: 'remote-playlist', playlist: fav })"
        >
          <CoverImage :src="fav.cover" :alt="fav.title" :size="56" :radius="12" />
          <div class="pl-tile-info">
            <div class="pl-tile-name ellipsis">{{ fav.title }}</div>
            <div class="pl-tile-sub">
              {{ getPlatformLabel(fav.platform) }}
              <template v-if="fav.trackCount"> · {{ fav.trackCount }} 首</template>
            </div>
          </div>
          <button
            type="button"
            class="btn-icon"
            title="取消收藏"
            @click.stop="toggleFavoritePlaylist(fav)"
          >
            <Icons name="trash" :size="15" />
          </button>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无收藏的在线歌单或喜马拉雅专辑，可在歌单详情页点击「收藏歌单」。
      </div>
    </section>

    <!-- 3. 最近播放 -->
    <section v-else-if="activeTab === 'recent'" ref="recentListEl" class="tab-content">
      <div class="content-head">
        <h2>最近播放</h2>
        <div class="head-ops">
          <button
            v-if="recentTracks.length"
            type="button"
            class="btn btn-tonal btn-sm"
            @click="playTrackList(recentTracks, 0)"
          >
            <Icons name="play" :size="14" />
            全部播放
          </button>
          <button
            v-if="appStore.localRecent.length"
            type="button"
            class="btn btn-ghost btn-sm"
            @click="clearLocalRecentTracks"
          >
            清空本地记录
          </button>
        </div>
      </div>

      <div v-if="recentTracks.length" class="track-list-wrap">
        <div
          v-for="(track, idx) in recentTracks"
          :key="`${trackKey(track)}_${idx}`"
          :data-track-key="trackKey(track)"
          class="track-row"
          :class="{
            playing: trackKey(player.state.current) === trackKey(track),
            'locate-flash': flashTrackId === trackKey(track),
          }"
          @dblclick="playTrackList(recentTracks, idx)"
        >
          <span class="track-index">{{ idx + 1 }}</span>
          <CoverImage :src="track.cover" :alt="track.title" :size="42" :radius="8" />
          <div class="min-w-0" @click="playTrackList(recentTracks, idx)" style="cursor: pointer">
            <div class="track-title ellipsis">{{ track.title }}</div>
            <div class="track-artist ellipsis">{{ track.artist || '未知歌手' }}</div>
          </div>
          <div class="track-col-album ellipsis muted">{{ track.album || '—' }}</div>
          <div class="track-col-platform">
            <span class="badge">{{ getPlatformLabel(track.platform) }}</span>
          </div>
          <div class="muted" style="font-variant-numeric: tabular-nums">
            {{ formatTime(track.durationSec) }}
          </div>
          <div class="track-actions">
            <button
              type="button"
              class="btn-icon"
              :class="{ active: isTrackLiked(track) }"
              title="喜欢"
              @click="toggleLikeTrack(track)"
            >
              <Icons :name="isTrackLiked(track) ? 'heart-filled' : 'heart'" :size="15" />
            </button>
            <button
              type="button"
              class="btn-icon"
              title="添加到歌单"
              @click="appStore.addToPlaylistTracks = [track]"
            >
              <Icons name="playlist-add" :size="15" />
            </button>
            <button
              type="button"
              class="btn-icon"
              title="加入播放队列"
              @click="enqueueTrack(track)"
            >
              <Icons name="queue" :size="15" />
            </button>
            <button
              v-if="!isXimalayaPlatform(track.platform)"
              type="button"
              class="btn-icon"
              title="下载"
              @click="startDownloadTrack(track)"
            >
              <Icons name="download" :size="15" />
            </button>
            <button
              v-else
              type="button"
              class="btn-icon is-restricted"
              disabled
              title="喜马拉雅源因版权限制禁止下载"
              aria-label="喜马拉雅源因版权限制禁止下载"
            >
              <Icons name="ban" :size="15" />
            </button>
          </div>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无最近播放记录，播放任意歌曲后会自动记录在这里。
      </div>
    </section>

    <!-- 4. 下载管理 -->
    <section v-else-if="activeTab === 'downloads'" class="tab-content">
      <div class="content-head">
        <h2>下载管理</h2>
        <span class="badge badge-warning">喜马拉雅节目不支持下载与本地缓存</span>
      </div>

      <div v-if="appStore.downloads.length" class="download-list">
        <div v-for="rec in appStore.downloads" :key="rec.id" class="dl-row card">
          <CoverImage :src="rec.track.cover" :alt="rec.track.title" :size="46" :radius="9" />
          <div class="dl-info">
            <div class="dl-title ellipsis">{{ rec.track.title }}</div>
            <div class="dl-sub ellipsis">
              {{ rec.track.artist }} · {{ getPlatformLabel(rec.track.platform) }}
            </div>
            <div v-if="rec.status === 'done' && rec.savedPath" class="dl-path ellipsis">
              保存位置：{{ rec.savedPath }}
            </div>
            <div v-else-if="rec.status === 'error'" class="dl-err">
              失败原因：{{ rec.error }}
            </div>
          </div>
          <span
            class="badge"
            :class="
              rec.status === 'done'
                ? 'badge-success'
                : rec.status === 'error'
                  ? 'badge-danger'
                  : 'badge-accent'
            "
          >
            {{
              rec.status === 'done'
                ? '已完成'
                : rec.status === 'error'
                  ? '下载失败'
                  : '下载中…'
            }}
          </span>
          <button
            v-if="rec.status === 'error' && !isXimalayaPlatform(rec.track.platform)"
            type="button"
            class="btn btn-outline btn-sm"
            @click="startDownloadTrack(rec.track)"
          >
            重试
          </button>
          <button
            type="button"
            class="btn-icon"
            title="移除记录"
            @click="removeDownloadRecord(rec.id)"
          >
            <Icons name="trash" :size="15" />
          </button>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无下载记录。可在搜索结果、歌单列表或底部播放栏点击下载按钮保存歌曲。
      </div>
    </section>

    <!-- 5. 喜马拉雅续播记录 -->
    <section v-else class="tab-content">
      <div class="content-head">
        <h2>喜马拉雅断点续播</h2>
        <button
          v-if="ximalayaResumeList.length"
          type="button"
          class="btn btn-ghost btn-sm"
          @click="clearXimalayaResumes"
        >
          清空续播记录
        </button>
      </div>
      <div v-if="ximalayaResumeList.length" class="download-list">
        <div
          v-for="item in ximalayaResumeList"
          :key="item.trackId"
          class="dl-row card"
          style="cursor: pointer"
          @click="playTrackList([item.track], 0)"
        >
          <CoverImage :src="item.cover" :alt="item.title" :size="46" :radius="9" />
          <div class="dl-info">
            <div class="dl-title ellipsis">{{ item.title }}</div>
            <div class="dl-sub ellipsis">{{ item.artist || '喜马拉雅主播' }}</div>
          </div>
          <span class="badge badge-accent">
            已收听 {{ formatTime(item.positionSec) }}
            <template v-if="item.durationSec"> / {{ formatTime(item.durationSec) }}</template>
          </span>
          <button type="button" class="btn btn-tonal btn-sm">继续收听</button>
        </div>
      </div>
      <div v-else class="empty-box card-subtle">
        暂无喜马拉雅续播进度。收听喜马拉雅节目时会自动保存断点，下次点击继续收听。
      </div>
    </section>

    <LocatePlayingButton :visible="currentInRecent" @locate="locateInRecent" />
  </div>
</template>

<style scoped>
.library-page {
  display: flex;
  flex-direction: column;
  gap: 22px;
  max-width: 1220px;
}

.profile-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 24px;
  border-radius: var(--radius-lg);
  background: linear-gradient(135deg, var(--header-grad-start), var(--header-grad-end));
  backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-chrome)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--shadow-card);
  color: var(--header-text);
  flex-wrap: wrap;
}

.profile-main {
  display: flex;
  align-items: center;
  gap: 16px;
}

.profile-avatar {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-contrast);
  font-size: 22px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.profile-name {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}

.profile-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--header-subtext);
}

.profile-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.shortcuts-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.shortcut-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 16px 18px;
  text-align: left;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.shortcut-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
}

.shortcut-label {
  font-size: 14.5px;
  font-weight: 600;
}

.shortcut-count {
  font-size: 12px;
  color: var(--text-secondary);
}

.tab-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.tab-content {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.content-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.content-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.head-ops {
  display: flex;
  align-items: center;
  gap: 8px;
}

.playlist-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.pl-tile {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  cursor: pointer;
  transition: border-color 0.14s ease, transform 0.14s ease;
}

.pl-tile:hover {
  border-color: var(--accent);
  transform: translateY(-2px);
}

.liked-cover {
  width: 56px;
  height: 56px;
  border-radius: 12px;
  background: linear-gradient(135deg, #f05a7e, #d93654);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.pl-tile-info {
  flex: 1;
  min-width: 0;
}

.pl-tile-name {
  font-size: 14.5px;
  font-weight: 600;
}

.pl-tile-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 3px;
}

.track-list-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.min-w-0 {
  min-width: 0;
}

.track-artist,
.muted {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.download-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dl-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
}

.dl-info {
  flex: 1;
  min-width: 0;
}

.dl-title {
  font-size: 14px;
  font-weight: 600;
}

.dl-sub {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.dl-path {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 3px;
}

.dl-err {
  font-size: 12px;
  color: var(--danger);
  margin-top: 3px;
}

.empty-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13.5px;
}

@media (max-width: 820px) {
  .shortcuts-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
