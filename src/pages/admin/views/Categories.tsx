import React, { useState, useMemo } from 'react';
import { useAdmin } from '../context/AdminContext';
import { Category } from '../../../types';
import { Plus, Edit, Trash2, Search, ChevronDown } from 'lucide-react';
import CategoryModal from '../components/CategoryModal';
import ListModeToggle from '../../../components/ListModeToggle';
import { motion } from 'framer-motion';
import Pagination from '../../../components/Pagination';
import { buildCategoryTree, flattenCategoryTree, type CategoryNode } from '../../../utils/categories';
import { useInfiniteScroll, useListMode } from '../../../utils/listMode';

const easeOut = [0.22, 1, 0.36, 1] as const;

const Categories: React.FC = () => {
  const { categories, deleteCategory } = useAdmin();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [parentForNew, setParentForNew] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [listMode, setListMode] = useListMode('xun_categories_list_mode');
  // 子分类默认收起，只有点箭头才展开
  const [expandedIds, setExpandedIds] = useState<string[]>([]);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  };

  // 没搜索时按展开状态列出；搜索时把整棵树展开找
  const visibleCategories = useMemo(() => {
    const tree = buildCategoryTree(categories);
    if (search.trim()) return flattenCategoryTree(tree);
    const flat: CategoryNode[] = [];
    const walk = (nodes: CategoryNode[]) => nodes.forEach(node => {
      flat.push(node);
      if (node.children.length && expandedIds.includes(String(node.id))) walk(node.children);
    });
    walk(tree);
    return flat;
  }, [categories, expandedIds, search]);

  const filteredCategories = useMemo(() => {
    return visibleCategories.filter(c => 
      c.name.toLowerCase().includes(search.toLowerCase())
    );
  }, [visibleCategories, search]);

  const totalPages = Math.ceil(filteredCategories.length / itemsPerPage);

  // Auto-correct page if out of bounds
  React.useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const paginatedCategories = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredCategories.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredCategories, currentPage]);

  const { visible, sentinel, hasMore } = useInfiniteScroll(filteredCategories.length, listMode === 'scroll', search);
  const displayedCategories = listMode === 'scroll' ? filteredCategories.slice(0, visible) : paginatedCategories;

  const handleEdit = (category: Category) => {
    setEditingCategory(category);
    setParentForNew(null);
    setIsModalOpen(true);
  };

  const handleAddChild = (category: Category) => {
    setEditingCategory(null);
    setParentForNew(category.id);
    setIsModalOpen(true);
  };

  const handleDelete = async (id: number) => {
    if (confirm('确定要删除这个分类吗？')) {
      try {
        await deleteCategory(id);
      } catch (error) {
        alert('删除失败，该分类下可能还有子分类');
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-2.5 text-gray-400 w-4 h-4" />
            <input 
              type="text" 
              placeholder="搜索分类..." 
              className="w-full pl-9 pr-4 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              value={search}
              onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
            />
          </div>
          <ListModeToggle mode={listMode} onChange={setListMode} />
        </div>
        <motion.button 
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => { setEditingCategory(null); setParentForNew(null); setIsModalOpen(true); }} 
          className="bg-primary text-white px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-primary/90 shadow-lg shadow-primary/30 transition-all text-sm font-medium"
        >
          <Plus className="w-5 h-5" /> 添加分类
        </motion.button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-gray-50 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400 font-medium border-b border-gray-100 dark:border-gray-700">
            <tr>
              <th className="px-6 py-4">ID</th>
              <th className="px-6 py-4">分类名称</th>
              <th className="px-6 py-4">上级分类</th>
              <th className="px-6 py-4">排序权重</th>
              <th className="px-6 py-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {displayedCategories.map(category => {
              const expanded = expandedIds.includes(String(category.id));
              return (
                <motion.tr
                  key={category.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: easeOut }}
                  className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors group"
                >
                  <td className="px-6 py-4 text-gray-500 dark:text-gray-400">#{category.id}</td>
                  <td className="px-6 py-4 font-medium text-gray-900 dark:text-white">
                    <div className="flex items-center gap-1" style={{ paddingLeft: `${category.depth * 20}px` }}>
                      {category.children.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => toggleExpand(String(category.id))}
                          aria-expanded={expanded}
                          aria-label={`${expanded ? '收起' : '展开'}「${category.name}」的子分类`}
                          className="rounded-lg p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700"
                        >
                          <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${expanded ? '' : '-rotate-90'}`} />
                        </button>
                      ) : (
                        <span className="w-6 shrink-0" />
                      )}
                      <span>{category.name}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-gray-500 dark:text-gray-400">
                    {category.parentId == null ? '—' : categories.find(item => String(item.id) === String(category.parentId))?.name || '—'}
                  </td>
                  <td className="px-6 py-4 text-gray-500 dark:text-gray-400">{category.sort || 0}</td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      {category.depth < 2 && (
                        <motion.button 
                          whileHover={{ scale: 1.1 }}
                          whileTap={{ scale: 0.9 }}
                          onClick={() => handleAddChild(category)} 
                          className="p-2 hover:bg-primary/10 rounded-lg text-primary transition-colors"
                          title="添加子分类"
                        >
                          <Plus className="w-4 h-4" />
                        </motion.button>
                      )}
                      <motion.button 
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => handleEdit(category)} 
                        className="p-2 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg text-blue-600 dark:text-blue-400 transition-colors"
                        title="编辑"
                      >
                        <Edit className="w-4 h-4" />
                      </motion.button>
                      <motion.button 
                        whileHover={{ scale: 1.1 }}
                        whileTap={{ scale: 0.9 }}
                        onClick={() => handleDelete(category.id)} 
                        className="p-2 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg text-red-600 dark:text-red-400 transition-colors"
                        title="删除"
                      >
                        <Trash2 className="w-4 h-4" />
                      </motion.button>
                    </div>
                  </td>
                </motion.tr>
              );
            })}
            {filteredCategories.length === 0 && (
              <tr><td colSpan={5} className="px-6 py-10 text-center text-gray-400">没有找到相关分类</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {listMode === 'page' ? (
        <Pagination 
          currentPage={currentPage} 
          totalPages={totalPages} 
          onPageChange={setCurrentPage} 
        />
      ) : filteredCategories.length > 0 && (
        <div ref={sentinel} className="py-4 text-center text-xs text-gray-400">
          {hasMore ? (
            <span className="inline-flex items-center gap-2">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
              正在加载更多（已显示 {displayedCategories.length} / {filteredCategories.length}）
            </span>
          ) : `已显示全部 ${filteredCategories.length} 个分类`}
        </div>
      )}

      <CategoryModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        initialData={editingCategory}
        defaultParentId={parentForNew}
      />
    </div>
  );
};

export default Categories;
