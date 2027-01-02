import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString, type SSRContext } from 'vue/server-renderer';
import DialogHost from '../src/ui/components/DialogHost.vue';
import PlayerBar from '../src/ui/components/PlayerBar.vue';
import SidebarNav from '../src/ui/components/SidebarNav.vue';
import SettingsView from '../src/ui/views/SettingsView.vue';
import { appStore, navigate } from '../src/ui/state/appStore';
import {
  alertDialog,
  cancelAllDialogs,
  confirmDialog,
  dialogState,
  resolveCurrentDialog,
} from '../src/ui/state/dialog';

const ROOT = resolve(__dirname, '..');

afterEach(() => {
  cancelAllDialogs();
  navigate({ name: 'home' });
});

describe('Task 2: unified centered dialog service and component', () => {
  test('confirmDialog resolves true on confirm and false on cancel', async () => {
    const p1 = confirmDialog({
      title: '删除歌单',
      message: '确认删除？',
      confirmText: '删除',
      cancelText: '取消',
      tone: 'danger',
    });
    expect(dialogState.current?.title).toBe('删除歌单');
    expect(dialogState.current?.tone).toBe('danger');
    resolveCurrentDialog(true);
    await expect(p1).resolves.toBe(true);
    expect(dialogState.current).toBeNull();

    const p2 = confirmDialog('是否继续？');
    expect(dialogState.current?.mode).toBe('confirm');
    resolveCurrentDialog(false);
    await expect(p2).resolves.toBe(false);
  });

  test('alertDialog and queued dialogs resolve in FIFO order', async () => {
    const results: string[] = [];
    const p1 = alertDialog({ title: '提示', message: '第一条' }).then(() => {
      results.push('first');
    });
    const p2 = confirmDialog({ title: '二次确认', message: '第二条' }).then((ok) => {
      results.push(ok ? 'second:true' : 'second:false');
    });

    expect(dialogState.current?.message).toBe('第一条');
    expect(dialogState.queue).toHaveLength(1);

    resolveCurrentDialog(true);
    expect(dialogState.current?.message).toBe('第二条');
    resolveCurrentDialog(true);
    await Promise.all([p1, p2]);
    expect(results).toEqual(['first', 'second:true']);
  });

  test('resolveCurrentDialog isolates by dialog id: duplicate or stale id is no-op and does not leak to queued dialog', async () => {
    const p1 = confirmDialog({ title: '第一弹窗', message: '确认一？' });
    const p2 = confirmDialog({ title: '第二弹窗', message: '确认二？' });

    const firstId = dialogState.current!.id;
    const secondId = dialogState.queue[0].id;

    // 传入不匹配的 id（如后一个或不存在的 id）不得误关当前弹窗
    expect(resolveCurrentDialog(false, secondId)).toBe(false);
    expect(resolveCurrentDialog(true, firstId + 999)).toBe(false);
    expect(dialogState.current?.id).toBe(firstId);
    expect(dialogState.queue).toHaveLength(1);

    // 第一次用 firstId resolve 成功，切换到 secondId
    expect(resolveCurrentDialog(true, firstId)).toBe(true);
    expect(dialogState.current?.id).toBe(secondId);

    // 重复用已过期的 firstId resolve 必须 no-op，不能串扰到第二弹窗
    expect(resolveCurrentDialog(false, firstId)).toBe(false);
    expect(dialogState.current?.id).toBe(secondId);

    // 用正确的 secondId 关闭第二弹窗
    expect(resolveCurrentDialog(false, secondId)).toBe(true);
    expect(dialogState.current).toBeNull();

    await expect(p1).resolves.toBe(true);
    await expect(p2).resolves.toBe(false);
  });

  test('DialogHost SSR teleports danger alertdialog to body with high z-index', async () => {
    const p = confirmDialog({
      title: '退出平台账号',
      message: '确定退出并清除凭据？',
      confirmText: '退出登录',
      cancelText: '取消',
      tone: 'danger',
    });
    const ctx: SSRContext = {};
    await renderToString(createSSRApp(DialogHost), ctx);
    const body = ctx.teleports?.body ?? '';
    expect(body).toContain('role="alertdialog"');
    expect(body).toContain('aria-modal="true"');
    expect(body).toContain('退出平台账号');
    expect(body).toContain('确定退出并清除凭据？');
    expect(body).toContain('btn-danger-solid');
    expect(body).toContain('退出登录');
    expect(body).toContain('取消');
    resolveCurrentDialog(false);
    await expect(p).resolves.toBe(false);
  });
});

