import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { download } from './http'
import { resolvePlayUrl } from './platforms'
import { recordPlay, store, toast } from './store'
import { message } from './utils'
import type { Song } from './types'

export function usePlayer(probe: () => Promise<number>) {
  const audio = ref<HTMLAudioElement>()
  const current = computed(() => store.queue.find(s => s.id === store.currentId))
  const playing = ref(false)
  const loading = ref(false)
  const elapsed = ref(0)
  const duration = ref(0)
  const source = ref('')
  const trackKey = ref(0)
  let lastVolume = 0.75
  let started = 0
  let lastSaved = 0
  let counted = false

  function account() {
    const now = performance.now()
    if (started) store.stats.seconds += Math.max(0, (now - started) / 1000)
    started = playing.value ? now : 0
    if (current.value?.platform === 'ximalaya' && elapsed.value > 0) {
      store.progress[current.value.id] = Math.floor(elapsed.value)
    }
    lastSaved = now
  }

  function stop() {
    playing.value = false
    account()
    trackKey.value++
    const el = audio.value
    if (el) {
      el.onplaying = el.onpause = el.onended = el.onerror = el.ontimeupdate = el.onwaiting = el.onloadedmetadata = null
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
    source.value = ''
    loading.value = false
    elapsed.value = duration.value = 0
  }

  async function play(song: Song, retry = false, skip?: string) {
    const resume = retry ? elapsed.value : 0
    stop()
    if (!retry) counted = false
    if (!store.queue.some(item => item.id === song.id)) store.queue.push(song)
    store.currentId = song.id
    const key = trackKey.value
    loading.value = true
    await nextTick()
    const el = audio.value
    if (!el || key !== trackKey.value) return
    let failed = false
    async function fail(error: unknown) {
      if (failed || key !== trackKey.value) return
      failed = true
      playing.value = false
      account()
      if (!retry) {
        loading.value = true
        toast('播放遇到问题，正在探测音源并重试一次')
        await probe()
        if (key === trackKey.value) await play(song, true, source.value)
      } else {
        stop()
        toast(message(error, '播放失败，请检查网络或换个音源'))
      }
    }
    try {
      const address = await resolvePlayUrl(song, skip)
      if (key !== trackKey.value) return
      source.value = address.sourceName
      el.volume = store.settings.volume
      el.onloadedmetadata = () => {
        duration.value = Number.isFinite(el.duration) ? el.duration : song.durationSec || 0
        const at = resume || (song.platform === 'ximalaya' ? store.progress[song.id] : 0)
        if (at > 0 && at < duration.value - 2) el.currentTime = at
      }
      el.ontimeupdate = () => {
        elapsed.value = el.currentTime
        if (performance.now() - lastSaved > 5000) account()
      }
      el.onplaying = () => {
        playing.value = true
        loading.value = false
        started ||= performance.now()
        if (!counted) {
          recordPlay(song)
          counted = true
        }
      }
      el.onpause = el.onwaiting = () => {
        playing.value = false
        account()
      }
      el.onended = () => {
        elapsed.value = 0
        delete store.progress[song.id]
        step(1, true)
      }
      el.onerror = () => fail(new Error(song.platform === 'bilibili'
        ? '哔哩哔哩直链可能限制了 Referer，暂时无法播放'
        : song.platform === 'youtube' ? 'YouTube 直链不可用，可能需要 PO Token 或签名'
        : '音频加载失败，请检查网络、账号权限或换个音源'))
      el.src = address.url
      await el.play()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      await fail(error)
    }
  }

  function step(delta: number, ended = false) {
    const size = store.queue.length
    if (!size) return toast('播放队列为空')
    const index = store.queue.findIndex(s => s.id === store.currentId)
    if (ended && store.settings.mode === '单曲' && current.value) return void play(current.value)
    if (store.settings.mode === '随机' && size > 1) delta = 1 + Math.floor(Math.random() * (size - 1))
    void play(store.queue[(index + delta + size) % size])
  }
  function toggle() {
    const el = audio.value
    if (loading.value) return stop()
    if (!current.value) return step(1)
    if (!el?.getAttribute('src')) return void play(current.value)
    if (el.paused) el.play().catch(() => toast('无法继续播放，请重新点播'))
    else el.pause()
  }
  function remove(song?: Song) {
    const active = current.value?.id === song?.id || !song
    if (active) stop()
    store.queue = song ? store.queue.filter(s => s.id !== song.id) : []
    if (active) store.currentId = store.queue[0]?.id || ''
  }
  function playAll(songs: Song[]) {
    if (!songs.length) return
    stop()
    store.queue = [...songs]
    store.currentId = ''
    void play(songs[0])
  }
  function seek(event: Event) {
    if (audio.value?.readyState) audio.value.currentTime = Number((event.target as HTMLInputElement).value)
  }
  function mode() {
    const modes = ['顺序', '随机', '单曲'] as const
    store.settings.mode = modes[(modes.indexOf(store.settings.mode) + 1) % modes.length]
    toast(store.settings.mode + '播放')
  }
  function mute() {
    if (store.settings.volume) {
      lastVolume = store.settings.volume
      store.settings.volume = 0
    } else store.settings.volume = lastVolume
  }
  async function save(song: Song) {
    if (song.platform === 'ximalaya') return toast('喜马拉雅仅支持在线播放')
    toast('正在准备下载…')
    try {
      const path = await download(song, await resolvePlayUrl(song))
      toast('已保存到 ' + path)
    } catch (error) { toast(message(error, '下载失败，请稍后重试')) }
  }
  watch(() => store.settings.volume, v => { if (audio.value) audio.value.volume = v })
  onMounted(() => window.addEventListener('pagehide', account))
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', account)
    stop()
  })
  return { audio, trackKey, current, playing, loading, elapsed, duration, source, play, step, toggle,
    remove, playAll, seek, mode, mute, save }
}
