import React, { useState, useMemo } from 'react';
import { useAdmin } from '../context/AdminContext';
import { Banner } from '../../../types';
import { Plus, Edit, Trash2, Link as LinkIcon, Smartphone } from 'lucide-react';
import BannerModal from '../components/BannerModal';
import { getAssetUrl } from '../../../utils/api';
import { motion } from 'framer-motion';
import Pagination from '../../../components/Pagination';

const Banners: React.FC = () => {
  const { banners, deleteBanner } = useAdmin();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBanner, setEditingBanner] = useState<Banner | null>(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 9; // Grid layout 3x3

  const totalPages = Math.ceil(banners.length / itemsPerPage);

  // Auto-correct page if out of bounds
  React.useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const paginatedBanners = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return banners.slice(startIndex, startIndex + itemsPerPage);
  }, [banners, currentPage]);

  const handleEdit = (banner: Banner) => {
    setEditingBanner(banner);
    setIsModalOpen(true);
  };

  const handleDelete = async (id: number) => {
    if (confirm('确定要删除这个轮播图吗？')) {
      await deleteBanner(id);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
        <h2 className="text-lg font-bold text-gray-800 dark:text-white self-center pl-2">轮播图管理</h2>
        <motion.button 
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => { setEditingBanner(null); setIsModalOpen(true); }} 
          className="bg-primary text-white px-4 py-2 rounded-xl flex items-center gap-2 hover:bg-primary/90 shadow-lg shadow-primary/30 transition-all text-sm font-medium"
        >
          <Plus className="w-5 h-5" /> 添加轮播图
        </motion.button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {paginatedBanners.map(banner => (
          <div key={banner.id} className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 overflow-hidden group flex flex-col">
            <div className="relative aspect-video bg-gray-100 dark:bg-gray-700">
              <img src={getAssetUrl(banner.image)} className="w-full h-full object-cover" alt={banner.title} />
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                <motion.button 
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => handleEdit(banner)}
                  className="p-2 bg-white rounded-full text-gray-800 hover:bg-gray-100 transition-colors"
                >
                  <Edit className="w-5 h-5" />
                </motion.button>
                <motion.button 
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => handleDelete(banner.id)}
                  className="p-2 bg-red-500 rounded-full text-white hover:bg-red-600 transition-colors"
                >
                  <Trash2 className="w-5 h-5" />
                </motion.button>
              </div>
              <div className="absolute bottom-2 right-2 px-2 py-1 bg-black/60 rounded text-xs text-white">
                权重: {banner.sortOrder || 0}
              </div>
            </div>
            <div className="p-4 flex-1 flex flex-col">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-4 h-4 rounded-full border border-gray-200" style={{ backgroundColor: banner.color || '#000' }}></div>
                <h3 className="font-bold text-gray-800 dark:text-white truncate">{banner.title}</h3>
              </div>
              
              <div className="mt-auto text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2">
                {banner.actionType === 'link' && (
                  <>
                    <LinkIcon className="w-4 h-4" />
                    <span className="truncate">{banner.actionValue}</span>
                  </>
                )}
                {banner.actionType === 'app' && (
                  <>
                    <Smartphone className="w-4 h-4" />
                    <span>App ID: {banner.actionValue}</span>
                  </>
                )}
                {(!banner.actionType || banner.actionType === 'none') && (
                  <span className="text-gray-400">无跳转</span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      
      {banners.length === 0 && (
         <div className="text-center py-20 text-gray-400">暂无轮播图</div>
      )}

      <Pagination 
        currentPage={currentPage} 
        totalPages={totalPages} 
        onPageChange={setCurrentPage} 
      />

      <BannerModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        initialData={editingBanner} 
      />
    </div>
  );
};

export default Banners;
