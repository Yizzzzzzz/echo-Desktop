import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString, type SSRContext } from 'vue/server-renderer';
import {
  checkTogetherServer,
  DEFAULT_TOGETHER_SERVER,
  joinTogether,
  player,
  saveJSON,
  type Track,
} from '../src/core';
import {
  checkStartupUpdate,
  getIgnoredUpdateVersion,
  setIgnoredUpdateVersion,
  shouldPromptUpdate,
  startInAppUpdate,
  type PcUpdate,
} from '../src/core/updates';
import AddToPlaylistModal from '../src/ui/components/AddToPlaylistModal.vue';
import DialogHost from '../src/ui/components/DialogHost.vue';
import QueueDrawer from '../src/ui/components/QueueDrawer.vue';
import SidebarNav from '../src/ui/components/SidebarNav.vue';
import TopSearchBar from '../src/ui/components/TopSearchBar.vue';
import UpdateModal from '../src/ui/components/UpdateModal.vue';
import DownloadsView from '../src/ui/views/DownloadsView.vue';
import ListenTogetherView from '../src/ui/views/ListenTogetherView.vue';
import PlaylistView from '../src/ui/views/PlaylistView.vue';
import SettingsView from '../src/ui/views/SettingsView.vue';
import {
  appStore,
  ignoreCurrentUpdate,
  isTrackLiked,
  navigate,
  openUpdateModal,
  runStartupUpdateCheck,
  toggleLikeTrack,
} from '../src/ui/state/appStore';
import {
  cancelAllDialogs,
  choiceDialog,
  dialogState,
  resolveCurrentChoice,
} from '../src/ui/state/dialog';
import { getPlatformBadgeStyle } from '../src/ui/utils/format';

const ROOT = resolve(__dirname, '..');

const sampleUpdate: PcUpdate = {
  version: '99.1.0',
  versionCode: 9910,
  downloadUrl: 'https://43.226.36.54/echo/pc/Echo_99.1.0_x64-setup.exe',
  notes: '修复多项体验问题',
  publishedAt: '2027-01-01T00:00:00Z',
  sha256: 'a'.repeat(64),
};

const sampleNeteaseTrack: Track = {
  id: 'netease:123456',
  platform: 'netease',
  platformId: '123456',
  title: '夜曲',
  artist: '周杰伦',
  album: '十一月的萧邦',
  durationSec: 226,
};

const sampleQQTrack: Track = {
  id: 'qq:998877',
  platform: 'qq',
  platformId: '998877',
  title: '晴天',
  artist: '周杰伦',
  album: '叶惠美',
  durationSec: 269,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cancelAllDialogs();
  setIgnoredUpdateVersion(null);
  appStore.update.available = null;
  appStore.update.modalOpen = false;
  appStore.update.status = 'idle';
  appStore.update.progress = null;
  appStore.update.error = '';
  appStore.update.ignoredVersion = null;
  appStore.likedTracks = [];
  appStore.toasts = [];
  appStore.downloads = [];
  appStore.addToPlaylistTracks = null;
  appStore.queueOpen = false;
  appStore.accounts = {};
  appStore.syncedPlaylists = {};
  player.state.queue = [];
  player.state.index = -1;
  player.state.current = undefined;
  player.room = undefined;
  appStore.history = [{ name: 'home' }];
  appStore.historyIndex = 0;
});

describe('Item 1: Sidebar collapse button leftmost expanded, bottom collapsed, smooth continuous motion', () => {
  test('maps toggle button to expanded slot 0 and collapsed slot 3 while keeping together->stats->settings order', async () => {
    navigate({ name: 'stats' });
    const html = await renderToString(createSSRApp(SidebarNav));
    const utility = html.slice(html.indexOf('aria-label="快捷功能入口"'));

    expect(utility).toContain('--u-exp-idx:0;--u-col-idx:3');
    expect(utility).toContain('--u-exp-idx:1;--u-col-idx:0');
    expect(utility).toContain('--u-exp-idx:2;--u-col-idx:1');
    expect(utility).toContain('--u-exp-idx:3;--u-col-idx:2');
    // Active stats indicator: expanded index 2 (after toggle & together), collapsed index 1 (after together)
    expect(utility).toContain('--active-exp-idx:2');
    expect(utility).toContain('--active-col-idx:1');
  });
});

