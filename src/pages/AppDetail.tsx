import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import { AppData, Comment } from '../types';
import { Star, ArrowLeft, Share2, Send, MessageSquare, Info, Download, History, X, ZoomIn, ZoomOut, ChevronLeft, ChevronRight } from 'lucide-react';
import { motion, AnimatePresence, useIsPresent } from 'framer-motion';
import { getApiUrl, getAssetUrl } from '../utils/api';
import { isDesktopPlatform, platformIcon, platformLabel } from '../utils/platforms';
import { getSiteTitle } from '../utils/siteBrand';
import { AppDetailSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useBackground } from '../components/BackgroundProvider';
import { useDownload } from '../components/DownloadProvider';
import ShareDialog from '../components/ShareDialog';

const appDetailCache: { [key: string]: AppData } = {};
const relatedAppsCache = new Map<number, AppData[]>();

const AppDetail: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isPresent = useIsPresent();
  const { showToast } = useToast();
  const { download } = useDownload();
  
  // Initialize from cache or location state
  const cachedApp = id ? appDetailCache[id] : null;
  const initialApp = location.state?.app || cachedApp || null;
  
  const [app, setApp] = useState<AppData | null>(initialApp);
  const [shareOpen, setShareOpen] = useState(false);
  const shareTrackedRef = useRef(false);
  const PlatformIcon = platformIcon(app?.platform);

  useEffect(() => {
    if (!isPresent || !app?.name) return;
    let alive = true;
    // 浏览器标签标题跟随后台「网站名称」设置，服务端 SEO 已注入正确标题，这里只做前端路由切换后的同步
    getSiteTitle().then(siteTitle => {
      if (alive) document.title = `${siteTitle}-${app.name}`;
    });
    return () => { alive = false; };
  }, [app?.name, isPresent]);
  const [relatedApps, setRelatedApps] = useState<AppData[]>(() => relatedAppsCache.get(Number(id)) || []);
  const restoredRelatedCards = useRef(relatedApps.length > 0);
  const [commentUser, setCommentUser] = useState('');
  const [commentContent, setCommentContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  
  // Rating State
  const ratingStorageKey = id ? `app-rating:${id}` : '';
  const [userRating, setUserRating] = useState(() => {
    if (!ratingStorageKey) return 0;
    return Number(localStorage.getItem(`${ratingStorageKey}:score`)) || 0;
  });
  const [hoverRating, setHoverRating] = useState(0);
  const [hasRated, setHasRated] = useState(() => Boolean(ratingStorageKey && localStorage.getItem(ratingStorageKey)));
  const [showRatingPicker, setShowRatingPicker] = useState(false);
  const ratingInFlight = useRef(false);

  // Comments Pagination State
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentsPage, setCommentsPage] = useState(1);
  const [commentsTotal, setCommentsTotal] = useState(0);
  const [commentsTotalPages, setCommentsTotalPages] = useState(0);
  const [loadingComments, setLoadingComments] = useState(false);

  // Image Preview State
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const touchRef = useRef<{ x: number; y: number; dist: number; zoom: number } | null>(null);
  const previewCount = app?.screenshots?.length || 0;
  const previewImage = previewIndex !== null && app?.screenshots ? getAssetUrl(app.screenshots[previewIndex]) : null;
  const [loading, setLoading] = useState(!initialApp);
  const [error, setError] = useState('');
  const [formRating, setFormRating] = useState(0);

  // Versions Pagination
  const [versionsPage, setVersionsPage] = useState(1);
  const VERSIONS_PER_PAGE = 5;

  const { enableApiBackground } = useBackground();
  const API_URL = getApiUrl();

  // 通过分享链接 / 二维码进入时记录一次访问（按来源区分 link / qr），随后把参数从地址栏去掉
  useEffect(() => {
    if (shareTrackedRef.current) return;
    const params = new URLSearchParams(location.search);
    const code = params.get('share');
    if (!code) return;
    shareTrackedRef.current = true;
    const via = params.get('via') === 'qr' ? 'qr' : 'link';
    axios.post(`${API_URL}/share/${encodeURIComponent(code)}/visit`, { via })
      .catch(err => {
        if (axios.isAxiosError(err) && err.response?.status === 410) showToast('该分享已被关闭', 'info');
      });
    params.delete('share');
    params.delete('via');
    const rest = params.toString();
    window.history.replaceState(window.history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  }, [API_URL, location.hash, location.pathname, location.search, showToast]);

  useEffect(() => {
    if (id) {
        const key = `app-rating:${id}`;
        setHasRated(Boolean(localStorage.getItem(key)));
        setUserRating(Number(localStorage.getItem(`${key}:score`)) || 0);
        setShowRatingPicker(false);
        setVersionsPage(1);
        const cleanup = fetchApp();
        fetchComments(1);
        return cleanup;
    }
  }, [id]);


  useEffect(() => {
    if (previewIndex === null) {
      setZoomLevel(1);
      return;
    }
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPreviewIndex(null);
      } else if (event.key === 'ArrowLeft' && previewCount > 1) {
        setZoomLevel(1);
        setPreviewIndex(current => current === null ? null : (current - 1 + previewCount) % previewCount);
      } else if (event.key === 'ArrowRight' && previewCount > 1) {
        setZoomLevel(1);
        setPreviewIndex(current => current === null ? null : (current + 1) % previewCount);
      }
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [previewIndex, previewCount]);

  const openImagePreview = (index: number) => {
      setPreviewIndex(index);
      setZoomLevel(1);
  };

  const closeImagePreview = () => {
      setPreviewIndex(null);
  };

  const stepImage = (delta: number) => {
      if (previewCount < 2) return;
      setZoomLevel(1);
      setPreviewIndex(current => current === null ? null : (current + delta + previewCount) % previewCount);
  };

  const handleZoom = (delta: number, e?: React.MouseEvent) => {
      e?.stopPropagation();
      setZoomLevel(prev => Math.max(0.5, Math.min(3, prev + delta)));
  };

  // 双指捏合缩放，单指左右滑动切换图片
  const handleTouchStart = (event: React.TouchEvent) => {
      if (event.touches.length === 2) {
          const [first, second] = [event.touches[0], event.touches[1]];
          touchRef.current = {
            x: 0, y: 0,
            dist: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
            zoom: zoomLevel,
          };
      } else if (event.touches.length === 1) {
          touchRef.current = { x: event.touches[0].clientX, y: event.touches[0].clientY, dist: 0, zoom: zoomLevel };
      }
  };

  const handleTouchMove = (event: React.TouchEvent) => {
      const start = touchRef.current;
      if (!start || start.dist <= 0 || event.touches.length !== 2) return;
      const [first, second] = [event.touches[0], event.touches[1]];
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
      setZoomLevel(Math.max(1, Math.min(3, start.zoom * distance / start.dist)));
  };

  const handleTouchEnd = (event: React.TouchEvent) => {
      const start = touchRef.current;
      touchRef.current = null;
      if (!start || start.dist > 0 || zoomLevel > 1) return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) stepImage(dx < 0 ? 1 : -1);
  };

  const fetchApp = () => {
    // Only show full loading skeleton if we don't have app data yet
    // If we have app data (from home), we don't need skeleton
    // The previous app data will be shown until new data arrives
    if (!app) setLoading(true);
    setError('');
    
    // Create AbortController
    const controller = new AbortController();
    
    axios.get(`${API_URL}/apps/${id}`, { signal: controller.signal, timeout: 10000 })
      .then(res => {
          setApp(res.data);
          if (id) appDetailCache[id] = res.data; // Cache app data
          fetchRelatedApps(res.data.category, res.data.id);
          setLoading(false);
      })
      .catch(err => {
          if (axios.isCancel(err)) return;
          console.error(err);
          setError('应用加载失败，请刷新重试');
          setLoading(false);
      });
      
    return () => controller.abort();
  };

  const fetchComments = (page: number) => {
      setLoadingComments(true);
      axios.get(`${API_URL}/apps/${id}/comments?page=${page}&limit=10`)
        .then(res => {
            setComments(res.data.data);
            setCommentsTotal(res.data.total);
            setCommentsTotalPages(res.data.totalPages);
            setCommentsPage(page);
        })
        .catch(err => console.error(err))
        .finally(() => setLoadingComments(false));
  };

  const fetchRelatedApps = (category: string, currentId: number) => {
      axios.get(`${API_URL}/apps`, { params: { category } })
        .then(res => {
            const others: AppData[] = res.data.filter((a: AppData) => a.id !== currentId);
            const prior = relatedAppsCache.get(currentId) || [];
            const ordered = prior.flatMap(item => others.filter(candidate => candidate.id === item.id));
            const added = others.filter(item => !ordered.some(candidate => candidate.id === item.id));
            const next = [...ordered, ...added.sort(() => 0.5 - Math.random())].slice(0, 3);
            relatedAppsCache.set(currentId, next);
            setRelatedApps(next);
        })
        .catch(err => console.error(err));
  };

  const handleDownload = () => {
    if (!app) return;
    void download({ appId: app.id, appName: app.name, url: app.downloadUrl });
  };

  const handleShare = () => {
    if (!app) return;
    setShareOpen(true);
  };

  const saveRating = (score: number) => {
    setHasRated(true);
    setUserRating(score);
    if (ratingStorageKey) {
      try {
        localStorage.setItem(ratingStorageKey, '1');
        localStorage.setItem(`${ratingStorageKey}:score`, String(score));
      } catch {
        // Rating still works when storage is unavailable.
      }
    }
  };

  const submitRating = async (score: number) => {
    if (hasRated || ratingInFlight.current) return false;
    ratingInFlight.current = true;
    try {
      const { data } = await axios.post(`${API_URL}/apps/${id}/rate`, { score });
      setApp(current => current && { ...current, rating: data.rating, ratingCount: data.ratingCount });
      saveRating(score);
      setShowRatingPicker(false);
      return true;
    } finally {
      ratingInFlight.current = false;
    }
  };

  const handleRate = async (score: number) => {
      try {
          if (await submitRating(score)) showToast('评分成功！', 'success');
      } catch {
          showToast('评分失败', 'error');
      }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !commentUser.trim() || !commentContent.trim()) return;

    setSubmitting(true);
    try {
        await axios.post(`${API_URL}/apps/${id}/comments`, {
            user: commentUser.trim(),
            content: commentContent.trim()
        });
        setCommentContent('');
        setFormRating(0);
        fetchComments(1);
        if (formRating > 0) {
          try {
            await submitRating(formRating);
          } catch {
            showToast('评论已发表，评分失败', 'info');
            return;
          }
        }
        showToast('评论发表成功', 'success');
    } catch (err) {
        showToast('评论发表失败', 'error');
    } finally {
        setSubmitting(false);
    }
  };

  const handleBack = () => {
    if (window.history.state && window.history.state.idx > 0) {
        navigate(-1);
    } else {
        navigate('/');
    }
  };

  if (loading) return <AppDetailSkeleton />;
  if (error || !app) return (
      <div className="min-h-[100svh] flex flex-col items-center justify-center dark:text-white dark:bg-gray-900 gap-4">
          <p className="text-lg font-medium">{error || '加载失败'}</p>
          <div className="flex gap-4">
            <motion.button whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }} onClick={fetchApp} className="px-6 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors">刷新重试</motion.button>
            <motion.button whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }} onClick={() => navigate('/')} className="px-6 py-2 bg-gray-200 dark:bg-gray-800 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors">返回首页</motion.button>
          </div>
      </div>
  );

  return (
    <div
      data-app-detail={app.id}
      className={`relative min-h-[100svh] pb-20 transition-colors duration-300 ${enableApiBackground ? '' : 'app-shell'}`}
    >
      {/* Mobile Header */}
      <div data-detail-reveal="heading" className={`sticky top-0 backdrop-blur-sm z-10 px-4 h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] flex items-center justify-between border-b border-gray-100 dark:border-gray-800 md:hidden ${enableApiBackground ? 'bg-white/80 dark:bg-gray-900/80' : 'bg-white/90 dark:bg-gray-900/90'}`}>
        <button type="button" onClick={handleBack} className="icon-button" aria-label="返回上一页">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <span className="max-w-[200px] truncate text-lg font-bold text-gray-800 dark:text-white">{app.name}</span>
        <button type="button" onClick={handleShare} className="icon-button" aria-label="分享应用">
          <Share2 className="w-5 h-5" />
        </button>
      </div>

      {/* Desktop Header: 返回在左，分享固定在右上 */}
      <div data-detail-reveal="heading" className="hidden md:block max-w-5xl mx-auto pt-6 px-6">
        <div className="flex items-center justify-between gap-4">
          <button type="button" onClick={handleBack} className="flex items-center gap-2 text-gray-600 dark:text-gray-400 hover:text-primary transition-colors">
            <ArrowLeft className="w-5 h-5" /> 返回列表
          </button>
          <button type="button" onClick={handleShare} className="icon-button" aria-label="分享应用" title="分享应用">
            <Share2 className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="max-w-5xl mx-auto">
        <div className="p-6 md:flex md:gap-10 md:items-start">
            {/* App Header Info */}
            <div className="flex gap-5 md:flex-col md:w-64 md:shrink-0">
                <img
                  data-detail-icon
                  src={getAssetUrl(app.icon)}
                  alt={app.name}
                  style={{ opacity: 'var(--detail-icon-opacity, 1)' }}
                  className="w-24 h-24 md:w-64 md:h-64 rounded-2xl md:rounded-3xl bg-gray-50 dark:bg-gray-800 shadow-sm object-cover"
                />
                <div data-detail-reveal="heading" className="flex-1 pt-1 md:hidden">
                    <h1 className="text-2xl font-bold text-gray-900 dark:text-white line-clamp-2">{app.name}</h1>
                    <div className="flex items-center gap-2 text-primary font-medium mt-1">
                        <PlatformIcon className="w-4 h-4" />
                        {app.category} · {platformLabel(app.platform)}
                    </div>
                    <div className="flex items-center gap-4 mt-3">
                    <motion.button 
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.95 }}
                        onClick={handleDownload}
                        className="flex-1 bg-primary text-white py-2 rounded-full font-bold shadow-soft transition-transform"
                    >
                        {isDesktopPlatform(app.platform) ? '下载' : '安装'}
                    </motion.button>
                    </div>
                </div>
            </div>

            {/* Desktop Info & Content */}
            <div className="min-w-0 flex-1">
                <div data-detail-reveal="heading" className="hidden md:block mb-6">
                    <h1 className="text-4xl font-bold text-gray-900 dark:text-white">{app.name}</h1>
                    <div className="flex items-center gap-4 mt-2 text-gray-500 dark:text-gray-400">
                        <span className="flex items-center gap-1">
                            <PlatformIcon className="w-4 h-4" />
                            {app.category} · {platformLabel(app.platform)}
                        </span>
                        {app.developer && <span>•</span>}
                        {app.developer && <span>{app.developer}</span>}
                        <span>•</span>
                        <span>v{app.version}</span>
                    </div>
                </div>

                {/* Stats Bar */}
                <div data-detail-reveal="stats" className="flex justify-between md:justify-start md:gap-16 mt-8 md:mt-0 px-4 md:px-0 text-center border-y md:border-none border-gray-100 dark:border-gray-800 py-6 md:py-4">
                    <div className="group relative" onMouseLeave={() => setShowRatingPicker(false)}>
                        <button
                            type="button"
                            disabled={hasRated}
                            onClick={() => setShowRatingPicker(value => !value)}
                            aria-expanded={showRatingPicker}
                            aria-label={hasRated ? `已评分为 ${userRating} 星` : '点击为应用评分'}
                            className="relative z-10 flex items-center justify-center gap-1 rounded-lg text-xl font-bold text-gray-800 transition-colors hover:text-primary disabled:cursor-default dark:text-white"
                        >
                            {app.rating} <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                        </button>
                        {!hasRated && (
                            <div className={`absolute left-1/2 top-full z-30 mt-2 -translate-x-1/2 gap-0.5 rounded-2xl border border-gray-100 bg-white p-2 shadow-lift dark:border-gray-700 dark:bg-gray-800 ${showRatingPicker ? 'flex' : 'hidden'} group-hover:flex group-focus-within:flex`}>
                                {[1, 2, 3, 4, 5].map(star => (
                                    <button
                                        type="button"
                                        key={star}
                                        aria-label={`${star} 星`}
                                        className="flex h-8 w-8 items-center justify-center rounded-lg transition-transform hover:scale-110 active:scale-90"
                                        onMouseEnter={() => setHoverRating(star)}
                                        onMouseLeave={() => setHoverRating(0)}
                                        onFocus={() => setHoverRating(star)}
                                        onClick={() => handleRate(star)}
                                    >
                                        <Star className={`h-6 w-6 transition-colors ${star <= (hoverRating || userRating) ? 'fill-amber-400 text-amber-400' : 'text-gray-300 dark:text-gray-600'}`} />
                                    </button>
                                ))}
                            </div>
                        )}
                        <div className="mt-1 text-xs text-gray-400">{hasRated ? '已评分' : app.ratingCount ? `${app.ratingCount} 人评分` : '点击评分'}</div>
                    </div>
                    <div className="w-px bg-gray-200 dark:bg-gray-800 md:hidden"></div>
                    <div>
                        <div className="font-bold text-xl text-gray-800 dark:text-white">{app.size}</div>
                        <div className="text-xs text-gray-400 mt-1">大小</div>
                    </div>
                    <div className="w-px bg-gray-200 dark:bg-gray-800 md:hidden"></div>
                    <div>
                        <div className="font-bold text-xl text-gray-800 dark:text-white">{app.downloads}</div>
                        <div className="text-xs text-gray-400 mt-1">下载量</div>
                    </div>
                </div>

                {/* Screenshots */}
                {app.screenshots && app.screenshots.length > 0 && (
                    <div data-detail-reveal="preview" className="mt-8">
                        <h2 className="font-bold text-lg mb-3 text-gray-800 dark:text-white flex items-center gap-2">
                            <Info className="w-5 h-5 text-primary" /> 应用预览
                        </h2>
                        <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-hide snap-x">
                            {app.screenshots.map((shot, idx) => {
                                const shotUrl = getAssetUrl(shot);
                                return (
                                <button
                                  type="button"
                                  key={idx}
                                  aria-label={`预览第 ${idx + 1} 项`}
                                  className="relative w-40 h-72 md:w-56 md:h-96 flex-shrink-0 snap-start group"
                                  onClick={() => openImagePreview(idx)}
                                >
                                    {shotUrl.match(/\.(mp4|webm|ogg)$/i) ? (
                                        <>
                                            <video 
                                                src={shotUrl} 
                                                className="w-full h-full rounded-xl object-cover bg-gray-100 dark:bg-gray-800 shadow-sm border border-gray-100 dark:border-gray-800" 
                                                controls={false}
                                                muted
                                            />
                                            <div 
                                                className="absolute inset-0 flex items-center justify-center bg-gray-950/30 rounded-xl cursor-pointer hover:bg-gray-950/20 transition-colors"
                                            >
                                                <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center">
                                                    <div className="w-0 h-0 border-t-[8px] border-t-transparent border-l-[14px] border-l-white border-b-[8px] border-b-transparent ml-1"></div>
                                                </div>
                                            </div>
                                        </>
                                    ) : (
                                        <img 
                                            src={shotUrl} 
                                            alt=""
                                            className="w-full h-full rounded-xl object-cover bg-gray-100 dark:bg-gray-800 shadow-sm border border-gray-100 dark:border-gray-800 cursor-zoom-in transition-transform hover:scale-[1.02]" 
                                        />
                                    )}
                                </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Description */}
                <div data-detail-reveal="body" className="mt-6 pb-6 border-b border-gray-100 dark:border-gray-800">
                    <h2 className="font-bold text-lg mb-3 text-gray-800 dark:text-white">应用介绍</h2>
                    <p className="text-gray-600 dark:text-gray-300 leading-relaxed text-sm md:text-base whitespace-pre-wrap">
                        {app.description || "无"}
                    </p>
                    <div className="mt-6 bg-gray-50 dark:bg-gray-800 p-4 rounded-xl text-sm text-gray-500 dark:text-gray-400">
                        <p>版本：{app.version}</p>
                        <p>更新时间：{app.updatedAt}</p>
                        {app.developer && <p>开发者：{app.developer}</p>}
                    </div>
                </div>

                {/* Version History */}
                {app.versions && app.versions.length > 0 && (
                    <div data-detail-reveal="body" className="mt-6 pb-6 border-b border-gray-100 dark:border-gray-800">
                        <h2 className="font-bold text-lg mb-3 text-gray-800 dark:text-white flex items-center gap-2">
                            <History className="w-5 h-5 text-primary" /> 历史版本
                        </h2>
                        <div className="space-y-3">
                            {app.versions.slice((versionsPage - 1) * VERSIONS_PER_PAGE, versionsPage * VERSIONS_PER_PAGE).map((v, i) => (
                                <div key={i} className="flex items-center justify-between bg-gray-50 dark:bg-gray-800 p-3 rounded-lg">
                                    <div>
                                        <div className="font-medium text-gray-900 dark:text-white">v{v.version}</div>
                                        <div className="text-xs text-gray-500 dark:text-gray-400">{v.date} • {v.size}</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => void download({ appId: app.id, appName: `${app.name} v${v.version}`, url: v.downloadUrl, versionIndex: (versionsPage - 1) * VERSIONS_PER_PAGE + i })}
                                        className="flex items-center gap-1 text-sm font-medium text-primary transition-colors hover:underline"
                                    >
                                        <Download className="h-4 w-4" /> 下载
                                    </button>
                                </div>
                            ))}
                        </div>
                        
                        {/* Versions Pagination */}
                        {app.versions.length > VERSIONS_PER_PAGE && (
                            <div className="flex justify-center items-center gap-4 mt-4">
                                <button 
                                    onClick={() => setVersionsPage(p => Math.max(1, p - 1))}
                                    disabled={versionsPage === 1}
                                    className="p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
                                >
                                    <ChevronLeft className="w-5 h-5" />
                                </button>
                                <span className="text-sm text-gray-500">
                                    {versionsPage} / {Math.ceil(app.versions.length / VERSIONS_PER_PAGE)}
                                </span>
                                <button 
                                    onClick={() => setVersionsPage(p => Math.min(Math.ceil(app.versions!.length / VERSIONS_PER_PAGE), p + 1))}
                                    disabled={versionsPage === Math.ceil(app.versions.length / VERSIONS_PER_PAGE)}
                                    className="p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
                                >
                                    <ChevronRight className="w-5 h-5" />
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {/* Related Apps */}
                {relatedApps.length > 0 && (
                    <div data-detail-reveal="body" className="mt-8">
                        <h2 className="font-bold text-lg mb-4 text-gray-800 dark:text-white flex items-center gap-2">
                            <Star className="w-5 h-5 text-primary" /> 猜你喜欢
                        </h2>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {relatedApps.map((relatedApp, index) => (
                                <motion.button 
                                    type="button"
                                    key={relatedApp.id} 
                                    id={`related-app-${location.key}-${relatedApp.id}`}
                                    initial={restoredRelatedCards.current ? false : { opacity: 0, y: 14, filter: 'blur(4px)' }}
                                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                                    whileHover={{ y: -3 }}
                                    whileTap={{ scale: 0.98 }}
                                    transition={{ type: 'spring', stiffness: 320, damping: 24, delay: index * 0.05 }}
                                    className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-gray-50 p-3 text-left transition-colors hover:border-primary/25 hover:bg-primary/5 dark:border-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700"
                                    onClick={event => navigate(`/app/${relatedApp.id}`, {
                                        state: { app: relatedApp, relatedSource: { pageKey: location.key, anchorId: event.currentTarget.id } }
                                    })}
                                >
                                    <img data-card-icon src={getAssetUrl(relatedApp.icon)} className="h-12 w-12 rounded-xl object-cover" alt={`${relatedApp.name}图标`} />
                                    <div className="min-w-0 flex-1">
                                        <h3 className="truncate text-sm font-bold text-gray-800 dark:text-white">{relatedApp.name}</h3>
                                        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{relatedApp.category}</p>
                                    </div>
                                </motion.button>
                            ))}
                        </div>
                    </div>
                )}

                {/* Comments Section */}
                <div data-detail-reveal="body" className="mt-8">
                    <h2 className="font-bold text-lg mb-4 text-gray-800 dark:text-white flex items-center gap-2">
                        <MessageSquare className="w-5 h-5 text-primary" /> 用户评论 ({commentsTotal})
                    </h2>

                    {/* Comment Form */}
                    <form onSubmit={handlePostComment} className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl mb-6">
                        <div className="mb-3">
                            <input 
                                className="w-full bg-white dark:bg-gray-700 dark:text-white border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary transition-colors"
                                placeholder="你的昵称"
                                value={commentUser}
                                onChange={e => setCommentUser(e.target.value)}
                                required
                            />
                        </div>
                        
                        {!hasRated && (
                            <div className="flex items-center gap-2 mb-3">
                                <span className="text-sm text-gray-600 dark:text-gray-400">评分:</span>
                                <div className="flex gap-1">
                                    {[1, 2, 3, 4, 5].map(star => (
                                        <button
                                            type="button"
                                            key={star}
                                            aria-label={`评论评分 ${star} 星`}
                                            className="flex h-8 w-8 items-center justify-center rounded-lg transition-transform hover:scale-110 active:scale-90"
                                            onClick={() => setFormRating(star)}
                                        >
                                            <Star className={`h-5 w-5 transition-colors ${star <= formRating ? 'fill-amber-400 text-amber-400' : 'text-gray-300 dark:text-gray-600'}`} />
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="relative">
                            <textarea 
                                className="w-full bg-white dark:bg-gray-700 dark:text-white border border-gray-200 dark:border-gray-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary transition-colors pr-10"
                                placeholder="说点什么吧..."
                                rows={3}
                                value={commentContent}
                                onChange={e => setCommentContent(e.target.value)}
                                required
                            />
                            <button 
                                type="submit" 
                                disabled={submitting}
                                className="absolute bottom-3 right-3 text-primary hover:text-primary/80 disabled:opacity-50"
                            >
                                <Send className="w-5 h-5" />
                            </button>
                        </div>
                    </form>

                    {/* Comments List */}
                    <div className="space-y-4">
                        {loadingComments ? (
                            <div className="text-center text-gray-500 dark:text-gray-400 py-8">加载中...</div>
                        ) : comments.length > 0 ? (
                            <>
                                {comments.map(comment => (
                                    <div key={comment.id} className="flex gap-3">
                                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary dark:bg-primary/20 dark:text-primary-300">
                                            {comment.user.charAt(0).toUpperCase()}
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex justify-between items-baseline">
                                                <span className="font-bold text-sm text-gray-800 dark:text-white">
                                                    {comment.user}
                                                    <button
                                                        type="button"
                                                        className="ml-3 text-xs font-normal text-primary transition-colors hover:underline" 
                                                        onClick={() => {
                                                            setCommentContent(`@${comment.user} `);
                                                            document.querySelector('textarea')?.focus();
                                                        }}
                                                    >
                                                        回复
                                                    </button>
                                                </span>
                                                <span className="text-xs text-gray-400">{comment.date}</span>
                                            </div>
                                            <p className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-gray-300">{comment.content}</p>
                                            
                                            {comment.reply && (
                                                <div className="mt-2 bg-gray-100 dark:bg-gray-700 p-2 rounded-lg text-xs border-l-2 border-primary">
                                                    <div className="font-bold text-primary mb-1 flex items-center gap-1">
                                                        <div className="w-1.5 h-1.5 rounded-full bg-primary"></div>
                                                        开发者回复
                                                    </div>
                                                    <p className="text-gray-600 dark:text-gray-300">{comment.reply.content}</p>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ))}
                                
                                {/* Pagination Controls */}
                                {commentsTotalPages > 1 && (
                                    <div className="flex justify-center items-center gap-4 mt-6 pt-4 border-t border-gray-100 dark:border-gray-800">
                                        <button 
                                            onClick={() => fetchComments(Math.max(1, commentsPage - 1))}
                                            disabled={commentsPage === 1 || loadingComments}
                                            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:hover:bg-transparent text-gray-600 dark:text-gray-400"
                                        >
                                            <ChevronLeft className="w-5 h-5" />
                                        </button>
                                        <span className="text-sm text-gray-600 dark:text-gray-400">
                                            第 {commentsPage} 页 / 共 {commentsTotalPages} 页
                                        </span>
                                        <button 
                                            onClick={() => fetchComments(Math.min(commentsTotalPages, commentsPage + 1))}
                                            disabled={commentsPage === commentsTotalPages || loadingComments}
                                            className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:hover:bg-transparent text-gray-600 dark:text-gray-400"
                                        >
                                            <ChevronRight className="w-5 h-5" />
                                        </button>
                                    </div>
                                )}
                            </>
                        ) : (
                            <div className="text-center text-gray-400 py-4 text-sm">暂无评论，快来抢沙发吧！</div>
                        )}
                    </div>
                </div>
            </div>
        </div>
      </div>
      
      {/* Desktop Floating Download Button (Optional) */}
      {createPortal(
        <AnimatePresence>
          {isPresent && (
            <motion.div
              className="hidden md:flex fixed bottom-10 right-10 z-[100] items-center gap-3"
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.24, delay: 0.34, ease: 'easeOut' } }}
              exit={{ opacity: 0, scale: 0.95, y: 10, pointerEvents: 'none', transition: { duration: 0.12 } }}
            >
             <motion.button
              whileHover={{ scale: 1.05, y: -5 }}
              whileTap={{ scale: 0.95 }}
              onClick={handleDownload}
              className="bg-primary text-white px-8 py-4 rounded-full font-bold shadow-lift flex items-center gap-3 text-lg"
           >
              <Download className="w-6 h-6" /> 立即下载 ({app.size})
             </motion.button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      <ShareDialog
        open={shareOpen}
        target={app ? { kind: 'app', app } : null}
        onClose={() => setShareOpen(false)}
      />

      {/* Image Preview Modal */}
      {isPresent && createPortal(
        <AnimatePresence>
        {previewImage && (
          <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-gray-950/95 z-[1000] flex items-center justify-center" 
              onClick={closeImagePreview}
          >
              {/* Toolbar */}
              <div className="absolute top-0 left-0 right-0 px-4 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] flex justify-between items-center z-20 bg-gradient-to-b from-gray-950/50 to-transparent" onClick={(e) => e.stopPropagation()}>
                  <span className="text-white/80 text-sm">
                    {previewCount > 1 ? `${(previewIndex ?? 0) + 1} / ${previewCount} · 左右滑动切换` : '点击背景关闭'}
                  </span>
                  <div className="flex gap-4">
                      <button type="button" aria-label="缩小" onClick={(e) => handleZoom(-0.2, e)} className="rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"><ZoomOut className="h-6 w-6" /></button>
                      <button type="button" aria-label="放大" onClick={(e) => handleZoom(0.2, e)} className="rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"><ZoomIn className="h-6 w-6" /></button>
                      <button type="button" aria-label="关闭预览" onClick={closeImagePreview} className="rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"><X className="h-6 w-6" /></button>
                  </div>
              </div>

              {previewCount > 1 && (
                <>
                  <button type="button" aria-label="上一张" onClick={(e) => { e.stopPropagation(); stepImage(-1); }}
                    className="absolute left-3 top-1/2 z-20 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white transition-colors hover:bg-white/20">
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                  <button type="button" aria-label="下一张" onClick={(e) => { e.stopPropagation(); stepImage(1); }}
                    className="absolute right-3 top-1/2 z-20 -translate-y-1/2 rounded-full bg-white/10 p-3 text-white transition-colors hover:bg-white/20">
                    <ChevronRight className="h-6 w-6" />
                  </button>
                </>
              )}

              {/* Image/Video Preview */}
              <motion.div 
                  initial={{ scale: 0.9, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.9, opacity: 0 }}
                  transition={{ type: "spring", damping: 25, stiffness: 300 }}
                  className="relative w-full h-full flex items-center justify-center p-4 overflow-hidden touch-none"
                  onTouchStart={handleTouchStart}
                  onTouchMove={handleTouchMove}
                  onTouchEnd={handleTouchEnd}
              >
                  {previewImage.match(/\.(mp4|webm|ogg)$/i) ? (
                      <video 
                          src={previewImage} 
                          className="max-w-full max-h-full object-contain"
                          controls
                          autoPlay
                          onClick={(e) => e.stopPropagation()}
                      />
                  ) : (
                      <img 
                          src={previewImage} 
                          className="max-w-full max-h-full object-contain transition-transform duration-200 ease-out cursor-move select-none"
                          style={{ transform: `scale(${zoomLevel})` }}
                          draggable={false}
                          onClick={(e) => e.stopPropagation()}
                      />
                  )}
              </motion.div>
          </motion.div>
        )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
};

export default AppDetail;
