import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { motion } from 'framer-motion';
import { securityInputClass } from '../../../components/AccessSecurityFields';
import { getApiUrl } from '../../../utils/api';
import { useAdmin } from '../context/AdminContext';
import SelectPicker from '../../../components/SelectPicker';

export interface DownloadPasswordSelection {
  ids: number[];
  label: string;
  action: 'set' | 'remove';
}

export default function DownloadPasswordForm({ selection, onClose }: {
  selection: DownloadPasswordSelection;
  onClose: () => void;
}) {
  const { getAuthHeader, fetchApps } = useAdmin();
  const [action, setAction] = useState(selection.action);
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, saving]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await axios.put(`${getApiUrl()}/xun/apps/download-password`, {
        appIds: selection.ids, action, password, passwordConfirm, currentPassword, confirmRemove,
      }, getAuthHeader());
      fetchApps();
      onClose();
    } catch (err) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || '更新下载密码失败' : '更新下载密码失败');
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4"
      onClick={() => { if (!saving) onClose(); }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-password-title"
        initial={{ scale: 0.94, opacity: 0, y: 16 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.96, opacity: 0, y: 12 }}
        transition={{ type: 'spring', duration: 0.42, bounce: 0.25 }}
        className="surface-panel max-h-[90dvh] w-full max-w-md overflow-y-auto p-5 text-gray-900 dark:text-white"
        onClick={event => event.stopPropagation()}
      >
      <form className="space-y-4" onSubmit={submit}>
        <h2 id="app-password-title" className="text-xl font-bold">应用下载密码</h2>
        <p className="text-sm text-gray-500">{selection.label}</p>
        <div className="block text-sm">操作
          <SelectPicker
            ariaLabel="操作类型"
            autoFocus
            className={securityInputClass}
            value={action}
            onChange={value => {
              setAction(value === 'remove' ? 'remove' : 'set');
              setConfirmRemove(false);
            }}
            options={[
              { value: 'set', label: '设置独立密码' },
              { value: 'remove', label: '取消独立密码' },
            ]}
          />
        </div>
        {action === 'set' ? (
          <>
            <label className="block text-sm">独立下载密码
              <input className={securityInputClass} type="password" autoComplete="new-password" required minLength={4}
                value={password} onChange={event => setPassword(event.target.value)} />
            </label>
            <label className="block text-sm">确认独立下载密码
              <input className={securityInputClass} type="password" autoComplete="new-password" required
                value={passwordConfirm} onChange={event => setPasswordConfirm(event.target.value)} />
            </label>
          </>
        ) : (
          <label className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" required checked={confirmRemove} onChange={event => setConfirmRemove(event.target.checked)} />
            确认取消独立密码，应用将按全局下载设置处理。
          </label>
        )}
        <label className="block text-sm">当前管理员密码
          <input className={securityInputClass} type="password" autoComplete="current-password" required
            value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-3">
          <motion.button type="button" whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.94 }}
            className="rounded-xl px-4 py-2 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700" disabled={saving} onClick={onClose}>关闭</motion.button>
          <motion.button type="submit" whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.94 }}
            className="primary-button" disabled={saving}>{saving ? '正在保存' : '确认修改'}</motion.button>
        </div>
      </form>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
