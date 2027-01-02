import { PLATFORMS, type PlatformId, type SourceScript } from '../../core';
import { QQPlaylistSyncError } from '../../core/accountPlaylists';

export interface PlatformMeta {
  id: PlatformId;
  label: string;
  color: string;
  isXimalaya: boolean;
  supportsQrLogin: boolean;
}

const PLATFORM_COLOR_MAP: Record<string, string> = {
  qq: '#31C27C',
  qqmusic: '#31C27C',
  netease: '#E03E36',
  kugou: '#1888F5',
  kuwo: '#E59A00',
  bilibili: '#FB7299',
  bili: '#FB7299',
  migu: '#E83A84',
  ximalaya: '#F86442',
  xm: '#F86442',
  youtube: '#FF2D2D',
  yt: '#FF2D2D',
  local: '#64748B',
};

const PLATFORM_LIGHT_FG_MAP: Record<string, string> = {
  qq: '#15804B',
  qqmusic: '#15804B',
  netease: '#C4231B',
  kugou: '#0D68C4',
  kuwo: '#A86D00',
  bilibili: '#C43B66',
  bili: '#C43B66',
  migu: '#BE1E65',
  ximalaya: '#C94121',
  xm: '#C94121',
  youtube: '#CC1818',
  yt: '#CC1818',
  local: '#475569',
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `var(--accent-soft)`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `var(--accent-soft)`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function normalizePlatformKey(id: string | undefined | null): string {
  return String(id ?? '').trim().toLowerCase();
}

export function isXimalayaPlatform(id: string | undefined | null): boolean {
  const key = normalizePlatformKey(id);
  return key === 'ximalaya' || key === 'xm' || key.includes('ximalaya');
}

export function isLocalPlatform(id: string | undefined | null): boolean {
  return normalizePlatformKey(id) === 'local';
}

export function isQrLoginPlatformId(id: string | undefined | null): boolean {
  const key = normalizePlatformKey(id);
  return (
    key === 'qq' ||
    key === 'qqmusic' ||
    key === 'kugou' ||
    key === 'netease' ||
    key === 'bilibili' ||
    key === 'bili' ||
    key === 'ximalaya' ||
    key === 'xm'
  );
}

export function getPlatformLabel(id: string | undefined | null): string {
  const found = PLATFORMS.find((p) => p.id === id);
  if (found) return found.label;
  const key = normalizePlatformKey(id);
  const fallback: Record<string, string> = {
    kugou: '酷狗',
    kuwo: '酷我',
    netease: '网易云',
    bilibili: '哔哩哔哩',
    bili: '哔哩哔哩',
    migu: '咪咕',
    qq: 'QQ音乐',
    qqmusic: 'QQ音乐',
    ximalaya: '喜马拉雅',
    xm: '喜马拉雅',
    youtube: 'YouTube',
    yt: 'YouTube',
    local: '本地',
  };
  return fallback[key] || String(id || '未知平台');
}

export function getPlatformColor(id: string | undefined | null): string {
  const key = normalizePlatformKey(id);
  return PLATFORM_COLOR_MAP[key] || 'var(--accent)';
}

export function getPlatformBadgeStyle(id: string | undefined | null): Record<string, string> {
  const key = normalizePlatformKey(id);
  const color = PLATFORM_COLOR_MAP[key];
  if (!color) {
    return {
      '--platform-color': 'var(--accent)',
      '--platform-fg-light': 'var(--accent)',
      '--platform-bg': 'var(--accent-soft)',
    };
  }
  return {
    '--platform-color': color,
    '--platform-fg-light': PLATFORM_LIGHT_FG_MAP[key] || color,
    '--platform-bg': hexToRgba(color, 0.14),
  };
}

export function getAllPlatformMetas(): PlatformMeta[] {
  return PLATFORMS.map((p) => ({
    id: p.id,
    label: p.label,
    color: getPlatformColor(p.id),
    isXimalaya: isXimalayaPlatform(p.id),
    supportsQrLogin: isQrLoginPlatformId(p.id),
  }));
}

/** 五平台扫码登录顺序：QQ / 酷狗 / 网易云 / B站 / 喜马拉雅 */
export function getQrLoginPlatforms(): PlatformMeta[] {
  const priority = ['qq', 'qqmusic', 'kugou', 'netease', 'bilibili', 'bili', 'ximalaya', 'xm'];
  return getAllPlatformMetas()
    .filter((p) => p.supportsQrLogin)
    .sort((a, b) => {
      const ia = priority.indexOf(normalizePlatformKey(a.id));
      const ib = priority.indexOf(normalizePlatformKey(b.id));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
}

export function getQrScanAppHint(platformId: string): string {
  const key = normalizePlatformKey(platformId);
  if (key === 'qq' || key === 'qqmusic') return '请使用手机 QQ 扫描二维码并在手机上确认登录';
  if (key === 'kugou') return '请使用酷狗音乐 App 扫描二维码并在手机上确认登录';
  if (key === 'netease') return '请使用网易云音乐 App 扫描二维码并在手机上确认登录';
  if (key === 'bilibili' || key === 'bili') return '请使用哔哩哔哩 App 扫描二维码并在手机上确认登录';
  if (key === 'ximalaya' || key === 'xm') return '请使用喜马拉雅 App 扫描二维码（等待扫码期间请保持窗口开启）';
  return `请使用${getPlatformLabel(platformId)} App 扫描二维码登录`;
}

export function formatTime(seconds: number | undefined | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatDurationChinese(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 分钟';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${Math.max(1, totalMin)} 分钟`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours} 小时 ${mins} 分钟` : `${hours} 小时`;
}

export function formatListeningDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 秒';
  const totalSec = Math.round(seconds);
  if (totalSec <= 0) return '0 秒';
  if (totalSec < 60) return `${totalSec} 秒`;
  const totalMin = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (totalMin < 60) {
    return remSec > 0 ? `${totalMin} 分 ${remSec} 秒` : `${totalMin} 分钟`;
  }
  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return remMin > 0 ? `${hours} 小时 ${remMin} 分` : `${hours} 小时`;
}

export function formatPlayCount(count: number | string | undefined | null): string {
  const n = typeof count === 'string' ? Number(count) : count;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '';
  if (n >= 100000000) return `${(n / 100000000).toFixed(1).replace(/\.0$/, '')}亿`;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(Math.round(n));
}

export function formatGreeting(now: Date = new Date()): { title: string; subtitle: string } {
  const hour = now.getHours();
  let title = '你好';
  if (hour >= 5 && hour <= 10) title = '早上好～';
  else if (hour >= 11 && hour <= 12) title = '午安～';
  else if (hour >= 13 && hour <= 17) title = '下午好～';
  else if (hour >= 18 && hour <= 22) title = '晚上好～';
  else title = '夜深了，记得早点休息';

  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const subtitle = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${weekdays[now.getDay()]}`;
  return { title, subtitle };
}

export function toChineseError(err: unknown, fallback = '操作失败，请稍后重试'): string {
  if (!err) return fallback;
  // A provider message such as "session timeout" can accompany a precise code and stage.
  if (err instanceof QQPlaylistSyncError) return err.message;
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
  const msg = raw.trim();
  if (!msg) return fallback;
  if (/failed to fetch|networkerror|network request failed/i.test(msg)) {
    return '网络连接失败，请检查网络或跨域限制后重试';
  }
  if (/timeout|timed out|abort/i.test(msg)) {
    return '请求超时，请稍后重试';
  }
  return msg;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
}

export interface FormattedProbeInfo {
  status: 'unknown' | 'ok' | 'timeout' | 'fail';
  label: string;
}

export function formatProbeInfo(probe: SourceScript['probe']): FormattedProbeInfo {
  if (!probe) {
    return { status: 'unknown', label: '未探活' };
  }
  const msText =
    typeof probe.elapsedMs === 'number' && Number.isFinite(probe.elapsedMs)
      ? ` · ${Math.round(probe.elapsedMs)}ms`
      : '';
  const reason = (probe.message ?? '').trim();
  if (probe.status === 'available') {
    return { status: 'ok', label: `可用${msText}` };
  }
  if (probe.status === 'timeout') {
    return { status: 'timeout', label: `超时${msText}` };
  }
  return { status: 'fail', label: reason ? `不可用 · ${reason}` : `不可用${msText}` };
}

export function formatSourceOrigin(origin: string): string {
  const low = normalizePlatformKey(origin);
  if (low === 'default' || low.includes('gitee') || low.includes('builtin')) return '默认源';
  if (low.startsWith('http://') || low.startsWith('https://') || low === 'url') return '链接导入';
  if (low === 'paste' || low === 'manual') return '粘贴脚本';
  return origin || '自定义';
}
