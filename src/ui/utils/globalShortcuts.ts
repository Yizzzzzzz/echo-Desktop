import { player } from '../../core';
import { appStore, searchInputRef } from '../state/appStore';
import { dialogState, resolveCurrentDialog } from '../state/dialog';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

export function hasBlockingModalOpen(): boolean {
  return Boolean(
    dialogState.current ||
      appStore.qrModalPlatform ||
      appStore.addToPlaylistTracks ||
      appStore.biliPartsModal ||
      appStore.createPlaylistModalOpen,
  );
}

export function dispatchGlobalShortcut(
  e: KeyboardEvent,
  onTogglePlayback: () => void,
): void {
  // Esc 依次关闭居中确认弹窗 / 业务弹窗 / 队列抽屉 / 沉浸舞台（单次仅关最上层）
  if (e.key === 'Escape') {
    if (dialogState.current) {
      if (dialogState.current.closeOnEsc) {
        resolveCurrentDialog(false, dialogState.current.id);
      }
    } else if (appStore.qrModalPlatform) {
      appStore.qrModalForceRescan = false;
      appStore.qrModalPlatform = null;
    } else if (appStore.addToPlaylistTracks) {
      appStore.addToPlaylistTracks = null;
      appStore.onAddedToLiked = null;
    } else if (appStore.biliPartsModal) {
      appStore.biliPartsModal = null;
    } else if (appStore.createPlaylistModalOpen) {
      appStore.createPlaylistModalOpen = false;
    } else if (appStore.queueOpen) {
      appStore.queueOpen = false;
    } else if (appStore.nowPlayingOpen) {
      appStore.nowPlayingOpen = false;
    }
    return;
  }

  // 居中弹窗或任意业务弹窗打开时，隔离其余全局快捷键（不 preventDefault，保留弹窗内原生 Space/Enter 激活）
  if (hasBlockingModalOpen()) return;

  // Ctrl+K 或 Cmd+K 聚焦顶栏搜索框（队列抽屉打开时隔离，避免焦点落入遮罩下方）
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (appStore.queueOpen) return;
    e.preventDefault();
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
    return;
  }

  if (isTypingTarget(e.target)) return;

  if (e.key === '/') {
    if (appStore.queueOpen) return;
    e.preventDefault();
    searchInputRef.value?.focus();
    return;
  }

  if (
    e.key.toLowerCase() === 'l' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    player.state.current
  ) {
    if (appStore.queueOpen) return;
    e.preventDefault();
    appStore.nowPlayingFocusLyrics = true;
    appStore.nowPlayingOpen = !appStore.nowPlayingOpen;
    return;
  }

  const target = e.target;
  const targetEl =
    target && typeof (target as { closest?: unknown }).closest === 'function'
      ? (target as HTMLElement)
      : null;
  if (e.code === 'Space' && targetEl?.closest('button, a, [role="slider"]')) return;
  if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && player.state.current) {
    e.preventDefault();
    onTogglePlayback();
  }
}
