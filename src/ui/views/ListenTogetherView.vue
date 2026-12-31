<script setup lang="ts">
/**
 * 一起听（云房间 WebSocket 同步）
 * 对照 Android strings_listen_together.xml / ListenTogetherPanel.kt 与 iOS ListenTogetherView.swift：
 * - 创建房间 / 加入房间 / 离开房间
 * - 服务器地址配置（含 ws:// 或 http:// 非加密连接提醒）
 * - 复制邀请信息与粘贴解析邀请信息
 * - 实时连接状态、房主/听众角色、允许听众操作开关、成员列表、当前同步歌曲与事件日志
 */
import { computed, ref } from 'vue';
import { player } from '../../core';
import {
  appStore,
  connectTogetherRoom,
  disconnectTogetherRoom,
  showToast,
} from '../state/appStore';
import { formatTime, getPlatformLabel } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

const savedServer = appStore.together.server || appStore.settings.togetherServer;
const serverInput = ref(/example\.com/i.test(savedServer) ? '' : savedServer);
const roomInput = ref(appStore.together.room || '');
const nicknameInput = ref(appStore.together.nickname || appStore.settings.togetherNickname || 'Echo听友');
const invitePasteInput = ref('');

const isInsecureServer = computed(() => /^(ws|http):\/\//i.test(serverInput.value.trim()));

const connectionStatusText = computed(() => {
  if (appStore.together.connecting) return '连接中…';
  if (appStore.together.connected) return '已连接';
  return '未连接';
});

const roleLabel = computed(() => {
  if (appStore.together.role === 'host') return '房主';
  if (appStore.together.role === 'listener') return '听众';
  return '未入房';
});

function handleCreateRoom(): void {
  // core 契约：room 留空才是创建房间（服务器分配房间号）；
  // 自行生成房间号再传入会被当作加入一个不存在的房间。
  roomInput.value = '';
  connectTogetherRoom({
    server: serverInput.value,
    room: '',
    name: nicknameInput.value,
    role: 'host',
  });
}

function handleJoinRoom(): void {
  const raw = roomInput.value.trim();
  if (!raw) {
    showToast('请输入要加入的房间 ID，或在下方粘贴邀请信息', 'error');
    return;
  }
  // echo:// 邀请链接原样交给 core 解析（含 secret，大小写敏感）；普通房间号才大写化
  const isInvite = /^echo(?:-debug)?:\/\/listen-together\//i.test(raw);
  const code = isInvite ? raw : raw.toUpperCase();
  roomInput.value = code;
  connectTogetherRoom({
    server: serverInput.value,
    room: code,
    name: nicknameInput.value,
    role: 'listener',
  });
}

function handleParseInvite(): void {
  const raw = invitePasteInput.value.trim();
  if (!raw) {
    showToast('请先粘贴一起听邀请信息', 'error');
    return;
  }
  if (/^echo(?:-debug)?:\/\/listen-together\//i.test(raw)) {
    roomInput.value = raw;
    invitePasteInput.value = '';
    showToast('已识别邀请链接，点击「加入房间」即可连接', 'success');
    return;
  }
  const roomMatch =
    raw.match(/房间\s*([A-Z0-9]{4,12})/i) || raw.match(/room(?:Id)?=([A-Z0-9]{4,12})/i);
  const serverMatch = raw.match(/(wss?:\/\/[^\s，。]+|https?:\/\/[^\s，。]+)/i);
  if (serverMatch) {
    serverInput.value = serverMatch[1];
  }
  if (roomMatch) {
    roomInput.value = roomMatch[1].toUpperCase();
    invitePasteInput.value = '';
    showToast(`已解析房间号 ${roomInput.value}，点击「加入房间」即可连接`, 'success');
  } else {
    showToast('未能识别有效的一起听房间号，请核对邀请信息', 'error');
  }
}

async function copyInvite(): Promise<void> {
  if (!appStore.together.room) return;
  const params = new URLSearchParams({ roomId: appStore.together.room });
  if (appStore.together.server) params.set('baseUrl', appStore.together.server);
  if (appStore.together.joinSecret) params.set('secret', appStore.together.joinSecret);
  const link = `echo://listen-together/join?${params.toString()}`;
  const text = `${appStore.together.nickname} 邀请你在 Echo 中加入一起听房间 ${appStore.together.room}：${link}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast('邀请信息已复制到剪贴板', 'success');
  } catch {
    showToast('复制失败，当前环境不允许写入剪贴板', 'error');
  }
}

function handleLeaveRoom(): void {
  if (window.confirm(`确定要退出云端一起听房间 ${appStore.together.room} 吗？`)) {
    disconnectTogetherRoom(false);
  }
}
</script>

<template>
  <div class="together-page">
    <header class="page-head">
      <div>
        <h1>一起听 · 云端房间</h1>
        <p class="page-sub">通过 WebSocket 云房间实时同步歌曲、播放暂停与进度定位</p>
      </div>
      <div class="status-pills">
        <span
          class="badge"
          :class="
            appStore.together.connected
              ? 'badge-success'
              : appStore.together.connecting
                ? 'badge-warning'
                : ''
          "
        >
          {{ connectionStatusText }}
        </span>
        <span class="badge badge-accent">角色：{{ roleLabel }}</span>
      </div>
    </header>

    <div v-if="appStore.together.error" class="alert-box error">
      <Icons name="alert" :size="18" />
      <span>{{ appStore.together.error }}</span>
    </div>

    <div v-else-if="appStore.together.notice" class="alert-box info">
      <Icons name="radio" :size="18" />
      <span>{{ appStore.together.notice }}</span>
    </div>

    <div class="together-grid">
      <!-- 左栏：房间连接与配置 -->
      <section class="card panel">
        <h2 class="panel-title">房间连接配置</h2>

        <div class="field">
          <label class="field-label">当前昵称</label>
          <input
            v-model="nicknameInput"
            type="text"
            class="input"
            :disabled="appStore.together.connected"
            placeholder="输入房间内展示昵称"
          />
        </div>

        <div class="field">
          <label class="field-label">一起听服务器地址</label>
          <input
            v-model="serverInput"
            type="text"
            class="input"
            :disabled="appStore.together.connected"
            placeholder="留空使用默认服务器，或填写 wss:// / https:// 地址"
          />
          <p v-if="isInsecureServer" class="warn-hint">
            当前使用非加密协议（ws:// 或 http://），房间凭据和播放状态可能被读取，建议使用 wss:// 或 https://。
          </p>
        </div>

        <div class="field">
          <label class="field-label">房间 ID（加入时填写；创建房间由服务器分配）</label>
          <div class="room-row">
            <input
              v-model="roomInput"
              type="text"
              class="input"
              :disabled="appStore.together.connected"
              placeholder="例如：ECHO88"
              style="text-transform: uppercase"
            />
          </div>
        </div>

        <div class="action-row">
          <template v-if="!appStore.together.connected">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="appStore.together.connecting"
              @click="handleCreateRoom"
            >
              创建并连接
            </button>
            <button
              type="button"
              class="btn btn-tonal"
              :disabled="appStore.together.connecting"
              @click="handleJoinRoom"
            >
              加入房间
            </button>
          </template>
          <template v-else>
            <button type="button" class="btn btn-primary" @click="copyInvite">
              <Icons name="copy" :size="15" />
              复制邀请信息
            </button>
            <span class="badge">播放状态自动同步</span>
            <button type="button" class="btn btn-danger" @click="handleLeaveRoom">
              离开房间
            </button>
          </template>
        </div>

        <!-- 粘贴邀请解析 -->
        <div v-if="!appStore.together.connected" class="invite-parser">
          <label class="field-label">从邀请信息快速解析</label>
          <div class="room-row">
            <input
              v-model="invitePasteInput"
              type="text"
              class="input"
              placeholder="粘贴好友发来的一起听邀请文案…"
            />
            <button type="button" class="btn btn-outline" @click="handleParseInvite">
              识别
            </button>
          </div>
        </div>

      </section>

      <!-- 右栏：当前同步状态、成员列表与日志 -->
      <section class="right-col">
        <div class="card panel">
          <h2 class="panel-title">当前同步曲目</h2>
          <div v-if="player.state.current" class="sync-track-card">
            <CoverImage
              :src="player.state.current.cover"
              :alt="player.state.current.title"
              :size="56"
              :radius="10"
            />
            <div class="sync-track-info">
              <div class="sync-track-title ellipsis">{{ player.state.current.title }}</div>
              <div class="sync-track-sub ellipsis">
                {{ player.state.current.artist || '未知歌手' }} ·
                {{ getPlatformLabel(player.state.current.platform) }}
              </div>
              <div class="sync-track-pos">
                {{ player.state.playing ? '播放中' : '已暂停' }} ·
                {{ formatTime(player.state.positionSec) }} / {{ formatTime(player.state.durationSec) }}
              </div>
            </div>
          </div>
          <div v-else class="muted-empty">
            当前没有正在播放的歌曲。播放任意在线歌曲后可自动同步至房间。
          </div>
        </div>

        <div class="card panel">
          <div class="panel-head">
            <h2 class="panel-title">房间成员</h2>
            <span class="badge">{{ appStore.together.members.length }} 人</span>
          </div>
          <div v-if="appStore.together.members.length" class="members-list">
            <div v-for="m in appStore.together.members" :key="m.id" class="member-chip">
              <Icons name="user" :size="14" />
              <span>{{ m.name }}</span>
              <span v-if="m.role" class="badge badge-accent">
                {{ m.role === 'host' ? '房主' : '听众' }}
              </span>
            </div>
          </div>
          <div v-else class="muted-empty">尚未加入房间</div>
        </div>

        <div class="card panel">
          <div class="panel-head">
            <h2 class="panel-title">同步日志</h2>
            <button
              v-if="appStore.together.logs.length"
              type="button"
              class="btn btn-ghost btn-sm"
              @click="appStore.together.logs = []"
            >
              清空
            </button>
          </div>
          <div v-if="appStore.together.logs.length" class="log-list">
            <div
              v-for="item in appStore.together.logs"
              :key="item.id"
              class="log-line"
              :class="`log-${item.level}`"
            >
              <span class="log-time">{{ item.time }}</span>
              <span class="log-text">{{ item.text }}</span>
            </div>
          </div>
          <div v-else class="muted-empty">暂无连接或同步记录</div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.together-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1120px;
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

.status-pills {
  display: flex;
  align-items: center;
  gap: 8px;
}

.alert-box {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-radius: var(--radius-md);
  font-size: 13.5px;
}

.alert-box.error {
  background: var(--danger-soft);
  color: var(--danger);
}

.alert-box.info {
  background: var(--accent-soft);
  color: var(--accent);
}

.together-grid {
  display: grid;
  grid-template-columns: minmax(320px, 1.05fr) minmax(320px, 1fr);
  gap: 16px;
  align-items: start;
}

.right-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panel {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.panel-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 700;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.warn-hint {
  margin: 0;
  font-size: 12px;
  color: var(--warning);
}

.room-row {
  display: flex;
  gap: 8px;
}

.action-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.invite-parser {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}

.setting-name {
  font-size: 13.5px;
  font-weight: 600;
}

.setting-desc {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.sync-track-card {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sync-track-info {
  flex: 1;
  min-width: 0;
}

.sync-track-title {
  font-size: 14.5px;
  font-weight: 600;
}

.sync-track-sub {
  font-size: 12.5px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.sync-track-pos {
  font-size: 12px;
  color: var(--accent);
  margin-top: 4px;
  font-variant-numeric: tabular-nums;
}

.members-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.member-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: var(--radius-pill);
  background: var(--glass-surface-control);
  border: 1px solid var(--glass-edge);
  font-size: 13px;
}

.log-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
  font-size: 12.5px;
}

.log-line {
  display: flex;
  gap: 8px;
  line-height: 1.45;
}

.log-time {
  color: var(--text-muted);
  font-family: var(--font-mono);
  flex-shrink: 0;
}

.log-error .log-text {
  color: var(--danger);
}

.log-sync .log-text {
  color: var(--accent);
}

.muted-empty {
  font-size: 13px;
  color: var(--text-muted);
  padding: 8px 0;
}

@media (max-width: 860px) {
  .together-grid {
    grid-template-columns: 1fr;
  }
}
</style>
