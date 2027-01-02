<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

const appWindow = isTauri() ? getCurrentWindow() : null;
const maximized = ref(false);
const toggleLabel = computed(() => maximized.value ? '还原' : '最大化');
let stateRequest = 0;
let syncFrame: number | undefined;

async function syncMaximized() {
  if (!appWindow) return;
  const request = ++stateRequest;
  try {
    const value = await appWindow.isMaximized();
    if (request === stateRequest) maximized.value = value;
  } catch (error) {
    console.warn('无法读取窗口状态', error);
  }
}

function scheduleSync() {
  if (syncFrame !== undefined) return;
  syncFrame = window.requestAnimationFrame(() => {
    syncFrame = undefined;
    void syncMaximized();
  });
}

// A title bar double-click can toggle maximization without resizing the viewport.
function onMouseUp(event: MouseEvent) {
  if (event.button !== 0 || event.detail !== 2 || !(event.target instanceof Element)) return;
  const region = event.target.closest('[data-tauri-drag-region]');
  if (!region || region.getAttribute('data-tauri-drag-region') === 'false') return;
  if (region === event.target || region.getAttribute('data-tauri-drag-region') === 'deep') scheduleSync();
}

async function runAction(action: 'minimize' | 'toggleMaximize' | 'close') {
  if (!appWindow) return;
  try {
    await appWindow[action]();
    if (action === 'toggleMaximize') await syncMaximized();
  } catch (error) {
    console.warn('窗口操作失败', action, error);
  }
}

onMounted(() => {
  if (!appWindow) return;
  window.addEventListener('resize', scheduleSync);
  document.addEventListener('mouseup', onMouseUp);
  void syncMaximized();
});

onBeforeUnmount(() => {
  if (!appWindow) return;
  window.removeEventListener('resize', scheduleSync);
  document.removeEventListener('mouseup', onMouseUp);
  if (syncFrame !== undefined) window.cancelAnimationFrame(syncFrame);
  stateRequest++;
});
</script>

<template>
  <div v-if="appWindow" class="window-controls" role="group" aria-label="窗口控制" data-tauri-drag-region="false">
    <button type="button" title="最小化" aria-label="最小化" @click="runAction('minimize')">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.5 8.5h11" />
      </svg>
    </button>
    <button type="button" :title="toggleLabel" :aria-label="toggleLabel" @click="runAction('toggleMaximize')">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <g v-if="maximized">
          <path d="M5.5 5.5v-3h8v8h-3" />
          <rect x="2.5" y="5.5" width="8" height="8" rx="1" />
        </g>
        <rect v-else x="2.5" y="2.5" width="11" height="11" rx="1" />
      </svg>
    </button>
    <button type="button" class="close" title="关闭" aria-label="关闭" @click="runAction('close')">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="m3 3 10 10M13 3 3 13" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.window-controls {
  display: inline-flex;
  flex-shrink: 0;
  gap: 2px;
  user-select: none;
}

button {
  display: grid;
  place-items: center;
  width: 40px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--text-secondary, #d6d9df);
  background: transparent;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease),
    color var(--motion-duration-fast) var(--motion-ease);
}

button:hover {
  background: var(--surface-high, rgba(255, 255, 255, 0.12));
  color: var(--text, #fff);
}

button.close:hover {
  background: #c42b3b;
  color: #fff;
}

button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -3px;
}

svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.2;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}
</style>
