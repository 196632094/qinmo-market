import React, { useState, useMemo } from 'react';
import { useAdmin } from '../context/AdminContext';
import { Comment } from '../../../types';
import { Search, Trash2, Reply } from 'lucide-react';
import { motion } from 'framer-motion';
import Pagination from '../../../components/Pagination';

const Comments: React.FC = () => {
  const { comments, deleteComment, replyComment } = useAdmin();
  const [search, setSearch] = useState('');
  const [selectedApp, setSelectedApp] = useState('all');
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyContent, setReplyContent] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Get unique apps from comments for filter dropdown
  const uniqueApps = useMemo(() => Array.from(new Set(comments.map(c => c.appName))).filter(Boolean).sort(), [comments]);

  const filteredComments = useMemo(() => {
    return comments.filter(c => {
      const matchesSearch = c.content.toLowerCase().includes(search.toLowerCase()) || 
                            c.user.toLowerCase().includes(search.toLowerCase()) ||
                            c.appName?.toLowerCase().includes(search.toLowerCase());
      const matchesApp = selectedApp === 'all' || c.appName === selectedApp;
      return matchesSearch && matchesApp;
    });
  }, [comments, search, selectedApp]);

  const totalPages = Math.ceil(filteredComments.length / itemsPerPage);

  // Auto-correct page if out of bounds
  React.useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const paginatedComments = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredComments.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredComments, currentPage]);

  const handleDelete = async (appId: number, commentId: string) => {
    if (confirm('确定要删除这条评论吗？')) {
      await deleteComment(appId, commentId);
    }
  };

  const handleReply = async (comment: Comment) => {
    if (!replyContent.trim()) return;
    setIsSubmitting(true);
    try {
      await replyComment(comment, replyContent);
      setReplyingTo(null);
      setReplyContent('');
    } catch (error) {
      console.error('Failed to reply:', error);
      alert('回复失败');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <div className="flex gap-4 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-2.5 text-gray-400 w-4 h-4" />
            <input 
              type="text" 
              placeholder="搜索评论内容、用户..." 
              className="w-full pl-9 pr-4 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              value={search}
              onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
            />
          </div>
          
          <div className="relative w-48">
            <select
              value={selectedApp}
              onChange={(e) => { setSelectedApp(e.target.value); setCurrentPage(1); }}
              className="w-full px-4 py-2 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all appearance-none cursor-pointer"
            >
              <option value="all">所有应用 ({comments.length})</option>
              {uniqueApps.map(app => (
                <option key={app} value={app as string}>
                  {app} ({comments.filter(c => c.appName === app).length})
                </option>
              ))}
            </select>
            <div className="absolute right-3 top-2.5 pointer-events-none text-gray-400">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
            </div>
          </div>
        </div>
        
        <div className="text-sm text-gray-600 dark:text-gray-400 self-center font-medium">
          显示 {filteredComments.length} 条 / 共 {comments.length} 条
        </div>
      </div>

      <div className="space-y-4">
        {paginatedComments.map(comment => (
          <div key={comment.id} className="bg-white dark:bg-gray-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
            <div className="flex justify-between items-start gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-gray-500 font-bold text-sm">
                  {comment.user.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-800 dark:text-white">{comment.user}</span>
                    <span className="text-xs text-gray-500 dark:text-gray-400">• {new Date(comment.date).toLocaleString()}</span>
                  </div>
                  <div className="text-xs text-primary bg-primary/10 px-2 py-0.5 rounded inline-block mt-1 mb-2">
                    应用: {comment.appName} (ID: {comment.appId})
                  </div>
                  <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{comment.content}</p>
                  
                  {/* Admin Reply Display */}
                  {comment.reply && (
                    <div className="mt-3 ml-4 pl-4 border-l-2 border-primary/30 bg-gray-50 dark:bg-gray-700/30 p-3 rounded-r-lg">
                      <div className="text-xs font-bold text-primary mb-1">管理员回复 • {new Date(comment.reply.date).toLocaleString()}</div>
                      <p className="text-sm text-gray-600 dark:text-gray-300">{comment.reply.content}</p>
                    </div>
                  )}

                  {/* Reply Input */}
                  {replyingTo === comment.id && (
                    <div className="mt-4 flex gap-2">
                      <input 
                        type="text" 
                        value={replyContent}
                        onChange={e => setReplyContent(e.target.value)}
                        placeholder="请输入回复内容..."
                        className="flex-1 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors text-sm"
                        autoFocus
                      />
                      <motion.button 
                        whileTap={{ scale: 0.95 }}
                        onClick={() => handleReply(comment)}
                        disabled={isSubmitting || !replyContent.trim()}
                        className="px-4 py-2 bg-primary text-white rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
                      >
                        发送
                      </motion.button>
                      <motion.button 
                        whileTap={{ scale: 0.95 }}
                        onClick={() => { setReplyingTo(null); setReplyContent(''); }}
                        className="px-4 py-2 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-xl text-sm font-medium hover:bg-gray-200 transition-colors"
                      >
                        取消
                      </motion.button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                {!comment.reply && !replyingTo && (
                  <motion.button 
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.9 }}
                    onClick={() => { setReplyingTo(comment.id); setReplyContent(''); }}
                    className="p-2 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg text-blue-600 dark:text-blue-400 transition-colors"
                    title="回复"
                  >
                    <Reply className="w-4 h-4" />
                  </motion.button>
                )}
                <motion.button 
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => handleDelete(comment.appId!, comment.id)}
                  className="p-2 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg text-red-600 dark:text-red-400 transition-colors"
                  title="删除"
                >
                  <Trash2 className="w-4 h-4" />
                </motion.button>
              </div>
            </div>
          </div>
        ))}

        {filteredComments.length === 0 && (
           <div className="text-center py-20 text-gray-400">暂无评论</div>
        )}

        <Pagination 
          currentPage={currentPage} 
          totalPages={totalPages} 
          onPageChange={setCurrentPage} 
        />
      </div>
    </div>
  );
};

export default Comments;