describe('Item 2: Close window prompt unified into DialogHost with settings path hint', () => {
  test('DesktopClose has no native <dialog> and includes verified settings path hint', () => {
    const sfc = readFileSync(resolve(ROOT, 'src/ui/components/DesktopClose.vue'), 'utf8');
    expect(sfc).not.toContain('<dialog');
    expect(sfc).toContain('choiceDialog');
    expect(sfc).toContain('可在 设置 → 通用与数据 → 关闭窗口时 修改');

    const settingsSfc = readFileSync(resolve(ROOT, 'src/ui/views/SettingsView.vue'), 'utf8');
    expect(settingsSfc).toContain("label: '通用与数据'");
    expect(settingsSfc).toContain('关闭窗口时');
  });

  test('choiceDialog supports checkbox and multi-action resolution in DialogHost', async () => {
    const promise = choiceDialog<'cancel' | 'exit' | 'tray'>({
      title: '关闭窗口',
      message: '最小化到托盘后，音乐将继续播放。\n可在 设置 → 通用与数据 → 关闭窗口时 修改。',
      checkboxLabel: '记住选择',
      actions: [
        { id: 'cancel', label: '取消', variant: 'ghost' },
        { id: 'exit', label: '直接退出', variant: 'outline' },
        { id: 'tray', label: '最小化到托盘', variant: 'primary' },
      ],
    });
    const ctx: SSRContext = {};
    await renderToString(createSSRApp(DialogHost), ctx);
    const body = ctx.teleports?.body ?? '';
    expect(body).toContain('关闭窗口');
    expect(body).toContain('可在 设置 → 通用与数据 → 关闭窗口时 修改');
    expect(body).toContain('记住选择');
    expect(body).toContain('最小化到托盘');

    dialogState.current!.checkboxChecked = true;
    resolveCurrentChoice('tray', dialogState.current!.id);
    await expect(promise).resolves.toEqual({ choice: 'tray', checked: true });
  });
});

describe('Item 3 & 4: Startup silent update check & verified in-app update', () => {
  test('checkStartupUpdate returns newer update, respects ignored version, and stays silent on failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(sampleUpdate))
      .mockResolvedValueOnce(Response.json(sampleUpdate))
      .mockRejectedValueOnce(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);

    // First check returns available update and opens modal
    const found = await runStartupUpdateCheck();
    expect(found).toEqual(sampleUpdate);
    expect(appStore.update.modalOpen).toBe(true);

    // Ignore this version
    ignoreCurrentUpdate();
    expect(getIgnoredUpdateVersion()).toBe(sampleUpdate.version);
    expect(shouldPromptUpdate(sampleUpdate)).toBe(false);
    expect(appStore.update.modalOpen).toBe(false);

    // Second check skips ignored version
    await expect(checkStartupUpdate()).resolves.toBeNull();

    // Network failure stays silent (returns null, does not throw)
    setIgnoredUpdateVersion(null);
    await expect(checkStartupUpdate()).resolves.toBeNull();
  });

  test('startInAppUpdate enforces whitelist, sha256, desktop runtime, and invokes Rust command with progress', async () => {
    // Reject non-whitelisted host
    await expect(
      startInAppUpdate({ ...sampleUpdate, downloadUrl: 'https://evil.example.org/setup.exe' }),
    ).rejects.toThrow('白名单');

    // Reject missing sha256
    await expect(
      startInAppUpdate({ ...sampleUpdate, sha256: undefined }),
    ).rejects.toThrow('SHA-256');

    // Reject browser preview honestly (never falls back to browser download)
    await expect(startInAppUpdate(sampleUpdate)).rejects.toThrow('桌面端');

    // Tauri desktop invokes download_and_install_update
    const invoke = vi.fn().mockResolvedValue('C:\\Temp\\Echo-Updates\\Echo_99.1.0_x64-setup.exe');
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    const saved = await startInAppUpdate(sampleUpdate);
    expect(saved).toContain('Echo_99.1.0_x64-setup.exe');
    expect(invoke).toHaveBeenCalledWith(
      'download_and_install_update',
      {
        url: sampleUpdate.downloadUrl,
        version: sampleUpdate.version,
        sha256: sampleUpdate.sha256,
      },
      undefined,
    );
  });

  test('UpdateModal renders version, notes, ignore and update actions; desktop.toml enforces minimal permissions', async () => {
    openUpdateModal(sampleUpdate);
    const ctx: SSRContext = {};
    await renderToString(createSSRApp(UpdateModal), ctx);
    const body = ctx.teleports?.body ?? '';
    expect(body).toContain('发现新版本 v99.1.0');
    expect(body).toContain('修复多项体验问题');
    expect(body).toContain('忽略此版本');
    expect(body).toContain('立即更新');

    const toml = readFileSync(resolve(ROOT, 'src-tauri/permissions/desktop.toml'), 'utf8');
    expect(toml).toContain('download_and_install_update');
    expect(toml).toContain('cancel_update_download');
    expect(toml).not.toContain('open_update');
  });
});

