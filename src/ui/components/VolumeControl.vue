<script lang="ts">
// 底栏和展开页切换时保留静音前的音量。
let previousVolume = 0.8;
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { player } from '../../core';
import Icons from './Icons.vue';

const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const open = ref(false);
const percent = computed(() => Math.round(player.state.volume * 100));
const icon = computed(() => player.state.volume ? 'volume' : 'volume-mute');
const muteLabel = computed(() => player.state.volume ? '静音' : '恢复音量');

let dragStart: number | undefined;

function changeVolume(value: number) {
  const before = dragStart ?? player.state.volume;
  if (value === 0 && before > 0) previousVolume = before;
  player.setVolume(value);
}

watch(open, (visible, _, onCleanup) => {
  if (!visible) return;
  function closeOutside(event: Event) {
    if (!root.value?.contains(event.target as Node)) open.value = false;
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    open.value = false;
    trigger.value?.focus();
  }
  document.addEventListener('pointerdown', closeOutside, true);
  document.addEventListener('focusin', closeOutside, true);
  document.addEventListener('keydown', escape);
  onCleanup(() => {
    document.removeEventListener('pointerdown', closeOutside, true);
    document.removeEventListener('focusin', closeOutside, true);
    document.removeEventListener('keydown', escape);
  });
});
</script>

<template>
  <div ref="root" class="volume-control">
    <button
      ref="trigger" type="button" class="btn-icon" :class="{ active: open }"
      :aria-expanded="open" :aria-label="`音量 ${percent}%`" title="音量"
      @click="open = !open"
    >
      <Icons :name="icon" :size="18" />
    </button>
    <div v-if="open" class="volume-panel">
      <input
        type="range" min="0" max="100" step="1" :value="percent"
        aria-label="音量" aria-orientation="vertical" :aria-valuetext="`${percent}%`"
        :style="{ '--level': percent + '%' }"
        @pointerdown="dragStart = player.state.volume"
        @lostpointercapture="dragStart = undefined"
        @change="dragStart = undefined"
        @input="changeVolume(($event.target as HTMLInputElement).valueAsNumber / 100)"
      />
      <span class="tabular">{{ percent }}%</span>
      <button
        type="button" :title="muteLabel" :aria-label="muteLabel"
        @click="changeVolume(player.state.volume ? 0 : previousVolume)"
      >
        <Icons :name="icon" :size="18" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.volume-control {
  display: flex;
  position: relative;
  z-index: 4;
}
.volume-panel {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 12px);
  transform: translateX(-50%);
  display: grid;
  justify-items: center;
  gap: 9px;
  width: 68px;
  padding-top: 16px;
  border-radius: 10px;
  background: var(--bg-elevated);
  box-shadow: var(--shadow-dropdown), 0 0 0 1px var(--border);
  color: var(--color-fg);
  font-size: 13px;
  animation: volPopIn var(--motion-duration-fast) var(--motion-ease) both;
}
.volume-panel::after {
  content: '';
  position: absolute;
  bottom: -5px;
  width: 10px;
  height: 10px;
  background: inherit;
  transform: rotate(45deg);
}
.volume-panel input {
  appearance: none;
  writing-mode: vertical-lr;
  direction: rtl;
  width: 32px;
  height: 132px;
  margin: 0;
  padding: 0;
  cursor: pointer;
  background: linear-gradient(to top, var(--accent) var(--level), var(--color-fg) var(--level))
    center / 3px calc(100% - 12px) no-repeat;
}
.volume-panel input::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  background: var(--accent);
  border-radius: 50%;
}
.volume-panel button {
  display: grid;
  place-items: center;
  width: 100%;
  height: 40px;
  border-top: 1px solid var(--border);
  color: var(--color-fg-muted);
  transition: color var(--motion-duration-fast) var(--motion-ease);
}
.volume-panel button:hover {
  color: var(--accent);
}
@keyframes volPopIn {
  from {
    opacity: 0;
    transform: translate3d(-50%, var(--motion-shift-sm), 0) scale(var(--motion-scale-enter));
  }
  to {
    opacity: 1;
    transform: translate3d(-50%, 0, 0) scale(1);
  }
}
</style>
