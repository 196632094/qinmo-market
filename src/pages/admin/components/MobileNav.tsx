import React, { useState } from 'react';
import { 
  LayoutGrid, Layers, Image as ImageIcon, MessageSquare, 
  Bell, FileText, Settings, LogOut, BarChart3, 
  MoreHorizontal, Moon, Sun, Home, ShieldCheck, Inbox, Globe2, Share2
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTheme } from '../../../context/ThemeContext';
import ThemeSwitcher from '../../../components/ThemeSwitcher';
import { useNavigate } from 'react-router-dom';

interface MobileNavProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onLogout: () => void;
}

const mainItems = [
  { id: 'analytics', label: '概览', icon: BarChart3 },
  { id: 'apps', label: '应用', icon: LayoutGrid },
  { id: 'submissions', label: '审核', icon: FileText },
];

const secondaryItems = [
  { id: 'drafts', label: '草稿', icon: Inbox },
  { id: 'categories', label: '分类', icon: Layers },
  { id: 'banners', label: '轮播', icon: ImageIcon },
  { id: 'comments', label: '评论', icon: MessageSquare },
  { id: 'notices', label: '公告', icon: Bell },
  { id: 'shares', label: '分享', icon: Share2 },
  { id: 'security', label: '安全', icon: ShieldCheck },
  { id: 'external', label: '外网', icon: Globe2 },
  { id: 'settings', label: '设置', icon: Settings },
];

const MobileNav: React.FC<MobileNavProps> = ({ activeTab, setActiveTab, onLogout }) => {
  const [showMore, setShowMore] = useState(false);
  const navigate = useNavigate();
  const { isDark, setIsDark } = useTheme();

  return (
    <>
      {/* Overlay */}
      <AnimatePresence>
        {showMore && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowMore(false)}
            className="fixed inset-0 bg-gray-950/50 z-40 md:hidden"
          />
        )}
      </AnimatePresence>

      {/* Drawer */}
      <AnimatePresence>
        {showMore && (
          <motion.div
            initial={{ y: '100%', opacity: 0.7, filter: 'blur(8px)' }}
            animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
            exit={{ y: '100%', opacity: 0.7, filter: 'blur(6px)' }}
            transition={{ type: 'spring', stiffness: 340, damping: 28 }}
            className="fixed bottom-0 left-0 right-0 z-50 max-h-[75dvh] overflow-y-auto rounded-t-[28px] border-t border-gray-100 bg-white shadow-lift dark:border-gray-800 dark:bg-gray-900 md:hidden"
          >
            <div className="p-4 grid grid-cols-4 gap-4">
              {secondaryItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <motion.button
                    key={item.id}
                    whileTap={{ scale: 0.95 }}
                    onClick={() => {
                      setActiveTab(item.id);
                      setShowMore(false);
                    }}
                    className={`flex flex-col items-center gap-2 p-3 rounded-xl transition-all ${
                      isActive 
                        ? 'bg-primary/10 text-primary' 
                        : 'text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800'
                    }`}
                  >
                    <Icon className="w-6 h-6" />
                    <span className="text-xs font-medium">{item.label}</span>
                  </motion.button>
                );
              })}
              
              <motion.button
                whileTap={{ scale: 0.95 }}
                onClick={() => setIsDark(!isDark)}
                className="flex flex-col items-center gap-2 p-3 rounded-xl text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all"
              >
                {isDark ? <Sun className="w-6 h-6" /> : <Moon className="w-6 h-6" />}
                <span className="text-xs font-medium">{isDark ? '亮色' : '深色'}</span>
              </motion.button>
              
              <motion.button
                type="button"
                whileTap={{ scale: 0.95 }}
                onClick={() => { setShowMore(false); navigate('/'); }}
                className="flex flex-col items-center gap-2 rounded-xl p-3 text-gray-500 transition-colors hover:bg-primary/5 hover:text-primary"
              >
                <Home className="h-6 w-6" />
                <span className="text-xs font-medium">首页</span>
              </motion.button>
              
              <motion.button
                whileTap={{ scale: 0.95 }}
                onClick={onLogout}
                className="flex flex-col items-center gap-2 p-3 rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-all"
              >
                <LogOut className="w-6 h-6" />
                <span className="text-xs font-medium">退出</span>
              </motion.button>
            </div>
            <div className="border-t border-gray-100 px-2 py-2 dark:border-gray-800">
              <ThemeSwitcher variant="inline" />
            </div>
            <div className="h-20" /> {/* Spacer */}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Nav */}
      <div className="pb-safe shadow-up fixed bottom-0 left-0 right-0 z-50 flex items-center justify-around border-t border-gray-100 bg-white/90 px-2 py-2 backdrop-blur-xl dark:border-gray-800 dark:bg-gray-900/90 md:hidden">
        {mainItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <motion.button
              type="button"
              key={item.id}
              whileTap={{ scale: 0.92 }}
              onClick={() => {
                setActiveTab(item.id);
                setShowMore(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-1 flex-col items-center gap-1 rounded-xl p-2 transition-colors ${isActive ? 'text-primary' : 'text-gray-400 dark:text-gray-500'}`}
            >
              {/* 抽屉打开时高亮归「更多」，同一时刻只允许存在一个高亮块 */}
              {isActive && !showMore && <motion.span layoutId="mobile-admin-active" className="absolute inset-0 rounded-xl bg-primary/10" transition={{ type: 'spring', stiffness: 400, damping: 28 }} />}
              <Icon className="relative h-6 w-6" />
              <span className="relative text-[10px] font-medium">{item.label}</span>
            </motion.button>
          );
        })}
        
        <motion.button
          type="button"
          whileTap={{ scale: 0.92 }}
          onClick={() => setShowMore(!showMore)}
          aria-expanded={showMore}
          aria-label="更多管理功能"
          className={`relative flex flex-1 flex-col items-center gap-1 rounded-xl p-2 transition-colors ${showMore || (!mainItems.some(item => item.id === activeTab) && secondaryItems.some(i => i.id === activeTab)) ? 'text-primary' : 'text-gray-400 dark:text-gray-500'}`}
        >
          {(showMore || (!mainItems.some(item => item.id === activeTab) && secondaryItems.some(i => i.id === activeTab))) && <motion.span layoutId="mobile-admin-active" className="absolute inset-0 rounded-xl bg-primary/10" transition={{ type: 'spring', stiffness: 400, damping: 28 }} />}
          <MoreHorizontal className="relative h-6 w-6" />
          <span className="relative text-[10px] font-medium">更多</span>
        </motion.button>
      </div>
    </>
  );
};

export default MobileNav;
