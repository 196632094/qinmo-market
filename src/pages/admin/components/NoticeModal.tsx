import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Notice } from '../../../types';
import { X } from 'lucide-react';
import axios from 'axios';
import { useAdmin } from '../context/AdminContext';
import { getApiUrl } from '../../../utils/api';
import { motion, AnimatePresence } from 'framer-motion';

interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialData: Notice | null;
}

const API_URL = getApiUrl();

const NoticeModal: React.FC<NoticeModalProps> = ({ isOpen, onClose, initialData }) => {
  const { getAuthHeader, fetchNotices } = useAdmin();
  const [content, setContent] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (initialData) {
      setContent(initialData.content);
      setEnabled(initialData.enabled);
    } else {
      setContent('');
      setEnabled(true);
    }
  }, [initialData, isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const payload = { content, enabled };
      if (initialData) {
        await axios.put(`${API_URL}/notices/${initialData.id}`, payload, getAuthHeader());
      } else {
        await axios.post(`${API_URL}/notices`, payload, getAuthHeader());
      }
      await fetchNotices();
      onClose();
    } catch (error) {
      console.error('Failed to save notice:', error);
      alert('保存失败，请重试');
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
                {initialData ? '编辑公告' : '发布公告'}
              </h2>
              <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-colors">
                <X className="w-5 h-5 text-gray-500" />
              </motion.button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6">
              <form id="noticeForm" onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">公告内容</label>
                  <textarea 
                    required
                    rows={4}
                    value={content}
                    onChange={e => setContent(e.target.value)}
                    className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors resize-none"
                    placeholder="请输入公告内容..."
                  />
                </div>
                
                <div className="flex items-center gap-2">
                  <input 
                    type="checkbox" 
                    id="enabled"
                    checked={enabled}
                    onChange={e => setEnabled(e.target.checked)}
                    className="rounded text-primary focus:ring-primary"
                  />
                  <label htmlFor="enabled" className="text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
                    立即启用
                  </label>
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
                  type="button"
                  onClick={() => document.getElementById('noticeForm')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))}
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

export default NoticeModal;
