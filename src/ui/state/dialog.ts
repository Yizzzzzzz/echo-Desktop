import { reactive } from 'vue';

export type DialogMode = 'alert' | 'confirm';
export type DialogTone = 'default' | 'danger';

export interface ConfirmDialogOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  tone?: DialogTone;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
}

export interface AlertDialogOptions {
  title?: string;
  message: string;
  confirmText?: string;
  tone?: DialogTone;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
}

export interface ActiveDialog {
  id: number;
  mode: DialogMode;
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  tone: DialogTone;
  closeOnBackdrop: boolean;
  closeOnEsc: boolean;
  resolve: (accepted: boolean) => void;
}

let dialogSeq = 1;

export const dialogState = reactive<{
  current: ActiveDialog | null;
  queue: ActiveDialog[];
}>({
  current: null,
  queue: [],
});

function enqueueDialog(entry: Omit<ActiveDialog, 'id'>): void {
  const item: ActiveDialog = {
    id: dialogSeq++,
    ...entry,
  };
  if (!dialogState.current) {
    dialogState.current = item;
  } else {
    dialogState.queue.push(item);
  }
}

export function confirmDialog(input: string | ConfirmDialogOptions): Promise<boolean> {
  const opts: ConfirmDialogOptions = typeof input === 'string' ? { message: input } : input;
  return new Promise<boolean>((resolve) => {
    enqueueDialog({
      mode: 'confirm',
      title: opts.title?.trim() || '确认操作',
      message: opts.message,
      confirmText: opts.confirmText?.trim() || '确定',
      cancelText: opts.cancelText?.trim() || '取消',
      tone: opts.tone ?? 'default',
      closeOnBackdrop: opts.closeOnBackdrop ?? true,
      closeOnEsc: opts.closeOnEsc ?? true,
      resolve,
    });
  });
}

export function alertDialog(input: string | AlertDialogOptions): Promise<void> {
  const opts: AlertDialogOptions = typeof input === 'string' ? { message: input } : input;
  return new Promise<void>((resolve) => {
    enqueueDialog({
      mode: 'alert',
      title: opts.title?.trim() || '提示',
      message: opts.message,
      confirmText: opts.confirmText?.trim() || '我知道了',
      cancelText: '',
      tone: opts.tone ?? 'default',
      closeOnBackdrop: opts.closeOnBackdrop ?? true,
      closeOnEsc: opts.closeOnEsc ?? true,
      resolve: () => resolve(),
    });
  });
}

export function resolveCurrentDialog(accepted: boolean, expectedId?: number): boolean {
  const active = dialogState.current;
  if (!active) return false;
  if (expectedId !== undefined && active.id !== expectedId) return false;
  dialogState.current = dialogState.queue.shift() ?? null;
  active.resolve(accepted);
  return true;
}

export function cancelAllDialogs(): void {
  const pending: ActiveDialog[] = [];
  if (dialogState.current) pending.push(dialogState.current);
  if (dialogState.queue.length) pending.push(...dialogState.queue);
  dialogState.current = null;
  dialogState.queue = [];
  for (const item of pending) {
    item.resolve(false);
  }
}
