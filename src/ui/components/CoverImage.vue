<script setup lang="ts">
import { ref, watch } from 'vue';
import Icons from './Icons.vue';

const props = withDefaults(
  defineProps<{
    src?: string;
    alt?: string;
    size?: number;
    radius?: number;
  }>(),
  {
    src: '',
    alt: '封面',
    size: 46,
    radius: 10,
  },
);

const failed = ref(false);

watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);
</script>

<template>
  <div
    class="cover-box"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: `${radius}px`,
    }"
  >
    <img
      v-if="src && !failed"
      :src="src"
      :alt="alt"
      loading="lazy"
      referrerpolicy="no-referrer"
      class="cover-img"
      @error="failed = true"
    />
    <div v-else class="cover-placeholder">
      <Icons name="library" :size="Math.max(16, Math.round(size * 0.42))" />
    </div>
  </div>
</template>

<style scoped>
.cover-box {
  position: relative;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--surface-mid);
  border: 1px solid var(--border);
}

.cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  background: linear-gradient(135deg, var(--surface-low), var(--surface-high));
}
</style>
