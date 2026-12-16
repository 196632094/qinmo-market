import type { ListMode } from './utils/listMode';

// 应用打开/关闭的动画预设；具体参数在 src/utils/pageAnimations.ts
export type PageAnimationKey = 'classic' | 'ios' | 'sheet' | 'fade' | 'zoom' | 'blur';

export interface Comment {
  id: string;
  user: string;
  content: string;
  date: string;
  appName?: string; // For flattened list
  appId?: number;   // For flattened list
  reply?: {
    content: string;
    date: string;
  } | null;
}

export interface Version {
  version: string;
  code: number;
  size: string;
  downloadUrl: string;
  date: string;
}

export type Platform = 'Android' | 'iOS' | 'Windows' | 'macOS' | 'Linux' | 'PC' | 'fnOS';

export interface AppData {
  id: number;
  name: string;
  icon: string;
  description: string;
  category: string;
  rating: number;
  downloads: string;
  size: string;
  version: string;
  developer?: string;
  screenshots: string[];
  downloadUrl: string;
  updatedAt: string;
  comments?: Comment[];
  versions?: Version[];
  packageName?: string;
  isPinned?: boolean;
  sortOrder?: number;
  platform?: Platform;
  ratingCount?: number;
  isVisible?: boolean;
  hasDownloadPassword?: boolean;
}

export interface Submission {
  id: number;
  name: string;
  description: string;
  category: string;
  developer: string;
  version: string;
  size: string;
  icon: string;
  downloadUrl: string;
  screenshots: string[];
  status: 'pending' | 'approved' | 'rejected';
  platform?: Platform;
  date: string;
}

export interface Category {
  id: number;
  name: string;
  sort?: number;
  parentId?: number | null;
}

export interface ApkInfo {
  packageName: string;
  versionCode: number | string;
  versionName: string;
  label: string;
  size: string;
  sizeBytes: number;
  parsed: boolean;
  iconUrl: string;
  existingAppId?: number;
  existingAppName?: string;
  existingVersion?: string;
}

export interface Draft extends Partial<AppData> {
  id: number;
  savedAt: string;
  sourceFile?: string;
}

export interface Banner {
  id: number;
  title: string;
  image: string;
  color?: string;
  actionType?: 'none' | 'link' | 'app';
  actionValue?: string;
  sortOrder?: number;
}

export interface Notice {
  id: number;
  content: string;
  enabled: boolean;
  date: string;
}

export interface AnalyticsVisit {
  ip: string | null;
  date: string;
  time: string;
  device: string;
  browser: string;
  os: string;
  path: string;
}

export interface AnalyticsDownload {
  appId: number;
  appName: string;
  ip: string | null;
  time: string;
  device: string;
  browser: string;
  os: string;
}

export interface AnalyticsData {
  downloads: AnalyticsDownload[];
  visits: AnalyticsVisit[];
}

export interface SecuritySettings {
  sitePasswordEnabled: boolean;
  downloadPasswordEnabled: boolean;
}

export interface SiteSettings {
  logo?: string;
  title?: string;
  showAdminLink?: boolean;
  enableApiBackground?: boolean;
  apiBackgroundUrl?: string;
  showBanners?: boolean;
  // 首页应用列表的加载方式，后台系统设置里切换
  listMode?: ListMode;
  pageAnimation?: PageAnimationKey;
  pageAnimationMobile?: PageAnimationKey;
  security?: SecuritySettings;
}
