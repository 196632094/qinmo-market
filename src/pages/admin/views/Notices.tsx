import React, { useState } from 'react';
import { useAdmin } from '../context/AdminContext';
import { Notice } from '../../../types';
import { Plus, Edit, Trash2, Megaphone, Calendar } from 'lucide-react';
import NoticeModal from '../components/NoticeModal';
import { motion } from 'framer-motion';

const Notices: React.FC = () => {
  const { notices, deleteNotice } = useAdmin();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState<Notice | null>(null);

  const handleEdit = (notice: Notice) => {
    setEditingNotice(notice);
    setIsModalOpen(true);
  };

  const handleDelete = async (id: number) => {
    if (confirm('确定要删除这条公告吗？')) {
      await deleteNotice(id);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 className="text-lg font-bold text-gray-800 dark:text-white self-center pl-2">公告管理</h2>
        <motion.button 
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => { setEditingNotice(null); setIsModalOpen(true); }} 
          className="bg-primary text-white px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-primary/90 shadow-lg shadow-primary/30 transition-all text-sm font-medium"
        >
          <Plus className="w-5 h-5" /> 发布公告
        </motion.button>
      </div>

      <div className="space-y-4">
        {notices.map(notice => (
          <div key={notice.id} className={`bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 flex flex-col md:flex-row gap-4 ${!notice.enabled ? 'opacity-60 grayscale' : ''}`}>
            <div className="flex-1">
              <div className="flex items-start gap-3 mb-2">
                <div className={`p-2 rounded-lg ${notice.enabled ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400' : 'bg-gray-100 text-gray-500'}`}>
                  <Megaphone className="w-5 h-5" />
                </div>
                <div>
                   <h3 className="text-gray-800 dark:text-white font-medium whitespace-pre-wrap">{notice.content}</h3>
                   <div className="flex items-center gap-4 mt-2 text-xs text-gray-500 dark:text-gray-400">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {new Date(notice.date).toLocaleString()}
                      </span>
                      <span className={`px-2 py-0.5 rounded ${notice.enabled ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-gray-100 text-gray-500'}`}>
                        {notice.enabled ? '已启用' : '已禁用'}
                      </span>
                   </div>
                </div>
              </div>
            </div>
            
            <div className="flex md:flex-col justify-end gap-2 border-t md:border-t-0 md:border-l border-gray-100 dark:border-gray-700 pt-4 md:pt-0 md:pl-4">
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => handleEdit(notice)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-sm text-gray-600 dark:text-gray-300 transition-colors"
              >
                <Edit className="w-4 h-4" /> 编辑
              </motion.button>
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => handleDelete(notice.id)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-sm text-red-600 dark:text-red-400 transition-colors"
              >
                <Trash2 className="w-4 h-4" /> 删除
              </motion.button>
            </div>
          </div>
        ))}

        {notices.length === 0 && (
           <div className="text-center py-20 text-gray-400">暂无公告</div>
        )}
      </div>

      <NoticeModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        initialData={editingNotice} 
      />
    </div>
  );
};

export default Notices;
