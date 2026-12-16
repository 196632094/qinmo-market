import { Link, useLocation, Routes, Route } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import Home from '../pages/Home';
import AppDetail from '../pages/AppDetail';
import { useBackground } from './BackgroundProvider';
import AppRouteTransition from './AppRouteTransition';
import ClassicRouteTransition, { type RelatedAppSource } from './ClassicRouteTransition';
import { useAdminRoute } from '../context/AdminRouteContext';
import { usePageAnimation, type PageAnimationPreset } from '../utils/pageAnimations';

const Admin = lazy(() => import('../pages/Admin'));
const easeOutCubic = [0.22, 1, 0.36, 1] as const;
// 后台和 404 盖住首页时，首页淡出并虚化
const OVERLAY_STAGE = { opacity: 0, scale: 0.975, filter: 'blur(5px)' };

interface HomeStageProps {
  stageRef: RefObject<HTMLDivElement>;
  preset: PageAnimationPreset;
  isHome: boolean;
  isAppRoute: boolean;
  hidden: boolean;
}

// 经典动画用原来的 CSS 变量驱动；其他预设用 framer-motion，和详情页同一条曲线
const HomeStage = ({ stageRef, preset, isHome, isAppRoute, hidden }: HomeStageProps) => {
  const reduceMotion = useReducedMotion();
  // 动画播完后撤掉 filter：filter 常驻会让 Safari 把整页留在模糊合成层里
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!isHome) {
      setSettled(false);
      return;
    }
    const timer = window.setTimeout(() => setSettled(true), preset.duration * 1000 + 120);
    return () => window.clearTimeout(timer);
  }, [isHome, preset.duration]);

  if (preset.classic) {
    const still = reduceMotion || isHome;
    return (
      <div
        ref={stageRef}
        data-launch-background
        data-home-hidden={isHome ? 'false' : 'true'}
        className="home-route-stage"
        style={{
          opacity: isHome ? 1 : 0,
          visibility: isHome || !isAppRoute ? 'visible' : 'hidden',
          filter: still ? 'none' : isAppRoute ? 'blur(var(--app-background-blur))' : 'blur(5px)',
          transform: still ? 'none' : isAppRoute ? 'var(--home-launch-transform)' : 'scale(0.975)',
          pointerEvents: isHome ? 'auto' : 'none',
          transition: reduceMotion ? 'none' : isAppRoute ? 'var(--home-launch-out)' : 'var(--home-launch-in)',
        }}
        aria-hidden={!isHome}
      >
        <Home />
      </div>
    );
  }

  const stageTarget = isHome ? preset.rest : isAppRoute ? preset.stage : OVERLAY_STAGE;
  return (
    <motion.div
      ref={stageRef}
      className="home-route-stage"
      data-home-hidden={isHome ? 'false' : 'true'}
      data-page-settled={isHome && settled ? 'true' : 'false'}
      initial={false}
      animate={stageTarget}
      transition={reduceMotion ? { duration: 0.01 } : { duration: preset.duration, ease: preset.ease }}
      style={{ visibility: hidden ? 'hidden' : 'visible', pointerEvents: isHome ? 'auto' : 'none' }}
      aria-hidden={!isHome}
    >
      <Home />
    </motion.div>
  );
};

