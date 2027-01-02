import { afterEach, describe, expect, test, vi } from 'vitest';
import { createRenderer, h, nextTick, type Component } from 'vue';
import { player, type Track } from '../src/core';
import {
  appStore,
  currentRoute,
  setSearchInputEl,
  type RouteTarget,
} from '../src/ui/state/appStore';
import { cancelAllDialogs, confirmDialog, dialogState } from '../src/ui/state/dialog';
import { dispatchGlobalShortcut } from '../src/ui/utils/globalShortcuts';
import DialogHost from '../src/ui/components/DialogHost.vue';
import PlayerBar from '../src/ui/components/PlayerBar.vue';
import SettingsView from '../src/ui/views/SettingsView.vue';

class ElementStub extends EventTarget {
  parent: ElementStub | null = null;
  children: ElementStub[] = [];
  props: Record<string, unknown> = {};
  tag: string;
  ownerDocument: unknown = null;
  classList = {
    add: vi.fn(),
    remove: vi.fn(),
    contains: () => false,
  };
  constructor(
    public text = '',
    tag = 'div',
  ) {
    super();
    this.tag = tag;
  }
  get tagName() {
    return this.tag.toUpperCase();
  }
  focus = vi.fn();
  select = vi.fn();
  querySelectorAll() {
    return [];
  }
  find(predicate: (node: ElementStub) => boolean): ElementStub[] {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((c) => c.find(predicate))];
  }
  async click() {
    const event = new Event('click');
    const path: ElementStub[] = [];
    for (let node: ElementStub | null = this; node; node = node.parent) path.push(node);
    Object.defineProperty(event, 'target', { value: this });
    for (const node of path) {
      Object.defineProperty(event, 'currentTarget', { configurable: true, value: node });
      if (typeof node.props.onClick === 'function') node.props.onClick(event);
      if (event.cancelBubble) break;
    }
    await nextTick();
  }
  async keydown(key: string) {
    const event = {
      key,
      code: key,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      target: this,
    } as unknown as KeyboardEvent;
    if (typeof this.props.onKeydown === 'function') {
      this.props.onKeydown(event);
    }
    await nextTick();
    return event;
  }
}

function mountClient(route: RouteTarget, components: Component[]) {
  const win = Object.assign(new EventTarget(), {
    setTimeout: vi.fn(),
    clearTimeout: vi.fn(),
    getComputedStyle: () => ({
      transitionDelay: '0s',
      transitionDuration: '0s',
      animationDelay: '0s',
      animationDuration: '0s',
    }),
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    },
  });
  const doc = Object.assign(new EventTarget(), {
    activeElement: null as unknown,
    getElementById: vi.fn(() => null),
    body: { offsetHeight: 0 },
  });
  vi.stubGlobal('HTMLElement', ElementStub);
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('getComputedStyle', win.getComputedStyle);
  vi.stubGlobal('requestAnimationFrame', win.requestAnimationFrame);

  const root = new ElementStub('', 'div');
  root.ownerDocument = doc;
  const body = new ElementStub('', 'body');
  body.ownerDocument = doc;
  const renderer = createRenderer<ElementStub, ElementStub>({
    createElement: (tag) => {
      const el = new ElementStub('', tag);
      el.ownerDocument = doc;
      return el;
    },
    createText: (text) => {
      const el = new ElementStub(text, '#text');
      el.ownerDocument = doc;
      return el;
    },
    createComment: () => {
      const el = new ElementStub('', '#comment');
      el.ownerDocument = doc;
      return el;
    },
    setText(node, text) {
      node.text = text;
    },
    setElementText(node, text) {
      node.text = text;
    },
    patchProp(node, key, _, value) {
      node.props[key] = value;
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
    querySelector: (selector) => (selector === 'body' ? body : null),
    insertStaticContent(text, parent) {
      const node = new ElementStub(text, '#static');
      node.parent = parent;
      parent.children.push(node);
      return [node, node];
    },
    insert(node, parent, anchor) {
      node.parent = parent;
      parent.children.splice(
        anchor ? parent.children.indexOf(anchor) : parent.children.length,
        0,
        node,
      );
    },
    remove(node) {
      if (node.parent) node.parent.children = node.parent.children.filter((n) => n !== node);
    },
  });

  appStore.history = [route];
  appStore.historyIndex = 0;
  const app = renderer.createApp(() => components.map((c) => h(c)));
  app.mount(root);
  return { app, root, body, win, doc };
}

