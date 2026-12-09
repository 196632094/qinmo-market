import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Check, Clipboard, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import axios from 'axios';
import { getApiUrl } from '../utils/api';
import { SITE_NAME } from '../utils/siteBrand';
import AccessSecurityFields, { emptyAccessSecurity } from './AccessSecurityFields';

interface SetupWizardProps {
  onComplete: (token: string, route: string, siteAccessVersion: string) => void;
}

const INPUT_CLASS = 'w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-900 outline-none transition-all focus:border-primary/40 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-800 dark:text-white';

function createRecoveryCode() {
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{8}/g)?.join('-') || hex;
}

const SetupWizard: React.FC<SetupWizardProps> = ({ onComplete }) => {
  const [step, setStep] = useState(0);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState(createRecoveryCode);
  const [finished, setFinished] = useState<{ token: string; adminRoute: string; siteAccessVersion: string } | null>(null);
  const [security, setSecurity] = useState(emptyAccessSecurity);
  const [siteTitle, setSiteTitle] = useState('');
  const [showAdminLink, setShowAdminLink] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const nextStep = (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (username.trim().length < 2) return setError('用户名至少需要 2 个字符');
    if (password.length < 10) return setError('密码至少需要 10 个字符');
    if (password !== confirmPassword) return setError('两次输入的密码不一致');
    if (recoveryCode.length < 12) return setError('请重新生成安全码');
    setStep(2);
  };

  const submitSetup = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const response = await axios.post(`${getApiUrl()}/setup`, {
        username: username.trim(),
        password,
        confirmPassword,
        recoveryCode,
        security,
        siteTitle,
        showAdminLink,
      });
      setFinished(response.data);
      setPassword('');
      setConfirmPassword('');
      setSecurity(emptyAccessSecurity);
      setStep(3);
    } catch (err) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '初始化失败，请重试' : '初始化失败，请重试');
    } finally {
      setLoading(false);
    }
  };

  const copyRecoveryCode = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('复制失败，请手动选择并保存安全码');
    }
  };

  return (
    <main className="app-shell flex min-h-[100dvh] items-center justify-center px-4 py-8">
      <motion.section
        className="surface-panel w-full max-w-lg overflow-hidden p-6 sm:p-8"
        initial={{ opacity: 0, y: 20, filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        aria-labelledby="setup-title"
      >
        <div className="mb-7 flex items-center justify-between">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-white shadow-soft"><ShieldCheck className="h-6 w-6" /></div>
          <div className="flex items-center gap-2" aria-label={`初始化步骤 ${step + 1}，共 3 步`}>
            {[0, 1, 2].map(item => <span key={item} className={`h-1.5 rounded-full transition-all ${item === step ? 'w-7 bg-primary' : 'w-3 bg-gray-200 dark:bg-gray-700'}`} />)}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === 0 && (
            <motion.div key="welcome" initial={{ opacity: 0, x: 18, filter: 'blur(5px)' }} animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, x: -12, filter: 'blur(4px)' }} transition={{ duration: 0.18 }}>
              <p className="text-sm font-semibold text-primary">首次部署向导</p>
              <h1 id="setup-title" className="mt-2 text-3xl font-bold tracking-tight text-gray-900 dark:text-white">欢迎使用{SITE_NAME}</h1>
              <p className="mt-3 text-sm leading-relaxed text-gray-500 dark:text-gray-400">接下来会创建管理员账号和安全恢复码。整个过程在本地站点完成，不会上传到其他服务。</p>
              <div className="my-7 space-y-3">
                {[
                  ['设置管理员账号', '账号和密码仅保存在本站的加密配置中。'],
                  ['保存安全恢复码', '忘记密码时可以安全重置，请妥善保管。'],
                  ['设置入口和访问密码', '可在这里配置后台路径、访问密码和全局下载密码。']
                ].map(([title, description], index) => (
                  <div key={title} className="flex gap-3 rounded-2xl bg-gray-50 p-4 dark:bg-gray-800">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{index + 1}</span>
                    <div><h2 className="text-sm font-semibold text-gray-800 dark:text-gray-200">{title}</h2><p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{description}</p></div>
                  </div>
                ))}
              </div>
              <button type="button" className="primary-button w-full py-3" onClick={() => setStep(1)}>开始初始化 <ArrowRight className="h-4 w-4" /></button>
            </motion.div>
          )}

          {step === 1 && (
            <motion.form key="account" onSubmit={nextStep} initial={{ opacity: 0, x: 18, filter: 'blur(5px)' }} animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, x: -12, filter: 'blur(4px)' }} transition={{ duration: 0.18 }}>
              <h1 id="setup-title" className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">创建管理员账号</h1>
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">密码至少 10 位，建议同时包含字母、数字和符号。</p>
              <div className="mt-6 space-y-4">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">管理员用户名
                  <div className="relative mt-1.5"><UserRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><input className={`${INPUT_CLASS} pl-11`} value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" required minLength={2} maxLength={32} /></div>
                </label>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">登录密码
                  <input className={`${INPUT_CLASS} mt-1.5`} type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" required minLength={10} maxLength={128} />
                </label>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">确认登录密码
                  <input className={`${INPUT_CLASS} mt-1.5`} type="password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} autoComplete="new-password" required />
                </label>
                <div>
                  <div className="mb-1.5 flex items-center justify-between"><label htmlFor="setup-recovery-code" className="text-sm font-medium text-gray-700 dark:text-gray-300">安全恢复码</label><button type="button" className="flex items-center gap-1 text-xs font-medium text-primary hover:underline" onClick={() => setRecoveryCode(createRecoveryCode())}><RefreshCw className="h-3.5 w-3.5" />重新生成</button></div>
                  <textarea id="setup-recovery-code" className={`${INPUT_CLASS} resize-none break-all text-center font-mono text-xs leading-relaxed`} rows={3} value={recoveryCode} readOnly />
                </div>
              </div>
              {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">{error}</p>}
              <div className="mt-6 flex gap-3"><button type="button" className="rounded-xl border border-gray-200 px-4 py-3 text-sm font-medium text-gray-600 dark:border-gray-700 dark:text-gray-300" onClick={() => setStep(0)}>上一步</button><button type="submit" className="primary-button flex-1 py-3">下一步 <ArrowRight className="h-4 w-4" /></button></div>
            </motion.form>
          )}

          {step === 2 && (
            <form key="security" className="space-y-4" onSubmit={submitSetup}>
              <h1 id="setup-title" className="text-2xl font-bold">配置站点和访问安全</h1>
              <label className="block text-sm font-medium">站点名称
                <input className={`${INPUT_CLASS} mt-1.5`} maxLength={80} placeholder={SITE_NAME}
                  value={siteTitle} onChange={event => setSiteTitle(event.target.value)} />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={showAdminLink} onChange={event => setShowAdminLink(event.target.checked)} />
                在首页显示管理后台入口
              </label>
              <AccessSecurityFields draft={security} onChange={setSecurity} />
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              <div className="flex gap-3">
                <button type="button" disabled={loading} className="rounded-xl border border-gray-200 px-4 py-3 text-sm dark:border-gray-700" onClick={() => { setError(''); setStep(1); }}>上一步</button>
                <button type="submit" disabled={loading} className="primary-button flex-1 py-3">{loading ? '正在初始化' : '完成初始化'}</button>
              </div>
            </form>
          )}

          {step === 3 && finished && (
            <motion.div key="success" initial={{ opacity: 0, x: 18, filter: 'blur(5px)' }} animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }} transition={{ duration: 0.2 }}>
              <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary"><Check className="h-7 w-7" /></div>
              <h1 id="setup-title" className="text-center text-2xl font-bold tracking-tight text-gray-900 dark:text-white">站点初始化完成</h1>
              <p className="mt-2 text-center text-sm leading-relaxed text-gray-500 dark:text-gray-400">请立即保存下面的安全恢复码。忘记管理员密码时，需要用它验证身份。</p>
              <div className="my-6 rounded-2xl border border-primary/20 bg-primary/5 p-4">
                <code className="block select-all break-all text-center font-mono text-sm font-semibold leading-relaxed text-primary">{recoveryCode}</code>
                <button type="button" onClick={copyRecoveryCode} className="mx-auto mt-3 flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-medium text-primary shadow-sm transition-colors hover:bg-primary/10 dark:bg-gray-800"><Clipboard className="h-4 w-4" />{copied ? '已复制' : '复制安全码'}</button>
              </div>
              {error && <p role="alert" className="mb-4 text-sm text-red-500">{error}</p>}
              <p className="mb-4 text-center text-sm text-gray-500">后台入口 {finished.adminRoute}</p>
              <button type="button" className="primary-button w-full py-3" onClick={() => onComplete(finished.token, finished.adminRoute, finished.siteAccessVersion)}>我已保存，进入管理后台 <ArrowRight className="h-4 w-4" /></button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </main>
  );
};

export default SetupWizard;
