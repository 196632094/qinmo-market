import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Banner } from '../../../types';
import { X, Upload } from 'lucide-react';
import axios from 'axios';
import { useAdmin } from '../context/AdminContext';
import { getApiUrl, getAssetUrl } from '../../../utils/api';
import { motion, AnimatePresence } from 'framer-motion';
import SelectPicker from '../../../components/SelectPicker';

interface BannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialData: Banner | null;
}

const API_URL = getApiUrl();

const BannerModal: React.FC<BannerModalProps> = ({ isOpen, onClose, initialData }) => {
  const { getAuthHeader, fetchBanners } = useAdmin();
  const [formData, setFormData] = useState<Partial<Banner>>({
    title: '', image: '', color: '#000000', actionType: 'none', actionValue: '', sortOrder: 0
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageSource, setImageSource] = useState<'upload' | 'url'>('upload');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialData) {
      setFormData(initialData);
      if (initialData.image && (initialData.image.startsWith('http') || initialData.image.startsWith('//'))) {
        setImageSource('url');
      } else {
        setImageSource('upload');
      }
    } else {
      setFormData({
        title: '', image: '', color: '#000000', actionType: 'none', actionValue: '', sortOrder: 0
      });
      setImageSource('upload');
    }
    setImageFile(null);
  }, [initialData, isOpen]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setImageFile(e.target.files[0]);
    }
  };

  const uploadFile = async (file: File) => {
    const data = new FormData();
    data.append('file', file);
    data.append('category', 'banners');
    const res = await axios.post(`${API_URL}/upload`, data, {
      ...getAuthHeader(),
      headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
    });
    return res.data.url;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      let imageUrl = formData.image;
      if (imageSource === 'upload' && imageFile) {
        imageUrl = await uploadFile(imageFile);
      }

      const payload = { ...formData, image: imageUrl };

      if (initialData) {
        await axios.put(`${API_URL}/banners/${initialData.id}`, payload, getAuthHeader());
      } else {
        await axios.post(`${API_URL}/banners`, payload, getAuthHeader());
      }
      await fetchBanners();
      onClose();
    } catch (error) {
      console.error('Failed to save banner:', error);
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
            className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
          >
            <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center shrink-0">
              <h2 className="text-xl font-bold text-gray-800 dark:text-white">
                {initialData ? '编辑轮播图' : '添加轮播图'}
              </h2>
              <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-colors">
                <X className="w-5 h-5 text-gray-500" />
              </motion.button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6">
              <form id="bannerForm" onSubmit={handleSubmit} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">标题</label>
                      <input 
                        required
                        type="text" 
                        value={formData.title}
                        onChange={e => setFormData({...formData, title: e.target.value})}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">背景色 (Hex)</label>
                      <div className="flex gap-2">
                        <input 
                          type="color" 
                          value={formData.color}
                          onChange={e => setFormData({...formData, color: e.target.value})}
                          className="h-10 w-10 rounded-lg cursor-pointer border-0 p-0"
                        />
                        <input 
                          type="text" 
                          value={formData.color}
                          onChange={e => setFormData({...formData, color: e.target.value})}
                          className="flex-1 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors uppercase"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">跳转类型</label>
                      <SelectPicker
                        ariaLabel="跳转类型"
                        value={formData.actionType || 'none'}
                        onChange={value => setFormData({ ...formData, actionType: value as any })}
                        className="w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-2 text-sm text-gray-800 transition-colors focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        options={[
                          { value: 'none', label: '无跳转' },
                          { value: 'link', label: '网页链接' },
                          { value: 'app', label: '应用详情 (ID)' },
                        ]}
                      />
                    </div>

                    {formData.actionType !== 'none' && (
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                          {formData.actionType === 'link' ? '链接地址' : '应用 ID'}
                        </label>
                        <input 
                          type="text" 
                          value={formData.actionValue}
                          onChange={e => setFormData({...formData, actionValue: e.target.value})}
                          className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">排序权重</label>
                      <input 
                        type="number" 
                        value={formData.sortOrder}
                        onChange={e => setFormData({...formData, sortOrder: parseInt(e.target.value) || 0})}
                        className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-4">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">轮播图片</label>
                    
                    <div className="flex gap-4 mb-2">
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input 
                                type="radio" 
                                name="imageSource" 
                                value="upload" 
                                checked={imageSource === 'upload'} 
                                onChange={() => setImageSource('upload')}
                                className="text-primary focus:ring-primary"
                            />
                            <span className="text-sm text-gray-700 dark:text-gray-300">上传图片</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input 
                                type="radio" 
                                name="imageSource" 
                                value="url" 
                                checked={imageSource === 'url'} 
                                onChange={() => setImageSource('url')}
                                className="text-primary focus:ring-primary"
                            />
                            <span className="text-sm text-gray-700 dark:text-gray-300">外部链接</span>
                        </label>
                    </div>

                    {imageSource === 'upload' ? (
                        <>
                            <div 
                              onClick={() => fileInputRef.current?.click()}
                              className="w-full aspect-video rounded-2xl bg-gray-100 dark:bg-gray-700 border-2 border-dashed border-gray-300 dark:border-gray-600 flex items-center justify-center cursor-pointer hover:border-primary transition-colors overflow-hidden relative group"
                            >
                              {(imageFile || (formData.image && !formData.image.startsWith('http') && !formData.image.startsWith('//'))) ? (
                                <img 
                                  src={imageFile ? URL.createObjectURL(imageFile) : getAssetUrl(formData.image!)} 
                                  className="w-full h-full object-cover" 
                                  alt="Preview" 
                                />
                              ) : (
                                <div className="flex flex-col items-center text-gray-400">
                                  <Upload className="w-8 h-8 mb-2" />
                                  <span className="text-sm">点击上传图片</span>
                                </div>
                              )}
                              <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                <span className="text-white text-sm font-medium">更换图片</span>
                              </div>
                            </div>
                            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
                        </>
                    ) : (
                        <div className="space-y-2">
                            <input 
                                type="text" 
                                value={formData.image} 
                                onChange={e => setFormData({...formData, image: e.target.value})}
                                placeholder="请输入图片链接 (https://...)"
                                className="w-full px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:outline-none focus:border-primary transition-colors"
                            />
                            {formData.image && (
                                <div className="w-full aspect-video rounded-2xl bg-gray-100 dark:bg-gray-700 overflow-hidden border border-gray-200 dark:border-gray-600">
                                    <img 
                                        src={formData.image} 
                                        className="w-full h-full object-cover" 
                                        alt="Preview" 
                                        onError={(e) => (e.currentTarget.src = 'https://via.placeholder.com/800x400?text=Image+Load+Error')}
                                    />
                                </div>
                            )}
                        </div>
                    )}
                    
                    <p className="text-xs text-gray-500">建议尺寸: 1920x800 (PC) 或 1080x500 (Mobile)</p>
                  </div>
                </div>
              </form>
            </div>

            <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-800/50 shrink-0">
              <div className="flex-1"></div>
              <div className="flex gap-3">
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="button" 
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="px-6 py-2 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium transition-colors disabled:opacity-50"
                >
                  取消
                </motion.button>
                <motion.button 
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  onClick={() => document.getElementById('bannerForm')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))}
                  disabled={isSubmitting}
                  className="px-6 py-2 rounded-xl bg-primary text-white font-medium hover:bg-primary/90 transition-colors shadow-lg shadow-primary/30 disabled:opacity-50"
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

export default BannerModal;
