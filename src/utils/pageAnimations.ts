import { useEffect, useState } from 'react';
import axios from 'axios';
import { getApiUrl } from './api';
import type { PageAnimationKey } from '../types';

// 详情页的运动状态；字符串是 CSS 百分比，数字是像素
type PageState = { x?: string; y?: string; opacity?: number; scale?: number; filter?: string };

export interface PageAnimationPreset {
  key: PageAnimationKey;
  label: string;
  description: string;
  // classic 用原来的窗口展开动画，这里只放说明
  classic?: boolean;
  duration: number;
  ease: [number, number, number, number];
  // 详情页进入前、停留、返回首页时的状态
  enter: PageState;
  rest: PageState;
  exit: PageState;
  // 被新页面盖住的页面（首页，或跳到相关应用时的上一页）退到的状态；空对象表示原地不动
  stage: PageState;
  // 首页与详情页之间的压暗层
  scrim: number;
  // 推入的页面左侧是否带投影
  edgeShadow: boolean;
}

// iOS 推入时详情页左边缘的投影：进入渐显、退出渐隐，和位移共用一条曲线，
// 不能用静态 CSS 类，否则页面卸载那一刻阴影会突然消失，跟进入过程不衔接
export const EDGE_SHADOW_ACTIVE = '-24px 0 48px rgba(15, 23, 42, 0.18)';
export const EDGE_SHADOW_NONE = '-24px 0 48px rgba(15, 23, 42, 0)';

export const PAGE_ANIMATIONS: PageAnimationPreset[] = [
  {
    key: 'classic',
    label: '经典窗口展开',
    description: '从点击的应用卡片放大展开成详情页，图标跟着飞过去，关闭时缩回卡片',
    classic: true,
    duration: 0.46,
    ease: [0.22, 1, 0.36, 1],
    enter: {},
    rest: {},
    exit: {},
    stage: {},
    scrim: 0.13,
    edgeShadow: false,
  },
  {
    key: 'ios',
    label: 'iOS 推入',
    description: '新页面从右侧滑入，上一页同步向左退后并压暗，关闭时原路退回',
    duration: 0.48,
    ease: [0.32, 0.72, 0, 1],
    enter: { x: '100%' },
    rest: { x: '0%', y: '0%', opacity: 1, scale: 1, filter: 'blur(0px)' },
    exit: { x: '100%' },
    stage: { x: '-28%' },
    scrim: 0.22,
    edgeShadow: true,
  },
  {
    key: 'sheet',
    label: '底部上滑',
    description: '像 iOS 弹出的面板，从底部滑上来盖住首页，关闭时滑回下方',
    duration: 0.5,
    ease: [0.32, 0.72, 0, 1],
    enter: { y: '100%' },
    rest: { x: '0%', y: '0%', opacity: 1, scale: 1, filter: 'blur(0px)' },
    exit: { y: '100%' },
    stage: {},
    scrim: 0.3,
    edgeShadow: false,
  },
  {
    key: 'fade',
    label: '淡入淡出',
    description: '轻量交叉淡化，几乎没有位移，适合追求安静感',
    duration: 0.32,
    ease: [0.4, 0, 0.2, 1],
    enter: { opacity: 0 },
    rest: { x: '0%', y: '0%', opacity: 1, scale: 1, filter: 'blur(0px)' },
    exit: { opacity: 0 },
    stage: {},
    scrim: 0,
    edgeShadow: false,
  },
  {
    key: 'zoom',
    label: '缩放弹出',
    description: '详情页由小放大弹出，上一页略微放大并虚化',
    duration: 0.42,
    ease: [0.22, 1, 0.36, 1],
    enter: { opacity: 0, scale: 0.9 },
    rest: { x: '0%', y: '0%', opacity: 1, scale: 1, filter: 'blur(0px)' },
    exit: { opacity: 0, scale: 0.92 },
    stage: { scale: 1.04, filter: 'blur(6px)' },
    scrim: 0.12,
    edgeShadow: false,
  },
  {
    key: 'blur',
    label: '模糊溶解',
    description: '页面从模糊中凝实出现，关闭时再化开',
    duration: 0.46,
    ease: [0.22, 1, 0.36, 1],
    enter: { opacity: 0, filter: 'blur(18px)' },
    rest: { x: '0%', y: '0%', opacity: 1, scale: 1, filter: 'blur(0px)' },
    exit: { opacity: 0, filter: 'blur(14px)' },
    stage: { filter: 'blur(8px)' },
    scrim: 0.1,
    edgeShadow: false,
  },
];

export const PAGE_ANIMATION_KEYS = PAGE_ANIMATIONS.map(preset => preset.key);
export const DEFAULT_PAGE_ANIMATION: PageAnimationKey = 'classic';

export const isPageAnimationKey = (value: unknown): value is PageAnimationKey =>
  typeof value === 'string' && PAGE_ANIMATION_KEYS.includes(value as PageAnimationKey);

export interface PageAnimationSettings {
  desktop: PageAnimationKey;
  mobile: PageAnimationKey;
}

// 电脑端和手机端可以各选一套；手机端没单独设置时跟随电脑端，保持一致
let cached: PageAnimationSettings | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<(settings: PageAnimationSettings) => void>();

const apply = (data: { pageAnimation?: unknown; pageAnimationMobile?: unknown } | undefined) => {
  const desktop = isPageAnimationKey(data?.pageAnimation) ? data.pageAnimation : DEFAULT_PAGE_ANIMATION;
  const mobile = isPageAnimationKey(data?.pageAnimationMobile) ? data.pageAnimationMobile : desktop;
  cached = { desktop, mobile };
  listeners.forEach(listener => listener(cached as PageAnimationSettings));
};

const load = () => {
  if (!loading) {
    loading = axios.get(`${getApiUrl()}/settings`)
      .then(response => apply(response.data))
      .catch(() => apply(undefined));
  }
  return loading;
};

// 后台保存后立即生效，不用等重新拉取设置
export const setPageAnimation = (desktop: PageAnimationKey, mobile: PageAnimationKey) =>
  apply({ pageAnimation: desktop, pageAnimationMobile: mobile });

const MOBILE_QUERY = '(max-width: 767px)';

export const usePageAnimation = (): PageAnimationPreset => {
  const [settings, setSettings] = useState<PageAnimationSettings>(cached ?? { desktop: DEFAULT_PAGE_ANIMATION, mobile: DEFAULT_PAGE_ANIMATION });
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches);

  useEffect(() => {
    listeners.add(setSettings);
    if (cached === null) void load();
    const query = window.matchMedia(MOBILE_QUERY);
    const onChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    query.addEventListener('change', onChange);
    return () => {
      listeners.delete(setSettings);
      query.removeEventListener('change', onChange);
    };
  }, []);

  const key = isMobile ? settings.mobile : settings.desktop;
  return PAGE_ANIMATIONS.find(preset => preset.key === key) ?? PAGE_ANIMATIONS[0];
};
