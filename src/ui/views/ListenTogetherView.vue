<script setup lang="ts">
/**
 * 一起听（云端房间 WebSocket + 局域网一起听 LAN 协议 9）
 * - 云房间：创建房间 / 加入房间 / 邀请解析 / 实时状态与成员（保持原有能力不破）
 * - 局域网一起听：discoverLanRooms mDNS 发现 + 手动 IPv4:端口加入 joinLanTogether
 *   事件状态：connecting / syncing / connected / reconnecting / closed / error / queue / room
 *   控制：play / pause / next / previous / sync；同时仅挂一个房间
 */
import { computed, ref } from 'vue';
import {
  checkTogetherServer,
  DEFAULT_TOGETHER_SERVER,
  player,
  type LanRoom,
  type TogetherServerCheck,
} from '../../core';
import {
  appStore,
  connectLanTogetherRoom,
  connectTogetherRoom,
  disconnectLanTogetherRoom,
  disconnectTogetherRoom,
  discoverLanTogetherRooms,
  sendLanTogetherControl,
  showToast,
} from '../state/appStore';
import { confirmDialog } from '../state/dialog';
import { formatTime, getPlatformLabel } from '../utils/format';
import CoverImage from '../components/CoverImage.vue';
import Icons from '../components/Icons.vue';

const activeMode = ref<'cloud' | 'lan'>(
  appStore.lanTogether.status !== 'idle' && !appStore.together.connected ? 'lan' : 'cloud',
);

// 云房间表单
const savedServer = appStore.together.server || appStore.settings.togetherServer;
const serverInput = ref(/example\.com/i.test(savedServer) ? '' : savedServer);
const roomInput = ref(appStore.together.room || '');
const nicknameInput = ref(
  appStore.together.nickname ||
    appStore.lanTogether.nickname ||
    appStore.settings.togetherNickname ||
    'Echo听友',
);
const invitePasteInput = ref('');
const serverChecking = ref(false);
const serverCheckResult = ref<TogetherServerCheck | null>(null);

// 局域网房间表单
const lanAddressInput = ref(appStore.lanTogether.address || '');
const lanRoomIdInput = ref(appStore.lanTogether.roomId || '');

