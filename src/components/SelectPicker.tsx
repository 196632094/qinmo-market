import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectPickerProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  menuClassName?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  minMenuWidth?: number;
}

// 统一的站内下拉选择器：不用浏览器原生 select，弹层与分类树下拉保持同一套样式和动效
const SelectPicker: React.FC<SelectPickerProps> = ({
  options,
  value,
  onChange,
  className = '',
  menuClassName = '',
  ariaLabel,
  placeholder = '请选择',
  disabled = false,
  autoFocus = false,
  minMenuWidth = 160,
}) => {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    if (disabled) return;
    const element = triggerRef.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const width = Math.min(Math.max(box.width, minMenuWidth), window.innerWidth - 16);
    const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - box.bottom;
    setPosition(spaceBelow < 260 && box.top > spaceBelow
      ? { bottom: window.innerHeight - box.top + 6, left, width }
      : { top: box.bottom + 6, left, width });
    setOpen(previous => !previous);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // 只有菜单外部的滚动才收起；菜单内部滚动（选项多时）不能把弹层关掉
    const onScroll = (event: Event) => {
      const menu = menuRef.current;
      const target = event.target;
      if (menu && target instanceof Node && (target === menu || menu.contains(target))) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = options.find(option => option.value === value);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`flex items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${selected ? '' : 'text-gray-400 dark:text-gray-500'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && position && (
            <>
              <div className="fixed inset-0 z-[1250]" onClick={() => setOpen(false)} aria-hidden="true" />
              <motion.div
                ref={menuRef}
                role="listbox"
                aria-label={ariaLabel}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                style={{ top: position.top, bottom: position.bottom, left: position.left, width: position.width }}
                className={`fixed z-[1251] max-h-72 origin-top overflow-y-auto rounded-2xl border border-gray-100 bg-white p-1.5 shadow-lift dark:border-gray-700 dark:bg-gray-800 ${menuClassName}`}
              >
                {options.map(option => {
                  const active = option.value === value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChange(option.value);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors ${active ? 'bg-primary/10 font-semibold text-primary' : 'text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700/60'}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      {active && <Check className="h-4 w-4 shrink-0" />}
                    </button>
                  );
                })}
              </motion.div>
            </>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};

export default SelectPicker;
