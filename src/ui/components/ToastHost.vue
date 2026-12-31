<script setup lang="ts">
import { appStore, dismissToast } from '../state/appStore';
import Icons from './Icons.vue';
</script>

<template>
  <div class="toast-host" aria-live="polite" aria-atomic="true">
    <TransitionGroup name="toast">
      <div
        v-for="item in appStore.toasts"
        :key="item.id"
        class="toast-item"
        :class="`toast-${item.type}`"
        role="status"
      >
        <Icons
          :name="item.type === 'error' ? 'alert' : item.type === 'success' ? 'check' : 'radio'"
          :size="16"
          class="toast-icon"
        />
        <span class="toast-text">{{ item.message }}</span>
        <button
          type="button"
          class="toast-close"
          title="关闭提示"
          aria-label="关闭提示"
          @click="dismissToast(item.id)"
        >
          <Icons name="x" :size="14" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  right: 22px;
  bottom: calc(var(--dock-h) + 16px);
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(420px, calc(100vw - 32px));
  pointer-events: none;
}

.toast-item {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 15px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-overlay);
  backdrop-filter: blur(var(--blur-overlay)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-overlay)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--shadow-dropdown);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--color-fg);
}

.toast-error {
  border-color: var(--color-destructive);
}

.toast-error .toast-icon {
  color: var(--color-destructive);
}

.toast-success .toast-icon {
  color: var(--accent);
}

.toast-info .toast-icon {
  color: var(--color-secondary);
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
  color: var(--color-fg-muted);
  padding: 2px;
  border-radius: 6px;
}

.toast-close:hover {
  background: var(--glass-surface-row-hover);
  color: var(--color-fg);
}

.toast-enter-active {
  transition:
    opacity var(--dur-medium) var(--ease-emphasized-decel),
    transform var(--dur-medium) var(--ease-emphasized-decel);
}

.toast-leave-active {
  transition:
    opacity var(--dur-exit) var(--ease-emphasized-accel),
    transform var(--dur-exit) var(--ease-emphasized-accel);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(12px) scale(0.96);
}
</style>
