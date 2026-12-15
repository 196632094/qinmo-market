import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { animate, motion, spring, type MotionStyle, useMotionValue, usePresence, usePresenceData, useReducedMotion, useTransform } from 'framer-motion';
import type { AppData } from '../types';
import { getAssetUrl } from '../utils/api';
import { useBackground } from './BackgroundProvider';

interface IconFrame {
  x: number;
  y: number;
  size: number;
  radius: number;
}

interface CardFrame {
  insets: [number, number, number, number];
  radius: number;
  icon?: { from: IconFrame; to: IconFrame };
}

const iconSize = 256;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
const pageScroll = new Map<string, number>();

export interface RelatedAppSource {
  pageKey: string;
  anchorId: string;
}

interface AppNavigation {
  pageKey: string;
  isHome: boolean;
  relatedSource?: RelatedAppSource;
}

function windowClip(frame: CardFrame, progress: number, native = false) {
  const p = clamp(progress);
  if (p === 1 && !native) return 'none';
  const bounds = frame.insets.map(inset => `${inset * (1 - p)}px`).join(' ');
  const corner = mix(frame.radius, Math.max(frame.radius, 30), clamp(p / 0.35)) * clamp((1 - p) / 0.12);
  return `inset(${bounds} round ${corner}px)`;
}

function getIconFrame(image: HTMLElement, rect: DOMRect): IconFrame {
  return {
    x: rect.left,
    y: rect.top,
    size: rect.width,
    radius: parseFloat(getComputedStyle(image).borderTopLeftRadius) || 0,
  };
}

function restingRect(rect: DOMRect, stage: HTMLElement | null) {
  if (!stage) return rect;
  const style = getComputedStyle(stage);
  if (style.transform === 'none') return rect;

  // The background is already moving when the close starts, but the card lands in its resting position.
  const matrix = new DOMMatrixReadOnly(style.transform);
  const [originX, originY] = style.transformOrigin.split(' ').map(parseFloat);
  const bounds = stage.getBoundingClientRect();
  return new DOMRect(
    bounds.left - matrix.e - originX * (1 - matrix.a) + (rect.left - bounds.left) / matrix.a,
    bounds.top - matrix.f - originY * (1 - matrix.d) + (rect.top - bounds.top) / matrix.d,
    rect.width / matrix.a,
    rect.height / matrix.d,
  );
}

function getCardFrame(viewport: HTMLElement, card: HTMLElement | null, endAtRest: boolean): CardFrame {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  const stage = endAtRest ? card?.closest<HTMLElement>('[data-launch-background]') || null : null;
  const rect = card && restingRect(card.getBoundingClientRect(), stage);
  if (!card || !rect || !rect.width || !rect.height ||
      rect.right <= 0 || rect.bottom <= 0 || rect.left >= width || rect.top >= height) {
    return { insets: [height * 0.035, width * 0.025, height * 0.035, width * 0.025], radius: 24 };
  }

  const frame: CardFrame = {
    insets: [rect.top, width - rect.right, height - rect.bottom, rect.left],
    radius: parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0,
  };
  const cardIcon = card.querySelector<HTMLElement>('[data-card-icon]');
  const detailIcon = viewport.querySelector<HTMLElement>('[data-detail-icon]');
  if (cardIcon && detailIcon) {
    const from = restingRect(cardIcon.getBoundingClientRect(), stage);
    const to = detailIcon.getBoundingClientRect();
    if (from.width > 0 && from.bottom > 0 && from.top < height &&
        to.width > 0 && to.top >= 0 && to.bottom <= height) {
      frame.icon = { from: getIconFrame(cardIcon, from), to: getIconFrame(detailIcon, to) };
    }
  }
  return frame;
}

interface ClassicRouteTransitionProps {
  cardApp?: AppData;
  pageKey: string;
  relatedSource?: RelatedAppSource;
  initialPage: boolean;
  children: ReactNode;
}

