import { afterEach, expect, test, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import WindowControls from '../src/ui/components/WindowControls.vue'

// Vitest compiles Vue for SSR in Node. Run the client hooks with fake Tauri and DOM events.
const hooks = vi.hoisted(() => ({ mount: vi.fn(), unmount: vi.fn() }))
vi.mock('vue', async importOriginal => ({
  ...await importOriginal<typeof import('vue')>(),
  onMounted: (fn: () => void) => { hooks.mount = vi.fn(fn) },
  onBeforeUnmount: (fn: () => void) => { hooks.unmount = vi.fn(fn) }
}))

afterEach(() => vi.unstubAllGlobals())

test('window controls stay hidden in browser preview', async () => {
  expect(await renderToString(createSSRApp(WindowControls))).not.toContain('window-controls')
  hooks.mount()
  hooks.unmount()
})

test('window controls exclude drag, coalesce resize, resync on title bar double-click and cancel on unmount', async () => {
  const invoke = vi.fn().mockResolvedValue(false)
  const requestAnimationFrame = vi.fn((_callback: FrameRequestCallback) => 0)
  const cancelAnimationFrame = vi.fn()
  const win = Object.assign(new EventTarget(), {
    requestAnimationFrame, cancelAnimationFrame,
    __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } }, invoke }
  })
  class TitleBar extends EventTarget {
    region = 'false'
    closest() { return this }
    getAttribute() { return this.region }
    doubleClick() { this.dispatchEvent(Object.assign(new Event('mouseup'), { button: 0, detail: 2 })) }
  }
  const titleBar = new TitleBar()
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('window', win)
  vi.stubGlobal('Element', TitleBar)
  vi.stubGlobal('document', titleBar)
  const html = await renderToString(createSSRApp(WindowControls))
  expect(html).toContain('data-tauri-drag-region="false"')
  hooks.mount()
  expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['plugin:window|is_maximized', { label: 'main' }])

  for (let i = 0; i < 10; i++) win.dispatchEvent(new Event('resize'))
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledTimes(1)
  requestAnimationFrame.mock.calls[0][0](0)
  expect(invoke).toHaveBeenCalledTimes(2)

  titleBar.doubleClick()
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
  titleBar.region = ''
  titleBar.doubleClick()
  requestAnimationFrame.mock.calls[1][0](16)
  expect(invoke).toHaveBeenCalledTimes(3)

  win.dispatchEvent(new Event('resize'))
  hooks.unmount()
  expect(cancelAnimationFrame).toHaveBeenCalledWith(0)
  win.dispatchEvent(new Event('resize'))
  titleBar.doubleClick()
  expect(requestAnimationFrame).toHaveBeenCalledTimes(3)
})
