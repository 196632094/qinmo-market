import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AppData, Category } from '../../../types';
import { X, Upload, Plus, Monitor, Smartphone, CheckCircle, Maximize2 } from 'lucide-react';
import { useAdmin } from '../context/AdminContext';
import { getApiUrl, getAssetUrl } from '../../../utils/api';
import { motion, AnimatePresence } from 'framer-motion';

interface AppModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialData: AppData | null;
  submissionId?: number;
  categories: Category[];
}

const API_URL = getApiUrl();

const AppModal: React.FC<AppModalProps> = ({ isOpen, onClose, initialData, submissionId, categories }) => {
  const { getAuthHeader, fetchApps, refreshSubmissions } = useAdmin();
  const [formData, setFormData] = useState<Partial<AppData>>({
    name: '', description: '', category: 'Game', size: '', version: '', developer: '', 
    icon: '', screenshots: [], isPinned: false, sortOrder: 0, platform: 'Android', isVisible: true
  });
  
  // File States
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [screenshotFiles, setScreenshotFiles] = useState<File[]>([]);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [downloadSource, setDownloadSource] = useState<'upload' | 'url'>('upload');
  const [previewUrl, setPreviewUrl] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [uploadStatus, setUploadStatus] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  const iconInputRef = useRef<HTMLInputElement>(null);
  const apkInputRef = useRef<HTMLInputElement>(null);
  const screenshotsInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialData) {
      setFormData(initialData);
      // Determine download source based on existing URL
      if (initialData.downloadUrl && (initialData.downloadUrl.startsWith('http://') || initialData.downloadUrl.startsWith('https://'))) {
        setDownloadSource('url');
        setExternalUrl(initialData.downloadUrl);
      } else {
        setDownloadSource('upload');
        setExternalUrl('');
      }
    } else {
      setFormData({
        name: '', description: '', category: categories[0]?.name || 'Game', size: '', version: '', developer: '', 
        icon: '', screenshots: [], isPinned: false, sortOrder: 0, platform: 'Android', isVisible: true
      });
      setDownloadSource('upload');
      setExternalUrl('');
    }
    setIconFile(null);
    setScreenshotFiles([]);
    setApkFile(null);
    setUploadStatus('');
    setIsUploading(false);
    setError('');
    setPreviewUrl('');
    // 只在打开弹窗或切换编辑对象时重置，避免分类列表刷新把已选文件清空
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialData, isOpen]);

  const iconPreview = useMemo(() => (iconFile ? URL.createObjectURL(iconFile) : ''), [iconFile]);
  const screenshotPreviews = useMemo(() => screenshotFiles.map(file => URL.createObjectURL(file)), [screenshotFiles]);

  useEffect(() => {
    if (!previewUrl) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewUrl('');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>, type: 'icon' | 'apk' | 'screenshots') => {
    // 先把文件取出来：清空 input.value 会让 e.target.files 变空，延后执行的 state 更新就拿不到文件
    const picked = e.target.files ? Array.from(e.target.files) : [];
    if (picked.length > 0) {
      if (type === 'icon') setIconFile(picked[0]);
      else if (type === 'apk') {
          const file = picked[0];
          setApkFile(file);
          // Auto-upload APK immediately to get info
          void handleApkUpload(file);
      }
      else if (type === 'screenshots') {
        // Append new files instead of replacing
        setScreenshotFiles(prev => [...prev, ...picked]);
      }
    }
    // Reset input value to allow selecting same file again
    e.target.value = '';
  };

  const handleApkUpload = async (file: File) => {
      setIsUploading(true);
      setUploadStatus('正在解析 APK...');
      setError('');
      
      try {
          // Use temporary form data for upload context (might use defaults if name not set yet)
          const data = new FormData();
          data.append('file', file);
          data.append('category', formData.category || 'Game');
          data.append('appName', formData.name || 'Unnamed');

          const res = await axios.post(`${API_URL}/upload`, data, {
            ...getAuthHeader(),
            headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
          });
          
          const updates: Partial<AppData> = {
              downloadUrl: res.data.url,
              size: `${(file.size / 1024 / 1024).toFixed(1)} MB`
          };

          if (res.data.apkInfo) {
               updates.version = res.data.apkInfo.versionName || '';
               
               // Skip auto-filling name from APK label as it is unreliable (often resource IDs)
               // if (res.data.apkInfo.label) {
               //    updates.name = res.data.apkInfo.label;
               // }
               
               if (res.data.apkInfo.iconUrl) {
                   updates.icon = res.data.apkInfo.iconUrl;
               }
           }
          
          setFormData(prev => ({ ...prev, ...updates }));
          setUploadStatus('APK 解析成功');
      } catch (err) {
          console.error("APK Upload Error", err);
          setError('APK 解析失败，请重试');
      } finally {
          setIsUploading(false);
          // Clear success status after delay
          setTimeout(() => setUploadStatus(''), 2000);
      }
  };

  const uploadFile = async (file: File) => {
    const data = new FormData();
    data.append('file', file);
    // Append metadata for folder organization
    data.append('category', formData.category || 'Uncategorized');
    data.append('appName', formData.name || 'Unnamed');

    const res = await axios.post(`${API_URL}/upload`, data, {
      ...getAuthHeader(),
      headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
    });
    return res.data;
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setIsUploading(true);
    setError('');

    try {
      let iconUrl = formData.icon;
      let downloadUrl = formData.downloadUrl;
      let size = formData.size;
      let version = formData.version;
      let newScreenshots = [...(formData.screenshots || [])];

      let appName = formData.name;

      // 1. Upload Icon
      if (iconFile) {
         setUploadStatus(`正在上传图标: ${iconFile.name}...`);
         const res = await uploadFile(iconFile);
         iconUrl = res.url;
      }

      // 2. Upload APK or Use External URL
      if (downloadSource === 'upload' && apkFile) {
         setUploadStatus(`正在上传安装包: ${apkFile.name}... (可能需要较长时间)`);
         const res = await uploadFile(apkFile);
         downloadUrl = res.url;
         
         // If server parsed APK info, use it
         if (res.apkInfo) {
            version = res.apkInfo.versionName || version;
            size = `${(apkFile.size / 1024 / 1024).toFixed(1)} MB`;
            
            // Auto-fill icon from APK if not manually provided
            if (res.apkInfo.iconUrl && !iconFile) {
                iconUrl = res.apkInfo.iconUrl;
            }

            // Skip name auto-fill as requested
            // if (res.apkInfo.label && (!appName || appName === 'Unnamed')) {
            //    appName = res.apkInfo.label;
            //    setFormData(prev => ({ ...prev, name: appName }));
            // }
         } else {
            size = `${(apkFile.size / 1024 / 1024).toFixed(1)} MB`;
         }
      } else if (downloadSource === 'url') {
        downloadUrl = externalUrl.trim();
      }

      // 3. Upload Screenshots
      if (screenshotFiles.length > 0) {
        for (let i = 0; i < screenshotFiles.length; i++) {
           const file = screenshotFiles[i];
           setUploadStatus(`正在上传截图 (${i+1}/${screenshotFiles.length}): ${file.name}...`);
           const res = await uploadFile(file);
           newScreenshots.push(res.url);
        }
      }

      setUploadStatus('正在保存应用信息...');
      
      const payload = {
         ...formData,
         name: appName,
         icon: iconUrl,
         downloadUrl,
         size,
         version,
         screenshots: newScreenshots
      };

      if (submissionId !== undefined) {
        await axios.post(`${API_URL}/submissions/${submissionId}/approve`, payload, getAuthHeader());
        refreshSubmissions();
      } else if (initialData) {
        await axios.put(`${API_URL}/apps/${initialData.id}`, payload, getAuthHeader());
      } else {
        await axios.post(`${API_URL}/apps`, payload, getAuthHeader());
      }
      
      await fetchApps();
      onClose();
    } catch (err) {
      console.error(err);
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '上传或保存失败，请重试' : '上传或保存失败，请重试');
    } finally {
      setIsUploading(false);
      setUploadStatus('');
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 backdrop-blur-sm p-4"
        >
          <motion.div 
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            transition={{ type: "spring", duration: 0.5, bounce: 0.3 }}
            className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center">
              <h2 className="text-xl font-bold text-gray-800 dark:text-white">
                {initialData ? '编辑应用' : '发布新应用'}
              </h2>
              <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-colors">
                <X className="w-5 h-5 text-gray-500" />
              </motion.button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6">
              <form id="appForm" onSubmit={handleSubmit} className="space-y-6">
                {/* ... (rest of the form content) ... */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Left Column */}
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">应用名称</label>
                      <input 
                        required 
                        type="text" 
                        value={formData.name} 
                        onChange={e => setFormData({...formData, name: e.target.value})}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">分类</label>
                        <select 
                          value={formData.category} 
                          onChange={e => setFormData({...formData, category: e.target.value})}
                          className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                        >
                          {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">平台</label>
                        <div className="flex bg-gray-50 dark:bg-gray-700 rounded-xl p-1 border border-gray-200 dark:border-gray-600">
                          <motion.button 
                            whileTap={{ scale: 0.95 }}
                            type="button"
                            onClick={() => setFormData({...formData, platform: 'Android'})}
                            className={`flex-1 flex items-center justify-center gap-2 py-1.5 rounded-lg text-sm font-medium transition-all ${formData.platform === 'Android' ? 'bg-white dark:bg-gray-600 shadow-sm text-green-600 dark:text-green-400' : 'text-gray-500'}`}
                          >
                            <Smartphone className="w-4 h-4" /> Android
                          </motion.button>
                          <motion.button 
                            whileTap={{ scale: 0.95 }}
                            type="button"
                            onClick={() => setFormData({...formData, platform: 'PC'})}
                            className={`flex-1 flex items-center justify-center gap-2 py-1.5 rounded-lg text-sm font-medium transition-all ${formData.platform === 'PC' ? 'bg-white dark:bg-gray-600 shadow-sm text-blue-600 dark:text-blue-400' : 'text-gray-500'}`}
                          >
                            <Monitor className="w-4 h-4" /> PC
                          </motion.button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                       <div>
                          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">版本号</label>
                          <input 
                            required
                            type="text" 
                            value={formData.version} 
                            onChange={e => setFormData({...formData, version: e.target.value})}
                            className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                            placeholder="v1.0.0"
                          />
                       </div>
                       <div>
                          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">大小</label>
                          <input 
                            required
                            type="text" 
                            value={formData.size} 
                            onChange={e => setFormData({...formData, size: e.target.value})}
                            className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                            placeholder="50MB"
                          />
                       </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">开发者</label>
                      <input 
                        type="text" 
                        value={formData.developer} 
                        onChange={e => setFormData({...formData, developer: e.target.value})}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">简介</label>
                      <textarea 
                        required
                        rows={4}
                        value={formData.description} 
                        onChange={e => setFormData({...formData, description: e.target.value})}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors resize-none"
                      />
                    </div>
                  </div>

                  {/* Right Column */}
                  <div className="space-y-4">
                    {/* Icon Upload */}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">应用图标</label>
                      <div className="flex items-center gap-4">
                        <div 
                          onClick={() => iconInputRef.current?.click()}
                          className="w-24 h-24 rounded-2xl bg-gray-100 dark:bg-gray-700 border-2 border-dashed border-gray-300 dark:border-gray-600 flex items-center justify-center cursor-pointer hover:border-primary transition-colors overflow-hidden relative group"
                        >
                          {(iconFile || formData.icon) ? (
                            <>
                              <img 
                                src={iconFile ? iconPreview : getAssetUrl(formData.icon!)} 
                                className="w-full h-full object-cover" 
                                alt="Icon" 
                              />
                              <button
                                type="button"
                                aria-label="查看图标"
                                onClick={event => { event.stopPropagation(); setPreviewUrl(iconFile ? iconPreview : getAssetUrl(formData.icon!)); }}
                                className="absolute bottom-1 right-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
                              >
                                <Maximize2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <Upload className="w-8 h-8 text-gray-400" />
                          )}
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                            <span className="text-white text-xs">更换</span>
                          </div>
                        </div>
                        <div className="flex-1 text-sm text-gray-500">
                          <p>建议尺寸 512x512</p>
                          <p>支持 PNG, JPG</p>
                          <input ref={iconInputRef} type="file" accept="image/*" className="hidden" onChange={e => handleFileChange(e, 'icon')} />
                        </div>
                      </div>
                    </div>

                    {/* Screenshots Upload */}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">应用截图</label>
                      <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-thin">
                        <div 
                          onClick={() => screenshotsInputRef.current?.click()}
                          className="w-20 h-32 shrink-0 rounded-xl bg-gray-100 dark:bg-gray-700 border-2 border-dashed border-gray-300 dark:border-gray-600 flex items-center justify-center cursor-pointer hover:border-primary transition-colors"
                        >
                          <Plus className="w-6 h-6 text-gray-400" />
                        </div>
                        {/* Existing Screenshots */}
                        {formData.screenshots?.map((url, idx) => (
                          <div key={`old-${idx}`} className="w-20 h-32 shrink-0 rounded-xl bg-gray-100 relative overflow-hidden group">
                            <img src={getAssetUrl(url)} className="w-full h-full object-cover cursor-zoom-in" alt=""
                              onClick={() => setPreviewUrl(getAssetUrl(url))} />
                            <button 
                              type="button"
                              onClick={() => setFormData({...formData, screenshots: formData.screenshots?.filter((_, i) => i !== idx)})}
                              className="absolute top-1 right-1 bg-red-500 p-1 rounded-full text-white opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        {/* New Screenshots */}
                        {screenshotFiles.map((_, idx) => (
                          <div key={`new-${idx}`} className="w-20 h-32 shrink-0 rounded-xl bg-gray-100 relative overflow-hidden group border-2 border-primary">
                            <img src={screenshotPreviews[idx]} className="w-full h-full object-cover cursor-zoom-in" alt=""
                              onClick={() => setPreviewUrl(screenshotPreviews[idx])} />
                            <button 
                              type="button"
                              onClick={() => setScreenshotFiles(prev => prev.filter((_, i) => i !== idx))}
                              className="absolute top-1 right-1 bg-red-500 p-1 rounded-full text-white opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                      <input ref={screenshotsInputRef} type="file" accept="image/*" multiple className="hidden" onChange={e => handleFileChange(e, 'screenshots')} />
                    </div>

                    {/* Download Source */}
                    <div>
                      <div className="flex justify-between items-center mb-2">
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">下载来源</label>
                        <div className="flex bg-gray-100 dark:bg-gray-700 rounded-lg p-0.5">
                          <button
                            type="button"
                            onClick={() => setDownloadSource('upload')}
                            className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${downloadSource === 'upload' ? 'bg-white dark:bg-gray-600 shadow text-primary' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
                          >
                            上传文件
                          </button>
                          <button
                            type="button"
                            onClick={() => setDownloadSource('url')}
                            className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${downloadSource === 'url' ? 'bg-white dark:bg-gray-600 shadow text-primary' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
                          >
                            外部链接
                          </button>
                        </div>
                      </div>

                      {downloadSource === 'upload' ? (
                        <>
                          <div 
                            onClick={() => apkInputRef.current?.click()}
                            className={`w-full p-4 rounded-xl border-2 border-dashed ${apkFile ? 'border-primary bg-primary/5' : 'border-gray-300 dark:border-gray-600'} cursor-pointer hover:border-primary transition-colors flex items-center justify-center gap-3`}
                          >
                            {apkFile ? (
                              <>
                                <CheckCircle className="w-6 h-6 text-primary" />
                                <span className="text-primary font-medium truncate">{apkFile.name}</span>
                              </>
                            ) : (
                              <>
                                <Upload className="w-6 h-6 text-gray-400" />
                                <span className="text-gray-500 dark:text-gray-400">点击上传安装包</span>
                              </>
                            )}
                          </div>
                          <input ref={apkInputRef} type="file" accept=".apk,.exe,.zip" className="hidden" onChange={e => handleFileChange(e, 'apk')} />
                          {formData.downloadUrl && !apkFile && !formData.downloadUrl.startsWith('http') && (
                            <p className="text-xs text-green-600 dark:text-green-400 mt-2">已存在安装包，无需重复上传（除非更新）</p>
                          )}
                        </>
                      ) : (
                        <div>
                          <input 
                            type="url" 
                            required
                            value={externalUrl} 
                            onChange={e => setExternalUrl(e.target.value)}
                            placeholder="请输入外部下载链接 (https://...)"
                            className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                          />
                          <p className="text-xs text-gray-500 mt-2">直接填写下载地址，不占用服务器存储空间</p>
                        </div>
                      )}
                    </div>

                    {/* Options */}
                    <div className="flex gap-6 pt-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input 
                          type="checkbox" 
                          checked={formData.isPinned} 
                          onChange={e => setFormData({...formData, isPinned: e.target.checked})}
                          className="rounded text-primary focus:ring-primary" 
                        />
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">置顶应用</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">权重:</label>
                        <input 
                          type="number" 
                          value={formData.sortOrder} 
                          onChange={e => setFormData({...formData, sortOrder: parseInt(e.target.value) || 0})}
                          className="w-16 px-2 py-1 rounded border border-gray-200 dark:border-gray-600 text-sm"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </form>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-800/50">
              <div className="flex-1 mr-4">
                 {isUploading && (
                   <div className="flex flex-col gap-1">
                     <div className="text-xs text-primary font-medium">{uploadStatus}</div>
                     <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5 overflow-hidden">
                       <div className="bg-primary h-full animate-pulse w-full"></div>
                     </div>
                   </div>
                 )}
                 {error && <p className="text-red-500 text-sm">{error}</p>}
              </div>
              <div className="flex gap-3">
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="button" 
                  onClick={onClose} 
                  disabled={isUploading}
                  className="px-6 py-2 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium transition-colors disabled:opacity-50"
                >
                  取消
                </motion.button>
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="submit"
                  form="appForm"
                  disabled={isUploading}
                  className="px-6 py-2 rounded-xl bg-primary text-white font-medium hover:bg-primary/90 transition-colors shadow-lg shadow-primary/30 disabled:opacity-50 flex items-center gap-2"
                >
                  {isUploading ? `处理中...` : '保存应用'}
                </motion.button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      {previewUrl && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewUrl('')}
        >
          <motion.img
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            transition={{ type: 'spring', duration: 0.4, bounce: 0.2 }}
            src={previewUrl}
            alt=""
            className="max-h-full max-w-full rounded-xl object-contain"
            onClick={event => event.stopPropagation()}
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default AppModal;
