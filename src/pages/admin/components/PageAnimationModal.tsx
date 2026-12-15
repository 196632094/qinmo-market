import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, Monitor, Smartphone, X } from 'lucide-react';
import type { PageAnimationKey } from '../../../types';
import { PAGE_ANIMATIONS, type PageAnimationPreset } from '../../../utils/pageAnimations';

export interface AnimationChoice {
  desktop: PageAnimationKey;
  mobile: PageAnimationKey;
}

interface PageAnimationModalProps {
  isOpen: boolean;
  value: AnimationChoice;
  onPreview: (next: AnimationChoice) => void;
  onCancel: () => void;
  onConfirm: (next: AnimationChoice) => void;
}

const REST = { x: '0%', y: '0%', opacity: 1, scale: 1, filter: 'blur(0px)' };
const DEVICES = [
  { key: 'desktop' as const, label: '电脑端', icon: Monitor },
  { key: 'mobile' as const, label: '手机端', icon: Smartphone },
];

// 缩略预览：新页面按预设滑入、停留、再退出，循环播放
const AnimationPreview: React.FC<{ preset: PageAnimationPreset }> = ({ preset }) => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setOpen(current => !current), 1700);
    return () => window.clearInterval(timer);
  }, []);

  const states = preset.classic
    ? { enter: { opacity: 0, scale: 0.5 }, rest: REST, exit: { opacity: 0, scale: 0.5 } }
    : { enter: preset.enter, rest: REST, exit: preset.exit };
  const stage = preset.classic ? {} : preset.stage;

  return (
    <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-700">
      <motion.div
        className="absolute inset-0 flex flex-col gap-1.5 p-2"
        animate={open ? stage : REST}
        transition={{ duration: preset.duration, ease: preset.ease }}
      >
        <span className="h-2 w-8 rounded-full bg-gray-300 dark:bg-gray-500" />
        <span className="h-1.5 w-12 rounded-full bg-gray-200 dark:bg-gray-600" />
        <span className="h-1.5 w-10 rounded-full bg-gray-200 dark:bg-gray-600" />
        <span className="mt-auto h-5 w-full rounded-md bg-gray-200 dark:bg-gray-600" />
      </motion.div>
      <motion.div
        className="absolute inset-0 rounded-lg bg-white shadow-md dark:bg-gray-900"
        initial={false}
        animate={open ? states.rest : states.enter}
        transition={{ duration: preset.duration, ease: preset.ease }}
      >
        <span className="absolute left-2 top-2 h-2 w-9 rounded-full bg-primary/60" />
        <span className="absolute left-2 top-6 h-6 w-6 rounded-lg bg-primary/20" />
        <span className="absolute bottom-2 left-2 right-2 h-4 rounded-md bg-primary/15" />
      </motion.div>
    </div>
  );
};

const PageAnimationModal: React.FC<PageAnimationModalProps> = ({ isOpen, value, onPreview, onCancel, onConfirm }) => {
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const current = value[device];

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
          onClick={onCancel}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            transition={{ type: 'spring', duration: 0.5, bounce: 0.3 }}
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-gray-800"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-gray-100 px-6 py-4 dark:border-gray-700">
              <div>
                <h2 className="text-xl font-bold text-gray-800 dark:text-white">选择动画</h2>
                <p className="mt-0.5 text-xs text-gray-500">电脑端和手机端可以各选一套；点一下立即预览，确定才保存。</p>
              </div>
              <motion.button whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={onCancel} className="rounded-full p-2 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700" aria-label="关闭">
                <X className="h-5 w-5 text-gray-500" />
              </motion.button>
            </div>

            {/* 设备切换 */}
            <div className="shrink-0 px-6 pt-4">
              <div className="flex rounded-xl bg-gray-100 p-1 dark:bg-gray-700" role="tablist" aria-label="选择设备">
                {DEVICES.map(item => {
                  const Icon = item.icon;
                  const selected = device === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setDevice(item.key)}
                      className={`relative flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-colors ${selected ? 'text-primary' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
                    >
                      {selected && <motion.span layoutId="animation-device" className="absolute inset-0 rounded-lg bg-white shadow-sm dark:bg-gray-600" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />}
                      <Icon className="relative h-4 w-4" />
                      <span className="relative">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-6">
              {PAGE_ANIMATIONS.map(preset => {
                const selected = current === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => onPreview({ ...value, [device]: preset.key })}
                    aria-pressed={selected}
                    className={`flex w-full items-center gap-4 rounded-2xl border p-3 text-left transition-colors ${selected ? 'border-primary bg-primary/5' : 'border-gray-200 hover:border-primary/30 dark:border-gray-600'}`}
                  >
                    <AnimationPreview preset={preset} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-800 dark:text-gray-200">{preset.label}</span>
                      <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">{preset.description}</span>
                    </span>
                    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${selected ? 'border-primary bg-primary text-white' : 'border-gray-200 dark:border-gray-600'}`}>
                      {selected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 gap-3 border-t border-gray-100 bg-gray-50 px-6 py-4 dark:border-gray-700 dark:bg-gray-800/50">
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={onCancel}
                className="flex-1 rounded-xl px-4 py-2 font-medium text-gray-600 transition-colors hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                取消
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => onConfirm(value)}
                className="flex-1 rounded-xl bg-primary px-4 py-2 font-medium text-white shadow-lg shadow-primary/30 transition-colors hover:bg-primary/90"
              >
                确定使用
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default PageAnimationModal;
