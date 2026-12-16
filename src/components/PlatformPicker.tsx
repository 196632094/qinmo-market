import React from 'react';
import type { Platform } from '../types';
import { PLATFORM_OPTIONS, platformIcon } from '../utils/platforms';

interface PlatformPickerProps {
  value?: Platform;
  onChange: (value: Platform) => void;
  className?: string;
  ariaLabel?: string;
}

// 选中项的高亮色：安卓绿、Windows/PC 蓝、苹果系偏灰蓝、Linux 琥珀
const ACCENTS: Record<Platform, string> = {
  Android: 'text-green-600 dark:text-green-400',
  iOS: 'text-sky-600 dark:text-sky-400',
  Windows: 'text-blue-600 dark:text-blue-400',
  macOS: 'text-slate-700 dark:text-slate-200',
  Linux: 'text-amber-600 dark:text-amber-400',
  PC: 'text-blue-600 dark:text-blue-400',
  fnOS: 'text-cyan-600 dark:text-cyan-400',
};

// 分段选择：每个系统一个带图标的按钮，选中的那块浮起来，和原来的 Android / PC 切换同一个样式
// 三列两行、紧凑字号，窄的半列也放得下；传 h-full 可以和旁边的控件等高
const PlatformPicker: React.FC<PlatformPickerProps> = ({ value = 'Android', onChange, className = '', ariaLabel = '平台' }) => (
  <div
    role="radiogroup"
    aria-label={ariaLabel}
    className={`grid grid-cols-3 gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1 dark:border-gray-600 dark:bg-gray-700 ${className}`}
  >
    {PLATFORM_OPTIONS.map(option => {
      const Icon = platformIcon(option.value);
      const selected = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={selected}
          aria-label={option.label}
          title={option.label}
          onClick={() => onChange(option.value)}
          className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 py-1.5 text-xs font-medium transition-all ${selected ? `bg-white shadow-sm dark:bg-gray-600 ${ACCENTS[option.value]}` : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <span>{option.tiny}</span>
        </button>
      );
    })}
  </div>
);

export default PlatformPicker;