// 经典动画：详情页从被点击的卡片位置放大成窗口，图标做共享元素过渡，关闭时缩回卡片
export default function ClassicRouteTransition({ cardApp, pageKey, relatedSource, initialPage, children }: ClassicRouteTransitionProps) {
  const [isPresent, safeToRemove] = usePresence();
  const navigation: AppNavigation = usePresenceData();
  const returningToOrigin = relatedSource ? navigation.pageKey === relatedSource.pageKey : navigation.isHome;
  const keepAsBackground = navigation.relatedSource?.pageKey === pageKey;
  const reduceMotion = useReducedMotion();
  const { enableApiBackground, detailBackgroundUrl } = useBackground();
  const [backgroundError, setBackgroundError] = useState('');
  const viewport = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const entered = useRef(false);
  const [nativeClip] = useState(() => window.matchMedia('(min-width: 768px) and (pointer: fine)').matches);
  const progress = useMotionValue(initialPage || reduceMotion ? 1 : 0);
  const reveal = useMotionValue(initialPage || reduceMotion ? 1 : 0);
  const cardFrame = useMotionValue<CardFrame>({ insets: [0, 0, 0, 0], radius: 0 });

  // 只改变窗口裁切的边界，详情始终按视口宽度排版。
  const clipPath = useTransform(() => {
    if (nativeClip) return 'none';
    return windowClip(cardFrame.get(), progress.get());
  });
  const opacity = useTransform(progress, [0, 0.10], [0, 1]);
  const contentOpacity = useTransform(progress, [0.17, 0.39, 0.58], [0, 0.34, 1]);
  const contentScale = useTransform(progress, p => 1 + (p - 1) * 0.16 * clamp((p - 0.85) / 0.15));

  const iconTransform = useTransform(() => {
    const p = clamp(progress.get());
    const icon = cardFrame.get().icon;
    if (!icon) return 'none';
    const x = mix(icon.from.x, icon.to.x, p);
    const y = mix(icon.from.y, icon.to.y, p);
    const scale = mix(icon.from.size, icon.to.size, p) / iconSize;
    return `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  });
  const iconRadius = useTransform(() => {
    const p = clamp(progress.get());
    const icon = cardFrame.get().icon;
    if (!icon) return '0%';
    const radius = mix(icon.from.radius, icon.to.radius, p);
    return `${100 * radius / mix(icon.from.size, icon.to.size, p)}%`;
  });
  const detailIconOpacity = useTransform(() => {
    const p = progress.get();
    return cardFrame.get().icon ? clamp((p - 0.94) / 0.06) : 1;
  });
  const sharedIconOpacity = useTransform(() => {
    const p = progress.get();
    return cardFrame.get().icon ? 1 - clamp((p - 0.94) / 0.06) : 0;
  });
  const contentStyle = {
    opacity: contentOpacity,
    scale: contentScale,
    '--detail-icon-opacity': detailIconOpacity,
    '--detail-reveal': reveal,
  } as MotionStyle;

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = pageScroll.get(pageKey) || 0;
  }, [pageKey]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    element.inert = !isPresent;

    if (!isPresent && keepAsBackground && !reduceMotion) {
      const timeout = window.setTimeout(() => safeToRemove?.(), 620);
      return () => window.clearTimeout(timeout);
    }
    if (!isPresent && (reduceMotion || !returningToOrigin)) {
      // 让 AnimatePresence 先登记本轮退出的页面。
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) safeToRemove?.();
      });
      return () => { cancelled = true; };
    }
    if (reduceMotion) {
      progress.jump(1);
      reveal.jump(1);
      scroll.current?.removeAttribute('data-detail-transition');
      if (panel.current) panel.current.style.clipPath = 'none';
      return;
    }

    const findCard = () => relatedSource ? document.getElementById(relatedSource.anchorId)
      : cardApp ? document.getElementById(`app-card-${cardApp.id}`) : null;
    const firstEntry = isPresent && !entered.current;
    if (firstEntry) {
      entered.current = true;
      if (initialPage) return;
    }
    if (isPresent && progress.get() === 1 && reveal.get() === 1) {
      scroll.current?.removeAttribute('data-detail-transition');
      return;
    }

    let landed = false;
    let motionSpring: ReturnType<typeof animate> | undefined;
    let revealAnimation: ReturnType<typeof animate> | undefined;
    let mask: Animation | undefined;
    let stageTimeout: number | undefined;
    const panelElement = panel.current;
    const scrollElement = scroll.current;
    const target = isPresent ? 1 : 0;
    // 提升为独立合成层：窗口裁切每帧重绘只影响面板自己，不再连带整页重绘
    panelElement?.style.setProperty('will-change', 'clip-path, opacity');

    const animateWindow = () => {
      const card = findCard();
      if (firstEntry || (!isPresent && progress.get() >= 0.88)) {
        cardFrame.set(getCardFrame(element, card, !isPresent));
      }
      const options = {
        stiffness: isPresent ? 245 : 300,
        // 进入阻尼 21（阻尼比≈0.71）：只保留一次过冲回弹，回摆幅度约 0.2% 肉眼不可见，不再出现第二次回弹
        damping: isPresent ? 21 : 27,
        mass: 0.9,
        restDelta: 0.001,
        restSpeed: 0.015,
      };
      if (nativeClip && panelElement) {
        const geometry = cardFrame.get();
        const simulator = spring({ ...options, keyframes: [progress.get(), target], velocity: progress.getVelocity() });
        const keyframes: Keyframe[] = [];
        let duration = 0;
        for (let time = 0; time <= 1200; time += 16) {
          const step = simulator.next(time);
          keyframes.push({ clipPath: windowClip(geometry, step.value, true) });
          duration = time;
          if (step.done) break;
        }
        if (duration) mask = panelElement.animate(keyframes, { duration, fill: 'both' });
        else panelElement.style.clipPath = windowClip(geometry, target);
      }
      motionSpring = animate(progress, target, {
        type: 'spring',
        ...options,
        onUpdate: !isPresent && card ? (value) => {
          if (landed || value > 0.10) return;
          landed = true;
          card.animate(
            [{ scale: '1' }, { scale: '0.969', offset: 0.3 }, { scale: '1.015', offset: 0.68 }, { scale: '1' }],
            { duration: 190, easing: 'ease-in-out' },
          );
        } : undefined,
        onComplete: () => {
          if (mask && panelElement) {
            panelElement.style.clipPath = windowClip(cardFrame.get(), target);
            mask.cancel();
            mask = undefined;
          }
          scrollElement?.removeAttribute('data-detail-transition');
          if (!isPresent) safeToRemove?.();
        },
      });
    };

    const animationFrame = requestAnimationFrame(() => {
      scrollElement?.setAttribute('data-detail-transition', '');
      revealAnimation = animate(reveal, target, {
        duration: (isPresent ? (nativeClip ? 0.46 : 0.41) : (nativeClip ? 0.34 : 0.3)) * Math.abs(target - reveal.get()),
        // 退出时线性淡出会和窗口回弹的节奏对不上，观感发顿，改成加速收尾
        ease: isPresent ? 'linear' : [0.4, 0, 1, 1],
      });
      // 退出不再压一帧多的空档，窗口立刻开始回收
      stageTimeout = window.setTimeout(animateWindow, isPresent ? (nativeClip ? 44 : 28) : 16);
    });
    return () => {
      cancelAnimationFrame(animationFrame);
      window.clearTimeout(stageTimeout);
      revealAnimation?.stop();
      motionSpring?.stop();
      if (mask && panelElement) {
        panelElement.style.clipPath = windowClip(cardFrame.get(), progress.get());
        mask.cancel();
      }
    };
  }, [cardApp, cardFrame, initialPage, isPresent, keepAsBackground, nativeClip, progress, reduceMotion, relatedSource, returningToOrigin, reveal, safeToRemove]);

  return (
    <div
      ref={viewport}
      data-launch-background
      data-detail-underlay={!isPresent && keepAsBackground ? 'away' : 'rest'}
      aria-hidden={!isPresent}
      className={`fixed inset-0 overflow-clip ${!isPresent && returningToOrigin ? 'z-[41]' : 'z-40'} ${isPresent ? '' : 'pointer-events-none'}`}
    >
      <motion.div ref={panel} data-app-transition className="app-shell absolute inset-0 isolate overflow-hidden" style={{ clipPath: nativeClip ? undefined : clipPath, opacity }}>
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
        <motion.div ref={scroll} data-detail-scroll className="absolute inset-0 overflow-y-auto overscroll-contain" style={contentStyle}
          onScroll={event => {
            if (pageScroll.size >= 50 && !pageScroll.has(pageKey)) {
              const oldest = pageScroll.keys().next().value;
              if (oldest !== undefined) pageScroll.delete(oldest);
            }
            pageScroll.set(pageKey, event.currentTarget.scrollTop);
          }}>
          {children}
        </motion.div>
        {cardApp?.icon && (
          <motion.img
            data-shared-app-icon
            alt=""
            aria-hidden="true"
            src={getAssetUrl(cardApp.icon)}
            className="pointer-events-none absolute left-0 top-0 origin-top-left object-cover"
            style={{ width: iconSize, height: iconSize, transform: iconTransform, borderRadius: iconRadius, opacity: sharedIconOpacity }}
          />
        )}
      </motion.div>
    </div>
  );
}
