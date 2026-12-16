import React, { createContext, useCallback, useContext, useMemo, useState, useEffect, ReactNode } from 'react';
import axios from 'axios';
import { getApiUrl } from '../utils/api';
import { motion, AnimatePresence } from 'framer-motion';

interface BackgroundContextType {
    enableApiBackground: boolean;
    detailBackgroundUrl: string;
    refreshBackground: () => void;
}

const BackgroundContext = createContext<BackgroundContextType>({
    enableApiBackground: false,
    detailBackgroundUrl: '',
    refreshBackground: () => {}
});
const FALLBACK_BACKGROUND = '/fallback-bg.svg';

export const BackgroundProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [enableApiBackground, setEnableApiBackground] = useState(false);
    const [apiBackgroundUrl, setApiBackgroundUrl] = useState('');
    const [detailBackground, setDetailBackground] = useState<{ url: string; random: boolean } | null>(null);
    const [detailBackgroundUrl, setDetailBackgroundUrl] = useState('');
    const [loaded, setLoaded] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);

    useEffect(() => () => {
        document.body.style.backgroundColor = '';
        document.documentElement.style.backgroundColor = '';
    }, []);

    useEffect(() => {
        let active = true;
        const fetchSettings = async () => {
            try {
                const response = await axios.get(`${getApiUrl()}/settings`);
                if (!active) return;
                const { enableApiBackground: enabled, apiBackgroundUrl } = response.data;
                if (enabled) {
                    const raw = apiBackgroundUrl || 'https://t.mwm.moe/pc';
                    const random = /^https?:\/\//i.test(raw);
                    const url = random
                        ? `${getApiUrl()}/random-bg?v=${Date.now()}`
                        : raw;
                    setLoaded(false);
                    setApiBackgroundUrl(url);
                    setDetailBackground({ url: random ? `${url}&view=detail` : url, random });
                    setEnableApiBackground(true);
                    document.body.style.backgroundColor = 'transparent';
                    document.documentElement.style.backgroundColor = 'transparent';
                } else {
                    setEnableApiBackground(false);
                    setApiBackgroundUrl('');
                    setDetailBackground(null);
                    setLoaded(false);
                    document.body.style.backgroundColor = '';
                    document.documentElement.style.backgroundColor = '';
                }
            } catch (error) {
                if (!active) return;
                setEnableApiBackground(false);
                setDetailBackground(null);
                setLoaded(false);
                document.body.style.backgroundColor = '';
                document.documentElement.style.backgroundColor = '';
                console.error('Background settings failed to load', error);
            }
        };
        fetchSettings();
        return () => { active = false; };
    }, [refreshKey]);

    useEffect(() => {
        if (!detailBackground) {
            setDetailBackgroundUrl('');
            return;
        }
        if (!detailBackground.random) {
            setDetailBackgroundUrl(detailBackground.url);
            return;
        }

        const controller = new AbortController();
        const reader = new FileReader();
        reader.onload = () => {
            const url = reader.result;
            if (controller.signal.aborted || typeof url !== 'string') return;
            const image = new Image();
            image.src = url;
            image.decode().then(() => {
                if (!controller.signal.aborted) setDetailBackgroundUrl(url);
            }).catch(() => { /* Keep the local background if the image is invalid. */ });
        };
        setDetailBackgroundUrl(FALLBACK_BACKGROUND);
        fetch(detailBackground.url, { signal: controller.signal })
            .then(response => {
                if (!response.ok) throw new Error('Failed to load detail background');
                return response.blob();
            })
            .then(blob => {
                if (!controller.signal.aborted) reader.readAsDataURL(blob);
            })
            .catch(() => { /* Use the local background until the photo is ready. */ });
        return () => {
            controller.abort();
            if (reader.readyState === FileReader.LOADING) reader.abort();
        };
    }, [detailBackground]);

    const refreshBackground = useCallback(() => setRefreshKey(previous => previous + 1), []);
    const contextValue = useMemo(() => ({ enableApiBackground, detailBackgroundUrl, refreshBackground }), [enableApiBackground, detailBackgroundUrl, refreshBackground]);
    const handleImageError = async () => {
        setLoaded(false);
        if (apiBackgroundUrl === FALLBACK_BACKGROUND) return;
        // 随机图加载失败时先核对服务端：若后台其实已关闭背景，直接撤掉背景层，
        // 避免缓存里的旧设置让图片闪现一下再被兜底图替换。
        try {
            const response = await axios.get(`${getApiUrl()}/settings`);
            if (!response.data?.enableApiBackground) {
                setEnableApiBackground(false);
                setApiBackgroundUrl('');
                setDetailBackground(null);
                document.body.style.backgroundColor = '';
                document.documentElement.style.backgroundColor = '';
                return;
            }
        } catch {
            // 核对失败就按原逻辑退回兜底图
        }
        setApiBackgroundUrl(FALLBACK_BACKGROUND);
    };

    return (
        <BackgroundContext.Provider value={contextValue}>
            <AnimatePresence>
                {enableApiBackground && (
                    <motion.div
                        key="background-layer"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.35 }}
                        className="pointer-events-none fixed inset-0 z-[-1] overflow-hidden bg-gray-100 dark:bg-gray-900"
                    >
                        <div className="absolute inset-0 z-10 bg-white/70 backdrop-blur-[3px] transition-colors duration-300 dark:bg-gray-900/80" />
                        <motion.img
                            key={apiBackgroundUrl}
                            src={apiBackgroundUrl}
                            initial={{ opacity: 0, scale: 1.025 }}
                            animate={{ opacity: loaded ? 1 : 0, scale: loaded ? 1 : 1.025 }}
                            transition={{ opacity: { duration: 0.45 }, scale: { duration: 0.8, ease: 'easeOut' } }}
                            onLoad={() => setLoaded(true)}
                            onError={handleImageError}
                            className="absolute inset-0 h-full w-full object-cover"
                            alt=""
                            aria-hidden="true"
                        />
                    </motion.div>
                )}
            </AnimatePresence>
            {children}
        </BackgroundContext.Provider>
    );
};

export const useBackground = () => useContext(BackgroundContext);
