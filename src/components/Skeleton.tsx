import React from 'react';

interface SkeletonProps {
  className?: string;
  variant?: 'text' | 'rectangular' | 'circular';
  width?: string | number;
  height?: string | number;
}

export const Skeleton: React.FC<SkeletonProps> = ({
  className = '',
  variant = 'text',
  width,
  height,
}) => {
  const variantClasses = {
    text: 'rounded',
    rectangular: 'rounded-xl',
    circular: 'rounded-full',
  };

  return (
    <div
      aria-hidden="true"
      className={`animate-pulse bg-gray-200/80 dark:bg-gray-700 ${variantClasses[variant]} ${className}`}
      style={{ width, height }}
    />
  );
};

export const AppCardSkeleton: React.FC = () => (
  <div className="flex h-full flex-col gap-3 rounded-[var(--card-radius)] border border-gray-100 bg-white p-3.5 shadow-soft dark:border-gray-700 dark:bg-gray-800 md:p-4" aria-hidden="true">
    <div className="flex flex-1 flex-col items-center gap-3 md:flex-row md:items-start">
      <div className="h-14 w-14 shrink-0 animate-pulse rounded-2xl bg-gray-200/80 dark:bg-gray-700 md:h-16 md:w-16" />
      <div className="flex w-full flex-1 flex-col items-center justify-center gap-2 md:items-start">
        <div className="h-5 w-3/4 animate-pulse rounded bg-gray-200/80 dark:bg-gray-700" />
        <div className="h-3.5 w-12 animate-pulse rounded bg-gray-200/80 dark:bg-gray-700" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-gray-200/80 dark:bg-gray-700" />
      </div>
    </div>
    <div className="h-9 w-full animate-pulse rounded-xl bg-gray-200/80 dark:bg-gray-700" />
  </div>
);

export const AppDetailSkeleton: React.FC = () => (
  <div className="app-shell min-h-[100dvh] pb-20" role="status" aria-label="正在加载应用详情">
    <div className="mx-auto max-w-5xl px-4 py-5 md:px-6 md:py-8">
      <Skeleton width={92} height={20} className="mb-7" />
      <div className="md:flex md:items-start md:gap-10">
        <div className="flex gap-5 md:w-64 md:shrink-0 md:flex-col">
          <Skeleton variant="rectangular" className="h-24 w-24 rounded-3xl md:h-64 md:w-64" />
          <div className="flex-1 space-y-3 pt-1 md:hidden">
            <Skeleton width="72%" height={28} />
            <Skeleton width="42%" height={18} />
            <Skeleton variant="rectangular" width={112} height={38} className="mt-4 rounded-full" />
          </div>
        </div>
        <div className="mt-8 flex-1 md:mt-0">
          <div className="hidden md:block">
            <Skeleton width="46%" height={40} />
            <Skeleton width="62%" height={20} className="mt-4" />
          </div>
          <div className="flex items-center justify-between gap-6 border-y border-gray-100 py-6 dark:border-gray-800 md:justify-start md:border-none md:py-5">
            {[1, 2, 3].map(item => (
              <div key={item} className="flex flex-1 flex-col items-center gap-2 md:flex-none">
                <Skeleton width={72} height={24} />
                <Skeleton width={48} height={12} />
              </div>
            ))}
          </div>
          <div className="mt-8 space-y-3">
            <Skeleton width={110} height={24} />
            <div className="flex gap-4 overflow-hidden">
              {[1, 2, 3].map(item => (
                <Skeleton key={item} variant="rectangular" className="h-72 w-40 shrink-0 rounded-2xl md:h-96 md:w-56" />
              ))}
            </div>
          </div>
          <div className="mt-8 space-y-3 border-b border-gray-100 pb-8 dark:border-gray-800">
            <Skeleton width={96} height={24} />
            <Skeleton width="100%" height={16} />
            <Skeleton width="92%" height={16} />
            <Skeleton width="68%" height={16} />
          </div>
        </div>
      </div>
    </div>
  </div>
);
