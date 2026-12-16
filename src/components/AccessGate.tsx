import React, { ReactNode, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, LockKeyhole, ShieldCheck } from 'lucide-react';
import axios from 'axios';
import { appBasePath, appPath, getApiUrl } from '../utils/api';
import { reconcileClientInstance } from '../utils/clientState';
import SetupWizard from './SetupWizard';
import { AdminRouteContext } from '../context/AdminRouteContext';

const UNLOCK_KEY = 'site-access-unlocked';

const AccessGate: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [adminRoute, setAdminRoute] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const checkAccess = async () => {
      try {
        const setup = await axios.get(`${getApiUrl()}/setup/status`);
        if (!active) return;
        // 服务端数据已清空（卸载重装 / 首次安装）或换了另一份数据：清掉浏览器里属于旧站点的
        // 深色模式、主题活动、评分、分类 / 首页缓存等并刷新一次，避免看起来像"卸载没清干净"。
        if (reconcileClientInstance(setup.data.instanceId, setup.data.required === true)) {
          window.location.reload();
          return;
        }
        if (setup.data.required) {
          setSetupRequired(true);
          setLoading(false);
          return;
        }
        const [settings, navigation] = await Promise.all([
          axios.get(`${getApiUrl()}/settings`),
          axios.get(`${getApiUrl()}/navigation`, { params: { path: window.location.pathname.slice(appBasePath.length) || '/' } })
            .catch(error => {
              if (error.response?.status === 404) return { data: { adminRoute: '/xun' } };
              throw error;
            }),
        ]);
        if (!active) return;
        const required = settings.data.security?.sitePasswordEnabled === true;
        let unlocked = false;
        if (required) {
          try {
            const { data } = await axios.get(`${getApiUrl()}/access/site/status`);
            unlocked = data.allowed === true;
          } catch (err) {
            if (!axios.isAxiosError(err) || err.response?.status !== 404) throw err;
            try { unlocked = sessionStorage.getItem(UNLOCK_KEY) === '1'; } catch { /* Legacy verification still works. */ }
          }
        }
        if (!active) return;
        setAdminRoute(navigation.data.adminRoute);
        setPasswordRequired(required && !unlocked);
        setReady(!required || unlocked);
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setError('无法连接服务器，请检查服务是否已启动');
        setLoading(false);
      }
    };
    checkAccess();
    return () => { active = false; };
  }, [retryKey]);

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const { data } = await axios.post(`${getApiUrl()}/access/site`, { password });
      try { sessionStorage.setItem(UNLOCK_KEY, data.version || '1'); } catch { /* In-memory access still works. */ }
      setReady(true);
      setPasswordRequired(false);
      setPassword('');
    } catch (err) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '验证失败，请重试' : '验证失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const completeSetup = (token: string, route: string, siteAccessVersion: string) => {
    localStorage.setItem('admin_token', token);
    try { sessionStorage.setItem(UNLOCK_KEY, siteAccessVersion); } catch { /* The visitor prompt can still be used. */ }
    window.location.replace(appPath(route));
  };

  if (loading) {
    return (
      <main className="app-shell flex min-h-[100svh] items-center justify-center" role="status">
        <div className="flex flex-col items-center gap-4"><div className="h-9 w-9 animate-spin rounded-full border-2 border-primary/20 border-t-primary" /><span className="text-sm text-gray-500">正在检查站点状态</span></div>
      </main>
    );
  }

  if (setupRequired) return <SetupWizard onComplete={completeSetup} />;

  if (error && !passwordRequired) {
    return (
      <main className="app-shell flex min-h-[100svh] items-center justify-center px-4">
        <div className="surface-panel w-full max-w-sm p-7 text-center"><ShieldCheck className="mx-auto h-8 w-8 text-primary" /><h1 className="mt-4 text-lg font-bold text-gray-900 dark:text-white">暂时无法打开站点</h1><p className="mt-2 text-sm text-gray-500">{error}</p><button type="button" className="primary-button mt-5 w-full py-3" onClick={() => setRetryKey(value => value + 1)}>重新连接</button></div>
      </main>
    );
  }

  if (passwordRequired && !ready) {
    return (
      <main className="app-shell flex min-h-[100svh] items-center justify-center px-4 py-8">
        <motion.section className="surface-panel w-full max-w-sm p-7 sm:p-8" initial={{ opacity: 0, y: 18, filter: 'blur(7px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 310, damping: 26 }} aria-labelledby="site-access-title">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><LockKeyhole className="h-7 w-7" /></div>
          <h1 id="site-access-title" className="mt-5 text-center text-2xl font-bold tracking-tight text-gray-900 dark:text-white">请输入访问密码</h1>
          <p className="mt-2 text-center text-sm leading-relaxed text-gray-500 dark:text-gray-400">验证通过后，可在当前浏览器会话中访问站点。</p>
          <form className="mt-6" onSubmit={unlock}>
            <label htmlFor="site-access-password" className="sr-only">网站访问密码</label>
            <input id="site-access-password" type="password" className="w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-center text-sm outline-none transition-all focus:border-primary/40 focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-800 dark:text-white" placeholder="输入密码" value={password} onChange={event => setPassword(event.target.value)} autoFocus autoComplete="current-password" required />
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2.5 text-center text-xs text-red-600 dark:bg-red-900/20 dark:text-red-400">{error}</p>}
            <button type="submit" className="primary-button mt-4 w-full py-3" disabled={submitting}>{submitting ? '正在验证' : '进入网站'}{!submitting && <ArrowRight className="h-4 w-4" />}</button>
          </form>
        </motion.section>
      </main>
    );
  }

  return <AdminRouteContext.Provider value={adminRoute}>{children}</AdminRouteContext.Provider>;
};

export default AccessGate;
