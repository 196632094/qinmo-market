import React, { useState, useEffect, useRef } from 'react';
import { useAdmin } from '../context/AdminContext';
import { Upload, Save, Download, FileJson } from 'lucide-react';
import axios from 'axios';
import { getApiUrl, getAssetUrl } from '../../../utils/api';
import { motion } from 'framer-motion';
import { useBackground } from '../../../components/BackgroundProvider';
import PageAnimationModal, { type AnimationChoice } from '../components/PageAnimationModal';
import { DEFAULT_PAGE_ANIMATION, isPageAnimationKey, PAGE_ANIMATIONS, setPageAnimation } from '../../../utils/pageAnimations';
import type { PageAnimationKey } from '../../../types';

const API_URL = getApiUrl();

const Settings: React.FC = () => {
  const { siteSettings, saveSettings, restoreData, fetchSettings, getAuthHeader } = useAdmin();
  const { refreshBackground } = useBackground();
  const [logoUrl, setLogoUrl] = useState('');
  const [title, setTitle] = useState('');
  const [showAdminLink, setShowAdminLink] = useState(true);
  const [enableApiBackground, setEnableApiBackground] = useState(false);
  const [apiBackgroundUrl, setApiBackgroundUrl] = useState('');
  const [animation, setAnimation] = useState<AnimationChoice>({ desktop: DEFAULT_PAGE_ANIMATION, mobile: DEFAULT_PAGE_ANIMATION });
  const [savedAnimation, setSavedAnimation] = useState<AnimationChoice>({ desktop: DEFAULT_PAGE_ANIMATION, mobile: DEFAULT_PAGE_ANIMATION });
  const [animationModalOpen, setAnimationModalOpen] = useState(false);
  const [animationSaved, setAnimationSaved] = useState(false);
  // 首页应用列表的加载方式：开关打开是滚动加载，关闭是分页
  const [scrollList, setScrollList] = useState(siteSettings.listMode === 'scroll');
  const [savingListMode, setSavingListMode] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const animationLabel = (key: PageAnimationKey) => PAGE_ANIMATIONS.find(preset => preset.key === key)?.label ?? key;

  useEffect(() => {
    if (siteSettings) {
      setLogoUrl(siteSettings.logo || '');
      setTitle(siteSettings.title || '');
      setShowAdminLink(siteSettings.showAdminLink !== false); // Default true
      setEnableApiBackground(siteSettings.enableApiBackground || false);
      setApiBackgroundUrl(siteSettings.apiBackgroundUrl || '');
      const desktop = isPageAnimationKey(siteSettings.pageAnimation) ? siteSettings.pageAnimation : DEFAULT_PAGE_ANIMATION;
      // 手机端没单独设置时跟随电脑端
      const mobile = isPageAnimationKey(siteSettings.pageAnimationMobile) ? siteSettings.pageAnimationMobile : desktop;
      setAnimation({ desktop, mobile });
      setSavedAnimation({ desktop, mobile });
    }
  }, [siteSettings]);

  useEffect(() => {
    setScrollList(siteSettings.listMode === 'scroll');
  }, [siteSettings.listMode]);

  // 开关先动起来再保存，失败才退回原状态
  const toggleListMode = async () => {
    const next = !scrollList;
    setScrollList(next);
    setSavingListMode(true);
    try {
      await axios.put(`${API_URL}/settings`, { listMode: next ? 'scroll' : 'page' }, getAuthHeader());
      fetchSettings();
    } catch (error) {
      console.error('Failed to save list mode:', error);
      setScrollList(!next);
      alert('保存失败，请重试');
    } finally {
      setSavingListMode(false);
    }
  };

  // 弹窗里点一下就立即预览；确定才写进设置，取消则退回原来的动画
  const previewAnimation = (next: AnimationChoice) => {
    setAnimation(next);
    setPageAnimation(next.desktop, next.mobile);
  };

  const cancelAnimation = () => {
    setAnimation(savedAnimation);
    setPageAnimation(savedAnimation.desktop, savedAnimation.mobile);
    setAnimationModalOpen(false);
  };

  const confirmAnimation = async (next: AnimationChoice) => {
    try {
      await axios.put(`${API_URL}/settings`, { pageAnimation: next.desktop, pageAnimationMobile: next.mobile }, getAuthHeader());
      setSavedAnimation(next);
      setAnimation(next);
      setPageAnimation(next.desktop, next.mobile);
      setAnimationModalOpen(false);
      setAnimationSaved(true);
      window.setTimeout(() => setAnimationSaved(false), 2500);
    } catch (error) {
      console.error('Failed to save animation:', error);
      alert('动画保存失败，请重试');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setLogoFile(e.target.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      let finalLogoUrl = logoUrl;
      if (logoFile) {
        const data = new FormData();
        data.append('file', logoFile);
        data.append('category', 'settings');
        const res = await axios.post(`${API_URL}/upload`, data, {
            ...getAuthHeader(),
            headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
        });
        finalLogoUrl = res.data.url;
      }

      await saveSettings(finalLogoUrl, title, showAdminLink, enableApiBackground, apiBackgroundUrl);
      
      // Update browser meta immediately
      if (title) document.title = title;
      if (finalLogoUrl) {
          const faviconUrl = getAssetUrl(finalLogoUrl);
          let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
          if (!link) {
            link = document.createElement('link');
            link.rel = 'icon';
            document.head.appendChild(link);
          }
          link.href = faviconUrl;
          link.removeAttribute('type');
      }

      refreshBackground();
      alert('设置已保存');
    } catch (error) {
      console.error('Failed to save settings:', error);
      alert('保存失败，请重试');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBackup = async () => {
    try {
      const res = await axios.get(`${API_URL}/xun/backup`, {
        ...getAuthHeader(),
        responseType: 'blob'
      });
      const url = URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `backup-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Backup failed', err);
      alert('备份失败，请重新登录后再试');
    }
  };

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      if (!confirm('恢复数据将覆盖当前所有应用、评论和设置，确定要继续吗？')) {
        e.target.value = ''; // Reset input
        return;
      }

      const file = e.target.files[0];
      setIsRestoring(true);
      try {
        await restoreData(file);
        alert('数据恢复成功！');
        refreshBackground();
        window.location.reload(); // Reload to reflect all changes
      } catch (err) {
        console.error(err);
        alert('恢复失败，请检查文件格式');
      } finally {
        setIsRestoring(false);
        e.target.value = ''; // Reset input
      }
    }
  };

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 className="text-xl font-bold text-gray-800 dark:text-white mb-6">系统设置</h2>
        
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">网站名称</label>
            <input 
              type="text" 
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
              placeholder="请输入网站名称..."
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">网站 Logo</label>
            <div className="flex items-center gap-6">
              <motion.div 
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => fileInputRef.current?.click()}
                className="w-32 h-32 rounded-2xl bg-gray-100 dark:bg-gray-700 border-2 border-dashed border-gray-300 dark:border-gray-600 flex items-center justify-center cursor-pointer hover:border-primary transition-colors overflow-hidden relative group"
              >
                {(logoFile || logoUrl) ? (
                  <img 
                    src={logoFile ? URL.createObjectURL(logoFile) : getAssetUrl(logoUrl)} 
                    className="w-full h-full object-contain p-2" 
                    alt="Logo" 
                  />
                ) : (
                  <Upload className="w-8 h-8 text-gray-400" />
                )}
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <span className="text-white text-xs font-medium">更换</span>
                </div>
              </motion.div>
              <div className="flex-1">
                 <p className="text-sm text-gray-500 mb-2">建议上传透明背景的 PNG 图片，尺寸建议 512x512 像素。</p>
                 <motion.button 
                   whileTap={{ scale: 0.95 }}
                   type="button"
                   onClick={() => fileInputRef.current?.click()}
                   className="text-primary text-sm font-medium hover:underline"
                 >
                   选择文件
                 </motion.button>
                 <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
              </div>
            </div>
          </div>

          <div>
            <label className="flex items-center gap-3 cursor-pointer">
              <input 
                type="checkbox" 
                checked={showAdminLink}
                onChange={e => setShowAdminLink(e.target.checked)}
                className="w-5 h-5 rounded text-primary focus:ring-primary border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-700"
              />
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">在首页显示后台管理入口</span>
            </label>
            <p className="text-xs text-gray-500 mt-1 ml-8">关闭后，通过访问安全中设置的后台路径进入管理后台。</p>
          </div>

          <div className="pt-4 border-t border-gray-100 dark:border-gray-700 space-y-4">
             <h3 className="text-lg font-medium text-gray-800 dark:text-white">个性化设置</h3>
             
             <div>
               <label className="flex items-center gap-3 cursor-pointer mb-2">
                 <input 
                   type="checkbox" 
                   checked={enableApiBackground}
                   onChange={e => setEnableApiBackground(e.target.checked)}
                   className="w-5 h-5 rounded text-primary focus:ring-primary border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-700"
                 />
                 <span className="text-sm font-medium text-gray-700 dark:text-gray-300">启用随机 API 背景图</span>
               </label>
               <p className="text-xs text-gray-500 ml-8">启用后，网站背景将显示为 API 返回的图片，替代默认的黑白背景。</p>
             </div>

             {enableApiBackground && (
               <motion.div 
                 initial={{ opacity: 0, height: 0 }}
                 animate={{ opacity: 1, height: 'auto' }}
                 exit={{ opacity: 0, height: 0 }}
               >
                 <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">API 图片地址</label>
                 <input 
                   type="text" 
                   value={apiBackgroundUrl}
                   onChange={e => setApiBackgroundUrl(e.target.value)}
                   className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                   placeholder="请输入图片 API 地址，例如：https://api.oick.cn/random/api.php"
                 />
                 <p className="text-xs text-gray-500 mt-1">留空则使用默认随机二次元 API。</p>
               </motion.div>
             )}
          </div>

          <div className="pt-4 border-t border-gray-100 dark:border-gray-700 space-y-3">
            <h3 className="text-lg font-medium text-gray-800 dark:text-white">首页应用列表加载方式</h3>
            <div className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 px-4 py-3 dark:border-gray-600">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{scrollList ? '滚动加载' : '分页'}</p>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">开启后首页列表滑到底部自动加载更多，关闭则显示页码。</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={scrollList}
                aria-label="首页应用列表滚动加载开关"
                disabled={savingListMode}
                onClick={toggleListMode}
                className="shrink-0 rounded-xl px-2 py-1 transition-colors hover:bg-gray-50 disabled:opacity-60 dark:hover:bg-gray-700/60"
              >
                <span className={`relative block h-7 w-12 rounded-full transition-colors duration-300 ${scrollList ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'}`}>
                  <motion.span
                    layout
                    transition={{ type: 'spring', stiffness: 520, damping: 34 }}
                    className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow ${scrollList ? 'right-1' : 'left-1'}`}
                  />
                </span>
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-gray-100 dark:border-gray-700 space-y-3">
            <h3 className="text-lg font-medium text-gray-800 dark:text-white">应用打开/关闭动画</h3>
            <div className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 px-4 py-3 dark:border-gray-600">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-200">电脑端：{animationLabel(animation.desktop)}</p>
                <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">手机端：{animationLabel(animation.mobile)}</p>
              </div>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => setAnimationModalOpen(true)}
                className="shrink-0 rounded-xl bg-primary/10 px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/20"
              >
                选择动画
              </motion.button>
            </div>
            {animationSaved && <p className="text-xs text-green-600 dark:text-green-400">动画已更新</p>}
          </div>

          <div className="pt-4 border-t border-gray-100 dark:border-gray-700 flex justify-end">
            <motion.button 
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.95 }}
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2 rounded-xl bg-primary text-white font-medium hover:bg-primary/90 transition-colors shadow-lg shadow-primary/30 disabled:opacity-50 flex items-center gap-2"
            >
              <Save className="w-5 h-5" />
              {isSubmitting ? '保存中...' : '保存设置'}
            </motion.button>
          </div>
        </form>
      </div>

      <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 className="text-xl font-bold text-gray-800 dark:text-white mb-6">数据备份与恢复</h2>
        <div className="flex gap-4">
          <motion.button 
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.95 }}
            onClick={handleBackup}
            className="flex-1 py-4 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-xl border border-blue-100 dark:border-blue-800 flex flex-col items-center justify-center gap-2 hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-colors"
          >
            <Download className="w-6 h-6" />
            <span className="font-medium">导出备份 (JSON)</span>
          </motion.button>

          <motion.button 
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => restoreInputRef.current?.click()}
            disabled={isRestoring}
            className="flex-1 py-4 bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400 rounded-xl border border-orange-100 dark:border-orange-800 flex flex-col items-center justify-center gap-2 hover:bg-orange-100 dark:hover:bg-orange-900/30 transition-colors disabled:opacity-50"
          >
            <FileJson className="w-6 h-6" />
            <span className="font-medium">{isRestoring ? '恢复中...' : '导入恢复 (JSON)'}</span>
          </motion.button>
          <input 
            type="file" 
            ref={restoreInputRef} 
            className="hidden" 
            accept=".json" 
            onChange={handleRestore} 
          />
        </div>
        <p className="text-sm text-gray-500 mt-4">
          提示：备份文件包含应用列表、评论、公告、分类和系统设置（包括 API 背景图设置）。账号密码不会被导出。
        </p>
      </div>

      {/* Security Settings */}
      <div className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 className="text-xl font-bold text-gray-800 dark:text-white mb-6">账号安全</h2>
        <ChangePasswordForm />
      </div>

      <PageAnimationModal
        isOpen={animationModalOpen}
        value={animation}
        onPreview={previewAnimation}
        onCancel={cancelAnimation}
        onConfirm={confirmAnimation}
      />
    </div>
  );
};

const ChangePasswordForm: React.FC = () => {
  const { getAuthHeader, logout } = useAdmin();
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [loading, setLoading] = useState(false);

  // Get current username from token
  const getCurrentUsername = () => {
      try {
          const token = localStorage.getItem('admin_token');
          if (token) {
              return atob(token).split(':')[0];
          }
      } catch (e) { return ''; }
      return '';
  };
  const currentUsername = getCurrentUsername();

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword && newPassword.length < 8) {
      alert('新密码至少需要8位');
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      alert('两次输入的新密码不一致');
      return;
    }
    
    if (!newPassword && !newUsername) {
        alert('请填写新的用户名或密码');
        return;
    }
    
    setLoading(true);
    try {
      await axios.post(`${API_URL}/xun/change-password`, { oldPassword, newPassword, newPasswordConfirm, newUsername }, getAuthHeader());
      alert('账号信息更新成功，请重新登录');
      logout();
      window.location.reload();
    } catch (err: any) {
      alert(err.response?.data?.message || '修改失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleChangePassword} className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">当前用户名</label>
        <div className="w-full px-4 py-2 rounded-xl border border-gray-100 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-gray-500">
            {currentUsername || 'Unknown'}
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">新用户名 (选填)</label>
        <input 
          type="text" 
          value={newUsername}
          onChange={e => setNewUsername(e.target.value)}
          placeholder="如不修改请留空"
          className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">新密码 (选填，至少8位)</label>
        <input 
          type="password" 
          value={newPassword}
          onChange={e => setNewPassword(e.target.value)}
          placeholder="如不修改请留空"
          className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
        />
      </div>

      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">确认新密码
        <input type="password" autoComplete="new-password" required={Boolean(newPassword)}
          value={newPasswordConfirm} onChange={e => setNewPasswordConfirm(e.target.value)}
          className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-600 dark:bg-gray-800" />
      </label>
      <div>
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">当前密码 (验证身份)</label>
        <input 
          type="password" 
          value={oldPassword}
          onChange={e => setOldPassword(e.target.value)}
          placeholder="请输入当前密码以确认修改"
          className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
          required
        />
      </div>

      <div className="pt-2 flex justify-end">
        <motion.button 
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.95 }}
          type="submit"
          disabled={loading}
          className="px-6 py-2 rounded-xl bg-red-500 text-white font-medium hover:bg-red-600 transition-colors shadow-lg shadow-red-500/30 disabled:opacity-50"
        >
          {loading ? '更新中...' : '更新账号信息'}
        </motion.button>
      </div>
    </form>
  );
};

export default Settings;
