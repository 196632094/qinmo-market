import { createContext, ReactNode, useContext, useLayoutEffect, useState } from 'react';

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

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeId>(getInitialTheme);
  const [isDark, setIsDark] = useState(getInitialDark);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#0f172a' : '#f8fafc');
    try {
      localStorage.setItem('site-theme', theme);
      localStorage.setItem('theme', isDark ? 'dark' : 'light');
    } catch {
      // The visual theme still works when storage is unavailable.
    }
  }, [theme, isDark]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, isDark, setIsDark, toggleDark: () => setIsDark(!isDark) }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
