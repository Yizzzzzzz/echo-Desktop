<script setup lang="ts">
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { onBeforeUnmount, onMounted } from 'vue';
import type { ShortcutAction } from '../../core';
import { closeDecision, type CloseMode } from '../../core/desktop';
import { appStore, handleShortcutCommand, showToast, updateSettings } from '../state/appStore';
import { choiceDialog } from '../state/dialog';

const emit = defineEmits<{ toggle: [] }>();
const listeners: Promise<UnlistenFn>[] = [];
let prompting = false;

async function finish(action: Exclude<CloseMode, 'ask'>): Promise<void> {
  try {
    await invoke('close_main', { action });
  } catch (error) {
    showToast(`关闭失败：${error}`, 'error');
  }
}

async function handleCloseRequest(): Promise<void> {
  const action = closeDecision(appStore.settings.closeMode);
  if (action !== 'ask') {
    await finish(action);
    return;
  }
  if (prompting) return;
  prompting = true;
  try {
    const { choice, checked } = await choiceDialog<'cancel' | 'exit' | 'tray'>({
      title: '关闭窗口',
      message: '最小化到托盘后，音乐将继续播放。\n可在 设置 → 通用与数据 → 关闭窗口时 修改。',
      checkboxLabel: '记住选择',
      checkboxDefault: false,
      actions: [
        { id: 'cancel', label: '取消', variant: 'ghost' },
        { id: 'exit', label: '直接退出', variant: 'outline' },
        { id: 'tray', label: '最小化到托盘', variant: 'primary' },
      ],
    });
    if (choice === 'exit' || choice === 'tray') {
      if (checked) updateSettings('closeMode', choice);
      await finish(choice);
    }
  } finally {
    prompting = false;
  }
}

onMounted(() => {
  if (!isTauri()) return;
  listeners.push(
    getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      void handleCloseRequest();
    }),
    listen('tray-toggle', () => emit('toggle')),
    listen<ShortcutAction>('echo-shortcut', (event) => {
      if (event.payload === 'toggle' || event.payload === 'prev' || event.payload === 'next') {
        handleShortcutCommand(event.payload);
      }
    }),
  );
  for (const listener of listeners) {
    listener.catch((error) => showToast(`桌面事件注册失败：${error}`, 'error'));
  }
});

onBeforeUnmount(() => {
  for (const listener of listeners) void listener.then((remove) => remove(), () => {});
});
</script>

<template>
  <!-- 关闭窗口弹窗已统一接入居中 DialogHost，无需额外本地 dialog 节点 -->
  <span class="sr-only" aria-hidden="true" />
</template>
