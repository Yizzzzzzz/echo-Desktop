<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Icon } from './icons'
import { platformList, platforms, qrPlatforms, type Platform, type QrPlatform, type Song } from './types'
import { liked, notice, store, toast, toggleLike } from './store'
import { clock, dateKey, isHttp, message } from './utils'
import { search } from './platforms'
import { createQr, pollQr, type Session } from './qr'
import type { QrState } from './protocol'
import { makeScript, probeAll, restoreDefaults } from './lx'
import { usePlayer } from './player'
import { cookieHeader, parseCookieHeader } from './http'

type View = '首页' | '我的音乐' | '一起听' | '听歌统计' | '设置'
type Dialog = '新建歌单' | '重命名歌单' | '删除歌单' | '加入歌单' | '扫码登录' | 'YouTube Cookie' | '导入音源' | '删除音源'
const nav = { 首页: 'home', 我的音乐: 'library', 一起听: 'users', 听歌统计: 'chart', 设置: 'settings' }
const topNav: View[] = ['首页', '我的音乐']
const bottomNav: View[] = ['一起听', '听歌统计', '设置']
const view = ref<View>('首页')
const tab = ref('我喜欢')
const showLists = ref(true)
const drawer = ref(false)
const dialog = ref<Dialog>()
const draft = ref('')
const pending = ref<Song>()
const content = ref<HTMLElement>()
const searchBox = ref<HTMLInputElement>()
const searchArea = ref<HTMLElement>()
const playlist = computed(() => store.playlists.find(list => list.id === tab.value))
const songs = computed(() => playlist.value?.songs ?? (tab.value === '最近播放' ? store.recent : store.likes))
const logged = computed(() => Object.keys(store.accounts).length)
const { audio, trackKey, current, playing, loading, elapsed, duration, source, play, step, toggle, remove,
  playAll, seek, mode, mute, save } = usePlayer(probeAll)

const now = new Date()
const dateTitle = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
const greeting = now.getHours() < 6 ? '夜深了' : now.getHours() < 12 ? '上午好' : now.getHours() < 18 ? '下午好' : '晚上好'
const hot = ['周杰伦', '陈奕迅', '林俊杰', '邓紫棋', '孙燕姿', '五月天', '轻音乐', '睡前故事']
const marks: Record<Platform, string> = { kugou: 'K', kuwo: 'W', netease: 'disc', bilibili: 'bili', migu: 'M', qq: 'note', ximalaya: 'radio', youtube: 'video' }

function go(target: View, library?: string) {
  view.value = target
  if (library) tab.value = library
  drawer.value = panel.value = false
  content.value?.scrollTo({ top: 0 })
}
function show(name: Dialog, value = '') {
  draft.value = value
  dialog.value = name
}
function create(song?: Song) {
  pending.value = song
  show('新建歌单')
}
function add(song: Song) {
  pending.value = song
  if (!store.playlists.length) return create(song)
  show('加入歌单')
}
function insert(id: string) {
  const list = store.playlists.find(item => item.id === id)
  if (!list || !pending.value) return
  if (list.songs.some(s => s.id === pending.value?.id)) return toast('这首歌已经在歌单中')
  list.songs.push(pending.value)
  toast('已加入「' + list.name + '」')
  closeDialog()
}
function removeSong(s: Song) {
  if (playlist.value) playlist.value.songs = songs.value.filter(x => x.id !== s.id)
  else if (tab.value === '最近播放') store.recent = songs.value.filter(x => x.id !== s.id)
  else toggleLike(s)
}

