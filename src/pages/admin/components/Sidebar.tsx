import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  LayoutGrid, Layers, Image as ImageIcon, MessageSquare, 
  Bell, FileText, Settings, LogOut, BarChart3, Moon, Sun, Home, ShieldCheck, Inbox, Globe2, Share2
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useBackground } from '../../../components/BackgroundProvider';
import { useAdmin } from '../context/AdminContext';
import { getAssetUrl } from '../../../utils/api';
import { SITE_ICON, SITE_NAME } from '../../../utils/siteBrand';
import { useTheme } from '../../../context/ThemeContext';
import ThemeSwitcher from '../../../components/ThemeSwitcher';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onLogout: () => void;
}

const menuItems = [
  { id: 'analytics', label: '数据概览', icon: BarChart3 },
  { id: 'apps', label: '应用管理', icon: LayoutGrid },
  { id: 'drafts', label: '草稿箱', icon: Inbox },
  { id: 'categories', label: '分类管理', icon: Layers },
  { id: 'banners', label: '轮播管理', icon: ImageIcon },
  { id: 'comments', label: '评论管理', icon: MessageSquare },
  { id: 'notices', label: '公告管理', icon: Bell },
  { id: 'submissions', label: '投稿审核', icon: FileText },
  { id: 'shares', label: '分享管理', icon: Share2 },
  { id: 'security', label: '访问安全', icon: ShieldCheck },
  { id: 'external', label: '外网访问', icon: Globe2 },
  { id: 'settings', label: '系统设置', icon: Settings },
];

const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, onLogout }) => {
  const { enableApiBackground } = useBackground();
  const navigate = useNavigate();
  const { siteSettings, fetchSettings } = useAdmin();
  const { isDark, setIsDark } = useTheme();

  // 挂载与页面重新可见时都刷新站点设置，确保侧边栏站名 / Logo 始终跟随后台「网站名称」，不会停在旧值
  useEffect(() => {
    fetchSettings();
    const onVisible = () => { if (document.visibilityState === 'visible') fetchSettings(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`hidden md:flex flex-col w-64 border-r border-gray-100 dark:border-gray-700 h-[100dvh] sticky top-0 ${enableApiBackground ? 'bg-white/80 dark:bg-gray-800/80 backdrop-blur-md' : 'bg-white dark:bg-gray-800'}`}>
      <div className="p-6 flex items-center gap-3">
        <img src={getAssetUrl(siteSettings.logo || SITE_ICON)} className="h-10 w-10 shrink-0 rounded-xl object-cover" alt="" />
        <h1 className="text-xl font-bold text-gray-800 dark:text-white truncate">{siteSettings.title || SITE_NAME}</h1>
      </div>

      <nav className="flex-1 px-4 space-y-2 overflow-y-auto">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <motion.button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              whileHover={{ scale: 1.02, x: 4 }}
              whileTap={{ scale: 0.98 }}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${
                isActive 
                  ? 'bg-primary text-white shadow-soft' 
                  : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700/50'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="font-medium">{item.label}</span>
            </motion.button>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-gray-100 p-4 dark:border-gray-700">
        <ThemeSwitcher variant="inline" />
        <motion.button
          type="button"
          whileHover={{ scale: 1.01, x: 3 }}
          whileTap={{ scale: 0.98 }}
          onClick={() => navigate('/')}
          className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-gray-600 transition-colors hover:bg-primary/5 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700/50"
        >
          <Home className="h-5 w-5" />
          <span className="font-medium">返回网站首页</span>
        </motion.button>
        <motion.button
          whileHover={{ scale: 1.02, x: 4 }}
          whileTap={{ scale: 0.98 }}
          onClick={() => setIsDark(!isDark)}
          className="w-full flex items-center gap-3 px-4 py-3 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700/50 rounded-xl transition-colors"
        >
          {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          <span className="font-medium">{isDark ? '切换亮色' : '切换深色'}</span>
        </motion.button>

        <motion.button
          whileHover={{ scale: 1.02, x: 4 }}
          whileTap={{ scale: 0.98 }}
          onClick={onLogout}
          className="w-full flex items-center gap-3 px-4 py-3 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl transition-colors"
        >
          <LogOut className="w-5 h-5" />
          <span className="font-medium">退出登录</span>
        </motion.button>
      </div>
    </div>
  );
};

export default Sidebar;