const sampleTrack: Track = {
  id: 'qq:1001',
  platformId: '1001',
  platform: 'qq',
  title: '晴天',
  artist: '周杰伦',
  album: '叶惠美',
};

function makeKeyEvent(
  opts: Partial<KeyboardEvent> & { key: string; code?: string; target?: unknown },
): KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> } {
  return {
    key: opts.key,
    code: opts.code ?? opts.key,
    ctrlKey: Boolean(opts.ctrlKey),
    metaKey: Boolean(opts.metaKey),
    altKey: Boolean(opts.altKey),
    shiftKey: Boolean(opts.shiftKey),
    target: opts.target ?? null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> };
}

afterEach(() => {
  vi.unstubAllGlobals();
  cancelAllDialogs();
  setSearchInputEl(null);
  player.state.current = undefined;
  appStore.nowPlayingOpen = false;
  appStore.nowPlayingFocusLyrics = false;
  appStore.queueOpen = false;
  appStore.qrModalPlatform = null;
  appStore.qrModalForceRescan = false;
  appStore.addToPlaylistTracks = null;
  appStore.onAddedToLiked = null;
  appStore.biliPartsModal = null;
  appStore.createPlaylistModalOpen = false;
  appStore.history = [{ name: 'home' }];
  appStore.historyIndex = 0;
});

describe('P0: PlayerBar NowPlaying entry chain (client mount)', () => {
  test('omits bottom-right lyrics button but opens NowPlaying via cover and title buttons, and hides VolumeControl when stage is open', async () => {
    player.state.current = sampleTrack;
    const { app, root } = mountClient({ name: 'home' }, [PlayerBar]);

    // 右下角逐字歌词舞台按钮不存在
    expect(root.find((n) => n.props.title === '逐字歌词舞台 (L)')).toHaveLength(0);
    expect(root.find((n) => n.props['aria-label'] === '打开逐字歌词舞台')).toHaveLength(0);

    // 封面入口按钮存在，点击后打开沉浸舞台
    const coverBtn = root.find((n) => n.props.class === 'bar-cover-btn')[0];
    expect(coverBtn).toBeDefined();
    expect(coverBtn.props.title).toBe('展开沉浸式逐字歌词舞台');
    expect(coverBtn.props['aria-label']).toBe('展开沉浸式逐字歌词舞台');

    // 舞台未打开时，底栏 VolumeControl 正常渲染
    expect(root.find((n) => n.props.class === 'volume-control')).toHaveLength(1);

    await coverBtn.click();
    expect(appStore.nowPlayingOpen).toBe(true);
    expect(appStore.nowPlayingFocusLyrics).toBe(false);

    // 舞台打开且有歌曲时，底栏 VolumeControl 互斥卸载，避免与舞台音量重复
    expect(root.find((n) => n.props.class === 'volume-control')).toHaveLength(0);

    // 曲名按钮也可打开沉浸舞台
    appStore.nowPlayingOpen = false;
    await nextTick();
    expect(root.find((n) => n.props.class === 'volume-control')).toHaveLength(1);

    const titleBtn = root.find(
      (n) => n.tag === 'button' && String(n.props.class ?? '').includes('bar-title'),
    )[0];
    expect(titleBtn).toBeDefined();
    await titleBtn.click();
    expect(appStore.nowPlayingOpen).toBe(true);

    app.unmount();
  });
});