const keyword = ref('')
const panel = ref(false)
const filter = ref<Platform | 'all'>('all')
const results = reactive<Partial<Record<Platform, Song[]>>>({})
const errors = reactive<Partial<Record<Platform, string>>>({})
const searching = ref<Platform[]>([])
const targets = computed<Platform[]>(() => filter.value === 'all' ? platformList : [filter.value])
const hits = computed(() => targets.value.flatMap(p => results[p] || []))
const failed = computed(() => targets.value.filter(p => errors[p]))
let generation = 0
let debounce: ReturnType<typeof setTimeout>
function runSearch(delay = 0) {
  const id = ++generation
  clearTimeout(debounce)
  panel.value = true
  drawer.value = false
  for (const p of platformList) { delete results[p]; delete errors[p] }
  const term = keyword.value.trim()
  searching.value = term ? [...targets.value] : []
  if (!term) return
  debounce = setTimeout(() => {
    for (const p of searching.value) {
      search(p, term).then(list => {
        if (id === generation) results[p] = list
      }).catch(error => {
        if (id === generation) errors[p] = message(error)
      }).finally(() => {
        if (id === generation) searching.value = searching.value.filter(v => v !== p)
      })
    }
  }, delay)
}
function focusSearch(p: Platform | 'all' = 'all', term = keyword.value) {
  filter.value = p
  keyword.value = term
  searchBox.value?.focus()
  runSearch()
}
function outside(e: Event) {
  if (!searchArea.value?.contains(e.target as Node)) panel.value = false
}
function keyboard(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (dialog.value) closeDialog()
    else if (drawer.value) drawer.value = false
    else { panel.value = false; searchBox.value?.blur() }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !dialog.value) {
    e.preventDefault()
    focusSearch(filter.value)
  }
}

const room = ref('')
const joinCode = ref('')
const server = ref(store.settings.server)
function saveServer() {
  if (!isHttp(server.value)) return toast('请输入有效的 HTTP 或 HTTPS 地址')
  store.settings.server = server.value.trim()
  toast('已保存服务器地址')
}
const weekly = computed(() => {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date()
    date.setDate(date.getDate() + i - 6)
    const key = dateKey(date)
    return { label: key.slice(5).replace('-', '/'), count: store.stats.daily[key] || 0 }
  })
  const max = Math.max(1, ...days.map(d => d.count))
  return days.map(d => ({ ...d, height: d.count / max * 100 }))
})
const ranked = computed(() => Object.values(store.stats.tracks).sort((a,b) => b.count - a.count).slice(0, 10))

const accounts: (QrPlatform | 'youtube')[] = [...qrPlatforms, 'youtube']
const platform = ref<QrPlatform>('qq')
const qrImage = ref('')
const qrState = ref<QrState | 'loading'>('loading')
const qrText = { loading: '正在获取二维码…', waiting: '等待扫码', scanned: '已扫码，等待确认',
  expired: '已过期，请手动刷新', success: '登录成功', failed: '登录失败，请手动刷新' }
const qrError = ref('')
let qrId = 0
let pollTimer: ReturnType<typeof setTimeout>
function closeDialog() {
  qrId++
  clearTimeout(pollTimer)
  dialog.value = undefined
  draft.value = ''
  pending.value = undefined
}
async function login(p: QrPlatform | 'youtube') {
  if (p === 'youtube') return show('YouTube Cookie')
  show('扫码登录')
  platform.value = p
  const id = ++qrId
  clearTimeout(pollTimer)
  qrImage.value = qrError.value = ''
  qrState.value = 'loading'
  async function tick(session: Session) {
    const result = await pollQr(platform.value, session)
    if (id !== qrId) return
    qrState.value = result.state
    if (result.state === 'waiting' || result.state === 'scanned') {
      pollTimer = setTimeout(() => tick(session), 2000)
    } else if (result.state === 'success' && result.cookie) {
      store.accounts[platform.value] = { cookie: result.cookie, nickname: result.nickname }
    } else if (result.state === 'failed') qrError.value = result.message || ''
  }
  try {
    const qr = await createQr(p)
    if (id !== qrId) return
    qrImage.value = qr.qrImage
    qrState.value = 'waiting'
    pollTimer = setTimeout(() => tick(qr.session), 1600)
  } catch (error) {
    if (id === qrId) { qrState.value = 'failed'; qrError.value = message(error) }
  }
}

