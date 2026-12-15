import React, { useEffect, useId, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FileBox, Image as ImageIcon, Info, Send, Upload, X } from 'lucide-react';
import axios from 'axios';
import { Category, type Platform } from '../types';
import { getApiUrl } from '../utils/api';
import { detectPlatformFromName, PACKAGE_ACCEPT } from '../utils/platforms';
import PlatformPicker from './PlatformPicker';
import { useToast } from './Toast';

interface SubmissionModalProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
}

const DRAFT_KEY = 'submission-draft';
const INPUT_CLASS = 'w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-sm text-gray-900 outline-none transition-all placeholder:text-gray-400 focus:border-primary/40 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:focus:bg-gray-700';
const initialForm = { name: '', description: '', category: '', developer: '', version: '', size: '', platform: 'Android' };

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const SubmissionModal: React.FC<SubmissionModalProps> = ({ open, onClose, categories }) => {
  const { showToast } = useToast();
  const uid = useId().replace(/:/g, '');
  const [form, setForm] = useState<typeof initialForm>(() => {
    try {
      const draft = localStorage.getItem(DRAFT_KEY);
      return draft ? { ...initialForm, ...JSON.parse(draft) } : initialForm;
    } catch {
      return initialForm;
    }
  });
  const [icon, setIcon] = useState<File | null>(null);
  const [packageFile, setPackageFile] = useState<File | null>(null);
  const [screenshots, setScreenshots] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState(0);
  const iconPreview = useMemo(() => icon ? URL.createObjectURL(icon) : '', [icon]);

  useEffect(() => () => {
    if (iconPreview) URL.revokeObjectURL(iconPreview);
  }, [iconPreview]);

  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(form)); } catch { /* storage is optional */ }
  }, [form]);

  useEffect(() => {
    const available = categories.filter(item => item.name !== '全部');
    if (!available.length) return;
    setForm(previous => available.some(item => item.name === previous.category)
      ? previous
      : { ...previous, category: available[0].name });
  }, [categories]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, submitting, onClose]);

  const update = (key: keyof typeof initialForm, value: string) => {
    setForm(previous => ({ ...previous, [key]: value }));
  };

  const reset = () => {
    setForm({ ...initialForm, category: categories.find(item => item.name !== '全部')?.name || '' });
    setIcon(null);
    setPackageFile(null);
    setScreenshots([]);
    setProgress(0);
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!icon || !packageFile) {
      showToast('请上传应用图标和安装包', 'error');
      return;
    }
    if (screenshots.length > 5) {
      showToast('截图最多上传 5 张', 'error');
      return;
    }

    setSubmitting(true);
    setProgress(0);
    const data = new FormData();
    Object.entries(form).forEach(([key, value]) => data.append(key, value));
    data.append('icon', icon);
    data.append('apk', packageFile);
    screenshots.forEach(file => data.append('screenshots', file));

    try {
      await axios.post(`${getApiUrl()}/submissions`, data, {
        onUploadProgress: event => setProgress(Math.round((event.loaded * 100) / (event.total || 1)))
      });
      showToast('投稿成功，等待管理员审核', 'success');
      reset();
      onClose();
    } catch (error) {
      const message = axios.isAxiosError(error) ? error.response?.data?.message : '';
      showToast(message || '投稿失败，请检查网络后重试', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[1100] flex items-end justify-center bg-gray-950/45 backdrop-blur-sm sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => { if (!submitting) onClose(); }}
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${uid}-title`}
            className="flex max-h-[94dvh] w-full max-w-2xl flex-col rounded-t-[28px] border border-gray-100 bg-white shadow-lift dark:border-gray-700 dark:bg-gray-900 sm:max-h-[90dvh] sm:rounded-[28px]"
            initial={{ opacity: 0, y: 42, scale: 0.97, filter: 'blur(8px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 28, scale: 0.98, filter: 'blur(5px)' }}
            transition={{ type: 'spring', stiffness: 340, damping: 28 }}
            onClick={event => event.stopPropagation()}
          >
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-gray-100 px-5 py-5 dark:border-gray-800 sm:px-7">
              <div>
                <h2 id={`${uid}-title`} className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">分享一款应用</h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">填写基本信息并上传文件，草稿会自动保存在本机。</p>
              </div>
              <button type="button" className="icon-button" disabled={submitting} onClick={onClose} aria-label="关闭投稿窗口">
                <X className="h-5 w-5" />
              </button>
            </header>

            <form onSubmit={handleSubmit} className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
              <fieldset className="space-y-4">
                <legend className="mb-3 text-sm font-bold text-gray-900 dark:text-white">基本信息</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">应用名称 <span className="text-red-500">*</span>
                    <input className={`${INPUT_CLASS} mt-1.5`} required maxLength={60} value={form.name} onChange={event => update('name', event.target.value)} placeholder="例如：桌面工具箱" />
                  </label>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">开发者
                    <input className={`${INPUT_CLASS} mt-1.5`} maxLength={60} value={form.developer} onChange={event => update('developer', event.target.value)} placeholder="个人或团队名称" />
                  </label>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">分类
                    <select className={`${INPUT_CLASS} mt-1.5`} value={form.category} onChange={event => update('category', event.target.value)}>
                      {categories.filter(item => item.name !== '全部').map(item => <option key={item.id} value={item.name}>{item.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">运行平台
                    <PlatformPicker
                      value={form.platform as Platform}
                      onChange={platform => { update('platform', platform); setPackageFile(null); }}
                      className="mt-1.5"
                      ariaLabel="运行平台"
                    />
                  </label>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">版本号 <span className="text-red-500">*</span>
                    <input className={`${INPUT_CLASS} mt-1.5`} required maxLength={30} value={form.version} onChange={event => update('version', event.target.value)} placeholder="例如：2.4.0" />
                  </label>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">安装包大小
                    <input className={`${INPUT_CLASS} mt-1.5`} maxLength={30} value={form.size} onChange={event => update('size', event.target.value)} placeholder="例如：28.6 MB" />
                  </label>
                </div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">应用介绍 <span className="text-red-500">*</span>
                  <textarea className={`${INPUT_CLASS} mt-1.5 min-h-24 resize-y leading-relaxed`} required maxLength={1200} value={form.description} onChange={event => update('description', event.target.value)} placeholder="介绍主要功能、适用场景和注意事项" />
                  <span className="mt-1 block text-right text-xs font-normal text-gray-400">{form.description.length} / 1200</span>
                </label>
              </fieldset>

              <fieldset className="mt-7 border-t border-gray-100 pt-6 dark:border-gray-800">
                <legend className="mb-4 pt-1 text-sm font-bold text-gray-900 dark:text-white">文件与预览</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">应用图标 <span className="text-red-500">*</span></span>
                    <input id={`${uid}-icon`} type="file" accept="image/*" className="sr-only" onChange={event => setIcon(event.target.files?.[0] || null)} />
                    <label htmlFor={`${uid}-icon`} className="flex min-h-32 cursor-pointer items-center gap-4 rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-4 transition-colors hover:border-primary/50 hover:bg-primary/5 dark:border-gray-600 dark:bg-gray-800">
                      {iconPreview ? <img src={iconPreview} alt="待上传图标预览" className="h-16 w-16 rounded-2xl object-cover shadow-soft" /> : <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><ImageIcon className="h-6 w-6" /></span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-gray-800 dark:text-gray-200">{icon ? icon.name : '选择图片'}</span>
                        <span className="mt-1 block text-xs text-gray-400">{icon ? formatFileSize(icon.size) : 'PNG / JPG / WebP，建议正方形'}</span>
                      </span>
                    </label>
                  </div>

                  <div>
                    <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">安装包 <span className="text-red-500">*</span></span>
                    <input id={`${uid}-package`} type="file" accept={PACKAGE_ACCEPT} className="sr-only" onChange={event => {
                      const file = event.target.files?.[0] || null;
                      setPackageFile(file);
                      // 选了安装包就按扩展名自动标记系统
                      if (file) update('platform', detectPlatformFromName(file.name));
                    }} />
                    <label htmlFor={`${uid}-package`} className="flex min-h-32 cursor-pointer items-center gap-4 rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-4 transition-colors hover:border-primary/50 hover:bg-primary/5 dark:border-gray-600 dark:bg-gray-800">
                      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><FileBox className="h-6 w-6" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-gray-800 dark:text-gray-200">{packageFile ? packageFile.name : '选择安装包'}</span>
                        <span className="mt-1 block text-xs text-gray-400">{packageFile ? formatFileSize(packageFile.size) : 'APK / IPA / EXE / MSI / DMG / DEB 等安装包'}</span>
                      </span>
                    </label>
                  </div>
                </div>

                <div className="mt-4">
                  <span className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">应用截图 <span className="font-normal text-gray-400">（最多 5 张）</span></span>
                  <input id={`${uid}-screenshots`} type="file" accept="image/*" multiple className="sr-only" onChange={event => setScreenshots(Array.from(event.target.files || []).slice(0, 5))} />
                  <label htmlFor={`${uid}-screenshots`} className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-gray-300 px-4 py-4 text-sm text-gray-500 transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary dark:border-gray-600 dark:text-gray-400">
                    <Upload className="h-4 w-4" /> {screenshots.length ? `已选择 ${screenshots.length} 张截图` : '上传应用截图'}
                  </label>
                </div>
              </fieldset>

              <div className="mt-5 flex gap-2 rounded-xl bg-primary/5 p-3 text-xs leading-relaxed text-gray-500 dark:bg-primary/10 dark:text-gray-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> 请只上传有权分享的内容。提交后由管理员审核，不会直接展示在首页。
              </div>

              {submitting && (
                <div className="mt-5" role="status" aria-label={`上传进度 ${progress}%`}>
                  <div className="mb-2 flex justify-between text-xs text-gray-500"><span>正在上传，请勿关闭</span><span className="font-semibold tabular-nums text-primary">{progress}%</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800"><motion.div className="h-full rounded-full bg-primary" animate={{ width: `${progress}%` }} transition={{ duration: 0.18 }} /></div>
                </div>
              )}
            </form>

            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-gray-100 px-5 py-4 dark:border-gray-800 sm:px-7">
              <span className="hidden text-xs text-gray-400 sm:block">草稿已自动保存</span>
              <div className="flex w-full gap-3 sm:w-auto">
                <button type="button" className="flex-1 rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 sm:flex-none" disabled={submitting} onClick={onClose}>暂存并关闭</button>
                <motion.button type="button" whileTap={{ scale: 0.97 }} className="primary-button flex-1 px-5 sm:flex-none" disabled={submitting} onClick={handleSubmit}>
                  <Send className="h-4 w-4" /> {submitting ? '正在提交' : '提交审核'}
                </motion.button>
              </div>
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default SubmissionModal;
