import React from 'react';
import { AppData } from '../types';
import { Star, Download, Pin, Monitor, Smartphone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { getAssetUrl } from '../utils/api';
import { useDownload } from './DownloadProvider';

interface AppCardProps {
  app: AppData;
}

const AppCard: React.FC<AppCardProps> = ({ app }) => {
  const navigate = useNavigate();
  const { download } = useDownload();

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    void download({ appId: app.id, appName: app.name, url: app.downloadUrl });
  };

  return (
    <motion.article
      layout="position"
      id={`app-card-${app.id}`}
      whileHover={{ y: -5, scale: 1.01 }}
      whileTap={{ scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 340, damping: 25 }}
      className={`relative flex h-full flex-col gap-3 rounded-[var(--card-radius)] border bg-white p-3.5 shadow-soft transition-colors dark:bg-gray-800 md:p-4 ${app.isPinned ? 'border-primary/30' : 'border-gray-100/90 hover:border-primary/20 dark:border-gray-700 dark:hover:border-primary/40'}`}
    >
      {app.isPinned && (
        <div className="absolute -right-1.5 -top-1.5 rounded-full border-2 border-white bg-primary p-1.5 text-white dark:border-gray-800" title="置顶应用">
          <Pin className="h-3 w-3" />
        </div>
      )}

      <a
        href={`/app/${app.id}`}
        className="flex flex-1 flex-col gap-3 rounded-xl no-underline text-inherit"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          navigate(`/app/${app.id}`, { state: { app } });
        }}
        aria-label={`查看${app.name}详情`}
      >
        <div className="flex flex-1 flex-col items-center gap-3 md:flex-row md:items-start">
          <img
            data-card-icon
            src={getAssetUrl(app.icon)}
            alt={`${app.name}图标`}
            className="h-14 w-14 shrink-0 rounded-2xl bg-gray-100 object-cover md:h-16 md:w-16"
            loading="lazy"
          />
          <div className="flex w-full min-w-0 flex-1 flex-col justify-center gap-1.5 text-center md:text-left">
            <h3 className="truncate text-base font-bold tracking-tight text-gray-900 dark:text-white md:text-[17px]" title={app.name}>{app.name}</h3>
            <div className="flex items-center justify-center gap-1 text-xs text-amber-500 md:justify-start md:text-sm">
              <Star className="h-3.5 w-3.5 fill-current" />
              <span className="font-semibold tabular-nums">{app.rating || '暂无'}</span>
            </div>
            <p className="flex items-center justify-center gap-1.5 text-xs text-gray-500 dark:text-gray-400 md:justify-start">
              {app.platform === 'PC' ? <Monitor className="h-3.5 w-3.5 shrink-0" /> : <Smartphone className="h-3.5 w-3.5 shrink-0" />}
              <span className="truncate">{app.category} · {app.size}</span>
            </p>
          </div>
        </div>
      </a>

      <motion.button
        type="button"
        whileTap={{ scale: 0.96 }}
        onClick={handleDownload}
        className="mt-auto flex w-full items-center justify-center gap-2 rounded-xl bg-primary/10 py-2 text-sm font-semibold text-primary transition-colors hover:bg-primary hover:text-white dark:bg-primary/20 dark:text-primary-400 dark:hover:bg-primary dark:hover:text-white"
      >
        <Download className="h-4 w-4" /> {app.platform === 'PC' ? '下载' : '安装'}
      </motion.button>
    </motion.article>
  );
};

export default AppCard;
