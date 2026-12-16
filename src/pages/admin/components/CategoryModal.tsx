import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Category } from '../../../types';
import { X } from 'lucide-react';
import axios from 'axios';
import { useAdmin } from '../context/AdminContext';
import { getApiUrl } from '../../../utils/api';
import { buildCategoryTree, CategoryNode, flattenCategoryTree } from '../../../utils/categories';
import { motion, AnimatePresence } from 'framer-motion';
import CategoryPicker from '../../../components/CategoryPicker';

interface CategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialData: Category | null;
  defaultParentId?: number | null;
}

const API_URL = getApiUrl();

const CategoryModal: React.FC<CategoryModalProps> = ({ isOpen, onClose, initialData, defaultParentId }) => {
  const { getAuthHeader, fetchCategories, categories } = useAdmin();
  const [name, setName] = useState('');
  const [sort, setSort] = useState(0);
  const [parentId, setParentId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 可选的上级分类：排除自己和自己的后代，并且只允许到二级（三级分类不能再有下级）
  const parentOptions = useMemo(() => {
    const flat = flattenCategoryTree(buildCategoryTree(categories));
    if (!initialData) return flat.filter(category => category.depth < 2);
    const blocked = new Set<string>();
    const collect = (nodes: CategoryNode[]) => nodes.forEach(node => {
      blocked.add(String(node.id));
      collect(node.children);
    });
    const self = flat.find(category => String(category.id) === String(initialData.id));
    if (self) collect([self]);
    return flat.filter(category => category.depth < 2 && !blocked.has(String(category.id)));
  }, [categories, initialData]);

  useEffect(() => {
    if (initialData) {
      setName(initialData.name);
      setSort(initialData.sort || 0);
      setParentId(initialData.parentId ?? null);
    } else {
      setName('');
      setSort(0);
      setParentId(defaultParentId ?? null);
    }
  }, [initialData, isOpen, defaultParentId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      if (initialData) {
        await axios.put(`${API_URL}/categories/${initialData.id}`, { name, sort, parentId }, getAuthHeader());
      } else {
        await axios.post(`${API_URL}/categories`, { name, sort, parentId }, getAuthHeader());
      }
      await fetchCategories();
      onClose();
    } catch (error) {
      console.error('Failed to save category:', error);
      alert(axios.isAxiosError(error) ? error.response?.data?.message || '保存失败，请重试' : '保存失败，请重试');
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 backdrop-blur-sm p-4"
        >
          <motion.div 
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            transition={{ type: "spring", duration: 0.5, bounce: 0.3 }}
            className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-md max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center shrink-0">
              <h2 className="text-xl font-bold text-gray-800 dark:text-white">
                {initialData ? '编辑分类' : '添加分类'}
              </h2>
              <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-colors">
                <X className="w-5 h-5 text-gray-500" />
              </motion.button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6">
              <form id="categoryForm" onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">分类名称</label>
                  <input 
                    required
                    type="text" 
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                    placeholder="例如：游戏、工具"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">上级分类</label>
                  <CategoryPicker
                    ariaLabel="上级分类"
                    valueField="id"
                    value={parentId === null || parentId === undefined ? '' : String(parentId)}
                    onChange={value => setParentId(value === '' ? null : Number(value))}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-2 text-sm text-gray-800 transition-colors focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    categories={parentOptions}
                    leadingOptions={[{ value: '', label: '无（顶级分类）' }]}
                  />
                  <p className="mt-1 text-xs text-gray-500">最多支持三级分类，例如：操作系统 → Windows / 苹果 / 安卓</p>
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">排序权重 (越大越靠前)</label>
                  <input 
                    type="number" 
                    value={sort}
                    onChange={e => setSort(parseInt(e.target.value) || 0)}
                    className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                  />
                </div>
              </form>
            </div>

            <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-800/50 shrink-0">
              <div className="flex gap-3 w-full">
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="button" 
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium transition-colors disabled:opacity-50"
                >
                  取消
                </motion.button>
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="submit" 
                  form="categoryForm"
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 rounded-xl bg-primary text-white font-medium hover:bg-primary/90 transition-colors shadow-lg shadow-primary/30 disabled:opacity-50"
                >
                  {isSubmitting ? '保存中...' : '保存'}
                </motion.button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default CategoryModal;
