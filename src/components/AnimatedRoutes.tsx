import { useLocation, Routes, Route } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import Home from '../pages/Home';
import AppDetail from '../pages/AppDetail';
import { useBackground } from '../components/BackgroundProvider';
import AppRouteTransition, { type RelatedAppSource } from './AppRouteTransition';
import { useAdminRoute } from '../context/AdminRouteContext';

const Admin = lazy(() => import('../pages/Admin'));
const easeOutCubic = [0.22, 1, 0.36, 1] as const;

const AnimatedRoutes = () => {
  const location = useLocation();
  const adminRoute = useAdminRoute();
  const reduceMotion = useReducedMotion();
  const isHome = location.pathname === '/';
  const isAppRoute = location.pathname.startsWith('/app/');
  const isAdmin = adminRoute !== null && location.pathname.replace(/\/$/, '') === adminRoute;
  const { enableApiBackground } = useBackground();
  const home = useRef<HTMLDivElement>(null);
  const initialLocationKey = useRef(location.key);
  const enteredLocation = useRef(location);
  const relatedSource: RelatedAppSource | undefined = location.state?.relatedSource;
  const returningToDetail = enteredLocation.current.state?.relatedSource?.pageKey === location.key;

  useLayoutEffect(() => {
    if (home.current) home.current.inert = !isHome;
  }, [isHome]);
  useLayoutEffect(() => {
    const scene = home.current;
    if (!scene || !isAppRoute || enteredLocation.current.pathname !== '/') return;
    scene.style.setProperty('--home-stage-origin', `${window.scrollY}px`);
  }, [isAppRoute]);
  useLayoutEffect(() => { enteredLocation.current = location; }, [location]);

  return (
    <>
      <div
        ref={home}
        data-launch-background
        className="home-route-stage"
        style={{
          opacity: isHome ? 1 : 0,
          visibility: isHome || !isAppRoute ? 'visible' : 'hidden',
          filter: reduceMotion || isHome ? 'none' : isAppRoute ? 'blur(var(--app-background-blur))' : 'blur(5px)',
          transform: reduceMotion || isHome ? 'none' : isAppRoute ? 'var(--home-launch-transform)' : 'scale(0.975)',
          pointerEvents: isHome ? 'auto' : 'none',
          transition: reduceMotion ? 'none' : isAppRoute
            ? 'var(--home-launch-out)'
            : 'var(--home-launch-in)',
        }}
        aria-hidden={!isHome}
      >
        <Home />
      </div>
      {!reduceMotion && (
        <div data-launch-scrim={isAppRoute ? 'on' : 'off'} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[35]" />
      )}

      <AnimatePresence mode="sync" initial={false} custom={{ pageKey: location.key, isHome, relatedSource }}>
        {isAppRoute ? (
          <AppRouteTransition
            key={location.pathname}
            pageKey={location.key}
            cardApp={location.state?.app}
            relatedSource={relatedSource}
            initialPage={returningToDetail || location.key === initialLocationKey.current}
          >
            <Routes location={location}>
              <Route path="/app/:id" element={<AppDetail />} />
            </Routes>
          </AppRouteTransition>
        ) : isAdmin && (
          <motion.div
            key={location.pathname}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.965, filter: 'blur(14px)' }}
            animate={{
              opacity: 1,
              scale: 1,
              filter: 'blur(0px)',
              transition: reduceMotion ? { duration: 0.01 } : {
                scale: { type: 'spring', stiffness: 330, damping: 28, mass: 0.9 },
                opacity: { duration: 0.2, ease: easeOutCubic },
                filter: { duration: 0.28, ease: easeOutCubic },
              },
            }}
            exit={reduceMotion ? { opacity: 0, transition: { duration: 0.01 } } : {
              opacity: 0,
              scale: 0.975,
              filter: 'blur(10px)',
              transition: {
                scale: { type: 'spring', stiffness: 340, damping: 30 },
                opacity: { duration: 0.18, ease: 'easeIn' },
                filter: { duration: 0.2 },
              },
            }}
            style={{
              transformOrigin: 'center center',
              willChange: reduceMotion ? 'auto' : 'transform, opacity, filter',
            }}
            className={`fixed inset-0 z-40 overflow-y-auto overscroll-contain ${enableApiBackground ? 'bg-transparent' : 'app-shell'}`}
          >
            <Suspense fallback={
              <div className="app-shell flex min-h-[100dvh] items-center justify-center" role="status">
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
          <a className="text-primary" href="/">返回首页</a>
        </main>
      )}
    </>
  );
};

export default AnimatedRoutes;
