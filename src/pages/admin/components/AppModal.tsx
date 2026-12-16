import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AppData, ApkInfo, Category, Platform } from '../../../types';
import { X, Upload, Plus, CheckCircle, Maximize2 } from 'lucide-react';
import { useAdmin } from '../context/AdminContext';
import { getApiUrl, getAssetUrl } from '../../../utils/api';
import { detectPlatformFromName, PACKAGE_ACCEPT, platformLabel } from '../../../utils/platforms';
import PlatformPicker from '../../../components/PlatformPicker';
import CategoryPicker from '../../../components/CategoryPicker';
import { motion, AnimatePresence } from 'framer-motion';

interface AppModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialData: AppData | null;
  submissionId?: number;
  draftId?: number;
  categories: Category[];
  onSaved?: () => void;
}

type UploadedPackage = { file: File; url: string; size: string; platform: Platform; apkInfo: ApkInfo | null };
type AppPayload = Partial<AppData> & { sourceFile?: string; savedAt?: string };

const API_URL = getApiUrl();

const AppModal: React.FC<AppModalProps> = ({ isOpen, onClose, initialData, submissionId, draftId, categories, onSaved }) => {
  const { getAuthHeader, fetchApps, refreshSubmissions } = useAdmin();
  const [formData, setFormData] = useState<Partial<AppData>>({
    name: '', description: '', category: '应用', size: '', version: '', developer: '', 
    icon: '', screenshots: [], isPinned: false, sortOrder: 0, platform: 'Android', isVisible: true
  });
  
  // File States
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [screenshotFiles, setScreenshotFiles] = useState<File[]>([]);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [uploadedPackage, setUploadedPackage] = useState<UploadedPackage | null>(null);
  const [downloadSource, setDownloadSource] = useState<'upload' | 'url'>('upload');
  const [previewUrl, setPreviewUrl] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [uploadStatus, setUploadStatus] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');

  const iconInputRef = useRef<HTMLInputElement>(null);
  const apkInputRef = useRef<HTMLInputElement>(null);
  const screenshotsInputRef = useRef<HTMLInputElement>(null);

  // 记录哪些字段是解析安装包自动填的：换一个安装包时这些字段要跟着换，
  // 管理员自己写过或手动传过图标的字段则不动
  type AutoField = 'name' | 'version' | 'packageName' | 'icon';
  const autoFilled = useRef<Partial<Record<AutoField, string>>>({});
  const formRef = useRef(formData);
  formRef.current = formData;
  const markAuto = (patch: Partial<Record<AutoField, string>>) => {
    autoFilled.current = { ...autoFilled.current, ...patch };
  };
  const clearAuto = (key: AutoField) => {
    if (key in autoFilled.current) {
      const next = { ...autoFilled.current };
      delete next[key];
      autoFilled.current = next;
    }
  };
  // 空字段、或者当前值就是上一次解析自动填的（管理员没改过）→ 可以用新解析结果覆盖
  const canAutoFill = (key: AutoField, current?: string) =>
    !String(current ?? '').trim() || autoFilled.current[key] === current;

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
        name: '', description: '', category: categories[0]?.name || '应用', size: '', version: '', developer: '', 
        icon: '', screenshots: [], isPinned: false, sortOrder: 0, platform: 'Android', isVisible: true
      });
      setDownloadSource('upload');
      setExternalUrl('');
    }
    setIconFile(null);
    setScreenshotFiles([]);
    setApkFile(null);
    setUploadedPackage(null);
    autoFilled.current = {};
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
      if (type === 'icon') {
        setIconFile(picked[0]);
        // 手动选了图标，之后解析出来的图标不再覆盖
        clearAuto('icon');
      }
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

  const uploadFile = async (file: File) => {
    const data = new FormData();
    data.append('file', file);
    // Append metadata for folder organization
    data.append('category', formData.category || '应用');
    data.append('appName', formData.name || 'Unnamed');

    const res = await axios.post(`${API_URL}/upload`, data, {
      ...getAuthHeader(),
      headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
    });
    return res.data;
  };

  const toUploadedPackage = (file: File, data: { url: string; size?: string; platform?: string; apkInfo?: (ApkInfo & { platform?: string }) | null }): UploadedPackage => ({
    file,
    url: data.url,
    size: data.apkInfo?.size || data.size || `${(file.size / 1024 / 1024).toFixed(1)} MB`,
    // 解析出来的平台最准，其次是服务端按扩展名判断的，最后才自己按文件名猜
    platform: (data.apkInfo?.platform || data.platform || detectPlatformFromName(file.name)) as Platform,
    apkInfo: data.apkInfo || null
  });

  // 同一个安装包只上传一次：选中时已经传过（或还在传）就直接复用，
  // 保存时不会因为状态丢失再传一遍，连点也不会并发传两次
  const packageUploads = useRef(new Map<string, Promise<UploadedPackage>>());
  const uploadPackage = (file: File) => {
    const key = `${file.name}|${file.size}|${file.lastModified}`;
    const cached = packageUploads.current.get(key);
    if (cached) return cached;

    const task = (async () => {
      const data = new FormData();
      data.append('file', file);
      data.append('category', formData.category || '应用');
      data.append('appName', formData.name || file.name.replace(/\.[^.]+$/, ''));
      const res = await axios.post(`${API_URL}/upload`, data, {
        ...getAuthHeader(),
        headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
      });
      return toUploadedPackage(file, res.data);
    })();

    packageUploads.current.set(key, task);
    // 失败的不缓存，留给用户重试
    task.catch(() => packageUploads.current.delete(key));
    return task;
  };

  // 选中安装包后立即上传并解析：图标、版本、大小、包名自动填入，解析不出的部分留给手动补
  const handleApkUpload = async (file: File) => {
      setIsUploading(true);
      setUploadStatus('正在上传并解析安装包...');
      setError('');
      
      try {
          const uploaded = await uploadPackage(file);
          setUploadedPackage(uploaded);

          const info = uploaded.apkInfo;
          const current = formRef.current;
          // 下载地址、大小、系统永远跟着这次上传的安装包走；
          // 名称、版本、包名、图标：空的填上，上一次解析自动填的也换成新的，管理员自己写的/传的不动
          const updates: Partial<AppData> = {
              downloadUrl: uploaded.url,
              size: uploaded.size,
              // 按安装包类型自动标记系统，管理员之后仍可手动改
              platform: uploaded.platform
          };
          const autoPatch: Partial<Record<AutoField, string>> = {};
          if (info?.versionName && canAutoFill('version', current.version)) {
              updates.version = info.versionName;
              autoPatch.version = info.versionName;
          }
          if (info?.packageName && canAutoFill('packageName', current.packageName)) {
              updates.packageName = info.packageName;
              autoPatch.packageName = info.packageName;
          }
          // 手动选了图标文件时不用解析出来的图标
          if (info?.iconUrl && !iconFile && canAutoFill('icon', current.icon)) {
              updates.icon = info.iconUrl;
              autoPatch.icon = info.iconUrl;
          }
          if (info?.label && canAutoFill('name', current.name)) {
              updates.name = info.label;
              autoPatch.name = info.label;
          }
          markAuto(autoPatch);
          setFormData(prev => ({ ...prev, ...updates }));

          setUploadStatus(info && (info.label || info.versionName || info.iconUrl)
            ? '安装包解析完成'
            : '安装包已上传，未能解析出信息，请手动填写');
      } catch (err) {
          console.error("APK Upload Error", err);
          setError('安装包上传失败，请重试');
      } finally {
          setIsUploading(false);
          // Clear success status after delay
          setTimeout(() => setUploadStatus(''), 2500);
      }
  };

  // 把还没上传的图标、安装包、截图先传上去，发布和存草稿共用
  const uploadPendingFiles = async () => {
    let iconUrl = formData.icon;
    let downloadUrl = formData.downloadUrl;
    let size = formData.size;
    let version = formData.version;
    const screenshots = [...(formData.screenshots || [])];

    // 1. Upload Icon
    if (iconFile) {
      setUploadStatus(`正在上传图标: ${iconFile.name}...`);
      iconUrl = (await uploadFile(iconFile)).url;
      // 传完就落进表单，保存失败后重试不会再传一遍；手动传的不算自动填
      setIconFile(null);
      clearAuto('icon');
      setFormData(prev => ({ ...prev, icon: iconUrl }));
    }

    // 2. Upload APK or Use External URL
    let platform = formData.platform;
    if (downloadSource === 'upload' && apkFile) {
      // 选中时已经传过（或正在传）的安装包直接复用，绝不传第二次
      setUploadStatus(`正在确认安装包: ${apkFile.name}...`);
      const uploaded = await uploadPackage(apkFile);
      setUploadedPackage(uploaded);
      platform = uploaded.platform;
      downloadUrl = uploaded.url;
      size = uploaded.size;
      // 版本和图标：空的补上，上一次解析自动填的也换成新的，管理员自己写的不动
      if (uploaded.apkInfo?.versionName && canAutoFill('version', version)) {
        version = uploaded.apkInfo.versionName;
        markAuto({ version });
      }
      if (uploaded.apkInfo?.iconUrl && canAutoFill('icon', iconUrl)) {
        iconUrl = uploaded.apkInfo.iconUrl;
        markAuto({ icon: iconUrl });
      }
    } else if (downloadSource === 'url') {
      downloadUrl = externalUrl.trim();
    }

    // 3. Upload Screenshots
    for (let i = 0; i < screenshotFiles.length; i++) {
      const file = screenshotFiles[i];
      setUploadStatus(`正在上传截图 (${i + 1}/${screenshotFiles.length}): ${file.name}...`);
      screenshots.push((await uploadFile(file)).url);
    }
    if (screenshotFiles.length > 0) {
      // 同理：截图传完就写回表单并清空待传列表
      setScreenshotFiles([]);
      setFormData(prev => ({ ...prev, screenshots }));
    }

    return { iconUrl, downloadUrl, size, version, platform, screenshots };
  };

  const buildPayload = (uploaded: Awaited<ReturnType<typeof uploadPendingFiles>>): AppPayload => ({
    ...formData,
    icon: uploaded.iconUrl,
    downloadUrl: uploaded.downloadUrl,
    size: uploaded.size,
    version: uploaded.version,
    platform: uploaded.platform,
    screenshots: uploaded.screenshots
  });

  // 按钮禁用要等下一次渲染才生效，连点两下仍会进两次，这里直接挡掉第二次
  const submitting = useRef(false);

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setIsUploading(true);
    setError('');

    try {
      const payload = buildPayload(await uploadPendingFiles());
      if (draftId !== undefined) {
        delete payload.id;
        delete payload.sourceFile;
        delete payload.savedAt;
      }

      setUploadStatus('正在保存应用信息...');

      if (submissionId !== undefined) {
        await axios.post(`${API_URL}/submissions/${submissionId}/approve`, payload, getAuthHeader());
        refreshSubmissions();
      } else if (initialData && draftId === undefined) {
        await axios.put(`${API_URL}/apps/${initialData.id}`, payload, getAuthHeader());
      } else {
        await axios.post(`${API_URL}/apps`, payload, getAuthHeader());
      }

      // 草稿发布成功后清掉草稿；删除失败不影响已经发布的应用
      if (draftId !== undefined) {
        await axios.delete(`${API_URL}/xun/drafts/${draftId}`, getAuthHeader()).catch(() => undefined);
      }

      await fetchApps();
      onSaved?.();
      onClose();
    } catch (err) {
      console.error(err);
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '上传或保存失败，请重试' : '上传或保存失败，请重试');
    } finally {
      submitting.current = false;
      setIsUploading(false);
      setUploadStatus('');
    }
  };

  const handleSaveDraft = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setIsUploading(true);
    setError('');

    try {
      const payload = buildPayload(await uploadPendingFiles());
      delete payload.id;

      setUploadStatus('正在保存草稿...');
      await axios.post(`${API_URL}/xun/drafts`, draftId !== undefined ? { ...payload, id: draftId } : payload, getAuthHeader());

      onSaved?.();
      onClose();
    } catch (err) {
      console.error(err);
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '保存草稿失败，请重试' : '保存草稿失败，请重试');
    } finally {
      submitting.current = false;
      setIsUploading(false);
      setUploadStatus('');
    }
  };

  const parsedInfo = uploadedPackage?.apkInfo || null;
  const canSaveDraft = !initialData || draftId !== undefined;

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
                {draftId !== undefined ? '编辑草稿' : initialData ? '编辑应用' : '发布新应用'}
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
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">应用名称 <span className="text-red-500">*</span></label>
                      <input 
                        required 
                        type="text" 
                        value={formData.name} 
                        onChange={e => { clearAuto('name'); setFormData(prev => ({ ...prev, name: e.target.value })); }}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>

                    {/* 分类和平台等宽等高，两边看起来一样大 */}
                    <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2">
                      <div className="flex flex-col">
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">分类</label>
                        <CategoryPicker
                          categories={categories}
                          value={formData.category || ''}
                          onChange={name => setFormData(prev => ({ ...prev, category: name }))}
                          className="min-h-[42px] w-full flex-1 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                        />
                      </div>
                      <div className="flex flex-col">
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">平台</label>
                        <PlatformPicker
                          value={formData.platform || 'Android'}
                          onChange={platform => setFormData(prev => ({ ...prev, platform }))}
                          className="flex-1 auto-rows-fr"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                       <div>
                          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">版本号</label>
                          <input 
                            type="text" 
                            value={formData.version} 
                            onChange={e => { clearAuto('version'); setFormData(prev => ({ ...prev, version: e.target.value })); }}
                            className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                            placeholder="v1.0.0"
                          />
                       </div>
                       <div>
                          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">大小</label>
                          <input 
                            type="text" 
                            value={formData.size} 
                            onChange={e => setFormData(prev => ({ ...prev, size: e.target.value }))}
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
                        onChange={e => setFormData(prev => ({ ...prev, developer: e.target.value }))}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">简介</label>
                      <textarea 
                        rows={4}
                        value={formData.description} 
                        onChange={e => setFormData(prev => ({ ...prev, description: e.target.value }))}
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
                              onClick={() => setFormData(prev => ({ ...prev, screenshots: prev.screenshots?.filter((_, i) => i !== idx) }))}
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
                          <input ref={apkInputRef} type="file" accept={PACKAGE_ACCEPT} className="hidden" onChange={e => handleFileChange(e, 'apk')} />
                          {uploadedPackage && (
                            <div className="mt-2 space-y-1 rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-700/60 dark:text-gray-300">
                              {parsedInfo && (parsedInfo.label || parsedInfo.versionName || parsedInfo.iconUrl) ? (
                                <>
                                  <p>已自动解析：{parsedInfo.label || '未识别名称'} · 版本 {parsedInfo.versionName || '未知'} · {uploadedPackage.size} · {platformLabel(uploadedPackage.platform)}</p>
                                  {parsedInfo.packageName && <p className="truncate">包名：{parsedInfo.packageName}</p>}
                                  {!parsedInfo.iconUrl && <p className="text-amber-600 dark:text-amber-400">未能提取图标，请手动上传图标</p>}
                                </>
                              ) : (
                                <p className="text-amber-600 dark:text-amber-400">未能解析出安装包信息，请手动填写并上传图标</p>
                              )}
                              {parsedInfo?.existingAppName && (
                                <p className="text-amber-600 dark:text-amber-400">库中已有「{parsedInfo.existingAppName}」（版本 {parsedInfo.existingVersion || '未知'}）</p>
                              )}
                            </div>
                          )}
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
                          onChange={e => setFormData(prev => ({ ...prev, isPinned: e.target.checked }))}
                          className="rounded text-primary focus:ring-primary" 
                        />
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">置顶应用</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">权重:</label>
                        <input 
                          type="number" 
                          value={formData.sortOrder} 
                          onChange={e => setFormData(prev => ({ ...prev, sortOrder: parseInt(e.target.value) || 0 }))}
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
                {canSaveDraft && (
                  <motion.button 
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.95 }}
                    type="button" 
                    onClick={handleSaveDraft} 
                    disabled={isUploading}
                    className="px-5 py-2 rounded-xl border border-primary/30 text-primary font-medium hover:bg-primary/5 transition-colors disabled:opacity-50"
                  >
                    存草稿
                  </motion.button>
                )}
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="submit"
                  form="appForm"
                  disabled={isUploading}
                  className="px-6 py-2 rounded-xl bg-primary text-white font-medium hover:bg-primary/90 transition-colors shadow-lg shadow-primary/30 disabled:opacity-50 flex items-center gap-2"
                >
                  {isUploading ? `处理中...` : draftId !== undefined ? '发布应用' : '保存应用'}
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
