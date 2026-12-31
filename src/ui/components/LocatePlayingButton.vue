<script setup lang="ts">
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
  bottom: calc(var(--dock-h) + 22px);
  z-index: 40;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--glass-surface-overlay);
  backdrop-filter: blur(var(--blur-overlay)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--blur-overlay)) saturate(var(--glass-saturate));
  color: var(--accent);
  border: 1px solid var(--glass-edge-strong);
  box-shadow: var(--shadow-dropdown);
  transition:
    transform var(--dur-fast) var(--ease-standard),
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.locate-fab:hover {
  transform: scale(1.06);
  background: var(--accent);
  color: var(--accent-contrast);
  border-color: transparent;
}

.locate-fab:active {
  transform: scale(0.95);
}

.fade-scale-enter-active,
.fade-scale-leave-active {
  transition: opacity var(--dur-fast) var(--ease-standard), transform var(--dur-fast) var(--ease-standard);
}

.fade-scale-enter-from,
.fade-scale-leave-to {
  opacity: 0;
  transform: scale(0.84);
}
</style>
