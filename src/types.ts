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
  platform?: 'Android' | 'PC';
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
  platform?: 'Android' | 'PC';
  date: string;
}

export interface Category {
  id: number;
  name: string;
  sort?: number;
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
  ip: string;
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
  ip: string;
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
  security?: SecuritySettings;
}
