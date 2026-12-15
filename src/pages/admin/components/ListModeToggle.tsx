import React from 'react';
import type { ListMode } from '../../../utils/listMode';

interface ListModeToggleProps {
  mode: ListMode;
  onChange: (mode: ListMode) => void;
}

const ListModeToggle: React.FC<ListModeToggleProps> = ({ mode, onChange }) => (
  <div className="flex shrink-0 rounded-xl bg-gray-100 p-0.5 dark:bg-gray-700" role="group" aria-label="列表加载方式">
    <button
      type="button"
      onClick={() => onChange('page')}
      aria-pressed={mode === 'page'}
      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${mode === 'page' ? 'bg-white text-primary shadow dark:bg-gray-600' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
    >
      分页
    </button>
    <button
      type="button"
      onClick={() => onChange('scroll')}
      aria-pressed={mode === 'scroll'}
      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${mode === 'scroll' ? 'bg-white text-primary shadow dark:bg-gray-600' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
    >
      滚动加载
    </button>
  </div>
);

export default ListModeToggle;
