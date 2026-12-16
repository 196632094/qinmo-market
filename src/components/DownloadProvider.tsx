import React, { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, KeyRound, X } from 'lucide-react';
import axios from 'axios';
import { getApiUrl, getAssetUrl } from '../utils/api';
import { useToast } from './Toast';

interface DownloadRequest {
  appId: number;
  appName: string;
  url: string;
  versionIndex?: number;
}

interface DownloadAccess {
  required: boolean;
  scope?: string;
  legacy?: boolean;
}

interface PendingDownload {
  request: DownloadRequest;
  access: DownloadAccess;
}

interface DownloadContextValue {
  download: (request: DownloadRequest) => Promise<void>;
}

const DownloadContext = createContext<DownloadContextValue | undefined>(undefined);
const TOKEN_KEY = 'download-access-token';

function readStoredToken(scope?: string) {
  if (!scope) return null;
  try {
    const value = sessionStorage.getItem(`${TOKEN_KEY}:${scope}`);
    if (!value) return null;
    const parsed = JSON.parse(value);
    return parsed.expiresAt > Date.now() ? parsed.token as string : null;
  } catch {
    return null;
  }
}

export const DownloadProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const pendingRef = useRef<PendingDownload | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);

  const executeDownload = (request: DownloadRequest, token: string, legacy = false) => {
    const url = legacy
      ? new URL(getAssetUrl(request.url), window.location.href)
      : new URL(`${getApiUrl()}/download/${request.appId}/file`);
    if (!legacy && request.versionIndex !== undefined) {
      url.searchParams.set('version', String(request.versionIndex));
    }
    if (token && url.origin === window.location.origin && /^https?:$/.test(url.protocol)) {
      url.searchParams.set('downloadToken', token);
    }
    axios.post(`${getApiUrl()}/download/${request.appId}`, { token }).catch(() => undefined);
    // 只有确认可以下载时才开新标签页，避免需要密码时先跳走、回到原页面才看到验证弹窗
    const popup = window.open('about:blank', '_blank');
    if (popup) {
      popup.opener = null;
      popup.location.href = url.href;
    } else {
      window.location.assign(url.href);
    }
    showToast('已开始下载', 'info');
  };

  const closeDialog = () => {
    if (submitting) return;
    setDialogOpen(false);
    setPassword('');
    setError('');
    pendingRef.current = null;
  };

  const download = async (request: DownloadRequest) => {
    if (!request.url) {
      showToast('暂无下载链接', 'error');
      return;
    }
    if (checking || submitting || pendingRef.current) return;

    setChecking(true);
    try {
      const { data: access } = await axios.get<DownloadAccess>(`${getApiUrl()}/access/download/${request.appId}`)
        .catch(async err => {
          if (err.response?.status !== 404 || err.response?.data?.message) throw err;
          const { data } = await axios.get(`${getApiUrl()}/settings`);
          return { data: { required: Boolean(data.security?.downloadPasswordEnabled), scope: 'global', legacy: true } };
        });
      if (!access.required) {
        executeDownload(request, '', access.legacy);
        return;
      }

      const storedToken = readStoredToken(access.scope);
      if (storedToken) {
        try {
          const verification = await axios.post(`${getApiUrl()}/access/download`, { token: storedToken, appId: request.appId });
          executeDownload(request, verification.data.token, access.legacy);
          return;
        } catch {
          try { sessionStorage.removeItem(`${TOKEN_KEY}:${access.scope}`); } catch { /* Continue with password verification. */ }
        }
      }

      pendingRef.current = { request, access };
      setDialogOpen(true);
    } catch {
      showToast('下载服务暂时不可用，请稍后重试', 'error');
    } finally {
      setChecking(false);
    }
  };

  const verifyPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    const pending = pendingRef.current;
    if (!pending) return;
    setSubmitting(true);
    setError('');
    try {
      const response = await axios.post(`${getApiUrl()}/access/download`, { password, appId: pending.request.appId });
      const token = response.data.token as string;
      const expiresAt = Date.now() + Number(response.data.expiresIn || 1800) * 1000;
      if (token && pending.access.scope) {
        try { sessionStorage.setItem(`${TOKEN_KEY}:${pending.access.scope}`, JSON.stringify({ token, expiresAt })); } catch { /* This download can still proceed. */ }
      }
      setDialogOpen(false);
      setPassword('');
      pendingRef.current = null;
      executeDownload(pending.request, token, pending.access.legacy);
    } catch (err) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '验证失败' : '验证失败');
    } finally {
      setSubmitting(false);
    }
  };

  const submittingRef = useRef(false);
  submittingRef.current = submitting;
  const downloadRef = useRef(download);
  downloadRef.current = download;
  const contextValue = useMemo(() => ({ download: (request: DownloadRequest) => downloadRef.current(request) }), []);

  useEffect(() => {
    if (!dialogOpen) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) {
        setDialogOpen(false);
        setPassword('');
        setError('');
        pendingRef.current = null;
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [dialogOpen]);

  return (
    <DownloadContext.Provider value={contextValue}>
      {children}
      {createPortal(
        <AnimatePresence>
          {dialogOpen && (
            <motion.div className="fixed inset-0 z-[1200] flex items-center justify-center bg-gray-950/45 p-4 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={closeDialog}>
              <motion.section role="dialog" aria-modal="true" aria-labelledby="download-password-title" className="surface-panel w-full max-w-sm p-6 sm:p-7" initial={{ opacity: 0, y: 24, scale: 0.97, filter: 'blur(7px)' }} animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, y: 16, scale: 0.98, filter: 'blur(4px)' }} transition={{ type: 'spring', stiffness: 340, damping: 27 }} onClick={event => event.stopPropagation()}>
                <div className="flex items-start justify-between">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><KeyRound className="h-6 w-6" /></span>
                  <button type="button" className="icon-button" onClick={closeDialog} aria-label="关闭下载验证"><X className="h-5 w-5" /></button>
                </div>
                <h2 id="download-password-title" className="mt-4 text-xl font-bold text-gray-900 dark:text-white">下载需要验证</h2>
                <p className="mt-2 text-sm leading-relaxed text-gray-500 dark:text-gray-400">请输入「{pendingRef.current?.request.appName || '应用'}」的{pendingRef.current?.access.scope === 'global' ? '全局' : '独立'}下载密码。该验证有效期为 30 分钟。</p>
                <form className="mt-5" onSubmit={verifyPassword}>
                  <label htmlFor="download-password" className="sr-only">下载密码</label>
                  <input id="download-password" type="password" autoFocus required className="w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm outline-none focus:border-primary/40 focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-800 dark:text-white" placeholder="输入下载密码" value={password} onChange={event => setPassword(event.target.value)} />
                  {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2.5 text-xs text-red-600 dark:bg-red-900/20 dark:text-red-400">{error}</p>}
                  <button type="submit" className="primary-button mt-4 w-full py-3" disabled={submitting}><Download className="h-4 w-4" />{submitting ? '正在验证' : '验证并下载'}</button>
                </form>
              </motion.section>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </DownloadContext.Provider>
  );
};

export function useDownload() {
  const context = useContext(DownloadContext);
  if (!context) throw new Error('useDownload must be used within DownloadProvider');
  return context;
}
