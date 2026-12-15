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

const AdminLayout: React.FC = () => {
  const { token, logout, fetchDownloads, fetchVisits, fetchComments, fetchNotices, fetchSubmissions, siteSettings } = useAdmin();
  const [activeTab, setActiveTab] = useState('analytics');
  const { enableApiBackground } = useBackground();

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
      case 'settings': return <Settings />;
      default: return <Dashboard />;
    }
  };

  return (
    <div className={`min-h-[100svh] flex transition-colors duration-300 ${enableApiBackground ? '' : 'app-shell'}`}>
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} onLogout={logout} />
      
      <main className="flex-1 flex flex-col min-w-0 h-[100dvh] overflow-hidden">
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
          {activeTab === 'settings' && '系统设置'}
           </div>
           <img src={getAssetUrl(siteSettings.logo || SITE_ICON)} className="h-8 w-8 shrink-0 rounded-lg object-cover" alt="" />
        </div>

        {/* Content Area */}
        <div data-admin-scroll className="flex-1 overflow-y-auto p-4 md:p-8 pb-24 md:pb-8">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={activeTab}
              className="mx-auto w-full max-w-7xl"
              initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -8, filter: 'blur(4px)', transition: { duration: 0.14 } }}
              transition={{ type: 'spring', stiffness: 320, damping: 25 }}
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
