import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BarChart3, Check, Copy, Download, Eye, Globe2, Image as ImageIcon, Link2, Loader2, Plus,
  QrCode, RefreshCw, Search, Share2, Trash2, Users, X, AlertCircle, CircleCheck, CircleX,
} from 'lucide-react';
import { getApiUrl, getAssetUrl } from '../../../utils/api';
import { platformLabel } from '../../../utils/platforms';
import { SITE_ICON, SITE_NAME } from '../../../utils/siteBrand';
import { useToast } from '../../../components/Toast';
import { useAdmin } from '../context/AdminContext';
import SelectPicker from '../../../components/SelectPicker';
import { resolveShareTargetUrl, type SharePosterConfig } from '../../../utils/shareTarget';

const API_URL = getApiUrl();
const easeOut = [0.22, 1, 0.36, 1] as const;

const STYLE_LABELS: Record<string, string> = {
  card: '简约卡片',
  dark: '深色海报',
  magazine: '杂志撞色',
};
const STYLE_PREVIEWS: Record<string, string> = {
  card: 'linear-gradient(135deg,#ffffff 0%,#e8f0ff 100%)',
  dark: 'linear-gradient(135deg,#0b1220 0%,#1c2f5e 100%)',
  magazine: 'linear-gradient(135deg,#1d4ed8 0%,#4f46e5 55%,#f4efe4 55%,#f4efe4 100%)',
};

interface ShareAppInfo {
  id: number;
  name: string;
  icon: string;
  platform: string;
  category: string;
  available: boolean;
}
interface ShareRecord {
  id: number;
  code: string;
  target: 'app' | 'site';
  appId: number | null;
  enabled: boolean;
  style: string;
  poster?: SharePosterConfig;
  note: string;
  createdAt: string;
  lastVisitAt: string;
  shareCount: number;
  events: Record<string, number>;
  visits: { total: number; unique: number; link: number; qr: number };
  title: string;
  app: ShareAppInfo | null;
}
interface SharesTotals {
  shares: number;
  active: number;
  shareCount: number;
  visits: number;
  unique: number;
  linkVisits: number;
  qrVisits: number;
}
interface SharesPayload {
  data: ShareRecord[];
  totals: SharesTotals;
  styles: string[];
}

function buildShareLink(record: ShareRecord, via: 'link' | 'qr' = 'link') {
  return resolveShareTargetUrl({
    kind: record.target === 'site' ? 'site' : 'app',
    appId: record.appId,
    code: record.code,
    via,
    jump: record.poster?.jump || '',
  });
}

function buildQrApiUrl(record: ShareRecord) {
  return `${API_URL}/share/${record.code}/qr.png?url=${encodeURIComponent(buildShareLink(record, 'qr'))}`;
}

async function copyText(text: string) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) { /* fallback below */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (error) {
    return false;
  }
}

