<script setup lang="ts">
/**
 * 五平台扫码登录弹窗（QQ / 酷狗 / 网易云 / B站 / 喜马拉雅）
 * 对照 iOS PlatformQrLoginView.swift & Android strings_auth.xml / XimalayaAccountCard.kt：
 * - 实时轮询 startQrLogin(platform).poll()
 * - 区分 waiting / scanned / success / expired / error，绝不假成功
 * - 若核心返回原始链接而非 data:image，则使用 qrcode 本地渲染为清晰二维码图片
 */
import QRCode from 'qrcode';
import { onBeforeUnmount, ref, watch } from 'vue';
import { startQrLogin, type PlatformId } from '../../core';
import { appStore, savePlatformAccount, showToast } from '../state/appStore';
import { getPlatformLabel, getQrScanAppHint, toChineseError } from '../utils/format';
import Icons from './Icons.vue';

const qrSrc = ref('');
const status = ref<'loading' | 'waiting' | 'scanned' | 'success' | 'expired' | 'error'>('loading');
const statusText = ref('正在获取二维码…');
const errorText = ref('');
const consecutiveErrors = ref(0);

let pollTimer: number | null = null;
let sessionToken = 0;
let rawQrPayload = '';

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
    width: 224,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
}

async function handleImageError(): Promise<void> {
  if (!rawQrPayload || qrSrc.value.startsWith('data:image/')) return;
  try {
    qrSrc.value = await QRCode.toDataURL(rawQrPayload, { width: 224, margin: 2 });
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
            showToast(`${getPlatformLabel(platform)}登录成功`, 'success');
            window.setTimeout(() => {
              if (token === sessionToken) closeModal();
            }, 600);
          } else if (res.status === 'expired') {
            status.value = 'expired';
            statusText.value = res.message || '二维码已过期，请点击刷新';
            stopPolling();
          } else {
            // core poll 把网络异常也折叠成 status:'error'，瞬时失败应重试而非直接判死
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

function closeModal(): void {
  sessionToken++;
  stopPolling();
  appStore.qrModalPlatform = null;
}

watch(
  () => appStore.qrModalPlatform,
  (platform) => {
    if (platform) {
      void beginLogin(platform);
    } else {
      sessionToken++;
      stopPolling();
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
  <div v-if="appStore.qrModalPlatform" class="modal-backdrop" @click.self="closeModal">
    <div class="modal-panel qr-modal">
      <div class="modal-header">
        <h3 class="modal-title">{{ getPlatformLabel(appStore.qrModalPlatform) }}扫码登录</h3>
        <button type="button" class="btn-icon" title="关闭" @click="closeModal">
          <Icons name="x" :size="18" />
        </button>
      </div>

      <div class="modal-body qr-body">
        <p class="qr-hint">{{ getQrScanAppHint(appStore.qrModalPlatform) }}</p>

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
              @click="appStore.qrModalPlatform && beginLogin(appStore.qrModalPlatform)"
            >
              <Icons name="refresh" :size="15" />
              刷新二维码
            </button>
          </div>
        </div>

        <div class="qr-status" :class="`st-${status}`">
          <Icons
            v-if="status === 'success'"
            name="check"
            :size="16"
          />
          <Icons
            v-else-if="status === 'error' || status === 'expired'"
            name="alert"
            :size="16"
          />
          <span>{{ statusText }}</span>
        </div>

        <p v-if="errorText" class="qr-error">{{ errorText }}</p>
      </div>

      <div class="modal-footer">
        <button
          type="button"
          class="btn btn-outline"
          :disabled="status === 'loading'"
          @click="appStore.qrModalPlatform && beginLogin(appStore.qrModalPlatform)"
        >
          <Icons name="refresh" :size="15" />
          重新获取二维码
        </button>
        <button type="button" class="btn btn-ghost" @click="closeModal">关闭</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.qr-modal {
  width: min(410px, 100%);
}

.qr-body {
  align-items: center;
  text-align: center;
}

.qr-hint {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.qr-frame {
  position: relative;
  width: 224px;
  height: 224px;
  padding: 12px;
  border-radius: var(--radius-lg);
  background: #ffffff;
  border: 1px solid var(--border-strong);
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
  transition: opacity 0.2s ease;
}

.qr-img.dimmed {
  opacity: 0.22;
}

.qr-placeholder {
  color: #777;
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
  background: rgba(0, 0, 0, 0.26);
}

.qr-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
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
  color: var(--danger);
}

.qr-error {
  margin: 0;
  font-size: 12.5px;
  color: var(--danger);
  line-height: 1.5;
}
</style>
