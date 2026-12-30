<script setup lang="ts">
/**
 * 定位当前播放圆形按钮（对照 iOS PlayingSongLocator.swift）
 * 当正在播放的歌曲位于当前列表时悬浮在右下角，点击平滑滚动并高亮对应曲目行。
 */
import Icons from './Icons.vue';

defineProps<{
  visible: boolean;
  label?: string;
}>();

const emit = defineEmits<{
  locate: [];
}>();
</script>

<template>
  <Transition name="fade-scale">
    <button
      v-if="visible"
      type="button"
      class="locate-fab"
      :title="label || '定位到正在播放的歌曲'"
      :aria-label="label || '定位到正在播放的歌曲'"
      @click="emit('locate')"
    >
      <Icons name="locate" :size="20" />
    </button>
  </Transition>
</template>

<style scoped>
.locate-fab {
  position: fixed;
  right: 28px;
  bottom: calc(var(--playerbar-height) + 22px);
  z-index: 40;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-elevated);
  color: var(--accent);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-md);
  transition: transform 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.locate-fab:hover {
  transform: scale(1.06);
  background: var(--accent);
  color: var(--accent-contrast);
  border-color: transparent;
}

.locate-fab:active {
  transform: scale(0.96);
}

.fade-scale-enter-active,
.fade-scale-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.fade-scale-enter-from,
.fade-scale-leave-to {
  opacity: 0;
  transform: scale(0.84);
}
</style>
