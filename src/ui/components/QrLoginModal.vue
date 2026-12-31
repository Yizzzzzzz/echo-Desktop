<script setup lang="ts">
/**
 * 多平台账号扫码登录弹窗（QQ / 酷狗 / 网易云 / B站 / 喜马拉雅）
 * - QQ 支持 QQ 扫码 / 微信扫码 双通道（qqChannel: 'qq' | 'wechat'）
 * - 轮询失败立即展示具体 message，并支持「重试验证」（复用 core 验证快照）与「重新获取二维码」
 * - 登录成功后立即展示真实头像（加载失败占位）与用户名，支持手动刷新资料与 Partial Warning 提示
 */
import QRCode from 'qrcode';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { startQrLogin, type Login, type PlatformId } from '../../core';
import {
  appStore,
  logoutPlatformAccount,
  navigate,
  refreshPlatformAccountProfile,
  savePlatformAccount,
  showToast,
} from '../state/appStore';
import {
  getPlatformColor,
  getPlatformLabel,
  getQrLoginPlatforms,
  getQrScanAppHint,
  toChineseError,
} from '../utils/format';
import Icons from './Icons.vue';

const qrSrc = ref('');
const status = ref<'idle' | 'loading' | 'waiting' | 'scanned' | 'success' | 'expired' | 'error'>('idle');
const statusText = ref('');
const errorText = ref('');
const successWarning = ref('');
const forceRescan = ref(false);
const qqChannel = ref<'qq' | 'wechat'>('qq');
const connectedAvatarFailed = ref(false);
const retryingVerify = ref(false);

let pollTimer: number | null = null;
let sessionToken = 0;
let rawQrPayload = '';
let activeSession: Login | null = null;

const qrPlatforms = computed(() => getQrLoginPlatforms());

const activePlatform = computed(() => appStore.qrModalPlatform);

const currentAccount = computed(() => {
  if (!activePlatform.value) return null;
  const acc = appStore.accounts[activePlatform.value];
  return acc && acc.cookie ? acc : null;
});

const currentProfileError = computed(() => {
  if (!activePlatform.value) return '';
  return appStore.accountProfileErrors[activePlatform.value] || '';
});

const isRefreshingProfile = computed(() => {
  if (!activePlatform.value) return false;
  return Boolean(appStore.refreshingPlatformProfile[activePlatform.value]);
});

const connectedCount = computed(
  () => qrPlatforms.value.filter((p) => Boolean(appStore.accounts[p.id]?.cookie)).length,
);

const scanHintText = computed(() => {
  if (!activePlatform.value) return '';
  if (activePlatform.value === 'qq' && qqChannel.value === 'wechat') {
    return '请使用手机微信扫描二维码并在手机上确认登录 QQ 音乐';
  }
  return getQrScanAppHint(activePlatform.value);
});

watch(
  () => [activePlatform.value, currentAccount.value?.avatar] as const,
  () => {
    connectedAvatarFailed.value = false;
  },
);

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}

