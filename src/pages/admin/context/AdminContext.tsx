import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import axios from 'axios';
import { AppData, Category, Banner, Comment, Notice, Submission, SiteSettings, type PageAnimationKey } from '../../../types';
import { getApiUrl } from '../../../utils/api';
import { INITIAL_SITE_LOGO, INITIAL_SITE_TITLE } from '../../../utils/siteBrand';

const API_URL = getApiUrl();

interface AdminContextType {
  token: string | null;
  login: (u: string, p: string) => Promise<void>;
  logout: () => void;
  
  apps: AppData[];
  categories: Category[];
  banners: Banner[];
  notices: Notice[];
  comments: Comment[];
  submissions: Submission[];
  siteSettings: SiteSettings;
  
  // Pagination State
  downloadsList: any[];
  downloadsTotal: number;
  downloadsPage: number;
  downloadsLoading: boolean;
  setDownloadsPage: (page: number) => void;
  
  visitsList: any[];
  visitsTotal: number;
  visitsPage: number;
  visitsTotalPages: number;
  visitsLoading: boolean;
  setVisitsPage: (page: number) => void;
  
  submissionsTotal: number;
  submissionsPage: number;
  submissionsSearch: string;
  setSubmissionsSearch: (s: string) => void;

  // Actions
  fetchApps: () => void;
  fetchCategories: () => void;
  fetchBanners: () => void;
  fetchNotices: () => void;
  fetchComments: () => void;
  fetchSubmissions: (page: number) => void;
  refreshSubmissions: () => void;
  fetchDownloads: (page: number) => void;
  fetchVisits: (page: number) => void;
  fetchSettings: () => void;

  deleteApp: (id: number) => Promise<void>;
  deleteCategory: (id: number) => Promise<void>;
  deleteBanner: (id: number) => Promise<void>;
  deleteNotice: (id: number) => Promise<void>;
  deleteComment: (appId: number, commentId: string) => Promise<void>;
  deleteSubmission: (id: number) => Promise<void>;
  
  toggleAppVisibility: (app: AppData) => Promise<void>;
  replyComment: (comment: Comment, content: string) => Promise<void>;
  saveSettings: (logoUrl: string, title: string, showAdminLink: boolean, enableApiBackground?: boolean, apiBackgroundUrl?: string, pageAnimation?: PageAnimationKey) => Promise<void>;
  restoreData: (file: File) => Promise<void>;
  
  getAuthHeader: () => { headers: { Authorization: string } };
}

const AdminContext = createContext<AdminContextType | undefined>(undefined);

