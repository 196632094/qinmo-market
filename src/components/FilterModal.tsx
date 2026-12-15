import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { motion, AnimatePresence } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { Category } from '../types';
import { getApiUrl } from '../utils/api';
import { PLATFORM_FILTERS } from '../utils/platforms';
import { useCatalogFilter } from '../context/CatalogFilterContext';
import CategoryTree from './CategoryTree';

const API_URL = getApiUrl();
const easeOut = [0.22, 1, 0.36, 1] as const;
const SORT_OPTIONS = [
  { value: '', label: '默认推荐' },
  { value: 'newest', label: '最新更新' },
  { value: 'downloads', label: '下载最多' },
  { value: 'rating', label: '评分最高' },
];

interface FilterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

// 筛选弹窗：分类、系统、排序，选中立即生效，底部按钮实时显示能筛出多少个应用
const FilterModal: React.FC<FilterModalProps> = ({ isOpen, onClose }) => {
  const { filter, setFilter, resetFilter, isFiltered } = useCatalogFilter();
  const [categories, setCategories] = useState<Category[]>([]);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    axios.get(`${API_URL}/categories`)
      .then(res => { if (active) setCategories(res.data); })
      .catch(() => { if (active) setCategories([]); });
    return () => { active = false; };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const params: Record<string, string> = {};
    if (filter.category !== '全部') params.category = filter.category;
    if (filter.platform !== '全部') params.platform = filter.platform;
    if (filter.sort) params.sort = filter.sort;
    const timer = window.setTimeout(() => {
      axios.get(`${API_URL}/apps`, { params })
        .then(res => { if (active) setCount(Array.isArray(res.data) ? res.data.length : 0); })
        .catch(() => { if (active) setCount(null); });
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [isOpen, filter.category, filter.platform, filter.sort]);

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-end justify-center bg-black/30 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="筛选"
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.3, ease: easeOut }}
            className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl dark:bg-gray-800 sm:rounded-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-gray-100 px-5 py-4 dark:border-gray-700">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">筛选</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={resetFilter}
                  disabled={!isFiltered}
                  className="flex items-center gap-1 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100 hover:text-primary disabled:opacity-40 dark:text-gray-400 dark:hover:bg-gray-700"
                >
                  <RotateCcw className="h-4 w-4" /> 重置
                </button>
                <motion.button whileTap={{ scale: 0.9 }} onClick={onClose} className="rounded-full p-2 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="关闭">
                  <X className="h-5 w-5 text-gray-500" />
                </motion.button>
              </div>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
              <section>
                <h3 className="mb-2 text-sm font-bold text-gray-900 dark:text-white">分类</h3>
                <div className="max-h-52 overflow-y-auto pr-1">
                  <CategoryTree
                    categories={categories}
                    value={filter.category}
                    onChange={name => setFilter({ category: name })}
                    includeAll
                  />
                </div>
              </section>

              <section>
                <h3 className="mb-2 text-sm font-bold text-gray-900 dark:text-white">系统</h3>
                <div className="flex flex-wrap gap-2">
                  {PLATFORM_FILTERS.map(option => {
                    const selected = filter.platform === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setFilter({ platform: option.value })}
                        aria-pressed={selected}
                        className={`relative isolate rounded-full px-4 py-2 text-sm font-medium transition-colors ${selected ? 'text-white' : 'bg-gray-100 text-gray-600 hover:text-primary dark:bg-gray-700 dark:text-gray-300'}`}
                      >
                        {selected && <motion.span layoutId="filter-modal-platform" className="absolute inset-0 -z-10 rounded-full bg-primary shadow-soft" transition={{ type: 'spring', stiffness: 380, damping: 28 }} />}
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <h3 className="mb-2 text-sm font-bold text-gray-900 dark:text-white">排序</h3>
                <div className="flex flex-wrap gap-2">
                  {SORT_OPTIONS.map(option => {
                    const selected = filter.sort === option.value;
                    return (
                      <button
                        key={option.value || 'default'}
                        type="button"
                        onClick={() => setFilter({ sort: option.value })}
                        aria-pressed={selected}
                        className={`relative isolate rounded-full px-4 py-2 text-sm font-medium transition-colors ${selected ? 'text-white' : 'bg-gray-100 text-gray-600 hover:text-primary dark:bg-gray-700 dark:text-gray-300'}`}
                      >
                        {selected && <motion.span layoutId="filter-modal-sort" className="absolute inset-0 -z-10 rounded-full bg-primary shadow-soft" transition={{ type: 'spring', stiffness: 380, damping: 28 }} />}
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>

            <div className="shrink-0 border-t border-gray-100 px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 dark:border-gray-700">
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={onClose}
                className="w-full rounded-2xl bg-primary py-3 text-sm font-bold text-white shadow-lg shadow-primary/30 transition-colors hover:bg-primary/90"
              >
                {count === null ? '查看结果' : `查看 ${count} 个结果`}
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default FilterModal;
