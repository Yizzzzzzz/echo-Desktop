import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  EchoPlayer,
  addBlockedArtist,
  addBlockedTrack,
  advanceSleepTimerOnNaturalEnd,
  availableLyricModes,
  buildLocalLibraryItem,
  clampLyricOffset,
  createMinutesSleepTimer,
  createTracksSleepTimer,
  fetchLyrics,
  filterBlockedTracks,
  formatLyricOffset,
  formatPlaybackRate,
  formatSleepTimerLabel,
  getTrackLyricOffset,
  groupLocalByAlbum,
  groupLocalByArtist,
  importBrowserAudioFiles,
  insertTrackNext,
  isDuplicateLocalItem,
  isSleepTimerExpired,
  isTrackBlockedInState,
  listManualSourceOptions,
  mergeLyricTracks,
  normalizePlaybackRate,
  parseAudioMetadataBytes,
  parseDualLRC,
  removeBlockedArtist,
  removeBlockedTrack,
  reorderQueue,
  resolveEffectiveLyricMode,
  setTrackLyricOffset,
  shuffleTracks,
  sleepTimerFadeMultiplier,
  sleepTimerRemainingSec,
  splitArtistNames,
  supportedQualitiesForTrack,
  syncBrowserMediaSession,
  type BlocklistState,
  type Track,
} from '../src/core';
import { appStore } from '../src/ui/state/appStore';
import { dispatchGlobalShortcut } from '../src/ui/utils/globalShortcuts';

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    platform: 'netease',
    platformId: id,
    title: `Track ${id}`,
    artist: `Artist ${id}`,
    album: `Album ${id}`,
    durationSec: 200,
    ...overrides,
  };
}

class FakeAudio {
  static instances: FakeAudio[] = [];
  src = '';
  volume = 1;
  muted = false;
  paused = true;
  seeking = false;
  readyState = 4;
  currentTime = 0;
  duration = 200;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch = false;
  webkitPreservesPitch = false;
  preload = '';
  error: unknown = null;
  ondurationchange: (() => void) | null = null;
  onloadedmetadata: (() => void) | null = null;
  onvolumechange: (() => void) | null = null;
  onseeking: (() => void) | null = null;
  onseeked: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  onplaying: (() => void) | null = null;
  onwaiting: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor() {
    FakeAudio.instances.push(this);
  }
  load() {}
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  pause() {
    this.paused = true;
    this.onpause?.();
  }
  async play() {
    this.paused = false;
    this.onloadedmetadata?.();
    this.onplaying?.();
  }
}

