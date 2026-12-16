import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, Save, ShieldAlert, ShieldCheck } from 'lucide-react';
import { motion } from 'framer-motion';
import axios from 'axios';
import AccessSecurityFields, { emptyAccessSecurity, securityInputClass } from '../../../components/AccessSecurityFields';
import LoginFailureLog from '../components/LoginFailureLog';
import { appPath, getApiUrl } from '../../../utils/api';
import { useAdmin } from '../context/AdminContext';

interface SavedSecurity {
  adminRoute: string;
  sitePasswordEnabled: boolean;
  sitePasswordSet: boolean;
  downloadPasswordEnabled: boolean;
  downloadPasswordSet: boolean;
  siteAccessVersion: string;
}

type Tab = 'config' | 'log';

const TABS: { value: Tab; label: string; icon: typeof ShieldCheck }[] = [
  { value: 'config', label: '访问安全', icon: ShieldCheck },
  { value: 'log', label: '登录失败日志', icon: ShieldAlert },
];

function SecurityConfig() {
  const { getAuthHeader } = useAdmin();
  const [draft, setDraft] = useState(emptyAccessSecurity);
  const [saved, setSaved] = useState<SavedSecurity | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function loadDraft(data: SavedSecurity) {
    setSaved(data);
    setDraft({
      ...emptyAccessSecurity,
      adminRoute: data.adminRoute,
      sitePasswordEnabled: data.sitePasswordEnabled,
      downloadPasswordEnabled: data.downloadPasswordEnabled,
    });
  }

  useEffect(() => {
    axios.get<SavedSecurity>(`${getApiUrl()}/xun/security`, getAuthHeader())
      .then(({ data }) => loadDraft({ ...data, adminRoute: data.adminRoute || '/xun' }))
      .catch(() => setError('安全设置加载失败，请刷新重试'));
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !saved) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const { data } = await axios.put<SavedSecurity>(`${getApiUrl()}/xun/security/configuration`, {
        ...draft, currentPassword,
      }, getAuthHeader());
      try { sessionStorage.setItem('site-access-unlocked', data.siteAccessVersion); } catch { /* The visitor prompt remains available. */ }
      if (data.adminRoute !== saved.adminRoute) {
        window.location.replace(appPath(data.adminRoute));
        return;
      }
      loadDraft(data);
      setCurrentPassword('');
      setMessage('安全设置已保存');
    } catch (err) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '保存失败' : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  if (!saved) {
    return (
      <div className="surface-panel mx-auto flex min-h-[420px] max-w-3xl items-center justify-center p-5 sm:p-6" role={error ? 'alert' : 'status'}>
        {error || <div className="h-9 w-9 animate-spin rounded-full border-2 border-primary/20 border-t-primary" aria-label="正在加载安全设置" />}
      </div>
    );
  }

  return (
    <motion.form initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: 'easeOut' }}
      className="surface-panel mx-auto max-w-3xl space-y-5 p-5 sm:p-6" onSubmit={save}>
      <h2 className="text-xl font-bold">访问安全</h2>
      <AccessSecurityFields draft={draft} onChange={setDraft} saved={saved} />
      <label className="block text-sm font-medium">当前管理员密码
        <input type="password" autoComplete="current-password" className={securityInputClass} required
          value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {message && <p role="status" className="text-sm text-green-700 dark:text-green-400">{message}</p>}
      <button type="submit" className="primary-button" disabled={saving}>
        <Save className="h-4 w-4" />{saving ? '正在核验并保存' : '保存安全设置'}
      </button>
    </motion.form>
  );
}

export default function Security() {
  const [tab, setTab] = useState<Tab>('config');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white sm:text-2xl">
            <KeyRound className="h-5 w-5 text-primary" />安全中心
          </h1>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">管理站点访问密码、后台入口，并审计所有登录失败尝试。</p>
        </div>
      </div>

      <div className="inline-flex flex-wrap gap-1 rounded-xl border border-gray-100 bg-white p-1 shadow-soft dark:border-gray-700 dark:bg-gray-800">
        {TABS.map(item => {
          const Icon = item.icon;
          return (
            <button key={item.value} type="button" onClick={() => setTab(item.value)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition ${tab === item.value
                ? 'bg-primary text-white shadow-soft'
                : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700'}`}>
              <Icon className="h-4 w-4" />{item.label}
            </button>
          );
        })}
      </div>

      <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
        {tab === 'config' ? <SecurityConfig /> : <LoginFailureLog />}
      </motion.div>
    </div>
  );
}