async function resolveQrDisplaySrc(value: string): Promise<string> {
  rawQrPayload = value;
  const trimmed = value.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:') ||
    /\.(png|jpe?g|webp|svg)(\?|$)/i.test(trimmed) ||
    /ptqrshow|qrimg|qrcode\.png/i.test(trimmed)
  ) {
    return trimmed;
  }
  return QRCode.toDataURL(trimmed, {
    width: 212,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}

async function handleImageError(): Promise<void> {
  if (!rawQrPayload || qrSrc.value.startsWith('data:image/')) return;
  try {
    qrSrc.value = await QRCode.toDataURL(rawQrPayload, { width: 212, margin: 2 });
  } catch {
    errorText.value = '二维码图片加载失败，请点击重新获取';
  }
}

async function pollOnce(platform: PlatformId, token: number, session: Login): Promise<void> {
  if (token !== sessionToken) return;
  try {
    const res = await session.poll();
    if (token !== sessionToken) return;

    if (res.status === 'waiting') {
      status.value = 'waiting';
      statusText.value = res.message || '等待扫码…';
      errorText.value = '';
      scheduleNextPoll(platform, token, session, 2000);
    } else if (res.status === 'scanned') {
      status.value = 'scanned';
      statusText.value = res.message || '已扫码，请在手机上确认登录';
      errorText.value = '';
      scheduleNextPoll(platform, token, session, 1500);
    } else if (res.status === 'success') {
      if (!res.account?.cookie) {
        status.value = 'error';
        statusText.value = '登录未完成';
        errorText.value = res.message || '服务端返回成功但未返回账号凭据，请重新扫码';
        stopPolling();
        return;
      }
      try {
        savePlatformAccount(res.account);
      } catch (err) {
        status.value = 'error';
        statusText.value = '保存登录凭据失败';
        errorText.value = toChineseError(err, '凭据保存失败，请重试');
        stopPolling();
        return;
      }
      status.value = 'success';
      statusText.value = '登录成功！凭据已保存';
      errorText.value = '';
      successWarning.value = res.message || '';
      forceRescan.value = false;
      activeSession = null;
      if (res.message) {
        showToast(`${getPlatformLabel(platform)}登录成功（${res.message}）`, 'info', 4800);
      } else {
        showToast(`${getPlatformLabel(platform)}登录成功`, 'success');
      }
      stopPolling();
    } else if (res.status === 'expired') {
      status.value = 'expired';
      statusText.value = res.message || '二维码已过期，请点击刷新';
      errorText.value = '';
      activeSession = null;
      stopPolling();
    } else {
      // 如实立即展示失败原因，保留当前 session 以便只重试验证而不必重扫
      status.value = 'error';
      statusText.value = '扫码登录失败';
      errorText.value = res.message?.trim() || '服务端返回未知错误，请重试验证或重新获取二维码';
      stopPolling();
    }
  } catch (err) {
    if (token !== sessionToken) return;
    status.value = 'error';
    statusText.value = '轮询登录状态失败';
    errorText.value = toChineseError(err, '网络异常导致轮询中断');
    stopPolling();
  }
}

function scheduleNextPoll(
  platform: PlatformId,
  token: number,
  session: Login,
  delayMs: number,
): void {
  stopPolling();
  pollTimer = window.setTimeout(() => {
    void pollOnce(platform, token, session);
  }, delayMs);
}

async function beginLogin(platform: PlatformId): Promise<void> {
  stopPolling();
  const token = ++sessionToken;
  activeSession = null;
  status.value = 'loading';
  statusText.value = '正在获取二维码…';
  errorText.value = '';
  successWarning.value = '';
  qrSrc.value = '';

  try {
    const opts = platform === 'qq' ? { qqChannel: qqChannel.value } : undefined;
    const session = await startQrLogin(platform, opts);
    if (token !== sessionToken) return;
    if (!session || !session.qrImage) {
      throw new Error('接口未返回二维码内容');
    }
    activeSession = session;
    qrSrc.value = await resolveQrDisplaySrc(session.qrImage);
    if (token !== sessionToken) return;
    status.value = 'waiting';
    statusText.value = '请使用手机扫描二维码登录';
    scheduleNextPoll(platform, token, session, 1600);
  } catch (err) {
    if (token !== sessionToken) return;
    status.value = 'error';
    statusText.value = '获取二维码失败';
    errorText.value = toChineseError(err, '无法启动扫码登录，请检查网络或当前环境');
  }
}

async function retryVerify(): Promise<void> {
  if (!activePlatform.value || !activeSession || retryingVerify.value) return;
  retryingVerify.value = true;
  status.value = 'scanned';
  statusText.value = '正在重试验证登录状态…';
  errorText.value = '';
  try {
    await pollOnce(activePlatform.value, sessionToken, activeSession);
  } finally {
    retryingVerify.value = false;
  }
}

function switchQqChannel(channel: 'qq' | 'wechat'): void {
  if (qqChannel.value === channel) return;
  qqChannel.value = channel;
  if (activePlatform.value === 'qq' && (!currentAccount.value || forceRescan.value)) {
    void beginLogin('qq');
  }
}

function selectPlatformTab(platform: PlatformId): void {
  if (appStore.qrModalPlatform === platform) return;
  forceRescan.value = false;
  successWarning.value = '';
  appStore.qrModalForceRescan = false;
  appStore.qrModalPlatform = platform;
}

function startRescan(): void {
  if (!activePlatform.value) return;
  forceRescan.value = true;
  successWarning.value = '';
  void beginLogin(activePlatform.value);
}

async function handleRefreshCurrentProfile(): Promise<void> {
  if (!activePlatform.value) return;
  successWarning.value = '';
  await refreshPlatformAccountProfile(activePlatform.value);
}

function handleLogoutCurrent(): void {
  if (!activePlatform.value) return;
  const p = activePlatform.value;
  if (window.confirm(`确定要退出${getPlatformLabel(p)}账号并清除本地凭据吗？`)) {
    logoutPlatformAccount(p);
    forceRescan.value = false;
    successWarning.value = '';
    void beginLogin(p);
  }
}

function goToCookieSettings(): void {
  closeModal();
  navigate({ name: 'settings', section: 'accounts' });
}

function closeModal(): void {
  sessionToken++;
  stopPolling();
  activeSession = null;
  forceRescan.value = false;
  successWarning.value = '';
  appStore.qrModalForceRescan = false;
  appStore.qrModalPlatform = null;
}

watch(
  () => appStore.qrModalPlatform,
  (platform) => {
    const shouldForce = appStore.qrModalForceRescan;
    appStore.qrModalForceRescan = false;
    forceRescan.value = shouldForce;
    successWarning.value = '';
    if (!platform) {
      sessionToken++;
      stopPolling();
      activeSession = null;
      status.value = 'idle';
      return;
    }
    if (!shouldForce && appStore.accounts[platform]?.cookie) {
      sessionToken++;
      stopPolling();
      activeSession = null;
      status.value = 'success';
      statusText.value = '该平台已登录';
      errorText.value = '';
    } else {
      void beginLogin(platform);
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  sessionToken++;
  stopPolling();
  activeSession = null;
});
</script>

<template>
  <Transition name="modal-fade">
    <div v-if="activePlatform" class="modal-backdrop" @click.self="closeModal">
      <div class="modal-panel qr-modal" role="dialog" aria-modal="true" aria-labelledby="qrModalTitle">
        <div class="modal-header">
          <div>
            <h3 id="qrModalTitle" class="modal-title">多平台账号扫码登录</h3>
            <p class="qr-subtitle">登录凭据仅保存在本地设备，用于同步歌单与获取高音质权益</p>
          </div>
          <button type="button" class="btn-icon" title="关闭" aria-label="关闭扫码登录弹窗" @click="closeModal">
            <Icons name="x" :size="18" />
          </button>
        </div>

        <div class="modal-body qr-body">
          <!-- 五平台快速切换胶囊 -->
          <div class="qr-tabs" role="tablist" aria-label="选择登录平台">
            <button
              v-for="p in qrPlatforms"
              :key="p.id"
              type="button"
              class="chip qr-tab"
              role="tab"
              :class="{ active: activePlatform === p.id }"
              :aria-selected="activePlatform === p.id"
              @click="selectPlatformTab(p.id)"
            >
              <span class="qr-tab-dot" :style="{ background: getPlatformColor(p.id) }" />
              <span>{{ p.label }}</span>
              <span
                v-if="appStore.accounts[p.id]?.cookie"
                class="qr-connected-mark"
                title="已登录"
                aria-label="已登录"
              />
            </button>
          </div>

          <!-- 已登录状态视图（除非主动点重新扫码） -->
          <div v-if="currentAccount && !forceRescan" class="qr-stage qr-connected-stage">
            <div class="connected-avatar">
              <img
                v-if="currentAccount.avatar && !connectedAvatarFailed"
                :src="currentAccount.avatar"
                :alt="currentAccount.nickname || getPlatformLabel(activePlatform)"
                class="connected-avatar-img"
                referrerpolicy="no-referrer"
                @error="connectedAvatarFailed = true"
              />
              <span v-else>
                {{ (currentAccount.nickname || getPlatformLabel(activePlatform)).slice(0, 1).toUpperCase() }}
              </span>
            </div>
            <div class="connected-name">
              {{ currentAccount.nickname || `${getPlatformLabel(activePlatform)}用户` }}
            </div>
            <div class="connected-badge">
              <Icons name="check" :size="14" />
              <span>已连接 {{ getPlatformLabel(activePlatform) }} 账号</span>
            </div>
            <p v-if="successWarning" class="qr-warn" role="status">{{ successWarning }}</p>
            <p v-else-if="currentProfileError" class="qr-error" role="alert">
              资料刷新异常：{{ currentProfileError }}
            </p>
            <div class="connected-actions">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="isRefreshingProfile"
                @click="handleRefreshCurrentProfile"
              >
                <Icons name="refresh" :size="14" :class="{ spin: isRefreshingProfile }" />
                {{ isRefreshingProfile ? '刷新中…' : '刷新资料' }}
              </button>
              <button type="button" class="btn btn-outline btn-sm" @click="startRescan">
                <Icons name="qr" :size="14" />
                重新扫码
              </button>
              <button type="button" class="btn btn-danger btn-sm" @click="handleLogoutCurrent">
                退出此平台
              </button>
            </div>
          </div>

          <!-- 二维码扫码舞台 -->
          <div v-else class="qr-stage">
            <!-- QQ 音乐双通道切换：QQ / 微信 -->
            <div v-if="activePlatform === 'qq'" class="qq-channel-bar" role="tablist" aria-label="QQ 音乐扫码通道">
              <button
                type="button"
                role="tab"
                class="channel-btn"
                :class="{ active: qqChannel === 'qq' }"
                :aria-selected="qqChannel === 'qq'"
                @click="switchQqChannel('qq')"
              >
                QQ 扫码
              </button>
              <button
                type="button"
                role="tab"
                class="channel-btn"
                :class="{ active: qqChannel === 'wechat' }"
                :aria-selected="qqChannel === 'wechat'"
                @click="switchQqChannel('wechat')"
              >
                微信扫码
              </button>
            </div>

            <p class="qr-hint">{{ scanHintText }}</p>

            <div class="qr-frame">
              <img
                v-if="qrSrc"
                :src="qrSrc"
                alt="登录二维码"
                class="qr-img"
                :class="{ dimmed: status === 'expired' }"
                @error="handleImageError"
              />
              <div v-else-if="status === 'loading'" class="qr-placeholder">
                <Icons name="loader" :size="28" class="spin" />
              </div>
              <div v-else class="qr-placeholder">
                <Icons name="qr" :size="44" />
              </div>

              <div v-if="status === 'expired'" class="qr-expired-mask">
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  @click="beginLogin(activePlatform)"
                >
                  <Icons name="refresh" :size="15" />
                  刷新二维码
                </button>
              </div>
            </div>

            <div class="qr-status" :class="`st-${status}`" role="status" aria-live="polite">
              <Icons v-if="status === 'success'" name="check" :size="16" />
              <Icons v-else-if="status === 'error' || status === 'expired'" name="alert" :size="16" />
              <span>{{ statusText }}</span>
            </div>

            <p v-if="errorText" class="qr-error" role="alert">{{ errorText }}</p>

            <div class="qr-ops">
              <button
                v-if="status === 'error' && activeSession"
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="retryingVerify"
                @click="retryVerify"
              >
                <Icons name="refresh" :size="14" :class="{ spin: retryingVerify }" />
                {{ retryingVerify ? '验证中…' : '重试验证' }}
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="status === 'loading'"
                @click="beginLogin(activePlatform)"
              >
                <Icons name="refresh" :size="14" />
                重新获取二维码
              </button>
            </div>
          </div>
        </div>

        <div class="modal-footer qr-footer">
          <span class="qr-summary">
            当前已连接 {{ connectedCount }} / {{ qrPlatforms.length }} 个平台
          </span>
          <div class="qr-footer-ops">
            <button type="button" class="btn btn-ghost btn-sm" @click="goToCookieSettings">
              粘贴 Cookie
            </button>
            <button type="button" class="btn btn-outline btn-sm" @click="closeModal">完成</button>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.qr-modal {
  width: min(500px, 100%);
}

.qr-subtitle {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--color-fg-muted);
}

.qr-body {
  gap: 14px;
}

.qr-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.qr-tab {
  height: 30px;
  padding: 0 11px;
  font-size: 12px;
}

.qr-tab-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.qr-connected-mark {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

.qr-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
  padding: 18px 16px;
  border-radius: var(--radius-md);
  background: var(--color-muted);
}

.qr-connected-stage {
  padding: 26px 18px;
}

.connected-avatar {
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 22px;
  font-weight: 700;
  display: grid;
  place-items: center;
  overflow: hidden;
}

.connected-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.connected-name {
  font-size: 17px;
  font-weight: 700;
  color: var(--color-fg);
}

.connected-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 12px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 600;
}

