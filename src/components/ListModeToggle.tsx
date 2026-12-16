import React from 'react';
import type { ListMode } from '../utils/listMode';

interface ListModeToggleProps {
  mode: ListMode;
  onChange: (mode: ListMode) => void;
}

// 紧凑分段控件：宽度只包住两个选项的文字，不再在窄屏下被拉伸成整行
const ListModeToggle: React.FC<ListModeToggleProps> = ({ mode, onChange }) => (
  <div className="inline-flex w-fit shrink-0 self-start rounded-xl bg-gray-100 p-1 dark:bg-gray-700" role="group" aria-label="列表加载方式">
    <button
      type="button"
      onClick={() => onChange('page')}
      aria-pressed={mode === 'page'}
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium leading-none transition-all ${mode === 'page' ? 'bg-white text-primary shadow-sm dark:bg-gray-600 dark:text-white' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
    >
      分页
    </button>
    <button
      type="button"
      onClick={() => onChange('scroll')}
      aria-pressed={mode === 'scroll'}
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium leading-none transition-all ${mode === 'scroll' ? 'bg-white text-primary shadow-sm dark:bg-gray-600 dark:text-white' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
    >
      滚动加载
    </button>
  </div>
);

export default ListModeToggle;