describe('P1-2: Global shortcuts isolation & Esc layer priority', () => {
  test('blocks Ctrl+K, /, L, Space without preventDefault when centered dialog or any business modal is open', async () => {
    player.state.current = sampleTrack;
    const searchEl = { focus: vi.fn(), select: vi.fn() } as unknown as HTMLInputElement;
    setSearchInputEl(searchEl);
    const togglePlayback = vi.fn();

    const modalCases: Array<{ name: string; open: () => void; close: () => void }> = [
      {
        name: 'centered dialog',
        open: () => {
          void confirmDialog('确认操作？');
        },
        close: () => cancelAllDialogs(),
      },
      {
        name: 'qrModalPlatform',
        open: () => {
          appStore.qrModalPlatform = 'qq';
        },
        close: () => {
          appStore.qrModalPlatform = null;
        },
      },
      {
        name: 'addToPlaylistTracks',
        open: () => {
          appStore.addToPlaylistTracks = [sampleTrack];
        },
        close: () => {
          appStore.addToPlaylistTracks = null;
        },
      },
      {
        name: 'biliPartsModal',
        open: () => {
          appStore.biliPartsModal = { bvid: 'BV1xx', title: '分P' };
        },
        close: () => {
          appStore.biliPartsModal = null;
        },
      },
      {
        name: 'createPlaylistModalOpen',
        open: () => {
          appStore.createPlaylistModalOpen = true;
        },
        close: () => {
          appStore.createPlaylistModalOpen = false;
        },
      },
    ];

    for (const c of modalCases) {
      c.open();

      const ctrlK = makeKeyEvent({ key: 'k', ctrlKey: true });
      dispatchGlobalShortcut(ctrlK, togglePlayback);
      expect(ctrlK.preventDefault, `${c.name}: Ctrl+K preventDefault`).not.toHaveBeenCalled();
      expect(searchEl.focus, `${c.name}: Ctrl+K focus`).not.toHaveBeenCalled();

      const slash = makeKeyEvent({ key: '/' });
      dispatchGlobalShortcut(slash, togglePlayback);
      expect(slash.preventDefault, `${c.name}: / preventDefault`).not.toHaveBeenCalled();
      expect(searchEl.focus, `${c.name}: / focus`).not.toHaveBeenCalled();

      const keyL = makeKeyEvent({ key: 'l' });
      dispatchGlobalShortcut(keyL, togglePlayback);
      expect(keyL.preventDefault, `${c.name}: L preventDefault`).not.toHaveBeenCalled();
      expect(appStore.nowPlayingOpen, `${c.name}: L stage`).toBe(false);

      const space = makeKeyEvent({ key: ' ', code: 'Space' });
      dispatchGlobalShortcut(space, togglePlayback);
      expect(space.preventDefault, `${c.name}: Space preventDefault`).not.toHaveBeenCalled();
      expect(togglePlayback, `${c.name}: Space toggle`).not.toHaveBeenCalled();

      c.close();
    }
  });

  test('triggers L, Space, Ctrl+K when no modal is open, and Esc closes strictly one layer at a time in priority order', async () => {
    player.state.current = sampleTrack;
    const searchEl = { focus: vi.fn(), select: vi.fn() } as unknown as HTMLInputElement;
    setSearchInputEl(searchEl);
    const togglePlayback = vi.fn();

    // L 开关舞台并聚焦歌词
    const keyL = makeKeyEvent({ key: 'L' });
    dispatchGlobalShortcut(keyL, togglePlayback);
    expect(keyL.preventDefault).toHaveBeenCalledTimes(1);
    expect(appStore.nowPlayingOpen).toBe(true);
    expect(appStore.nowPlayingFocusLyrics).toBe(true);

    // Space 切换播放
    const space = makeKeyEvent({ key: ' ', code: 'Space' });
    dispatchGlobalShortcut(space, togglePlayback);
    expect(space.preventDefault).toHaveBeenCalledTimes(1);
    expect(togglePlayback).toHaveBeenCalledTimes(1);

    // 队列抽屉打开时允许 Space，隔离 Ctrl+K / L
    appStore.queueOpen = true;
    const spaceInQueue = makeKeyEvent({ key: ' ', code: 'Space' });
    dispatchGlobalShortcut(spaceInQueue, togglePlayback);
    expect(togglePlayback).toHaveBeenCalledTimes(2);
    const ctrlKInQueue = makeKeyEvent({ key: 'k', ctrlKey: true });
    dispatchGlobalShortcut(ctrlKInQueue, togglePlayback);
    expect(searchEl.focus).not.toHaveBeenCalled();

    // Esc 严格按优先级逐层关闭：居中弹窗 > 业务弹窗 > 队列抽屉 > 沉浸舞台
    appStore.qrModalPlatform = 'netease';
    const dlgPromise = confirmDialog('顶层确认');

    dispatchGlobalShortcut(makeKeyEvent({ key: 'Escape' }), togglePlayback);
    await expect(dlgPromise).resolves.toBe(false);
    expect(dialogState.current).toBeNull();
    expect(appStore.qrModalPlatform).toBe('netease');
    expect(appStore.queueOpen).toBe(true);
    expect(appStore.nowPlayingOpen).toBe(true);

    dispatchGlobalShortcut(makeKeyEvent({ key: 'Escape' }), togglePlayback);
    expect(appStore.qrModalPlatform).toBeNull();
    expect(appStore.queueOpen).toBe(true);
    expect(appStore.nowPlayingOpen).toBe(true);

    dispatchGlobalShortcut(makeKeyEvent({ key: 'Escape' }), togglePlayback);
    expect(appStore.queueOpen).toBe(false);
    expect(appStore.nowPlayingOpen).toBe(true);

    dispatchGlobalShortcut(makeKeyEvent({ key: 'Escape' }), togglePlayback);
    expect(appStore.nowPlayingOpen).toBe(false);
  });
});

