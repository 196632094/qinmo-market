import { ReactNode } from 'react';

// 页面本身不再做过渡动画：首页是常驻的，子页面由 AnimatedRoutes 的覆盖层统一做
// 进入/退出模糊，避免两层动画叠加导致观感失控。
export const PageTransition = ({ children, className = "" }: { children: ReactNode, className?: string }) => (
  <div className={className}>{children}</div>
);
