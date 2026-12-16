import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Moon, Palette, Sun, X } from 'lucide-react';
import { THEME_OPTIONS, useTheme } from '../context/ThemeContext';
import { normalizeHex } from '../utils/themeColor';

interface ThemeSwitcherProps {
  variant?: 'icon' | 'inline';
  className?: string;
}

const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ variant = 'icon', className = '' }) => {
  const { theme, setTheme, customColor, setCustomColor, isDark, toggleDark } = useTheme();
  const [open, setOpen] = useState(false);
  const [hexInput, setHexInput] = useState(customColor || '#2563eb');
  const titleId = useId();
  const currentTheme = THEME_OPTIONS.find(item => item.id === theme) || THEME_OPTIONS[0];

  useEffect(() => {
    if (customColor) setHexInput(customColor);
  }, [customColor]);

  // 只有输成合法颜色才生效，边打字边预览
  const applyHex = (value: string) => {
    setHexInput(value);
    const normalized = normalizeHex(value);
    if (normalized) setCustomColor(normalized);
  };

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <>
      {variant === 'icon' ? (
        <button
          type="button"
          className={`icon-button ${className}`}
          onClick={() => setOpen(true)}
          aria-label="更换界面主题"
          aria-haspopup="dialog"
          title="更换界面主题"
        >
          <Palette className="h-5 w-5" />
        </button>
      ) : (
        <motion.button
          type="button"
          whileHover={{ x: 3 }}
          whileTap={{ scale: 0.98 }}
          className={`flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-left text-gray-600 transition-colors hover:bg-gray-50 hover:text-primary dark:text-gray-400 dark:hover:bg-gray-700/60 dark:hover:text-primary-400 ${className}`}
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
        >
          <Palette className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">主题外观</span>
            <span className="block truncate text-xs text-gray-400">{currentTheme.name}</span>
          </span>
        </motion.button>
      )}

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              className="fixed inset-0 z-[1200] flex items-end justify-center bg-gray-950/45 p-0 backdrop-blur-sm sm:items-center sm:p-6"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            >
              <motion.section
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-[28px] border border-gray-100 bg-white p-5 shadow-lift dark:border-gray-700 dark:bg-gray-900 sm:rounded-[28px] sm:p-7"
                initial={{ opacity: 0, y: 42, scale: 0.96, filter: 'blur(10px)' }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: 28, scale: 0.97, filter: 'blur(7px)' }}
                transition={{ type: 'spring', stiffness: 320, damping: 23, mass: 0.9 }}
                onClick={event => event.stopPropagation()}
              >
                <div className="mb-6 flex items-start justify-between gap-4">
                  <div>
                    <h2 id={titleId} className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">选择界面主题</h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-gray-500 dark:text-gray-400">点击即可实时预览，电脑和手机都会保存这套外观。</p>
                  </div>
                  <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="关闭主题选择">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  {THEME_OPTIONS.map(option => {
                    const selected = option.id === theme;
                    return (
                      <motion.button
                        type="button"
                        key={option.id}
                        whileHover={{ y: -4 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setTheme(option.id)}
                        aria-pressed={selected}
                        className={`relative rounded-[20px] border p-3.5 text-left transition-colors ${selected ? 'border-primary bg-primary/5 ring-4 ring-primary/10' : 'border-gray-200 bg-white hover:border-primary/30 dark:border-gray-700 dark:bg-gray-800'}`}
                      >
                        <div className="rounded-2xl border border-gray-100 p-3" style={{ backgroundColor: option.background }}>
                          <div className="mb-3 flex items-center gap-2">
                            <span className="h-5 w-5 rounded-lg" style={{ backgroundColor: option.accent }} />
                            <span className="h-2 w-20 rounded-full bg-gray-300/80" />
                            <span className="ml-auto h-2 w-6 rounded-full bg-gray-200" />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="h-14 rounded-xl border border-gray-100 p-2" style={{ backgroundColor: option.surface }}>
                              <span className="block h-2 w-2/3 rounded-full bg-gray-300" />
                              <span className="mt-2 block h-4 rounded-md" style={{ backgroundColor: option.accent, opacity: 0.16 }} />
                            </div>
                            <div className="h-14 rounded-xl border border-gray-100 p-2" style={{ backgroundColor: option.surface }}>
                              <span className="block h-2 w-1/2 rounded-full bg-gray-300" />
                              <span className="mt-2 block h-4 rounded-md bg-gray-200/80" />
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <h3 className="font-bold text-gray-900 dark:text-white">{option.name}</h3>
                            <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">{option.description}</p>
                          </div>
                          {selected && (
                            <motion.span layoutId="selected-theme-check" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-white">
                              <Check className="h-3.5 w-3.5" />
                            </motion.span>
                          )}
                        </div>
                      </motion.button>
                    );
                  })}
                </div>

                <div className="mt-6 border-t border-gray-100 pt-5 dark:border-gray-700">
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white">自定义主题色</h3>
                  <p className="mt-1 text-xs leading-relaxed text-gray-500 dark:text-gray-400">任何颜色都可以，选中立即生效并保存在本机；点回上面的预设主题会恢复它自带的主色。</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <input
                      type="color"
                      value={customColor || '#2563eb'}
                      onChange={event => setCustomColor(event.target.value)}
                      aria-label="选择主题色"
                      className="h-10 w-14 cursor-pointer rounded-lg border border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-800"
                    />
                    <input
                      type="text"
                      value={hexInput}
                      onChange={event => applyHex(event.target.value)}
                      placeholder="#2563eb"
                      aria-label="主题色十六进制值"
                      className="w-32 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none transition-all focus:border-primary/40 focus:bg-white focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    />
                    {customColor && (
                      <button
                        type="button"
                        onClick={() => setCustomColor(null)}
                        className="rounded-xl border border-gray-200 px-3 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-6 flex flex-col gap-3 border-t border-gray-100 pt-5 dark:border-gray-700 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={toggleDark}
                    className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 sm:min-w-52"
                    aria-pressed={isDark}
                  >
                    <span className="flex items-center gap-2">{isDark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />} {isDark ? '深色模式' : '浅色模式'}</span>
                    <span className={`relative h-6 w-11 rounded-full transition-colors ${isDark ? 'bg-primary' : 'bg-gray-200 dark:bg-gray-700'}`}>
                      <motion.span className="absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm" animate={{ left: isDark ? 24 : 4 }} transition={{ type: 'spring', stiffness: 450, damping: 28 }} />
                    </span>
                  </button>
                  <button type="button" className="primary-button px-6 py-3" onClick={() => setOpen(false)}>完成</button>
                </div>
              </motion.section>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};

export default ThemeSwitcher;
