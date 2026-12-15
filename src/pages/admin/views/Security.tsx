import { useEffect, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { motion } from 'framer-motion';
import axios from 'axios';
import AccessSecurityFields, { emptyAccessSecurity, securityInputClass } from '../../../components/AccessSecurityFields';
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

export default function Security() {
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
