export const appBasePath = import.meta.env.BASE_URL.replace(/\/$/, '');
export const appPath = (route: string) => `${appBasePath}${route}`;

export const getApiUrl = () => {
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return `${origin}${appPath('/api')}`;
};

// Helper to resolve asset URLs (images, downloads)
// 上传文件由后端在同源 /uploads 下托管，不应拼到 /api/uploads。
export const getAssetUrl = (url?: string) => {
    if (!url) return '';
    const normalized = url.replace(/\\/g, '/').trim();
    if (/^(https?:)?\/\//i.test(normalized) || /^(data|blob):/i.test(normalized)) {
        return normalized;
    }

    const origin = typeof window !== 'undefined' && window.location
        ? window.location.origin.replace(/\/$/, '')
        : '';
    const uploadsMatch = normalized.match(/(?:^|\/)uploads\/.*$/);
    if (uploadsMatch) {
        const uploadPath = uploadsMatch[0].startsWith('/') ? uploadsMatch[0] : `/${uploadsMatch[0]}`;
        return `${origin}${appPath(uploadPath)}`;
    }

    const cleanPath = normalized.startsWith('/') ? normalized : `/${normalized}`;
    return `${origin}${appPath(cleanPath)}`;
};
