import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useAdmin } from '../context/AdminContext';
import { AppData, Draft } from '../../../types';
import { getApiUrl, getAssetUrl } from '../../../utils/api';
import { Edit, Trash2, FolderInput, FolderSync, Plus, X, Check, Send, Search } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import AppModal from '../components/AppModal';
import CategoryPicker from '../../../components/CategoryPicker';
import AutoImportModal from '../components/AutoImportModal';
import SelectPicker from '../../../components/SelectPicker';
import Pagination from '../../../components/Pagination';
import { PLATFORM_OPTIONS, PLATFORM_FILTERS, normalizePlatform, platformLabel } from '../../../utils/platforms';

const API_URL = getApiUrl();
const easeOut = [0.22, 1, 0.36, 1] as const;

interface ImportResult {
  mode: 'draft' | 'publish';
  total: number;
  imported: number;
  skipped: number;
  failed: number;
  truncated: boolean;
  items: { file: string; status: 'imported' | 'skipped' | 'failed'; name?: string; version?: string; size?: string; parsed?: boolean; reason?: string }[];
}

const DraftSkeleton: React.FC = () => (
  <div className="animate-pulse rounded-2xl border border-gray-100 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
    <div className="flex items-center gap-4">
      <div className="h-6 w-6 shrink-0 rounded-full bg-gray-100 dark:bg-gray-700" />
      <div className="h-14 w-14 shrink-0 rounded-xl bg-gray-100 dark:bg-gray-700" />
      <div className="flex-1 space-y-2">
        <div className="h-4 w-1/3 rounded bg-gray-100 dark:bg-gray-700" />
        <div className="h-3 w-1/2 rounded bg-gray-100 dark:bg-gray-700" />
        <div className="h-3 w-1/4 rounded bg-gray-100 dark:bg-gray-700" />
      </div>
      <div className="hidden gap-2 sm:flex">
        <div className="h-7 w-20 rounded-lg bg-gray-100 dark:bg-gray-700" />
        <div className="h-7 w-14 rounded-lg bg-gray-100 dark:bg-gray-700" />
      </div>
    </div>
  </div>
);