.connected-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}

.qq-channel-bar {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--color-card);
  border: 1px solid var(--border);
}

.channel-btn {
  padding: 5px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-fg-muted);
  transition: background-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
}

.channel-btn:hover {
  color: var(--color-fg);
}

.channel-btn.active {
  background: var(--color-muted);
  color: var(--color-fg);
  font-weight: 600;
}

.qr-hint {
  margin: 0;
  font-size: 12.5px;
  color: var(--color-fg-muted);
}

.qr-frame {
  position: relative;
  width: 204px;
  height: 204px;
  padding: 10px;
  border-radius: 12px;
  background: #FFFFFF;
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.qr-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: pixelated;
  transition: opacity var(--dur-fast) var(--ease-standard);
}

.qr-img.dimmed {
  opacity: 0.22;
}

.qr-placeholder {
  color: #64748B;
  display: flex;
  align-items: center;
  justify-content: center;
}

.qr-expired-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(5, 6, 18, 0.36);
}

.qr-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 600;
}

.st-scanned {
  color: var(--accent);
}

.st-success {
  color: var(--success);
}

.st-expired,
.st-error {
  color: var(--color-destructive);
}

.qr-error {
  margin: 0;
  font-size: 12.5px;
  color: var(--color-destructive);
  line-height: 1.5;
  max-width: 400px;
  word-break: break-word;
}

.qr-warn {
  margin: 0;
  font-size: 12px;
  color: var(--color-warning);
  line-height: 1.5;
  max-width: 400px;
}

.qr-ops {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}

.qr-footer {
  justify-content: space-between;
  flex-wrap: wrap;
}

.qr-summary {
  font-size: 12px;
  color: var(--color-fg-muted);
}

.qr-footer-ops {
  display: flex;
  align-items: center;
  gap: 8px;
}

.modal-fade-enter-active {
  transition: opacity var(--dur-medium) var(--ease-emphasized-decel);
}
.modal-fade-leave-active {
  transition: opacity var(--dur-exit) var(--ease-emphasized-accel);
}
.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}
</style>