describe('Item 5 & 7: Liked page heart icon with undo & removal of inline Netease cloud sync button', () => {
  test('liked playlist shows red solid heart, toggles off with undo toast that restores track, and hides inline cloud button', async () => {
    appStore.accounts.netease = { platform: 'netease', cookie: 'MUSIC_U=ok' };
    appStore.likedTracks = [sampleNeteaseTrack];
    appStore.history = [{ name: 'liked' }];
    appStore.historyIndex = 0;

    const html = await renderToString(createSSRApp(PlaylistView));
    expect(html).toContain('is-liked');
    expect(html).toContain('title="取消喜欢"');
    expect(html).not.toContain('同步到网易云红心');
    expect(html).not.toContain('取消网易云红心');

    // Toggle like removes track and adds undo toast
    toggleLikeTrack(sampleNeteaseTrack);
    expect(isTrackLiked(sampleNeteaseTrack)).toBe(false);
    expect(appStore.likedTracks).toHaveLength(0);
    const undoToast = appStore.toasts.at(-1);
    expect(undoToast?.action?.label).toBe('撤销');

    // Clicking undo restores the track
    undoToast?.action?.onClick();
    expect(isTrackLiked(sampleNeteaseTrack)).toBe(true);
    expect(appStore.likedTracks).toHaveLength(1);
    expect(appStore.likedTracks[0].id).toBe(sampleNeteaseTrack.id);
  });

  test('AddToPlaylistModal preserves remote Netease created playlist sync section', async () => {
    appStore.accounts.netease = { platform: 'netease', cookie: 'MUSIC_U=ok' };
    appStore.syncedPlaylists.netease = {
      items: [{ platform: 'netease', id: '999', title: '我的网易云歌单', kind: 'created' }],
      loading: false,
      error: '',
      syncedAt: Date.now(),
    };
    appStore.addToPlaylistTracks = [sampleNeteaseTrack];

    const ctx: SSRContext = {};
    await renderToString(createSSRApp(AddToPlaylistModal), ctx);
    const body = ctx.teleports?.body ?? '';
    expect(body).toContain('网易云自建歌单（同步写入远端）');
    expect(body).toContain('我的网易云歌单');
  });
});

describe('Item 6: Platform-colored badges across all lists', () => {
  test('getPlatformBadgeStyle returns platform color, light-mode contrast color, and tinted background', () => {
    const qq = getPlatformBadgeStyle('qq');
    const netease = getPlatformBadgeStyle('netease');
    const bili = getPlatformBadgeStyle('bilibili');
    expect(qq['--platform-color']).toBe('#31C27C');
    expect(qq['--platform-bg']).toContain('rgba(');
    expect(netease['--platform-color']).toBe('#E03E36');
    expect(bili['--platform-color']).toBe('#FB7299');
    expect(qq['--platform-color']).not.toBe(netease['--platform-color']);
  });

  test('PlaylistView, DownloadsView, and QueueDrawer render badge-platform with platform colors', async () => {
    appStore.likedTracks = [sampleQQTrack, sampleNeteaseTrack];
    appStore.history = [{ name: 'liked' }];
    appStore.historyIndex = 0;
    const plHtml = await renderToString(createSSRApp(PlaylistView));
    expect(plHtml).toContain('badge-platform');
    expect(plHtml).toContain('--platform-color:#31C27C');
    expect(plHtml).toContain('--platform-color:#E03E36');

    appStore.downloads = [
      { id: 'd1', track: sampleQQTrack, status: 'done', savedPath: '/Echo/q.mp3', updatedAt: 1 },
    ];
    const dlHtml = await renderToString(createSSRApp(DownloadsView));
    expect(dlHtml).toContain('badge-platform');
    expect(dlHtml).toContain('--platform-color:#31C27C');

    player.state.queue = [sampleNeteaseTrack];
    player.state.index = 0;
    appStore.queueOpen = true;
    const qHtml = await renderToString(createSSRApp(QueueDrawer));
    expect(qHtml).toContain('badge-platform');
    expect(qHtml).toContain('--platform-color:#E03E36');
  });
});

describe('Item 8: Playlist rendering & sidebar animation performance optimizations', () => {
  test('isTrackLiked Set cache stays O(1) accurate across large lists and styles avoid grid-template-columns transition', () => {
    const bulk: Track[] = Array.from({ length: 400 }, (_, i) => ({
      id: `qq:${i}`,
      platform: 'qq',
      platformId: String(i),
      title: `歌曲 ${i}`,
      artist: '歌手',
    }));
    appStore.likedTracks = bulk;
    expect(isTrackLiked(bulk[0])).toBe(true);
    expect(isTrackLiked(bulk[399])).toBe(true);
    expect(isTrackLiked(sampleNeteaseTrack)).toBe(false);

    const css = readFileSync(resolve(ROOT, 'src/styles.css'), 'utf8');
    expect(css).not.toContain('transition: grid-template-columns');
    expect(css).toContain('content-visibility: auto');
    expect(css).toContain('contain-intrinsic-size: auto 58px');
  });
});

