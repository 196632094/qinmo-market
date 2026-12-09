export interface AccessSecurityDraft {
  sitePasswordEnabled: boolean;
  sitePassword: string;
  sitePasswordConfirm: string;
  downloadPasswordEnabled: boolean;
  downloadPassword: string;
  downloadPasswordConfirm: string;
  adminRoute: string;
  adminRouteConfirm: string;
}

export const emptyAccessSecurity: AccessSecurityDraft = {
  sitePasswordEnabled: false, sitePassword: '', sitePasswordConfirm: '',
  downloadPasswordEnabled: false, downloadPassword: '', downloadPasswordConfirm: '',
  adminRoute: '/xun', adminRouteConfirm: '',
};

export const securityInputClass = 'mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm text-gray-900 outline-none focus:border-primary/40 focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-800 dark:text-white';

interface Props {
  draft: AccessSecurityDraft;
  onChange: (draft: AccessSecurityDraft) => void;
  saved?: { sitePasswordSet: boolean; downloadPasswordSet: boolean; adminRoute: string };
}

export default function AccessSecurityFields({ draft, onChange, saved }: Props) {
  const savedRoute = saved?.adminRoute || '/xun';

  return (
    <div className="space-y-4">
      {(['site', 'download'] as const).map(kind => {
        const enabled = `${kind}PasswordEnabled` as const;
        const password = `${kind}Password` as const;
        const confirm = `${kind}PasswordConfirm` as const;
        const alreadySet = saved?.[`${kind}PasswordSet`];
        const label = kind === 'site' ? '网站访问密码' : '全局下载密码';

        return (
          <fieldset key={kind} className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-700">
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" checked={draft[enabled]} onChange={event => {
                const checked = event.target.checked;
                onChange({ ...draft, [enabled]: checked, [password]: '', [confirm]: '' });
              }} />
              启用{label}
            </label>
            {kind === 'download' && <p className="text-sm text-gray-500">应用有独立密码时，下载时使用该应用的密码。</p>}
            {draft[enabled] && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">{label}
                  <input type="password" autoComplete="new-password" className={securityInputClass} minLength={8}
                    required={!alreadySet} placeholder={alreadySet ? '留空保留原密码' : '至少 8 个字符'}
                    value={draft[password]} onChange={event => onChange({ ...draft, [password]: event.target.value })} />
                </label>
                <label className="text-sm">确认{label}
                  <input type="password" autoComplete="new-password" className={securityInputClass}
                    required={Boolean(draft[password])} value={draft[confirm]}
                    onChange={event => onChange({ ...draft, [confirm]: event.target.value })} />
                </label>
              </div>
            )}
          </fieldset>
        );
      })}
      <fieldset className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-700">
        <label className="block text-sm font-medium">后台访问路径
          <input type="text" autoComplete="off" spellCheck={false} className={securityInputClass} required
            value={draft.adminRoute} onChange={event => onChange({ ...draft, adminRoute: event.target.value })} />
        </label>
        {draft.adminRoute !== savedRoute && (
          <label className="block text-sm font-medium">确认后台访问路径
            <input type="text" autoComplete="off" spellCheck={false} className={securityInputClass} required
              value={draft.adminRouteConfirm} onChange={event => onChange({ ...draft, adminRouteConfirm: event.target.value })} />
          </label>
        )}
        <p className="text-xs text-gray-500">路径由 2–48 位小写字母、数字、短横线或下划线组成，例如 /manage-store。</p>
      </fieldset>
    </div>
  );
}
