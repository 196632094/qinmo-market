import React from 'react';
import { useAdmin } from '../context/AdminContext';
import { Download, Eye } from 'lucide-react';
import { motion } from 'framer-motion';

const StatCard: React.FC<{ title: string; value: number; icon: React.ElementType; delay?: number }> = ({ title, value, icon: Icon, delay = 0 }) => (
  <motion.div 
    initial={{ opacity: 0, y: 16, filter: 'blur(5px)' }}
    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
    transition={{ type: 'spring', stiffness: 300, damping: 24, delay }}
    className="surface-panel flex items-center gap-4 p-6"
  >
    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary-300">
      <Icon className="h-6 w-6" />
    </div>
    <div>
      <p className="text-sm text-gray-500 dark:text-gray-400">{title}</p>
      <h3 className="mt-1 text-3xl font-bold tabular-nums tracking-tight text-gray-900 dark:text-white">{value.toLocaleString()}</h3>
    </div>
  </motion.div>
);

const formatIp = (ip?: string | null) => ip && ip !== '0.0.0.0' ? ip : '未获取';

// 加载中显示转圈，避免数据直接突显
const LoadingRow: React.FC = () => (
  <div className="flex items-center justify-center gap-2 text-gray-400" role="status">
    <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
    <span className="text-sm">正在加载...</span>
  </div>
);

