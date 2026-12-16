import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check, ChevronLeft, ChevronRight, Clock, FolderSync, History, Loader2, Pause, Play, Plus, ScanSearch, Search, Trash2, X,
} from 'lucide-react';
import type { Category } from '../../../types';
import { getApiUrl } from '../../../utils/api';
import CategoryPicker from '../../../components/CategoryPicker';
import SelectPicker from '../../../components/SelectPicker';
import { useToast } from '../../../components/Toast';

const API_URL = getApiUrl();
const easeOut = [0.22, 1, 0.36, 1] as const;
const DEFAULT_INTERVALS = [0, 30, 60, 180, 300, 900, 1800, 3600];
const DETAIL_PAGE_SIZE = 6;
const FOLDER_PAGE_SIZE = 5;

interface AutoImportResult {
  total: number;
  processed: number;
  imported: number;
  skipped: number;
  failed: number;
  truncated?: boolean;
  at?: string;
}

interface AutoImportLogItem {
  file: string;
  status: 'imported' | 'skipped' | 'failed';
  name?: string;
  version?: string;
  size?: string;
  reason?: string;
  at?: string;
}

interface AutoImportFolder {
  id: string;
  path: string;
  category: string;
  mode: 'draft' | 'publish';
  intervalSec: number;
  enabled: boolean;
  createdAt: string;
  lastScanAt: string;
  lastError: string;
  lastResult: AutoImportResult | null;
  recent: AutoImportLogItem[];
  logTotal: number;
}

interface AutoImportPayload {
  folders: AutoImportFolder[];
  scanning: boolean;
  intervals: number[];
  defaultIntervalSec: number;
  tickMs: number;
}

interface AutoImportLogPage {
  id: string;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: AutoImportLogItem[];
  counts?: { all: number; imported: number; skipped: number; failed: number };
}

type IntervalUnit = 'sec' | 'min' | 'hour';
const UNIT_SECONDS: Record<IntervalUnit, number> = { sec: 1, min: 60, hour: 3600 };
const CUSTOM_INTERVAL_VALUE = '__custom__';

const intervalUnitOptions = [
  { value: 'sec', label: '秒' },
  { value: 'min', label: '分钟' },
  { value: 'hour', label: '小时' },
];

// 自定义间隔：必须为整数且换算后在 10 秒 – 24 小时之间
function resolveCustomInterval(value: string, unit: IntervalUnit) {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  const total = num * UNIT_SECONDS[unit];
  if (!Number.isInteger(total) || total < 10 || total > 86400) return null;
  return total;
}

function splitCustomInterval(sec: number): { value: string; unit: IntervalUnit } {
  if (sec > 0 && sec % 3600 === 0 && sec / 3600 <= 24) return { value: String(sec / 3600), unit: 'hour' };
  if (sec > 0 && sec % 60 === 0 && sec / 60 <= 1440) return { value: String(sec / 60), unit: 'min' };
  return sec > 0 ? { value: String(sec), unit: 'sec' } : { value: '5', unit: 'min' };
}

interface AutoImportModalProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  getAuthHeader: () => { headers: { Authorization: string } };
  onRefresh: () => void;
}

function intervalLabel(sec: number) {
  if (!sec) return '自动（智能）';
  if (sec % 3600 === 0) return `每 ${sec / 3600} 小时`;
  if (sec % 60 === 0) return `每 ${sec / 60} 分钟`;
  return `每 ${sec} 秒`;
}

function formatScanTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (num: number) => String(num).padStart(2, '0');
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatLogTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (num: number) => String(num).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const statusMeta = (item: AutoImportLogItem) => {
  if (item.status === 'imported') {
    return {
      label: '已入库',
      icon: <Check className="h-3.5 w-3.5" />,
      chip: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
      iconColor: 'text-emerald-500',
    };
  }
  if (item.status === 'failed') {
    return {
      label: item.reason || '处理失败',
      icon: <X className="h-3.5 w-3.5" />,
      chip: 'bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300',
      iconColor: 'text-rose-500',
    };
  }
  return {
    label: item.reason || '已跳过',
    icon: <span className="text-[11px] leading-none">↷</span>,
    chip: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300',
    iconColor: 'text-gray-400',
  };
};

