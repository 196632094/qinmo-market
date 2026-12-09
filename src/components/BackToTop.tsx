import React, { useState, useEffect } from 'react';
import { ArrowUp } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation } from 'react-router-dom';

const BackToTop: React.FC = () => {
  const { pathname } = useLocation();
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    setIsVisible(false);
    if (pathname !== '/') return;

    let frame = 0;
    const mainContent = document.getElementById('main-content');
    const updateVisibility = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setIsVisible(window.scrollY > 360 || (mainContent?.scrollTop || 0) > 360);
      });
    };

    updateVisibility();
    window.addEventListener('scroll', updateVisibility, { passive: true });
    mainContent?.addEventListener('scroll', updateVisibility, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', updateVisibility);
      mainContent?.removeEventListener('scroll', updateVisibility);
    };
  }, [pathname]);

  const scrollToTop = () => {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    window.scrollTo({ top: 0, behavior });
    document.getElementById('main-content')?.scrollTo({ top: 0, behavior });
  };

  return (
    <AnimatePresence>
      {isVisible && pathname === '/' && (
        <motion.button
          type="button"
          initial={{ opacity: 0, scale: 0.75, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.8, y: 8 }}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.9 }}
          onClick={scrollToTop}
          className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-5 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-primary/20 bg-white/95 text-primary shadow-lift backdrop-blur-md transition-colors hover:bg-primary hover:text-white dark:border-primary/30 dark:bg-gray-800/95 dark:text-primary-400 dark:hover:bg-primary dark:hover:text-white md:bottom-8 md:right-8"
          aria-label="返回顶部"
        >
          <ArrowUp className="h-5 w-5" />
        </motion.button>
      )}
    </AnimatePresence>
  );
};

export default BackToTop;
