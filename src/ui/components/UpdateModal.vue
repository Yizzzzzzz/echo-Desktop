<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { currentVersion } from '../../core/updates';
import {
  abortInAppUpdate,
  appStore,
  beginInAppUpdate,
  closeUpdateModal,
  ignoreCurrentUpdate,
} from '../state/appStore';
import Icons from './Icons.vue';

const update = computed(() => appStore.update.available);
const visible = computed(() => appStore.update.modalOpen && Boolean(update.value));
const status = computed(() => appStore.update.status);
const progress = computed(() => appStore.update.progress);
const isBusy = computed(
  () => status.value === 'downloading' || status.value === 'verifying' || status.value === 'launching',
);

function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

const phaseLabel = computed(() => {
  if (status.value === 'verifying') return '正在校验安装包 SHA-256 完整性…';
  if (status.value === 'launching') return '校验通过，正在启动安装程序并退出应用…';
  if (status.value === 'downloading') {
    const p = progress.value;
    if (p && p.totalBytes) {
      const pct = Math.round(p.percent ?? 0);
      return `正在下载安装包… ${pct}%（${formatBytes(p.downloadedBytes)} / ${formatBytes(p.totalBytes)}）`;
    }
    if (p && p.downloadedBytes > 0) {
      return `正在下载安装包… 已下载 ${formatBytes(p.downloadedBytes)}`;
    }
    return '正在连接更新服务器…';
  }
  return '';
});

const progressPercent = computed(() => {
  if (status.value === 'verifying' || status.value === 'launching') return 100;
  return Math.max(0, Math.min(100, progress.value?.percent ?? 0));
});

const formattedDate = computed(() => {
  const raw = update.value?.publishedAt;
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw;
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
});

function handleBackdrop(): void {
  if (!isBusy.value) closeUpdateModal();
}

function handleKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && visible.value && !isBusy.value) {
    e.preventDefault();
    e.stopPropagation();
    closeUpdateModal();
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown));
</script>

<template>
  <Teleport to="body">
    <Transition name="motion-modal">
      <div v-if="visible && update" class="modal-backdrop update-backdrop" @click.self="handleBackdrop">
        <div
          class="modal-panel update-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="updateModalTitle"
        >
          <div class="modal-header">
            <div class="update-title-group">
              <span class="update-icon-badge" aria-hidden="true">
                <Icons name="download" :size="17" />
              </span>
              <div>
                <h3 id="updateModalTitle" class="modal-title">发现新版本 v{{ update.version }}</h3>
                <div class="update-sub tabular">
                  当前版本 v{{ currentVersion }}
                  <template v-if="formattedDate"> · 发布于 {{ formattedDate }}</template>
                </div>
              </div>
            </div>
            <button
              v-if="!isBusy"
              type="button"
              class="btn-icon"
              title="关闭"
              aria-label="关闭更新弹窗"
              @click="closeUpdateModal"
            >
              <Icons name="x" :size="17" />
            </button>
          </div>

          <div class="modal-body">
            <div class="update-notes card-subtle">
              <div class="update-notes-label">更新说明</div>
              <div class="update-notes-content">{{ update.notes || '包含问题修复与体验优化。' }}</div>
              <div v-if="update.sha256" class="update-sha tabular">
                SHA-256：{{ update.sha256 }}
              </div>
            </div>

            <div v-if="isBusy" class="update-progress-box" role="status" aria-live="polite">
              <div class="update-progress-text">{{ phaseLabel }}</div>
              <div class="update-progress-track">
                <div
                  class="update-progress-fill"
                  :class="{ indeterminate: status === 'downloading' && !progress?.totalBytes }"
                  :style="
                    status === 'downloading' && !progress?.totalBytes
                      ? undefined
                      : { width: `${progressPercent}%` }
                  "
                />
              </div>
            </div>

            <div v-if="appStore.update.error" class="update-error" role="alert">
              <Icons name="alert" :size="16" />
              <span>{{ appStore.update.error }}</span>
            </div>
          </div>

          <div class="modal-footer update-footer">
            <template v-if="status === 'downloading'">
              <button type="button" class="btn btn-outline" @click="abortInAppUpdate">
                取消下载
              </button>
            </template>
            <template v-else-if="status === 'verifying' || status === 'launching'">
              <button type="button" class="btn btn-primary" disabled>
                <Icons name="loader" :size="14" class="spin" />
                {{ status === 'verifying' ? '校验中…' : '正在启动安装程序…' }}
              </button>
            </template>
            <template v-else-if="status === 'error'">
              <button type="button" class="btn btn-ghost" @click="closeUpdateModal">关闭</button>
              <button type="button" class="btn btn-primary" @click="beginInAppUpdate">重试</button>
            </template>
            <template v-else>
              <button type="button" class="btn btn-ghost" @click="ignoreCurrentUpdate">
                忽略此版本
              </button>
              <div class="update-footer-right">
                <button type="button" class="btn btn-outline" @click="closeUpdateModal">
                  稍后再说
                </button>
                <button type="button" class="btn btn-primary" @click="beginInAppUpdate">
                  <Icons name="download" :size="14" />
                  立即更新
                </button>
              </div>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.update-backdrop {
  z-index: 240;
}

.update-panel {
  width: min(480px, 100%);
}

.update-title-group {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.update-icon-badge {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}

.update-sub {
  font-size: 12px;
  color: var(--color-fg-subtle);
  margin-top: 2px;
}

.update-notes {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.update-notes-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-fg-subtle);
}

.update-notes-content {
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--color-fg);
  white-space: pre-line;
  max-height: 180px;
  overflow-y: auto;
}

.update-sha {
  font-size: 11px;
  color: var(--color-fg-subtle);
  word-break: break-all;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}

.update-progress-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.update-progress-text {
  font-size: 12.5px;
  color: var(--color-fg-muted);
}

.update-progress-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--color-muted);
  overflow: hidden;
}

.update-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent);
  transition: width var(--motion-duration-fast) var(--motion-ease);
}

.update-progress-fill.indeterminate {
  width: 38%;
  animation: updateIndeterminate 1.2s var(--motion-ease) infinite;
}

@keyframes updateIndeterminate {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(300%);
  }
}

.update-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
  font-size: 12.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.update-footer {
  justify-content: space-between;
}

.update-footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
</style>