const AutoImportModal: React.FC<AutoImportModalProps> = ({ open, onClose, categories, getAuthHeader, onRefresh }) => {
  const { showToast } = useToast();
  const [payload, setPayload] = useState<AutoImportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [path, setPath] = useState('');
  const [category, setCategory] = useState('');
  const [formMode, setFormMode] = useState<'draft' | 'publish'>('draft');
  const [formInterval, setFormInterval] = useState('0');
  const [formCustomValue, setFormCustomValue] = useState('5');
  const [formCustomUnit, setFormCustomUnit] = useState<IntervalUnit>('min');
  const [formError, setFormError] = useState('');
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // 入库记录弹窗（分页）
  const [detailFolder, setDetailFolder] = useState<AutoImportFolder | null>(null);
  const [detailPage, setDetailPage] = useState(1);
  const [detailData, setDetailData] = useState<AutoImportLogPage | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailSearch, setDetailSearch] = useState('');
  const [appliedDetailSearch, setAppliedDetailSearch] = useState('');
  const [detailStatus, setDetailStatus] = useState('all');
  // 卡片上选择「自定义间隔…」时打开的小弹窗
  const [customDialog, setCustomDialog] = useState<{ folder: AutoImportFolder; value: string; unit: IntervalUnit } | null>(null);
  const [customDialogError, setCustomDialogError] = useState('');
  // 已添加文件夹列表分页，避免添加太多后滚动很长
  const [folderPage, setFolderPage] = useState(1);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  // 记录每个文件夹上次看到的扫描结果，后台扫描新入库时通知草稿箱 / 应用列表静默刷新
  const seenScanRef = useRef(new Map<string, string>());
  const categoryOptions = categories.filter(item => item.name !== '全部');
  const folders = payload?.folders || [];
  const folderTotalPages = Math.max(1, Math.ceil(folders.length / FOLDER_PAGE_SIZE));
  const safeFolderPage = Math.min(Math.max(1, folderPage), folderTotalPages);
  const visibleFolders = folders.slice((safeFolderPage - 1) * FOLDER_PAGE_SIZE, safeFolderPage * FOLDER_PAGE_SIZE);
  const intervals = payload?.intervals?.length ? payload.intervals : DEFAULT_INTERVALS;
  const intervalOptions = intervals.map(value => ({ value: String(value), label: intervalLabel(value) }));

  // 表单里选「自定义间隔」时换算为秒数，非法时返回 null
  const formCustomSeconds = formInterval === 'custom'
    ? resolveCustomInterval(formCustomValue, formCustomUnit)
    : null;

  const notifyNewImports = useCallback((folders: AutoImportFolder[]) => {
    let shouldRefresh = false;
    for (const folder of folders) {
      if (!folder.lastScanAt || !folder.lastResult) continue;
      const key = `${folder.id}:${folder.lastScanAt}`;
      const previous = seenScanRef.current.get(folder.id);
      if (previous === key) continue;
      seenScanRef.current.set(folder.id, key);
      if (previous !== undefined && folder.lastResult.imported > 0) shouldRefresh = true;
    }
    if (shouldRefresh) onRefreshRef.current();
  }, []);

  const applyPayload = useCallback((data: AutoImportPayload) => {
    setPayload(data);
    notifyNewImports(data.folders);
  }, [notifyNewImports]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setLoadError('');
    setFormError('');
    setCategory(prev => prev || categoryOptions[0]?.name || '');
    setFormInterval(String(payload?.defaultIntervalSec ?? 0));

    const load = async (silent: boolean) => {
      try {
        const res = await axios.get<AutoImportPayload>(`${API_URL}/xun/auto-import`, getAuthHeader());
        if (!alive) return;
        applyPayload(res.data);
        if (!silent) setLoadError('');
      } catch (err) {
        if (!alive || silent) return;
        setLoadError(axios.isAxiosError(err) ? err.response?.data?.message || '自动入库列表加载失败' : '自动入库列表加载失败');
      } finally {
        if (alive && !silent) setLoading(false);
      }
    };

    void load(false);
    const timer = window.setInterval(() => { void load(true); }, 3500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (detailFolder) {
        setDetailFolder(null);
        return;
      }
      if (!adding && !busyId) onClose();
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, adding, busyId, detailFolder, onClose]);

  useEffect(() => {
    if (folderPage > folderTotalPages) setFolderPage(folderTotalPages);
  }, [folderPage, folderTotalPages]);

  const liveDetailFolder = detailFolder
    ? payload?.folders.find(item => item.id === detailFolder.id) || detailFolder
    : null;
  const liveDetailLogTotal = liveDetailFolder?.logTotal ?? 0;

  // 搜索输入停顿 280ms 再请求，避免每敲一个字发一次请求
  useEffect(() => {
    const next = detailSearch.trim();
    if (next === appliedDetailSearch) return;
    const timer = window.setTimeout(() => {
      setAppliedDetailSearch(next);
      setDetailPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [detailSearch, appliedDetailSearch]);

  // 打开或记录条数 / 搜索 / 筛选变化时加载当前页
  useEffect(() => {
    if (!detailFolder) return;
    let alive = true;
    setDetailLoading(true);
    setDetailError('');
    axios.get<AutoImportLogPage>(`${API_URL}/xun/auto-import/${detailFolder.id}/logs`, {
      params: {
        page: detailPage,
        limit: DETAIL_PAGE_SIZE,
        search: appliedDetailSearch || undefined,
        status: detailStatus === 'all' ? undefined : detailStatus,
      },
      ...getAuthHeader(),
    }).then(res => {
      if (!alive) return;
      setDetailData(res.data);
      if (res.data.page !== detailPage) setDetailPage(res.data.page);
    }).catch(err => {
      if (!alive) return;
      setDetailError(axios.isAxiosError(err) ? err.response?.data?.message || '入库记录加载失败' : '入库记录加载失败');
    }).finally(() => {
      if (alive) setDetailLoading(false);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailFolder?.id, detailPage, liveDetailLogTotal, appliedDetailSearch, detailStatus]);

  const openDetail = (folder: AutoImportFolder) => {
    setDetailFolder(folder);
    setDetailPage(1);
    setDetailData(null);
    setDetailError('');
    setDetailSearch('');
    setAppliedDetailSearch('');
    setDetailStatus('all');
  };

  const closeDetail = () => {
    setDetailFolder(null);
    setDetailData(null);
    setDetailError('');
    setDetailSearch('');
    setAppliedDetailSearch('');
    setDetailStatus('all');
    setCustomDialogError('');
  };

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanPath = path.trim();
    const cleanCategory = category.trim();
    if (!cleanPath) {
      setFormError('请输入服务器上的文件夹路径');
      return;
    }
    if (!cleanCategory) {
      setFormError('请选择入库到哪个分类');
      return;
    }
    if (formInterval === 'custom' && formCustomSeconds === null) {
      setFormError('自定义检查间隔需为整数，且在 10 秒到 24 小时之间');
      return;
    }
    setAdding(true);
    setFormError('');
    try {
      const res = await axios.post<AutoImportPayload>(`${API_URL}/xun/auto-import`, {
        path: cleanPath,
        category: cleanCategory,
        mode: formMode,
        intervalSec: formInterval === 'custom' ? formCustomSeconds : (Number(formInterval) || 0),
      }, getAuthHeader());
      applyPayload(res.data);
      setFolderPage(Math.max(1, Math.ceil(res.data.folders.length / FOLDER_PAGE_SIZE)));
      setPath('');
      showToast('已添加自动入库文件夹，后台开始扫描', 'success');
    } catch (err) {
      setFormError(axios.isAxiosError(err) ? err.response?.data?.message || '添加失败，请检查路径' : '添加失败，请检查路径');
    } finally {
      setAdding(false);
    }
  };

  const handleScan = async (folder: AutoImportFolder) => {
    if (busyId) return;
    setBusyId(`scan:${folder.id}`);
    try {
      const res = await axios.post<AutoImportPayload>(`${API_URL}/xun/auto-import/${folder.id}/scan`, {}, getAuthHeader());
      applyPayload(res.data);
      const updated = res.data.folders.find(item => item.id === folder.id);
      if (updated?.lastError) {
        showToast(updated.lastError, 'error');
      } else if (updated?.lastResult?.imported) {
        showToast(`扫描完成，新入库 ${updated.lastResult.imported} 个安装包`, 'success');
        onRefreshRef.current();
      } else if (updated?.lastResult?.failed) {
        showToast(`扫描完成，${updated.lastResult.failed} 个文件处理失败`, 'info');
      } else {
        showToast(updated?.lastResult?.skipped ? '没有新文件，重复或无效安装包已跳过' : '扫描完成，没有发现新安装包', 'info');
      }
    } catch (err) {
      const status = axios.isAxiosError(err) ? err.response?.status : 0;
      showToast(status === 409 ? '这个文件夹正在扫描中，请稍候' : (axios.isAxiosError(err) ? err.response?.data?.message || '扫描失败，请重试' : '扫描失败，请重试'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleInterval = async (folder: AutoImportFolder, value: string) => {
    const nextSec = Number(value);
    if (nextSec === folder.intervalSec) return;
    if (busyId) return;
    setBusyId(`interval:${folder.id}`);
    try {
      const res = await axios.put<AutoImportPayload>(`${API_URL}/xun/auto-import/${folder.id}`, { intervalSec: nextSec }, getAuthHeader());
      applyPayload(res.data);
      showToast(`检查频率已改为「${intervalLabel(nextSec)}」`, 'success');
    } catch (err) {
      showToast(axios.isAxiosError(err) ? err.response?.data?.message || '修改检查频率失败' : '修改检查频率失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openCustomDialog = (folder: AutoImportFolder) => {
    const { value, unit } = splitCustomInterval(folder.intervalSec || 0);
    setCustomDialog({ folder, value, unit });
    setCustomDialogError('');
  };

  const submitCustomDialog = async () => {
    if (!customDialog) return;
    const seconds = resolveCustomInterval(customDialog.value, customDialog.unit);
    if (seconds === null) {
      setCustomDialogError('请输入整数，换算后在 10 秒到 24 小时之间');
      return;
    }
    const folder = customDialog.folder;
    setCustomDialog(null);
    setCustomDialogError('');
    await handleInterval(folder, String(seconds));
  };

  const handleToggle = async (folder: AutoImportFolder) => {
    if (busyId) return;
    setBusyId(`toggle:${folder.id}`);
    try {
      const res = await axios.put<AutoImportPayload>(`${API_URL}/xun/auto-import/${folder.id}`, { enabled: !folder.enabled }, getAuthHeader());
      applyPayload(res.data);
      showToast(!folder.enabled ? '已启用自动入库' : '已暂停自动入库', 'success');
    } catch (err) {
      showToast(axios.isAxiosError(err) ? err.response?.data?.message || '操作失败，请重试' : '操作失败，请重试', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (folder: AutoImportFolder) => {
    if (busyId) return;
    if (!confirm(`确定移除自动入库文件夹「${folder.path}」吗？已入库的应用和草稿不会被删除。`)) return;
    setBusyId(`delete:${folder.id}`);
    try {
      const res = await axios.delete<AutoImportPayload>(`${API_URL}/xun/auto-import/${folder.id}`, getAuthHeader());
      seenScanRef.current.delete(folder.id);
      applyPayload(res.data);
      if (detailFolder?.id === folder.id) closeDetail();
      showToast('已移除自动入库文件夹', 'success');
    } catch (err) {
      showToast(axios.isAxiosError(err) ? err.response?.data?.message || '移除失败，请重试' : '移除失败，请重试', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const detail = liveDetailFolder;

  return (
    <>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-3 backdrop-blur-sm sm:p-4"
              onClick={() => { if (!adding && !busyId) onClose(); }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="自动入库"
                initial={{ opacity: 0, y: 20, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.97 }}
                transition={{ duration: 0.24, ease: easeOut }}
                onClick={event => event.stopPropagation()}
                className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-[24px] border border-gray-100 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800"
              >
                {/* 头部 */}
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700 sm:px-6">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
                      <FolderSync className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
                        自动入库
                        {payload?.scanning && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                            <Loader2 className="h-3 w-3 animate-spin" /> 正在扫描
                          </span>
                        )}
                      </h2>
                      <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">指定文件夹里新出现的安装包会自动校验、解析并入库</p>
                    </div>
                  </div>
                  <button type="button" onClick={onClose} disabled={adding || Boolean(busyId)} className="icon-button disabled:opacity-50" aria-label="关闭自动入库">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* 内容 */}
                <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
                  <form onSubmit={handleAdd} className="space-y-3.5 rounded-2xl border border-gray-100 bg-gray-50/60 p-4 dark:border-gray-700 dark:bg-gray-900/25">
                    <div>
                      <label htmlFor="auto-import-path" className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">文件夹路径</label>
                      <input
                        id="auto-import-path"
                        type="text"
                        value={path}
                        onChange={event => setPath(event.target.value)}
                        placeholder="例如：/vol1/1000/自动入库"
                        className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-primary/50 focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      />
                    </div>

                    <div>
                      <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">入库到分类</span>
                      <CategoryPicker
                        categories={categoryOptions}
                        value={category}
                        onChange={setCategory}
                        ariaLabel="自动入库分类"
                        className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-900 transition-colors focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">入库方式</span>
                        <div className="inline-flex w-fit max-w-full rounded-xl bg-gray-200/70 p-1 dark:bg-gray-700" role="group" aria-label="入库方式">
                          {([
                            { key: 'draft' as const, label: '先存草稿' },
                            { key: 'publish' as const, label: '直接入库' },
                          ]).map(item => {
                            const active = formMode === item.key;
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() => setFormMode(item.key)}
                                aria-pressed={active}
                                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold leading-none transition-all sm:text-sm ${active ? 'bg-white text-primary shadow-sm dark:bg-gray-600 dark:text-white' : 'text-gray-500 hover:text-gray-700 dark:text-gray-300'}`}
                              >
                                {item.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">检查频率</span>
                        <SelectPicker
                          ariaLabel="检查频率"
                          value={formInterval}
                          onChange={setFormInterval}
                          className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-900 transition-colors focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          options={[...intervalOptions, { value: 'custom', label: '自定义间隔…' }]}
                          minMenuWidth={168}
                        />
                      </div>
                    </div>

                    {formInterval === 'custom' && (
                      <div className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 dark:border-gray-600 dark:bg-gray-700/60">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-gray-600 dark:text-gray-300">每</span>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={formCustomValue}
                            onChange={event => setFormCustomValue(event.target.value)}
                            aria-label="自定义间隔数值"
                            className="h-9 w-24 rounded-lg border border-gray-200 bg-gray-50 px-2.5 text-sm text-gray-900 outline-none transition-colors focus:border-primary/50 focus:ring-2 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                          />
                          <SelectPicker
                            ariaLabel="自定义间隔单位"
                            value={formCustomUnit}
                            onChange={value => setFormCustomUnit(value as IntervalUnit)}
                            className="h-9 min-w-[84px] rounded-lg border border-gray-200 bg-gray-50 px-2.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                            options={intervalUnitOptions}
                            minMenuWidth={96}
                          />
                          <span className="text-xs text-gray-500 dark:text-gray-400">检查一次（含子文件夹）</span>
                        </div>
                        <p className={`mt-1.5 text-[11px] ${formCustomSeconds === null ? 'text-rose-500' : 'text-gray-400 dark:text-gray-500'}`}>
                          {formCustomSeconds === null
                            ? '请输入整数，换算后在 10 秒到 24 小时之间'
                            : `相当于每 ${formCustomSeconds} 秒检查一次`}
                        </p>
                      </div>
                    )}

                    {formError && <p className="text-xs text-red-500" role="alert">{formError}</p>}

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-gray-500 dark:text-gray-400">
                        {formInterval === 'custom'
                          ? '按自定义间隔检查文件夹（含子文件夹），只把真正有效的安装包装入库，自动识别名称、版本、大小、系统与 Windows 图标，重复包自动跳过。'
                          : Number(formInterval) === 0
                            ? '自动模式会根据磁盘读写耗时、系统负载、内存占用和文件活跃度智能安排检查，不会频繁读盘；只把真正有效的安装包装入库，重复包自动跳过。'
                            : `${intervalLabel(Number(formInterval))}检查一次（含子文件夹），只把真正有效的安装包装入库，自动识别名称、版本、大小、系统与 Windows 图标，重复包自动跳过。`}
                      </p>
                      <motion.button
                        type="submit"
                        whileTap={{ scale: 0.97 }}
                        disabled={adding}
                        className="primary-button shrink-0 justify-center self-stretch disabled:opacity-60 sm:self-auto"
                      >
                        {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                        {adding ? '正在添加…' : '添加并开始扫描'}
                      </motion.button>
                    </div>
                  </form>

                  {loadError && (
                    <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">{loadError}</p>
                  )}

                  <div>
                    <p className="mb-2 text-xs font-semibold text-gray-500 dark:text-gray-400">已添加的文件夹（{folders.length}）</p>

                    {loading && !payload ? (
                      <div className="space-y-2.5">
                        {[0, 1].map(index => (
                          <div key={index} className="animate-pulse rounded-2xl border border-gray-100 p-4 dark:border-gray-700">
                            <div className="h-4 w-2/3 rounded bg-gray-100 dark:bg-gray-700" />
                            <div className="mt-2 h-3 w-1/2 rounded bg-gray-100 dark:bg-gray-700" />
                          </div>
                        ))}
                      </div>
                    ) : loadError && !payload ? null : folders.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-gray-200 px-4 py-9 text-center dark:border-gray-600">
                        <span className="anim-float-tilt grid h-11 w-11 place-items-center rounded-2xl bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500">
                          <FolderSync className="h-5 w-5" />
                        </span>
                        <p className="mt-3 text-sm font-medium text-gray-600 dark:text-gray-300">还没有自动入库文件夹</p>
                        <p className="mt-1 max-w-sm text-xs leading-relaxed text-gray-400 dark:text-gray-500">在上面填入服务器上的文件夹路径，放入新安装包后会自动处理，不需要手动点导入。</p>
                      </div>
                    ) : (
                      <ul className="space-y-2.5">
                        <AnimatePresence initial={false}>
                          {visibleFolders.map(folder => {
                            const scanBusy = busyId === `scan:${folder.id}`;
                            const toggleBusy = busyId === `toggle:${folder.id}`;
                            const deleteBusy = busyId === `delete:${folder.id}`;
                            const intervalBusy = busyId === `interval:${folder.id}`;
                            return (
                              <motion.li
                                key={folder.id}
                                layout
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, x: 20 }}
                                transition={{ duration: 0.2, ease: easeOut }}
                                className={`rounded-2xl border p-3.5 transition-colors ${folder.enabled ? 'border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800/60' : 'border-gray-100 bg-gray-50/70 dark:border-gray-700 dark:bg-gray-900/30'}`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <p className="break-all font-mono text-xs font-semibold leading-relaxed text-gray-800 dark:text-gray-100">{folder.path}</p>
                                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-primary">{folder.category}</span>
                                      <span className={`rounded-md px-1.5 py-0.5 font-medium ${folder.mode === 'publish' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'}`}>
                                        {folder.mode === 'publish' ? '直接入库' : '存为草稿'}
                                      </span>
                                      <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${folder.enabled ? 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300' : 'bg-gray-200/70 text-gray-500 dark:bg-gray-700/60 dark:text-gray-400'}`}>
                                        <span className={`h-1.5 w-1.5 rounded-full ${folder.enabled ? 'bg-emerald-500' : 'bg-gray-400'}`} />
                                        {folder.enabled ? '监听中' : '已暂停'}
                                      </span>
                                      <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                                        <Clock className="h-3 w-3" /> {intervalLabel(folder.intervalSec)}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={folder.enabled}
                                      aria-label={folder.enabled ? '暂停自动入库' : '启用自动入库'}
                                      title={folder.enabled ? '暂停' : '启用'}
                                      disabled={Boolean(busyId)}
                                      onClick={() => { void handleToggle(folder); }}
                                      className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-60 ${folder.enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'}`}
                                    >
                                      <motion.span
                                        layout
                                        transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                                        className={`absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow ${folder.enabled ? 'right-0.5' : 'left-0.5'}`}
                                      >
                                        {toggleBusy && <Loader2 className="h-3 w-3 animate-spin text-primary" />}
                                      </motion.span>
                                    </button>
                                  </div>
                                </div>

                                <div className="mt-2.5 space-y-1 text-[11px] leading-relaxed">
                                  {folder.lastError ? (
                                    <p className="font-medium text-rose-500 dark:text-rose-400">{folder.lastError}</p>
                                  ) : folder.lastScanAt ? (
                                    <p className="text-gray-500 dark:text-gray-400">
                                      上次检查 {formatScanTime(folder.lastScanAt)}
                                      {folder.lastResult && (
                                        <span className="ml-1.5 text-gray-400 dark:text-gray-500">
                                          {folder.lastResult.processed > 0
                                            ? `处理 ${folder.lastResult.processed} 个：入库 ${folder.lastResult.imported}，跳过 ${folder.lastResult.skipped}，失败 ${folder.lastResult.failed}`
                                            : `共 ${folder.lastResult.total} 个安装包，暂无新增`}
                                        </span>
                                      )}
                                    </p>
                                  ) : (
                                    <p className="text-gray-400 dark:text-gray-500">等待首次检查…</p>
                                  )}
                                  {folder.lastResult?.truncated && (
                                    <p className="text-amber-600 dark:text-amber-400">文件数量较多，本次只处理了前 1000 个，剩余文件会在后续检查中继续处理。</p>
                                  )}
                                </div>

                                {folder.logTotal > 0 && (
                                  <div className="mt-2.5 space-y-1 border-t border-gray-100 pt-2.5 dark:border-gray-700/70">
                                    {folder.recent.slice(0, 2).map((item, index) => {
                                      const meta = statusMeta(item);
                                      return (
                                        <div key={`${item.file}-${item.at || index}`} className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
                                          <span className={`shrink-0 ${meta.iconColor}`}>{meta.icon}</span>
                                          <span className="min-w-0 flex-1 truncate text-gray-600 dark:text-gray-300" title={item.file}>
                                            {item.name ? `${item.name}${item.version ? ` ${item.version}` : ''}${item.size ? ` · ${item.size}` : ''}` : item.file}
                                          </span>
                                          <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${meta.chip}`}>{meta.label}</span>
                                        </div>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      onClick={() => openDetail(folder)}
                                      className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/5"
                                    >
                                      <History className="h-3 w-3" /> 更多入库记录（{folder.logTotal}）
                                      <ChevronRight className="h-3 w-3" />
                                    </button>
                                  </div>
                                )}

                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.96 }}
                                    disabled={Boolean(busyId) || !folder.enabled}
                                    onClick={() => { void handleScan(folder); }}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/15 disabled:opacity-50"
                                  >
                                    {scanBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
                                    {scanBusy ? '扫描中…' : '立即扫描'}
                                  </motion.button>
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.96 }}
                                    disabled={Boolean(busyId)}
                                    onClick={() => { void handleToggle(folder); }}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200 disabled:opacity-50 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                                  >
                                    {folder.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                                    {folder.enabled ? '暂停' : '启用'}
                                  </motion.button>
                                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-gray-50 px-2 py-1 text-[11px] text-gray-500 dark:bg-gray-700/50 dark:text-gray-300">
                                    <Clock className="h-3.5 w-3.5" />
                                    <SelectPicker
                                      ariaLabel={`${folder.path} 检查频率`}
                                      value={String(folder.intervalSec ?? 0)}
                                      onChange={value => {
                                        if (value === CUSTOM_INTERVAL_VALUE) { openCustomDialog(folder); return; }
                                        void handleInterval(folder, value);
                                      }}
                                      disabled={Boolean(busyId) || intervalBusy}
                                      className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-600 transition-colors focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200"
                                      options={[
                                        ...intervalOptions,
                                        ...(folder.intervalSec && !intervals.includes(folder.intervalSec)
                                          ? [{ value: String(folder.intervalSec), label: intervalLabel(folder.intervalSec) }]
                                          : []),
                                        { value: CUSTOM_INTERVAL_VALUE, label: '自定义间隔…' },
                                      ]}
                                      minMenuWidth={180}
                                    />
                                  </span>
                                  <motion.button
                                    type="button"
                                    whileTap={{ scale: 0.96 }}
                                    disabled={Boolean(busyId)}
                                    onClick={() => { void handleDelete(folder); }}
                                    className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                                  >
                                    {deleteBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                                    移除
                                  </motion.button>
                                </div>
                              </motion.li>
                            );
                          })}
                        </AnimatePresence>
                      </ul>
                    )}
                    {folders.length > FOLDER_PAGE_SIZE && (
                      <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-gray-50/70 px-3.5 py-2.5 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-400">
                        <span className="min-w-0 truncate">共 {folders.length} 个文件夹，每页 {FOLDER_PAGE_SIZE} 个</span>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            disabled={safeFolderPage <= 1}
                            onClick={() => setFolderPage(page => Math.max(1, page - 1))}
                            aria-label="上一页文件夹"
                            className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-medium text-gray-600 transition-colors hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                          </button>
                          <span className="tabular-nums text-gray-600 dark:text-gray-300">{safeFolderPage} / {folderTotalPages}</span>
                          <button
                            type="button"
                            disabled={safeFolderPage >= folderTotalPages}
                            onClick={() => setFolderPage(page => Math.min(folderTotalPages, page + 1))}
                            aria-label="下一页文件夹"
                            className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-medium text-gray-600 transition-colors hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
                          >
                            下一页 <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* 入库记录明细弹窗：卡片上只露 2 条，更多内容分页查看 */}
      {createPortal(
        <AnimatePresence>
          {detail && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[160] flex items-center justify-center bg-black/35 p-3 backdrop-blur-sm sm:p-4"
              onClick={closeDetail}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="入库记录"
                initial={{ opacity: 0, y: 18, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 14, scale: 0.97 }}
                transition={{ duration: 0.22, ease: easeOut }}
                onClick={event => event.stopPropagation()}
                className="flex max-h-[84dvh] w-full max-w-lg flex-col overflow-hidden rounded-[24px] border border-gray-100 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800"
              >
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-2 text-base font-bold text-gray-900 dark:text-white">
                      <History className="h-4 w-4 text-primary" /> 入库记录
                    </h3>
                    <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-gray-500 dark:text-gray-400" title={detail.path}>{detail.path}</p>
                  </div>
                  <button type="button" onClick={closeDetail} className="icon-button shrink-0" aria-label="关闭入库记录">
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex shrink-0 flex-col gap-2 border-b border-gray-100 px-5 py-3 dark:border-gray-700 sm:flex-row sm:items-center">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      type="search"
                      value={detailSearch}
                      onChange={event => setDetailSearch(event.target.value)}
                      placeholder="搜索文件名 / 应用名 / 原因"
                      aria-label="搜索入库记录"
                      className="w-full rounded-xl border border-gray-200 bg-gray-50 py-2 pl-9 pr-3 text-sm text-gray-800 outline-none transition-colors placeholder:text-gray-400 focus:border-primary/50 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:focus:bg-gray-700"
                    />
                  </div>
                  <SelectPicker
                    ariaLabel="筛选入库状态"
                    value={detailStatus}
                    onChange={value => { setDetailStatus(value); setDetailPage(1); }}
                    className="w-full shrink-0 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700 transition-colors focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 sm:w-40"
                    options={[
                      { value: 'all', label: '全部状态' },
                      { value: 'imported', label: '已入库' },
                      { value: 'skipped', label: '已跳过' },
                      { value: 'failed', label: '失败' },
                    ]}
                    minMenuWidth={140}
                  />
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4">
                  {detailError ? (
                    <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">{detailError}</p>
                  ) : detailLoading && !detailData ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-xs text-gray-400">
                      <Loader2 className="h-4 w-4 animate-spin" /> 正在加载记录…
                    </div>
                  ) : detailData && detailData.items.length > 0 ? (
                    <ul className={`space-y-2 transition-opacity duration-200 ${detailLoading ? 'opacity-50' : 'opacity-100'}`}>
                      {detailData.items.map((item, index) => {
                        const meta = statusMeta(item);
                        return (
                          <li key={`${item.file}-${item.at || index}`} className="rounded-2xl border border-gray-100 bg-gray-50/60 px-3.5 py-3 dark:border-gray-700 dark:bg-gray-900/25">
                            <div className="flex items-start gap-2">
                              <span className={`mt-0.5 shrink-0 ${meta.iconColor}`}>{meta.icon}</span>
                              <div className="min-w-0 flex-1">
                                <p className="break-all text-sm font-semibold text-gray-800 dark:text-gray-100">
                                  {item.name || item.file}
                                  {item.version ? <span className="ml-1 text-xs font-normal text-gray-400">v{item.version}</span> : null}
                                </p>
                                <p className="mt-0.5 break-all font-mono text-[11px] text-gray-400 dark:text-gray-500">
                                  {item.file}{item.size ? ` · ${item.size}` : ''}
                                </p>
                                {item.status !== 'imported' && (item.reason || item.status === 'skipped') && (
                                  <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">{item.reason || (item.status === 'failed' ? '处理失败' : '已跳过')}</p>
                                )}
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${meta.chip}`}>{item.status === 'imported' ? '已入库' : item.status === 'failed' ? '失败' : '已跳过'}</span>
                                <span className="text-[10px] tabular-nums text-gray-400 dark:text-gray-500">{formatLogTime(item.at)}</span>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-10 text-center">
                      <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500">
                        <History className="h-5 w-5" />
                      </span>
                      <p className="mt-3 text-sm font-medium text-gray-600 dark:text-gray-300">
                        {appliedDetailSearch || detailStatus !== 'all' ? '没有找到匹配的入库记录' : '暂无入库记录'}
                      </p>
                      <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                        {appliedDetailSearch || detailStatus !== 'all' ? '换个关键词或状态筛选再试试' : '文件夹里还没有新处理的安装包'}
                      </p>
                    </div>
                  )}
                </div>

                {detailData && detailData.total > 0 && (
                  <div className="flex shrink-0 items-center justify-between gap-3 border-t border-gray-100 px-5 py-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
                    <span className="min-w-0 truncate">共 {detailData.total} 条，每页 {detailData.limit} 条</span>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={detailLoading || detailData.page <= 1}
                        onClick={() => setDetailPage(page => Math.max(1, page - 1))}
                        aria-label="上一页记录"
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 font-medium text-gray-600 transition-colors hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-300"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                      </button>
                      <span className="tabular-nums text-gray-600 dark:text-gray-300">{detailData.page} / {detailData.totalPages}</span>
                      <button
                        type="button"
                        disabled={detailLoading || detailData.page >= detailData.totalPages}
                        onClick={() => setDetailPage(page => Math.min(detailData.totalPages, page + 1))}
                        aria-label="下一页记录"
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 font-medium text-gray-600 transition-colors hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-300"
                      >
                        下一页 <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* 自定义检查间隔弹窗 */}
      {createPortal(
        <AnimatePresence>
          {customDialog && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[170] flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
              onClick={() => { if (!busyId) { setCustomDialog(null); setCustomDialogError(''); } }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="自定义检查间隔"
                initial={{ opacity: 0, y: 14, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.97 }}
                transition={{ duration: 0.2, ease: easeOut }}
                onClick={event => event.stopPropagation()}
                className="w-full max-w-sm rounded-[24px] border border-gray-100 bg-white p-5 shadow-2xl dark:border-gray-700 dark:bg-gray-800"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-2 text-base font-bold text-gray-900 dark:text-white">
                      <Clock className="h-4 w-4 text-primary" /> 自定义检查间隔
                    </h3>
                    <p className="mt-1 break-all font-mono text-[11px] text-gray-400 dark:text-gray-500">{customDialog.folder.path}</p>
                  </div>
                  <button type="button" onClick={() => { setCustomDialog(null); setCustomDialogError(''); }} className="icon-button shrink-0" aria-label="关闭自定义检查间隔">
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-gray-600 dark:text-gray-300">每</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={customDialog.value}
                      onChange={event => { setCustomDialog(prev => prev ? { ...prev, value: event.target.value } : prev); setCustomDialogError(''); }}
                      aria-label="自定义检查间隔数值"
                      className="h-10 w-28 rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm text-gray-900 outline-none transition-colors focus:border-primary/50 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                    <SelectPicker
                      ariaLabel="自定义检查间隔单位"
                      value={customDialog.unit}
                      onChange={value => { setCustomDialog(prev => prev ? { ...prev, unit: value as IntervalUnit } : prev); setCustomDialogError(''); }}
                      className="h-10 min-w-[96px] rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                      options={intervalUnitOptions}
                      minMenuWidth={96}
                    />
                    <span className="text-sm text-gray-500 dark:text-gray-400">检查一次</span>
                  </div>
                  {(() => {
                    const seconds = resolveCustomInterval(customDialog.value, customDialog.unit);
                    return (
                      <p className={`text-[11px] leading-relaxed ${customDialogError || seconds === null ? 'text-rose-500' : 'text-gray-400 dark:text-gray-500'}`}>
                        {customDialogError || (seconds === null
                          ? '请输入整数，换算后在 10 秒到 24 小时之间'
                          : `相当于每 ${seconds} 秒检查一次（${intervalLabel(seconds)}）`)}
                      </p>
                    );
                  })()}
                </div>

                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => { setCustomDialog(null); setCustomDialogError(''); }}
                    className="rounded-xl bg-gray-100 px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-200 disabled:opacity-50 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => { void submitCustomDialog(); }}
                    className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-primary/90 disabled:opacity-50"
                  >
                    {busyId ? '保存中…' : '保存频率'}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};

export default AutoImportModal;