const busy = ref('')
const sourceActions = ['恢复默认音源', '一键探测'] as const
const selected = ref<string[]>([])
const deletion = ref<string[]>([])
function deleteSources(ids: string[]) {
  deletion.value = [...ids]
  show('删除音源')
}
async function sources(action: '恢复默认音源' | '一键探测') {
  if (busy.value) return
  busy.value = action
  try {
    if (action === '恢复默认音源') {
      toast(await restoreDefaults())
      selected.value = []
    } else toast(`探测完成，${await probeAll()} 个音源初始化成功`)
  } catch (error) { toast(message(error)) }
  finally { busy.value = '' }
}
function submit() {
  const text = draft.value.trim()
  switch (dialog.value) {
    case '新建歌单':
    case '重命名歌单': {
      if (!text) return toast('请先填写歌单名')
      if (dialog.value === '重命名歌单' && playlist.value) playlist.value.name = text
      else {
        const id = crypto.randomUUID()
        store.playlists.unshift({ id, name: text, songs: pending.value ? [pending.value] : [] })
        showLists.value = true
        if (!pending.value) go('我的音乐', id)
        else toast('已新建歌单并加入歌曲')
      }
      break
    }
    case '删除歌单':
      store.playlists = store.playlists.filter(list => list.id !== tab.value)
      tab.value = '我喜欢'
      break
    case 'YouTube Cookie': {
      const cookie = cookieHeader(parseCookieHeader(text.replace(/^cookie:\s*/i, '')))
      if (!cookie) return toast('请粘贴有效的 Cookie 键值对')
      store.accounts.youtube = { cookie, nickname: 'Cookie 已保存' }
      break
    }
    case '导入音源':
      try { store.scripts.push(makeScript(text)) }
      catch (error) { return toast(message(error)) }
      toast('音源已导入，可进行探测')
      break
    case '删除音源':
      store.scripts = store.scripts.filter(s => !deletion.value.includes(s.id))
      selected.value = selected.value.filter(id => !deletion.value.includes(id))
      break
  }
  closeDialog()
}
watch(dialog, async value => {
  if (value) await nextTick()
  if (value) document.querySelector<HTMLElement>('.modal input,.modal textarea')?.focus()
})
onMounted(() => {
  document.addEventListener('pointerdown', outside)
  document.addEventListener('keydown', keyboard)
})
onBeforeUnmount(() => {
  clearTimeout(debounce)
  closeDialog()
  document.removeEventListener('pointerdown', outside)
  document.removeEventListener('keydown', keyboard)
})
</script>

