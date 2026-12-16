import React, { useState, useMemo } from 'react';
import { useAdmin } from '../context/AdminContext';
import { AppData } from '../../../types';
import { Search, Plus, Trash2, Edit, Eye, EyeOff, Pin, Check, KeyRound } from 'lucide-react';
import { getAssetUrl } from '../../../utils/api';
import AppModal from '../components/AppModal';
import { motion, AnimatePresence } from 'framer-motion';
import Pagination from '../../../components/Pagination';
import DownloadPasswordForm, { type DownloadPasswordSelection } from '../components/DownloadPasswordForm';
import ListModeToggle from '../../../components/ListModeToggle';
import SelectPicker from '../../../components/SelectPicker';
import CategoryPicker from '../../../components/CategoryPicker';
import { useInfiniteScroll, useListMode } from '../../../utils/listMode';
import { normalizePlatform, PLATFORM_FILTERS } from '../../../utils/platforms';

const easeOut = [0.22, 1, 0.36, 1] as const;

const Apps: React.FC = () => {
  const { apps, categories, deleteApp, toggleAppVisibility } = useAdmin();
  
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('All');
  const [filterPlatform, setFilterPlatform] = useState('All');
  const [selectedApps, setSelectedApps] = useState<number[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingApp, setEditingApp] = useState<AppData | null>(null);
  const [passwordSelection, setPasswordSelection] = useState<DownloadPasswordSelection | null>(null);
  const [listMode, setListMode] = useListMode('xun_apps_list_mode');
  
  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;


  // Filter Logic
  const filteredApps = useMemo(() => {
    return apps.filter(app => {
      const matchesSearch = app.name.toLowerCase().includes(search.toLowerCase());
      const matchesCategory = filterCategory === 'All' || app.category === filterCategory;
      const matchesPlatform = filterPlatform === 'All' || normalizePlatform(app.platform) === filterPlatform;
      return matchesSearch && matchesCategory && matchesPlatform;
    });
  }, [apps, search, filterCategory, filterPlatform]);

  const totalPages = Math.ceil(filteredApps.length / itemsPerPage);

  // Auto-correct page if out of bounds
  React.useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const paginatedApps = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredApps.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredApps, currentPage]);

  const { visible, sentinel, hasMore } = useInfiniteScroll(
    filteredApps.length,
    listMode === 'scroll',
    `${search}|${filterCategory}|${filterPlatform}`,
  );
  const displayedApps = listMode === 'scroll' ? filteredApps.slice(0, visible) : paginatedApps;

  const handleEdit = (app: AppData) => {
    setEditingApp(app);
    setIsModalOpen(true);
  };

  const editPassword = (app: AppData) => {
    setPasswordSelection({ ids: [app.id], label: app.name, action: 'set' });
  };

  const editSelectedPasswords = (action: DownloadPasswordSelection['action']) => {
    setPasswordSelection({ ids: selectedApps, label: `已选中 ${selectedApps.length} 个应用`, action });
  };

  const handleDelete = async (id: number) => {
    if (confirm('确定要删除这个应用吗？')) {
      await deleteApp(id);
    }
  };

  const handleBatchDelete = async () => {
    if (confirm(`确定要删除选中的 ${selectedApps.length} 个应用吗？`)) {
      await Promise.all(selectedApps.map(id => deleteApp(id)));
      setSelectedApps([]);
    }
  };

  const toggleSelection = (id: number) => {
    if (selectedApps.includes(id)) {
      setSelectedApps(selectedApps.filter(i => i !== id));
    } else {
      setSelectedApps([...selectedApps, id]);
    }
  };

  const selectAll = () => {
    if (selectedApps.length === filteredApps.length) {
      setSelectedApps([]);
    } else {
      setSelectedApps(filteredApps.map(a => a.id));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="flex flex-col md:flex-row justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap">
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-2.5 text-gray-400 w-4 h-4" />
            <input 
              type="text" 
              placeholder="搜索应用..." 
              className="w-full pl-9 pr-4 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              value={search}
              onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
            />
          </div>
          <CategoryPicker
            ariaLabel="按分类筛选"
            className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800 transition-all focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white sm:w-auto sm:min-w-[128px]"
            value={filterCategory}
            onChange={value => { setFilterCategory(value); setCurrentPage(1); }}
            categories={categories.filter(category => category.name !== '全部')}
            leadingOptions={[{ value: 'All', label: '全部分类' }]}
          />
          <SelectPicker
            ariaLabel="按系统筛选"
            className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800 transition-all focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white sm:w-auto sm:min-w-[112px]"
            value={filterPlatform}
            onChange={value => { setFilterPlatform(value); setCurrentPage(1); }}
            options={[
              { value: 'All', label: '全部系统' },
              ...PLATFORM_FILTERS.filter(item => item.value !== '全部').map(item => ({ value: item.value, label: item.label })),
            ]}
          />
          <ListModeToggle mode={listMode} onChange={setListMode} />
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedApps.length > 0 && (
            <>
              <motion.button type="button" whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.95 }}
                className="rounded-xl bg-primary/10 px-3 py-2 text-sm font-medium text-primary" onClick={() => editSelectedPasswords('set')}>批量设置下载密码</motion.button>
              <motion.button type="button" whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.95 }}
                className="rounded-xl bg-gray-100 px-3 py-2 text-sm font-medium dark:bg-gray-700" onClick={() => editSelectedPasswords('remove')}>批量取消下载密码</motion.button>
            </>
          )}
          {selectedApps.length > 0 && (
            <motion.button 
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.95 }}
              onClick={handleBatchDelete} 
              className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-red-100 dark:hover:bg-red-900/30 transition-colors text-sm font-medium"
            >
              <Trash2 className="w-4 h-4" /> 批量删除 ({selectedApps.length})
            </motion.button>
          )}
          <motion.button 
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => { setEditingApp(null); setIsModalOpen(true); }} 
            className="bg-primary text-white px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-primary/90 shadow-lg shadow-primary/30 transition-all text-sm font-medium"
          >
            <Plus className="w-5 h-5" /> 发布应用
          </motion.button>
        </div>
      </div>

      {/* PC Table View */}
      <div className="hidden overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800 md:block">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-gray-50 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400 font-medium border-b border-gray-100 dark:border-gray-700">
            <tr>
              <th className="px-6 py-4 w-10">
                <input 
                  type="checkbox" 
                  className="rounded text-primary focus:ring-primary"
                  checked={selectedApps.length > 0 && selectedApps.length === filteredApps.length}
                  onChange={selectAll}
                  aria-label="选择全部筛选结果"
                />
              </th>
              <th className="px-6 py-4">应用名称</th>
              <th className="px-6 py-4">分类</th>
              <th className="px-6 py-4">版本/大小</th>
              <th className="px-6 py-4">下载量</th>
              <th className="px-6 py-4 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {displayedApps.map(app => (
              <motion.tr
                key={app.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: easeOut }}
                className={`hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors group ${!app.isVisible ? 'opacity-60 grayscale' : ''}`}
              >
                <td className="px-6 py-4">
                  <input 
                    type="checkbox" 
                    className="rounded text-primary focus:ring-primary"
                    checked={selectedApps.includes(app.id)}
                    onChange={() => toggleSelection(app.id)}
                    aria-label={`选择${app.name}`}
                  />
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    <img src={getAssetUrl(app.icon)} className="w-10 h-10 rounded-xl bg-gray-100 dark:bg-gray-700 object-cover" alt="" />
                    <div>
                      <div className="font-medium text-gray-900 dark:text-white flex items-center gap-2">
                        {app.name}
                        {app.isPinned && <Pin className="w-3 h-3 text-primary fill-current" />}
                        {app.hasDownloadPassword && <span className="text-xs text-primary">独立密码</span>}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400 max-w-[150px] truncate">{app.description}</div>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <span className="bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 px-2 py-1 rounded-lg text-xs">
                    {app.category}
                  </span>
                </td>
                <td className="px-6 py-4 text-gray-500 dark:text-gray-400">
                  <div>{app.version}</div>
                  <div className="text-xs">{app.size}</div>
                </td>
                <td className="px-6 py-4 text-gray-500 dark:text-gray-400 font-mono">
                  {app.downloads || 0}
                </td>
                <td className="px-6 py-4 text-right">
                  <div className="flex justify-end gap-2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <motion.button type="button" whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }}
                      className="rounded-lg p-2 text-primary hover:bg-primary/10"
                      aria-label={`设置${app.name}下载密码`} title="下载密码" onClick={() => editPassword(app)}>
                      <KeyRound className="h-4 w-4" />
                    </motion.button>
                    <motion.button 
                      whileHover={{ scale: 1.1 }}
                      whileTap={{ scale: 0.9 }}
                      onClick={() => toggleAppVisibility(app)} 
                      className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-500 transition-colors"
                      title={app.isVisible ? "隐藏" : "显示"}
                    >
                      {app.isVisible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                    </motion.button>
                    <motion.button 
                      whileHover={{ scale: 1.1 }}
                      whileTap={{ scale: 0.9 }}
                      onClick={() => handleEdit(app)} 
                      className="p-2 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg text-blue-600 dark:text-blue-400 transition-colors"
                      title="编辑"
                    >
                      <Edit className="w-4 h-4" />
                    </motion.button>
                    <motion.button 
                      whileHover={{ scale: 1.1 }}
                      whileTap={{ scale: 0.9 }}
                      onClick={() => handleDelete(app.id)} 
                      className="p-2 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg text-red-600 dark:text-red-400 transition-colors"
                      title="删除"
                    >
                      <Trash2 className="w-4 h-4" />
                    </motion.button>
                  </div>
                </td>
              </motion.tr>
            ))}
            {filteredApps.length === 0 && (
               <tr><td colSpan={6} className="px-6 py-10 text-center text-gray-400">没有找到相关应用</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {listMode === 'page' && (
        <Pagination 
          currentPage={currentPage} 
          totalPages={totalPages} 
          onPageChange={setCurrentPage} 
        />
      )}

      {/* Mobile Card View */}
      <div className="md:hidden space-y-4">
        {displayedApps.map(app => (
          <motion.div
            key={app.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: easeOut }}
            className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 flex items-center gap-4"
          >
            <button
              type="button"
              onClick={() => toggleSelection(app.id)}
              aria-label={selectedApps.includes(app.id) ? `取消选择${app.name}` : `选择${app.name}`}
              aria-pressed={selectedApps.includes(app.id)}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${selectedApps.includes(app.id) ? 'border-primary bg-primary text-white' : 'border-gray-200 dark:border-gray-600'}`}
            >
              {selectedApps.includes(app.id) && <Check className="h-4 w-4" />}
            </button>
            
            <img src={getAssetUrl(app.icon)} className="w-14 h-14 rounded-xl bg-gray-100 dark:bg-gray-700 object-cover" alt="" />
            
            <div className="flex-1 min-w-0">
              <div className="flex justify-between items-start">
                 <h3 className="font-bold text-gray-800 dark:text-white truncate">{app.name}</h3>
                 {app.isPinned && <Pin className="w-3 h-3 text-primary fill-current shrink-0" />}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{app.category} • {app.size}</p>
              {app.hasDownloadPassword && <p className="text-xs text-primary">独立密码</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <motion.button type="button" whileTap={{ scale: 0.95 }}
                  className="rounded-lg bg-primary/10 px-3 py-1 text-xs font-medium text-primary" onClick={() => editPassword(app)}>下载密码</motion.button>
                <motion.button 
                  whileTap={{ scale: 0.95 }}
                  onClick={() => handleEdit(app)}
                  className="px-3 py-1 bg-gray-100 dark:bg-gray-700 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300"
                >
                  编辑
                </motion.button>
                <motion.button 
                  whileTap={{ scale: 0.95 }}
                  onClick={() => handleDelete(app.id)}
                  className="px-3 py-1 bg-red-50 dark:bg-red-900/20 rounded-lg text-xs font-medium text-red-600 dark:text-red-400"
                >
                  删除
                </motion.button>
              </div>
            </div>
          </motion.div>
        ))}
        {filteredApps.length === 0 && (
          <div className="surface-panel py-12 text-center text-gray-400">没有找到相关应用</div>
        )}
      </div>

      {/* 滚动加载的触底提示 */}
      {listMode === 'scroll' && filteredApps.length > 0 && (
        <div ref={sentinel} className="py-4 text-center text-xs text-gray-400">
          {hasMore ? (
            <span className="inline-flex items-center gap-2">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
              正在加载更多（已显示 {displayedApps.length} / {filteredApps.length}）
            </span>
          ) : `已显示全部 ${filteredApps.length} 个应用`}
        </div>
      )}

      {/* Modal */}
      <AppModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        initialData={editingApp}
        categories={categories}
      />
      <AnimatePresence>
        {passwordSelection && <DownloadPasswordForm selection={passwordSelection} onClose={() => setPasswordSelection(null)} />}
      </AnimatePresence>
    </div>
  );
};

export default Apps;