const Dashboard: React.FC = () => {
  const { 
    downloadsTotal, visitsTotal, 
    downloadsList, visitsList,
    downloadsPage,
    visitsPage,
    visitsTotalPages,
    downloadsLoading, visitsLoading,
    fetchDownloads, fetchVisits
  } = useAdmin();

  const formatLocation = (loc: string) => {
    if (!loc || loc === 'Unknown') return '归属地未知';
    
    try {
        // Check for Intl support
        if (typeof Intl === 'undefined' || !Intl.DisplayNames) {
            return loc;
        }

        const countryName = new Intl.DisplayNames(['zh-CN'], { type: 'region' });

        // If it's a 2-letter country code
        if (loc.length === 2 && /^[A-Z]{2}$/.test(loc)) {
            try {
                return countryName.of(loc) || loc;
            } catch (e) {
                return loc;
            }
        }
        // If it contains comma (Country, Region, City)
        if (loc.includes(',')) {
            const parts = loc.split(',').map(s => s.trim());
            if (parts[0].length === 2 && /^[A-Z]{2}$/.test(parts[0])) {
                try {
                    parts[0] = countryName.of(parts[0]) || parts[0];
                    return parts.join(', ');
                } catch (e) {
                    return loc;
                }
            }
        }
    } catch (err) {
        console.warn("Location formatting error:", err);
        return loc;
    }
    return loc;
  };

  return (
    <div className="space-y-6 pb-20 md:pb-0">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard title="总下载量" value={downloadsTotal} icon={Download} delay={0} />
        <StatCard title="总访问量" value={visitsTotal} icon={Eye} delay={0.06} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Downloads Table */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 overflow-hidden flex flex-col h-full">
          <div className="p-6 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center">
            <h3 className="font-bold text-lg text-gray-800 dark:text-white flex items-center gap-2">
              <Download className="w-5 h-5 text-blue-500" /> 下载记录
            </h3>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-6 py-3 font-medium">应用</th>
                  <th className="px-6 py-3 font-medium">IP/归属地</th>
                  <th className="px-6 py-3 font-medium">时间</th>
                  <th className="px-6 py-3 font-medium">系统/浏览器</th>
                  <th className="px-6 py-3 font-medium">设备</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {downloadsLoading && (
                  <tr><td colSpan={5} className="px-6 py-12"><LoadingRow /></td></tr>
                )}
                {!downloadsLoading && Array.isArray(downloadsList) && downloadsList.map((d, i) => (
                  <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                    <td className="px-6 py-4 font-medium text-gray-800 dark:text-white">{d.appName}</td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400">
                        <div>{formatIp(d.ip)}</div>
                        <div className="text-xs text-gray-400">{formatLocation(d.location)}</div>
                    </td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs">{new Date(d.time).toLocaleString()}</td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs">
                        <div>{d.os || 'Unknown'}</div>
                        <div className="text-gray-400">{d.browser}</div>
                    </td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs truncate max-w-[150px]" title={`${d.device || ''} ${d.device_model || ''}`}>
                        <div>{d.device || 'Desktop'}</div>
                        <div className="text-gray-400">{d.device_model}</div>
                      </td>
                    </tr>
                ))}
                {!downloadsLoading && downloadsList.length === 0 && (
                  <tr><td colSpan={5} className="px-6 py-12 text-center text-gray-400">暂无下载记录</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {/* Pagination */}
          <div className="p-4 border-t border-gray-100 dark:border-gray-700 flex justify-between items-center">
            <span className="text-xs text-gray-500">Page {downloadsPage}</span>
            <div className="flex gap-2">
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                disabled={downloadsPage === 1}
                onClick={() => fetchDownloads(downloadsPage - 1)}
                className="px-3 py-1 text-xs rounded-lg border border-gray-200 dark:border-gray-600 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                上一页
              </motion.button>
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                disabled={downloadsList.length < 30}
                onClick={() => fetchDownloads(downloadsPage + 1)}
                className="px-3 py-1 text-xs rounded-lg border border-gray-200 dark:border-gray-600 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                下一页
              </motion.button>
            </div>
          </div>
        </div>

        {/* Visits Table */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 overflow-hidden flex flex-col h-full">
          <div className="p-6 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center">
            <h3 className="font-bold text-lg text-gray-800 dark:text-white flex items-center gap-2">
              <Eye className="w-5 h-5 text-green-500" /> 访问记录
            </h3>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-6 py-3 font-medium">路径</th>
                  <th className="px-6 py-3 font-medium">IP/归属地</th>
                  <th className="px-6 py-3 font-medium">时间</th>
                  <th className="px-6 py-3 font-medium">系统/浏览器</th>
                  <th className="px-6 py-3 font-medium">设备</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {visitsLoading && (
                  <tr><td colSpan={5} className="px-6 py-12"><LoadingRow /></td></tr>
                )}
                {!visitsLoading && Array.isArray(visitsList) && visitsList.map((v, i) => (
                  <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors">
                    <td className="px-6 py-4 font-medium text-gray-800 dark:text-white truncate max-w-[100px]" title={v.path}>{v.path === '/' ? '首页' : v.path}</td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400">
                        <div>{formatIp(v.ip)}</div>
                        <div className="text-xs text-gray-400">{formatLocation(v.location)}</div>
                    </td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs">{new Date(v.time).toLocaleString()}</td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs">
                        <div>{v.os || 'Unknown'}</div>
                        <div className="text-gray-400">{v.browser}</div>
                    </td>
                    <td className="px-6 py-4 text-gray-500 dark:text-gray-400 text-xs truncate max-w-[150px]" title={`${v.device || ''} ${v.device_model || ''}`}>
                        <div>{v.device || 'Desktop'}</div>
                        <div className="text-gray-400">{v.device_model}</div>
                      </td>
                    </tr>
                ))}
                {!visitsLoading && visitsList.length === 0 && (
                  <tr><td colSpan={5} className="px-6 py-12 text-center text-gray-400">暂无访问记录</td></tr>
                )}
              </tbody>
            </table>
          </div>
           {/* Pagination */}
           <div className="p-4 border-t border-gray-100 dark:border-gray-700 flex justify-between items-center">
            <span className="text-xs text-gray-500">Page {visitsPage}</span>
            <div className="flex gap-2">
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                disabled={visitsPage === 1}
                onClick={() => fetchVisits(visitsPage - 1)}
                className="px-3 py-1 text-xs rounded-lg border border-gray-200 dark:border-gray-600 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                上一页
              </motion.button>
              <motion.button 
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                disabled={visitsPage >= visitsTotalPages}
                onClick={() => fetchVisits(visitsPage + 1)}
                className="px-3 py-1 text-xs rounded-lg border border-gray-200 dark:border-gray-600 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                下一页
              </motion.button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
