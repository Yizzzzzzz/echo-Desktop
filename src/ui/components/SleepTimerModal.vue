<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  SLEEP_TIMER_PRESET_MINUTES,
  createMinutesSleepTimer,
  createTracksSleepTimer,
} from '../../core';
import { appStore, getSleepTimerLabel, setSleepTimer } from '../state/appStore';
import Icons from './Icons.vue';

const customMinutes = ref(20);
const customTracks = ref(2);

const activeLabel = computed(() => getSleepTimerLabel());

function close(): void {
  appStore.sleepTimerModalOpen = false;
}

function startMinutes(minutes: number): void {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n < 1) return;
  setSleepTimer(createMinutesSleepTimer(n));
  close();
}

function startTracks(count: number): void {
  const n = Number(count);
  if (!Number.isFinite(n) || n < 1) return;
  setSleepTimer(createTracksSleepTimer(n));
  close();
}

function startEndOfQueue(): void {
  setSleepTimer({ kind: 'endOfQueue' });
  close();
}

function cancelTimer(): void {
  setSleepTimer(null);
  close();
}
</script>

<template>
  <Teleport to="body">
    <Transition name="motion-modal">
      <div
        v-if="appStore.sleepTimerModalOpen"
        class="modal-backdrop"
        @click.self="close"
      >
        <div
          class="modal-panel sleep-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sleep-timer-title"
        >
          <div class="modal-header">
            <h3 id="sleep-timer-title" class="modal-title">
              <Icons name="moon" :size="17" />
              睡眠定时
            </h3>
            <button type="button" class="btn-icon" aria-label="关闭" @click="close">
              <Icons name="x" :size="18" />
            </button>
          </div>

          <div class="modal-body sleep-body">
            <div v-if="appStore.sleepTimer" class="sleep-active-bar card-subtle">
              <div class="sleep-active-meta">
                <span class="sleep-active-label">当前定时</span>
                <strong class="sleep-active-value tabular">{{ activeLabel }}</strong>
              </div>
              <button type="button" class="btn btn-danger btn-sm" @click="cancelTimer">
                取消定时
              </button>
            </div>

            <div class="sleep-section">
              <div class="sleep-section-title">按时间暂停</div>
              <div class="sleep-presets">
                <button
                  v-for="min in SLEEP_TIMER_PRESET_MINUTES"
                  :key="min"
                  type="button"
                  class="btn btn-outline btn-sm"
                  @click="startMinutes(min)"
                >
                  {{ min }} 分钟
                </button>
              </div>
              <div class="sleep-custom-row">
                <label for="sleep-custom-min" class="sleep-custom-label">自定义分钟数</label>
                <input
                  id="sleep-custom-min"
                  v-model.number="customMinutes"
                  type="number"
                  min="1"
                  max="720"
                  class="input sleep-num-input tabular"
                  @keyup.enter="startMinutes(customMinutes)"
                />
                <button
                  type="button"
                  class="btn btn-tonal btn-sm"
                  @click="startMinutes(customMinutes)"
                >
                  {{ Math.max(1, Math.min(720, Math.round(customMinutes || 1))) }} 分钟后暂停
                </button>
              </div>
            </div>

            <div class="sleep-section">
              <div class="sleep-section-title">按曲目暂停</div>
              <div class="sleep-presets">
                <button type="button" class="btn btn-outline btn-sm" @click="startTracks(1)">
                  播完本首
                </button>
                <button type="button" class="btn btn-outline btn-sm" @click="startEndOfQueue">
                  播完当前队列
                </button>
              </div>
              <div class="sleep-custom-row">
                <label for="sleep-custom-tracks" class="sleep-custom-label">播完首数</label>
                <input
                  id="sleep-custom-tracks"
                  v-model.number="customTracks"
                  type="number"
                  min="1"
                  max="100"
                  class="input sleep-num-input tabular"
                  @keyup.enter="startTracks(customTracks)"
                />
                <button
                  type="button"
                  class="btn btn-tonal btn-sm"
                  @click="startTracks(customTracks)"
                >
                  播完 {{ Math.max(1, Math.min(100, Math.round(customTracks || 1))) }} 首后暂停
                </button>
              </div>
              <p class="sleep-hint">从当前歌曲算起。仅自然播放结束计数，手动切歌不计。</p>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" @click="close">关闭</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sleep-modal {
  width: min(440px, 94vw);
}

.modal-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.sleep-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sleep-active-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
}

.sleep-active-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sleep-active-label {
  font-size: 11.5px;
  color: var(--color-fg-muted);
}

.sleep-active-value {
  font-size: 15px;
  color: var(--accent);
}

.sleep-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sleep-section-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-fg-muted);
}

.sleep-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sleep-custom-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sleep-custom-label {
  font-size: 12.5px;
  color: var(--color-fg-muted);
}

.sleep-num-input {
  width: 78px;
  text-align: center;
}

.sleep-hint {
  margin: 0;
  font-size: 12px;
  color: var(--color-fg-subtle);
}
</style>