<template>
  <div class="shell" :class="{ small: store.settings.collapsed }">
    <aside>
      <button class="brand" title="Echo 首页" @click="go('首页')">
        <span class="wave"><i v-for="n in 5" :key="n"></i></span><strong>Echo</strong>
      </button>
      <button v-for="n in topNav" :key="n" class="nav" :class="{ active: view === n }" :title="n" @click="go(n)">
        <Icon :name="nav[n]"/><span>{{ n }}</span>
      </button>
      <div class="divider"></div>
      <button class="nav group" title="歌单" @click="showLists = !showLists">
        <Icon name="list"/><span>歌单</span><Icon :name="showLists ? 'down' : 'arrow'" class="end"/>
      </button>
      <div v-if="showLists" class="side-lists">
        <button class="nav" title="新建歌单" @click="create()"><Icon name="plus"/><span>新建歌单</span></button>
        <button v-for="item in store.playlists" :key="item.id" class="nav" :title="item.name"
          :class="{ active: tab === item.id && view === '我的音乐' }" @click="go('我的音乐',item.id)">
          <Icon name="note"/><span>{{ item.name }}</span>
        </button>
      </div>
      <div class="spacer"></div>
      <button class="account" title="账号管理" @click="go('设置')">
        <b class="avatar"><Icon name="user"/></b>
        <span>我的账号<small>已登录 {{ logged }} 个平台</small></span><Icon class="end" name="arrow"/>
      </button>
      <button v-for="n in bottomNav" :key="n" class="nav" :class="{ active: view === n }" :title="n" @click="go(n)">
        <Icon :name="nav[n]"/><span>{{ n }}</span>
      </button>
      <button class="nav fold" :title="store.settings.collapsed ? '展开侧栏' : '收起侧栏'" @click="store.settings.collapsed = !store.settings.collapsed">
        <Icon :name="store.settings.collapsed ? 'expand' : 'collapse'"/><span>收起侧栏</span>
      </button>
    </aside>
    <header>
      <div ref="searchArea" class="search-area">
        <div class="search">
          <Icon name="search"/>
          <input ref="searchBox" v-model="keyword" placeholder="搜索歌曲、歌手、视频或声音" aria-label="搜索" @focus="panel = true"
            @input="runSearch(360)" @keydown.enter="runSearch()" @click="panel = true">
          <button v-if="keyword" title="清空搜索" @click="focusSearch(filter, '')"><Icon name="close"/></button>
          <kbd v-else>Ctrl K</kbd>
        </div>
        <section v-if="panel" class="results pop">
          <div class="tabs">
            <button v-for="p in platformList" :key="p" :class="{ chosen: filter === p }" @click="focusSearch(p)">{{ platforms[p] }}</button>
            <button :class="{ chosen: filter === 'all' }" @click="focusSearch('all')">全部</button>
          </div>
          <div v-if="!keyword.trim()" class="suggest"><h3>热门搜索</h3>
            <button v-for="term in hot" :key="term" class="chip" @click="focusSearch(filter, term)">{{ term }}</button>
          </div>
          <template v-else>
            <p v-if="searching.length" class="status">正在搜索 {{ searching.map(p => platforms[p]).join('、') }}…</p>
            <p v-for="p in failed" :key="p" class="status warning">{{ platforms[p] }} · {{ errors[p] }}</p>
            <p v-if="!hits.length && !searching.length" class="empty">{{ failed.length === targets.length ? '搜索失败，请稍后重试' : '没有找到结果，试试其他关键词' }}</p>
            <div v-for="s in hits" :key="s.id" class="song">
              <button class="song-info" @click="play(s); panel = false">
                <span class="cover"><Icon name="note"/><img v-if="s.cover" :src="s.cover" loading="lazy" alt="" @error="($event.target as HTMLImageElement).hidden = true"></span>
                <span>{{ s.title }}<small>{{ s.artist }}</small></span>
              </button>
              <small>{{ platforms[s.platform] }}</small>
              <button title="播放" @click="play(s); panel = false"><Icon name="play"/></button>
              <button title="喜欢" :class="{ liked: liked(s) }" @click="toggleLike(s)"><Icon name="heart" :solid="liked(s)"/></button>
              <button title="加入歌单" @click="add(s)"><Icon name="plus"/></button>
              <button v-if="s.platform !== 'ximalaya'" title="下载" @click="save(s)"><Icon name="download"/></button>
            </div>
          </template>
        </section>
      </div>
      <span class="date"><Icon name="calendar"/>{{ dateTitle }}</span>
    </header>
    <main ref="content">
      <div v-if="view === '首页'" class="home">
        <h1>{{ greeting }}，今天听点什么？</h1>
        <div class="features">
          <button class="feature recent" @click="go('我的音乐','最近播放')">
            <strong>最近播放</strong><span>{{ store.recent.length }} 首歌曲</span>
            <b><Icon name="play" solid/></b><i class="vinyl"></i>
          </button>
          <button class="feature likes" @click="go('我的音乐','我喜欢')">
            <strong>我喜欢</strong><span>{{ store.likes.length }} 首歌曲</span>
            <b><Icon name="heart"/></b><i class="big-heart"><Icon name="heart" solid/></i>
          </button>
          <button class="feature collections" @click="store.playlists.length ? go('我的音乐',store.playlists[0].id) : create()">
            <strong>我的歌单</strong><span>{{ store.playlists.length }} 个歌单</span>
            <b><Icon :name="store.playlists.length ? 'arrow' : 'plus'"/></b><i class="folder"><Icon name="note"/></i>
          </button>
        </div>
        <div v-if="store.recent.length" class="recent-strip">
          <button v-for="s in store.recent.slice(0,3)" :key="s.id" class="song-info" @click="play(s)">
            <span class="cover"><Icon name="note"/><img v-if="s.cover" :src="s.cover" alt="" @error="($event.target as HTMLImageElement).hidden = true"></span>
            <span>{{ s.title }}<small>{{ s.artist }}</small></span>
          </button>
        </div>
        <h2>音乐平台</h2>
        <div class="platforms">
          <button v-for="p in platformList" :key="p" class="platform" @click="focusSearch(p)">
            <span class="mark" :class="p"><template v-if="marks[p].length === 1">{{ marks[p] }}</template><Icon v-else :name="marks[p]"/></span>
            {{ platforms[p] }}<Icon name="arrow" class="end"/>
          </button>
        </div>
        <h2><Icon name="fire"/>热门搜索</h2>
        <button v-for="term in hot" :key="term" class="chip" @click="focusSearch('all',term)">{{ term }}</button>
      </div>

      <template v-else-if="view === '我的音乐'">
        <h1>我的音乐</h1>
        <div class="tabs">
          <button v-for="name in ['我喜欢','最近播放']" :key="name" :class="{chosen: tab === name}" @click="tab = name">{{ name }}</button>
          <button v-for="list in store.playlists" :key="list.id" :class="{chosen: tab === list.id}" @click="tab = list.id">{{ list.name }}</button>
          <button title="新建歌单" @click="create()"><Icon name="plus"/></button>
        </div>
        <div class="line heading">
          <h2>{{ playlist?.name || tab }} <small>{{ songs.length }} 首</small></h2>
          <button class="primary" :disabled="!songs.length" @click="playAll(songs)"><Icon name="play" solid/>播放全部</button>
          <template v-if="playlist">
            <button class="btn" @click="show('重命名歌单',playlist.name)">重命名</button>
            <button class="btn danger" @click="show('删除歌单')">删除歌单</button>
          </template>
        </div>
        <div v-if="!songs.length" class="empty"><Icon name="headphones"/><p>这里还没有歌曲</p>
          <button class="btn" @click="focusSearch()">去搜索</button>
        </div>
        <div v-for="(s,i) in songs" :key="s.id" class="song" :class="{selected: current?.id === s.id}">
          <small class="number">{{ i + 1 }}</small>
          <button class="song-info" @click="play(s)">
            <span class="cover"><Icon name="note"/><img v-if="s.cover" :src="s.cover" alt="" @error="($event.target as HTMLImageElement).hidden = true"></span>
            <span>{{ s.title }}<small>{{ s.artist }}</small></span>
          </button>
          <small>{{ platforms[s.platform] }}</small><small>{{ clock(s.durationSec) }}</small>
          <button title="播放" @click="play(s)"><Icon name="play"/></button>
          <button v-if="tab !== '我喜欢'" title="喜欢" :class="{liked: liked(s)}" @click="toggleLike(s)"><Icon name="heart" :solid="liked(s)"/></button>
          <button title="加入歌单" @click="add(s)"><Icon name="plus"/></button>
          <button v-if="s.platform !== 'ximalaya'" title="下载" @click="save(s)"><Icon name="download"/></button>
          <button title="移除" @click="removeSong(s)"><Icon name="close"/></button>
        </div>
      </template>

      <template v-else-if="view === '一起听'">
        <h1>一起听</h1>
        <div class="card">
          <h3>本地房间</h3>
          <p>同步协议待接入。房间码和成员仅在本机展示，其他设备暂时无法加入或同步播放。</p>
          <div v-if="!room" class="line">
            <button class="primary" @click="room = String(Math.floor(Math.random()*900000+100000))">创建房间</button>
            <input v-model.trim="joinCode" placeholder="输入房间码" maxlength="20">
            <button class="btn" :disabled="!joinCode" @click="room = joinCode">加入房间</button>
          </div>
          <div v-else class="line"><strong>房间码 {{ room }}</strong><button class="btn" @click="room = ''">离开房间</button></div>
        </div>
        <div class="card">
          <h3>房间成员</h3><p>{{ room ? '我 · 本机' : '尚未加入房间' }}</p>
          <h3>当前歌曲</h3><p>{{ current ? current.title + ' · ' + current.artist : '暂无歌曲' }}</p>
        </div>
        <div class="card"><h3>服务器地址</h3>
          <div class="line"><input v-model="server" class="grow" type="url"><button class="btn" @click="saveServer">保存地址</button></div>
        </div>
      </template>

      <template v-else-if="view === '听歌统计'">
        <h1>听歌统计</h1>
        <div class="metrics">
          <div v-for="(value,name) in {总播放次数:store.stats.plays,听歌分钟:Math.floor(store.stats.seconds/60),喜欢歌曲:store.likes.length,本地歌单:store.playlists.length}" :key="name" class="card">
            <small>{{ name }}</small><strong>{{ value }}</strong>
          </div>
        </div>
        <div class="card"><h3>近 7 天播放次数</h3>
          <div class="chart">
            <div v-for="d in weekly" :key="d.label"><small>{{ d.count }}</small><i :style="{ height: d.height + '%' }"></i><span>{{ d.label }}</span></div>
          </div>
        </div>
        <h2>最常听</h2>
        <p v-if="!ranked.length">播放歌曲后，常听列表会出现在这里。</p>
        <div v-for="({ song, count },index) in ranked" :key="song.id" class="song">
          <small>{{ index+1 }}</small><button class="song-info" @click="play(song)"><Icon name="play"/><span>{{ song.title }}<small>{{ song.artist }}</small></span></button>
          <small>{{ count }} 次</small>
        </div>
      </template>

      <template v-else>
        <h1>设置</h1>
        <h2>账号与扫码登录</h2>
        <div class="accounts">
          <div v-for="p in accounts" :key="p" class="card line">
            <span class="mark" :class="p"><template v-if="marks[p].length === 1">{{ marks[p] }}</template><Icon v-else :name="marks[p]"/></span>
            <span class="grow cut">{{ platforms[p] }}<small>{{ store.accounts[p]?.nickname || (store.accounts[p] ? '已登录' : '未登录') }}</small></span>
            <button v-if="store.accounts[p]" class="btn" @click="delete store.accounts[p]">退出</button>
            <button v-else class="btn" @click="login(p)">{{ p === 'youtube' ? '粘贴 Cookie' : '扫码登录' }}</button>
          </div>
        </div>
        <p>登录凭据以明文保存在本机，请勿在共用设备上登录。</p>
        <h2>自定义音源</h2>
        <div class="card">
          <div class="line actions">
            <button class="primary" @click="show('导入音源')"><Icon name="plus"/>粘贴导入</button>
            <button v-for="action in sourceActions" :key="action" class="btn" :disabled="!!busy" @click="sources(action)">
              {{ action }}{{ busy === action ? '中…' : '' }}
            </button>
            <button v-if="selected.length" class="btn danger" @click="deleteSources(selected)">删除所选 ({{ selected.length }})</button>
          </div>
          <p>仅导入可信脚本。探测会运行全部脚本，自动启用声明了平台的音源并关闭失败项。初始化成功不保证歌曲可播。</p>
          <p v-if="!store.scripts.length">暂无音源。酷我和咪咕需要先恢复默认音源或导入脚本。</p>
          <div v-for="s in store.scripts" :key="s.id" class="line script">
            <input v-model="selected" type="checkbox" :value="s.id" :aria-label="'选择' + s.name">
            <span class="grow cut">{{ s.name }}<small :title="s.probe?.message">{{ s.origin === 'default' ? '默认' : '导入' }} · {{ s.probe ? (s.probe.ok ? '已声明 ' : '失败 · ') + s.probe.message : '未探测' }}</small></span>
            <button role="switch" :aria-checked="s.enabled" class="switch" :class="{on:s.enabled}" :title="s.enabled ? '停用' : '启用'" @click="s.enabled = !s.enabled"></button>
            <button title="删除" @click="deleteSources([s.id])"><Icon name="trash"/></button>
          </div>
        </div>
        <h2>播放与下载</h2>
        <div class="card"><label>优先音质
          <select v-model="store.settings.quality"><option value="128k">标准 128k</option><option value="320k">高品质 320k</option><option value="flac">无损 FLAC</option></select>
        </label>
          <p>实际音质由平台和账号权限决定。文件保存至系统下载目录下的 Echo 文件夹。喜马拉雅仅在线播放，只记录进度，不下载或缓存音频。</p>
        </div>
        <h2>关于</h2>
        <div class="card"><strong>Echo PC · 0.1.0</strong><p>Echo 移动端的原创桌面版本。歌单、账号、音源和听歌数据均保存在本机。</p></div>
      </template>
    </main>
    <div v-if="drawer" class="shade drawer-shade" @click.self="drawer = false">
      <section class="drawer pop">
        <div class="line"><h3 class="grow">播放队列 · {{ store.queue.length }}</h3>
          <button :disabled="!store.queue.length" @click="remove()">清空</button>
          <button title="关闭" @click="drawer = false"><Icon name="close"/></button>
        </div>
        <p v-if="!store.queue.length" class="empty">播放队列为空</p>
        <div v-for="s in store.queue" :key="s.id" class="song" :class="{selected: s.id === current?.id}">
          <button class="song-info" @click="play(s)"><Icon :name="s.id === current?.id ? 'radio' : 'play'"/><span>{{ s.title }}<small>{{ s.artist }}</small></span></button>
          <button title="移除" @click="remove(s)"><Icon name="close"/></button>
        </div>
      </section>
    </div>
    <footer>
      <audio :key="trackKey" ref="audio" preload="none"></audio>
      <div class="now">
        <span class="cover"><Icon name="note"/><img v-if="current?.cover" :key="current.id" :src="current.cover" alt="" @error="($event.target as HTMLImageElement).hidden = true"></span>
        <span class="cut" :title="current?.title">{{ current?.title || '暂无播放' }}<small>{{ loading ? '正在加载…' : current?.artist || '选择一首歌开始播放' }}</small></span>
        <button title="喜欢" :disabled="!current" :class="{liked: current && liked(current)}" @click="current && toggleLike(current)"><Icon name="heart" :solid="!!current && liked(current)"/></button>
        <span :title="current?.platform === 'ximalaya' ? '喜马拉雅不支持下载' : '下载'">
          <button :disabled="!current || current.platform === 'ximalaya'" @click="current && save(current)"><Icon name="download"/></button>
        </span>
      </div>
      <div class="player" :title="source">
        <div class="transport">
          <button title="上一首" @click="step(-1)"><Icon name="prev" solid/></button>
          <button class="round" :title="loading ? '取消加载' : playing ? '暂停' : '播放'" @click="toggle"><Icon :name="loading ? 'close' : playing ? 'pause' : 'play'" solid/></button>
          <button title="下一首" @click="step(1)"><Icon name="next" solid/></button>
        </div>
        <div class="progress"><small>{{ clock(elapsed) }}</small>
          <input type="range" aria-label="播放进度" :value="elapsed" :max="duration || 1" step="0.1" :disabled="!duration" @input="seek"
            :style="{ '--amount': (duration ? elapsed / duration * 100 : 0) + '%' }">
          <small>{{ clock(duration || current?.durationSec) }}</small>
        </div>
      </div>
      <div class="tools">
        <button :title="store.settings.mode + '播放'" @click="mode"><Icon :name="store.settings.mode"/></button>
        <button title="静音切换" @click="mute"><Icon :name="store.settings.volume ? 'volume' : 'mute'"/></button>
        <input v-model.number="store.settings.volume" aria-label="音量" type="range" max="1" step=".01" :style="{ '--amount': store.settings.volume * 100 + '%' }">
        <button title="播放队列" :class="{selected: drawer}" @click="drawer = !drawer"><Icon name="list"/>{{ store.queue.length }}</button>
      </div>
    </footer>
    <div v-if="dialog" class="shade" @click.self="closeDialog">
      <form class="modal pop" role="dialog" aria-modal="true" @submit.prevent="submit">
        <div class="line"><h3 class="grow">{{ dialog === '扫码登录' ? platforms[platform] + '扫码登录' : dialog }}</h3>
          <button type="button" title="关闭" @click="closeDialog"><Icon name="close"/></button>
        </div>
        <div v-if="dialog === '扫码登录'" class="qr">
          <img v-if="qrImage" :src="qrImage" alt="登录二维码" :class="{ expired: qrState === 'expired' }">
          <p>{{ qrText[qrState] }}</p><p v-if="qrError" class="warning">{{ qrError }}</p>
          <button v-if="qrState !== 'success'" type="button" class="btn" :disabled="qrState === 'loading'" @click="login(platform)"><Icon name="refresh"/>刷新二维码</button>
          <button v-else class="primary">完成</button>
        </div>
        <div v-else-if="dialog === '加入歌单'">
          <button type="button" class="nav" @click="create(pending)"><Icon name="plus"/>新建歌单</button>
          <button v-for="item in store.playlists" :key="item.id" type="button" class="nav" @click="insert(item.id)"><Icon name="list"/>{{ item.name }}</button>
        </div>
        <template v-else>
          <p v-if="dialog === '删除歌单'">确认删除「{{ playlist?.name }}」及其歌曲列表？</p>
          <p v-else-if="dialog === '删除音源'">确认删除所选的 {{ deletion.length }} 个音源？</p>
          <template v-else-if="dialog === 'YouTube Cookie' || dialog === '导入音源'">
            <p>{{ dialog === '导入音源' ? '脚本可以发起网络请求，请仅导入可信来源。' : 'Cookie 将以明文保存在本机。保存后不会自动验证有效性。' }}</p>
            <textarea v-model="draft" :placeholder="dialog === '导入音源' ? '粘贴完整 LX 脚本' : '粘贴 Cookie 请求头内容'" spellcheck="false"></textarea>
          </template>
          <input v-else v-model="draft" maxlength="48" placeholder="输入歌单名">
          <div class="line confirm"><button class="btn" type="button" @click="closeDialog">取消</button><button class="primary">确定</button></div>
        </template>
      </form>
    </div>
    <div v-if="notice" role="status" class="toast">{{ notice }}</div>
  </div>
</template>
