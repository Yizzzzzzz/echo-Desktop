<script setup lang="ts">
/**
 * 多平台账号扫码登录毛玻璃弹窗（QQ / 酷狗 / 网易云 / B站 / 喜马拉雅）
 * - 支持在弹窗顶部直接切换各平台 Tab，展示各平台连接状态与真实昵称
 * - 实时轮询 startQrLogin(platform).poll()，区分 waiting / scanned / success / expired / error
 * - 已登录平台可查看状态、重新扫码或一键退出；也支持跳转设置页手动粘贴 Cookie
 */
import QRCode from 'qrcode';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { startQrLogin, type PlatformId } from '../../core';
import {
  appStore,
  logoutPlatformAccount,
  navigate,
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
const consecutiveErrors = ref(0);
const forceRescan = ref(false);

let pollTimer: number | null = null;
let sessionToken = 0;
let rawQrPayload = '';

const qrPlatforms = computed(() => getQrLoginPlatforms());

const activePlatform = computed(() => appStore.qrModalPlatform);

const currentAccount = computed(() => {
  if (!activePlatform.value) return null;
  const acc = appStore.accounts[activePlatform.value];
  return acc && acc.cookie ? acc : null;
});

const connectedCount = computed(
  () => qrPlatforms.value.filter((p) => Boolean(appStore.accounts[p.id]?.cookie)).length,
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

async function beginLogin(platform: PlatformId): Promise<void> {
  stopPolling();
  const token = ++sessionToken;
  status.value = 'loading';
  statusText.value = '正在获取二维码…';
  errorText.value = '';
  qrSrc.value = '';
  consecutiveErrors.value = 0;

  try {
    const session = await startQrLogin(platform);
    if (token !== sessionToken) return;
    if (!session || !session.qrImage) {
      throw new Error('接口未返回二维码内容');
    }
    qrSrc.value = await resolveQrDisplaySrc(session.qrImage);
    if (token !== sessionToken) return;
    status.value = 'waiting';
    statusText.value = '请使用手机扫描二维码登录';

    const scheduleNext = (delayMs: number) => {
      stopPolling();
      pollTimer = window.setTimeout(async () => {
        if (token !== sessionToken) return;
        try {
          const res = await session.poll();
          if (token !== sessionToken) return;
          if (res.status !== 'error') consecutiveErrors.value = 0;

          if (res.status === 'waiting') {
            status.value = 'waiting';
            statusText.value = res.message || '等待扫码…';
            scheduleNext(2000);
          } else if (res.status === 'scanned') {
            status.value = 'scanned';
            statusText.value = res.message || '已扫码，请在手机上确认登录';
            scheduleNext(1600);
          } else if (res.status === 'success') {
            if (!res.account?.cookie) {
              status.value = 'error';
              statusText.value = '登录未完成';
              errorText.value = '服务端返回成功但未返回账号凭据，请重新扫码';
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
            forceRescan.value = false;
            showToast(`${getPlatformLabel(platform)}登录成功`, 'success');
            stopPolling();
          } else if (res.status === 'expired') {
            status.value = 'expired';
            statusText.value = res.message || '二维码已过期，请点击刷新';
            stopPolling();
          } else {
            consecutiveErrors.value += 1;
            if (consecutiveErrors.value >= 5) {
              status.value = 'error';
              statusText.value = '扫码登录失败';
              errorText.value = res.message || '服务端返回未知错误，请重试';
              stopPolling();
            } else {
              errorText.value = `网络波动（第 ${consecutiveErrors.value} 次重试）：${res.message || '轮询异常'}`;
              scheduleNext(3000);
            }
          }
        } catch (err) {
          if (token !== sessionToken) return;
          consecutiveErrors.value += 1;
          if (consecutiveErrors.value >= 5) {
            status.value = 'error';
            statusText.value = '轮询登录状态失败';
            errorText.value = toChineseError(err, '网络异常导致轮询中断');
            stopPolling();
          } else {
            errorText.value = `网络波动（第 ${consecutiveErrors.value} 次重试）：${toChineseError(err)}`;
            scheduleNext(3000);
          }
        }
      }, delayMs);
    };

    scheduleNext(1800);
  } catch (err) {
    if (token !== sessionToken) return;
    status.value = 'error';
    statusText.value = '获取二维码失败';
    errorText.value = toChineseError(err, '无法启动扫码登录，请检查网络或当前环境');
  }
}

function selectPlatformTab(platform: PlatformId): void {
  if (appStore.qrModalPlatform === platform) return;
  forceRescan.value = false;
  appStore.qrModalForceRescan = false;
  appStore.qrModalPlatform = platform;
}

function startRescan(): void {
  if (!activePlatform.value) return;
  forceRescan.value = true;
  void beginLogin(activePlatform.value);
}

function handleLogoutCurrent(): void {
  if (!activePlatform.value) return;
  const p = activePlatform.value;
  if (window.confirm(`确定要退出${getPlatformLabel(p)}账号并清除本地凭据吗？`)) {
    logoutPlatformAccount(p);
    forceRescan.value = false;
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
  forceRescan.value = false;
  appStore.qrModalForceRescan = false;
  appStore.qrModalPlatform = null;
}

watch(
  () => appStore.qrModalPlatform,
  (platform) => {
    const shouldForce = appStore.qrModalForceRescan;
    appStore.qrModalForceRescan = false;
    forceRescan.value = shouldForce;
    if (!platform) {
      sessionToken++;
      stopPolling();
      status.value = 'idle';
      return;
    }
    if (!shouldForce && appStore.accounts[platform]?.cookie) {
      sessionToken++;
      stopPolling();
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
});
</script>

<template>
  <Transition name="modal-fade">
    <div v-if="activePlatform" class="modal-backdrop" @click.self="closeModal">
      <div class="modal-panel qr-modal" role="dialog" aria-modal="true" aria-labelledby="qrModalTitle">
        <div class="modal-header">
          <div>
            <h3 id="qrModalTitle" class="modal-title">多平台账号扫码登录</h3>
            <p class="qr-subtitle">登录凭据仅保存在本地设备，用于获取歌单与高音质权益</p>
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
              {{ (currentAccount.nickname || getPlatformLabel(activePlatform)).slice(0, 1).toUpperCase() }}
            </div>
            <div class="connected-name">
              {{ currentAccount.nickname || `${getPlatformLabel(activePlatform)}用户` }}
            </div>
            <div class="connected-badge">
              <Icons name="check" :size="14" />
              <span>已连接 {{ getPlatformLabel(activePlatform) }} 账号</span>
            </div>
            <div class="connected-actions">
              <button type="button" class="btn btn-outline btn-sm" @click="startRescan">
                <Icons name="refresh" :size="14" />
                重新扫码
              </button>
              <button type="button" class="btn btn-danger btn-sm" @click="handleLogoutCurrent">
                退出此平台
              </button>
            </div>
          </div>

          <!-- 二维码扫码舞台 -->
          <div v-else class="qr-stage">
            <p class="qr-hint">{{ getQrScanAppHint(activePlatform) }}</p>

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

            <div class="qr-status" :class="`st-${status}`">
              <Icons v-if="status === 'success'" name="check" :size="16" />
              <Icons v-else-if="status === 'error' || status === 'expired'" name="alert" :size="16" />
              <span>{{ statusText }}</span>
            </div>

            <p v-if="errorText" class="qr-error">{{ errorText }}</p>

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
  box-shadow: 0 0 6px var(--accent);
}

.qr-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
  padding: 18px 16px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-card);
  border: 1px solid var(--glass-edge);
  box-shadow: var(--glass-inset-soft);
}

.qr-connected-stage {
  padding: 28px 18px;
}

.connected-avatar {
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: linear-gradient(135deg, #3730A3 0%, #4F46E5 55%, #15803D 100%);
  color: #FFFFFF;
  font-size: 24px;
  font-weight: 800;
  display: grid;
  place-items: center;
  border: 2px solid rgba(255, 255, 255, 0.28);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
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
  gap: 10px;
  margin-top: 6px;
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
  border-radius: 14px;
  background: #FFFFFF;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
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
  font-size: 12px;
  color: var(--color-destructive);
  line-height: 1.5;
  max-width: 380px;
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
