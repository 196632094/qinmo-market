import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { useBackground } from './BackgroundProvider';
import { usePageAnimation, EDGE_SHADOW_ACTIVE, EDGE_SHADOW_NONE, type PageAnimationPreset } from '../utils/pageAnimations';

const pageScroll = new Map<string, number>();

interface AppRouteTransitionProps {
  pageKey: string;
  initialPage: boolean;
  // 从相关应用退回来时，页面从被挤开的位置（stage）滑回，而不是重新推入
  returningStage?: PageAnimationPreset['stage'];
  children: ReactNode;
}

// 详情页的进入/退出完全由动画预设驱动：返回首页走 exit，跳到相关应用时退到 stage 给新页面让位
export default function AppRouteTransition({ pageKey, initialPage, returningStage, children }: AppRouteTransitionProps) {
  // 只读在场状态，不能用 usePresence：它会把自己登记成需要回调 safeToRemove 的在场子节点，
  // 而这里没有手动回调，页面就永远不会被 AnimatePresence 卸载（残留的阴影和滤镜层会越积越多）
  const isPresent = useIsPresent();
  const location = useLocation();
  const reduceMotion = useReducedMotion();
  const preset = usePageAnimation();
  const { enableApiBackground, detailBackgroundUrl } = useBackground();
  const [backgroundError, setBackgroundError] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);

  // 退出目标在「开始退出」的那一次渲染里定死：之后路由再变也不会把动画中途改道，
  // 否则连点时会看到页面突然错位、阴影跟着乱跑
  const exitToStage = useRef<boolean | null>(null);
  if (isPresent) exitToStage.current = null;
  else if (exitToStage.current === null) exitToStage.current = location.pathname.startsWith('/app/');

  // 动画播完后撤掉 filter：filter 常驻会让 Safari 把整页留在模糊合成层里
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!isPresent) {
      setSettled(false);
      return;
    }
    const timer = window.setTimeout(() => setSettled(true), preset.duration * 1000 + 120);
    return () => window.clearTimeout(timer);
  }, [isPresent, preset.duration]);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = pageScroll.get(pageKey) || 0;
  }, [pageKey]);

  useLayoutEffect(() => {
    if (viewport.current) viewport.current.inert = !isPresent;
  }, [isPresent]);

  // 阴影跟着预设一起动：进入从透明渐显，退出渐隐到透明；退到 stage 只是被新页面盖住，阴影要留着
  const shadowActive = preset.edgeShadow ? EDGE_SHADOW_ACTIVE : EDGE_SHADOW_NONE;
  const shadowHidden = preset.edgeShadow ? EDGE_SHADOW_NONE : undefined;
  const shadowExit = exitToStage.current ? shadowActive : EDGE_SHADOW_NONE;
  const initialState = reduceMotion || initialPage
    ? (returningStage ?? false)
    : { ...preset.enter, ...(shadowHidden !== undefined ? { boxShadow: shadowHidden } : {}) };

  return (
    <motion.div
      ref={viewport}
      aria-hidden={!isPresent}
      data-page-settled={isPresent && settled ? 'true' : 'false'}
      initial={initialState}
      animate={preset.edgeShadow ? { ...preset.rest, boxShadow: shadowActive } : preset.rest}
      exit={reduceMotion
        ? { opacity: 0, transition: { duration: 0.01 } }
        : { ...(exitToStage.current ? preset.stage : preset.exit), ...(preset.edgeShadow ? { boxShadow: shadowExit } : {}) }}
      transition={reduceMotion ? { duration: 0.01 } : { duration: preset.duration, ease: preset.ease }}
      style={{ willChange: 'transform, opacity' }}
      className={`fixed inset-0 z-40 overflow-clip ${isPresent ? '' : 'pointer-events-none'}`}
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
