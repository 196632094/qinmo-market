import React, { useState } from 'react';
import { useAdmin } from '../context/AdminContext';
import { Submission, AppData } from '../../../types';
import { Search, CheckCircle, Trash2 } from 'lucide-react';
import { getAssetUrl } from '../../../utils/api';
import AppModal from '../components/AppModal';
import { motion } from 'framer-motion';
import Pagination from '../../../components/Pagination';

const Submissions: React.FC = () => {
  const { 
    submissions, submissionsTotal, submissionsPage,
    submissionsSearch, setSubmissionsSearch, fetchSubmissions, 
    deleteSubmission, categories 
  } = useAdmin();

  const [approval, setApproval] = useState<{ id: number; app: AppData } | null>(null);

  const totalPages = Math.ceil(submissionsTotal / 30);

  const handleApprove = (sub: Submission) => {
    // Convert Submission to AppData format for the modal
    const appData: AppData = {
      id: 0, // New app
      name: sub.name,
      description: sub.description,
      category: sub.category,
      size: sub.size,
      version: sub.version,
      developer: sub.developer,
      icon: sub.icon,
      screenshots: sub.screenshots,
      downloadUrl: sub.downloadUrl,
      isPinned: false,
      sortOrder: 0,
      platform: sub.platform || 'Android',
      rating: 0,
      downloads: '0',
      updatedAt: new Date().toISOString()
    };
    setApproval({ id: sub.id, app: appData });
  };

  const handleDelete = async (id: number) => {
    if (confirm('确定要删除这个投稿吗？')) {
      await deleteSubmission(id);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-3 top-2.5 text-gray-400 w-4 h-4" />
          <input 
            type="text" 
            placeholder="搜索名称、开发者、分类..." 
            className="w-full pl-9 pr-4 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all"
            value={submissionsSearch}
            onChange={e => setSubmissionsSearch(e.target.value)}
          />
        </div>
        <div className="text-sm text-gray-600 dark:text-gray-400 self-center font-medium">共 {submissionsTotal} 条待审核</div>
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-700/50">
              <tr>
                <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">应用信息</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">版本/大小</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">分类/开发者</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">提交时间</th>
                <th className="px-6 py-4 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">操作</th>
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
              {submissions.map(sub => (
                <tr key={sub.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <img src={getAssetUrl(sub.icon)} className="w-10 h-10 rounded-xl bg-gray-100 dark:bg-gray-700 object-cover" alt="" />
                      <div>
                        <div className="font-medium text-gray-900 dark:text-white">{sub.name}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400 max-w-xs truncate">{sub.description}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-300">
                    <div>{sub.version}</div>
                    <div className="text-xs text-gray-500">{sub.size}</div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600 dark:text-gray-300">
                    <div>{sub.category}</div>
                    <div className="text-xs text-gray-500">{sub.developer}</div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400">
                    {new Date(sub.date).toLocaleString()}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <motion.button 
                      whileHover={{ scale: 1.05 }}
                      whileTap={{ scale: 0.95 }}
                      onClick={() => handleApprove(sub)} 
                      className="text-green-600 hover:text-green-900 dark:hover:text-green-400 mr-4 inline-flex items-center gap-1"
                    >
                      <CheckCircle className="w-4 h-4" /> 通过
                    </motion.button>
                    <motion.button 
                      whileHover={{ scale: 1.05 }}
                      whileTap={{ scale: 0.95 }}
                      onClick={() => handleDelete(sub.id)} 
                      className="text-red-600 hover:text-red-900 dark:hover:text-red-400 inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-4 h-4" /> 拒绝
                    </motion.button>
                  </td>
                </tr>
              ))}
              {submissions.length === 0 && (
                <tr><td colSpan={5} className="px-6 py-10 text-center text-gray-400 dark:text-gray-500">暂无待审核投稿</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {submissions.length > 0 && (
          <Pagination
            currentPage={submissionsPage}
            totalPages={totalPages}
            onPageChange={fetchSubmissions}
          />
        )}
      </div>

      {/* Approve Modal */}
      <AppModal 
        isOpen={approval !== null}
        onClose={() => setApproval(null)}
        initialData={approval?.app ?? null}
        submissionId={approval?.id}
        categories={categories}
      />
    </div>
  );
};

export default Submissions;
