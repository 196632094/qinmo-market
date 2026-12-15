import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { motion, usePresence, usePresenceData, useReducedMotion } from 'framer-motion';
import { useBackground } from './BackgroundProvider';
import { usePageAnimation } from '../utils/pageAnimations';

const pageScroll = new Map<string, number>();

interface AppNavigation {
  isAppRoute?: boolean;
}

interface AppRouteTransitionProps {
  pageKey: string;
  initialPage: boolean;
  children: ReactNode;
}

// 详情页的进入/退出完全由动画预设驱动：返回首页走 exit，跳到相关应用时退到 stage 给新页面让位
export default function AppRouteTransition({ pageKey, initialPage, children }: AppRouteTransitionProps) {
  const [isPresent] = usePresence();
  const navigation = usePresenceData() as AppNavigation | undefined;
  const reduceMotion = useReducedMotion();
  const preset = usePageAnimation();
  const { enableApiBackground, detailBackgroundUrl } = useBackground();
  const [backgroundError, setBackgroundError] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = pageScroll.get(pageKey) || 0;
  }, [pageKey]);

  useLayoutEffect(() => {
    if (viewport.current) viewport.current.inert = !isPresent;
  }, [isPresent]);

  return (
    <motion.div
      ref={viewport}
      aria-hidden={!isPresent}
      initial={initialPage || reduceMotion ? false : preset.enter}
      animate={preset.rest}
      exit={reduceMotion ? { opacity: 0, transition: { duration: 0.01 } } : navigation?.isAppRoute ? preset.stage : preset.exit}
      transition={reduceMotion ? { duration: 0.01 } : { duration: preset.duration, ease: preset.ease }}
      style={{ willChange: 'transform, opacity, filter' }}
      className={`fixed inset-0 z-40 overflow-clip ${isPresent ? '' : 'pointer-events-none'} ${preset.edgeShadow ? 'shadow-[-24px_0_48px_rgba(15,23,42,0.18)]' : ''}`}
    >
      <div className="app-shell absolute inset-0 isolate overflow-hidden">
        {enableApiBackground && detailBackgroundUrl && (
          <div data-detail-background aria-hidden="true" className="pointer-events-none absolute inset-0">
            <img
              alt=""
              decoding="async"
              src={backgroundError === detailBackgroundUrl ? '/fallback-bg.svg' : detailBackgroundUrl}
              onError={() => setBackgroundError(detailBackgroundUrl)}
              className="h-full w-full scale-[1.015] object-cover blur-[2px] md:blur-none"
            />
            <div className="absolute inset-0 bg-white/70 dark:bg-gray-900/80" />
          </div>
        )}
        <div
          ref={scroll}
          data-detail-scroll
          className="absolute inset-0 overflow-y-auto overscroll-contain"
          onScroll={event => {
            if (pageScroll.size >= 50 && !pageScroll.has(pageKey)) {
              const oldest = pageScroll.keys().next().value;
              if (oldest !== undefined) pageScroll.delete(oldest);
            }
            pageScroll.set(pageKey, event.currentTarget.scrollTop);
          }}
        >
          {children}
        </div>
      </div>
    </motion.div>
  );
}
