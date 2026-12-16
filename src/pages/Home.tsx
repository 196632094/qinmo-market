import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import { AppData, Category, Banner, Notice, SiteSettings } from '../types';
import AppCard from '../components/AppCard';
import Navbar from '../components/Navbar';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, ChevronDown, Megaphone, Upload, Search, Monitor, Settings, Info, Moon, Sun, PanelLeftClose, PanelLeftOpen, SlidersHorizontal } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getApiUrl, getAssetUrl } from '../utils/api';
import { SITE_ICON, SITE_NAME, INITIAL_SITE_TITLE, INITIAL_SITE_LOGO } from '../utils/siteBrand';
import { AppCardSkeleton, Skeleton } from '../components/Skeleton';
import { PageTransition } from '../components/PageTransition';
import SubmissionModal from '../components/SubmissionModal';
import FilterModal from '../components/FilterModal';
import { useInfiniteScroll, type ListMode } from '../utils/listMode';
import { useBackground } from '../components/BackgroundProvider';
import { useTheme } from '../context/ThemeContext';
import { useAdminRoute } from '../context/AdminRouteContext';
import { useCatalogFilter } from '../context/CatalogFilterContext';
import { buildCategoryTree, categoryAncestors, type CategoryNode } from '../utils/categories';

const SIDEBAR_COLLAPSED_KEY = 'xun_sidebar_collapsed';
const easeOut = [0.22, 1, 0.36, 1] as const;
// 侧边栏收放时文字只做透明度过渡，配合宽度动画，不位移不闪现；
// 收起后文字直接不占位，否则图标会被挤到左边、右边留一大块空白
const labelClass = (collapsed: boolean) =>
  `whitespace-nowrap transition-opacity duration-200 ${collapsed ? 'hidden' : 'opacity-100'}`;

// 分类标签行：顶级一行，选中的上级分类的子分类再各占一行，最多三级；统一靠左对齐
const CategoryChipRow: React.FC<{
  layoutId: string;
  items: { id: number; name: string }[];
  activeCategory: string;
  onSelect: (name: string) => void;
  className?: string;
  size?: 'md' | 'sm';
}> = ({ layoutId, items, activeCategory, onSelect, className = '', size = 'md' }) => (
  <div className={`scrollbar-hide flex flex-nowrap overflow-x-auto px-5 pb-2 md:hidden ${className}`}>
    <div className="flex flex-nowrap gap-2.5">
      {items.map(cat => {
        const active = activeCategory === cat.name;
        return (
          <motion.button
            type="button"
            key={cat.id}
            onClick={() => onSelect(cat.name)}
            whileTap={{ scale: 0.94 }}
            className={`relative isolate shrink-0 whitespace-nowrap rounded-full border font-medium transition-colors ${size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'} ${active ? 'border-primary text-white shadow-soft' : 'border-gray-100 bg-white text-gray-600 hover:border-primary/25 hover:text-primary dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'}`}
            aria-pressed={active}
          >
            {active && <motion.span layoutId={layoutId} className="absolute inset-0 -z-10 rounded-full bg-primary" transition={{ type: 'spring', stiffness: 380, damping: 28 }} />}
            <span>{cat.name}</span>
          </motion.button>
        );
      })}
    </div>
  </div>
);

