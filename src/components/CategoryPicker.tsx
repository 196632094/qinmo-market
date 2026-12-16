import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import type { Category } from '../types';
import CategoryTree from './CategoryTree';

interface CategoryPickerProps {
  categories: Category[];
  value: string;
  onChange: (value: string) => void;
  /** 选项值的取值字段：默认分类名；按分类 id 绑定时传 'id'（如选择上级分类） */
  valueField?: 'name' | 'id';
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
  leadingOptions?: { value: string; label: string }[];
  minMenuWidth?: number;
}

// 分类下拉：弹层里是一棵默认收起的分类树，选中后自动收起弹层
const CategoryPicker: React.FC<CategoryPickerProps> = ({
  categories,
  value,
  onChange,
  valueField = 'name',
  className = '',
  ariaLabel = '分类',
  placeholder = '请选择分类',
  leadingOptions = [],
  minMenuWidth = 240,
}) => {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // 触发的文字：优先用首项选项（如「全部分类 / 无（顶级分类）」），否则显示当前分类名
  const leading = leadingOptions.find(option => option.value === value);
  const selectedCategory = valueField === 'id'
    ? categories.find(category => String(category.id) === value)
    : undefined;
  const label = leading ? leading.label : (valueField === 'id' ? selectedCategory?.name || value : value);

  const toggle = () => {
    const element = triggerRef.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const width = Math.min(Math.max(box.width, minMenuWidth), window.innerWidth - 16);
    const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - box.bottom;
    setPosition(spaceBelow < 300
      ? { bottom: window.innerHeight - box.top + 6, left, width }
      : { top: box.bottom + 6, left, width });
    setOpen(current => !current);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // 分类树较长、弹层内部可滚动，内部滚动时不能收起
    const onScroll = (event: Event) => {
      const menu = menuRef.current;
      const target = event.target;
      if (menu && target instanceof Node && (target === menu || menu.contains(target))) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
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
        <span className={`min-w-0 flex-1 truncate text-left ${label ? '' : 'text-gray-400 dark:text-gray-500'}`}>{label || placeholder}</span>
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
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                style={{ top: position.top, bottom: position.bottom, left: position.left, width: position.width }}
                className="fixed z-[1251] max-h-72 origin-top overflow-y-auto rounded-2xl border border-gray-100 bg-white p-1.5 shadow-lift dark:border-gray-700 dark:bg-gray-800"
              >
                <CategoryTree
                  categories={categories}
                  value={value}
                  valueField={valueField}
                  leadingOptions={leadingOptions}
                  onChange={selected => {
                    onChange(selected);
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
