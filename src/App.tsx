import { BrowserRouter as Router } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './components/Toast';
import ScrollToTop from './components/ScrollToTop';
import BackToTop from './components/BackToTop';
import AnimatedRoutes from './components/AnimatedRoutes';
import { BackgroundProvider } from './components/BackgroundProvider';
import SiteMetaManager from './components/SiteMetaManager';
import AccessGate from './components/AccessGate';
import { DownloadProvider } from './components/DownloadProvider';

function App() {
  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user" transition={{ type: 'spring', stiffness: 300, damping: 26 }}>
        <ToastProvider>
          <AccessGate>
            <DownloadProvider>
              <BackgroundProvider>
                <SiteMetaManager />
                <Router>
                  <ScrollToTop />
                  <BackToTop />
                  <AnimatedRoutes />
                </Router>
              </BackgroundProvider>
            </DownloadProvider>
          </AccessGate>
        </ToastProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}

export default App;