const AnimatedRoutes = () => {
  const location = useLocation();
  const adminRoute = useAdminRoute();
  const reduceMotion = useReducedMotion();
  const isHome = location.pathname === '/';
  const isAppRoute = location.pathname.startsWith('/app/');
  const isAdmin = adminRoute !== null && location.pathname.replace(/\/$/, '') === adminRoute;
  const { enableApiBackground } = useBackground();
  const preset = usePageAnimation();
  const isClassic = Boolean(preset.classic);
  const home = useRef<HTMLDivElement>(null);
  const initialLocationKey = useRef(location.key);
  const enteredLocation = useRef(location);
  // 浏览器后退会回到同一个 location.key，如果它还在退出动画中，React 会把"正在退出的旧页面"
  // 和"重新进来的新页面"当成同一个节点复用，结果就是返回时没有进入动画、甚至点不动。
  // 所以每次路由变化都换一个全新的 key，让返回时一定是一个新实例。
  const navSeq = useRef(0);
  const lastLocationKey = useRef(location.key);
  if (lastLocationKey.current !== location.key) {
    lastLocationKey.current = location.key;
    navSeq.current += 1;
  }
  const presenceKey = `${location.key}-${navSeq.current}`;
  const relatedSource: RelatedAppSource | undefined = location.state?.relatedSource;
  const returningToDetail = enteredLocation.current.state?.relatedSource?.pageKey === location.key;
  // 首页被完全盖住后隐藏，省掉被遮住的整页渲染；回到首页时立刻恢复
  const [covered, setCovered] = useState(false);

  useLayoutEffect(() => {
    if (home.current) home.current.inert = !isHome;
  }, [isHome]);

  useLayoutEffect(() => {
    const scene = home.current;
    if (!scene || !isClassic || !isAppRoute || enteredLocation.current.pathname !== '/') return;
    scene.style.setProperty('--home-stage-origin', `${window.scrollY}px`);
  }, [isAppRoute, isClassic]);

  useLayoutEffect(() => { enteredLocation.current = location; }, [location]);

  useEffect(() => {
    if (isHome || isClassic) {
      setCovered(false);
      return;
    }
    // 等盖住的动画播完再隐藏首页，中途隐藏会看到首页突然消失
    const timer = window.setTimeout(() => setCovered(true), reduceMotion ? 0 : preset.duration * 1000 + 40);
    return () => window.clearTimeout(timer);
  }, [isHome, isClassic, preset.duration, reduceMotion]);

  const stageHidden = reduceMotion ? !isHome : covered && !isHome;
  const presenceData = isClassic ? { pageKey: location.key, isHome, relatedSource } : { isAppRoute };
  const initialPage = returningToDetail || location.key === initialLocationKey.current;
  // 从「猜你喜欢」进到下一个应用再退回来时，这个页面其实一直都在（只是被挤到 stage 位置），
  // 所以新实例应该从 stage 位置滑回来，而不是从右侧重新推入，也不能直接瞬移到位
  const returningStage = returningToDetail && !isClassic ? preset.stage : undefined;

  return (
    <>
      <HomeStage stageRef={home} preset={preset} isHome={isHome} isAppRoute={isAppRoute} hidden={stageHidden} />
      {!reduceMotion && (isClassic || preset.scrim > 0) && (
        isClassic ? (
          <div data-launch-scrim={isAppRoute ? 'on' : 'off'} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[35]" />
        ) : (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[35]"
            initial={false}
            animate={{ opacity: isAppRoute ? 1 : 0 }}
            transition={{ duration: preset.duration, ease: preset.ease }}
            style={{ backgroundColor: `rgb(15 23 42 / ${Math.round(preset.scrim * 100)}%)` }}
          />
        )
      )}

      <AnimatePresence mode="sync" initial={false} custom={presenceData}>
        {isAppRoute ? (
          isClassic ? (
            <ClassicRouteTransition
              key={location.pathname}
              pageKey={location.key}
              cardApp={location.state?.app}
              relatedSource={relatedSource}
              initialPage={initialPage}
            >
              <Routes location={location}>
                <Route path="/app/:id" element={<AppDetail />} />
              </Routes>
            </ClassicRouteTransition>
          ) : (
            <AppRouteTransition key={presenceKey} pageKey={location.key} initialPage={initialPage} returningStage={returningStage}>
              <Routes location={location}>
                <Route path="/app/:id" element={<AppDetail />} />
              </Routes>
            </AppRouteTransition>
          )
        ) : isAdmin && (
          <motion.div
            key={presenceKey}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.965 }}
            animate={{
              opacity: 1,
              scale: 1,
              transition: reduceMotion ? { duration: 0.01 } : {
                scale: { type: 'spring', stiffness: 330, damping: 28, mass: 0.9 },
                opacity: { duration: 0.2, ease: easeOutCubic },
              },
            }}
            exit={reduceMotion ? { opacity: 0, transition: { duration: 0.01 } } : {
              opacity: 0,
              scale: 0.975,
              transition: {
                scale: { type: 'spring', stiffness: 340, damping: 30 },
                opacity: { duration: 0.18, ease: 'easeIn' },
              },
            }}
            style={{
              transformOrigin: 'center center',
              willChange: reduceMotion ? 'auto' : 'transform, opacity',
            }}
            // 这里不能再滚动：后台自己内部有滚动区，外层一旦能滚，底部导航和抽屉（fixed）就会把它撑出滚动条
            className={`fixed inset-0 z-40 overflow-hidden ${enableApiBackground ? 'bg-transparent' : 'app-shell'}`}
          >
            <Suspense fallback={
              <div className="app-shell flex min-h-[100svh] items-center justify-center" role="status">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
                <span className="sr-only">正在加载管理后台</span>
              </div>
            }>
              <Routes location={location}>
                <Route caseSensitive path={adminRoute} element={<Admin />} />
              </Routes>
            </Suspense>
          </motion.div>
        )}
      </AnimatePresence>
      {!isHome && !isAppRoute && !isAdmin && (
        <main className="app-shell fixed inset-0 z-40 grid place-content-center gap-3 text-center">
          <h1 className="text-xl font-bold">页面不存在</h1>
          <Link className="text-primary" to="/">返回首页</Link>
        </main>
      )}
    </>
  );
};

export default AnimatedRoutes;
