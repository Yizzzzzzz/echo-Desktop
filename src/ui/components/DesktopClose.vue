<script setup lang="ts">
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { closeDecision, type CloseMode } from '../../core/desktop';
import { appStore, showToast, updateSettings } from '../state/appStore';

const emit = defineEmits<{ toggle: [] }>();
const dialog = ref<HTMLDialogElement>();
const remember = ref(false);
const listeners: Promise<UnlistenFn>[] = [];

async function finish(action: Exclude<CloseMode, 'ask'>) {
  if (dialog.value?.open && remember.value) updateSettings('closeMode', action);
  dialog.value?.close();
  try {
    await invoke('close_main', { action });
  } catch (error) {
    showToast(`关闭失败：${error}`, 'error');
  }
}

onMounted(() => {
  if (!isTauri()) return;
  listeners.push(getCurrentWindow().onCloseRequested(event => {
    event.preventDefault();
    const action = closeDecision(appStore.settings.closeMode);
    if (action !== 'ask') return finish(action);
    if (!dialog.value?.open) {
      remember.value = false;
      dialog.value?.showModal();
    }
  }), listen('tray-toggle', () => emit('toggle')));
  for (const listener of listeners) {
    listener.catch(error => showToast(`桌面事件注册失败：${error}`, 'error'));
  }
});

onBeforeUnmount(() => {
  for (const listener of listeners) void listener.then(remove => remove(), () => {});
});
</script>

<template>
  <dialog ref="dialog" aria-labelledby="close-title" @keydown.stop>
    <div class="modal-header"><h2 id="close-title" class="modal-title">关闭窗口</h2></div>
    <div class="modal-body">
      最小化到托盘后，音乐将继续播放。
      <label><input v-model="remember" type="checkbox" /> 记住选择</label>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" @click="dialog?.close()">取消</button>
      <button class="btn btn-outline" @click="finish('exit')">直接退出</button>
      <button class="btn btn-primary" @click="finish('tray')">最小化到托盘</button>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(400px, calc(100vw - 32px));
  margin: auto;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  background: var(--color-card);
  color: var(--color-fg);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}
dialog[open] {
  animation: dialogReveal var(--motion-duration) var(--motion-ease) both;
}
dialog::backdrop {
  background: rgba(0, 0, 0, 0.52);
}
@keyframes dialogReveal {
  from {
    opacity: 0;
    transform: translate3d(0, var(--motion-shift-md), 0) scale(var(--motion-scale-enter));
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1);
  }
}
</style>
