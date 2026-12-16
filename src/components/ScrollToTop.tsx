import { useLayoutEffect, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

// 每个路由记住 {滚动位置, 页面高度}
const positions = new Map<string, { y: number; h: number }>();

const MAIN_SELECTOR = '#main-content';

const ScrollToTop = () => {
  const { pathname } = useLocation();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const save = (path: string) => {
    const y = window.scrollY;
    const h = document.documentElement.scrollHeight;
    positions.set(path, { y, h });
    const m = document.querySelector(MAIN_SELECTOR) as HTMLElement | null;
    if (m) {
      positions.set(path + '#main', { y: m.scrollTop, h: m.scrollHeight });
    }
  };

  // 1) 记录滚动位置：只有首页会恢复 window 滚动，其他路由由页面自己维护，不必每次滚动都算
  // 滚动事件合到一帧里处理，并缓存 DOM 引用，避免每个 scroll 事件都 querySelector + 读 scrollHeight 强制回流
  useEffect(() => {
    let lastH = document.documentElement.scrollHeight;
    let frame = 0;

    const capture = () => {
      frame = 0;
      if (pathRef.current !== '/') return;
      const h = document.documentElement.scrollHeight;
      // 切页瞬间页面高度会突变（旧页面被拆掉），此时读到的 scrollY 是被浏览器压缩过的值，
      // 记进去会把"点击时的真实位置"污染掉（实测 700 会被记成 298），所以高度差异大就丢弃
      if (Math.abs(h - lastH) > 60) {
        lastH = h;
        return;
      }
      lastH = h;
      positions.set('/', { y: window.scrollY, h });
      const m = document.querySelector(MAIN_SELECTOR) as HTMLElement | null;
      if (m) positions.set('/#main', { y: m.scrollTop, h: m.scrollHeight });
    };

    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(capture);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // 2) 点击应用卡片的瞬间就保存位置，不依赖 scroll 事件的时序
  useEffect(() => {
    const onClickCapture = (e: MouseEvent) => {
      if (pathRef.current !== '/') return;
      const t = e.target as HTMLElement | null;
      if (t && typeof t.closest === 'function' && t.closest('#main-content .grid > div')) {
        save('/');
      }
    };
    document.addEventListener('click', onClickCapture, true);
    return () => document.removeEventListener('click', onClickCapture, true);
  }, []);

  // 3) 只在首页恢复 window 滚动。
  // 子页面现在是浮在首页上方的 fixed 覆盖层，自己负责滚动；
  // 这里如果去动 window，会把下面常驻的首页一起滚走。
  useLayoutEffect(() => {
    if (pathname !== '/') return;

    const rec = positions.get(pathname);
    const mainRec = positions.get(pathname + '#main');

    const apply = () => {
      const targetY = rec ? rec.y : 0;
      try {
        window.scrollTo({ top: targetY, left: 0, behavior: 'instant' as ScrollBehavior });
      } catch (e) {
        window.scrollTo(0, targetY);
      }
      const m = document.querySelector(MAIN_SELECTOR) as HTMLElement | null;
      if (m) {
        m.scrollTop = mainRec ? mainRec.y : 0;
      }
    };

    apply();
    const raf = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(raf);
  }, [pathname]);

  return null;
};

export default ScrollToTop;
