<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Track } from '../../core';
import { appStore } from '../state/appStore';
import { formatTime } from '../utils/format';
import { buildMoodProgressPreview, swellContour, type MoodDefinition } from '../utils/moodProgress';

const props = defineProps<{
  track?: Track;
  positionSec: number;
  durationSec: number;
  compact?: boolean;
  loading?: boolean;
}>();
const emit = defineEmits<{ seek: [sec: number] }>();

const barRef = ref<HTMLElement>();
const hoverFrac = ref<number | null>(null);
const dragFrac = ref<number | null>(null);
let pointerId: number | null = null;
let startX = 0;
let moved = false;

const duration = computed(() => Number.isFinite(props.durationSec) ? Math.max(0, props.durationSec) : 0);
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const progress = computed(() => dragFrac.value ?? (duration.value ? clamp(props.positionSec / duration.value) : 0));
const displayTime = computed(() => dragFrac.value === null ? props.positionSec : dragFrac.value * duration.value);
const preview = computed(() => appStore.settings.moodProgressEnabled
  ? buildMoodProgressPreview(props.track, duration.value) : null);

const trackStyle = computed(() => {
  if (!preview.value) return {};
  const { primary, secondary, spans } = preview.value;
  const color = (mood: MoodDefinition) => appStore.effectiveDark ? mood.darkColor : mood.lightColor;
  const stops = [...spans].sort((a, b) => a.startFrac - b.startFrac).map(span =>
    `var(--idle) ${span.startFrac * 100}%, ${color(span.isPrimary ? primary : secondary)} ${span.peakFrac * 100}%, var(--idle) ${span.endFrac * 100}%`);
  return {
    clipPath: swellContour(spans),
    '--played': `linear-gradient(to right, ${color(secondary)}, ${color(primary)})`,
    '--unplayed': `linear-gradient(to right, ${stops.join(', ')})`,
  };
});

function spanAt(fraction: number) {
  return preview.value?.spans.find(s => fraction >= s.startFrac && fraction <= s.endFrac);
}

function fraction(clientX: number) {
  const rect = barRef.value!.getBoundingClientRect();
  return rect.width ? clamp((clientX - rect.left) / rect.width) : 0;
}

function startDrag(event: PointerEvent) {
  if (!duration.value || event.button !== 0 || pointerId !== null) return;
  pointerId = event.pointerId;
  startX = event.clientX;
  moved = false;
  barRef.value?.setPointerCapture(pointerId);
  dragFrac.value = hoverFrac.value = fraction(startX);
}

function move(event: PointerEvent) {
  if (!duration.value || (pointerId !== null && pointerId !== event.pointerId)) return;
  hoverFrac.value = fraction(event.clientX);
  if (pointerId !== null) {
    moved ||= Math.abs(event.clientX - startX) > 3;
    dragFrac.value = hoverFrac.value;
  }
}

function reset() {
  pointerId = null;
  dragFrac.value = hoverFrac.value = null;
}

function finish(event: PointerEvent) {
  if (pointerId !== event.pointerId) return;
  const f = fraction(event.clientX);
  // 点击高潮跳到起点，从高潮内开始拖动仍能精确定位。
  const tap = !moved && Math.abs(event.clientX - startX) <= 3;
  reset();
  if (duration.value) emit('seek', (tap ? spanAt(f)?.startSec : undefined) ?? f * duration.value);
}

function keyboardSeek(event: KeyboardEvent) {
  if (!duration.value || pointerId !== null) return;
  const targets: Record<string, number> = {
    ArrowLeft: props.positionSec - 5, ArrowRight: props.positionSec + 5,
    Home: 0, End: duration.value,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  emit('seek', Math.max(0, Math.min(duration.value, targets[event.key])));
}

watch(() => props.track?.id, reset);
</script>

<template>
  <div
    ref="barRef" class="mood-progress"
    :class="{ compact, dragging: dragFrac !== null, disabled: !duration, loading }"
    :style="{ '--progress': progress * 100 + '%' }"
    role="slider" aria-label="播放进度" :tabindex="duration ? 0 : -1"
    :aria-disabled="!duration" :aria-valuemin="0" :aria-valuemax="Math.round(duration)"
    :aria-valuenow="Math.round(displayTime)" :aria-valuetext="formatTime(displayTime)"
    @pointerdown="startDrag" @pointermove="move" @pointerup="finish"
    @pointercancel="reset" @lostpointercapture="reset"
    @pointerleave="pointerId === null && (hoverFrac = null)" @keydown="keyboardSeek"
  >
    <div
      v-if="hoverFrac !== null && duration" class="mood-tooltip"
      :style="{ left: `clamp(84px, ${hoverFrac * 100}%, 100% - 84px)` }"
    >
      {{ formatTime(hoverFrac * duration) }}
      <template v-if="preview">
        · {{ spanAt(hoverFrac) ? (spanAt(hoverFrac)?.isPrimary ? '主高潮' : '高潮') : preview.primary.label }}（占位）
      </template>
    </div>
    <div class="mood-track" :class="{ swell: preview }" :style="trackStyle" />
    <div v-if="duration" class="mood-thumb" />
  </div>
  <div v-if="!compact" class="times tabular">
    <span>{{ formatTime(displayTime) }}</span>
    <span>-{{ formatTime(Math.max(0, duration - displayTime)) }}</span>
  </div>
</template>

<style scoped>
.mood-progress {
  --thickness: 4px;
  --idle: color-mix(in srgb, var(--color-fg) 18%, transparent);
  --played: color-mix(in srgb, var(--color-fg) 92%, transparent);
  position: relative;
  height: 32px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
  user-select: none;
}
.compact { height: 24px; }
.disabled {
  --idle: color-mix(in srgb, var(--color-fg) 10%, transparent);
  cursor: default;
}
.mood-progress:not(.disabled):is(:hover, :focus-visible) { --thickness: 6px; }
.mood-progress.dragging:not(.disabled) { --thickness: 7px; }
.mood-track {
  position: relative;
  width: 100%;
  height: var(--thickness);
  border-radius: 99px;
  background: var(--unplayed, var(--idle));
  transition: height var(--motion-duration-fast) var(--motion-ease);
  overflow: hidden;
}
.mood-track.swell { height: calc(var(--thickness) + 6.4px); }
.mood-track::before, .loading .mood-track::after {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--played);
  clip-path: inset(0 calc(100% - var(--progress)) 0 0);
}
.loading .mood-track::after {
  background: linear-gradient(90deg, transparent 35%, var(--color-fg) 50%, transparent 65%);
  clip-path: none;
  opacity: .32;
  animation: waiting 1.4s linear infinite;
}
@keyframes waiting {
  from { transform: translateX(-70%); }
  to { transform: translateX(70%); }
}
.mood-thumb {
  position: absolute;
  left: clamp(2px, var(--progress), 100% - 2px);
  width: 4px;
  height: 20px;
  border-radius: 2px;
  background: var(--accent);
  transform: translateX(-50%);
  opacity: 0;
  transition:
    opacity var(--motion-duration-fast) var(--motion-ease),
    height var(--motion-duration-fast) var(--motion-ease);
  pointer-events: none;
}
.mood-progress:is(:hover, :focus-visible, .dragging) .mood-thumb { opacity: 1; }
.dragging .mood-thumb { height: 28px; }
.times {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--color-fg-muted);
}
.dragging + .times span:first-child { color: var(--color-fg); }
.mood-tooltip {
  position: absolute;
  bottom: calc(50% + 18px);
  transform: translateX(-50%);
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--color-fg);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-dropdown);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
</style>
