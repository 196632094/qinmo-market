import { createContext, ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { buildPrimaryPalette, normalizeHex } from '../utils/themeColor';

export type ThemeId = 'classic' | 'minimal' | 'fresh' | 'warm';

export const THEME_OPTIONS: Array<{
  id: ThemeId;
  name: string;
  description: string;
  accent: string;
  background: string;
  surface: string;
}> = [
  { id: 'classic', name: '经典蓝白', description: '清爽蓝色与柔和卡片，保留原来的视觉风格。', accent: '#2563eb', background: '#f5f6fa', surface: '#ffffff' },
  { id: 'minimal', name: '极简灰白', description: '克制的灰阶、紧凑圆角和更清晰的内容层级。', accent: '#475569', background: '#ffffff', surface: '#f8fafc' },
  { id: 'fresh', name: '清新青绿', description: '低饱和青绿色与更大的圆角，轻盈舒适。', accent: '#0d9488', background: '#f3f9f7', surface: '#ffffff' },
  { id: 'warm', name: '暖阳玫红', description: '温暖玫红与柔和底色，更有活力和弹性感。', accent: '#e11d48', background: '#fff8f7', surface: '#ffffff' },
];

interface ThemeContextValue {
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  // 自定义主题色（#rrggbb），null 表示用当前主题自带的主色
  customColor: string | null;
  setCustomColor: (color: string | null) => void;
  isDark: boolean;
  setIsDark: (dark: boolean) => void;
  toggleDark: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);
const THEME_IDS: ThemeId[] = ['classic', 'minimal', 'fresh', 'warm'];

function getInitialTheme(): ThemeId {
  try {
    const saved = localStorage.getItem('site-theme') as ThemeId | null;
    return saved && THEME_IDS.includes(saved) ? saved : 'classic';
  } catch {
    return 'classic';
  }
}

function getInitialDark() {
  try {
    const saved = localStorage.getItem('theme');
    return saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

function getInitialCustomColor(): string | null {
  try {
    return normalizeHex(localStorage.getItem('site-theme-color') || '');
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeId>(getInitialTheme);
  const [customColor, setCustomColor] = useState<string | null>(getInitialCustomColor);
  const [isDark, setIsDark] = useState(getInitialDark);

  // 选回预设主题就恢复它自带的主色
  const setTheme = useCallback((next: ThemeId) => {
    setThemeState(next);
    setCustomColor(null);
  }, []);
  const toggleDark = useCallback(() => setIsDark(current => !current), []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#0f172a' : '#f8fafc');
    // 自定义颜色直接覆盖 primary 色阶，没设就清掉覆盖回到主题默认
    const palette = customColor ? buildPrimaryPalette(customColor) : null;
    for (const stop of [50, 100, 200, 300, 400, 500, 600, 700, 800, 900]) {
      const name = `--primary-${stop}`;
      if (palette) root.style.setProperty(name, palette[name]);
      else root.style.removeProperty(name);
    }
    try {
      localStorage.setItem('site-theme', theme);
      localStorage.setItem('theme', isDark ? 'dark' : 'light');
      if (customColor) localStorage.setItem('site-theme-color', customColor);
      else localStorage.removeItem('site-theme-color');
    } catch {
      // The visual theme still works when storage is unavailable.
    }
  }, [theme, isDark, customColor]);

  const value = useMemo(() => ({ theme, setTheme, customColor, setCustomColor, isDark, setIsDark, toggleDark }), [theme, setTheme, customColor, isDark, toggleDark]);

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
