// 卸载后重装（数据已被清除、站点回到初始化向导）时，浏览器里仍保留着旧站点的主题、深色模式、
// 列表加载方式、评分、投稿草稿和首页缓存。这里只清理沁沫市场自己的键，避免影响同一域名下的其它应用。
const LOCAL_KEYS = [
  'admin_token',
  'site-theme',
  'theme',
  'site-theme-color',
  'xun_sidebar_collapsed',
  'xun_apps_list_mode',
  'xun_categories_list_mode',
  'submission-draft',
];
const LOCAL_PREFIXES = ['app-rating:', 'xun_'];

const SESSION_KEYS = [
  'site-access-unlocked',
  'yysc_apps_cache',
  'yysc_cats_cache',
  'yysc_banners_cache',
  'yysc_notices_cache',
  'yysc_settings_cache',
  'yysc_catalog_filter',
  'yysc_active_cat',
  'yysc_active_platform',
];
const SESSION_PREFIXES = ['yysc_', 'download-access-token:'];

// 服务端 data.json 里的实例 id；卸载清除数据重装后会变，用它判断浏览器里是不是上一套站点的旧偏好。
const INSTANCE_KEY = 'site-instance-id';

function removeKeys(store: Storage, keys: string[], prefixes: string[]): boolean {
  const targets: string[] = [];
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key) continue;
      if (keys.includes(key) || prefixes.some(prefix => key.startsWith(prefix))) targets.push(key);
    }
    for (const key of targets) store.removeItem(key);
  } catch {
    // 浏览器禁用存储时忽略
  }
  return targets.length > 0;
}

function clearStaleClientState(): boolean {
  if (typeof window === 'undefined') return false;
  let changed = false;
  try { changed = removeKeys(window.localStorage, LOCAL_KEYS, LOCAL_PREFIXES) || changed; } catch { /* ignore */ }
  try { changed = removeKeys(window.sessionStorage, SESSION_KEYS, SESSION_PREFIXES) || changed; } catch { /* ignore */ }
  return changed;
}

/**
 * 把服务端站点实例 id 与浏览器里的记录对齐：
 * - 实例 id 变了（卸载重装 / 恢复另一份数据）：清掉旧站点的主题、深色模式、缓存等；
 * - 浏览器还没有记录、且服务端处于首次初始化：说明是全新安装，同样清一次旧残留；
 * - 浏览器还没有记录、但服务端已初始化：属于从旧版本升级，保留现有主题偏好。
 * 返回 true 表示清理过数据，调用方需要刷新页面让主题等重新初始化。
 */
export function reconcileClientInstance(instanceId: unknown, setupRequired: boolean): boolean {
  if (typeof instanceId !== 'string' || !instanceId) return false;
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem(INSTANCE_KEY);
    if (stored === instanceId) return false;
    const shouldClear = Boolean(stored) || setupRequired;
    const changed = shouldClear ? clearStaleClientState() : false;
    window.localStorage.setItem(INSTANCE_KEY, instanceId);
    return changed;
  } catch {
    return false;
  }
}
