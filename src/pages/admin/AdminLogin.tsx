import React, { useState } from 'react';
import { Lock, LogIn, KeyRound, ArrowLeft } from 'lucide-react';
import { motion } from 'framer-motion';
import { useAdmin } from './context/AdminContext';
import { getApiUrl } from '../../utils/api';
import { useBackground } from '../../components/BackgroundProvider';
import axios from 'axios';

const API_URL = getApiUrl();

const AdminLogin: React.FC = () => {
  const { login } = useAdmin();
  const { enableApiBackground } = useBackground();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  
  // Recovery State
  const [isRecovery, setIsRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoverySuccess, setRecoverySuccess] = useState<{code: string, msg: string} | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await login(username, password);
    } catch (err: any) {
      if (err.response?.status === 429) {
        setError(err.response.data.message);
      } else {
        setError('用户名或密码错误');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await axios.post(`${API_URL}/recover-password`, { recoveryCode, newPassword });
      setRecoverySuccess({
        msg: res.data.message,
        code: res.data.newRecoveryCode
      });
      // Reset forms
      setRecoveryCode('');
      setNewPassword('');
    } catch (err: any) {
      setError(err.response?.data?.message || '恢复失败');
    } finally {
      setLoading(false);
    }
  };

  if (isRecovery) {
    return (
      <motion.div 
        initial={{ opacity: 0, y: 12, filter: 'blur(2px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        transition={{ type: 'spring', stiffness: 320, damping: 24 }}
        className={`min-h-[100dvh] flex flex-col items-center justify-center px-4 transition-colors duration-300 ${enableApiBackground ? '' : 'app-shell'}`}
      >
        <div className="bg-white dark:bg-gray-800 p-8 rounded-2xl shadow-soft w-full max-w-md text-center border border-gray-100 dark:border-gray-700">
          <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-4">
            <KeyRound className="w-8 h-8 text-red-500" />
          </div>
          <h2 className="text-2xl font-bold text-gray-800 dark:text-white mb-2">密码恢复</h2>
          <p className="text-gray-500 dark:text-gray-400 mb-6">请输入恢复密钥和新密码</p>
          
          {recoverySuccess ? (
            <div className="text-left space-y-4">
              <div className="p-4 bg-green-50 text-green-700 rounded-xl">
                <p className="mb-2 font-bold">{recoverySuccess.msg}</p>
                <p className="text-sm mb-2">请务必保存新的恢复密钥：</p>
                <code className="block bg-white p-2 rounded border border-green-200 font-mono text-center select-all">{recoverySuccess.code}</code>
              </div>
              <button 
                onClick={() => { setIsRecovery(false); setRecoverySuccess(null); }}
                className="w-full bg-primary text-white font-bold py-3 rounded-xl shadow-lg transition-all"
              >
                返回登录
              </button>
            </div>
          ) : (
            <form onSubmit={handleRecovery} className="space-y-4 text-left">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">恢复密钥 (Recovery Code)</label>
                <input 
                  type="text" 
                  value={recoveryCode}
                  onChange={e => setRecoveryCode(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:ring-2 focus:ring-red-500/50 focus:border-red-500 outline-none transition-all font-mono"
                  placeholder="输入服务器生成的密钥"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">新密码</label>
                <input 
                  type="password" 
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:ring-2 focus:ring-red-500/50 focus:border-red-500 outline-none transition-all"
                  placeholder="至少8位字符"
                  required
                />
              </div>
              
              {error && (
                <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                  {error}
                </div>
              )}

              <button 
                type="submit" 
                disabled={loading}
                className="w-full bg-red-500 hover:bg-red-600 text-white font-bold py-3 rounded-xl shadow-lg shadow-red-500/30 transition-all flex items-center justify-center gap-2 disabled:opacity-70"
              >
                {loading ? '恢复中...' : '重置密码'}
              </button>
              
              <button 
                type="button"
                onClick={() => setIsRecovery(false)}
                className="w-full text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 py-2 transition-colors flex items-center justify-center gap-2"
              >
                <ArrowLeft className="w-4 h-4" /> 返回登录
              </button>
            </form>
          )}
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div 
      initial={{ opacity: 0, y: 12, filter: 'blur(2px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ type: 'spring', stiffness: 320, damping: 24 }}
      className={`min-h-[100dvh] flex flex-col items-center justify-center px-4 transition-colors duration-300 ${enableApiBackground ? '' : 'app-shell'}`}
    >
      <div className="bg-white dark:bg-gray-800 p-8 rounded-2xl shadow-soft w-full max-w-md text-center border border-gray-100 dark:border-gray-700">
        <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4">
          <Lock className="w-8 h-8 text-primary" />
        </div>
        <h2 className="text-2xl font-bold text-gray-800 dark:text-white mb-2">后台登录</h2>
        <p className="text-gray-500 dark:text-gray-400 mb-6">请输入管理员账号密码</p>
        
        <form onSubmit={handleSubmit} className="space-y-4 text-left">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">用户名</label>
            <input 
              type="text" 
              value={username}
              onChange={e => setUsername(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:ring-2 focus:ring-primary/50 focus:border-primary outline-none transition-all"
              placeholder="Admin"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">密码</label>
            <input 
              type="password" 
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 focus:ring-2 focus:ring-primary/50 focus:border-primary outline-none transition-all"
              placeholder="••••••"
              required
            />
            <div className="flex justify-end mt-2">
              <button 
                type="button" 
                onClick={() => setIsRecovery(true)}
                className="text-xs text-primary hover:text-primary/80 transition-colors"
              >
                忘记密码？
              </button>
            </div>
          </div>
          
          {error && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
              {error}
            </div>
          )}

          <button 
            type="submit" 
            disabled={loading}
            className="w-full bg-primary hover:bg-primary/90 text-white font-bold py-3 rounded-xl shadow-lg shadow-primary/30 transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {loading ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <LogIn className="w-5 h-5" /> 登录
              </>
            )}
          </button>
        </form>
      </div>
    </motion.div>
  );
};

export default AdminLogin;
