import { Smartphone, Tablet, Monitor, Laptop, Terminal, Server, type LucideIcon } from 'lucide-react';
import type { Platform } from '../types';

export const PLATFORM_OPTIONS: { value: Platform; label: string; short: string; tiny: string }[] = [
  { value: 'Android', label: 'Android 安卓', short: '安卓', tiny: '安卓' },
  { value: 'iOS', label: 'iOS 苹果', short: '苹果', tiny: '苹果' },
  { value: 'Windows', label: 'Windows 电脑', short: 'Windows', tiny: 'Win' },
  { value: 'macOS', label: 'macOS 苹果电脑', short: 'macOS', tiny: 'Mac' },
  { value: 'Linux', label: 'Linux', short: 'Linux', tiny: 'Linux' },
  { value: 'PC', label: 'PC 通用', short: 'PC', tiny: 'PC' },
  { value: 'fnOS', label: '飞牛 fnOS（NAS）', short: '飞牛NAS', tiny: 'NAS' },
];

// 首页筛选用的系统列表；历史数据里的 PC 会被算进 Windows
export const PLATFORM_FILTERS: { value: string; label: string }[] = [
  { value: '全部', label: '全部系统' },
  { value: 'Android', label: '安卓' },
  { value: 'iOS', label: '苹果' },
  { value: 'Windows', label: 'Windows' },
  { value: 'macOS', label: 'macOS' },
  { value: 'Linux', label: 'Linux' },
  { value: 'fnOS', label: '飞牛NAS' },
];

const EXTENSION_MAP: Record<string, Platform> = {
  apk: 'Android', xapk: 'Android', apks: 'Android',
  ipa: 'iOS',
  exe: 'Windows', msi: 'Windows', msix: 'Windows',
  dmg: 'macOS', pkg: 'macOS',
  deb: 'Linux', rpm: 'Linux', appimage: 'Linux', snap: 'Linux', flatpak: 'Linux',
  fpk: 'fnOS',
};

export const PACKAGE_ACCEPT = '.apk,.xapk,.apks,.ipa,.exe,.msi,.msix,.dmg,.pkg,.deb,.rpm,.appimage,.snap,.flatpak,.fpk,.zip,.7z,.rar,.tar.gz';

// 按文件名识别系统；识别不出的压缩包按通用 PC 处理
export const detectPlatformFromName = (fileName: string): Platform => {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.tar.gz')) return 'Linux';
  const ext = lower.includes('.') ? lower.split('.').pop() || '' : '';
  return EXTENSION_MAP[ext] || 'PC';
};

export const platformLabel = (value?: string) =>
  PLATFORM_OPTIONS.find(option => option.value === value)?.short || '通用';

// 统一平台写法用于筛选；历史数据里的 PC 归到 Windows
export const normalizePlatform = (value?: string) => {
  const key = String(value || '').trim().toLowerCase();
  if (key === 'android') return 'Android';
  if (key === 'ios' || key === 'iphone' || key === 'ipad') return 'iOS';
  if (key === 'windows' || key === 'win' || key === 'pc') return 'Windows';
  if (key === 'macos' || key === 'mac' || key === 'osx') return 'macOS';
  if (key === 'linux') return 'Linux';
  if (key === 'fnos' || key === 'nas' || key === 'feiniu') return 'fnOS';
  return '';
};

export const platformIcon = (value?: string): LucideIcon => {
  switch (value) {
    case 'Android': return Smartphone;
    case 'iOS': return Tablet;
    case 'Windows': return Monitor;
    case 'macOS': return Laptop;
    case 'Linux': return Terminal;
    case 'fnOS': return Server;
    default: return Monitor;
  }
};

// 手机系统点「安装」，电脑系统点「下载」
export const isDesktopPlatform = (value?: string) => value !== 'Android' && value !== 'iOS';
