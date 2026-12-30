<script setup lang="ts">
/**
 * 情绪进度条与高潮标记占位组件
 * 对照安卓 MoodPalette / 0.4.18 高潮鼓起段与 iOS MoodProgressRendering：
 * - 未播高潮段微弱鼓起并显情绪色，已播段平顺着色
 * - 点击高潮标记直接跳转至该段高潮起点
 * - 悬停显示精确时间与情绪占位标签
 */
import { computed, ref } from 'vue';
import type { Track } from '../../core';
import { appStore } from '../state/appStore';
import { formatTime } from '../utils/format';
import { buildMoodProgressPreview } from '../utils/moodProgress';

const props = withDefaults(
  defineProps<{
    track?: Track;
    positionSec: number;
    durationSec: number;
    compact?: boolean;
    onDarkSurface?: boolean;
  }>(),
  {
    compact: false,
    onDarkSurface: false,
  },
);

const emit = defineEmits<{
  seek: [sec: number];
}>();

const barRef = ref<HTMLElement | null>(null);
const dragging = ref(false);
const hoverFrac = ref<number | null>(null);
const dragFrac = ref<number | null>(null);

const effectiveDark = computed(() => props.onDarkSurface || appStore.effectiveDark);

const progressFrac = computed(() => {
  if (dragFrac.value !== null) return dragFrac.value;
  if (!props.durationSec || props.durationSec <= 0) return 0;
  return Math.max(0, Math.min(1, props.positionSec / props.durationSec));
});

const moodPreview = computed(() => {
  if (!appStore.settings.moodProgressEnabled) return null;
  return buildMoodProgressPreview(props.track, props.durationSec);
});

const primaryColor = computed(() => {
  if (!moodPreview.value) return 'var(--accent)';
  return effectiveDark.value ? moodPreview.value.primary.darkColor : moodPreview.value.primary.lightColor;
});

const secondaryColor = computed(() => {
  if (!moodPreview.value) return 'var(--accent)';
  return effectiveDark.value ? moodPreview.value.secondary.darkColor : moodPreview.value.secondary.lightColor;
});

const hoveredSpan = computed(() => {
  if (hoverFrac.value === null || !moodPreview.value) return null;
  const f = hoverFrac.value;
  return moodPreview.value.spans.find((s) => f >= s.startFrac && f <= s.endFrac) ?? null;
});

