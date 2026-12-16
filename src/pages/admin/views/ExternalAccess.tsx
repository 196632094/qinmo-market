import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AnimatePresence, motion, useAnimationControls, type Variants } from 'framer-motion';
import {
  AlertTriangle, ArrowRight, Check, Circle, CircleAlert, CircleCheck, CircleX, Copy, Globe2,
  Info, Loader2, Lock, Network, Plus, Power, RefreshCw, RotateCcw, Save, Server, ShieldAlert,
  ShieldCheck, Shuffle, Trash2, X,
} from 'lucide-react';
import SelectPicker from '../../../components/SelectPicker';
import { getApiUrl } from '../../../utils/api';
import { useAdmin } from '../context/AdminContext';

const API_URL = getApiUrl();
const easeOut = [0.22, 1, 0.36, 1] as const;

interface ReservedPort { port: number; label: string }
interface ExternalRules {
  host: string;
  bindCandidates: string[];
  minPort: number;
  maxPort: number;
  recommendedMin: number;
  recommendedMax: number;
  reservedPorts: ReservedPort[];
}
interface ExternalRuntime {
  host: string;
  bindHost: string;
  listening: boolean;
  activePort: number | null;
  error: string;
  lanAddresses: string[];
  mainPort: number;
  basePath?: string;
}
interface ExternalView {
  enabled: boolean;
  port: number;
  allowedHosts: string[];
  bindHost: string;
  runtime: ExternalRuntime;
  rules: ExternalRules;
  warning?: string;
}
type ToastState = { type: 'success' | 'error' | 'info'; text: string };
type HostParse = { ok: true; host: string } | { ok: false; message: string };

// 与服务端 normalizeHostEntry 保持同一套规则：支持完整网址、带端口、IPv4 / IPv6、*.example.com 泛域名
function normalizeHostInput(input: string): HostParse {
  let raw = input.trim().toLowerCase();
  if (!raw) return { ok: false, message: '请输入域名或 IP' };
  if (raw.length > 320) return { ok: false, message: '域名或 IP 过长' };
  raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0];
  if (!raw) return { ok: false, message: '请输入域名或 IP' };
  if (raw.includes('@')) return { ok: false, message: '请填写域名或 IP，不要带账号信息' };
  let wildcard = false;
  if (raw.startsWith('*.')) { wildcard = true; raw = raw.slice(2); }
  else if (raw.includes('*')) return { ok: false, message: '通配符只能写成 *.example.com 的形式' };
  let host = raw;
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end < 0) return { ok: false, message: 'IPv6 地址格式不正确' };
    const rest = host.slice(end + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return { ok: false, message: '域名或 IP 格式不正确' };
    host = host.slice(1, end);
  } else if (host.split(':').length === 2) {
    const [name, port] = host.split(':');
    if (!/^\d{1,5}$/.test(port)) return { ok: false, message: '域名或 IP 格式不正确' };
    host = name;
  }
  host = host.replace(/\.+$/, '');
  if (!host) return { ok: false, message: '请输入域名或 IP' };
  const isIpv4Like = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  if (isIpv4Like || host.includes(':')) {
    if (wildcard) return { ok: false, message: 'IP 地址不能使用 *. 通配符' };
    if (isIpv4Like) {
      if (!host.split('.').every(part => Number(part) <= 255)) return { ok: false, message: 'IPv4 地址格式不正确' };
      return { ok: true, host };
    }
    if (!/^[0-9a-f:]+$/.test(host) || !host.includes(':') || host.split('::').length > 2) return { ok: false, message: 'IPv6 地址格式不正确' };
    return { ok: true, host };
  }
  if (host.length > 253) return { ok: false, message: '域名过长' };
  const labels = host.split('.');
  if (labels.length < 2) return { ok: false, message: '请输入完整域名（如 app.example.com）或 IP 地址' };
  if (!labels.every(label => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
    return { ok: false, message: '域名格式不正确，只能包含字母、数字、短横线和点' };
  }
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(labels[labels.length - 1])) {
    return { ok: false, message: '域名后缀格式不正确' };
  }
  return { ok: true, host: wildcard ? `*.${host}` : host };
}

function describeHost(host: string): { label: string; isIp: boolean; isWildcard: boolean } {
  if (host.startsWith('*.')) return { label: '泛域名 · 匹配所有子域名', isIp: false, isWildcard: true };
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return { label: 'IPv4 地址', isIp: true, isWildcard: false };
  if (host.includes(':')) return { label: 'IPv6 地址', isIp: true, isWildcard: false };
  return { label: '域名', isIp: false, isWildcard: false };
}

function formatExternalUrl(host: string, port: number) {
  return host.includes(':') ? `http://[${host}]:${port}` : `http://${host}:${port}`;
}

async function copyToClipboard(text: string) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续走降级方案
  }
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
  } catch {
    return false;
  }
}

/* ------------------------------- 小部件 ------------------------------- */