function formatDate(value: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isShareLive(record: ShareRecord) {
  return record.enabled && (record.target === 'site' || Boolean(record.app?.available));
}

/* ------------------------------- 二维码弹窗 ------------------------------- */

const QrPreviewModal: React.FC<{ record: ShareRecord | null; onClose: () => void; onCopied: () => void }> = ({ record, onClose, onCopied }) => {
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const open = Boolean(record);
  const live = record ? isShareLive(record) : false;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!record) {
    return createPortal(<AnimatePresence />, document.body);
  }

  const link = buildShareLink(record, 'link');
  const qrSrc = buildQrApiUrl(record);

  const copyLink = async () => {
    const ok = await copyText(link);
    if (!ok) { showToast('复制失败，请手动复制', 'error'); return; }
    onCopied();
  };

  const saveQr = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(qrSrc);
      if (!res.ok) throw new Error('bad');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `share-${record.code}-qrcode.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 800);
      showToast('二维码已保存', 'success');
    } catch (error) {
      showToast('二维码下载失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[160] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={`${record.title} 的分享二维码`}
            initial={{ y: 36, opacity: 0, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 28, opacity: 0, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={event => event.stopPropagation()}
            className="w-full max-w-sm overflow-hidden rounded-t-[28px] bg-white p-5 shadow-2xl dark:bg-gray-800 sm:rounded-[28px] sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="flex items-center gap-2 text-base font-bold text-gray-900 dark:text-white"><QrCode className="h-4 w-4 text-primary" /> 分享二维码</h3>
                <p className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">{record.title} · <span className="font-mono">{record.code}</span></p>
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08, rotate: 90 }}
                whileTap={{ scale: 0.9 }}
                onClick={onClose}
                aria-label="关闭"
                className="grid h-8 w-8 place-items-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
              >
                <X className="h-4 w-4" />
              </motion.button>
            </div>

            <div className="mt-4 rounded-2xl border border-gray-100 bg-gray-50/80 p-4 text-center dark:border-gray-700 dark:bg-gray-900/30">
              {live ? (
                <>
                  <motion.img
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                    src={qrSrc}
                    alt="分享二维码"
                    className="mx-auto h-44 w-44 rounded-xl bg-white object-contain p-1.5 shadow-sm"
                  />
                  <p className="mt-2 text-[11px] text-gray-400">永久二维码，扫码访问会计入「扫码访问」统计</p>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-amber-500 dark:bg-amber-500/10">
                    <AlertCircle className="h-6 w-6" />
                  </span>
                  <p className="text-sm font-medium text-gray-600 dark:text-gray-300">
                    {!record.enabled ? '该分享已关闭' : '应用已删除，分享不可用'}
                  </p>
                  <p className="text-xs text-gray-400">重新启用后才能生成可用的二维码</p>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-600 dark:bg-gray-900/30">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-gray-400" />
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-gray-600 dark:text-gray-300">{link}</span>
              <motion.button whileTap={{ scale: 0.94 }} type="button" onClick={() => { void copyLink(); }} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary hover:bg-primary/15">
                <Copy className="h-3 w-3" /> 复制
              </motion.button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <motion.button whileTap={{ scale: 0.96 }} type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700">
                关闭
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                disabled={!live || saving}
                onClick={() => { void saveQr(); }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-primary/25 transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:shadow-none dark:disabled:bg-gray-700"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} 下载二维码
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

/* ------------------------------- 分享管理页 ------------------------------- */

const Shares: React.FC = () => {
  const { getAuthHeader, siteSettings } = useAdmin();
  const { showToast } = useToast();
  const [payload, setPayload] = useState<SharesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [selected, setSelected] = useState<number[]>([]);
  const [batchStyle, setBatchStyle] = useState('');
  const [qrRecord, setQrRecord] = useState<ShareRecord | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const copyTimer = useRef<number | undefined>(undefined);

  const brands = {
    title: siteSettings?.title || SITE_NAME,
    icon: getAssetUrl(siteSettings?.logo || SITE_ICON),
  };

  const applyPayload = (next: SharesPayload) => {
    setPayload(next);
    setSelected(prev => prev.filter(id => next.data.some(item => item.id === id)));
    setLoadError('');
  };

  const fetchShares = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await axios.get<SharesPayload>(`${API_URL}/xun/shares`, getAuthHeader());
      applyPayload(res.data);
    } catch (err) {
      if (!silent) setLoadError(axios.isAxiosError(err) ? err.response?.data?.message || '分享数据加载失败，请稍后重试' : '分享数据加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void fetchShares(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const records = payload?.data || [];
  const totals = payload?.totals;
  const styles = payload?.styles?.length ? payload.styles : ['card', 'dark', 'magazine'];

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return records.filter(item => {
      if (statusFilter === 'active' && !item.enabled) return false;
      if (statusFilter === 'disabled' && item.enabled) return false;
      if (!keyword) return true;
      return [item.title, item.code, item.note, item.app?.category, item.app?.platform]
        .filter(Boolean).some(value => String(value).toLowerCase().includes(keyword));
    });
  }, [records, search, statusFilter]);

  const allVisibleSelected = filtered.length > 0 && filtered.every(item => selected.includes(item.id));
  const toggleSelect = (id: number) => setSelected(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  const toggleSelectAll = () => {
    if (allVisibleSelected) setSelected(prev => prev.filter(id => !filtered.some(item => item.id === id)));
    else setSelected(prev => [...new Set([...prev, ...filtered.map(item => item.id)])]);
  };

  const runAction = async (label: string, request: () => Promise<{ data: SharesPayload }>) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await request();
      applyPayload(res.data);
      showToast(label, 'success');
    } catch (err) {
      showToast(axios.isAxiosError(err) ? err.response?.data?.message || '操作失败，请重试' : '操作失败，请重试', 'error');
    } finally {
      setBusy(false);
    }
  };

  const createSiteShare = () => runAction('已创建主页分享', () =>
    axios.post<SharesPayload>(`${API_URL}/xun/shares`, { target: 'site' }, getAuthHeader()));

  const toggleEnabled = (record: ShareRecord, enabled: boolean) => runAction(
    enabled ? '分享已启用' : '分享已关闭',
    () => axios.put<SharesPayload>(`${API_URL}/xun/shares/${record.id}`, { enabled }, getAuthHeader()),
  );

  const changeStyle = (record: ShareRecord, style: string) => runAction('分享样式已更新', () =>
    axios.put<SharesPayload>(`${API_URL}/xun/shares/${record.id}`, { style }, getAuthHeader()));

  const removeRecord = (record: ShareRecord) => {
    if (!confirm(`确定删除「${record.title}」的分享记录吗？删除后链接和二维码都会失效，统计数据也会清空。`)) return;
    void runAction('分享记录已删除', () => axios.delete<SharesPayload>(`${API_URL}/xun/shares/${record.id}`, getAuthHeader()));
  };

  const batchAction = (action: 'enable' | 'disable' | 'delete' | 'style') => {
    if (!selected.length) return;
    if (action === 'delete' && !confirm(`确定删除选中的 ${selected.length} 条分享记录吗？链接和二维码会立即失效，统计也会清空。`)) return;
    if (action === 'style' && !batchStyle) { showToast('请先选择要批量修改的样式', 'info'); return; }
    const labels: Record<string, string> = {
      enable: `已批量启用 ${selected.length} 条分享`,
      disable: `已批量关闭 ${selected.length} 条分享`,
      delete: `已批量删除 ${selected.length} 条分享`,
      style: `已批量修改 ${selected.length} 条分享的样式`,
    };
    void runAction(labels[action], () => axios.post<SharesPayload>(`${API_URL}/xun/shares/batch`, {
      ids: selected,
      action,
      ...(action === 'style' ? { style: batchStyle } : {}),
    }, getAuthHeader()));
  };

  const copyLink = async (record: ShareRecord) => {
    const ok = await copyText(buildShareLink(record, 'link'));
    if (!ok) { showToast('复制失败，请到二维码弹窗里手动复制', 'error'); return; }
    setCopiedId(record.id);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedId(null), 1800);
    showToast('分享链接已复制', 'success');
  };

  /* ------------------------------- 加载 / 出错 ------------------------------- */
  if (loading && !payload) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map(index => (
            <div key={index} className="surface-panel h-24 animate-pulse p-4">
              <div className="h-3 w-16 rounded-full bg-gray-100 dark:bg-gray-700" />
              <div className="mt-3 h-7 w-20 rounded-lg bg-gray-100 dark:bg-gray-700" />
            </div>
          ))}
        </div>
        <div className="surface-panel space-y-3 p-4">
          {[0, 1, 2].map(index => (
            <div key={index} className="flex animate-pulse items-center gap-3 rounded-2xl border border-gray-100 p-4 dark:border-gray-700">
              <div className="h-11 w-11 rounded-xl bg-gray-100 dark:bg-gray-700" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/4 rounded-full bg-gray-100 dark:bg-gray-700" />
                <div className="h-3 w-2/5 rounded-full bg-gray-100 dark:bg-gray-700" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!payload || !totals) {
    return (
      <div className="surface-panel mx-auto flex min-h-[360px] max-w-3xl flex-col items-center justify-center gap-4 p-6 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-500 dark:bg-rose-500/10"><AlertCircle className="h-7 w-7" /></span>
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{loadError || '分享数据加载失败'}</p>
        <button type="button" onClick={() => { void fetchShares(); }} className="primary-button"><RefreshCw className="h-4 w-4" /> 重新加载</button>
      </div>
    );
  }

  const statCards = [
    {
      label: '分享记录', value: totals.shares,
      detail: `启用 ${totals.active} 条`,
      icon: Share2,
      tone: 'bg-primary/10 text-primary',
    },
    {
      label: '累计分享次数', value: totals.shareCount,
      detail: '复制链接 / 海报 / 二维码 / 系统分享',
      icon: BarChart3,
      tone: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    },
    {
      label: '访问人数', value: totals.unique,
      detail: `累计访问 ${totals.visits} 次（独立访客）`,
      icon: Users,
      tone: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: '访问来源', value: totals.linkVisits + totals.qrVisits,
      detail: `链接 ${totals.linkVisits} · 扫码 ${totals.qrVisits}`,
      icon: Eye,
      tone: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
  ];

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: easeOut }} className="mx-auto w-full max-w-6xl space-y-4 sm:space-y-5">
      {/* 标题栏 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">
            分享管理
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">永久链接 · 二维码</span>
          </h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">管理应用与主页的分享记录，查看分享次数和链接 / 扫码访问数据，可批量启停与修改海报样式。</p>
        </div>
        <div className="flex items-center gap-2">
          <motion.button whileTap={{ scale: 0.95 }} type="button" onClick={() => { void fetchShares(true); }} aria-label="刷新" className="icon-button border border-gray-200 bg-white dark:border-gray-600 dark:bg-gray-800">
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.96 }}
            disabled={busy}
            onClick={createSiteShare}
            className="primary-button disabled:opacity-60"
          >
            <Plus className="h-4 w-4" /> 创建主页分享
          </motion.button>
        </div>
      </div>

      {/* 统计卡 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {statCards.map((card, index) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05, duration: 0.28, ease: easeOut }}
              className="surface-panel relative overflow-hidden p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{card.label}</span>
                <span className={`grid h-8 w-8 place-items-center rounded-xl ${card.tone}`}><Icon className="h-4 w-4" /></span>
              </div>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.p
                  key={card.value}
                  initial={{ y: 10, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -10, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  className="mt-2 font-mono text-2xl font-bold text-gray-900 dark:text-white"
                >
                  {card.value}
                </motion.p>
              </AnimatePresence>
              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">{card.detail}</p>
            </motion.div>
          );
        })}
      </div>

      {/* 筛选 + 批量操作 */}
      <div className="surface-panel space-y-3 p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="搜索应用名、分享码或备注"
                aria-label="搜索分享记录"
                className="h-10 w-full rounded-xl border border-gray-200 bg-gray-50/70 px-3 pl-9 text-base text-gray-800 outline-none transition-colors placeholder:text-gray-400 focus:border-primary/50 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-900/30 dark:text-gray-100 sm:text-sm"
              />
            </div>
            <div className="flex rounded-xl bg-gray-100 p-1 dark:bg-gray-700/70">
              {([
                { key: 'all' as const, label: '全部' },
                { key: 'active' as const, label: '已启用' },
                { key: 'disabled' as const, label: '已关闭' },
              ]).map(item => {
                const active = statusFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setStatusFilter(item.key)}
                    className={`relative rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${active ? 'text-primary' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
                  >
                    {active && <motion.span layoutId="share-status-pill" className="absolute inset-0 rounded-lg bg-white shadow-sm dark:bg-gray-600" transition={{ type: 'spring', stiffness: 460, damping: 34 }} />}
                    <span className="relative">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleSelectAll}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-2 self-start rounded-xl px-2.5 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-50 disabled:opacity-40 sm:self-auto dark:text-gray-300 dark:hover:bg-gray-700/50"
          >
            <span className={`grid h-4 w-4 place-items-center rounded border-2 transition-colors ${allVisibleSelected ? 'border-primary bg-primary text-white' : 'border-gray-300 dark:border-gray-500'}`}>
              {allVisibleSelected && <Check className="h-3 w-3" strokeWidth={3.4} />}
            </span>
            {allVisibleSelected ? '取消全选' : '全选当前列表'}
          </button>
        </div>

        <AnimatePresence initial={false}>
          {selected.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.22, ease: easeOut }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/20 bg-primary/[0.04] p-2.5 dark:bg-primary/10">
                <span className="px-1 text-xs font-semibold text-primary">已选 {selected.length} 条</span>
                <motion.button whileTap={{ scale: 0.95 }} type="button" disabled={busy} onClick={() => batchAction('enable')} className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-500/10 dark:text-emerald-300">
                  批量启用
                </motion.button>
                <motion.button whileTap={{ scale: 0.95 }} type="button" disabled={busy} onClick={() => batchAction('disable')} className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:bg-amber-500/10 dark:text-amber-300">
                  批量关闭
                </motion.button>
                <span className="inline-flex items-center gap-1 rounded-lg bg-white p-1 pl-2 shadow-sm dark:bg-gray-800">
                  <SelectPicker
                    ariaLabel="批量修改分享样式"
                    value={batchStyle}
                    onChange={setBatchStyle}
                    minMenuWidth={140}
                    className="min-w-[92px] rounded-md bg-transparent px-1 py-1 text-xs font-medium text-gray-600 dark:text-gray-200"
                    options={[
                      { value: '', label: '改样式…' },
                      ...styles.map(style => ({ value: style, label: STYLE_LABELS[style] || style })),
                    ]}
                  />
                  <motion.button whileTap={{ scale: 0.95 }} type="button" disabled={busy || !batchStyle} onClick={() => batchAction('style')} className="rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40">
                    应用
                  </motion.button>
                </span>
                <motion.button whileTap={{ scale: 0.95 }} type="button" disabled={busy} onClick={() => batchAction('delete')} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-500/10 dark:text-rose-300">
                  <Trash2 className="h-3.5 w-3.5" /> 批量删除
                </motion.button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 列表 */}
      {filtered.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="surface-panel flex flex-col items-center justify-center px-5 py-14 text-center"
        >
          <span className="anim-float-tilt-slow grid h-16 w-16 place-items-center rounded-3xl bg-primary/10 text-primary">
            <Share2 className="h-7 w-7" />
          </span>
          <p className="mt-4 text-base font-bold text-gray-800 dark:text-gray-100">
            {records.length === 0 ? '还没有分享记录' : '没有符合条件的分享'}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            {records.length === 0
              ? '用户在应用详情页点「分享」，或点右上角「创建主页分享」，这里就会自动生成一条永久记录并开始统计。'
              : '换个搜索词或筛选条件试试。'}
          </p>
          {(records.length === 0 || search || statusFilter !== 'all') && (
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={() => {
                if (search || statusFilter !== 'all') { setSearch(''); setStatusFilter('all'); }
                else createSiteShare();
              }}
              className="primary-button mt-5"
            >
              {records.length === 0 ? <><Plus className="h-4 w-4" /> 创建主页分享</> : '清除筛选'}
            </motion.button>
          )}
        </motion.div>
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial={false}>
            {filtered.map((record, index) => {
              const live = isShareLive(record);
              const missing = record.target === 'app' && record.app && !record.app.available;
              const isSelected = selected.includes(record.id);
              const copied = copiedId === record.id;
              return (
                <motion.li
                  key={record.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 24, transition: { duration: 0.16 } }}
                  transition={{ delay: Math.min(index, 6) * 0.035, duration: 0.26, ease: easeOut }}
                  className={`surface-panel relative overflow-hidden p-3.5 transition-colors sm:p-4 ${isSelected ? 'ring-2 ring-primary/30' : ''} ${!record.enabled ? 'bg-gray-50/60 dark:bg-gray-800/60' : ''}`}
                >
                  <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
                    {/* 主信息 */}
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleSelect(record.id)}
                        aria-label={isSelected ? `取消选择 ${record.title}` : `选择 ${record.title}`}
                        aria-pressed={isSelected}
                        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 transition-colors ${isSelected ? 'border-primary bg-primary text-white' : 'border-gray-300 hover:border-primary/60 dark:border-gray-500'}`}
                      >
                        {isSelected && <Check className="h-3 w-3" strokeWidth={3.4} />}
                      </button>
                      <div className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-gray-100 bg-gray-50 dark:border-gray-600 dark:bg-gray-700 ${!record.enabled ? 'grayscale opacity-70' : ''}`}>
                        <img
                          src={record.target === 'site' ? brands.icon : getAssetUrl(record.app?.icon || '')}
                          alt=""
                          className="h-full w-full object-cover"
                          onError={event => { event.currentTarget.style.visibility = 'hidden'; }}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <button
                            type="button"
                            onClick={() => setQrRecord(record)}
                            className="max-w-full truncate text-left text-sm font-bold text-gray-900 hover:text-primary dark:text-white sm:text-base"
                            title="查看二维码"
                          >
                            {record.title}
                          </button>
                          {record.target === 'site' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary"><Globe2 className="h-3 w-3" /> 站点主页</span>
                          ) : record.app?.platform ? (
                            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-500 dark:bg-gray-700 dark:text-gray-300">{platformLabel(record.app.platform)}{record.app.category ? ` · ${record.app.category}` : ''}</span>
                          ) : null}
                          {missing && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:bg-amber-500/10 dark:text-amber-300">应用已删除</span>}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400 dark:text-gray-500">
                          <span className="font-mono text-gray-500 dark:text-gray-400">分享码 {record.code}</span>
                          <span>创建于 {formatDate(record.createdAt)}</span>
                          {record.lastVisitAt && <span>最近访问 {formatDate(record.lastVisitAt)}</span>}
                          <span className="inline-flex items-center gap-1">默认海报：<span className="inline-block h-2.5 w-2.5 rounded-full border border-black/10" style={{ background: STYLE_PREVIEWS[record.style] }} />{STYLE_LABELS[record.style] || record.style}</span>
                        </div>
                      </div>
                    </div>

                    {/* 数据 */}
                    <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-gray-50/80 p-2 text-center dark:bg-gray-900/30 xl:w-[330px] xl:shrink-0">
                      {[
                        { label: '分享次数', value: record.shareCount, tone: 'text-violet-600 dark:text-violet-400' },
                        { label: '链接访问', value: record.visits.link, tone: 'text-primary' },
                        { label: '扫码访问', value: record.visits.qr, tone: 'text-emerald-600 dark:text-emerald-400' },
                        { label: '访问人数', value: record.visits.unique, tone: 'text-amber-600 dark:text-amber-400' },
                      ].map(item => (
                        <div key={item.label} className="min-w-0 px-1 py-1">
                          <p className={`font-mono text-base font-bold ${item.tone}`}>{item.value}</p>
                          <p className="mt-0.5 truncate text-[10px] text-gray-400 dark:text-gray-500">{item.label}</p>
                        </div>
                      ))}
                    </div>

                    {/* 操作 */}
                    <div className="flex flex-wrap items-center gap-2 xl:w-[240px] xl:shrink-0 xl:justify-end">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={record.enabled}
                        aria-label={`${record.title} 分享开关`}
                        onClick={() => { void toggleEnabled(record, !record.enabled); }}
                        disabled={busy}
                        className="group inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white py-0.5 pl-2.5 pr-1 text-[11px] font-semibold transition-colors hover:border-primary/40 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800"
                      >
                        <span className={record.enabled ? 'text-primary dark:text-primary-300' : 'text-gray-400'}>{live ? '已启用' : record.enabled ? '不可用' : '已关闭'}</span>
                        <span className={`relative flex h-5 w-9 items-center rounded-full p-0.5 transition-colors duration-200 ${record.enabled ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'}`}>
                          <motion.span
                            animate={{ x: record.enabled ? 16 : 0 }}
                            transition={{ type: 'spring', stiffness: 520, damping: 32 }}
                            className="grid h-4 w-4 place-items-center rounded-full bg-white shadow"
                          >
                            {record.enabled ? <Check className="h-2.5 w-2.5 text-primary" strokeWidth={3.5} /> : <X className="h-2.5 w-2.5 text-gray-400" strokeWidth={3.5} />}
                          </motion.span>
                        </span>
                      </button>

                      <SelectPicker
                        value={record.style}
                        onChange={value => { void changeStyle(record, value); }}
                        disabled={busy}
                        ariaLabel={`${record.title} 默认海报样式`}
                        minMenuWidth={132}
                        className="h-8 min-w-[92px] rounded-lg border border-gray-200 bg-white px-2 text-xs font-medium text-gray-600 transition-colors hover:border-primary/40 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                        options={styles.map(style => ({ value: style, label: STYLE_LABELS[style] || style }))}
                      />

                      <div className="flex items-center gap-1">
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.92 }}
                          onClick={() => { void copyLink(record); }}
                          aria-label={`复制 ${record.title} 的分享链接`}
                          title="复制分享链接"
                          className="relative grid h-8 w-8 place-items-center rounded-lg text-gray-500 transition-colors hover:bg-primary/10 hover:text-primary dark:text-gray-300"
                        >
                          <AnimatePresence mode="wait" initial={false}>
                            {copied ? (
                              <motion.span key="ok" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 24 }} className="text-emerald-600">
                                <Check className="h-4 w-4" strokeWidth={3} />
                              </motion.span>
                            ) : (
                              <motion.span key="copy" initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.7, opacity: 0 }}>
                                <Copy className="h-4 w-4" />
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.92 }}
                          onClick={() => setQrRecord(record)}
                          aria-label={`查看 ${record.title} 的二维码`}
                          title="查看二维码"
                          className="grid h-8 w-8 place-items-center rounded-lg text-gray-500 transition-colors hover:bg-primary/10 hover:text-primary dark:text-gray-300"
                        >
                          <QrCode className="h-4 w-4" />
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.92 }}
                          onClick={() => removeRecord(record)}
                          aria-label={`删除 ${record.title} 的分享记录`}
                          title="删除分享记录"
                          className="grid h-8 w-8 place-items-center rounded-lg text-gray-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </motion.button>
                      </div>
                    </div>
                  </div>

                  {!record.enabled && (
                    <div className="mt-3 flex items-center gap-2 rounded-xl bg-amber-50/80 px-3 py-2 text-[11px] text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                      <CircleX className="h-3.5 w-3.5 shrink-0" />
                      已关闭：分享链接、二维码和海报都不可用，历史统计保留；重新启用后立即恢复。
                    </div>
                  )}
                  {record.enabled && missing && (
                    <div className="mt-3 flex items-center gap-2 rounded-xl bg-rose-50/80 px-3 py-2 text-[11px] text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">
                      <CircleX className="h-3.5 w-3.5 shrink-0" /> 对应应用已删除或隐藏，分享当前不可访问。
                    </div>
                  )}
                  {live && record.enabled && (
                    <div className="mt-2 hidden items-center gap-1.5 text-[11px] text-gray-400 dark:text-gray-500 xl:flex">
                      <CircleCheck className="h-3.5 w-3.5 text-emerald-500" />
                      <span className="truncate font-mono">{buildShareLink(record, 'link')}</span>
                    </div>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}

      <div className="flex items-start gap-2 rounded-2xl border border-dashed border-gray-200 px-4 py-3 text-[11px] leading-relaxed text-gray-400 dark:border-gray-700 dark:text-gray-500">
        <ImageIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <p>统计口径：分享次数 = 复制链接 + 保存海报 + 保存二维码 + 系统分享；链接访问 / 扫码访问通过分享链接里的来源参数区分；访问人数按浏览器独立访客统计。永久链接关闭或删除后立即失效。</p>
      </div>

      <QrPreviewModal
        record={qrRecord}
        onClose={() => setQrRecord(null)}
        onCopied={() => showToast('分享链接已复制', 'success')}
      />
    </motion.div>
  );
};

export default Shares;
