export interface SharePosterConfig {
  image: string;
  blur: number;
  dim: number;
  jump: string;
}

export const DEFAULT_POSTER_CONFIG: SharePosterConfig = { image: '', blur: 0, dim: 45, jump: '' };

// 根据跳转设置生成最终分享地址，并自动带上分享码与来源（link / qr）
// 跳转位置只支持默认目标（应用详情 / 站点主页）与站点主页
export function resolveShareTargetUrl(options: {
  kind: 'app' | 'site';
  appId?: number | null;
  code: string;
  via: 'link' | 'qr';
  jump?: string;
}): string {
  const { kind, appId, code, via } = options;
  const jump = options.jump === 'site' ? 'site' : '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  let path = '';
  if (jump === 'site' || kind === 'site') {
    path = `${base}/`;
  } else {
    path = `${base}/app/${appId ?? ''}`;
  }
  const url = new URL(path, origin);
  url.searchParams.set('share', code);
  url.searchParams.set('via', via);
  return url.toString();
}