const Drafts: React.FC = () => {
  const { getAuthHeader, categories, fetchApps } = useAdmin();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [creating, setCreating] = useState(false);

  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('All');
  const [filterPlatform, setFilterPlatform] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const [selected, setSelected] = useState<number[]>([]);
  const [batchCategory, setBatchCategory] = useState('');
  const [batchPlatform, setBatchPlatform] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [showAutoImport, setShowAutoImport] = useState(false);
  const [importPath, setImportPath] = useState('');
  const [importCategory, setImportCategory] = useState('');
  const [importMode, setImportMode] = useState<'draft' | 'publish'>('draft');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const fetchDrafts = (silent = false) => {
    // 静默刷新：列表留在原位，只在顶部走一条进度条，避免整页闪一下
    if (silent) setRefreshing(true);
    else setLoading(true);
    axios.get(`${API_URL}/xun/drafts`, getAuthHeader())
      .then(res => {
        setDrafts(res.data);
        setSelected(prev => prev.filter(id => res.data.some((draft: Draft) => draft.id === id)));
      })
      .catch(err => console.error('Fetch drafts failed', err))
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
      });
  };

  useEffect(() => {
    fetchDrafts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 接口很快时不出骨架屏，超过 140ms 才显示，避免闪一下
  useEffect(() => {
    if (!loading) {
      setShowSkeleton(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSkeleton(true), 140);
    return () => window.clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    if (!importCategory && categories.length > 0) setImportCategory(categories[0].name);
  }, [categories, importCategory]);

  // 搜索应用：名称、分类、版本、大小、描述、开发者、包名、系统、源文件名都能匹配
  const filteredDrafts = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return drafts.filter(draft => {
      const matchesCategory = filterCategory === 'All' || (draft.category || '') === filterCategory;
      const matchesPlatform = filterPlatform === 'All' || normalizePlatform(draft.platform) === filterPlatform;
      if (!matchesCategory || !matchesPlatform) return false;
      if (!keyword) return true;
      return [
        draft.name, draft.category, draft.version, draft.size, draft.description,
        draft.developer, draft.packageName, draft.platform, draft.sourceFile, draft.downloadUrl,
      ].some(value => String(value || '').toLowerCase().includes(keyword));
    });
  }, [drafts, search, filterCategory, filterPlatform]);

  const hasFilter = search.trim() !== '' || filterCategory !== 'All' || filterPlatform !== 'All';
  const totalPages = Math.ceil(filteredDrafts.length / itemsPerPage);

  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) setCurrentPage(totalPages);
  }, [totalPages, currentPage]);

  const paginatedDrafts = useMemo(
    () => filteredDrafts.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage),
    [filteredDrafts, currentPage]
  );

  const changeSearch = (value: string) => { setSearch(value); setCurrentPage(1); };
  const changeCategory = (value: string) => { setFilterCategory(value); setCurrentPage(1); };
  const changePlatform = (value: string) => { setFilterPlatform(value); setCurrentPage(1); };
  const clearFilters = () => { setSearch(''); setFilterCategory('All'); setFilterPlatform('All'); setCurrentPage(1); };

  // 筛选后把不可见的选中项取消掉，避免批量操作误伤隐藏的草稿
  useEffect(() => {
    const visible = new Set(filteredDrafts.map(draft => draft.id));
    setSelected(prev => {
      const next = prev.filter(id => visible.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filteredDrafts]);

  const toggleSelect = (id: number) => {
    setSelected(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  };

  const allSelected = filteredDrafts.length > 0 && filteredDrafts.every(draft => selected.includes(draft.id));
  const toggleSelectAll = () => setSelected(allSelected ? [] : filteredDrafts.map(draft => draft.id));

  const handleDelete = async (draft: Draft) => {
    if (!confirm(`确定要删除草稿「${draft.name || '未命名'}」吗？`)) return;
    try {
      await axios.delete(`${API_URL}/xun/drafts/${draft.id}`, getAuthHeader());
      setDrafts(prev => prev.filter(item => item.id !== draft.id));
      setSelected(prev => prev.filter(id => id !== draft.id));
    } catch (err) {
      alert(axios.isAxiosError(err) ? err.response?.data?.message || '删除失败，请重试' : '删除失败，请重试');
    }
  };

  const runBatch = async (action: 'delete' | 'publish' | 'update') => {
    if (!selected.length) return;
    if (action === 'delete' && !confirm(`确定要删除选中的 ${selected.length} 个草稿吗？`)) return;
    if (action === 'publish' && !confirm(`确定要直接发布选中的 ${selected.length} 个草稿吗？`)) return;
    if (action === 'update' && !batchCategory && !batchPlatform) {
      alert('请先选择要修改的分类或系统');
      return;
    }
    setBatchBusy(true);
    try {
      await axios.post(`${API_URL}/xun/drafts/batch`, {
        ids: selected,
        action,
        ...(batchCategory ? { category: batchCategory } : {}),
        ...(batchPlatform ? { platform: batchPlatform } : {})
      }, getAuthHeader());
      setSelected([]);
      if (action === 'publish') fetchApps();
      fetchDrafts(true);
    } catch (err) {
      alert(axios.isAxiosError(err) ? err.response?.data?.message || '批量操作失败，请重试' : '批量操作失败，请重试');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    setImportError('');
    setImportResult(null);
    try {
      const res = await axios.post(`${API_URL}/xun/import-folder`, {
        path: importPath,
        category: importCategory,
        mode: importMode
      }, getAuthHeader());
      setImportResult(res.data);
      if (importMode === 'publish') fetchApps();
      else fetchDrafts(true);
    } catch (err) {
      setImportError(axios.isAxiosError(err) ? err.response?.data?.message || '导入失败，请检查路径' : '导入失败，请检查路径');
    } finally {
      setImporting(false);
    }
  };

  const closeImport = () => {
    setShowImport(false);
    setImportError('');
    setImportResult(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap">
            <div className="relative flex-1 max-w-xs">
              <Search className="absolute left-3 top-2.5 text-gray-400 w-4 h-4" />
              <input
                type="text"
                placeholder="搜索应用..."
                aria-label="搜索草稿应用"
                className="w-full pl-9 pr-9 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all"
                value={search}
                onChange={e => changeSearch(e.target.value)}
              />
              {search && (
                <button type="button" onClick={() => changeSearch('')} aria-label="清除搜索"
                  className="absolute right-2 top-2 rounded-full p-1 text-gray-400 transition-colors hover:bg-gray-200 hover:text-gray-600 dark:hover:bg-gray-600 dark:hover:text-gray-200">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <CategoryPicker
              ariaLabel="按分类筛选草稿"
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800 transition-all focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white sm:w-auto sm:min-w-[128px]"
              value={filterCategory}
              onChange={changeCategory}
              categories={categories.filter(item => item.name !== '全部')}
              leadingOptions={[{ value: 'All', label: '全部分类' }]}
            />
            <SelectPicker
              ariaLabel="按系统筛选草稿"
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800 transition-all focus:border-primary/50 focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white sm:w-auto sm:min-w-[112px]"
              value={filterPlatform}
              onChange={changePlatform}
              options={[
                { value: 'All', label: '全部系统' },
                ...PLATFORM_FILTERS.filter(item => item.value !== '全部').map(item => ({ value: item.value, label: item.label })),
              ]}
            />
          </div>
          <div className="flex flex-wrap gap-2">
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => { setImportResult(null); setImportError(''); setShowImport(true); }}
            className="rounded-xl bg-gray-100 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600 flex items-center gap-2"
          >
            <FolderInput className="w-4 h-4" /> 导入本地文件夹
          </motion.button>
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setShowAutoImport(true)}
            className="flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/20"
          >
            <FolderSync className="w-4 h-4" /> 自动入库
          </motion.button>
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setCreating(true)}
            className="bg-primary text-white px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-primary/90 shadow-lg shadow-primary/30 transition-all text-sm font-medium"
          >
            <Plus className="w-5 h-5" /> 新建草稿
          </motion.button>
          </div>
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500">
          草稿不会公开显示，可以先存着，之后再补充信息并发布。共 {drafts.length} 条
          {hasFilter && (
            <>
              ，当前匹配 <span className="font-medium text-primary">{filteredDrafts.length}</span> 条
              <button type="button" onClick={clearFilters} className="ml-2 font-medium text-primary hover:underline">清除筛选</button>
            </>
          )}。
        </p>
      </div>

      {/* 批量操作栏：选中草稿后出现 */}
      <AnimatePresence initial={false}>
        {filteredDrafts.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: easeOut }}
            className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-100 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800"
          >
            <button
              type="button"
              onClick={toggleSelectAll}
              aria-pressed={allSelected}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700"
            >
              <span className={`flex h-5 w-5 items-center justify-center rounded-md border-2 transition-colors ${allSelected ? 'border-primary bg-primary text-white' : 'border-gray-300 dark:border-gray-600'}`}>
                {allSelected && <Check className="h-3.5 w-3.5" />}
              </span>
              {selected.length > 0 ? `已选 ${selected.length} 项` : '全选'}
            </button>

            {selected.length > 0 && (
              <>
                <CategoryPicker
                  categories={categories.filter(item => item.name !== '全部')}
                  value={batchCategory}
                  onChange={setBatchCategory}
                  ariaLabel="批量修改分类"
                  className="min-w-[128px] rounded-xl border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-700"
                />
                <SelectPicker
                  ariaLabel="批量修改系统标识"
                  value={batchPlatform}
                  onChange={setBatchPlatform}
                  className="min-w-[128px] rounded-xl border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                  options={[
                    { value: '', label: '改系统…' },
                    ...PLATFORM_OPTIONS.map(option => ({ value: option.value, label: option.label })),
                  ]}
                />
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  disabled={batchBusy}
                  onClick={() => runBatch('update')}
                  className="rounded-xl bg-gray-100 px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-200 disabled:opacity-50 dark:bg-gray-700 dark:text-gray-200"
                >
                  应用修改
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  disabled={batchBusy}
                  onClick={() => runBatch('publish')}
                  className="flex items-center gap-1 rounded-xl bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" /> 批量发布
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  disabled={batchBusy}
                  onClick={() => runBatch('delete')}
                  className="flex items-center gap-1 rounded-xl bg-red-50 px-3 py-1.5 text-sm font-medium text-red-600 transition-colors hover:bg-red-100 disabled:opacity-50 dark:bg-red-900/20 dark:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 批量删除
                </motion.button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 列表区：进度条绝对定位叠在顶部，出现/消失都不推挤内容，避免闪跳 */}
      <div className="relative">
        <AnimatePresence initial={false}>
          {refreshing && (
            <motion.div
              key="refreshing-bar"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="pointer-events-none absolute inset-x-0 -top-3 z-10 h-1 overflow-hidden rounded-full bg-primary/10"
            >
              <div className="anim-refresh-bar h-full w-1/3 rounded-full bg-primary" />
            </motion.div>
          )}
        </AnimatePresence>

        {/* 接口很快返回时不渲染任何占位；骨架屏与列表之间用淡出→淡入衔接，不再硬切闪烁 */}
        <AnimatePresence mode="wait" initial={false}>
          {loading && showSkeleton ? (
            <motion.div
              key="skeleton"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: 'easeOut' } }}
              transition={{ duration: 0.18, ease: easeOut }}
              className="space-y-3"
            >
              <DraftSkeleton />
              <DraftSkeleton />
              <DraftSkeleton />
            </motion.div>
          ) : !loading && drafts.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.26, ease: easeOut }}
              className="surface-panel py-12 text-center text-gray-400"
            >
              草稿箱是空的
            </motion.div>
          ) : !loading && filteredDrafts.length === 0 ? (
            <motion.div
              key="no-result"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.26, ease: easeOut }}
              className="surface-panel py-12 text-center text-gray-400"
            >
              <Search className="mx-auto mb-3 h-8 w-8 text-gray-300 dark:text-gray-600" />
              <p className="text-sm font-medium text-gray-500 dark:text-gray-300">没有匹配的草稿</p>
              <p className="mt-1 text-xs">换个关键词或筛选条件试试</p>
              <button type="button" onClick={clearFilters}
                className="mt-4 rounded-xl bg-primary/10 px-4 py-2 text-xs font-medium text-primary transition-colors hover:bg-primary/20">
                清除筛选
              </button>
            </motion.div>
          ) : !loading ? (
            <motion.div
              key="list"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.26, ease: easeOut }}
              className="space-y-3"
            >
              <AnimatePresence initial={false}>
                {paginatedDrafts.map(draft => (
                  <motion.div
                    key={draft.id}
                    layout
                    initial={false}
                    exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.16 } }}
                    transition={{ type: 'spring', stiffness: 380, damping: 36 }}
                    className={`bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border flex items-center gap-4 transition-colors ${selected.includes(draft.id) ? 'border-primary/40' : 'border-gray-100 dark:border-gray-700'}`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSelect(draft.id)}
                      aria-label={selected.includes(draft.id) ? `取消选择${draft.name || '草稿'}` : `选择${draft.name || '草稿'}`}
                      aria-pressed={selected.includes(draft.id)}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${selected.includes(draft.id) ? 'border-primary bg-primary text-white' : 'border-gray-200 dark:border-gray-600'}`}
                    >
                      {selected.includes(draft.id) && <Check className="h-4 w-4" />}
                    </button>
                    <img src={getAssetUrl(draft.icon || '')} className="w-14 h-14 rounded-xl bg-gray-100 dark:bg-gray-700 object-cover" alt="" />
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold text-gray-800 dark:text-white truncate">{draft.name || '未命名草稿'}</h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                        {draft.category || '未分类'} • {platformLabel(draft.platform)} • {draft.version || '版本未填'} • {draft.size || '大小未填'}
                      </p>
                      <p className="text-xs text-gray-400 truncate">保存于 {new Date(draft.savedAt).toLocaleString('zh-CN')}</p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <motion.button
                        whileTap={{ scale: 0.95 }}
                        onClick={() => setEditing(draft)}
                        className="px-3 py-1.5 bg-primary/10 rounded-lg text-xs font-medium text-primary flex items-center gap-1"
                      >
                        <Edit className="w-3.5 h-3.5" /> 编辑发布
                      </motion.button>
                      <motion.button
                        whileTap={{ scale: 0.95 }}
                        onClick={() => handleDelete(draft)}
                        className="px-3 py-1.5 bg-red-50 dark:bg-red-900/20 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> 删除
                      </motion.button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {!loading && (
        <Pagination currentPage={currentPage} totalPages={totalPages} onPageChange={setCurrentPage} className="mt-2" />
      )}

      <AppModal
        isOpen={editing !== null || creating}
        onClose={() => { setEditing(null); setCreating(false); fetchDrafts(true); }}
        initialData={editing as unknown as AppData | null}
        draftId={editing?.id}
        categories={categories}
        onSaved={() => fetchDrafts(true)}
      />

      <AutoImportModal
        open={showAutoImport}
        onClose={() => {
          setShowAutoImport(false);
          fetchDrafts(true);
          fetchApps();
        }}
        categories={categories}
        getAuthHeader={getAuthHeader}
        onRefresh={() => { fetchDrafts(true); fetchApps(); }}
      />

      {createPortal(
        <AnimatePresence>
          {showImport && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 backdrop-blur-sm p-4"
              onClick={closeImport}
            >
              <motion.div
                initial={{ scale: 0.95, opacity: 0, y: 20 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.95, opacity: 0, y: 20 }}
                transition={{ type: 'spring', duration: 0.5, bounce: 0.3 }}
                className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
                onClick={event => event.stopPropagation()}
              >
                <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center shrink-0">
                  <h2 className="text-xl font-bold text-gray-800 dark:text-white">导入本地安装包文件夹</h2>
                  <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={closeImport} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-colors">
                    <X className="w-5 h-5 text-gray-500" />
                  </motion.button>
                </div>

                <div className="flex-1 overflow-y-auto p-6">
                  <form id="importFolderForm" onSubmit={handleImport} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">文件夹路径</label>
                      <input
                        required
                        type="text"
                        value={importPath}
                        onChange={e => setImportPath(e.target.value)}
                        placeholder="例如：/vol1/1000/安装包"
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                      <p className="mt-1 text-xs text-gray-500">填写服务器上存放安装包的文件夹路径（如飞牛 NAS 上授权给应用的文件夹），会扫描 apk / ipa / fpk / exe / msi / dmg / pkg / deb / rpm 等安装包（最多 5 层、200 个），自动刮削名称、版本、图标与系统；已存在或重复的包会自动跳过。</p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">导入到分类</label>
                      <CategoryPicker
                        categories={categories.filter(item => item.name !== '全部')}
                        value={importCategory}
                        onChange={setImportCategory}
                        ariaLabel="导入到分类"
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">导入方式</label>
                      <div className="flex bg-gray-100 dark:bg-gray-700 rounded-xl p-1">
                        <button
                          type="button"
                          onClick={() => setImportMode('draft')}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium transition-all ${importMode === 'draft' ? 'bg-white dark:bg-gray-600 shadow text-primary' : 'text-gray-500'}`}
                        >
                          存为草稿（待上架）
                        </button>
                        <button
                          type="button"
                          onClick={() => setImportMode('publish')}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium transition-all ${importMode === 'publish' ? 'bg-white dark:bg-gray-600 shadow text-primary' : 'text-gray-500'}`}
                        >
                          直接入库
                        </button>
                      </div>
                      <p className="mt-1 text-xs text-gray-500">
                        {importMode === 'draft' ? '先放进草稿箱等待上架，可批量改分类 / 系统后再发布。' : '立即出现在应用列表中，APK / IPA / FPK 会自动解析图标、版本和大小。'}
                      </p>
                    </div>
                  </form>

                  {importError && <p className="mt-4 text-sm text-red-500">{importError}</p>}

                  {importResult && (
                    <div className="mt-4 space-y-2 rounded-xl bg-gray-50 p-3 text-sm dark:bg-gray-700/60">
                      <p className="font-medium text-gray-700 dark:text-gray-200">
                        共扫描 {importResult.total} 个文件：导入 {importResult.imported} 个，跳过 {importResult.skipped} 个，失败 {importResult.failed} 个
                      </p>
                      {importResult.truncated && <p className="text-xs text-amber-600 dark:text-amber-400">文件较多，本次只处理了前 200 个。</p>}
                      <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-gray-500 dark:text-gray-400">
                        {importResult.items.map((item, index) => (
                          <li key={`${item.file}-${index}`} className="truncate">
                            {item.status === 'imported' ? '✔' : item.status === 'skipped' ? '↷' : '✖'} {item.file}
                            {item.status === 'imported' && ` → ${item.name} ${item.version || ''} ${item.size || ''}`}
                            {item.reason && `（${item.reason}）`}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex gap-3 bg-gray-50 dark:bg-gray-800/50 shrink-0">
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    onClick={closeImport}
                    disabled={importing}
                    className="flex-1 px-4 py-2 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium transition-colors disabled:opacity-50"
                  >
                    关闭
                  </motion.button>
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.95 }}
                    type="submit"
                    form="importFolderForm"
                    disabled={importing}
                    className="flex-1 px-4 py-2 rounded-xl bg-primary text-white font-medium hover:bg-primary/90 transition-colors shadow-lg shadow-primary/30 disabled:opacity-50"
                  >
                    {importing ? '正在导入...' : '开始导入'}
                  </motion.button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
};

export default Drafts;