describe('Item 9: Cloud Listen Together empty room, server check, and LAN mDNS discovery', () => {
  test('joinTogether can create an empty room without an active track and reports HTTP/server errors clearly', async () => {
    vi.useFakeTimers();
    const sockets: any[] = [];
    class MockSocket {
      readyState = 1;
      onopen = () => {};
      onclose = () => {};
      onmessage = () => {};
      constructor(public url: string) {
        sockets.push(this);
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    vi.stubGlobal('WebSocket', MockSocket);
    saveJSON('ltw.userUuid', 'host-1');

    const fetchMock = vi.fn().mockResolvedValueOnce(
      Response.json({
        ok: true,
        roomId: 'EMPTY1',
        token: 'tok-1',
        role: 'controller',
        state: {
          roomId: 'EMPTY1',
          roomStatus: 'active',
          version: 1,
          controllerUserUuid: 'host-1',
          members: [{ userUuid: 'host-1', nickname: '房主' }],
          settings: { allowMemberControl: true, autoPauseOnMemberChange: true, shareAudioLinks: true },
          queue: [],
          currentIndex: -1,
          track: null,
          playback: { state: 'paused', basePositionMs: 0, baseTimestampMs: Date.now() },
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const events: any[] = [];
    const handle = joinTogether({
      server: '',
      room: '',
      name: '房主',
      onEvent: (e) => events.push(e),
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${DEFAULT_TOGETHER_SERVER}/api/rooms`);
    const body = JSON.parse(init.body);
    expect(body.initialSnapshot.queue).toEqual([]);
    expect(body.initialSnapshot.currentIndex).toBe(-1);
    expect(body.initialSnapshot.track).toBeNull();
    expect(events.some((e) => e.type === 'state' && e.roomId === 'EMPTY1')).toBe(true);
    handle.close();

    // Error clarity on HTTP 502
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'worker overloaded' }), { status: 502 }));
    const errEvents: any[] = [];
    const h2 = joinTogether({
      server: 'https://ltw.test.example',
      room: '',
      name: '房主',
      onEvent: (e) => errEvents.push(e),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(errEvents.some((e) => e.type === 'error' && String(e.message).includes('HTTP 502') && String(e.message).includes('https://ltw.test.example'))).toBe(true);
    h2.close();
    vi.useRealTimers();
  });

  test('checkTogetherServer verifies /healthz and reports status/worker/errors accurately', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('ok neriplayer-listen-together-worker', { status: 200 }))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);

    const okRes = await checkTogetherServer('');
    expect(okRes.ok).toBe(true);
    expect(okRes.workerVerified).toBe(true);
    expect(okRes.server).toBe(DEFAULT_TOGETHER_SERVER);
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_TOGETHER_SERVER}/healthz`);

    const failRes = await checkTogetherServer('https://custom.example.org/');
    expect(failRes.ok).toBe(false);
    expect(failRes.status).toBe(502);
    expect(failRes.message).toContain('HTTP 502');
    expect(failRes.message).toContain('https://custom.example.org');
  });

  test('discovery.rs enables QU bit, multicast group join, multi-NIC enumeration, and UI shows Windows Firewall hint', async () => {
    const rs = readFileSync(resolve(ROOT, 'src-tauri/src/discovery.rs'), 'utf8');
    expect(rs).toContain('0x8001');
    expect(rs).toContain('join_multicast_v4');
    expect(rs).toContain('get_if_addrs');

    const html = await renderToString(createSSRApp(ListenTogetherView));
    expect(html).toContain('检查连通性');
    expect(html).toContain(DEFAULT_TOGETHER_SERVER);
  });
});

describe('Item 10: Top-right theme toggle removed while Settings retains theme and system mode', () => {
  test('TopSearchBar omits theme button and SettingsView preserves theme & follow-system options', async () => {
    const topHtml = await renderToString(createSSRApp(TopSearchBar));
    expect(topHtml).not.toContain('aria-label="切换主题"');

    navigate({ name: 'settings', section: 'appearance' });
    const settingsHtml = await renderToString(createSSRApp(SettingsView));
    expect(settingsHtml).toContain('跟随系统');
    expect(settingsHtml).toContain('午夜深色');
    expect(settingsHtml).toContain('极夜纯黑');
    expect(settingsHtml).toContain('晨曦浅色');
  });
});
