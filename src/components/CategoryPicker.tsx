import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import type { Category } from '../types';
import CategoryTree from './CategoryTree';

interface CategoryPickerProps {
  categories: Category[];
  value: string;
  onChange: (name: string) => void;
  className?: string;
  ariaLabel?: string;
}

// 分类下拉：弹层里是一棵默认收起的分类树，选中后自动收起弹层
const CategoryPicker: React.FC<CategoryPickerProps> = ({ categories, value, onChange, className = '', ariaLabel = '分类' }) => {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const toggle = () => {
    const element = triggerRef.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const spaceBelow = window.innerHeight - box.bottom;
    setPosition(spaceBelow < 300
      ? { bottom: window.innerHeight - box.top + 6, left: box.left, width: box.width }
      : { top: box.bottom + 6, left: box.left, width: box.width });
    setOpen(current => !current);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`flex items-center gap-2 ${className}`}
      >
        <span className="flex-1 truncate text-left">{value || '请选择分类'}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && position && (
            <>
              <div className="fixed inset-0 z-[120]" onClick={() => setOpen(false)} aria-hidden="true" />
              <motion.div
                role="listbox"
                aria-label={ariaLabel}
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                style={{ top: position.top, bottom: position.bottom, left: position.left, minWidth: Math.max(position.width, 240) }}
                className="fixed z-[121] max-h-72 origin-top overflow-y-auto rounded-2xl border border-gray-100 bg-white p-1.5 shadow-lift dark:border-gray-700 dark:bg-gray-800"
              >
                <CategoryTree
                  categories={categories}
                  value={value}
                  onChange={name => {
                    onChange(name);
                    setOpen(false);
                  }}
                />
              </motion.div>
            </>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};

export default CategoryPicker;
