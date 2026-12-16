import React, { createContext, useContext, useMemo, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle, AlertCircle, Info } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

interface Toast {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastContextType {
  showToast: (message: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const showToast = useCallback((message: string, type: ToastType = 'info') => {
    const id = Date.now().toString();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3000);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);
  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed left-4 right-4 top-4 z-[1300] flex flex-col gap-2 sm:left-auto sm:right-6 sm:w-full sm:max-w-sm">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, x: 50, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 20, scale: 0.9 }}
              layout
              transition={{ type: 'spring', stiffness: 360, damping: 26 }}
              className={`
                pointer-events-auto w-full min-w-0 rounded-2xl border p-4 shadow-lift backdrop-blur-md flex items-center gap-3
                ${toast.type === 'success' ? 'bg-green-50/90 border-green-200 dark:bg-green-900/90 dark:border-green-800 text-green-800 dark:text-green-100' : ''}
                ${toast.type === 'error' ? 'bg-red-50/90 border-red-200 dark:bg-red-900/90 dark:border-red-800 text-red-800 dark:text-red-100' : ''}
                ${toast.type === 'info' ? 'bg-blue-50/90 border-blue-200 dark:bg-blue-900/90 dark:border-blue-800 text-blue-800 dark:text-blue-100' : ''}
              `}
            >
              {toast.type === 'success' && <CheckCircle className="w-5 h-5 shrink-0" />}
              {toast.type === 'error' && <AlertCircle className="w-5 h-5 shrink-0" />}
              {toast.type === 'info' && <Info className="w-5 h-5 shrink-0" />}
              
              <span className="flex-1 text-sm font-medium">{toast.message}</span>
              
              <button 
                onClick={() => removeToast(toast.id)}
                aria-label="关闭通知"
                className="p-1 hover:bg-black/5 dark:hover:bg-white/10 rounded-full transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};
