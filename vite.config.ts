/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  // Compile interactive row tests with client render functions instead of SSR.
  test: { testTransformMode: { web: ['**/track-menu.test.ts', '**/review-fixes-pc0102b.test.ts'] } },
  base: './',
  plugins: [vue()],
  worker: { format: 'es' },
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
})
