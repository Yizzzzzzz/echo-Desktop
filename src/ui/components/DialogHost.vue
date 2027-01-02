<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  cancelAllDialogs,
  dialogState,
  resolveCurrentChoice,
  resolveCurrentDialog,
  type DialogActionVariant,
} from '../state/dialog';
import Icons from './Icons.vue';

const panelRef = ref<HTMLElement | null>(null);
const confirmBtnRef = ref<HTMLButtonElement | null>(null);
const cancelBtnRef = ref<HTMLButtonElement | null>(null);

let previouslyFocused: HTMLElement | null = null;

const active = computed(() => dialogState.current);
const titleId = computed(() => (active.value ? `echo-dialog-title-${active.value.id}` : undefined));
const descId = computed(() => (active.value ? `echo-dialog-desc-${active.value.id}` : undefined));

function actionBtnClass(variant?: DialogActionVariant): string {
  switch (variant) {
    case 'primary':
      return 'btn-primary';
    case 'danger':
      return 'btn-danger-solid';
    case 'ghost':
      return 'btn-ghost';
    default:
      return 'btn-outline';
  }
}

function handleBackdropClick(dialogId: number): void {
  const cur = active.value;
  if (!cur || cur.id !== dialogId || !cur.closeOnBackdrop) return;
  resolveCurrentDialog(false, dialogId);
}

function handleKeydown(event: KeyboardEvent): void {
  const cur = active.value;
  if (!cur) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (cur.closeOnEsc) {
      resolveCurrentDialog(false, cur.id);
    }
    return;
  }

  if (event.key === 'Tab' && panelRef.value) {
    const focusables = Array.from(
      panelRef.value.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const currentEl = document.activeElement as HTMLElement | null;
    if (event.shiftKey) {
      if (!currentEl || currentEl === first || !panelRef.value.contains(currentEl)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!currentEl || currentEl === last || !panelRef.value.contains(currentEl)) {
      event.preventDefault();
      first.focus();
    }
  }
}

watch(
  active,
  async (next, prev) => {
    if (typeof window === 'undefined') return;
    if (next && !prev) {
      previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      window.addEventListener('keydown', handleKeydown, true);
    } else if (!next && prev) {
      window.removeEventListener('keydown', handleKeydown, true);
      previouslyFocused?.focus?.();
      previouslyFocused = null;
    }

    if (next) {
      await nextTick();
      if (next.mode === 'choice' && panelRef.value) {
        const primary = panelRef.value.querySelector<HTMLButtonElement>('.dialog-footer .btn-primary');
        const firstBtn = panelRef.value.querySelector<HTMLButtonElement>('.dialog-footer button');
        (primary ?? firstBtn)?.focus();
      } else if (next.mode === 'confirm' && next.tone === 'danger' && cancelBtnRef.value) {
        cancelBtnRef.value.focus();
      } else {
        confirmBtnRef.value?.focus();
      }
    }
  },
  { flush: 'post' },
);

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown, true);
  }
  cancelAllDialogs();
  if (previouslyFocused) {
    previouslyFocused.focus?.();
    previouslyFocused = null;
  }
});
</script>

<template>
  <Teleport to="body">
    <Transition name="motion-modal">
      <div
        v-if="active"
        :key="active.id"
        class="dialog-backdrop"
        @click.self="handleBackdropClick(active.id)"
      >
        <div
          ref="panelRef"
          class="dialog-panel"
          :class="{ 'is-danger': active.tone === 'danger' }"
          :role="active.mode === 'confirm' ? 'alertdialog' : 'dialog'"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-describedby="descId"
        >
          <div class="dialog-header">
            <span
              class="dialog-icon-badge"
              :class="active.tone === 'danger' ? 'tone-danger' : 'tone-default'"
              aria-hidden="true"
            >
              <Icons :name="active.tone === 'danger' ? 'alert' : 'radio'" :size="18" />
            </span>
            <h3 :id="titleId" class="dialog-title">{{ active.title }}</h3>
            <button
              v-if="active.closeOnEsc || active.closeOnBackdrop"
              type="button"
              class="btn-icon dialog-close-btn"
              title="关闭"
              aria-label="关闭弹窗"
              @click="resolveCurrentDialog(false, active.id)"
            >
              <Icons name="x" :size="16" />
            </button>
          </div>

          <div :id="descId" class="dialog-body">
            <div class="dialog-message">{{ active.message }}</div>
            <label v-if="active.checkboxLabel" class="dialog-checkbox-row">
              <input v-model="active.checkboxChecked" type="checkbox" />
              <span>{{ active.checkboxLabel }}</span>
            </label>
          </div>

          <div class="dialog-footer">
            <template v-if="active.mode === 'choice'">
              <button
                v-for="act in active.actions ?? []"
                :key="act.id"
                type="button"
                class="btn"
                :class="actionBtnClass(act.variant)"
                @click="resolveCurrentChoice(act.id, active.id)"
              >
                {{ act.label }}
              </button>
            </template>
            <template v-else>
              <button
                v-if="active.mode === 'confirm'"
                ref="cancelBtnRef"
                type="button"
                class="btn btn-outline"
                @click="resolveCurrentDialog(false, active.id)"
              >
                {{ active.cancelText }}
              </button>
              <button
                ref="confirmBtnRef"
                type="button"
                class="btn"
                :class="active.tone === 'danger' ? 'btn-danger-solid' : 'btn-primary'"
                @click="resolveCurrentDialog(true, active.id)"
              >
                {{ active.confirmText }}
              </button>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 260;
  background: rgba(0, 0, 0, 0.52);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.dialog-panel {
  width: min(440px, 100%);
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  background: var(--color-card);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-modal);
  color: var(--color-fg);
  overflow: hidden;
}

.dialog-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 18px 20px 12px;
}

.dialog-icon-badge {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
}

.dialog-icon-badge.tone-default {
  background: var(--accent-soft);
  color: var(--accent);
}

.dialog-icon-badge.tone-danger {
  background: var(--color-destructive-soft);
  color: var(--color-destructive);
}

.dialog-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--color-fg);
}

.dialog-close-btn {
  width: 30px;
  height: 30px;
  margin-right: -4px;
}

.dialog-body {
  padding: 2px 20px 18px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--color-fg-muted);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dialog-message {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.dialog-checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--color-fg);
  cursor: pointer;
  user-select: none;
  width: fit-content;
}

.dialog-checkbox-row input[type='checkbox'] {
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
  cursor: pointer;
}

.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--border);
}

.btn-danger-solid {
  background: var(--color-destructive);
  color: #ffffff;
}

.btn-danger-solid:hover:not(:disabled) {
  filter: brightness(0.92);
}
</style>
