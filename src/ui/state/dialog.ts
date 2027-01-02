import { reactive } from 'vue';

export type DialogMode = 'alert' | 'confirm' | 'choice';
export type DialogTone = 'default' | 'danger';
export type DialogActionVariant = 'primary' | 'outline' | 'ghost' | 'danger';

export interface DialogActionOption<T extends string = string> {
  id: T;
  label: string;
  variant?: DialogActionVariant;
}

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

export interface ChoiceDialogOptions<T extends string = string> {
  title?: string;
  message: string;
  actions: DialogActionOption<T>[];
  checkboxLabel?: string;
  checkboxDefault?: boolean;
  tone?: DialogTone;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
}

export interface ChoiceDialogResult<T extends string = string> {
  choice: T | null;
  checked: boolean;
}

export interface ActiveDialog {
  id: number;
  mode: DialogMode;
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  actions?: DialogActionOption[];
  checkboxLabel?: string;
  checkboxChecked: boolean;
  tone: DialogTone;
  closeOnBackdrop: boolean;
  closeOnEsc: boolean;
  resolve: (accepted: boolean) => void;
  resolveChoice?: (result: ChoiceDialogResult) => void;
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
      checkboxChecked: false,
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
      checkboxChecked: false,
      tone: opts.tone ?? 'default',
      closeOnBackdrop: opts.closeOnBackdrop ?? true,
      closeOnEsc: opts.closeOnEsc ?? true,
      resolve: () => resolve(),
    });
  });
}

export function choiceDialog<T extends string>(
  opts: ChoiceDialogOptions<T>,
): Promise<ChoiceDialogResult<T>> {
  return new Promise<ChoiceDialogResult<T>>((resolve) => {
    enqueueDialog({
      mode: 'choice',
      title: opts.title?.trim() || '请选择',
      message: opts.message,
      confirmText: '',
      cancelText: '',
      actions: opts.actions,
      checkboxLabel: opts.checkboxLabel,
      checkboxChecked: opts.checkboxDefault ?? false,
      tone: opts.tone ?? 'default',
      closeOnBackdrop: opts.closeOnBackdrop ?? true,
      closeOnEsc: opts.closeOnEsc ?? true,
      resolve: () => resolve({ choice: null, checked: false }),
      resolveChoice: (res) => resolve(res as ChoiceDialogResult<T>),
    });
  });
}

export function resolveCurrentDialog(accepted: boolean, expectedId?: number): boolean {
  const active = dialogState.current;
  if (!active) return false;
  if (expectedId !== undefined && active.id !== expectedId) return false;
  dialogState.current = dialogState.queue.shift() ?? null;
  if (active.mode === 'choice' && active.resolveChoice) {
    active.resolveChoice({ choice: null, checked: false });
  } else {
    active.resolve(accepted);
  }
  return true;
}

export function resolveCurrentChoice(
  choice: string | null,
  expectedId?: number,
): boolean {
  const active = dialogState.current;
  if (!active) return false;
  if (expectedId !== undefined && active.id !== expectedId) return false;
  dialogState.current = dialogState.queue.shift() ?? null;
  if (active.resolveChoice) {
    active.resolveChoice({ choice, checked: Boolean(active.checkboxChecked) });
  } else {
    active.resolve(choice !== null);
  }
  return true;
}

export function cancelAllDialogs(): void {
  const pending: ActiveDialog[] = [];
  if (dialogState.current) pending.push(dialogState.current);
  if (dialogState.queue.length) pending.push(...dialogState.queue);
  dialogState.current = null;
  dialogState.queue = [];
  for (const item of pending) {
    if (item.mode === 'choice' && item.resolveChoice) {
      item.resolveChoice({ choice: null, checked: false });
    } else {
      item.resolve(false);
    }
  }
}