const RuleRow: React.FC<{ state: 'ok' | 'bad' | 'warn' | 'idle'; title: string; detail?: string }> = ({ state, title, detail }) => {
  const tone = state === 'ok'
    ? 'text-emerald-600 dark:text-emerald-400'
    : state === 'bad'
      ? 'text-rose-600 dark:text-rose-400'
      : state === 'warn'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-gray-400 dark:text-gray-500';
  const Icon = state === 'ok' ? CircleCheck : state === 'bad' ? CircleX : state === 'warn' ? CircleAlert : Circle;
  return (
    <motion.li layout className="flex items-start gap-2.5 text-xs sm:text-[13px]">
      <span className="relative mt-0.5 grid h-4 w-4 shrink-0 place-items-center">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={state}
            initial={{ scale: 0.4, opacity: 0, rotate: -30 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            exit={{ scale: 0.4, opacity: 0, rotate: 30 }}
            transition={{ type: 'spring', stiffness: 520, damping: 28 }}
            className={`absolute inset-0 grid place-items-center ${tone}`}
          >
            <Icon className="h-4 w-4" />
          </motion.span>
        </AnimatePresence>
      </span>
      <span className="min-w-0">
        <span className={`font-medium ${state === 'idle' ? 'text-gray-500 dark:text-gray-400' : 'text-gray-700 dark:text-gray-200'}`}>{title}</span>
        {detail && <span className={`ml-1 ${tone}`}>{detail}</span>}
      </span>
    </motion.li>
  );
};

const ToggleSwitch: React.FC<{ checked: boolean; busy: boolean; onToggle: () => void; label: string }> = ({ checked, busy, onToggle, label }) => (
  <motion.button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={busy}
    onClick={onToggle}
    whileTap={{ scale: 0.94 }}
    className="group relative shrink-0 rounded-full focus-visible:outline-none disabled:cursor-wait"
  >
    {/* 用主题色阶的 CSS 变量，切换主题 / 自定义颜色时开关跟着变（不再硬编码绿色） */}
    <span className={`relative flex h-9 w-[64px] items-center rounded-full p-1 transition-[background-color,box-shadow] duration-300 ${checked
      ? 'bg-primary shadow-[0_10px_24px_-10px_rgb(var(--primary-600)/0.85)]'
      : 'bg-gray-400/55 shadow-[inset_0_1px_3px_rgba(15,23,42,0.12)]'}`}
    >
      <motion.span
        animate={{ x: checked ? 28 : 0, rotate: checked ? 0 : 0 }}
        transition={{ type: 'spring', stiffness: 520, damping: 32, mass: 0.8 }}
        className="relative grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-white shadow-[0_2px_8px_rgba(15,23,42,0.25)]"
      >
        <AnimatePresence mode="wait" initial={false}>
          {busy ? (
            <motion.span key="busy" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} className="grid place-items-center">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            </motion.span>
          ) : checked ? (
            <motion.span key="on" initial={{ scale: 0, rotate: -90, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ scale: 0, rotate: 90, opacity: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 22 }} className="grid place-items-center text-primary">
              <Check className="h-4 w-4" strokeWidth={3} />
            </motion.span>
          ) : (
            <motion.span key="off" initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }} className="grid place-items-center text-gray-400">
              <Power className="h-4 w-4" strokeWidth={2.4} />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.span>
    </span>
  </motion.button>
);

const RiskItem: React.FC<{ index: number; title: string; desc: string }> = ({ index, title, desc }) => (
  <motion.li
    variants={{
      hidden: { opacity: 0, x: -14 },
      show: { opacity: 1, x: 0, transition: { type: 'spring', stiffness: 360, damping: 30 } },
    }}
    className="flex gap-3 rounded-2xl border border-amber-200/70 bg-amber-50/70 p-3 dark:border-amber-500/20 dark:bg-amber-500/10"
  >
    <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-400/20 text-xs font-bold text-amber-700 dark:text-amber-300">
      {index + 1}
    </span>
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-gray-800 dark:text-gray-100">{title}</span>
      <span className="mt-0.5 block text-xs leading-relaxed text-gray-600 dark:text-gray-300">{desc}</span>
    </span>
  </motion.li>
);

/* ------------------------------- 风险确认弹窗 ------------------------------- */

const RiskConfirmModal: React.FC<{
  open: boolean;
  port: number;
  hostCount: number;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ open, port, hostCount, busy, error, onCancel, onConfirm }) => {
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    if (open) setAgreed(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  const risks = [
    {
      title: '开启后会新增一个独立入口',
      desc: `系统会在所选绑定地址上单独启动端口 ${port}，能访问到该地址的设备都可以尝试连接这个入口；主服务不受影响。`,
    },
    {
      title: '域名 / IP 白名单不是登录认证',
      desc: `白名单只校验请求的访问域名 / IP（Host，当前已添加 ${hostCount} 个），不校验来源 IP；建议同时在「访问安全」开启站点访问密码，并使用强管理员密码。`,
    },
    {
      title: '外网入口本身是 HTTP 明文',
      desc: '建议为站点开启 HTTPS 证书；不要在公共网络环境下输入管理员密码或下载凭证。',
    },
    {
      title: '随时可以关闭，内网始终不受影响',
      desc: '关闭开关后这个独立入口立即停止监听并释放端口；本机与局域网来源任何时候都不校验白名单。',
    },
  ];

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => { if (!busy) onCancel(); }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="确认开启外网访问"
            initial={{ y: 40, opacity: 0, scale: 0.96 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 30, opacity: 0, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={event => event.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl dark:bg-gray-800 sm:rounded-[28px]"
          >
            {/* 顶部警示条 */}
            <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-rose-500 via-orange-500 to-amber-400 px-5 pb-6 pt-5 text-white sm:px-6">
              <div className="anim-breathe-strong pointer-events-none absolute -right-10 -top-16 h-48 w-48">
                <div className="h-full w-full rounded-full bg-white/20 blur-2xl" />
              </div>
              <div className="relative flex items-start justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/20 backdrop-blur">
                    <span className="anim-ripple absolute inset-0 rounded-2xl border-2 border-white/60" />
                    <span className="anim-ripple-mid absolute inset-0 rounded-2xl border-2 border-white/40" />
                    <span className="anim-tilt relative inline-block">
                      <ShieldAlert className="relative h-6 w-6" />
                    </span>
                  </span>
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/80">安全确认</p>
                    <h2 className="mt-0.5 text-lg font-bold sm:text-xl">确认开启外网访问？</h2>
                  </div>
                </div>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.1, rotate: 90 }}
                  whileTap={{ scale: 0.9 }}
                  disabled={busy}
                  onClick={onCancel}
                  aria-label="关闭"
                  className="rounded-full bg-white/15 p-2 transition-colors hover:bg-white/25 disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </motion.button>
              </div>
              <p className="relative mt-3 text-xs leading-relaxed text-white/90 sm:text-sm">
                开启后将在绑定地址上以 <span className="rounded-md bg-white/20 px-1.5 py-0.5 font-mono font-semibold">{port}</span> 端口单独启动入口，只放行白名单内的域名 / IP。请先阅读以下风险：
              </p>
            </div>

            {/* 风险列表 */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              <motion.ul
                initial="hidden"
                animate="show"
                variants={{ show: { transition: { staggerChildren: 0.07, delayChildren: 0.12 } } }}
                className="space-y-2.5"
              >
                {risks.map((risk, index) => (
                  <RiskItem key={risk.title} index={index} title={risk.title} desc={risk.desc} />
                ))}
              </motion.ul>

              {/* 二次确认勾选 */}
              <motion.button
                type="button"
                role="checkbox"
                aria-checked={agreed}
                disabled={busy}
                onClick={() => setAgreed(value => !value)}
                whileTap={{ scale: 0.985 }}
                className={`mt-4 flex w-full items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition-colors ${agreed ? 'border-primary bg-primary/5' : 'border-gray-200 hover:border-primary/40 dark:border-gray-600'}`}
              >
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg border-2 transition-colors ${agreed ? 'border-primary bg-primary text-white' : 'border-gray-300 bg-white dark:border-gray-500 dark:bg-gray-700'}`}>
                  <AnimatePresence initial={false}>
                    {agreed && (
                      <motion.span initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 560, damping: 24 }}>
                        <Check className="h-4 w-4" strokeWidth={3} />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
                <span className="text-sm font-medium text-gray-800 dark:text-gray-100">我已了解上述风险，确认开启外网访问</span>
              </motion.button>

              <AnimatePresence>
                {error && (
                  <motion.p
                    initial={{ opacity: 0, height: 0, marginTop: 0 }}
                    animate={{ opacity: 1, height: 'auto', marginTop: 12 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    role="alert"
                    className="flex items-start gap-2 overflow-hidden rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            {/* 底部操作 */}
            <div className="flex shrink-0 gap-3 border-t border-gray-100 bg-gray-50 px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] dark:border-gray-700 dark:bg-gray-800/60 sm:px-6 sm:pb-4">
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                disabled={busy}
                onClick={onCancel}
                className="flex-1 rounded-xl px-4 py-3 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-200/70 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                取消
              </motion.button>
              <motion.button
                type="button"
                whileHover={agreed && !busy ? { scale: 1.02 } : undefined}
                whileTap={agreed && !busy ? { scale: 0.96 } : undefined}
                disabled={!agreed || busy}
                onClick={onConfirm}
                className={`flex flex-[1.4] items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition-all ${agreed && !busy ? 'bg-gradient-to-r from-rose-500 to-orange-500 shadow-lg shadow-orange-500/30' : 'cursor-not-allowed bg-gray-300 text-gray-500 dark:bg-gray-700 dark:text-gray-400'}`}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />}
                {busy ? '正在开启...' : '确认开启'}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

/* ------------------------------- 白名单移除二次确认 ------------------------------- */

const HostRemoveConfirmModal: React.FC<{
  host: string | null;
  busy: boolean;
  error: string;
  enabled: boolean;
  remaining: number;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ host, busy, error, enabled, remaining, onCancel, onConfirm }) => {
  useEffect(() => {
    if (!host) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [host, busy, onCancel]);

  // 外网开启时白名单不允许清空，直接在弹窗里说明并禁用确认
  const lastWhileEnabled = enabled && remaining <= 1;

  return createPortal(
    <AnimatePresence>
      {host && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => { if (!busy) onCancel(); }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="确认移出白名单"
            initial={{ y: 40, opacity: 0, scale: 0.96 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 30, opacity: 0, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={event => event.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-t-[28px] bg-white shadow-2xl dark:bg-gray-800 sm:rounded-[28px]"
          >
            <div className="relative overflow-hidden bg-gradient-to-br from-rose-500 via-orange-500 to-amber-400 px-5 pb-5 pt-5 text-white sm:px-6">
              <div className="anim-breathe-strong pointer-events-none absolute -right-10 -top-16 h-44 w-44">
                <div className="h-full w-full rounded-full bg-white/20 blur-2xl" />
              </div>
              <div className="relative flex items-start justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/20 backdrop-blur">
                    <Trash2 className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/80">二次确认</p>
                    <h2 className="mt-0.5 text-lg font-bold">确认移出白名单？</h2>
                  </div>
                </div>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.1, rotate: 90 }}
                  whileTap={{ scale: 0.9 }}
                  disabled={busy}
                  onClick={onCancel}
                  aria-label="关闭"
                  className="rounded-full bg-white/15 p-2 transition-colors hover:bg-white/25 disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </motion.button>
              </div>
            </div>

            <div className="px-5 py-5 sm:px-6">
              <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                即将从域名 / IP 白名单中移除
              </p>
              <p className="mt-2 break-all rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 font-mono text-sm font-semibold text-gray-800 dark:border-gray-600 dark:bg-gray-900/40 dark:text-gray-100">
                {host}
              </p>
              <p className="mt-3 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                移除会立即写入配置并生效：之后用该域名 / IP 从非内网来源访问本站会被拦截并返回 403 提示页；本机与局域网访问、主服务的 127.0.0.1 监听都不受影响。
              </p>

              <AnimatePresence>
                {lastWhileEnabled && (
                  <motion.p
                    initial={{ opacity: 0, height: 0, marginTop: 0 }}
                    animate={{ opacity: 1, height: 'auto', marginTop: 12 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    className="flex items-start gap-2 overflow-hidden rounded-xl bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>外网访问当前已开启，白名单至少需要保留 1 项。请先关闭外网访问，或先添加其它域名 / IP 再移除这一项。</span>
                  </motion.p>
                )}
                {error && (
                  <motion.p
                    initial={{ opacity: 0, height: 0, marginTop: 0 }}
                    animate={{ opacity: 1, height: 'auto', marginTop: 12 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    role="alert"
                    className="flex items-start gap-2 overflow-hidden rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            <div className="flex gap-3 border-t border-gray-100 bg-gray-50 px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] dark:border-gray-700 dark:bg-gray-800/60 sm:px-6 sm:pb-4">
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                disabled={busy}
                onClick={onCancel}
                className="flex-1 rounded-xl px-4 py-3 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-200/70 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                取消
              </motion.button>
              <motion.button
                type="button"
                whileHover={!lastWhileEnabled && !busy ? { scale: 1.02 } : undefined}
                whileTap={!lastWhileEnabled && !busy ? { scale: 0.96 } : undefined}
                disabled={lastWhileEnabled || busy}
                onClick={onConfirm}
                className={`flex flex-[1.3] items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition-all ${lastWhileEnabled || busy ? 'cursor-not-allowed bg-gray-300 text-gray-500 dark:bg-gray-700 dark:text-gray-400' : 'bg-gradient-to-r from-rose-500 to-orange-500 shadow-lg shadow-orange-500/30'}`}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                {busy ? '正在移除...' : '确认移除'}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

/* ------------------------------- 页面主体 ------------------------------- */

const containerVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.055, delayChildren: 0.02 } },
};
// 入场只做小幅上移 + 淡入，不用弹簧缩放，避免出现时弹一下再闪一下
const cardVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] } },
};

const ExternalAccess: React.FC = () => {
  const { getAuthHeader } = useAdmin();
  const [view, setView] = useState<ExternalView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showSkeleton, setShowSkeleton] = useState(false);

  const [port, setPort] = useState('');
  const [bindHost, setBindHost] = useState('');
  const [portTouched, setPortTouched] = useState(false);
  const [hosts, setHosts] = useState<string[]>([]);
  const [hostInput, setHostInput] = useState('');
  const [hostError, setHostError] = useState('');

  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [hostBusy, setHostBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState('');
  const [riskOpen, setRiskOpen] = useState(false);
  const [riskBusy, setRiskBusy] = useState(false);
  const [riskError, setRiskError] = useState('');
  const [toast, setToast] = useState<ToastState | null>(null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  const portInputRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const copyTimer = useRef<number | undefined>(undefined);
  const portShake = useAnimationControls();
  const hostShake = useAnimationControls();

  useEffect(() => () => {
    window.clearTimeout(toastTimer.current);
    window.clearTimeout(copyTimer.current);
  }, []);

  const showToast = (type: ToastState['type'], text: string) => {
    setToast({ type, text });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3400);
  };

  const applyView = (next: ExternalView) => {
    setView(next);
    setPort(String(next.port));
    setBindHost(next.bindHost || '');
    setHosts(next.allowedHosts);
    setLoadError('');
  };

  const loadExternal = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await axios.get<ExternalView>(`${API_URL}/xun/external-access`, getAuthHeader());
      applyView(res.data);
    } catch (err) {
      setLoadError(axios.isAxiosError(err) ? err.response?.data?.message || '外网访问设置加载失败，请稍后重试' : '外网访问设置加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadExternal(); }, []);

  // 接口很快时不出骨架屏（避免闪一下），超过 160ms 才显示
  useEffect(() => {
    if (!loading || view) {
      setShowSkeleton(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSkeleton(true), 160);
    return () => window.clearTimeout(timer);
  }, [loading, view]);

  const rules = view?.rules;
  const portTrim = port.trim();
  const portNum = /^\d{1,5}$/.test(portTrim) ? Number(portTrim) : NaN;
  const portIsInt = Number.isInteger(portNum);
  const reservedHit = rules && portIsInt ? rules.reservedPorts.find(item => item.port === portNum) : undefined;
  const portError = !portTrim
    ? '请填写端口号'
    : !portIsInt || portNum < (rules?.minPort ?? 1024) || portNum > (rules?.maxPort ?? 65535)
      ? `端口需为 ${rules?.minPort ?? 1024}–${rules?.maxPort ?? 65535} 之间的整数`
      : reservedHit
        ? `端口 ${portNum} 不可用：${reservedHit.label}`
        : '';
  const rangeOk = portIsInt && portNum >= (rules?.minPort ?? 1024) && portNum <= (rules?.maxPort ?? 65535);
  const notReservedOk = !reservedHit;
  const recommendedOk = portIsInt && portNum >= (rules?.recommendedMin ?? 18000) && portNum <= (rules?.recommendedMax ?? 19999);
  const outOfRecommended = !portError && !recommendedOk;
  const portOk = !portError;

  const status: 'off' | 'on' | 'error' = !view ? 'off' : !view.enabled ? 'off' : view.runtime.listening ? 'on' : 'error';
  const dirty = view ? (!portOk || Number(portTrim) !== view.port || bindHost !== (view.bindHost || '') || JSON.stringify(hosts) !== JSON.stringify(view.allowedHosts)) : false;

  const currentHostSuggestion = (() => {
    try {
      const name = window.location.hostname;
      if (!name) return null;
      const parsed = normalizeHostInput(name);
      if (!parsed.ok) return null;
      if (/^127\./.test(parsed.host) || parsed.host === '::1' || parsed.host === '0.0.0.0') return null;
      if (hosts.includes(parsed.host)) return null;
      return parsed.host;
    } catch {
      return null;
    }
  })();

  const shakePortInput = () => {
    setPortTouched(true);
    void portShake.start({ x: [0, -7, 7, -5, 5, -2, 0], transition: { duration: 0.4, ease: 'easeInOut' } });
    portInputRef.current?.focus();
  };
  const shakeHostInput = () => {
    void hostShake.start({ x: [0, -7, 7, -5, 5, -2, 0], transition: { duration: 0.4, ease: 'easeInOut' } });
  };

  type PutResult = { ok: true; data: ExternalView } | { ok: false; message: string; data?: ExternalView };
  const putExternal = async (payload: Record<string, unknown>): Promise<PutResult> => {
    try {
      const res = await axios.put<ExternalView>(`${API_URL}/xun/external-access`, payload, getAuthHeader());
      return { ok: true, data: res.data };
    } catch (err) {
      if (axios.isAxiosError(err)) {
        const body = err.response?.data as (Partial<ExternalView> & { message?: string }) | undefined;
        const hasView = Boolean(body && typeof body === 'object' && 'runtime' in body && 'rules' in body && 'enabled' in body);
        return { ok: false, message: body?.message || '操作失败，请稍后重试', data: hasView ? (body as ExternalView) : undefined };
      }
      return { ok: false, message: '网络异常，请检查后端服务后重试' };
    }
  };

  const applyPortPreset = (value: number) => {
    setPort(String(value));
    setPortTouched(true);
  };

  // 白名单是「立即生效」的：每次添加 / 移除都直接落库，不依赖底部的保存配置按钮。
  // 只同步服务端视图与白名单本身，端口 / 绑定地址的未保存草稿保持原样。
  const persistHosts = async (nextHosts: string[], successText: string): Promise<{ ok: true } | { ok: false; message: string }> => {
    if (!view || hostBusy) return { ok: false, message: '正在处理上一次操作，请稍候' };
    if (view.enabled && nextHosts.length === 0) {
      return { ok: false, message: '外网访问已开启，白名单至少需要保留一个域名或 IP' };
    }
    setHostBusy(true);
    const res = await putExternal({
      enabled: view.enabled,
      port: view.port,
      bindHost: view.bindHost,
      allowedHosts: nextHosts,
    });
    setHostBusy(false);
    if (res.ok) {
      setView(res.data);
      setHosts(res.data.allowedHosts);
      setHostError('');
      showToast('success', successText);
      return { ok: true };
    }
    if (res.data) setView(res.data);
    return { ok: false, message: res.message };
  };

  const addHost = async (raw?: string) => {
    const source = raw ?? hostInput;
    if (!source.trim()) {
      setHostError('请输入域名或 IP');
      shakeHostInput();
      return;
    }
    const parsed = normalizeHostInput(source);
    if (!parsed.ok) {
      setHostError(parsed.message);
      shakeHostInput();
      return;
    }
    if (hosts.includes(parsed.host)) {
      setHostError(`「${parsed.host}」已经在白名单里了`);
      shakeHostInput();
      return;
    }
    if (hosts.length >= 200) {
      setHostError('白名单最多添加 200 个域名或 IP');
      shakeHostInput();
      return;
    }
    const result = await persistHosts([...hosts, parsed.host], `已添加并生效：${parsed.host}`);
    if (result.ok) {
      setHostInput('');
      setHostError('');
    } else {
      setHostError(result.message);
      showToast('error', result.message);
    }
  };

  const requestRemoveHost = (host: string) => {
    if (hostBusy) return;
    setRemoveError('');
    setRemoveTarget(host);
  };

  const confirmRemoveHost = async () => {
    if (!removeTarget || hostBusy) return;
    const target = removeTarget;
    setRemoveError('');
    const result = await persistHosts(hosts.filter(item => item !== target), `已移除并生效：${target}`);
    if (result.ok) setRemoveTarget(null);
    else {
      setRemoveError(result.message);
      showToast('error', result.message);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) {
      showToast('error', '复制失败，请手动复制');
      return;
    }
    setCopied(key);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(null), 1600);
  };

  const handleToggle = async () => {
    if (!view || toggling || hostBusy) return;
    if (status === 'off') {
      if (!portOk) {
        shakePortInput();
        showToast('error', portError || '请先填写正确的端口');
        return;
      }
      if (hosts.length === 0) {
        setHostError('请先添加至少一个允许访问的域名或 IP，再开启外网访问');
        shakeHostInput();
        showToast('error', '请先添加至少一个域名或 IP');
        return;
      }
      setRiskError('');
      setRiskOpen(true);
      return;
    }
    // 关闭：只落库当前已保存的配置，不把未保存的草稿带进去
    setToggling(true);
    const res = await putExternal({ enabled: false, port: view.port, bindHost: view.bindHost, allowedHosts: view.allowedHosts });
    setToggling(false);
    if (res.ok) {
      applyView(res.data);
      setNotice('');
      setHostError('');
      showToast('success', '外网访问已关闭，外网端口已停止监听');
    } else {
      if (res.data) applyView(res.data);
      showToast('error', res.message);
    }
  };

  const confirmRisk = async () => {
    if (riskBusy || !portOk) return;
    setRiskBusy(true);
    setRiskError('');
    const res = await putExternal({ enabled: true, port: portNum, bindHost, allowedHosts: hosts, confirmRisk: true });
    setRiskBusy(false);
    if (res.ok) {
      applyView(res.data);
      setRiskOpen(false);
      setNotice(res.data.warning || '');
      showToast('success', `外网访问已开启，端口 ${res.data.runtime.activePort}`);
    } else {
      if (res.data) {
        applyView(res.data);
        setPortTouched(true);
      }
      setRiskError(res.message);
    }
  };

  const handleSave = async () => {
    if (!view || saving || hostBusy || !dirty) return;
    if (!portOk) {
      shakePortInput();
      showToast('error', portError || '请先填写正确的端口');
      return;
    }
    setSaving(true);
    const res = await putExternal({ enabled: view.enabled, port: portNum, bindHost, allowedHosts: hosts });
    setSaving(false);
    if (res.ok) {
      applyView(res.data);
      setNotice(res.data.warning || '');
      showToast('success', view.enabled ? '配置已保存，外网端口已更新' : (res.data.warning ? '配置已保存' : '配置已保存'));
    } else {
      if (res.data) applyView(res.data);
      showToast('error', res.message);
    }
  };

  const handleReset = () => {
    if (!view) return;
    setPort(String(view.port));
    setBindHost(view.bindHost || '');
    setHosts(view.allowedHosts);
    setPortTouched(false);
    setHostError('');
    setNotice('');
  };

  /* ------------------------------- 加载 / 出错状态 ------------------------------- */
  // 骨架屏、出错页、正文放在同一个 AnimatePresence 里，用淡出→淡入衔接，不硬切闪烁
  let body: React.ReactNode;

  if (loading && !view) {
    body = showSkeleton ? (
      <motion.div
        key="loading"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.12, ease: 'easeOut' } }}
        transition={{ duration: 0.2, ease: easeOut }}
        className="mx-auto w-full max-w-5xl space-y-4"
      >
        <div className="surface-panel relative h-56 overflow-hidden p-6">
          <div className="absolute inset-0 animate-pulse bg-gradient-to-r from-transparent via-gray-100/80 to-transparent dark:via-gray-700/40" />
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-700" />
            <div className="space-y-2">
              <div className="h-5 w-36 animate-pulse rounded-full bg-gray-100 dark:bg-gray-700" />
              <div className="h-3 w-56 animate-pulse rounded-full bg-gray-100 dark:bg-gray-700" />
            </div>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1].map(index => (
            <div key={index} className="surface-panel h-64 animate-pulse p-6">
              <div className="h-4 w-28 rounded-full bg-gray-100 dark:bg-gray-700" />
              <div className="mt-5 h-12 rounded-2xl bg-gray-100 dark:bg-gray-700" />
              <div className="mt-4 space-y-2.5">
                <div className="h-3 w-4/5 rounded-full bg-gray-100 dark:bg-gray-700" />
                <div className="h-3 w-3/5 rounded-full bg-gray-100 dark:bg-gray-700" />
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    ) : null;
  } else if (!view || !rules) {
    body = (
      <motion.div
        key="error"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
        transition={{ duration: 0.24, ease: easeOut }}
        className="surface-panel mx-auto flex min-h-[380px] max-w-3xl flex-col items-center justify-center gap-4 p-6 text-center">
        <motion.span initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-500 dark:bg-rose-500/10">
          <AlertTriangle className="h-7 w-7" />
        </motion.span>
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{loadError || '外网访问设置加载失败'}</p>
        <motion.button whileTap={{ scale: 0.95 }} onClick={() => { void loadExternal(); }} className="primary-button">
          <RefreshCw className="h-4 w-4" /> 重新加载
        </motion.button>
      </motion.div>
    );
  } else {
    const activePort = view.runtime.activePort ?? view.port;
    // 与站内其它下拉保持同一套弹层样式，不再用浏览器原生 select
    const bindHostOptions = [
      { value: 'auto', label: `自动选择本机内网 IP（当前：${view.runtime.host}）` },
      ...rules.bindCandidates.map(address => ({
        value: address,
        label: `${address}${address === view.runtime.host && view.enabled ? ' · 当前监听' : ''}`,
      })),
    ];
    const statusMeta = status === 'on'
      ? { text: '运行中', dot: 'bg-primary', chip: 'bg-primary/10 text-primary ring-primary/25 dark:bg-primary/15 dark:text-primary-300 dark:ring-primary/25' }
      : status === 'error'
        ? { text: '启动异常', dot: 'bg-rose-500', chip: 'bg-rose-50 text-rose-700 ring-rose-200/70 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/20' }
        : { text: '未开启', dot: 'bg-gray-400', chip: 'bg-gray-100 text-gray-600 ring-gray-200/80 dark:bg-gray-700/60 dark:text-gray-300 dark:ring-gray-600' };

    body = (
      <motion.div
        key="content"
        variants={containerVariants}
        initial="hidden"
        animate="show"
        exit={{ opacity: 0, transition: { duration: 0.1, ease: 'easeIn' } }}
        className="mx-auto w-full max-w-5xl space-y-4 pb-4 sm:space-y-5"
      >
      {/* ============ 顶部状态卡 ============ */}
      <motion.section
        variants={cardVariants}
        className="relative overflow-hidden rounded-[28px] border border-gray-100 bg-white shadow-soft dark:border-gray-700 dark:bg-gray-800"
      >
        {/* 动态背景装饰 */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {/* 模糊滤镜放在不动的内层，外层只做 transform / opacity 动画，避免每帧重新计算大面积模糊 */}
          <div className="anim-breathe absolute -right-20 -top-24 h-72 w-72">
            <div className={`h-full w-full rounded-full blur-3xl ${status === 'on' ? 'bg-gradient-to-br from-primary/35 via-primary/15 to-transparent dark:from-primary/25 dark:via-primary/10' : 'bg-gradient-to-br from-primary/25 via-sky-300/20 to-transparent dark:from-primary/15 dark:via-sky-500/10'}`} />
          </div>
          <div className="anim-drift absolute -bottom-28 -left-20 h-64 w-64">
            <div className="h-full w-full rounded-full bg-gradient-to-tr from-cyan-200/40 via-indigo-200/25 to-transparent blur-3xl dark:from-cyan-500/10 dark:via-indigo-500/10" />
          </div>
        </div>

        <div className="relative p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">外网访问</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                  <ShieldCheck className="h-3 w-3" /> 白名单防护
                </span>
              </div>
              <p className="mt-1 text-sm leading-relaxed text-gray-500 dark:text-gray-400">
                给 NAS 开一个只认白名单域名 / IP 的外网入口，内网访问始终不受影响。
              </p>
            </div>

            <div className="flex items-center gap-3">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={status}
                  initial={{ opacity: 0, y: 6, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.94 }}
                  transition={{ duration: 0.18 }}
                  className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${statusMeta.chip}`}
                >
                  <span className="relative flex h-2 w-2">
                    {status !== 'off' && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 ${statusMeta.dot}`} />}
                    <span className={`relative inline-flex h-2 w-2 rounded-full ${statusMeta.dot}`} />
                  </span>
                  {statusMeta.text}
                </motion.span>
              </AnimatePresence>
              <ToggleSwitch checked={view.enabled} busy={toggling} onToggle={() => { void handleToggle(); }} label="外网访问开关" />
            </div>
          </div>

          {/* 状态三宫格 */}
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-gray-100 bg-gray-50/70 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/30">
              <p className="text-[11px] font-medium text-gray-400 dark:text-gray-500">当前状态</p>
              <div className="mt-1 h-6 overflow-hidden">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={status}
                    initial={{ y: 14, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -14, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                    className={`text-sm font-bold sm:text-base ${status === 'on' ? 'text-primary dark:text-primary-300' : status === 'error' ? 'text-rose-600 dark:text-rose-400' : 'text-gray-600 dark:text-gray-300'}`}
                  >
                    {status === 'on' ? '外网入口已开启' : status === 'error' ? '端口启动失败' : '尚未开启'}
                  </motion.p>
                </AnimatePresence>
              </div>
            </div>
            <div className="rounded-2xl border border-gray-100 bg-gray-50/70 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/30">
              <p className="text-[11px] font-medium text-gray-400 dark:text-gray-500">外网端口</p>
              <p className="mt-1 truncate font-mono text-sm font-bold text-gray-800 dark:text-gray-100 sm:text-base">
                {status === 'on' ? activePort : view.port}
              </p>
            </div>
            <div className="col-span-2 rounded-2xl border border-gray-100 bg-gray-50/70 px-4 py-3 dark:border-gray-700 dark:bg-gray-900/30 sm:col-span-1">
              <p className="text-[11px] font-medium text-gray-400 dark:text-gray-500">已放行域名 / IP</p>
              <p className="mt-1 text-sm font-bold text-gray-800 dark:text-gray-100 sm:text-base">
                {view.allowedHosts.length} 个
                <span className="ml-2 font-mono text-[11px] font-normal text-gray-400 dark:text-gray-500">监听 {view.runtime.host}:{activePort}</span>
              </p>
            </div>
          </div>

          {/* 开启后的外网入口信息 / 错误 */}
          <AnimatePresence initial={false}>
            {status !== 'off' && (
              <motion.div
                key="live-panel"
                initial={{ opacity: 0, height: 0, marginTop: 0 }}
                animate={{ opacity: 1, height: 'auto', marginTop: 18 }}
                exit={{ opacity: 0, height: 0, marginTop: 0 }}
                transition={{ duration: 0.34, ease: easeOut }}
                className="overflow-hidden"
              >
                <div className={`rounded-2xl border p-4 sm:p-5 ${status === 'on'
                  ? 'border-primary/25 bg-primary/5 dark:border-primary/20 dark:bg-primary/[0.07]'
                  : 'border-rose-200 bg-rose-50/70 dark:border-rose-500/25 dark:bg-rose-500/10'}`}
                >
                  {status === 'on' ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-primary-700 dark:text-primary-300">
                        <span className="anim-pulse-soft grid h-6 w-6 place-items-center rounded-full bg-primary/15">
                          <ShieldCheck className="h-4 w-4" />
                        </span>
                        外网入口已就绪
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                        实际访问入口只有 <span className="font-mono font-semibold text-primary-700 dark:text-primary-300">{view.runtime.host}:{activePort}</span> 这一个「本机 IP:端口」，开启后额外单独监听、关闭开关立即停止，主服务仍只监听 127.0.0.1。下面是白名单：非内网来源访问时，只有请求的域名 / IP 命中才放行，没命中一律拦截；白名单<span className="font-semibold">不会新增监听地址，也不拼接端口</span>。
                      </p>
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.97 }}
                        onClick={() => { void handleCopy('entry', formatExternalUrl(view.runtime.host, activePort)); }}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-primary/25 bg-white/90 px-3 py-1.5 text-xs font-medium text-primary-700 transition-colors hover:border-primary/50 dark:border-primary/25 dark:bg-gray-800/70 dark:text-primary-200"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        {copied === 'entry' ? '已复制访问地址' : `复制访问地址 ${view.runtime.host}:${activePort}`}
                      </motion.button>
                      <p className="mt-3 text-[11px] font-medium text-gray-400 dark:text-gray-500">白名单中的域名 / IP（仅作放行匹配，不带端口）</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <AnimatePresence initial={false}>
                          {view.allowedHosts.map(host => {
                            const chipMotion = {
                              layout: true,
                              initial: { opacity: 0, scale: 0.9, y: 6 },
                              animate: { opacity: 1, scale: 1, y: 0 },
                              exit: { opacity: 0, scale: 0.9 },
                              transition: { type: 'spring' as const, stiffness: 420, damping: 30 },
                            };
                            if (host.startsWith('*.')) {
                              // 泛域名没有固定的访问地址，只展示匹配规则
                              return (
                                <motion.div
                                  key={host}
                                  {...chipMotion}
                                  title="匹配所有子域名（不含根域名本身）"
                                  className="inline-flex max-w-full items-center gap-2 rounded-xl border border-violet-200/80 bg-violet-50/70 px-3 py-2 font-mono text-xs font-medium text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-300"
                                >
                                  <Globe2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                  <span className="truncate">{host}</span>
                                  <span className="shrink-0 rounded-md bg-violet-500/10 px-1.5 py-0.5 font-sans text-[10px] font-semibold">泛域名</span>
                                </motion.div>
                              );
                            }
                            return (
                              <motion.div
                                key={host}
                                {...chipMotion}
                                title="命中该域名 / IP 才允许从非内网来源访问"
                                className="inline-flex max-w-full items-center gap-2 rounded-xl border border-primary/25 bg-white/90 px-3 py-2 font-mono text-xs font-medium text-primary-700 shadow-sm dark:border-primary/25 dark:bg-gray-800/70 dark:text-primary-200"
                              >
                                <Globe2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                <span className="truncate">{host}</span>
                              </motion.div>
                            );
                          })}
                        </AnimatePresence>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-start gap-2.5 text-sm font-semibold text-rose-700 dark:text-rose-300">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>外网端口没有成功启动</span>
                      </div>
                      <p className="mt-2 break-all text-xs leading-relaxed text-rose-600 dark:text-rose-200/85">
                        {view.runtime.error || `端口 ${view.port} 当前无法监听，请更换端口后重新保存。`}
                      </p>
                      <p className="mt-1.5 text-xs text-rose-500/80 dark:text-rose-200/60">在下方更换一个空闲端口再保存，即可自动重试监听。</p>
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.section>

      {/* ============ 配置双栏 ============ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.02fr_1fr] lg:gap-5">
        {/* ------- 端口配置 ------- */}
        <motion.section variants={cardVariants} className="min-w-0 rounded-[26px] border border-gray-100 bg-white p-5 shadow-soft dark:border-gray-700 dark:bg-gray-800 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <Server className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white sm:text-lg">端口配置</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">自定义外网访问端口</p>
              </div>
            </div>
            <span className="rounded-full bg-gray-100 px-2.5 py-1 font-mono text-[11px] font-semibold text-gray-500 dark:bg-gray-700 dark:text-gray-300">
              {rules.minPort}–{rules.maxPort}
            </span>
          </div>

          <div className="mt-5">
            <label htmlFor="external-access-port" className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">外网访问端口</label>
            <motion.div animate={portShake}>
              <div className={`flex items-center gap-3 rounded-2xl border-2 px-4 py-3 transition-colors ${portTouched && portError
                ? 'border-rose-300 bg-rose-50/60 dark:border-rose-500/50 dark:bg-rose-500/[0.07]'
                : 'border-gray-200 bg-gray-50/70 focus-within:border-primary focus-within:bg-white focus-within:ring-4 focus-within:ring-primary/10 dark:border-gray-600 dark:bg-gray-900/30 dark:focus-within:bg-gray-900/60'}`}
              >
                <input
                  id="external-access-port"
                  ref={portInputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={port}
                  placeholder="18300"
                  aria-invalid={portTouched && Boolean(portError)}
                  onChange={event => setPort(event.target.value.replace(/[^\d]/g, '').slice(0, 5))}
                  onBlur={() => setPortTouched(true)}
                  className="min-w-0 flex-1 bg-transparent font-mono text-2xl font-bold tracking-wider text-gray-900 outline-none placeholder:text-gray-300 dark:text-white dark:placeholder:text-gray-600"
                />
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={portOk ? 'ok' : 'bad'}
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${portOk ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400' : 'bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400'}`}
                  >
                    {portOk ? <Check className="h-4 w-4" strokeWidth={3} /> : <X className="h-4 w-4" strokeWidth={3} />}
                  </motion.span>
                </AnimatePresence>
              </div>
            </motion.div>

            <AnimatePresence initial={false}>
              {(portTouched && portError) || outOfRecommended ? (
                <motion.p
                  key={portTouched && portError ? 'err' : 'warn'}
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginTop: 8 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  className={`flex items-start gap-1.5 overflow-hidden text-xs font-medium ${portTouched && portError ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}
                >
                  {portTouched && portError ? <CircleX className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                  <span>{portTouched && portError ? portError : `不在推荐区间 ${rules.recommendedMin}–${rules.recommendedMax}，仍可使用，但请确认端口空闲`}</span>
                </motion.p>
              ) : null}
            </AnimatePresence>

            {/* 快捷端口 */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-gray-400 dark:text-gray-500">快捷选择</span>
              {[18300, 18301, 18443].map(value => (
                <motion.button
                  key={value}
                  type="button"
                  whileHover={{ y: -1.5 }}
                  whileTap={{ scale: 0.94 }}
                  onClick={() => applyPortPreset(value)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${portNum === value && portOk ? 'bg-primary text-white shadow-sm shadow-primary/30' : 'bg-gray-100 text-gray-600 hover:bg-primary/10 hover:text-primary dark:bg-gray-700 dark:text-gray-300'}`}
                >
                  {value}
                </motion.button>
              ))}
              <motion.button
                type="button"
                whileHover={{ y: -1.5 }}
                whileTap={{ scale: 0.94 }}
                onClick={() => applyPortPreset(rules.recommendedMin + Math.floor(Math.random() * (rules.recommendedMax - rules.recommendedMin + 1)))}
                className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
              >
                <Shuffle className="h-3 w-3" /> 随机
              </motion.button>
            </div>
          </div>

          {/* 绑定地址：开启后单独监听这一个本机 IP，关闭即停 */}
          <div className="mt-4">
            <p className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">绑定地址（开启后单独监听）</p>
            <SelectPicker
              ariaLabel="外网访问绑定地址"
              className="w-full rounded-xl border-2 border-gray-200 bg-gray-50/70 px-3.5 py-2.5 font-mono text-sm text-gray-800 outline-none transition-colors focus:border-primary dark:border-gray-600 dark:bg-gray-900/30 dark:text-gray-100"
              menuClassName="font-sans"
              minMenuWidth={280}
              options={bindHostOptions}
              value={bindHost || 'auto'}
              onChange={value => setBindHost(value === 'auto' ? '' : value)}
            />
            <p className="mt-2 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
              主服务始终只监听 <span className="font-mono">127.0.0.1:{view.runtime.mainPort}</span>；开启后仅额外监听所选本机 IP 的 <span className="font-mono">{portTrim || view.port}</span> 端口，关闭开关立即停止，不会绑定 0.0.0.0。
            </p>
          </div>

          {/* 规则校验清单 */}
          <ul className="mt-5 space-y-2 rounded-2xl bg-gray-50/80 p-3.5 dark:bg-gray-900/30">
            <RuleRow
              state={!portTrim ? 'idle' : rangeOk ? 'ok' : 'bad'}
              title={`端口在 ${rules.minPort}–${rules.maxPort} 之间`}
              detail={!portTrim ? undefined : rangeOk ? '符合' : '不合法'}
            />
            <RuleRow
              state={!rangeOk ? 'idle' : notReservedOk ? 'ok' : 'bad'}
              title="避开飞牛 NAS 系统端口"
              detail={!rangeOk ? undefined : notReservedOk ? '可用' : `被 ${reservedHit?.label} 占用`}
            />
            <RuleRow
              state={!portIsInt ? 'idle' : recommendedOk ? 'ok' : 'warn'}
              title={`推荐区间 ${rules.recommendedMin}–${rules.recommendedMax}`}
              detail={!portIsInt ? undefined : recommendedOk ? '推荐使用' : '非强制'}
            />
          </ul>

          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-dashed border-gray-200 px-3.5 py-3 text-xs leading-relaxed text-gray-500 dark:border-gray-600 dark:text-gray-400">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary/70" />
            <p>
              飞牛 NAS 规范：应用以普通用户运行，<span className="font-medium text-gray-700 dark:text-gray-300">不能监听 1024 以下端口</span>；请避开
              <span className="font-medium text-gray-700 dark:text-gray-300"> 22、445、2049、5005、5006、5666、5667、8000</span> 等系统端口，第三方应用建议使用 18000–19999。保存前请确认该端口未被其他程序占用。
            </p>
          </div>
        </motion.section>

        {/* ------- 白名单 ------- */}
        <motion.section variants={cardVariants} className="flex min-w-0 flex-col rounded-[26px] border border-gray-100 bg-white p-5 shadow-soft dark:border-gray-700 dark:bg-gray-800 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white sm:text-lg">域名 / IP 白名单</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">只有名单里的域名或 IP 才能从外网打开本站 · 添加 / 移除立即生效</p>
              </div>
            </div>
            <span className="relative grid h-7 min-w-[2.1rem] shrink-0 place-items-center overflow-hidden rounded-full bg-gray-100 px-2 text-xs font-bold text-gray-600 dark:bg-gray-700 dark:text-gray-200">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={hosts.length}
                  initial={{ y: 12, opacity: 0, scale: 0.6 }}
                  animate={{ y: 0, opacity: 1, scale: 1 }}
                  exit={{ y: -12, opacity: 0, scale: 0.6 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                >
                  {hosts.length}
                </motion.span>
              </AnimatePresence>
            </span>
          </div>

          <form
            className="mt-5"
            onSubmit={event => { event.preventDefault(); void addHost(); }}
          >
            <motion.div animate={hostShake} className="flex flex-col gap-2 sm:flex-row">
              <div className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border-2 px-3.5 py-2.5 transition-colors ${hostError
                ? 'border-rose-300 bg-rose-50/50 dark:border-rose-500/50 dark:bg-rose-500/[0.06]'
                : 'border-gray-200 bg-gray-50/70 focus-within:border-primary focus-within:bg-white focus-within:ring-4 focus-within:ring-primary/10 dark:border-gray-600 dark:bg-gray-900/30'}`}
              >
                <Globe2 className="h-4 w-4 shrink-0 text-gray-400" />
                <input
                  type="text"
                  value={hostInput}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="app.example.com 或 203.0.113.10"
                  aria-label="输入要加入白名单的域名或 IP"
                  onChange={event => { setHostInput(event.target.value); if (hostError) setHostError(''); }}
                  className="min-w-0 flex-1 bg-transparent text-base text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-100 sm:text-sm"
                />
              </div>
              <motion.button
                type="submit"
                disabled={hostBusy}
                whileHover={hostBusy ? undefined : { scale: 1.02, y: -1 }}
                whileTap={hostBusy ? undefined : { scale: 0.95 }}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-primary/25 transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-60"
              >
                {hostBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" strokeWidth={2.6} />}
                {hostBusy ? '处理中...' : '添加'}
              </motion.button>
            </motion.div>

            <AnimatePresence initial={false}>
              {hostError && (
                <motion.p
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginTop: 8 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  role="alert"
                  className="flex items-start gap-1.5 overflow-hidden text-xs font-medium text-rose-600 dark:text-rose-400"
                >
                  <CircleX className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{hostError}</span>
                </motion.p>
              )}
            </AnimatePresence>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-gray-400 dark:text-gray-500">
              <span>支持完整网址、域名、IPv4 / IPv6</span>
              <span className="inline-flex items-center gap-1"><SparkleDot /> 泛域名：*.example.com 匹配所有子域名</span>
            </div>

            <AnimatePresence initial={false}>
              {currentHostSuggestion && (
                <motion.div
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginTop: 10 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  className="overflow-hidden"
                >
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => { void addHost(currentHostSuggestion); }}
                    className="inline-flex max-w-full items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">添加当前访问域名：{currentHostSuggestion}</span>
                  </motion.button>
                </motion.div>
              )}
            </AnimatePresence>
          </form>

          {/* 列表 */}
          <div className="mt-4 min-h-[132px] flex-1">
            {hosts.length === 0 ? (
              <motion.div
                key="empty"
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex h-full min-h-[132px] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-gray-200 px-4 py-5 text-center dark:border-gray-600"
              >
                <span className="anim-float-tilt grid h-10 w-10 place-items-center rounded-2xl bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500">
                  <ShieldAlert className="h-5 w-5" />
                </span>
                <p className="mt-2.5 text-sm font-medium text-gray-500 dark:text-gray-400">白名单还是空的</p>
                <p className="mt-1 text-xs leading-relaxed text-gray-400 dark:text-gray-500">添加一个域名或 IP 后，才允许从外网访问；内网访问不受影响</p>
              </motion.div>
            ) : (
              <ul className="space-y-2">
                <AnimatePresence initial={false} mode="popLayout">
                  {hosts.map(host => {
                    const meta = describeHost(host);
                    return (
                      <motion.li
                        key={host}
                        layout
                        initial={{ opacity: 0, y: -10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, x: 26, scale: 0.95 }}
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        className="group flex items-center gap-3 rounded-xl border border-gray-100 bg-gray-50/70 px-3 py-2.5 transition-colors hover:border-primary/25 hover:bg-white dark:border-gray-700 dark:bg-gray-900/30 dark:hover:bg-gray-900/60"
                      >
                        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${meta.isIp ? 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400' : meta.isWildcard ? 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400' : 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400'}`}>
                          {meta.isIp ? <Network className="h-4 w-4" /> : <Globe2 className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-all font-mono text-[13px] font-semibold text-gray-800 dark:text-gray-100">{host}</span>
                          <span className="mt-0.5 block text-[11px] text-gray-400 dark:text-gray-500">{meta.label}</span>
                        </span>
                        <motion.button
                          type="button"
                          disabled={hostBusy}
                          whileHover={hostBusy ? undefined : { scale: 1.08 }}
                          whileTap={hostBusy ? undefined : { scale: 0.9 }}
                          onClick={() => requestRemoveHost(host)}
                          aria-label={`移除 ${host}`}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-gray-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:cursor-wait disabled:opacity-50 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </motion.button>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            )}
          </div>

          <p className="mt-4 flex items-start gap-2 rounded-xl bg-gray-50/80 px-3 py-2.5 text-[11px] leading-relaxed text-gray-500 dark:bg-gray-900/30 dark:text-gray-400">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" />
            白名单只匹配请求的访问域名（Host），命中只代表允许建立访问，仍需通过站点访问密码和管理员登录，不等于免登录放行；监听地址由上方「绑定地址」单独决定，加白名单不会新增监听。本机与局域网来源本身已直接放行，无需把 127.x / 192.168.x 等内网地址加进白名单。
          </p>
        </motion.section>
      </div>

      {/* ============ 工作方式说明 ============ */}
      <motion.section variants={cardVariants} className="rounded-[26px] border border-gray-100 bg-white p-5 shadow-soft dark:border-gray-700 dark:bg-gray-800 sm:p-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary/10 text-primary"><Info className="h-4 w-4" /></span>
          <h3 className="text-base font-bold text-gray-900 dark:text-white">它是怎么工作的</h3>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {[
            { step: '01', title: '单独开启入口', desc: `开启后额外单独监听「绑定地址:${view.port}」这一个本机 IP + 端口；主服务仍只监听 127.0.0.1，关闭开关该监听立即停止。` },
            { step: '02', title: '校验访问域名 / IP', desc: '局域网 / 本机访问直接放行；来自公网的访问只有域名 / IP 在白名单里才放行，其余返回 403 提示页，不暴露站点内容。' },
            { step: '03', title: '照常访问站点', desc: '放行后仍会走站点访问密码、下载密码、管理员登录等安全设置；关闭开关后外网端口立即停止监听。' },
          ].map((item, index) => (
            <div
              key={item.step}
              className="relative rounded-2xl border border-gray-100 bg-gray-50/70 p-4 dark:border-gray-700 dark:bg-gray-900/30"
            >
              <span className="font-mono text-[11px] font-bold tracking-widest text-primary/70">{item.step}</span>
              <p className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-gray-800 dark:text-gray-100">
                {item.title}
                {index < 2 && <ArrowRight className="hidden h-3.5 w-3.5 text-gray-300 md:block" />}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{item.desc}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 min-w-0 rounded-2xl border border-gray-100 p-4 dark:border-gray-700">
          <p className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-200"><Network className="h-3.5 w-3.5 text-emerald-500" /> 内网访问说明</p>
          {view.runtime.lanAddresses.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {view.runtime.lanAddresses.slice(0, 6).map(address => (
                <span key={address} className="rounded-lg bg-emerald-50 px-2 py-1 font-mono text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{address}</span>
              ))}
              {view.runtime.lanAddresses.length > 6 && <span className="px-1 text-[11px] text-gray-400">等 {view.runtime.lanAddresses.length} 个地址</span>}
            </div>
          ) : (
            <p className="mt-2 text-[11px] text-gray-400 dark:text-gray-500">未检测到局域网 IPv4 地址</p>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
            以上是本机网卡上检测到的内网 IP，可作为「绑定地址」的候选。开启后只有选定的那一个 IP + 端口会监听，其余内网 IP 直连仍然连不上；主服务始终只监听 <span className="font-mono">127.0.0.1:{view.runtime.mainPort}</span>。内网来源不校验白名单，直接放行；关闭开关后该入口立即消失。
          </p>
        </div>
      </motion.section>

      {/* ============ 底部操作栏 ============ */}
      <motion.div
        variants={cardVariants}
        className="flex flex-col gap-3 rounded-[24px] border border-gray-100 bg-white/90 p-4 shadow-soft backdrop-blur dark:border-gray-700 dark:bg-gray-800/90 sm:flex-row sm:items-center sm:justify-between sm:px-5"
      >
        <div className="min-w-0">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={saving ? 'saving' : dirty ? 'dirty' : 'clean'}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-300"
            >
              {saving ? (
                <><Loader2 className="h-4 w-4 animate-spin text-primary" /> 正在保存并应用配置...</>
              ) : dirty ? (
                <><span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-70" /><span className="relative h-2 w-2 rounded-full bg-amber-500" /></span> 有未保存的端口 / 绑定地址更改{view.enabled ? '，保存后会重启外网端口' : ''}</>
              ) : (
                <><span className="grid h-4 w-4 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15"><Check className="h-3 w-3" strokeWidth={3} /></span> 配置已同步</>
              )}
            </motion.p>
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {notice && (
              <motion.p
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto', marginTop: 4 }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden text-[11px] leading-relaxed text-amber-600 dark:text-amber-400"
              >
                {notice}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <motion.button
            type="button"
            whileHover={dirty ? { scale: 1.02 } : undefined}
            whileTap={dirty ? { scale: 0.96 } : undefined}
            disabled={!dirty || saving}
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            <RotateCcw className="h-4 w-4" /> 重置
          </motion.button>
          <motion.button
            type="button"
            whileHover={dirty && !saving ? { scale: 1.02, y: -1 } : undefined}
            whileTap={dirty && !saving ? { scale: 0.96 } : undefined}
            disabled={!dirty || saving}
            onClick={() => { void handleSave(); }}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-primary/25 transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:shadow-none dark:disabled:bg-gray-700 dark:disabled:text-gray-400"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? '保存中...' : view.enabled ? '保存并应用' : '保存配置'}
          </motion.button>
        </div>
      </motion.div>

      <RiskConfirmModal
        open={riskOpen}
        port={portNum}
        hostCount={hosts.length}
        busy={riskBusy}
        error={riskError}
        onCancel={() => { if (!riskBusy) { setRiskOpen(false); setRiskError(''); } }}
        onConfirm={() => { void confirmRisk(); }}
      />

      <HostRemoveConfirmModal
        host={removeTarget}
        busy={hostBusy}
        error={removeError}
        enabled={view.enabled}
        remaining={hosts.length}
        onCancel={() => { if (!hostBusy) { setRemoveTarget(null); setRemoveError(''); } }}
        onConfirm={() => { void confirmRemoveHost(); }}
      />

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="toast"
            initial={{ opacity: 0, y: 24, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="pointer-events-none fixed inset-x-0 bottom-24 z-[130] flex justify-center px-4 md:bottom-8"
            role="status"
          >
            <span className={`inline-flex max-w-full items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow-lift ${toast.type === 'success' ? 'bg-emerald-600' : toast.type === 'error' ? 'bg-rose-600' : 'bg-gray-800'}`}>
              {toast.type === 'success' ? <CircleCheck className="h-4 w-4 shrink-0" /> : toast.type === 'error' ? <CircleX className="h-4 w-4 shrink-0" /> : <Info className="h-4 w-4 shrink-0" />}
              <span>{toast.text}</span>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      </motion.div>
    );
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      {body}
    </AnimatePresence>
  );
};

const SparkleDot: React.FC = () => (
  <span className="inline-block h-1 w-1 rounded-full bg-gray-300 dark:bg-gray-600" />
);

export default ExternalAccess;
