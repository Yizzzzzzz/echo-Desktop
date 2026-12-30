<script setup lang="ts">
import { appStore, dismissToast } from '../state/appStore';
import Icons from './Icons.vue';
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <TransitionGroup name="toast">
      <div
        v-for="item in appStore.toasts"
        :key="item.id"
        class="toast-item"
        :class="`toast-${item.type}`"
      >
        <Icons
          :name="item.type === 'error' ? 'alert' : item.type === 'success' ? 'check' : 'radio'"
          :size="16"
          class="toast-icon"
        />
        <span class="toast-text">{{ item.message }}</span>
        <button class="toast-close" title="关闭提示" @click="dismissToast(item.id)">
          <Icons name="x" :size="14" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  top: 72px;
  right: 22px;
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(400px, calc(100vw - 32px));
  pointer-events: none;
}

.toast-item {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-md);
  font-size: 13px;
  line-height: 1.45;
  color: var(--text);
}

.toast-error {
  border-color: var(--danger);
  background: var(--bg-elevated);
}

.toast-error .toast-icon {
  color: var(--danger);
}

.toast-success .toast-icon {
  color: var(--success);
}

.toast-info .toast-icon {
  color: var(--accent);
}

.toast-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.toast-text {
  flex: 1;
  word-break: break-word;
}

.toast-close {
  flex-shrink: 0;
  color: var(--text-muted);
  padding: 2px;
  border-radius: 6px;
}

.toast-close:hover {
  background: var(--surface-low);
  color: var(--text);
}

.toast-enter-active,
.toast-leave-active {
  transition: all 0.2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.96);
}
</style>
