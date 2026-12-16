import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Copy, Download, Eye, EyeOff,
  Filter, Info, Loader2, RefreshCw, Search, ShieldAlert, Trash2, X,
} from 'lucide-react';
import SelectPicker from '../../../components/SelectPicker';
import { getApiUrl } from '../../../utils/api';
import { useAdmin } from '../context/AdminContext';

const API = `${getApiUrl()}/xun/security/login-failures`;

interface FailureRecord {
  id: string;
  time: string;
  timestamp: number;
  ip: string;
  location: string;
  country?: string;
  region?: string;
  city?: string;
  ipType?: string;
  locationNote?: string;
  username: string;
  password: string;
  secretLabel: string;
  source: string;
  reason: string;
  status: number;
  blocked: boolean;
  deviceId: string;
  path: string;
  method: string;
  userAgent: string;
  browser: string;
  browserName?: string;
  browserVersion?: string;
  os: string;
  osName?: string;
  osVersion?: string;
  device: string;
  deviceType?: string;
  deviceVendor?: string;
  deviceModel?: string;
  device_model: string;
  cpu?: string;
  engine?: string;
  forwardedFor: string;
}

interface FailureStats {
  total: number;
  today: number;
  last24h: number;
  last7d: number;
  blocked: number;
  localOnly: number;
  withLocation: number;
  uniqueIps: number;
  uniqueUsernames: number;
  topIps: { value: string; count: number }[];
  topUsernames: { value: string; count: number }[];
  bySource: { source: string; label: string; count: number }[];
  lastAt: string | null;
  sources: { value: string; label: string }[];
}

interface ListResult {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  data: FailureRecord[];
  stats: FailureStats;
  passwordsOmitted: boolean;
}

type Toast = { type: 'success' | 'error'; text: string };
type ConfirmState = { title: string; text: string; confirmText: string; run: () => Promise<void> };

const SOURCE_META: Record<string, { label: string; className: string }> = {
  login: { label: '登录尝试', className: 'bg-rose-50 text-rose-600 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/30' },
  session: { label: '后台鉴权', className: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30' },
  verify: { label: '安全设置核验', className: 'bg-violet-50 text-violet-600 ring-violet-200 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-500/30' },
  recover: { label: '找回密码', className: 'bg-orange-50 text-orange-600 ring-orange-200 dark:bg-orange-500/10 dark:text-orange-300 dark:ring-orange-500/30' },
  throttle: { label: '触发临时锁定', className: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30' },
};

const IP_TYPE_LABELS: Record<string, string> = {
  loopback: '本地回环', private: '内网 / 私有地址', public: '公网地址', unknown: '未获取到 IP',
};

const RANGES = [
  { value: 'all', label: '全部' },
  { value: 'today', label: '今天' },
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'custom', label: '自定义' },
];

const inputClass = 'w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none transition focus:border-primary/40 focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-800 dark:text-white';
const smallButton = 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700';

function formatTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function countryLabel(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    if (typeof Intl !== 'undefined' && Intl.DisplayNames) {
      return new Intl.DisplayNames(['zh-CN'], { type: 'region' }).of(code) || code;
    }
  } catch { /* 保留国家代码 */ }
  return code;
}

// 本地 / 内网 IP 没有公开归属地数据，明确标出「本地 / 内网地址」而不是笼统的「未知」
function formatLocation(record: FailureRecord) {
  const parts = [record.country, record.region, record.city].filter(Boolean) as string[];
  if (!parts.length && record.location && record.location !== 'Unknown') {
    parts.push(...record.location.split(',').map(item => item.trim()).filter(Boolean));
  }
  if (!parts.length) return record.locationNote || '归属地未知';
  parts[0] = countryLabel(parts[0]);
  return parts.join(' · ');
}

function toLocalInput(ms: number) {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function rangeParams(range: string, customFrom: string, customTo: string) {
  const now = Date.now();
  if (range === 'custom') {
    const from = customFrom ? new Date(customFrom).getTime() : NaN;
    const to = customTo ? new Date(customTo).getTime() : NaN;
    return { from: Number.isFinite(from) ? String(from) : '', to: Number.isFinite(to) ? String(to) : '' };
  }
  if (range === 'all') return { from: '', to: '' };
  if (range === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return { from: String(start.getTime()), to: '' };
  }
  const hours = range === '24h' ? 24 : range === '7d' ? 24 * 7 : 24 * 30;
  return { from: String(now - hours * 60 * 60 * 1000), to: String(now) };
}

async function copyText(text: string) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 走降级方案 */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch { return false; }
}

