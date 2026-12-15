import React from 'react';
import { Search, Settings, Moon, Sun, Upload, SlidersHorizontal } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getAssetUrl } from '../utils/api';
import { SITE_ICON, SITE_NAME } from '../utils/siteBrand';
import { useTheme } from '../context/ThemeContext';
import type { SiteSettings } from '../types';
import { useAdminRoute } from '../context/AdminRouteContext';

interface NavbarProps {
  onSearch?: (term: string) => void;
  onUpload?: () => void;
  onFilter?: () => void;
  searchTerm?: string;
  settings: SiteSettings;
}

const Navbar: React.FC<NavbarProps> = ({ onSearch, onUpload, onFilter, searchTerm = '', settings }) => {
  const navigate = useNavigate();
  const adminRoute = useAdminRoute();
  const { isDark, setIsDark } = useTheme();
  const logoUrl = settings.logo || SITE_ICON;
  const title = settings.title || SITE_NAME;
  const showAdminLink = settings.showAdminLink !== false;

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-gray-100/80 bg-white/90 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] shadow-sm backdrop-blur-xl transition-colors duration-300 dark:border-gray-800 dark:bg-gray-900/90">
        <div className="flex h-10 items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex min-w-0 items-center gap-2.5 rounded-xl text-left active:scale-[0.98]"
          aria-label="返回首页"
        >
          <img src={getAssetUrl(logoUrl)} alt="" className="h-9 w-9 rounded-xl object-cover" loading="eager" decoding="sync" fetchPriority="high" />
          <span className="truncate text-base font-bold tracking-tight text-gray-900 dark:text-white">{title}</span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {onUpload && (
            <button type="button" onClick={onUpload} className="icon-button" title="应用投稿" aria-label="应用投稿">
              <Upload className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsDark(!isDark)}
            className="icon-button"
            title={isDark ? '切换亮色' : '切换深色'}
            aria-label={isDark ? '切换亮色' : '切换深色'}
          >
            {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
          {showAdminLink && adminRoute && (
            <button type="button" onClick={() => navigate(adminRoute)} className="icon-button" title="管理后台" aria-label="管理后台">
              <Settings className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>
      </header>

      {/* 搜索框放在吸顶栏外面：随页面滚走，不占用固定高度 */}
      {onSearch && (
        <div className="relative mx-4 mt-3">
          <label htmlFor="mobile-app-search" className="sr-only">搜索应用</label>
          <input
            id="mobile-app-search"
            type="search"
            placeholder="搜索应用、工具或游戏"
            value={searchTerm}
            className="h-11 w-full rounded-2xl border border-gray-200/80 bg-gray-50 py-2 pl-11 pr-12 text-sm text-gray-900 outline-none transition-all placeholder:text-gray-400 focus:border-primary/40 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-700 dark:bg-gray-800 dark:text-white dark:focus:bg-gray-800"
            onChange={(e) => onSearch(e.target.value)}
          />
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          {onFilter && (
            <button
              type="button"
              onClick={onFilter}
              aria-label="筛选"
              title="筛选"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-xl text-gray-400 transition-colors hover:bg-primary/10 hover:text-primary"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </>
  );
};

export default Navbar;