function calcFrac(clientX: number): number {
  const el = barRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function onPointerDown(e: PointerEvent): void {
  if (!props.durationSec || props.durationSec <= 0) return;
  dragging.value = true;
  dragFrac.value = calcFrac(e.clientX);
  (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e: PointerEvent): void {
  const frac = calcFrac(e.clientX);
  hoverFrac.value = frac;
  if (dragging.value) {
    dragFrac.value = frac;
  }
}

function onPointerUp(e: PointerEvent): void {
  if (!dragging.value) return;
  const frac = calcFrac(e.clientX);
  dragging.value = false;
  dragFrac.value = null;
  if (props.durationSec > 0) {
    emit('seek', frac * props.durationSec);
  }
}

function onPointerLeave(): void {
  if (!dragging.value) hoverFrac.value = null;
}

function jumpToChorus(startSec: number, e: MouseEvent): void {
  e.stopPropagation();
  if (props.durationSec > 0) {
    emit('seek', startSec);
  }
}
</script>

<template>
  <div
    ref="barRef"
    class="mood-progress"
    :class="{ compact, 'on-dark': onDarkSurface, disabled: !durationSec }"
    role="slider"
    :aria-label="'播放进度'"
    :aria-valuemin="0"
    :aria-valuemax="Math.round(durationSec || 0)"
    :aria-valuenow="Math.round(positionSec || 0)"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointerleave="onPointerLeave"
  >
    <!-- 悬停提示 -->
    <div
      v-if="hoverFrac !== null && durationSec > 0"
      class="mood-tooltip"
      :style="{ left: `${Math.max(4, Math.min(96, hoverFrac * 100))}%` }"
    >
      <span>{{ formatTime(hoverFrac * durationSec) }}</span>
      <span v-if="hoveredSpan && moodPreview" class="mood-tooltip-tag">
        · {{ hoveredSpan.isPrimary ? '主高潮' : '高潮段' }}（{{ moodPreview.primary.label }}占位）
      </span>
      <span v-else-if="moodPreview" class="mood-tooltip-tag">
        · {{ moodPreview.primary.label }}（占位）
      </span>
    </div>

    <!-- 基础轨道 -->
    <div class="mood-track">
      <!-- 未播高潮鼓起段（情绪占位预览） -->
      <template v-if="moodPreview">
        <button
          v-for="(span, idx) in moodPreview.spans"
          :key="idx"
          type="button"
          class="chorus-swell"
          :class="{ primary: span.isPrimary }"
          :title="`${span.isPrimary ? '主高潮' : '高潮段'} ${formatTime(span.startSec)} - ${formatTime(span.endSec)}（占位逻辑，点击跳转）`"
          :style="{
            left: `${span.startFrac * 100}%`,
            width: `${(span.endFrac - span.startFrac) * 100}%`,
            background: span.isPrimary
              ? `linear-gradient(90deg, ${secondaryColor}, ${primaryColor})`
              : primaryColor,
          }"
          @pointerdown.stop
          @click="jumpToChorus(span.startSec, $event)"
        />
      </template>

      <!-- 已播放进度条 -->
      <div
        class="mood-fill"
        :style="{
          width: `${progressFrac * 100}%`,
          background: moodPreview
            ? `linear-gradient(90deg, ${secondaryColor}, ${primaryColor})`
            : 'var(--accent)',
        }"
      />

      <!-- 高潮起点小圆点标记 -->
      <template v-if="moodPreview">
        <span
          v-for="(span, idx) in moodPreview.spans"
          :key="`dot-${idx}`"
          class="chorus-dot"
          :class="{ primary: span.isPrimary }"
          :style="{
            left: `${span.startFrac * 100}%`,
            background: primaryColor,
          }"
        />
      </template>

      <!-- 拖拽圆点 -->
      <div
        v-if="durationSec > 0"
        class="mood-thumb"
        :style="{
          left: `${progressFrac * 100}%`,
          background: primaryColor,
        }"
      />
    </div>
  </div>
</template>

<style scoped>
.mood-progress {
  position: relative;
  width: 100%;
  height: 18px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}

.mood-progress.compact {
  height: 12px;
}

.mood-progress.disabled {
  cursor: default;
}

.mood-track {
  position: relative;
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: var(--surface-high);
  transition: height 0.14s ease;
}

.mood-progress.on-dark .mood-track {
  background: rgba(255, 255, 255, 0.22);
}

.mood-progress:hover .mood-track {
  height: 6px;
}

.mood-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  pointer-events: none;
}

.chorus-swell {
  position: absolute;
  bottom: 0;
  height: 8px;
  border-radius: 999px 999px 2px 2px;
  opacity: 0.42;
  transition: height 0.14s ease, opacity 0.14s ease;
  cursor: pointer;
}

.chorus-swell.primary {
  height: 10px;
  opacity: 0.56;
}

.mood-progress:hover .chorus-swell {
  opacity: 0.72;
}

.mood-progress:hover .chorus-swell.primary {
  height: 12px;
  opacity: 0.85;
}

.chorus-dot {
  position: absolute;
  top: 50%;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 0 1.5px var(--bg-elevated);
  pointer-events: none;
  opacity: 0.9;
}

.chorus-dot.primary {
  width: 7px;
  height: 7px;
}

.mood-thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  transform: translate(-50%, -50%) scale(0);
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.35);
  transition: transform 0.14s ease;
  pointer-events: none;
}

.mood-progress:hover .mood-thumb {
  transform: translate(-50%, -50%) scale(1);
}

.mood-tooltip {
  position: absolute;
  bottom: 18px;
  transform: translateX(-50%);
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-sm);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
  z-index: 10;
}

.mood-tooltip-tag {
  color: var(--text-secondary);
}
</style>
