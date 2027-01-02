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
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--color-card);
  color: var(--accent);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-dropdown);
  transition:
    background-color var(--dur-fast) var(--ease-standard),
    color var(--dur-fast) var(--ease-standard);
}

.locate-fab:hover {
  background: var(--accent);
  color: var(--accent-contrast);
  border-color: transparent;
}

.fade-scale-enter-active {
  transition:
    opacity var(--motion-duration-fast) var(--motion-ease),
    transform var(--motion-duration-fast) var(--motion-ease);
}

.fade-scale-leave-active {
  transition:
    opacity var(--motion-duration-fast) var(--motion-ease-exit),
    transform var(--motion-duration-fast) var(--motion-ease-exit);
}

.fade-scale-enter-from,
.fade-scale-leave-to {
  opacity: 0;
  transform: scale(0.9);
}
</style>