const isInsecureServer = computed(() => /^(ws|http):\/\//i.test(serverInput.value.trim()));
const effectiveServerLabel = computed(
  () => serverInput.value.trim() || `默认服务器（${DEFAULT_TOGETHER_SERVER}）`,
);

async function handleCheckServer(): Promise<void> {
  if (serverChecking.value) return;
  serverChecking.value = true;
  serverCheckResult.value = null;
  try {
    const res = await checkTogetherServer(serverInput.value);
    serverCheckResult.value = res;
    if (res.ok) showToast(res.message, 'success', 3200);
    else showToast(res.message, 'error', 4800);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    serverCheckResult.value = {
      ok: false,
      server: serverInput.value.trim() || DEFAULT_TOGETHER_SERVER,
      latencyMs: 0,
      workerVerified: false,
      message: msg,
    };
    showToast(msg, 'error', 4800);
  } finally {
    serverChecking.value = false;
  }
}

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

const lanActive = computed(() =>
  ['connecting', 'syncing', 'connected', 'reconnecting'].includes(appStore.lanTogether.status),
);

const lanStatusBadge = computed(() => {
  switch (appStore.lanTogether.status) {
    case 'connecting':
      return { text: '连接中…', cls: 'badge-warning' };
    case 'syncing':
      return { text: '校时同步中…', cls: 'badge-warning' };
    case 'connected':
      return { text: '已同步', cls: 'badge-success' };
    case 'reconnecting':
      return { text: '断线重连中…', cls: 'badge-warning' };
    case 'closed':
      return { text: '已关闭', cls: '' };
    case 'error':
      return { text: '连接异常', cls: 'badge-danger' };
    default:
      return { text: '未连接', cls: '' };
  }
});

function handleCreateRoom(): void {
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

async function handleLeaveRoom(): Promise<void> {
  const room = appStore.together.room;
  const confirmed = await confirmDialog({
    title: '退出云端房间',
    message: `确定要退出云端一起听房间 ${room} 吗？`,
    confirmText: '退出房间',
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
    disconnectTogetherRoom(false);
  }
}

/* ==================== 局域网一起听操作 ==================== */

function handleJoinDiscoveredLan(room: LanRoom): void {
  lanAddressInput.value = room.address;
  lanRoomIdInput.value = room.id;
  connectLanTogetherRoom({
    address: room.address,
    name: nicknameInput.value,
    roomId: room.id,
  });
}

function handleJoinLanManual(): void {
  connectLanTogetherRoom({
    address: lanAddressInput.value,
    name: nicknameInput.value,
    roomId: lanRoomIdInput.value || undefined,
  });
}

async function handleLeaveLan(): Promise<void> {
  const confirmed = await confirmDialog({
    title: '退出局域网房间',
    message: '确定要退出当前局域网一起听房间吗？',
    confirmText: '退出房间',
    cancelText: '取消',
    tone: 'danger',
  });
  if (confirmed) {
    disconnectLanTogetherRoom(false);
  }
}
</script>

<template>
  <div class="together-page">
    <header class="page-head">
      <div>
        <h1>一起听</h1>
        <p class="page-sub">
          支持云端 WebSocket 房间与局域网直连发现（协议 9），实时同步歌曲、播放暂停与进度
        </p>
      </div>
      <div class="mode-switch" role="tablist" aria-label="一起听模式">
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: activeMode === 'cloud' }"
          :aria-selected="activeMode === 'cloud'"
          @click="activeMode = 'cloud'"
        >
          <Icons name="cloud" :size="14" />
          云端房间
          <span v-if="appStore.together.connected" class="live-indicator" />
        </button>
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: activeMode === 'lan' }"
          :aria-selected="activeMode === 'lan'"
          @click="activeMode = 'lan'"
        >
          <Icons name="wifi" :size="14" />
          局域网一起听
          <span v-if="lanActive" class="live-indicator" />
        </button>
      </div>
    </header>

    <!-- ==================== 云端房间视图 ==================== -->
    <template v-if="activeMode === 'cloud'">
      <div class="status-bar">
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
          云端状态：{{ connectionStatusText }}
        </span>
        <span class="badge badge-accent">角色：{{ roleLabel }}</span>
        <span v-if="lanActive" class="badge badge-warning">
          当前已连接局域网房间，连接云房间将自动退出局域网房间
        </span>
      </div>

      <div v-if="appStore.together.error" class="alert-box error" role="alert">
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
          <h2 class="panel-title">云端房间连接配置</h2>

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
            <div class="room-row">
              <input
                v-model="serverInput"
                type="text"
                class="input"
                :disabled="appStore.together.connected"
                placeholder="留空使用默认服务器，或填写 wss:// / https:// 地址"
              />
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="serverChecking"
                @click="handleCheckServer"
              >
                <Icons name="refresh" :size="13" :class="{ spin: serverChecking }" />
                {{ serverChecking ? '检测中…' : '检查连通性' }}
              </button>
            </div>
            <p class="field-hint">当前目标：{{ effectiveServerLabel }}</p>
            <p
              v-if="serverCheckResult"
              class="server-check-msg"
              :class="serverCheckResult.ok ? 'is-ok' : 'is-err'"
              role="status"
            >
              {{ serverCheckResult.message }}
            </p>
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
              当前没有正在播放的歌曲。你可以先创建空房间，入房后再点播任意在线歌曲自动同步至房间。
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
    </template>

    <!-- ==================== 局域网一起听 (LAN) 视图 ==================== -->
    <template v-else>
      <div class="status-bar">
        <span class="badge" :class="lanStatusBadge.cls">
          局域网状态：{{ lanStatusBadge.text }}
        </span>
        <span v-if="appStore.lanTogether.address && lanActive" class="badge tabular">
          {{ appStore.lanTogether.address }}
        </span>
        <span v-if="appStore.together.connected" class="badge badge-warning">
          当前已连接云端房间，加入局域网房间将自动退出云房间
        </span>
      </div>

      <div v-if="appStore.lanTogether.error" class="alert-box error" role="alert">
        <Icons name="alert" :size="18" />
        <span>{{ appStore.lanTogether.error }}</span>
      </div>

      <div v-else-if="appStore.lanTogether.notice" class="alert-box info">
        <Icons name="wifi" :size="18" />
        <span>{{ appStore.lanTogether.notice }}</span>
      </div>

      <div class="together-grid">
        <!-- 左栏：局域网发现 + 手动地址加入 -->
        <section class="right-col">
          <div class="card panel">
            <div class="panel-head">
              <h2 class="panel-title">发现局域网房间（mDNS）</h2>
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                :disabled="appStore.lanTogether.discovering"
                @click="discoverLanTogetherRooms()"
              >
                <Icons name="refresh" :size="14" :class="{ spin: appStore.lanTogether.discovering }" />
                {{ appStore.lanTogether.discovering ? '扫描中（约 2 秒）…' : '扫描局域网' }}
              </button>
            </div>
            <p class="field-hint">
              通过 _neriplayer._tcp.local 组播（多网卡 + QU 查询）发现同一 Wi-Fi / 局域网内由手机端创建的协议 9 一起听房间。
            </p>
            <div class="firewall-hint card-subtle">
              <Icons name="alert" :size="14" />
              <span>
                Windows 防火墙提示：若扫描不到手机房间，请确认电脑与手机在同一局域网（未开启路由 AP 隔离），并在「Windows Defender 防火墙」中允许 Echo 访问专用网络（放行 UDP 5353 mDNS 组播）；也可以直接在下方输入手机端显示的 IPv4:端口 加入。
              </span>
            </div>

            <div v-if="appStore.lanTogether.discoverError" class="alert-box error" role="alert">
              <Icons name="alert" :size="16" />
              <span>{{ appStore.lanTogether.discoverError }}</span>
            </div>

            <div v-if="appStore.lanTogether.rooms.length" class="lan-room-list">
              <div
                v-for="room in appStore.lanTogether.rooms"
                :key="`${room.id}_${room.address}`"
                class="lan-room-item card-subtle"
              >
                <div class="lan-room-meta">
                  <div class="lan-room-name ellipsis">{{ room.name || room.id }}</div>
                  <div class="lan-room-addr tabular">{{ room.address }} · ID: {{ room.id }}</div>
                </div>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="appStore.lanTogether.status === 'connecting'"
                  @click="handleJoinDiscoveredLan(room)"
                >
                  加入
                </button>
              </div>
            </div>
            <div v-else-if="appStore.lanTogether.discoveredOnce && !appStore.lanTogether.discovering" class="muted-empty">
              未发现广播中的局域网房间（可能受防火墙或路由 AP 隔离影响），可在下方手动输入 IPv4:端口加入。
            </div>
            <div v-else-if="!appStore.lanTogether.discovering" class="muted-empty">
              点击右上角「扫描局域网」搜索附近房间。
            </div>
          </div>

          <div class="card panel">
            <h2 class="panel-title">手动地址加入局域网房间</h2>

            <div class="field">
              <label class="field-label">展示昵称</label>
              <input
                v-model="nicknameInput"
                type="text"
                class="input"
                :disabled="lanActive"
                placeholder="输入房间内展示昵称"
              />
            </div>

            <div class="field">
              <label class="field-label">局域网地址（私网 IPv4:端口）</label>
              <input
                v-model="lanAddressInput"
                type="text"
                class="input"
                :disabled="lanActive"
                placeholder="例如：192.168.1.10:18080"
              />
            </div>

            <div class="field">
              <label class="field-label">房间 ID（可选，自动发现时会自动填入）</label>
              <input
                v-model="lanRoomIdInput"
                type="text"
                class="input"
                :disabled="lanActive"
                placeholder="留空由服务端握手确认"
              />
            </div>

            <div class="action-row">
              <button
                v-if="!lanActive"
                type="button"
                class="btn btn-primary"
                @click="handleJoinLanManual"
              >
                <Icons name="wifi" :size="15" />
                加入局域网房间
              </button>
              <template v-else>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  :disabled="appStore.lanTogether.status !== 'connected'"
                  @click="sendLanTogetherControl('sync')"
                >
                  <Icons name="refresh" :size="14" />
                  重新校时同步
                </button>
                <button type="button" class="btn btn-danger btn-sm" @click="handleLeaveLan">
                  退出局域网房间
                </button>
              </template>
            </div>

            <!-- 已同步后的远程控制条 -->
            <div v-if="appStore.lanTogether.status === 'connected'" class="lan-controls">
              <span class="field-label">房间播放控制</span>
              <div class="action-row">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  @click="sendLanTogetherControl('previous')"
                >
                  <Icons name="prev" :size="14" />
                  上一首
                </button>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  @click="sendLanTogetherControl('play')"
                >
                  <Icons name="play" :size="14" />
                  播放
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  @click="sendLanTogetherControl('pause')"
                >
                  <Icons name="pause" :size="14" />
                  暂停
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  @click="sendLanTogetherControl('next')"
                >
                  <Icons name="next" :size="14" />
                  下一首
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- 右栏：当前曲目、成员、同步队列与日志 -->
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
            <div v-else class="muted-empty">等待房主下发曲目与播放指令。</div>
          </div>

          <div class="card panel">
            <div class="panel-head">
              <h2 class="panel-title">局域网成员</h2>
              <span class="badge">{{ appStore.lanTogether.members.length }} 人</span>
            </div>
            <div v-if="appStore.lanTogether.members.length" class="members-list">
              <div
                v-for="(name, idx) in appStore.lanTogether.members"
                :key="`lan_m_${idx}_${name}`"
                class="member-chip"
              >
                <Icons name="user" :size="14" />
                <span>{{ name }}</span>
              </div>
            </div>
            <div v-else class="muted-empty">尚未同步成员列表</div>
          </div>

          <div v-if="appStore.lanTogether.queue.length" class="card panel">
            <div class="panel-head">
              <h2 class="panel-title">已同步播放队列</h2>
              <span class="badge tabular">{{ appStore.lanTogether.queue.length }} 首</span>
            </div>
            <div class="lan-queue-list">
              <div
                v-for="(t, idx) in appStore.lanTogether.queue.slice(0, 30)"
                :key="`lq_${t.id}_${idx}`"
                class="lan-queue-row"
              >
                <span class="log-time">{{ idx + 1 }}</span>
                <span class="ellipsis" style="flex: 1">{{ t.title }}</span>
                <span class="muted ellipsis" style="max-width: 120px">{{ t.artist }}</span>
              </div>
            </div>
          </div>

          <div class="card panel">
            <div class="panel-head">
              <h2 class="panel-title">局域网事件日志</h2>
              <button
                v-if="appStore.lanTogether.logs.length"
                type="button"
                class="btn btn-ghost btn-sm"
                @click="appStore.lanTogether.logs = []"
              >
                清空
              </button>
            </div>
            <div v-if="appStore.lanTogether.logs.length" class="log-list">
              <div
                v-for="item in appStore.lanTogether.logs"
                :key="item.id"
                class="log-line"
                :class="`log-${item.level}`"
              >
                <span class="log-time">{{ item.time }}</span>
                <span class="log-text">{{ item.text }}</span>
              </div>
            </div>
            <div v-else class="muted-empty">暂无局域网连接或校时日志</div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<style scoped>
.together-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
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

.mode-switch {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--color-muted);
}

