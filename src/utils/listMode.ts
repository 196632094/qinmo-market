import { useEffect, useRef, useState } from 'react';

export type ListMode = 'page' | 'scroll';

// 列表加载方式（分页 / 滚动加载）记在浏览器本地，下次进来还是上次的选法
export const useListMode = (storageKey: string): [ListMode, (mode: ListMode) => void] => {
  const [mode, setModeState] = useState<ListMode>(() => {
    try {
      return localStorage.getItem(storageKey) === 'scroll' ? 'scroll' : 'page';
    } catch {
      return 'page';
    }
  });

  const setMode = (next: ListMode) => {
    setModeState(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // 无痕模式下写不进去也不影响使用
    }
  };

  return [mode, setMode];
};

// 滚动加载：先显示一批，滑到底部再追加一批；筛选条件变化时回到第一批
// rootSelector：列表所在的滚动容器，缺省时按窗口滚动处理
export const useInfiniteScroll = (total: number, enabled: boolean, resetKey: string, batchSize = 12, rootSelector?: string) => {
  const [visible, setVisible] = useState(batchSize);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisible(batchSize);
  }, [resetKey, enabled, batchSize]);

  useEffect(() => {
    if (!enabled) return;
    const node = sentinel.current;
    if (!node) return;
    const root = rootSelector ? document.querySelector(rootSelector) : null;
    const observer = new IntersectionObserver(entries => {
      if (!entries[0]?.isIntersecting) return;
      // 留一点间隔再追加，新条目带着动画进来而不是一次性挤进来
      window.setTimeout(() => setVisible(current => Math.min(total, current + batchSize)), 140);
    }, { root, rootMargin: '160px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, total, batchSize, visible, rootSelector]);

  return {
    visible: enabled ? Math.min(visible, total) : total,
    sentinel,
    hasMore: enabled && visible < total,
  };
};