// 桌面侧边栏的分类节点：子分类默认收起，只有点箭头才展开；文字随侧边栏收放淡入淡出
const SidebarCategory: React.FC<{
  node: CategoryNode;
  activeCategory: string;
  expandedIds: string[];
  collapsed: boolean;
  onSelect: (node: CategoryNode) => void;
  onToggle: (id: string) => void;
}> = ({ node, activeCategory, expandedIds, collapsed, onSelect, onToggle }) => {
  const active = activeCategory === node.name;
  const hasChildren = node.children.length > 0;
  const expanded = expandedIds.includes(String(node.id));

  return (
    <div>
      <div className="relative flex items-center">
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => onSelect(node)}
          aria-pressed={active}
          title={collapsed ? node.name : undefined}
          style={{ paddingLeft: collapsed ? 0 : 16 + node.depth * 18, paddingRight: collapsed ? 0 : 36 }}
          className={`relative isolate flex flex-1 items-center gap-3 rounded-xl py-3 text-left font-medium transition-[padding,background-color,color] duration-300 ease-out ${collapsed ? 'mx-auto h-11 w-11 flex-none justify-center p-0' : ''} ${node.depth > 0 ? 'text-sm' : ''} ${active ? 'text-white' : 'text-gray-600 hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700'}`}
        >
          {active && <motion.span layoutId="desktop-category-active" className="absolute inset-0 -z-10 rounded-xl bg-primary shadow-soft" transition={{ type: 'spring', stiffness: 380, damping: 28 }} />}
          {collapsed ? (
            // 收起时用分类名首字代替小圆点，一眼看得出是哪个分类
            <span className="text-sm font-semibold leading-none">{node.name.trim().charAt(0)}</span>
          ) : (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-60" />
          )}
          <span className={labelClass(collapsed)}>{node.name}</span>
        </motion.button>
        {hasChildren && (
          <button
            type="button"
            onClick={() => onToggle(String(node.id))}
            aria-expanded={expanded}
            aria-label={`${expanded ? '收起' : '展开'}「${node.name}」的子分类`}
            tabIndex={collapsed ? -1 : undefined}
            className={`absolute right-1.5 z-10 rounded-lg p-1.5 text-gray-400 transition-opacity duration-200 hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700 ${collapsed ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
          >
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {!collapsed && hasChildren && expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: easeOut }}
            className="overflow-hidden"
          >
            <div className="mt-1 space-y-1">
              {node.children.map(child => (
                <SidebarCategory
                  key={child.id}
                  node={child}
                  activeCategory={activeCategory}
                  expandedIds={expandedIds}
                  collapsed={collapsed}
                  onSelect={onSelect}
                  onToggle={onToggle}
                />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const variants = {
  enter: (direction: number) => ({
    x: direction > 0 ? '100%' : '-100%',
    opacity: 1
  }),
  center: {
    zIndex: 1,
    x: 0,
    opacity: 1
  },
  exit: (direction: number) => ({
    zIndex: 0,
    x: direction < 0 ? '100%' : '-100%',
    opacity: 1
  })
};

const globalAppsCache: { [key: string]: AppData[] } = {};
// 带搜索词的结果单独标记，只保留最近几条；否则每输入一个字都往缓存和 sessionStorage 里塞一整份列表，
// 越用 stringify 越大，最后把主线程卡住、存储配额也会爆
const searchCacheKeys = new Set<string>();
let appCacheOrder: string[] = [];

function rememberAppsCache(key: string, data: AppData[], isSearch: boolean) {
  globalAppsCache[key] = data;
  if (isSearch) searchCacheKeys.add(key);
  else searchCacheKeys.delete(key);
  appCacheOrder = appCacheOrder.filter(item => item !== key);
  appCacheOrder.push(key);
  let searchKept = 0;
  let filterKept = 0;
  for (let i = appCacheOrder.length - 1; i >= 0; i--) {
    const item = appCacheOrder[i];
    if (searchCacheKeys.has(item)) {
      if (searchKept >= 3) {
        delete globalAppsCache[item];
        searchCacheKeys.delete(item);
        appCacheOrder.splice(i, 1);
        continue;
      }
      searchKept += 1;
    } else {
      if (filterKept >= 9) {
        delete globalAppsCache[item];
        appCacheOrder.splice(i, 1);
        continue;
      }
      filterKept += 1;
    }
  }
}

// 只把非搜索的筛选结果持久化到 sessionStorage，避免搜索词产生的临时缓存被写进去
function persistAppsCache() {
  try {
    const persisted: { [key: string]: AppData[] } = {};
    for (const key of appCacheOrder) {
      if (!searchCacheKeys.has(key) && globalAppsCache[key]) persisted[key] = globalAppsCache[key];
    }
    sessionStorage.setItem('yysc_apps_cache', JSON.stringify(persisted));
  } catch (e) {
    // 存储不可用时保留内存缓存即可
  }
}

// 分类标签也用模块级缓存，避免每次返回首页都空白等接口
let globalCategoriesCache: Category[] = [];
let globalBannersCache: Banner[] = [];
let globalBannersLoaded = false;
let globalNoticesCache: Notice[] = [];
// 首屏用服务端内联的品牌信息兜底，避免站名 / Logo 先闪默认值；sessionStorage 缓存随后覆盖
let globalSettingsCache: SiteSettings = { title: INITIAL_SITE_TITLE, logo: INITIAL_SITE_LOGO };
let globalCurrentPage = 1;
// 上次的筛选条件，跨组件挂载保留：只有它变了才把页码重置到 1
let globalPrevFilterKey: string | null = null;
// Add sessionStorage persistence for cache
try {
  const savedCache = sessionStorage.getItem('yysc_apps_cache');
  if (savedCache) {
    const parsedCache = JSON.parse(savedCache);
    if (parsedCache && typeof parsedCache === 'object') {
      Object.assign(globalAppsCache, parsedCache);
      appCacheOrder = Object.keys(parsedCache);
    }
  }
  const savedCats = sessionStorage.getItem('yysc_cats_cache');
  if (savedCats) globalCategoriesCache = JSON.parse(savedCats);
  const savedBanners = sessionStorage.getItem('yysc_banners_cache');
  if (savedBanners) globalBannersCache = JSON.parse(savedBanners);
  const savedNotices = sessionStorage.getItem('yysc_notices_cache');
  if (savedNotices) globalNoticesCache = JSON.parse(savedNotices);
  // 站点设置也缓存：轮播图开关这类设置下次进首页直接是上次的值，不会先显示再收起
  const savedSettings = sessionStorage.getItem('yysc_settings_cache');
  if (savedSettings) globalSettingsCache = JSON.parse(savedSettings);
} catch (e) {
  // Ignore parsing errors
}

const Home: React.FC = () => {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();

  // 通过分享链接 / 二维码打开主页时记录访问（按来源区分 link / qr），并清掉地址栏参数
  useEffect(() => {
    if (!search) return;
    const params = new URLSearchParams(search);
    const code = params.get('share');
    if (!code) return;
    const via = params.get('via') === 'qr' ? 'qr' : 'link';
    axios.post(`${getApiUrl()}/share/${encodeURIComponent(code)}/visit`, { via }).catch(() => {});
    params.delete('share');
    params.delete('via');
    const rest = params.toString();
    window.history.replaceState(window.history.state, '', `${pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
  }, [search, pathname]);
  const adminRoute = useAdminRoute();
  const previousPath = useRef(pathname);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const reduceMotion = useReducedMotion();
  const { isDark, setIsDark } = useTheme();
  // 分类、系统、排序都放在筛选上下文里，首页和筛选弹窗共用
  const { filter, setFilter } = useCatalogFilter();
  const activeCategory = filter.category;
  const activePlatform = filter.platform;
  const activeSort = filter.sort;
  const setActiveCategory = (name: string) => setFilter({ category: name });
  const [searchTerm, setSearchTerm] = useState('');
  // 实际发请求用的搜索词：输入时只更新输入框，停顿一下再发请求，避免逐字发请求、逐字重排列表
  const [appliedSearch, setAppliedSearch] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'; } catch (e) { return false; }
  });
  // 展开的分类 id；默认全部收起，只有点箭头才展开
  const [expandedCategories, setExpandedCategories] = useState<string[]>([]);
  
  useEffect(() => {
    const next = searchTerm.trim();
    if (next === appliedSearch) return;
    const timer = window.setTimeout(() => setAppliedSearch(next), 260);
    return () => window.clearTimeout(timer);
  }, [searchTerm, appliedSearch]);

  // Use cache if available
  const cacheKey = `${activeCategory}-${appliedSearch}-${activePlatform}-${activeSort}`;
  const hasCache = !!globalAppsCache[cacheKey];
  
  const [apps, setApps] = useState<AppData[]>(globalAppsCache[cacheKey] || []);
  const [loadingApps, setLoadingApps] = useState(!globalAppsCache[cacheKey]?.length);
  const [isFirstLoad, setIsFirstLoad] = useState(!hasCache);
  const [appsError, setAppsError] = useState(false);
  const [appsRetry, setAppsRetry] = useState(0);
  
  const [categories, setCategories] = useState<Category[]>(globalCategoriesCache);
  const [banners, setBanners] = useState<Banner[]>(globalBannersCache);
  const [bannersLoaded, setBannersLoaded] = useState(globalBannersLoaded);
  const [notices, setNotices] = useState<Notice[]>(globalNoticesCache);
  const noticeContainerRef = React.useRef<HTMLDivElement>(null);
  const noticeContentRef = React.useRef<HTMLDivElement>(null);
  const [shouldScroll, setShouldScroll] = useState(false);

  const [siteSettings, setSiteSettings] = useState<SiteSettings>(globalSettingsCache);
  
  const bannersEnabled = siteSettings.showBanners === true;

  // Carousel State
  const [[page, direction], setPage] = useState([0, 0]);
  const currentBannerIndex = banners.length > 0 ? ((page % banners.length) + banners.length) % banners.length : 0;

  const [showAbout, setShowAbout] = useState(false);
  
  // Submission dialog
  const [showSubmission, setShowSubmission] = useState(false);
  // Filter dialog
  const [showFilter, setShowFilter] = useState(false);
  // 应用列表的加载方式由后台系统设置的开关决定：分页或滚动加载
  const listMode: ListMode = siteSettings.listMode === 'scroll' ? 'scroll' : 'page';
  // 桌面端列表在 #main-content 里滚动，手机端是整页滚动
  const [scrollRoot, setScrollRoot] = useState<string | undefined>(() =>
    window.matchMedia('(min-width: 768px)').matches ? '#main-content' : undefined);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)');
    const onChange = (event: MediaQueryListEvent) => setScrollRoot(event.matches ? '#main-content' : undefined);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const { enableApiBackground } = useBackground();

  // 分类树：侧边栏按层级缩进，移动端顶级一行、选中后逐级显示子分类
  const categoryTree = useMemo(() => buildCategoryTree(categories.filter(c => c.name !== '全部')), [categories]);
  const activeAncestors = useMemo(() => categoryAncestors(categories, activeCategory), [categories, activeCategory]);
  const secondLevelCategories = useMemo(() => {
    const root = activeAncestors[0];
    return root ? categoryTree.find(node => String(node.id) === String(root.id))?.children ?? [] : [];
  }, [activeAncestors, categoryTree]);
  const thirdLevelCategories = useMemo(() => {
    const parent = activeAncestors[1];
    return parent ? secondLevelCategories.find(node => String(node.id) === String(parent.id))?.children ?? [] : [];
  }, [activeAncestors, secondLevelCategories]);

  const toggleCategory = (id: string) => {
    setExpandedCategories(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  };

  // 点分类只做选中，不展开子分类（展开只由箭头控制）
  const selectCategory = (name: string) => setActiveCategory(name);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(globalCurrentPage);
  const ITEMS_PER_PAGE = 10;

  const { visible, sentinel, hasMore } = useInfiniteScroll(apps.length, listMode === 'scroll', cacheKey, ITEMS_PER_PAGE, scrollRoot);
  const displayedApps = listMode === 'scroll'
    ? apps.slice(0, visible)
    : apps.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

  const API_URL = getApiUrl();

  useEffect(() => {
    if (pathname === '/' && adminRoute && previousPath.current.replace(/\/$/, '') === adminRoute) {
      setCatalogRevision(revision => revision + 1);
    }
    previousPath.current = pathname;
  }, [pathname, adminRoute]);

  useEffect(() => {
    if (pathname === '/') document.title = siteSettings.title || SITE_NAME;
  }, [pathname, siteSettings.title]);

  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, sidebarCollapsed ? '1' : '0'); } catch (e) { /* ignore */ }
  }, [sidebarCollapsed]);

  // 记住分页，返回首页时停在同一页
  useEffect(() => {
    globalCurrentPage = currentPage;
  }, [currentPage]);

  useEffect(() => {
    // Fetch Categories
    axios.get(`${API_URL}/categories`)
      .then(res => {
        const list = [{ id: 0, name: '全部' }, ...res.data];
        setCategories(list);
        // 之前选的分类如果被删掉了就退回全部
        setFilter({ category: list.some(category => category.name === filter.category) ? filter.category : '全部' });
        globalCategoriesCache = list;
        try { sessionStorage.setItem('yysc_cats_cache', JSON.stringify(list)); } catch (e) { /* ignore */ }
      })
      .catch(err => console.error(err));

    // Fetch Notices
    axios.get(`${API_URL}/notices`)
      .then(res => {
        setNotices(res.data);
        globalNoticesCache = res.data;
        try { sessionStorage.setItem('yysc_notices_cache', JSON.stringify(res.data)); } catch (e) { /* ignore */ }
      })
      .catch(err => console.error(err));

    // Fetch Settings
    axios.get(`${API_URL}/settings`)
      .then(res => {
          setSiteSettings(res.data);
          globalSettingsCache = res.data;
          try { sessionStorage.setItem('yysc_settings_cache', JSON.stringify(res.data)); } catch (e) { /* ignore */ }
      })
      .catch(err => console.error(err));
  }, [catalogRevision]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (activeCategory !== '全部') params.append('category', activeCategory);
    if (appliedSearch) params.append('search', appliedSearch);
    if (activePlatform !== '全部') params.append('platform', activePlatform);
    if (activeSort) params.append('sort', activeSort);

    // 记录本次请求是不是因为筛选条件变化触发的
    const filterKey = `${activeCategory}|${appliedSearch}|${activePlatform}|${activeSort}`;
    const filterChanged = globalPrevFilterKey !== filterKey;
    globalPrevFilterKey = filterKey;

    setLoadingApps(true);
    setAppsError(false);

    // 换筛选条件时页码回到第 1 页，但必须和“换成新列表”在同一次渲染里更新：
    // 若条件一变就单独 setCurrentPage(1)，旧分类的数据会先按第 1 页重排一次，
    // 等接口回来又重排一次，卡片会连着跳两下
    // 有缓存时静默刷新：不显示骨架/遮罩，也不禁用点击，避免返回首页时"白屏+点不了"
    const cached = globalAppsCache[cacheKey];
    if (cached) {
        setApps(cached);
        if (filterChanged) setCurrentPage(1);
        setIsFirstLoad(false);
    }

    const controller = new AbortController();
    axios.get(`${API_URL}/apps`, { params, signal: controller.signal })
      .then(res => {
          if (controller.signal.aborted) return;
          setApps(res.data);
          if (filterChanged) {
              setCurrentPage(1);
          } else {
              setCurrentPage(page => Math.min(page, Math.max(1, Math.ceil(res.data.length / ITEMS_PER_PAGE))));
          }
          rememberAppsCache(cacheKey, res.data, Boolean(appliedSearch));
          // 搜索请求不写 sessionStorage，只有常规筛选才持久化，且只写最近几条
          if (!appliedSearch) persistAppsCache();
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        console.error(err);
        if (!cached?.length) {
          setApps([]);
          setAppsError(true);
        }
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setLoadingApps(false);
        setIsFirstLoad(false);
      });

    return () => controller.abort();
  }, [activeCategory, appliedSearch, activePlatform, activeSort, catalogRevision, appsRetry]);

  // Check if notices need scrolling：resize 时合到一帧里量一次，避免拖动窗口反复布局
  useEffect(() => {
    let frame = 0;
    const checkScroll = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            if (noticeContainerRef.current && noticeContentRef.current) {
                const containerWidth = noticeContainerRef.current.clientWidth;
                const contentWidth = noticeContentRef.current.scrollWidth;
                setShouldScroll(contentWidth > containerWidth);
            }
        });
    };
    checkScroll();
    window.addEventListener('resize', checkScroll, { passive: true });
    return () => {
        if (frame) cancelAnimationFrame(frame);
        window.removeEventListener('resize', checkScroll);
    };
  }, [notices]);

  useEffect(() => {
    if (!bannersEnabled) return;
    // Fetch Banners
    axios.get(`${API_URL}/banners`)
      .then(res => {
        setBanners(res.data);
        globalBannersCache = res.data;
        try { sessionStorage.setItem('yysc_banners_cache', JSON.stringify(res.data)); } catch (e) { /* ignore */ }
      })
      .catch(err => console.error(err))
      .finally(() => {
        globalBannersLoaded = true;
        setBannersLoaded(true);
      });
  }, [bannersEnabled, catalogRevision]);

  // Auto-rotate banner：只在首页且页面可见时轮播；被详情页 / 后台盖住时停掉，
  // 否则首页在底下每隔 5 秒重渲染并播放一次轮播动画，会周期性拖卡前台和后台
  useEffect(() => {
    if (!bannersEnabled || banners.length <= 1 || pathname !== '/') return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      paginate(1);
    }, 5000);
    return () => clearInterval(timer);
  }, [bannersEnabled, banners.length, pathname]);

  const paginate = (newDirection: number) => {
    // Functional updates prevent the auto-rotate timer from reusing a stale page.
    setPage(([currentPage]) => [currentPage + newDirection, newDirection]);
  };

  const handleBannerClick = (banner: Banner) => {
      if (banner.actionType === 'link' && banner.actionValue) {
          window.open(banner.actionValue, '_blank', 'noopener,noreferrer');
      } else if (banner.actionType === 'app' && banner.actionValue) {
          navigate(`/app/${banner.actionValue}`);
      }
  };

  useEffect(() => {
    if (!showAbout) return;
    const previousOverflow = document.body.style.overflow;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowAbout(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleEscape);
    };
  }, [showAbout]);

  return (
    <PageTransition className={`min-h-[100svh] transition-colors duration-300 pb-10 md:pb-0 flex flex-col md:flex-row ${enableApiBackground ? '' : 'app-shell'}`}>
      {/* contents：不生成盒子，避免 sticky 导航栏被父容器高度限制而无法吸顶 */}
      <div className="contents md:hidden">
         <Navbar onSearch={setSearchTerm} onUpload={() => setShowSubmission(true)} onFilter={() => setShowFilter(true)} searchTerm={searchTerm} settings={siteSettings} />
      </div>

      {/* Desktop Sidebar */}
      <div className={`hidden md:flex flex-col h-[100dvh] sticky top-0 border-r border-gray-100 dark:border-gray-700 overflow-x-hidden overflow-y-auto transition-[width] duration-300 ease-out ${sidebarCollapsed ? 'w-20 p-3' : 'w-64 xl:w-72 p-5'} ${enableApiBackground ? 'bg-white/90 dark:bg-gray-800/90 backdrop-blur-xl' : 'bg-white dark:bg-gray-800'}`}>
          <div className={`flex items-center gap-3 mb-6 ${sidebarCollapsed ? 'flex-col justify-center gap-2' : 'px-2'}`}>
              <img src={getAssetUrl(siteSettings.logo || SITE_ICON)} className="h-10 w-10 shrink-0 rounded-xl object-cover" alt="" loading="eager" decoding="sync" fetchPriority="high" />
              <span className={`flex-1 overflow-hidden font-bold text-2xl text-gray-800 dark:text-white ${labelClass(sidebarCollapsed)}`}>
                {siteSettings.title || SITE_NAME}
              </span>
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => setSidebarCollapsed(collapsed => !collapsed)}
                aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
                title={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
                className="shrink-0 rounded-xl p-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700"
              >
                {sidebarCollapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
              </motion.button>
          </div>
          
          {/* 搜索框和收起的搜索按钮叠在同一个位置，靠透明度交叉过渡，不会跳动 */}
          <div className="relative mb-6 h-11">
              <input 
                id="desktop-app-search"
                type="search" 
                aria-label="搜索应用"
                placeholder="搜索应用..." 
                value={searchTerm}
                tabIndex={sidebarCollapsed ? -1 : undefined}
                className={`h-full w-full rounded-2xl border border-gray-200 bg-gray-50 py-3 pl-11 pr-12 text-sm text-gray-900 outline-none transition-[opacity,border-color,background-color,box-shadow] duration-200 placeholder:text-gray-400 focus:border-primary/40 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:focus:bg-gray-900 ${sidebarCollapsed ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              <Search className={`pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition-opacity duration-200 dark:text-gray-500 ${sidebarCollapsed ? 'opacity-0' : 'opacity-100'}`} />
              {/* 筛选入口：点开是筛选弹窗 */}
              <button
                type="button"
                onClick={() => setShowFilter(true)}
                aria-label="筛选"
                title="筛选"
                tabIndex={sidebarCollapsed ? -1 : undefined}
                className={`absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-xl text-gray-400 transition-[opacity,background-color,color] duration-200 hover:bg-primary/10 hover:text-primary ${sidebarCollapsed ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSidebarCollapsed(false);
                  window.setTimeout(() => document.getElementById('desktop-app-search')?.focus(), 320);
                }}
                aria-label="展开侧边栏并搜索"
                title="搜索应用"
                tabIndex={sidebarCollapsed ? undefined : -1}
                className={`absolute inset-0 m-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-200 bg-gray-50 text-gray-500 transition-[opacity,border-color,color] duration-200 hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-gray-900 ${sidebarCollapsed ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
              >
                <Search className="h-5 w-5" />
              </button>
          </div>

          <nav className="space-y-2 flex-1">
              <motion.button 
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setActiveCategory('全部')}
                  aria-pressed={activeCategory === '全部'}
                  title={sidebarCollapsed ? '全部应用' : undefined}
                  className={`relative isolate flex w-full items-center gap-3 rounded-xl py-3 text-left font-medium transition-colors ${sidebarCollapsed ? 'mx-auto h-11 w-11 flex-none justify-center p-0' : 'px-4'} ${activeCategory === '全部' ? 'text-white' : 'text-gray-600 hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700'}`}
              >
                  {activeCategory === '全部' && <motion.span layoutId="desktop-category-active" className="absolute inset-0 -z-10 rounded-xl bg-primary shadow-soft" transition={{ type: 'spring', stiffness: 380, damping: 28 }} />}
                  <Monitor className="h-5 w-5 shrink-0" />
                  <span className={labelClass(sidebarCollapsed)}>全部应用</span>
              </motion.button>
              {categoryTree.map(node => (
                  <SidebarCategory
                    key={node.id}
                    node={node}
                    activeCategory={activeCategory}
                    expandedIds={expandedCategories}
                    collapsed={sidebarCollapsed}
                    onSelect={selected => selectCategory(selected.name)}
                    onToggle={toggleCategory}
                  />
              ))}
          </nav>

          <div className="mt-6 space-y-2 border-t border-gray-100 pt-5 dark:border-gray-700">
              <motion.button type="button" whileHover={{ x: sidebarCollapsed ? 0 : 3 }} whileTap={{ scale: 0.98 }} onClick={() => setIsDark(!isDark)} title={sidebarCollapsed ? (isDark ? '切换亮色' : '切换深色') : undefined} className={`flex w-full items-center gap-3 overflow-hidden rounded-xl text-gray-600 transition-colors hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700/60 ${sidebarCollapsed ? 'mx-auto h-11 w-11 flex-none justify-center p-0' : 'px-4 py-2.5'}`}>
                  {isDark ? <Sun className="h-5 w-5 shrink-0" /> : <Moon className="h-5 w-5 shrink-0" />}
                  <span className={`font-medium ${labelClass(sidebarCollapsed)}`}>{isDark ? '切换亮色' : '切换深色'}</span>
              </motion.button>
              <motion.button type="button" whileHover={{ x: sidebarCollapsed ? 0 : 3 }} whileTap={{ scale: 0.98 }} onClick={() => setShowSubmission(true)} title={sidebarCollapsed ? '应用投稿' : undefined} className={`flex w-full items-center gap-3 overflow-hidden rounded-xl text-gray-600 transition-colors hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700/60 ${sidebarCollapsed ? 'mx-auto h-11 w-11 flex-none justify-center p-0' : 'px-4 py-2.5'}`}>
                  <Upload className="h-5 w-5 shrink-0" />
                  <span className={`font-medium ${labelClass(sidebarCollapsed)}`}>应用投稿</span>
              </motion.button>
              {siteSettings.showAdminLink !== false && adminRoute && (
                <motion.button type="button" whileHover={{ x: sidebarCollapsed ? 0 : 3 }} whileTap={{ scale: 0.98 }} onClick={() => navigate(adminRoute)} title={sidebarCollapsed ? '管理后台' : undefined} className={`flex w-full items-center gap-3 overflow-hidden rounded-xl text-gray-600 transition-colors hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700/60 ${sidebarCollapsed ? 'mx-auto h-11 w-11 flex-none justify-center p-0' : 'px-4 py-2.5'}`}>
                    <Settings className="h-5 w-5 shrink-0" />
                    <span className={`font-medium ${labelClass(sidebarCollapsed)}`}>管理后台</span>
                </motion.button>
              )}
              <motion.button type="button" whileHover={{ x: sidebarCollapsed ? 0 : 3 }} whileTap={{ scale: 0.98 }} onClick={() => setShowAbout(true)} title={sidebarCollapsed ? '关于我们' : undefined} className={`flex w-full items-center gap-3 overflow-hidden rounded-xl text-gray-600 transition-colors hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700/60 ${sidebarCollapsed ? 'mx-auto h-11 w-11 flex-none justify-center p-0' : 'px-4 py-2.5'}`}>
                  <Info className="h-5 w-5 shrink-0" />
                  <span className={`font-medium ${labelClass(sidebarCollapsed)}`}>关于我们</span>
              </motion.button>
          </div>
      </div>

      {/* Main Content Area */}
      <div id="main-content" className="min-w-0 flex-1 md:h-[100dvh] md:overflow-y-auto">
      
      {/* Notice Bar */}
      {notices && notices.length > 0 && (
        <div className="mx-5 mt-4 flex items-center gap-2 overflow-hidden rounded-xl border border-primary/10 bg-primary/5 px-4 py-2.5 text-sm font-medium text-primary dark:border-primary/20 dark:bg-primary/10 dark:text-primary-300 md:mx-10 md:mt-6">
            <Megaphone className="w-4 h-4 shrink-0 animate-pulse" />
            <div className="flex-1 overflow-hidden relative h-6" ref={noticeContainerRef}>
                <div 
                    ref={noticeContentRef}
                    className={`${shouldScroll ? 'animate-marquee absolute top-0' : ''} whitespace-nowrap`}
                    style={shouldScroll ? { animationDuration: `${Math.max(15, (notices || []).map(n => n.content).join('   |   ').length * 0.2)}s` } : {}}
                >
                    {(notices || []).map((n, i) => <span key={i}>{n.content}{i < notices.length - 1 ? '   |   ' : ''}</span>)}
                </div>
            </div>
        </div>
      )}

      {/* Banner Area (Carousel) */}
      <AnimatePresence initial={false}>
      {bannersEnabled && (!bannersLoaded || banners.length > 0) && (
      <motion.div
        key="banner-area"
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        transition={{ duration: 0.34, ease: easeOut }}
        className="overflow-hidden"
      >
      <div className="px-5 md:px-10 mt-4 md:mt-6">
        <div className="group relative aspect-[2/1] w-full overflow-hidden rounded-[24px] border border-gray-100 bg-gray-100 shadow-soft dark:border-gray-800 dark:bg-gray-800 md:aspect-[3.5/1]">
          <AnimatePresence initial={false} custom={direction}>
            {banners.length > 0 ? (
                <motion.div
                    key={page}
                    custom={direction}
                    variants={variants}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={{
                        x: { type: "spring", stiffness: 300, damping: 30 }
                    }}
                    drag="x"
                    dragConstraints={{ left: 0, right: 0 }}
                    dragElastic={1}
                    onDragEnd={(_, { offset }) => {
                        const swipe = offset.x;
                        if (swipe < -50) {
                            paginate(1);
                        } else if (swipe > 50) {
                            paginate(-1);
                        }
                    }}
                    onClick={() => handleBannerClick(banners[currentBannerIndex])}
                    className={`absolute inset-0 flex items-center justify-center ${banners[currentBannerIndex].actionType !== 'none' ? 'cursor-pointer' : ''}`}
                >
                    <img 
                        src={getAssetUrl(banners[currentBannerIndex].image)} 
                        alt={banners[currentBannerIndex].title}
                        className="w-full h-full object-cover"
                        draggable={false}
                    />
                    {banners[currentBannerIndex].title && (
                        <>
                            <div className="absolute inset-0 bg-gray-950/20"></div>
                            <div className="absolute inset-0 flex items-center justify-center z-10 text-center text-white p-4">
                                <h2 className="text-2xl md:text-4xl font-bold drop-shadow-lg">{banners[currentBannerIndex].title}</h2>
                            </div>
                        </>
                    )}
                </motion.div>
            ) : (
                <div className="h-full w-full animate-pulse bg-gray-200/70 dark:bg-gray-800" role="status" aria-label="正在加载轮播内容" />
            )}
          </AnimatePresence>
          
          {banners.length > 1 && (
            <>
                <button 
                    type="button"
                    aria-label="上一张轮播图"
                    onClick={(e) => { e.stopPropagation(); paginate(-1); }}
                    className="absolute left-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/25 p-2 text-white opacity-0 backdrop-blur-md transition-all hover:bg-white/40 focus:opacity-100 group-hover:opacity-100"
                >
                    <ChevronLeft className="w-6 h-6" />
                </button>
                <button 
                    type="button"
                    aria-label="下一张轮播图"
                    onClick={(e) => { e.stopPropagation(); paginate(1); }}
                    className="absolute right-4 top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/25 p-2 text-white opacity-0 backdrop-blur-md transition-all hover:bg-white/40 focus:opacity-100 group-hover:opacity-100"
                >
                    <ChevronRight className="w-6 h-6" />
                </button>
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2 z-10">
                    {banners.map((banner, idx) => (
                        <button
                            type="button"
                            key={banner.id}
                            aria-label={`切换到轮播图 ${idx + 1}`}
                            aria-current={idx === currentBannerIndex}
                            onClick={(e) => {
                                e.stopPropagation();
                                setPage([idx, idx >= currentBannerIndex ? 1 : -1]);
                            }}
                            className={`h-2 rounded-full transition-all active:scale-90 ${idx === currentBannerIndex ? 'w-6 bg-white' : 'w-2 bg-white/60 hover:bg-white/80'}`}
                        />
                    ))}
                </div>
            </>
          )}
        </div>
      </div>
      </motion.div>
      )}
      </AnimatePresence>

      {/* Mobile Categories (Hidden on Desktop) */}
      <CategoryChipRow
        layoutId="mobile-category-active"
        items={[{ id: 0, name: '全部' }, ...categoryTree]}
        activeCategory={activeCategory}
        onSelect={setActiveCategory}
        className="mt-5"
      />
      {/* 每行子分类上方标出它属于哪个上级，避免分不清二级和三级 */}
      {secondLevelCategories.length > 0 && activeAncestors[0] && (
        <div className="md:hidden">
          <button
            type="button"
            onClick={() => setActiveCategory(activeAncestors[0].name)}
            className={`mb-1 block px-5 text-[11px] font-medium transition-colors ${activeCategory === activeAncestors[0].name ? 'text-primary' : 'text-gray-400 hover:text-primary'}`}
          >
            {activeAncestors[0].name} 的子分类
          </button>
          <CategoryChipRow
            layoutId="mobile-subcategory-active"
            items={secondLevelCategories}
            activeCategory={activeCategory}
            onSelect={setActiveCategory}
            size="sm"
          />
        </div>
      )}
      {thirdLevelCategories.length > 0 && activeAncestors[1] && (
        <div className="md:hidden">
          <button
            type="button"
            onClick={() => setActiveCategory(activeAncestors[1].name)}
            className={`mb-1 block px-5 text-[11px] font-medium transition-colors ${activeCategory === activeAncestors[1].name ? 'text-primary' : 'text-gray-400 hover:text-primary'}`}
          >
            {activeAncestors[1].name} 的子分类
          </button>
          <CategoryChipRow
            layoutId="mobile-subcategory2-active"
            items={thirdLevelCategories}
            activeCategory={activeCategory}
            onSelect={setActiveCategory}
            size="sm"
          />
        </div>
      )}

      {/* App Grid */}
      <div className="mt-4 px-5 md:mt-8 md:px-10">
          <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-xl md:text-2xl font-bold text-gray-800 dark:text-white flex items-center gap-2 min-w-0">
                  <span className="w-2 h-8 shrink-0 bg-primary rounded-full"></span>
                  {activeCategory === '全部' ? '热门应用' : (
                    <span className="flex min-w-0 flex-wrap items-center gap-1">
                      {activeAncestors.map((category, index) => (
                        <React.Fragment key={category.id}>
                          {index > 0 && <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />}
                          <button
                            type="button"
                            onClick={() => setActiveCategory(category.name)}
                            className={`truncate transition-colors ${index === activeAncestors.length - 1 ? 'text-gray-800 dark:text-white' : 'text-gray-400 hover:text-primary'}`}
                          >
                            {category.name}
                          </button>
                        </React.Fragment>
                      ))}
                    </span>
                  )}
              </h2>
              {!loadingApps && !appsError && <span className="hidden shrink-0 text-sm text-gray-500 dark:text-gray-400 sm:inline">共 {apps.length} 个应用</span>}
          </div>
          
          <motion.div
            className="relative grid grid-cols-2 gap-3 md:gap-5 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
            // 只有真的在等新数据（这个筛选没有缓存）时才压暗；命中缓存的静默刷新列表立刻可看，不该变淡
            animate={{ opacity: loadingApps && !isFirstLoad && !hasCache ? 0.68 : 1 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
            {/* 只有卡片参与 popLayout。占位、空结果和错误提示始终撑开网格，避免刷新时页脚上移。 */}
            {apps.length > 0 ? (
              <AnimatePresence mode="popLayout">
                {displayedApps.map((app, index) => {
                  if (!app) return null;
                  return (
                    <motion.div
                      key={app.id || index}
                      layout
                      // 进场/退场只动透明度和位移，不做 blur 滤镜：卡片移动时 blur 每帧都要重绘，
                      // 实测切分类的过程中会掉帧，看上去就是卡片挪到一半"顿一下"
                      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98, transition: { duration: 0.14, delay: 0 } }}
                      transition={reduceMotion ? { duration: 0.01 } : {
                        type: 'spring', stiffness: 330, damping: 23, delay: Math.min(index, 8) * 0.028,
                        // 换位只由这一层负责（卡片内层不再挂 layout），用接近临界阻尼的弹簧、且不延迟：
                        // 两层各自做布局动画会叠成"先窜出去再慢慢挪"的两段跳，且欠阻尼会过冲回弹
                        layout: { type: 'spring', stiffness: 380, damping: 40 },
                      }}
                    >
                      <AppCard app={app} />
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            ) : loadingApps && isFirstLoad ? (
              Array.from({ length: ITEMS_PER_PAGE }, (_, i) => <AppCardSkeleton key={i} />)
            ) : appsError ? (
              <div className="surface-panel col-span-full flex flex-col items-center gap-3 px-6 py-12 text-center" role="status">
                <p className="font-medium text-gray-600 dark:text-gray-300">应用列表加载失败</p>
                <button type="button" className="text-sm font-semibold text-primary" onClick={() => setAppsRetry(count => count + 1)}>重新加载</button>
              </div>
            ) : (
              <div className="surface-panel col-span-full flex flex-col items-center px-6 py-12 text-center" role="status" aria-busy={loadingApps}>
                {loadingApps ? (
                  <>
                    <span className="sr-only">正在加载应用</span>
                    <Skeleton variant="circular" className="mb-3 h-6 w-6" />
                    <Skeleton className="h-6 w-32" />
                    <Skeleton className="mt-1 h-5 w-40" />
                  </>
                ) : (
                  <>
                    <Search className="mb-3 h-6 w-6 text-gray-400" />
                    <p className="font-medium text-gray-600 dark:text-gray-300">没有找到相关应用</p>
                    <p className="mt-1 text-sm text-gray-400">试试其他关键词或分类</p>
                  </>
                )}
              </div>
            )}
          </motion.div>

          {/* 滚动加载的触底提示 */}
          {listMode === 'scroll' && apps.length > 0 && (
            <div ref={sentinel} className="py-8 text-center text-xs text-gray-400">
              {hasMore ? (
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
                  正在加载更多（已显示 {displayedApps.length} / {apps.length}）
                </span>
              ) : `已显示全部 ${apps.length} 个应用`}
            </div>
          )}
      </div>

      {/* Pagination Controls */}
      {listMode === 'page' && apps.length > ITEMS_PER_PAGE && (
          <div className="flex justify-center items-center gap-4 mt-12 mb-12 px-4 flex-wrap">
              <button 
                  onClick={() => {
                      setCurrentPage(prev => Math.max(1, prev - 1));
                      document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'smooth' });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  disabled={currentPage === 1}
                  className="p-3 rounded-xl bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                  <ChevronLeft className="w-5 h-5" />
              </button>
              
              <div className="flex items-center gap-2 bg-white dark:bg-gray-800 px-4 py-2 rounded-xl shadow-sm">
                  <span className="text-base font-medium text-gray-600 dark:text-gray-400 whitespace-nowrap">
                      第 {currentPage} / {Math.ceil(apps.length / ITEMS_PER_PAGE)} 页
                  </span>
                  <div className="w-px h-4 bg-gray-200 dark:bg-gray-700 mx-1"></div>
                  <input 
                    type="number" 
                    min="1"
                    max={Math.ceil(apps.length / ITEMS_PER_PAGE)}
                    className="w-12 text-center bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-sm py-1 focus:outline-none focus:ring-2 focus:ring-primary/50"
                    placeholder="Go"
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            const val = parseInt((e.target as HTMLInputElement).value);
                            const maxPage = Math.ceil(apps.length / ITEMS_PER_PAGE);
                            if (val >= 1 && val <= maxPage) {
                                setCurrentPage(val);
                                document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'smooth' });
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                                (e.target as HTMLInputElement).value = '';
                            }
                        }
                    }}
                  />
              </div>

              <button 
                  onClick={() => {
                      setCurrentPage(prev => Math.min(Math.ceil(apps.length / ITEMS_PER_PAGE), prev + 1));
                      document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'smooth' });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  disabled={currentPage === Math.ceil(apps.length / ITEMS_PER_PAGE)}
                  className="p-3 rounded-xl bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                  <ChevronRight className="w-5 h-5" />
              </button>
          </div>
      )}

      {/* Mobile Footer (Hidden on Desktop) */}
      <button
        type="button"
        className="w-full py-8 text-center text-sm text-gray-400 transition-colors hover:text-primary dark:text-gray-500 md:hidden"
        onClick={() => setShowAbout(true)}
      >
        关于我们
      </button>

      </div>

      {/* About Modal */}
      <AnimatePresence>
        {showAbout && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-gray-950/50 flex items-center justify-center z-50 p-4 safe-area-inset-bottom" 
            onClick={() => setShowAbout(false)}
          >
              <motion.div 
                initial={{ scale: 0.9, opacity: 0, y: 20 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.9, opacity: 0, y: 20 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="m-auto w-full max-w-sm space-y-4 rounded-[24px] border border-gray-100 bg-white p-6 text-center shadow-lift dark:border-gray-700 dark:bg-gray-800"
                role="dialog"
                aria-modal="true"
                aria-labelledby="about-dialog-title"
                onClick={e => e.stopPropagation()}
              >
                  <h3 id="about-dialog-title" className="text-xl font-bold text-gray-800 dark:text-white">关于开发者</h3>
                  <div className="space-y-3 text-gray-600 dark:text-gray-300 py-2">
                      <p className="font-medium text-lg">B站XXLL吖</p>
                      <p>
                          个人主页: <a href="https://m.bilibili.com/space/1817900521" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">点击跳转</a>
                      </p>
                      <p>QQ: 2778873603</p>
                  </div>
                  <motion.button 
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setShowAbout(false)} 
                    className="w-full bg-primary text-white py-2.5 rounded-lg font-bold active:scale-95 transition-transform"
                  >
                    关闭
                  </motion.button>
              </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <SubmissionModal
        open={showSubmission}
        onClose={() => setShowSubmission(false)}
        categories={categories}
      />

      <FilterModal isOpen={showFilter} onClose={() => setShowFilter(false)} />
    </PageTransition>
  );
};

export default Home;