describe('Task 3 & 4: unified motion tokens, sidebar jank fix, and rounded app icon', () => {
  test('styles.css defines unified --motion-* tokens and reduced-motion fallbacks', () => {
    const css = readFileSync(resolve(ROOT, 'src/styles.css'), 'utf8');
    expect(css).toContain('--motion-ease:');
    expect(css).toContain('--motion-ease-exit:');
    expect(css).toContain('--motion-duration-fast:');
    expect(css).toContain('--motion-duration:');
    expect(css).toContain('--motion-duration-exit:');
    expect(css).toContain('--motion-duration-rail:');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain(".motion-modal-enter-active");
  });

  test('SidebarNav uses brand icon image, preserves fixed 4-button order, and avoids top/left/width/height transitions on utility buttons', async () => {
    const html = await renderToString(createSSRApp(SidebarNav));
    expect(html).toContain('class="brand-logo-img"');
    expect(html).toContain('>Echo<');

    const utilityStart = html.indexOf('aria-label="快捷功能入口"');
    const utilityHtml = html.slice(utilityStart);
    const idxTogether = utilityHtml.indexOf('aria-label="一起听"');
    const idxStats = utilityHtml.indexOf('aria-label="听歌统计"');
    const idxSettings = utilityHtml.indexOf('aria-label="设置"');
    const idxToggle = utilityHtml.indexOf('aria-controls="leftRail"');
    expect(idxTogether).toBeGreaterThan(-1);
    expect(idxStats).toBeGreaterThan(idxTogether);
    expect(idxSettings).toBeGreaterThan(idxStats);
    expect(idxToggle).toBeGreaterThan(idxSettings);

    const sfc = readFileSync(resolve(ROOT, 'src/ui/components/SidebarNav.vue'), 'utf8');
    const utilityBtnRule = sfc.match(/\.rail-utility-btn\s*\{[\s\S]*?\}/)?.[0] ?? '';
    expect(utilityBtnRule).toContain('translate3d');
    expect(utilityBtnRule).not.toMatch(/top\s+var\(/);
    expect(utilityBtnRule).not.toMatch(/left\s+var\(/);
    expect(utilityBtnRule).not.toMatch(/width\s+var\(/);
    expect(utilityBtnRule).not.toMatch(/height\s+var\(/);
  });

  test('generate.py preserves freeze_support and applies rounded corners; index.html uses favicon.png', () => {
    const py = readFileSync(resolve(ROOT, 'src-tauri/icons/generate.py'), 'utf8');
    expect(py).toContain('freeze_support()');
    expect(py).toContain('rounded_rectangle');
    expect(py).toContain('CORNER_RADIUS_RATIO = 0.22');

    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('./favicon.png');
  });
});

describe('Task 5: SettingsView master-detail layout', () => {
  test('renders left category menu with all 7 categories and right detail panel', async () => {
    navigate({ name: 'settings' });
    const html = await renderToString(createSSRApp(SettingsView));
    expect(html).toContain('aria-label="设置主分类"');
    for (const label of ['外观', '播放与歌词', '自定义音源', '平台账号', '首页排序', '通用与数据', '更新与关于']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('桌面主题');
  });

  test('deep-linking route section switches active settings category', async () => {
    appStore.history = [{ name: 'settings', section: 'about' }];
    appStore.historyIndex = 0;
    const aboutHtml = await renderToString(createSSRApp(SettingsView));
    expect(aboutHtml).toContain('检查更新');
    expect(aboutHtml).toContain('当前运行环境');

    appStore.history = [{ name: 'settings', section: 'accounts' }];
    appStore.historyIndex = 0;
    const accHtml = await renderToString(createSSRApp(SettingsView));
    expect(accHtml).toContain('刷新全部资料');
    expect(accHtml).toContain('粘贴 Cookie');
  });
});

describe('Task 6: PlayerBar removes only bottom-right lyrics stage button while keeping cover entry', () => {
  test('does not render bottom-right lyrics stage button while keeping cover trigger and core controls', async () => {
    const html = await renderToString(createSSRApp(PlayerBar));
    expect(html).not.toContain('title="逐字歌词舞台 (L)"');
    expect(html).not.toContain('aria-label="打开逐字歌词舞台"');
    expect(html).toContain('class="bar-cover-btn"');
    expect(html).toContain('aria-label="添加到本地歌单"');
    expect(html).toContain('aria-label="播放队列');
  });
});