const StatCard: React.FC<{ label: string; value: number; hint?: string; tone?: string }> = ({ label, value, hint, tone = 'text-primary' }) => (
  <div className="surface-panel p-4 sm:p-5">
    <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</p>
    <p className={`mt-1.5 text-2xl font-bold tabular-nums tracking-tight sm:text-3xl ${tone}`}>{value.toLocaleString()}</p>
    {hint && <p className="mt-1 truncate text-[11px] text-gray-400 dark:text-gray-500" title={hint}>{hint}</p>}
  </div>
);

const LoginFailureLog: React.FC = () => {
  const { getAuthHeader } = useAdmin();
  const [rows, setRows] = useState<FailureRecord[]>([]);
  const [stats, setStats] = useState<FailureStats | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [range, setRange] = useState('all');
  const [customFrom, setCustomFrom] = useState(() => toLocalInput(Date.now() - 7 * 24 * 60 * 60 * 1000));
  const [customTo, setCustomTo] = useState(() => toLocalInput(Date.now()));
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [ipFilter, setIpFilter] = useState('');
  const [sort, setSort] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [passwordsOmitted, setPasswordsOmitted] = useState(true);
  const [showPasswords, setShowPasswords] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<FailureRecord | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purgeBefore, setPurgeBefore] = useState(() => toLocalInput(Date.now() - 30 * 24 * 60 * 60 * 1000));
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [jumpPage, setJumpPage] = useState('');
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 260);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const buildParams = useCallback(() => {
    const times = rangeParams(range, customFrom, customTo);
    const params: Record<string, string | number> = { page, limit, sort };
    if (times.from) params.from = times.from;
    if (times.to) params.to = times.to;
    if (search) params.search = search;
    if (source) params.source = source;
    if (ipFilter) params.ip = ipFilter;
    return params;
  }, [page, limit, sort, range, customFrom, customTo, search, source, ipFilter]);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const { data } = await axios.get<ListResult>(API, { ...getAuthHeader(), params: buildParams() });
      if (seq !== requestSeq.current) return;
      setRows(Array.isArray(data.data) ? data.data : []);
      setStats(data.stats);
      setPasswordsOmitted(data.passwordsOmitted !== false);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
      setSelected(new Set());
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setToast({ type: 'error', text: axios.isAxiosError(err) ? err.response?.data?.message || '日志加载失败' : '日志加载失败' });
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [buildParams, getAuthHeader]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const sourceOptions = useMemo(() => [
    { value: '', label: '全部来源' },
    ...(stats?.sources || []).map(item => ({ value: item.value, label: item.label })),
  ], [stats]);

  const limitOptions = useMemo(() => [10, 20, 50, 100].map(n => ({ value: String(n), label: `每页 ${n} 条` })), []);

  const toggleSelect = (id: string) => {
    setSelected(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const allOnPageSelected = rows.length > 0 && rows.every(row => selected.has(row.id));

  const toggleSelectPage = () => {
    setSelected(previous => {
      const next = new Set(previous);
      if (allOnPageSelected) rows.forEach(row => next.delete(row.id));
      else rows.forEach(row => next.add(row.id));
      return next;
    });
  };

  const runDelete = async (params: Record<string, string>) => {
    setBusy(true);
    try {
      const { data } = await axios.delete<{ deleted: number }>(API, { ...getAuthHeader(), params });
      setToast({ type: 'success', text: `已删除 ${data.deleted} 条记录` });
      setPage(1);
      setReloadKey(key => key + 1);
    } catch (err) {
      setToast({ type: 'error', text: axios.isAxiosError(err) ? err.response?.data?.message || '删除失败' : '删除失败' });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const deleteOne = async (record: FailureRecord) => {
    setBusy(true);
    try {
      await axios.delete(`${API}/${encodeURIComponent(record.id)}`, getAuthHeader());
      setToast({ type: 'success', text: '记录已删除' });
      setDetail(null);
      setReloadKey(key => key + 1);
    } catch (err) {
      setToast({ type: 'error', text: axios.isAxiosError(err) ? err.response?.data?.message || '删除失败' : '删除失败' });
    } finally { setBusy(false); }
  };

  const askConfirm = (title: string, text: string, confirmText: string, run: () => Promise<void>) => {
    setConfirm({ title, text, confirmText, run });
  };

  const exportCsv = async () => {
    setBusy(true);
    try {
      const params = buildParams();
      delete params.page;
      delete params.limit;
      const response = await axios.get<Blob>(`${API}/export`, { ...getAuthHeader(), params, responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([response.data], { type: 'text/csv;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `登录失败日志-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast({ type: 'success', text: '日志已导出为 CSV' });
    } catch (err) {
      setToast({ type: 'error', text: axios.isAxiosError(err) ? '导出失败' : '导出失败' });
    } finally { setBusy(false); }
  };

  const filterDescription = () => {
    const parts: string[] = [];
    if (range !== 'all') parts.push(RANGES.find(item => item.value === range)?.label || '时间段');
    if (search) parts.push(`关键词「${search}」`);
    if (source) parts.push(SOURCE_META[source]?.label || source);
    if (ipFilter) parts.push(`IP ${ipFilter}`);
    return parts.length ? parts.join(' · ') : '全部记录';
  };

  return (
    <div className="space-y-5">
      {/* 说明与敏感提示 */}
      <div className="surface-panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500 dark:bg-rose-500/15">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-gray-900 dark:text-white">登录失败日志</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              记录登录、后台鉴权、找回密码等失败尝试的来源 IP、输入账号、时间与设备信息。仅管理员可见，日志完整保留、不设条数上限。
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button type="button" className={smallButton} onClick={() => setReloadKey(key => key + 1)} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新
          </button>
          <button type="button" className={smallButton} onClick={exportCsv} disabled={busy}>
            <Download className="h-3.5 w-3.5" />导出 CSV
          </button>
          <button type="button" className={smallButton} disabled={!stats?.total} onClick={() => setPurgeOpen(true)}>
            <CalendarDays className="h-3.5 w-3.5" />清理旧记录
          </button>
          <button type="button" className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-500/30 dark:bg-gray-800 dark:text-rose-300 dark:hover:bg-rose-500/10"
            disabled={busy || !stats?.total}
            onClick={() => askConfirm('清空全部日志', '将永久删除所有登录失败记录，此操作不可恢复。', '确认清空', () => runDelete({ scope: 'all' }))}>
            <Trash2 className="h-3.5 w-3.5" />清空日志
          </button>
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{passwordsOmitted ? '日志不记录输入的密码或恢复码。请妥善保管日志和导出文件。' : '日志会明文保存尝试者输入的密码，用于排查误输入与暴力破解。请妥善保管服务器数据目录（login-failures.ndjson），不要公开导出文件；日志无条数上限，可按需清理或导出。'}</span>
      </div>

      {!!stats?.localOnly && (
        <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-800 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-200">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>其中 {stats.localOnly} 条来自本地 / 内网 IP，地理库没有这类地址的公开归属地数据，所以显示为「本地 / 内网地址」；来自公网的 {stats.withLocation} 条已解析出国家 / 地区 / 城市。这不是查询失败。</span>
        </div>
      )}

      {/* 统计卡片 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="累计失败次数" value={stats?.total ?? 0} hint={`最近：${formatTime(stats?.lastAt)}`} />
        <StatCard label="近 24 小时" value={stats?.last24h ?? 0} tone="text-rose-600 dark:text-rose-400" hint={`今日 ${stats?.today ?? 0} 次 · 近 7 天 ${stats?.last7d ?? 0} 次`} />
        <StatCard label="独立来源 IP" value={stats?.uniqueIps ?? 0} tone="text-amber-600 dark:text-amber-400"
          hint={stats?.topIps?.length ? `最多：${stats.topIps[0].value}（${stats.topIps[0].count} 次）` : '暂无数据'} />
        <StatCard label="涉及账号" value={stats?.uniqueUsernames ?? 0} tone="text-violet-600 dark:text-violet-400"
          hint={stats?.topUsernames?.length ? `最多：${stats.topUsernames[0].value}（${stats.topUsernames[0].count} 次）` : '暂无数据'} />
      </div>

      {/* 筛选栏 */}
      <div className="surface-panel space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400">
            <CalendarDays className="h-3.5 w-3.5" />时间段
          </span>
          {RANGES.map(item => (
            <button key={item.value} type="button" onClick={() => { setRange(item.value); setPage(1); }}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${range === item.value
                ? 'bg-primary text-white shadow-soft'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'}`}>
              {item.label}
            </button>
          ))}
        </div>

        {range === 'custom' && (
          <div className="flex flex-wrap items-end gap-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900/40">
            <label className="min-w-[180px] flex-1 text-xs font-medium text-gray-600 dark:text-gray-300">
              开始时间<input type="datetime-local" className={`${inputClass} mt-1`} value={customFrom} max={customTo || undefined} onChange={event => setCustomFrom(event.target.value)} />
            </label>
            <label className="min-w-[180px] flex-1 text-xs font-medium text-gray-600 dark:text-gray-300">
              结束时间<input type="datetime-local" className={`${inputClass} mt-1`} value={customTo} min={customFrom || undefined} onChange={event => setCustomTo(event.target.value)} />
            </label>
            <button type="button" className="primary-button px-3 py-2 text-xs" onClick={() => { setPage(1); setReloadKey(key => key + 1); }}>应用时间段</button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input className={`${inputClass} pl-9`} placeholder={passwordsOmitted ? "搜索 IP / 账号 / 归属地 / 设备" : "搜索 IP / 账号 / 密码 / 归属地 / 设备"} value={searchInput}
              onChange={event => setSearchInput(event.target.value)} aria-label="搜索登录失败日志" />
          </div>
          <SelectPicker options={sourceOptions} value={source} onChange={value => { setSource(value); setPage(1); }} ariaLabel="按来源筛选" className="w-[150px]" />
          <SelectPicker options={limitOptions} value={String(limit)} onChange={value => { setLimit(Number(value)); setPage(1); }} ariaLabel="每页条数" className="w-[120px]" minMenuWidth={120} />
          <button type="button" className={smallButton} onClick={() => { setSort(value => value === 'newest' ? 'oldest' : 'newest'); setPage(1); }} title="切换时间排序">
            <Filter className="h-3.5 w-3.5" />{sort === 'newest' ? '最新优先' : '最早优先'}
          </button>
          {!passwordsOmitted && <button type="button" className={smallButton} onClick={() => { setShowPasswords(value => !value); setRevealed(new Set()); }} title="显示或隐藏所有密码">
            {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{showPasswords ? '隐藏密码' : '显示密码'}
          </button>}
        </div>

        {ipFilter && (
          <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span className="rounded-lg bg-primary/10 px-2.5 py-1 font-medium text-primary dark:text-primary-300">仅看 IP：{ipFilter}</span>
            <button type="button" className="inline-flex items-center gap-1 hover:text-primary" onClick={() => { setIpFilter(''); setPage(1); }}><X className="h-3 w-3" />清除</button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
          <span>当前筛选：{filterDescription()} · 共 <b className="tabular-nums text-gray-800 dark:text-gray-200">{total}</b> 条</span>
          <div className="flex flex-wrap items-center gap-2">
            {total > 0 && (
              <button type="button" className={smallButton} disabled={busy}
                onClick={() => askConfirm('按当前条件清理', `将删除符合「${filterDescription()}」的全部 ${total} 条记录，此操作不可恢复。`, '确认清理',
                  () => runDelete({ scope: 'filtered', ...Object.fromEntries(Object.entries(buildParams()).filter(([key]) => !['page', 'limit', 'sort'].includes(key)).map(([key, value]) => [key, String(value)])) }))}>
                <Trash2 className="h-3.5 w-3.5" />清理当前结果
              </button>
            )}
            <span className="text-gray-400 dark:text-gray-500">已触发锁定 {stats?.blocked ?? 0} 次</span>
          </div>
        </div>
      </div>

      {/* 批量操作条 */}
      <AnimatePresence>
        {selected.size > 0 && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-2.5 text-xs dark:border-primary/30 dark:bg-primary/10">
            <span className="font-medium text-primary dark:text-primary-300">已选中 {selected.size} 条记录</span>
            <div className="flex gap-2">
              <button type="button" className={smallButton} onClick={() => setSelected(new Set())}>取消选择</button>
              <button type="button" disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                onClick={() => askConfirm('删除选中记录', `将永久删除选中的 ${selected.size} 条记录。`, '确认删除',
                  () => runDelete({ scope: 'ids', ids: [...selected].join(',') }))}>
                <Trash2 className="h-3.5 w-3.5" />删除选中
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 表格 */}
      <div className="surface-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:bg-gray-700/40 dark:text-gray-400">
              <tr>
                <th className="w-10 px-3 py-3">
                  <input type="checkbox" className="h-4 w-4 rounded border-gray-300 accent-primary" checked={allOnPageSelected}
                    onChange={toggleSelectPage} aria-label="选择本页全部记录" />
                </th>
                <th className="px-3 py-3">时间</th>
                <th className="px-3 py-3">来源 IP / 归属地</th>
                <th className="px-3 py-3">输入账号</th>
                {!passwordsOmitted && <th className="px-3 py-3">输入{rows[0]?.secretLabel || '密码'}</th>}
                <th className="px-3 py-3">失败原因 / 来源</th>
                <th className="px-3 py-3">设备 / 浏览器</th>
                <th className="px-3 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {loading && (
                <tr><td colSpan={passwordsOmitted ? 7 : 8} className="px-4 py-14">
                  <div className="flex items-center justify-center gap-2 text-sm text-gray-400" role="status"><Loader2 className="h-5 w-5 animate-spin" />正在加载日志…</div>
                </td></tr>
              )}
              {!loading && rows.map(record => {
                const visible = showPasswords || revealed.has(record.id);
                const meta = SOURCE_META[record.source] || { label: record.source, className: 'bg-gray-100 text-gray-600 ring-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:ring-gray-600' };
                return (
                  <tr key={record.id} className={`transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/40 ${selected.has(record.id) ? 'bg-primary/5 dark:bg-primary/10' : ''}`}>
                    <td className="px-3 py-3">
                      <input type="checkbox" className="h-4 w-4 rounded border-gray-300 accent-primary" checked={selected.has(record.id)}
                        onChange={() => toggleSelect(record.id)} aria-label={`选择记录 ${record.id}`} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs tabular-nums text-gray-600 dark:text-gray-300">{formatTime(record.time)}</td>
                    <td className="px-3 py-3">
                      <button type="button" className="font-mono text-xs font-semibold text-primary hover:underline dark:text-primary-300"
                        onClick={() => { setIpFilter(record.ip); setPage(1); }} title="只看这个 IP">
                        {record.ip || '未知'}
                      </button>
                      <div className="mt-0.5 max-w-[150px] truncate text-[11px] text-gray-400" title={formatLocation(record)}>
                        {formatLocation(record)}
                      </div>
                    </td>
                    <td className="max-w-[160px] truncate px-3 py-3 font-medium text-gray-800 dark:text-gray-100" title={record.username}>
                      {record.username || <span className="font-normal text-gray-400">（空）</span>}
                    </td>
                    {!passwordsOmitted && <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <code className="max-w-[160px] truncate rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-gray-700 dark:bg-gray-700 dark:text-gray-200" title={visible ? record.password : ''}>
                          {visible ? (record.password || '（空）') : '••••••••'}
                        </code>
                        <button type="button" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700"
                          title={visible ? '隐藏此条密码' : '显示此条密码'}
                          onClick={() => setRevealed(previous => {
                            const next = new Set(previous);
                            if (next.has(record.id)) next.delete(record.id); else next.add(record.id);
                            return next;
                          })}>
                          {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </td>}
                    <td className="px-3 py-3">
                      <div className="text-xs text-gray-700 dark:text-gray-200">{record.reason}</div>
                      <span className={`mt-1 inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${meta.className}`}>{meta.label}</span>
                      {record.blocked && <span className="ml-1 inline-flex items-center rounded-md bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-500/15 dark:text-red-300 dark:ring-red-500/30">已锁定</span>}
                    </td>
                    <td className="max-w-[180px] px-3 py-3 text-[11px] text-gray-500 dark:text-gray-400">
                      <div className="truncate" title={record.os || ''}>系统：{record.os || '未记录'}</div>
                      <div className="truncate" title={record.browser || ''}>浏览器：{record.browser || '未记录'}</div>
                      <div className="truncate text-gray-400" title={`${record.device || ''} ${record.device_model || ''}`}>
                        设备：{[record.device || 'desktop', record.device_model].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button type="button" className="rounded-lg px-2 py-1.5 text-xs font-medium text-primary hover:bg-primary/10 dark:text-primary-300" onClick={() => setDetail(record)}>详情</button>
                        <button type="button" className="rounded-lg p-1.5 text-gray-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10" title="删除此条"
                          onClick={() => askConfirm('删除记录', `将删除 ${formatTime(record.time)} 来自 ${record.ip} 的失败记录。`, '确认删除', () => deleteOne(record))}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={passwordsOmitted ? 7 : 8} className="px-4 py-14 text-center text-sm text-gray-400">
                  <ShieldAlert className="mx-auto mb-2 h-8 w-8 opacity-40" />
                  当前条件下没有登录失败记录
                </td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* 分页 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-4 py-3 dark:border-gray-700">
          <span className="text-xs text-gray-500 dark:text-gray-400">
            共 <b className="tabular-nums text-gray-800 dark:text-gray-100">{total}</b> 条 · 第 {page} / {totalPages} 页
          </span>
          <div className="flex items-center gap-2">
            <button type="button" className={smallButton} disabled={page <= 1 || loading} onClick={() => setPage(value => Math.max(1, value - 1))}>
              <ChevronLeft className="h-3.5 w-3.5" />上一页
            </button>
            <input type="number" min={1} max={totalPages} value={jumpPage} placeholder="页码"
              className="w-16 rounded-xl border border-gray-200 bg-gray-50 px-2 py-2 text-center text-xs outline-none focus:border-primary/40 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
              onChange={event => setJumpPage(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter') return;
                const target = Number(jumpPage);
                if (Number.isInteger(target) && target >= 1 && target <= totalPages) { setPage(target); setJumpPage(''); }
              }} />
            <button type="button" className={smallButton} disabled={page >= totalPages || loading} onClick={() => setPage(value => Math.min(totalPages, value + 1))}>
              下一页<ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 详情弹窗 */}
      {detail && createPortal(
        <AnimatePresence>
          <motion.div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDetail(null)}>
            <motion.div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-gray-800 sm:p-6"
              initial={{ opacity: 0, scale: 0.96, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97, y: 8 }}
              onClick={event => event.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white"><AlertTriangle className="h-5 w-5 text-rose-500" />失败记录详情</h3>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{formatTime(detail.time)} · {detail.id}</p>
                </div>
                <button type="button" className="icon-button" onClick={() => setDetail(null)} aria-label="关闭"><X className="h-5 w-5" /></button>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  { label: '来源 IP', value: detail.ip || '未知' },
                  { label: '归属地', value: formatLocation(detail) },
                  { label: 'IP 类型', value: IP_TYPE_LABELS[detail.ipType || 'unknown'] || detail.ipType || '—' },
                  { label: '国家 / 地区 / 城市', value: [detail.country, detail.region, detail.city].filter(Boolean).join(' / ') || '—' },
                  { label: '输入账号', value: detail.username || '（空）' },
                  ...(!passwordsOmitted ? [{ label: `输入${detail.secretLabel || '密码'}`, value: detail.password || '（空）' }] : []),
                  { label: '失败原因', value: detail.reason },
                  { label: '来源类型', value: (SOURCE_META[detail.source]?.label || detail.source) + (detail.blocked ? ' · 已触发锁定' : '') },
                  { label: 'HTTP 状态', value: String(detail.status) },
                  { label: '请求路径', value: `${detail.method || ''} ${detail.path || ''}` },
                  { label: '系统', value: detail.os || '未记录' },
                  { label: '系统名称 / 版本', value: [detail.osName, detail.osVersion].filter(Boolean).join(' ') || '—' },
                  { label: '浏览器', value: detail.browser || '未记录' },
                  { label: '浏览器名称 / 版本', value: [detail.browserName, detail.browserVersion].filter(Boolean).join(' ') || '—' },
                  { label: '设备类型', value: detail.deviceType || detail.device || '—' },
                  { label: '设备厂商 / 型号', value: [detail.deviceVendor, detail.deviceModel].filter(Boolean).join(' ') || detail.device_model || '—' },
                  { label: 'CPU 架构', value: detail.cpu || '—' },
                  { label: '渲染引擎', value: detail.engine || '—' },
                  { label: '设备标识', value: detail.deviceId || '—' },
                  { label: '转发链 XFF', value: detail.forwardedFor || '—' },
                  { label: '记录时间', value: formatTime(detail.time) },
                ].map(item => (
                  <div key={item.label} className="rounded-xl bg-gray-50 px-3 py-2.5 dark:bg-gray-900/50">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">{item.label}</p>
                    <p className="mt-0.5 break-all font-mono text-xs text-gray-800 dark:text-gray-100">{item.value}</p>
                  </div>
                ))}
              </div>
              <div className="mt-3 rounded-xl bg-gray-50 px-3 py-2.5 dark:bg-gray-900/50">
                <p className="text-[11px] text-gray-500 dark:text-gray-400">User-Agent</p>
                <p className="mt-0.5 break-all font-mono text-xs text-gray-800 dark:text-gray-100">{detail.userAgent || '—'}</p>
              </div>

              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" className={smallButton}
                  onClick={async () => setToast(await copyText(detail.ip) ? { type: 'success', text: 'IP 已复制' } : { type: 'error', text: '复制失败' })}>
                  <Copy className="h-3.5 w-3.5" />复制 IP
                </button>
                {!passwordsOmitted && <button type="button" className={smallButton}
                  onClick={async () => setToast(await copyText(`${detail.username}:${detail.password}`) ? { type: 'success', text: '账号密码已复制' } : { type: 'error', text: '复制失败' })}>
                  <Copy className="h-3.5 w-3.5" />复制账号密码
                </button>}
                <button type="button" className={smallButton} onClick={() => { setIpFilter(detail.ip); setPage(1); setDetail(null); }}>只看此 IP</button>
                <button type="button" disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  onClick={() => { setConfirm({ title: '删除记录', text: `将删除 ${formatTime(detail.time)} 来自 ${detail.ip} 的失败记录。`, confirmText: '确认删除', run: () => deleteOne(detail) }); }}>
                  <Trash2 className="h-3.5 w-3.5" />删除记录
                </button>
              </div>
            </motion.div>
          </motion.div>
        </AnimatePresence>, document.body)}

      {/* 按时间清理旧记录 */}
      {purgeOpen && createPortal(
        <AnimatePresence>
          <motion.div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => !busy && setPurgeOpen(false)}>
            <motion.div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl dark:bg-gray-800"
              initial={{ opacity: 0, scale: 0.96, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} onClick={event => event.stopPropagation()}>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><CalendarDays className="h-5 w-5" /></div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white">清理旧记录</h3>
                  <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">删除该时间之前的全部失败日志，之后的记录保留。日志本身不设条数上限。</p>
                </div>
              </div>
              <label className="mt-4 block text-xs font-medium text-gray-600 dark:text-gray-300">
                删除早于此时间的记录
                <input type="datetime-local" className={`${inputClass} mt-1.5`} value={purgeBefore} onChange={event => setPurgeBefore(event.target.value)} />
              </label>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" className={smallButton} disabled={busy} onClick={() => setPurgeOpen(false)}>取消</button>
                <button type="button" disabled={busy || !purgeBefore}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  onClick={() => {
                    const before = new Date(purgeBefore).getTime();
                    if (!Number.isFinite(before)) { setToast({ type: 'error', text: '请选择有效时间' }); return; }
                    setPurgeOpen(false);
                    askConfirm('清理旧记录', `将永久删除 ${formatTime(new Date(before).toISOString())} 之前的失败日志。`, '确认清理',
                      () => runDelete({ scope: 'before', before: String(before) }));
                  }}>
                  <Trash2 className="h-3.5 w-3.5" />下一步
                </button>
              </div>
            </motion.div>
          </motion.div>
        </AnimatePresence>, document.body)}

      {/* 二次确认弹窗 */}
      {confirm && createPortal(
        <AnimatePresence>
          <motion.div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => !busy && setConfirm(null)}>
            <motion.div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl dark:bg-gray-800"
              initial={{ opacity: 0, scale: 0.96, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} onClick={event => event.stopPropagation()}>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-300"><AlertTriangle className="h-5 w-5" /></div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white">{confirm.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{confirm.text}</p>
                </div>
              </div>
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" className={smallButton} disabled={busy} onClick={() => setConfirm(null)}>取消</button>
                <button type="button" disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  onClick={() => void confirm.run()}>
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{confirm.confirmText}
                </button>
              </div>
            </motion.div>
          </motion.div>
        </AnimatePresence>, document.body)}

      {/* 轻提示 */}
      {toast && createPortal(
        <div className={`fixed bottom-6 left-1/2 z-[100] -translate-x-1/2 rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-lg ${toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'}`} role="status">
          {toast.text}
        </div>, document.body)}
    </div>
  );
};

export default LoginFailureLog;