describe('Batch 2 (A-I) Desktop Feature Suite', () => {
  const originalAudio = globalThis.Audio;

  beforeEach(() => {
    FakeAudio.instances = [];
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    });
  });

  afterEach(() => {
    globalThis.Audio = originalAudio;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /* ==================== A. 睡眠定时 ==================== */
  describe('A. 睡眠定时 (Sleep Timer)', () => {
    it('formats deadline, tracks, and endOfQueue timers accurately', () => {
      const now = 1_700_000_000_000;
      const timer15 = createMinutesSleepTimer(15, now);
      expect(sleepTimerRemainingSec(timer15, now)).toBe(900);
      expect(formatSleepTimerLabel(timer15, now)).toBe('15:00');
      expect(isSleepTimerExpired(timer15, now + 899_999)).toBe(false);
      expect(isSleepTimerExpired(timer15, now + 900_000)).toBe(true);

      // 5s fade-out curve
      expect(sleepTimerFadeMultiplier(timer15, now)).toBe(1);
      expect(sleepTimerFadeMultiplier(timer15, now + 897_500)).toBeCloseTo(0.5, 2);
      expect(sleepTimerFadeMultiplier(timer15, now + 900_000)).toBe(0);

      // Clamping out-of-range minutes
      const clampedHigh = createMinutesSleepTimer(9999, now);
      expect(sleepTimerRemainingSec(clampedHigh, now)).toBe(720 * 60);
      expect(formatSleepTimerLabel(clampedHigh, now)).toBe('12:00:00');

      expect(formatSleepTimerLabel(createTracksSleepTimer(1))).toBe('播完本首');
      expect(formatSleepTimerLabel(createTracksSleepTimer(4))).toBe('剩 4 首');
      expect(formatSleepTimerLabel({ kind: 'endOfQueue' })).toBe('播完列表');
    });

    it('decrements track count on natural end and pauses at final track or endOfQueue', () => {
      const step1 = advanceSleepTimerOnNaturalEnd(createTracksSleepTimer(3), true);
      expect(step1.shouldPause).toBe(false);
      expect(step1.nextTimer).toEqual({ kind: 'tracks', remaining: 2 });

      const last = advanceSleepTimerOnNaturalEnd(createTracksSleepTimer(1), true);
      expect(last.shouldPause).toBe(true);
      expect(last.nextTimer).toBeNull();

      const midQueue = advanceSleepTimerOnNaturalEnd({ kind: 'endOfQueue' }, true);
      expect(midQueue.shouldPause).toBe(false);
      const endQueue = advanceSleepTimerOnNaturalEnd({ kind: 'endOfQueue' }, false);
      expect(endQueue.shouldPause).toBe(true);
      expect(endQueue.nextTimer).toBeNull();
    });

    it('stops EchoPlayer auto-advance when onBeforeNaturalAdvance returns true', async () => {
      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p = new EchoPlayer();
      const tracks = ['s1', 's2'].map((id) =>
        makeTrack(id, { platform: 'local', raw: { localObjectUrl: `blob:${id}` } }),
      );
      let timer = createTracksSleepTimer(1) as ReturnType<typeof createTracksSleepTimer> | null;
      p.onBeforeNaturalAdvance = (hasAfter) => {
        const dec = advanceSleepTimerOnNaturalEnd(timer, hasAfter);
        timer = dec.nextTimer as typeof timer;
        return dec.shouldPause;
      };
      await p.playTracks(tracks, 0);
      expect(p.state.current?.id).toBe('s1');
      const audio = FakeAudio.instances.at(-1)!;
      audio.onended?.();
      await Promise.resolve();
      expect(p.state.current?.id).toBe('s1');
      expect(p.state.playing).toBe(false);
      expect(timer).toBeNull();
    });
  });

  /* ==================== B. 倍速 ==================== */
  describe('B. 倍速 (Playback Speed + Pitch Preservation + Persistence)', () => {
    it('normalizes and formats playback rate presets cleanly', () => {
      expect(normalizePlaybackRate(0.2)).toBe(0.5);
      expect(normalizePlaybackRate(3.5)).toBe(2);
      expect(normalizePlaybackRate(NaN)).toBe(1);
      expect(normalizePlaybackRate(1.25)).toBe(1.25);
      expect(formatPlaybackRate(1)).toBe('1.0x');
      expect(formatPlaybackRate(1.5)).toBe('1.5x');
      expect(formatPlaybackRate(1.25)).toBe('1.25x');
    });

    it('applies playbackRate + preservesPitch on audio element and persists across instances', async () => {
      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p1 = new EchoPlayer();
      p1.setPlaybackRate(1.5);
      expect(p1.state.playbackRate).toBe(1.5);

      const t = makeTrack('local_speed', {
        platform: 'local',
        raw: { localObjectUrl: 'blob:speed-test' },
      });
      await p1.playTracks([t], 0);
      const audio = FakeAudio.instances.at(-1)!;
      expect(audio.playbackRate).toBe(1.5);
      expect(audio.defaultPlaybackRate).toBe(1.5);
      expect(audio.preservesPitch).toBe(true);

      p1.setPlaybackRate(0.75);
      expect(audio.playbackRate).toBe(0.75);
      expect(audio.preservesPitch).toBe(true);

      // Fresh player restores persisted rate
      const p2 = new EchoPlayer();
      expect(p2.state.playbackRate).toBe(0.75);
    });
  });

  /* ==================== C. 下一首播放 + 队列拖动排序 ==================== */
  describe('C. 下一首播放与队列拖动排序 (Play Next & Queue Reorder)', () => {
    it('inserts new track after current and moves existing track cleanly', () => {
      const a = makeTrack('a');
      const b = makeTrack('b');
      const c = makeTrack('c');
      const d = makeTrack('d');

      const ins = insertTrackNext([a, b, c], 0, d);
      expect(ins.status).toBe('inserted');
      expect(ins.index).toBe(0);
      expect(ins.queue.map((t) => t.id)).toEqual(['a', 'd', 'b', 'c']);

      // Moving a track that was before current index shifts current index left by 1
      const moved = insertTrackNext([a, b, c, d], 2, a);
      expect(moved.status).toBe('moved');
      expect(moved.index).toBe(1);
      expect(moved.queue[moved.index].id).toBe('c');
      expect(moved.queue[moved.index + 1].id).toBe('a');

      const already = insertTrackNext([a, b], 1, b);
      expect(already.status).toBe('already-current');
    });

    it('reorders queue items while keeping current playing track index accurate and audio uninterrupted', async () => {
      const tracks = [makeTrack('1'), makeTrack('2'), makeTrack('3'), makeTrack('4')];

      const r1 = reorderQueue(tracks, 1, 0, 3);
      expect(r1.changed).toBe(true);
      expect(r1.queue.map((t) => t.id)).toEqual(['2', '3', '4', '1']);
      expect(r1.index).toBe(0);
      expect(r1.queue[r1.index].id).toBe('2');

      const r2 = reorderQueue(tracks, 1, 3, 0);
      expect(r2.queue.map((t) => t.id)).toEqual(['4', '1', '2', '3']);
      expect(r2.index).toBe(2);
      expect(r2.queue[r2.index].id).toBe('2');

      const r3 = reorderQueue(tracks, 1, 1, 3);
      expect(r3.index).toBe(3);
      expect(r3.queue[r3.index].id).toBe('2');

      // Live EchoPlayer reorder does not recreate HTMLAudioElement or interrupt playback
      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p = new EchoPlayer();
      const locals = ['1', '2', '3'].map((id) =>
        makeTrack(id, { platform: 'local', raw: { localObjectUrl: `blob:${id}` } }),
      );
      await p.playTracks(locals, 1);
      const beforeInstances = FakeAudio.instances.length;
      const activeAudio = FakeAudio.instances.at(-1)!;
      activeAudio.currentTime = 42;

      expect(p.moveQueueItem(2, 0)).toBe(true);
      expect(p.state.queue.map((t) => t.id)).toEqual(['3', '1', '2']);
      expect(p.state.index).toBe(2);
      expect(p.state.current?.id).toBe('2');
      expect(FakeAudio.instances.length).toBe(beforeInstances);
      expect(activeAudio.paused).toBe(false);
    });
  });

  /* ==================== D. 歌单随机播放 ==================== */
  describe('D. 歌单随机播放 (Playlist Shuffle Play)', () => {
    it('shuffles without mutating original array and starts from a randomized track', async () => {
      const items = [1, 2, 3, 4, 5];
      let seed = 42;
      const rng = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const shuffled = shuffleTracks(items, rng);
      expect(items).toEqual([1, 2, 3, 4, 5]);
      expect([...shuffled].sort()).toEqual([1, 2, 3, 4, 5]);
      expect(shuffled).not.toEqual(items);

      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p = new EchoPlayer();
      const locals = ['a', 'b', 'c'].map((id) =>
        makeTrack(id, { platform: 'local', raw: { localObjectUrl: `blob:${id}` } }),
      );
      p.isBlocked = (t) => t.id === 'b';
      const ok = await p.playShuffled(locals);
      expect(ok).toBe(true);
      expect(p.state.mode).toBe('shuffle');
      expect(p.state.queue.map((t) => t.id).sort()).toEqual(['a', 'c']);
      expect(p.state.index).toBe(0);
    });
  });

  /* ==================== E. 手动切音源 / 音质 ==================== */
  describe('E. 手动切音源与快捷切音质 (Manual Source & Quality Switch)', () => {
    it('accurately reports supported qualities and manual source options per platform', () => {
      expect(supportedQualitiesForTrack(makeTrack('1', { platform: 'netease' }))).toEqual(['128k', '320k', 'flac']);
      expect(supportedQualitiesForTrack(makeTrack('2', { platform: 'local' }))).toEqual([]);
      expect(supportedQualitiesForTrack(makeTrack('3', { platform: 'ximalaya' }))).toEqual([]);
      expect(
        supportedQualitiesForTrack(makeTrack('4', { platform: 'kugou', raw: { hash: 'h1', '320hash': 'h2' } })),
      ).toEqual(['128k', '320k']);

      const neOpts = listManualSourceOptions(makeTrack('1', { platform: 'netease' }));
      expect(neOpts.some((o) => o.kind === 'auto')).toBe(true);
      expect(neOpts.some((o) => o.kind === 'direct')).toBe(true);
      expect(neOpts.some((o) => o.kind === 'gd')).toBe(true);

      const localOpts = listManualSourceOptions(makeTrack('2', { platform: 'local' }));
      expect(localOpts).toHaveLength(1);
      expect(localOpts[0].label).toBe('本地音乐');
    });

    it('rejects unsupported quality switch honestly and rolls back without interrupting playback', async () => {
      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p = new EchoPlayer();
      p.setQuality('320k');
      const localTrack = makeTrack('loc1', {
        platform: 'local',
        raw: { localObjectUrl: 'blob:loc1' },
      });
      await p.playTracks([localTrack], 0);
      const audio = FakeAudio.instances.at(-1)!;
      audio.currentTime = 55;

      await expect(p.switchQuality('flac')).rejects.toThrow(/不支持/);
      expect(p.state.quality).toBe('320k');
      expect(audio.paused).toBe(false);
    });

    it('preserves playback position when switching source successfully and keeps old audio on failure', async () => {
      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p = new EchoPlayer();
      const localTrack = makeTrack('loc_sw', {
        platform: 'local',
        raw: { localObjectUrl: 'blob:loc_sw' },
      });
      await p.playTracks([localTrack], 0);
      const firstAudio = FakeAudio.instances.at(-1)!;
      firstAudio.currentTime = 77;
      p.state.positionSec = 77;

      await p.switchSource({ kind: 'direct' });
      const secondAudio = FakeAudio.instances.at(-1)!;
      expect(secondAudio).not.toBe(firstAudio);
      expect(secondAudio.currentTime).toBe(77);
      expect(secondAudio.paused).toBe(false);

      // Failing script target on online track keeps existing audio untouched
      await expect(p.switchSource({ kind: 'script', id: 'nonexistent-script' })).rejects.toThrow();
      expect(secondAudio.paused).toBe(false);
    });
  });

  /* ==================== F. 歌词翻译模式 + 偏移微调 ==================== */
  describe('F. 歌词翻译/音译/双语模式与单曲偏移持久化', () => {
    it('parses dual LRC and merges translation + romanization tracks', () => {
      const dual = parseDualLRC(
        '[00:01.00]Hello world\n[00:01.00]你好世界\n[00:01.00]ni hao shi jie\n[00:05.00]Second line',
      );
      expect(dual).toHaveLength(2);
      expect(dual[0].text).toBe('Hello world');
      expect(dual[0].translation).toBe('你好世界');
      expect(dual[0].romanization).toBe('ni hao shi jie');
      expect(dual[1].translation).toBeUndefined();

      const merged = mergeLyricTracks(
        [{ timeSec: 10.0, text: 'Orig' }],
        [{ timeSec: 10.3, text: '翻译文本' }],
        [{ timeSec: 10.2, text: 'romaji' }],
      );
      expect(merged[0].translation).toBe('翻译文本');
      expect(merged[0].romanization).toBe('romaji');
    });

    it('shows translation/romanization modes ONLY when corresponding data exists', () => {
      expect(availableLyricModes([{ timeSec: 0, text: 'Only original' }])).toEqual(['original']);
      expect(resolveEffectiveLyricMode('bilingual', [{ timeSec: 0, text: 'Only original' }])).toBe('original');

      const withTrans = [{ timeSec: 0, text: 'Hello', translation: '你好' }];
      expect(availableLyricModes(withTrans)).toEqual(['original', 'bilingual', 'translation']);
      expect(resolveEffectiveLyricMode('bilingual', withTrans)).toBe('bilingual');
      expect(resolveEffectiveLyricMode('romanization', withTrans)).toBe('original');

      const withBoth = [{ timeSec: 0, text: 'こんにちは', translation: '你好', romanization: 'konnichiwa' }];
      expect(availableLyricModes(withBoth)).toEqual(['original', 'bilingual', 'translation', 'romanization']);
      expect(resolveEffectiveLyricMode('romanization', withBoth)).toBe('romanization');
    });

    it('persists lyric offset per track, clamps range, and cleans up zero offset', () => {
      const t1 = makeTrack('song_offset_1');
      const t2 = makeTrack('song_offset_2');
      expect(getTrackLyricOffset(t1)).toBe(0);
      expect(setTrackLyricOffset(t1, 1.5)).toBe(1.5);
      expect(setTrackLyricOffset(t2, -0.5)).toBe(-0.5);
      expect(getTrackLyricOffset(t1)).toBe(1.5);
      expect(getTrackLyricOffset(t2)).toBe(-0.5);

      expect(clampLyricOffset(120)).toBe(60);
      expect(clampLyricOffset(-120)).toBe(-60);
      expect(formatLyricOffset(0.5)).toBe('+0.5s');
      expect(formatLyricOffset(-1.2)).toBe('-1.2s');
      expect(formatLyricOffset(0)).toBe('0.0s');

      setTrackLyricOffset(t1, 0);
      expect(getTrackLyricOffset(t1)).toBe(0);
    });
  });

  /* ==================== G. 不喜欢屏蔽 ==================== */
  describe('G. 不喜欢屏蔽与自动跳过 (Dislike & Blocklist)', () => {
    it('blocks and restores tracks and multi-artist collaborations', () => {
      expect(splitArtistNames('周杰伦 / 费玉清 feat. 方文山')).toEqual(['周杰伦', '费玉清', '方文山']);

      let state: BlocklistState = { tracks: [], artists: [] };
      const t1 = makeTrack('1', { artist: '周杰伦 / 费玉清' });
      const t2 = makeTrack('2', { artist: '林俊杰' });

      state = addBlockedTrack(state, t2).state;
      expect(isTrackBlockedInState(t2, state)).toBe(true);
      expect(isTrackBlockedInState(t1, state)).toBe(false);

      state = addBlockedArtist(state, '周杰伦').state;
      expect(isTrackBlockedInState(t1, state)).toBe(true);
      expect(filterBlockedTracks([t1, t2], state)).toEqual([]);

      state = removeBlockedTrack(state, 'netease:2');
      state = removeBlockedArtist(state, '周杰伦');
      expect(filterBlockedTracks([t1, t2], state)).toHaveLength(2);
    });

    it('skips blocked tracks during player next() and prev() without infinite loop', async () => {
      globalThis.Audio = FakeAudio as unknown as typeof Audio;
      const p = new EchoPlayer();
      const tracks = ['1', '2', '3'].map((id) =>
        makeTrack(id, { platform: 'local', raw: { localObjectUrl: `blob:${id}` } }),
      );
      p.isBlocked = (t) => t.id === '2';

      await p.playTracks(tracks, 0);
      expect(p.state.current?.id).toBe('1');
      await p.next(false);
      expect(p.state.current?.id).toBe('3');
      await p.prev();
      expect(p.state.current?.id).toBe('1');

      // When ALL tracks are blocked, next() safely returns without hanging
      p.isBlocked = () => true;
      await p.next(true);
      expect(p.state.current?.id).toBe('1');
    });
  });

  /* ==================== H. 媒体键 / 全局快捷键 ==================== */
  describe('H. 媒体键与全局快捷键 (Media Keys & Global Shortcuts)', () => {
    it('dispatches media keys and Ctrl+Alt shortcuts only when enabled in settings', () => {
      const toggleSpy = vi.fn();
      appStore.settings.mediaKeysEnabled = true;
      appStore.settings.globalShortcutsEnabled = true;
      appStore.sleepTimerModalOpen = false;

      const mediaEvent = {
        key: 'MediaPlayPause',
        code: 'MediaPlayPause',
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        shiftKey: false,
        preventDefault: vi.fn(),
        target: null,
      } as unknown as KeyboardEvent;

      dispatchGlobalShortcut(mediaEvent, toggleSpy);
      expect(toggleSpy).toHaveBeenCalledTimes(1);

      appStore.settings.mediaKeysEnabled = false;
      dispatchGlobalShortcut(mediaEvent, toggleSpy);
      expect(toggleSpy).toHaveBeenCalledTimes(1);

      const comboEvent = {
        key: ' ',
        code: 'Space',
        ctrlKey: true,
        altKey: true,
        metaKey: false,
        shiftKey: false,
        preventDefault: vi.fn(),
        target: null,
      } as unknown as KeyboardEvent;

      dispatchGlobalShortcut(comboEvent, toggleSpy);
      expect(toggleSpy).toHaveBeenCalledTimes(2);

      appStore.settings.globalShortcutsEnabled = false;
      dispatchGlobalShortcut(comboEvent, toggleSpy);
      expect(toggleSpy).toHaveBeenCalledTimes(2);
    });

    it('syncs browser MediaSession action handlers and clears them when disabled', () => {
      const handlers = new Map<string, unknown>();
      const fakeMs = {
        metadata: null as unknown,
        playbackState: 'none',
        setActionHandler: vi.fn((action: string, cb: unknown) => handlers.set(action, cb)),
        setPositionState: vi.fn(),
      };
      vi.stubGlobal('navigator', { mediaSession: fakeMs });
      vi.stubGlobal(
        'MediaMetadata',
        class {
          constructor(public init: Record<string, unknown>) {}
        },
      );

      const ok = syncBrowserMediaSession(
        true,
        makeTrack('ms1', { title: '稻香', artist: '周杰伦' }),
        { playing: true, positionSec: 30, durationSec: 220, playbackRate: 1.25 },
        { onPlay: vi.fn(), onPause: vi.fn(), onPrev: vi.fn(), onNext: vi.fn(), onSeekTo: vi.fn() },
      );
      expect(ok).toBe(true);
      expect(fakeMs.playbackState).toBe('playing');
      expect(handlers.get('play')).toBeTypeOf('function');
      expect(handlers.get('nexttrack')).toBeTypeOf('function');
      expect(fakeMs.setPositionState).toHaveBeenCalledWith({
        duration: 220,
        playbackRate: 1.25,
        position: 30,
      });

      syncBrowserMediaSession(
        false,
        makeTrack('ms1'),
        { playing: false, positionSec: 0, durationSec: 220, playbackRate: 1 },
        { onPlay: vi.fn(), onPause: vi.fn(), onPrev: vi.fn(), onNext: vi.fn() },
      );
      expect(fakeMs.playbackState).toBe('none');
      expect(handlers.get('play')).toBeNull();
    });

    it('enforces minimal Tauri capabilities for shortcuts and local music', () => {
      const capsPath = path.resolve('src-tauri/capabilities/default.json');
      const caps = fs.readFileSync(capsPath, 'utf8');
      expect(caps).not.toContain('global-shortcut:default');
      expect(caps).not.toContain('global-shortcut:allow-register');

      const desktopPerm = fs.readFileSync(path.resolve('src-tauri/permissions/desktop.toml'), 'utf8');
      expect(desktopPerm).toContain('set_global_shortcuts');

      const mediaPerm = fs.readFileSync(path.resolve('src-tauri/permissions/media.toml'), 'utf8');
      expect(mediaPerm).toContain('scan_local_music');
      expect(mediaPerm).toContain('open_local_audio');
    });
  });

  /* ==================== I. 本地导入 ==================== */
  describe('I. 本地音乐导入、元数据解析与歌手/专辑分组', () => {
    it('parses ID3v2, FLAC, WAV metadata and falls back to filename cleanly', () => {
      // 1. ID3v2.3 UTF-8
      const enc = new TextEncoder();
      const makeFrame = (id: string, val: string) => {
        const body = new Uint8Array([3, ...enc.encode(val)]);
        const out = new Uint8Array(10 + body.length);
        out.set(enc.encode(id), 0);
        new DataView(out.buffer).setUint32(4, body.length, false);
        out.set(body, 10);
        return out;
      };
      const f1 = makeFrame('TIT2', '晴天');
      const f2 = makeFrame('TPE1', '周杰伦');
      const f3 = makeFrame('TALB', '叶惠美');
      const tagLen = f1.length + f2.length + f3.length;
      const id3 = new Uint8Array(10 + tagLen);
      id3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, (tagLen >> 7) & 0x7f, tagLen & 0x7f], 0);
      id3.set(f1, 10);
      id3.set(f2, 10 + f1.length);
      id3.set(f3, 10 + f1.length + f2.length);

      const mp3Meta = parseAudioMetadataBytes(id3, 'unknown.mp3');
      expect(mp3Meta).toMatchObject({ title: '晴天', artist: '周杰伦', album: '叶惠美' });

      // 2. FLAC STREAMINFO + VORBIS_COMMENT
      const streamInfo = new Uint8Array(34);
      const sr = 44100;
      const samples = 44100 * 180;
      streamInfo[10] = (sr >> 12) & 0xff;
      streamInfo[11] = (sr >> 4) & 0xff;
      streamInfo[12] = (sr & 0x0f) << 4;
      new DataView(streamInfo.buffer).setUint32(14, samples, false);

      const c1 = enc.encode('TITLE=以父之名');
      const c2 = enc.encode('ARTIST=周杰伦');
      const c3 = enc.encode('ALBUM=叶惠美');
      const vc = new Uint8Array(4 + 4 + 4 + (4 + c1.length) + (4 + c2.length) + (4 + c3.length));
      const vcv = new DataView(vc.buffer);
      let p = 0;
      vcv.setUint32(p, 4, true); p += 4;
      vc.set(enc.encode('echo'), p); p += 4;
      vcv.setUint32(p, 3, true); p += 4;
      for (const c of [c1, c2, c3]) {
        vcv.setUint32(p, c.length, true); p += 4;
        vc.set(c, p); p += c.length;
      }

      const flac = new Uint8Array(4 + 4 + streamInfo.length + 4 + vc.length);
      flac.set(enc.encode('fLaC'), 0);
      flac[4] = 0x00; flac[7] = streamInfo.length;
      flac.set(streamInfo, 8);
      const vcOff = 8 + streamInfo.length;
      flac[vcOff] = 0x84; flac[vcOff + 3] = vc.length;
      flac.set(vc, vcOff + 4);

      const flacMeta = parseAudioMetadataBytes(flac, 'track.flac');
      expect(flacMeta).toMatchObject({ title: '以父之名', artist: '周杰伦', album: '叶惠美', durationSec: 180 });

      // 3. WAV fmt + data + LIST/INFO
      const titleBytes = enc.encode('WaveSong\0');
      const artistBytes = enc.encode('WaveArtist\0');
      const infoSize = 4 + 8 + titleBytes.length + (titleBytes.length % 2) + 8 + artistBytes.length + (artistBytes.length % 2);
      const wav = new Uint8Array(12 + 24 + 8 + infoSize + 8 + 16);
      const wv = new DataView(wav.buffer);
      wav.set(enc.encode('RIFF'), 0);
      wv.setUint32(4, wav.length - 8, true);
      wav.set(enc.encode('WAVE'), 8);
      // fmt chunk (byteRate = 176400)
      wav.set(enc.encode('fmt '), 12);
      wv.setUint32(16, 16, true);
      wv.setUint32(20 + 8, 176400, true);
      // LIST INFO chunk
      let wp = 36;
      wav.set(enc.encode('LIST'), wp);
      wv.setUint32(wp + 4, infoSize, true);
      wav.set(enc.encode('INFO'), wp + 8);
      wp += 12;
      wav.set(enc.encode('INAM'), wp);
      wv.setUint32(wp + 4, titleBytes.length, true);
      wav.set(titleBytes, wp + 8);
      wp += 8 + titleBytes.length + (titleBytes.length % 2);
      wav.set(enc.encode('IART'), wp);
      wv.setUint32(wp + 4, artistBytes.length, true);
      wav.set(artistBytes, wp + 8);
      wp += 8 + artistBytes.length + (artistBytes.length % 2);
      // data chunk (176400 * 10 = 10s? use 16 bytes header test with small byteRate)
      wv.setUint32(20 + 8, 4, true); // 4 bytes/sec -> 16 bytes = 4s
      wav.set(enc.encode('data'), wp);
      wv.setUint32(wp + 4, 16, true);
      const wavMeta = parseAudioMetadataBytes(wav, 'sample.wav');
      expect(wavMeta).toMatchObject({ title: 'WaveSong', artist: 'WaveArtist', durationSec: 4 });

      // 4. Filename fallback
      const fallbackMeta = parseAudioMetadataBytes(new Uint8Array([0, 1, 2]), '陈奕迅 - 十年.mp3');
      expect(fallbackMeta).toMatchObject({ title: '十年', artist: '陈奕迅' });
    });

    it('deduplicates, groups by artist & album, and reads sidecar .lrc lyrics', async () => {
      const i1 = buildLocalLibraryItem({
        path: 'D:/Music/Jay/QingTian.flac',
        fileName: 'QingTian.flac',
        fileSize: 30_000_000,
        extension: 'flac',
        meta: { title: '晴天', artist: '周杰伦', album: '叶惠美', durationSec: 269 },
      });
      const i2 = buildLocalLibraryItem({
        path: 'D:/Music/Jay/DongFengPo.flac',
        fileName: 'DongFengPo.flac',
        fileSize: 28_000_000,
        extension: 'flac',
        meta: { title: '东风破', artist: '周杰伦', album: '叶惠美', durationSec: 315 },
      });
      const i3 = buildLocalLibraryItem({
        path: 'D:/Music/Eason/ShiNian.mp3',
        fileName: 'ShiNian.mp3',
        fileSize: 8_000_000,
        extension: 'mp3',
        meta: { title: '十年', artist: '陈奕迅', album: '黑白灰', durationSec: 205, lyrics: '[00:01.00]如果那两个字没有颤抖' },
      });

      expect(isDuplicateLocalItem({ path: 'd:\\music\\jay\\qingtian.flac', title: '晴天', artist: '周杰伦' }, [i1])).toBe(true);
      expect(isDuplicateLocalItem({ path: 'D:/Other/copy.flac', title: '晴天', artist: '周杰伦', durationSec: 270 }, [i1])).toBe(true);
      expect(isDuplicateLocalItem({ path: 'D:/Other/new.flac', title: '夜曲', artist: '周杰伦', durationSec: 226 }, [i1])).toBe(false);

      const artists = groupLocalByArtist([i1, i2, i3]);
      expect(artists.map((g) => [g.name, g.items.length])).toEqual([
        ['周杰伦', 2],
        ['陈奕迅', 1],
      ]);

      const albums = groupLocalByAlbum([i1, i2, i3]);
      expect(albums.map((g) => [g.name, g.artist, g.items.length])).toEqual([
        ['叶惠美', '周杰伦', 2],
        ['黑白灰', '陈奕迅', 1],
      ]);

      // Local embedded/sidecar lyrics via fetchLyrics
      const localLines = await fetchLyrics(i3.track);
      expect(localLines).toHaveLength(1);
      expect(localLines[0].text).toBe('如果那两个字没有颤抖');

      // Browser file import + sidecar .lrc matching
      const audioFile = new File([new Uint8Array([0, 0, 0, 0])], '林俊杰 - 江南.mp3', { type: 'audio/mpeg' });
      const lrcFile = new File(['[00:02.00]风到这里就是粘'], '林俊杰 - 江南.lrc', { type: 'text/plain' });
      const imported = await importBrowserAudioFiles([audioFile, lrcFile], []);
      expect(imported.report.imported).toBe(1);
      expect(imported.added[0].track.title).toBe('江南');
      expect(imported.added[0].track.artist).toBe('林俊杰');
      expect(imported.added[0].lyrics).toBe('[00:02.00]风到这里就是粘');
    });
  });
});