.mode-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.mode-btn:hover {
  color: var(--color-fg);
}

.mode-btn.active {
  background: var(--color-card);
  color: var(--color-fg);
  font-weight: 600;
}

.live-indicator {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

.status-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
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

.server-check-msg {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
}

.server-check-msg.is-ok {
  color: var(--success);
}

.server-check-msg.is-err {
  color: var(--danger);
}

.firewall-hint {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--color-fg-muted);
}

.firewall-hint :deep(svg) {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--warning);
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
  gap: 8px;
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

.field-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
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
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}

.invite-parser,
.lan-controls {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lan-room-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lan-room-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
}

.lan-room-meta {
  min-width: 0;
  flex: 1;
}

.lan-room-name {
  font-size: 13.5px;
  font-weight: 600;
}

.lan-room-addr {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 2px;
}

.lan-queue-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 200px;
  overflow-y: auto;
  font-size: 12.5px;
}

.lan-queue-row {
  display: flex;
  align-items: center;
  gap: 8px;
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
  background: var(--color-muted);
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

.muted,
.muted-empty {
  font-size: 13px;
  color: var(--text-muted);
}

.muted-empty {
  padding: 6px 0;
}

@media (max-width: 860px) {
  .together-grid {
    grid-template-columns: 1fr;
  }
}
</style>
