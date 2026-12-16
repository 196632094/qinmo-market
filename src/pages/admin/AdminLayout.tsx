import React, { useState, useEffect } from 'react';
import { useAdmin } from './context/AdminContext';
import AdminLogin from './AdminLogin';
import Sidebar from './components/Sidebar';
import MobileNav from './components/MobileNav';
import { AnimatePresence, motion } from 'framer-motion';
import { useBackground } from '../../components/BackgroundProvider';
import { getAssetUrl } from '../../utils/api';
import { SITE_ICON } from '../../utils/siteBrand';

// Views
import Dashboard from './views/Dashboard';
import Apps from './views/Apps';
import Drafts from './views/Drafts';
import Categories from './views/Categories';
import Banners from './views/Banners';
import Comments from './views/Comments';
import Notices from './views/Notices';
import Submissions from './views/Submissions';
import Settings from './views/Settings';
import Security from './views/Security';
import ExternalAccess from './views/ExternalAccess';
import Shares from './views/Shares';

const AdminLayout: React.FC = () => {
  const { token, logout, fetchDownloads, fetchVisits, fetchComments, fetchNotices, fetchSubmissions, siteSettings } = useAdmin();
  const [activeTab, setActiveTab] = useState('analytics');
  const { enableApiBackground } = useBackground();

  // 后台是整屏固定布局：登录后锁住文档滚动，只让内容区滚动，避免手机浏览器出现内外两条滚动条
  useEffect(() => {
    if (!token) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.overscrollBehavior = prevBodyOverscroll;
    };
  }, [token]);

  // Effect to fetch data on tab change
  useEffect(() => {
    if (!token) return;
    if (activeTab === 'analytics') {
      fetchDownloads(1);
      fetchVisits(1);
    } else if (activeTab === 'comments') {
      fetchComments();
    } else if (activeTab === 'notices') {
      fetchNotices();
    } else if (activeTab === 'submissions') {
      fetchSubmissions(1);
    }
  }, [activeTab, token]);

  if (!token) {
    return <AdminLogin key="login-page" />;
  }

  const renderContent = () => {
    switch (activeTab) {
      case 'analytics': return <Dashboard />;
      case 'apps': return <Apps />;
      case 'drafts': return <Drafts />;
      case 'categories': return <Categories />;
      case 'banners': return <Banners />;
      case 'comments': return <Comments />;
      case 'notices': return <Notices />;
      case 'submissions': return <Submissions />;
      case 'security': return <Security />;
      case 'external': return <ExternalAccess />;
      case 'shares': return <Shares />;
      case 'settings': return <Settings />;
      default: return <Dashboard />;
    }
  };

  return (
    <div className={`fixed inset-0 flex h-[100dvh] w-full overflow-hidden transition-colors duration-300 ${enableApiBackground ? '' : 'app-shell'}`}>
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} onLogout={logout} />
      
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Mobile Header */}
        <div className={`md:hidden h-14 border-b border-gray-100 dark:border-gray-700 flex items-center px-4 justify-between shrink-0 z-30 ${enableApiBackground ? 'bg-white/80 dark:bg-gray-800/80 backdrop-blur-md' : 'bg-white dark:bg-gray-800'}`}>
           <div className="font-bold text-lg text-gray-800 dark:text-white">
             {activeTab === 'analytics' && '数据概览'}
             {activeTab === 'apps' && '应用管理'}
             {activeTab === 'drafts' && '草稿箱'}
             {activeTab === 'categories' && '分类管理'}
             {activeTab === 'banners' && '轮播管理'}
             {activeTab === 'comments' && '评论管理'}
             {activeTab === 'notices' && '公告管理'}
             {activeTab === 'submissions' && '投稿审核'}
             {activeTab === 'security' && '访问安全'}
             {activeTab === 'external' && '外网访问'}
             {activeTab === 'shares' && '分享管理'}
          {activeTab === 'settings' && '系统设置'}
           </div>
           <img src={getAssetUrl(siteSettings.logo || SITE_ICON)} className="h-8 w-8 shrink-0 rounded-lg object-cover" alt="" />
        </div>

        {/* Content Area */}
        <div data-admin-scroll className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4 md:p-8 pb-24 md:pb-8">
          {/* 不用 popLayout：它会把正在退出的面板变成绝对定位，切换瞬间撑出横向和纵向滚动条。
              换页只做轻微位移 + 透明度过渡，不用 blur / 弹簧：整页滤镜每帧重绘会闪，欠阻尼还会上下回弹 */}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              className="mx-auto w-full max-w-7xl"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6, transition: { duration: 0.1, ease: 'easeIn' } }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <MobileNav activeTab={activeTab} setActiveTab={setActiveTab} onLogout={logout} />
    </div>
  );
};

export default AdminLayout;