export const AdminProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(localStorage.getItem('admin_token'));
  
  const [apps, setApps] = useState<AppData[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  // 用服务端内联的品牌信息初始化，首屏不闪默认值；随后 fetchSettings 拉全量配置覆盖
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(() => ({
    title: INITIAL_SITE_TITLE,
    logo: INITIAL_SITE_LOGO,
  }));

  // Pagination
  const [downloadsPage, setDownloadsPage] = useState(1);
  const [downloadsTotal, setDownloadsTotal] = useState(0);
  const [downloadsList, setDownloadsList] = useState<any[]>([]);
  const [downloadsLoading, setDownloadsLoading] = useState(false);
  
  const [visitsPage, setVisitsPage] = useState(1);
  const [visitsTotal, setVisitsTotal] = useState(0);
  const [visitsTotalPages, setVisitsTotalPages] = useState(0);
  const [visitsList, setVisitsList] = useState<any[]>([]);
  const [visitsLoading, setVisitsLoading] = useState(false);
  
  const [submissionsPage, setSubmissionsPage] = useState(1);
  const [submissionsTotal, setSubmissionsTotal] = useState(0);
  const [submissionsSearch, setSearch] = useState('');
  const submissionsQuery = useRef({ page: 1, search: '' });
  const submissionsRequest = useRef<AbortController | null>(null);

  const getAuthHeader = () => {
    // Fallback to localStorage if state is stale during transition
    const currentToken = token || localStorage.getItem('admin_token');
    return {
      headers: { 'Authorization': `Basic ${currentToken}` }
    };
  };

  const login = async (username: string, password: string) => {
    const res = await axios.post(`${API_URL}/login`, { username, password });
    const newToken = res.data.token;
    localStorage.setItem('admin_token', newToken);
    setToken(newToken);
    // Removed window.location.reload() to prevent DOM errors during transition
  };

  // Add 401 interceptor
  useEffect(() => {
    const interceptor = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response?.status === 401) {
          logout();
        }
        return Promise.reject(error);
      }
    );
    return () => {
      axios.interceptors.response.eject(interceptor);
    };
  }, []);

  const logout = () => {
    localStorage.removeItem('admin_token');
    setToken(null);
  };

  // Fetchers
  const fetchApps = () => {
    if (!(token || localStorage.getItem('admin_token'))) return;
    axios.get(`${API_URL}/xun/apps`, getAuthHeader())
      .then(res => setApps(res.data))
      .catch(err => console.error('Fetch apps failed', err));
  };
  const fetchCategories = () => axios.get(`${API_URL}/categories`).then(res => setCategories(res.data));
  const fetchBanners = () => axios.get(`${API_URL}/banners`).then(res => setBanners(res.data));
  
  const fetchSettings = () => {
    axios.get(`${API_URL}/settings`).then(res => setSiteSettings(res.data));
  };

  const fetchComments = () => {
    if (!token) return;
    axios.get(`${API_URL}/comments/all`, getAuthHeader())
      .then(res => setComments(res.data))
      .catch(err => console.error("Fetch comments failed", err));
  };

  const fetchNotices = () => {
    if (!token) return;
    axios.get(`${API_URL}/xun/notices`, getAuthHeader())
      .then(res => setNotices(res.data))
      .catch(err => console.error("Fetch notices failed", err));
  };

  const fetchSubmissions = (page: number, search = submissionsQuery.current.search) => {
    if (!token) return;
    submissionsQuery.current = { page, search };
    submissionsRequest.current?.abort();
    const request = new AbortController();
    submissionsRequest.current = request;
    axios.get(`${API_URL}/submissions`, {
      ...getAuthHeader(),
      params: { page, limit: 30, search, status: 'pending' },
      signal: request.signal,
    })
      .then(res => {
          if (request.signal.aborted) return;
          const lastPage = Math.max(1, res.data.totalPages);
          if (page > lastPage) {
            fetchSubmissions(lastPage, search);
            return;
          }
          setSubmissions(res.data.data);
          setSubmissionsTotal(res.data.total);
          setSubmissionsPage(page);
      })
      .catch(err => {
        if (!request.signal.aborted) console.error('Fetch submissions failed', err);
      });
  };

  const submissionsSearchTimer = useRef<number | undefined>(undefined);
  const setSubmissionsSearch = (search: string) => {
    setSearch(search);
    // 输入时不用每敲一个字就发一次请求，停顿后只查最后一次
    window.clearTimeout(submissionsSearchTimer.current);
    submissionsSearchTimer.current = window.setTimeout(() => fetchSubmissions(1, search), 260);
  };

  const refreshSubmissions = () => fetchSubmissions(submissionsQuery.current.page);

  useEffect(() => () => {
    window.clearTimeout(submissionsSearchTimer.current);
    submissionsRequest.current?.abort();
  }, [token]);

  const fetchDownloads = (page: number) => {
    if (!token) return;
    setDownloadsLoading(true);
    axios.get(`${API_URL}/analytics/downloads?page=${page}&limit=30`, getAuthHeader())
      .then(res => {
          setDownloadsList(res.data.data);
          setDownloadsTotal(res.data.total);
          setDownloadsPage(page);
      })
      .catch(err => console.error("Fetch downloads failed", err))
      .finally(() => setDownloadsLoading(false));
  };

  const fetchVisits = (page: number) => {
    if (!token) return;
    setVisitsLoading(true);
    axios.get(`${API_URL}/analytics/visits?page=${page}&limit=30&knownIpOnly=true`, getAuthHeader())
      .then(res => {
          setVisitsList(res.data.data);
          setVisitsTotal(res.data.overallTotal ?? res.data.total);
          setVisitsTotalPages(res.data.totalPages);
          setVisitsPage(page);
      })
      .catch(err => console.error("Fetch visits failed", err))
      .finally(() => setVisitsLoading(false));
  };

  // Initial Load: wait for login before requesting protected admin data.
  useEffect(() => {
    if (!token) return;
    fetchApps();
    fetchCategories();
    fetchBanners();
    fetchSettings();
  }, [token]);

  // Actions
  const deleteApp = async (id: number) => {
    await axios.delete(`${API_URL}/apps/${id}`, getAuthHeader());
    fetchApps();
  };

  const deleteCategory = async (id: number) => {
    await axios.delete(`${API_URL}/categories/${id}`, getAuthHeader());
    fetchCategories();
  };

  const deleteBanner = async (id: number) => {
    await axios.delete(`${API_URL}/banners/${id}`, getAuthHeader());
    fetchBanners();
  };

  const deleteNotice = async (id: number) => {
    await axios.delete(`${API_URL}/notices/${id}`, getAuthHeader());
    fetchNotices();
  };

  const deleteComment = async (appId: number, commentId: string) => {
    await axios.delete(`${API_URL}/comments/${appId}/${commentId}`, getAuthHeader());
    fetchComments();
  };

  const deleteSubmission = async (id: number) => {
    await axios.delete(`${API_URL}/submissions/${id}`, getAuthHeader());
    refreshSubmissions();
  };

  const toggleAppVisibility = async (app: AppData) => {
    const updatedApp = { ...app, isVisible: !app.isVisible };
    await axios.put(`${API_URL}/apps/${app.id}`, updatedApp, getAuthHeader());
    fetchApps();
  };

  const replyComment = async (comment: Comment, replyContent: string) => {
    await axios.post(`${API_URL}/comments/${comment.appId}/${comment.id}/reply`, { replyContent }, getAuthHeader());
    fetchComments();
  };

  const saveSettings = async (logoUrl: string, title: string, showAdminLink: boolean, enableApiBackground?: boolean, apiBackgroundUrl?: string, pageAnimation?: PageAnimationKey) => {
    await axios.put(`${API_URL}/settings`, {
      logo: logoUrl,
      title,
      showAdminLink,
      enableApiBackground,
      apiBackgroundUrl,
      ...(pageAnimation ? { pageAnimation } : {})
    }, getAuthHeader());
    fetchSettings();
  };

  const restoreData = async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    await axios.post(`${API_URL}/xun/restore`, formData, {
      headers: { ...getAuthHeader().headers, 'Content-Type': 'multipart/form-data' }
    });
    // Refresh all data after restore
    fetchApps();
    fetchCategories();
    fetchBanners();
    fetchSettings();
    fetchNotices();
  };

  return (
    <AdminContext.Provider value={{
      token, login, logout,
      apps, categories, banners, notices, comments, submissions, siteSettings,
      downloadsList, downloadsTotal, downloadsPage, downloadsLoading, setDownloadsPage,
      visitsList, visitsTotal, visitsPage, visitsTotalPages, visitsLoading, setVisitsPage,
      submissionsTotal, submissionsPage, submissionsSearch, setSubmissionsSearch,
      fetchApps, fetchCategories, fetchBanners, fetchNotices, fetchComments, fetchSubmissions, refreshSubmissions, fetchDownloads, fetchVisits, fetchSettings,
      deleteApp, deleteCategory, deleteBanner, deleteNotice, deleteComment, deleteSubmission,
      toggleAppVisibility, replyComment, saveSettings, restoreData,
      getAuthHeader
    }}>
      {children}
    </AdminContext.Provider>
  );
};

export const useAdmin = () => {
  const context = useContext(AdminContext);
  if (!context) throw new Error('useAdmin must be used within an AdminProvider');
  return context;
};
