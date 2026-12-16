import axios from 'axios';
import { getApiUrl } from './api';

export const SITE_NAME = '沁沫市场';
export const SITE_ICON = '/site-icon.png?v=2';

// 服务端在 HTML 的 <meta name="site-brand"> 里注入了真实站点品牌（CSP 禁止内联 script，故用 meta）。
// 首屏同步从 DOM 读取，避免"先渲染默认站名/图标、异步请求回来再闪成真实值"的问题。
function readInjectedBrand(): { title?: string; logo?: string } | undefined {
  if (typeof document === 'undefined') return undefined;
  const meta = document.querySelector('meta[name="site-brand"]');
  const raw = meta ? meta.getAttribute('content') : null;
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const injected = readInjectedBrand();
const injectedTitle = injected && typeof injected.title === 'string' && injected.title.trim() ? injected.title.trim() : '';
export const INITIAL_SITE_TITLE = injectedTitle || SITE_NAME;
export const INITIAL_SITE_LOGO = injected && typeof injected.logo === 'string' && injected.logo ? injected.logo : '';

let cachedSiteTitle: string | null = injectedTitle || null;

// 站点名称必须由后台「网站名称」设置决定，不能写死。
// 服务端已内联时直接返回，否则兜底请求一次；进程内缓存避免重复请求。
export const getSiteTitle = async (): Promise<string> => {
  if (cachedSiteTitle !== null) return cachedSiteTitle;
  let title = SITE_NAME;
  try {
    const res = await axios.get(`${getApiUrl()}/settings`);
    const fetched = typeof res.data?.title === 'string' ? res.data.title.trim() : '';
    if (fetched) title = fetched;
  } catch {
    // 读取失败时保留内置默认值
  }
  cachedSiteTitle = title;
  return title;
};