describe('P1-3: DialogHost unmount cancels all pending dialogs and restores focus', () => {
  test('unmounting DialogHost resolves all queued dialogs to false and cleans up', async () => {
    const { app, doc } = mountClient({ name: 'home' }, [DialogHost]);
    const prevEl = new ElementStub('', 'button');
    doc.activeElement = prevEl;

    const p1 = confirmDialog('待决弹窗 1');
    const p2 = confirmDialog('待决弹窗 2');
    await nextTick();

    expect(dialogState.current?.message).toBe('待决弹窗 1');
    expect(dialogState.queue).toHaveLength(1);

    app.unmount();

    await expect(p1).resolves.toBe(false);
    await expect(p2).resolves.toBe(false);
    expect(dialogState.current).toBeNull();
    expect(dialogState.queue).toHaveLength(0);
    expect(prevEl.focus).toHaveBeenCalledTimes(1);
  });
});

describe('P2: SettingsView route sync and vertical tablist keyboard consistency', () => {
  test('clicking and vertical arrow keys sync route section via replace without pushing history, while ArrowRight/Left are ignored', async () => {
    const { app, root } = mountClient({ name: 'settings' }, [SettingsView]);

    const tabs = () => root.find((n) => n.props.role === 'tab');
    expect(tabs()).toHaveLength(7);

    // 点击「平台账号」同步路由 section，且不增加 history 长度
    const accountsTab = tabs().find((n) => n.props.id === 'settings-tab-accounts')!;
    await accountsTab.click();
    expect(currentRoute()).toEqual({ name: 'settings', section: 'accounts' });
    expect(appStore.history).toHaveLength(1);

    // ArrowRight / ArrowLeft 在 vertical tablist 下不切换
    await accountsTab.keydown('ArrowRight');
    expect(currentRoute()).toEqual({ name: 'settings', section: 'accounts' });
    await accountsTab.keydown('ArrowLeft');
    expect(currentRoute()).toEqual({ name: 'settings', section: 'accounts' });

    // ArrowDown 切到下一个分类「首页排序」并同步路由
    await accountsTab.keydown('ArrowDown');
    expect(currentRoute()).toEqual({ name: 'settings', section: 'home-order' });
    expect(appStore.history).toHaveLength(1);

    app.unmount();
  });
});
