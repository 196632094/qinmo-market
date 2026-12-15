const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const UAParser = require('ua-parser-js');
const requestIp = require('request-ip');
const geoip = require('geoip-lite');
const ApkReader = require('adbkit-apkreader');
const AppInfoParser = require('app-info-parser');
const yauzl = require('yauzl');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const hpp = require('hpp');
const compression = require('compression');
const crypto = require('crypto');
const { isIP } = require('node:net');

const app = express();
const PORT = Number(process.env.PORT) || 2500;
const HOST = process.env.APPLIANCE_MODE === '1' ? '127.0.0.1' : '0.0.0.0';
const SOCKET_PATH = process.env.SOCKET_PATH;
const GATEWAY_PREFIX = process.env.GATEWAY_PREFIX || '';
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function stripGatewayPrefix(route) {
    if (!GATEWAY_PREFIX) return route;
    if (route === GATEWAY_PREFIX) return '/';
    if (route.startsWith(GATEWAY_PREFIX + '/')) return route.slice(GATEWAY_PREFIX.length);
    if (route.startsWith(GATEWAY_PREFIX + '?')) return '/' + route.slice(GATEWAY_PREFIX.length);
    return route;
}

if (GATEWAY_PREFIX) {
    app.use((req, res, next) => {
        req.url = stripGatewayPrefix(req.url);
        next();
    });
}

app.use(compression()); // 跨境链路上 gzip 能把 500KB 的 JS 压到约 150KB
app.use(helmet({
    // 内网 HTTP 部署时，upgrade-insecure-requests 会把资源请求强制升级到 https 导致加载失败
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            "upgrade-insecure-requests": null,
            // 后台上传预览用 blob: URL，默认 img-src 会把它拦掉导致破图
            "img-src": ["'self'", "data:", "blob:"],
        },
    },
})); // Security Headers
app.use(hpp()); // HTTP Parameter Pollution protection
app.use(cors());
app.use(express.json());
app.set('trust proxy', 1); // Trust only the first proxy (e.g. Nginx/Cloudflare)
// Alternatively, if not behind a proxy but want to fix the error:
// app.set('trust proxy', false); 
// But since we are handling X-Forwarded-For manually in getClientIp, 
// and express-rate-limit complains about 'true' (which means trust ALL hops),
// setting it to 1 (number of hops) is safer and recommended.
app.use(requestIp.mw());

const protectPackageDownloads = (req, res, next) => {
    if (!siteAccessGranted(req)) return res.status(401).json({ message: '请先验证网站访问密码' });
    const file = uploadKey(req.path);
    if (!file) return next();
    const hasPackageExtension = /\.(apk|exe|msi|zip|7z|rar)$/i.test(file);
    const linked = db.apps.filter(app => appDownloadUrls(app).some(url => packageKey(url, req) === file));
    if (!hasPackageExtension && !linked.length) return next();
    res.set('Cache-Control', 'private, no-store');
    const policies = linked.length ? linked.map(app => downloadPolicy(app.id)).filter(Boolean) : [downloadPolicy()].filter(Boolean);
    if (!policies.length || policies.some(policy => isDownloadTokenValid(req.query.downloadToken, policy))) return next();
    return res.status(401).json({ message: 'Download verification required' });
};

app.use('/uploads', protectPackageDownloads, express.static(UPLOADS_DIR, { maxAge: '30d', immutable: true }));
app.use('/api/uploads', protectPackageDownloads, express.static(UPLOADS_DIR, { maxAge: '30d', immutable: true }));

// Middleware: Strict Input Type Validation
const validateInputTypes = (req, res, next) => {
    // Prevent NoSQL/Prototype Pollution via query parameters
    if (req.query) {
        for (const key in req.query) {
            if (typeof req.query[key] !== 'string') {
                // If it's an array (HPP might handle it, but being explicit is good)
                // If we expect string but get array/object, sanitize or reject
                // Simple strategy: cast to string or take first if array
                if (Array.isArray(req.query[key])) {
                    req.query[key] = String(req.query[key][0]);
                } else {
                    req.query[key] = String(req.query[key]);
                }
            }
        }
    }
    next();
};
app.use(validateInputTypes);

// --- Admin Security Configuration ---
const adminPath = path.join(DATA_DIR, 'admin.json');
let adminConfig = null;

// 已有部署直接读取账号；全新部署进入网页初始化向导，不再生成固定口令。
const initAdminConfig = () => {
    if (!fs.existsSync(adminPath)) {
        console.log('Initial setup required. Open the website to create the administrator account.');
        return;
    }
    try {
        adminConfig = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
    } catch (err) {
        console.error('Error reading admin.json. Restore or repair the file before logging in.', err.message);
    }
};

const saveAdminConfig = () => {
    if (!adminConfig) throw new Error('Administrator setup has not been completed');
    fs.writeFileSync(adminPath, JSON.stringify(adminConfig, null, 2), { encoding: 'utf8', mode: 0o600 });
};

initAdminConfig();

// Rate Limiters
// Unix sockets have no peer IP. Use the gateway's client IP when available and a shared limit otherwise.
const socketRateLimit = SOCKET_PATH ? { keyGenerator: req => req.ip || 'fnos-gateway' } : {};
const loginLimiter = rateLimit({
    ...socketRateLimit,
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20, // Limit credential brute-force attempts per IP.
    message: { message: 'Too many login attempts, please try again after 15 minutes' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true, // Do not count successful logins
});

const apiLimiter = rateLimit({
    ...socketRateLimit,
    windowMs: 15 * 60 * 1000,
    max: 100000, // Effectively disabled limit
    standardHeaders: true,
    legacyHeaders: false,
});

app.use('/api/', apiLimiter);

// Auth Middleware
const checkAuth = async (req, res, next) => {
    if (!adminConfig) {
        return res.status(503).json({ message: 'Please complete the initial setup first' });
    }
    const authHeader = req.headers.authorization;
    
    if (!authHeader) {
        return res.status(401).json({ message: 'Unauthorized: No credentials provided' });
    }

    try {
        const credentials = Buffer.from(authHeader.split(' ')[1], 'base64').toString();
        const separator = credentials.indexOf(':');
        if (separator < 0) return res.status(403).json({ message: 'Forbidden: Invalid format' });
        const user = credentials.slice(0, separator);
        const pass = credentials.slice(separator + 1);

        // Reload config to ensure latest data
        if (fs.existsSync(adminPath)) {
             adminConfig = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
        }

        if (user === adminConfig.username) {
            const match = await bcrypt.compare(pass, adminConfig.passwordHash);
            if (match) {
                return next();
            }
        }
        return res.status(403).json({ message: 'Forbidden: Invalid credentials' });
    } catch (e) {
        return res.status(403).json({ message: 'Forbidden: Invalid format' });
    }
};

// First-run setup is available only while admin.json does not exist.
app.get('/api/setup/status', (req, res) => {
    res.json({ required: !fs.existsSync(adminPath) });
});

app.post('/api/setup', loginLimiter, async (req, res) => {
    if (fs.existsSync(adminPath)) {
        return res.status(403).json({ message: 'Initial setup has already been completed' });
    }

    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const recoveryCode = typeof req.body.recoveryCode === 'string' ? req.body.recoveryCode.trim() : '';
    if (username.length < 2 || username.length > 32 || username.includes(':')) {
        return res.status(400).json({ message: '用户名长度需为 2-32 个字符' });
    }
    if (!isPasswordValid(password, 10)) {
        return res.status(400).json({ message: '密码长度需为 10-128 个字符' });
    }
    if (recoveryCode.length < 12 || recoveryCode.length > 128) {
        return res.status(400).json({ message: '安全码长度需为 12-128 个字符' });
    }
    if (password !== req.body.confirmPassword) return res.status(400).json({ message: '两次输入的登录密码不一致' });
    let security;
    try {
        security = await prepareSecurity(req.body.security || {}, getSecuritySettings());
    } catch (error) {
        return res.status(400).json({ message: error.message });
    }

    const config = {
        username,
        passwordHash: await bcrypt.hash(password, 10),
        recoveryCodeHash: await bcrypt.hash(recoveryCode, 10),
        loginAttempts: 0,
        lockedUntil: null
    };

    let created = false;
    try {
        // Exclusive creation prevents two simultaneous setup requests from overwriting each other.
        fs.writeFileSync(adminPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        created = true;
        const title = typeof req.body.siteTitle === 'string' ? req.body.siteTitle.trim().slice(0, 80) : '';
        const settings = { ...db.settings, security };
        if (title) settings.title = title;
        if (typeof req.body.showAdminLink === 'boolean') settings.showAdminLink = req.body.showAdminLink;
        const next = { ...db, settings };
        saveData(next);
        db = next;
        adminConfig = config;
        if (security.sitePasswordEnabled) issueSiteSession(req, res, security);
        const token = Buffer.from(`${username}:${password}`).toString('base64');
        res.status(201).json({ message: '初始化完成', token, adminRoute: security.adminRoute, siteAccessVersion: security.siteAccessVersion });
    } catch (error) {
        if (created) fs.rmSync(adminPath, { force: true });
        if (error.code === 'EEXIST') {
            return res.status(403).json({ message: 'Initial setup has already been completed' });
        }
        console.error('Initial setup failed', error.message);
        res.status(500).json({ message: '初始化失败，请检查数据目录权限' });
    }
});

// Multer Configuration
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    let uploadPath = UPLOADS_DIR;
    
    // Check if category and appName are provided in the body
    // Note: Fields must be appended BEFORE the file in FormData on the client side
    if (req.body.category && req.body.appName) {
        // Sanitize names to prevent directory traversal or invalid chars
        const safeCategory = safeFolderSegment(req.body.category);
        const safeAppName = safeFolderSegment(req.body.appName);

        if (safeCategory && safeAppName) {
            uploadPath = path.join(UPLOADS_DIR, safeCategory, safeAppName);
        }
    }

    // Create directory if it doesn't exist
    if (!fs.existsSync(uploadPath)){
        fs.mkdirSync(uploadPath, { recursive: true });
    }

    cb(null, uploadPath)
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    cb(null, Date.now() + '-' + Math.round(Math.random() * 1E9) + ext)
  }
})
const upload = multer({ storage: storage });

const getUploadUrl = (filePath) => {
    const relativePath = path.relative(UPLOADS_DIR, filePath).split(path.sep).join('/');
    return `/uploads/${relativePath}`;
};

// 目录名只保留中文、字母数字、空格、下划线和短横线，避免路径穿越和非法字符
const safeFolderSegment = (value) => String(value || '').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_\-\s]/g, '').trim();

const formatFileSize = (bytes) => {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    return `${value} B`;
};

// 安装包扩展名 → 系统标识
const PLATFORM_BY_EXTENSION = {
    apk: 'Android', xapk: 'Android', apks: 'Android',
    ipa: 'iOS',
    exe: 'Windows', msi: 'Windows', msix: 'Windows',
    dmg: 'macOS', pkg: 'macOS',
    deb: 'Linux', rpm: 'Linux', appimage: 'Linux', snap: 'Linux', flatpak: 'Linux'
};
const PLATFORMS = ['Android', 'iOS', 'Windows', 'macOS', 'Linux', 'PC'];
// 应用打开/关闭的动画预设，与前端 src/utils/pageAnimations.ts 保持一致
const PAGE_ANIMATIONS = ['classic', 'ios', 'sheet', 'fade', 'zoom', 'blur'];
// 首页应用列表的加载方式，与前端 src/utils/listMode.ts 保持一致
const LIST_MODES = ['page', 'scroll'];

const detectPlatform = (fileName) => {
    const lower = String(fileName || '').toLowerCase();
    if (lower.endsWith('.tar.gz')) return 'Linux';
    const ext = lower.includes('.') ? lower.split('.').pop() : '';
    return PLATFORM_BY_EXTENSION[ext] || '';
};

// 统一平台写法；历史数据里的 PC 归到 Windows，筛选时两边都走这个函数
const normalizePlatform = (value) => {
    const key = String(value || '').trim().toLowerCase();
    if (key === 'android') return 'Android';
    if (key === 'ios' || key === 'iphone' || key === 'ipad') return 'iOS';
    if (key === 'windows' || key === 'win' || key === 'pc') return 'Windows';
    if (key === 'macos' || key === 'mac' || key === 'osx') return 'macOS';
    if (key === 'linux') return 'Linux';
    return '';
};

// Load data
const dataPath = path.join(DATA_DIR, 'data.json');
const analyticsPath = path.join(DATA_DIR, 'analytics.json');

let db = {
    apps: [],
    categories: [],
    banners: [],
    notices: [],
    settings: {},
    submissions: [],
    drafts: []
};

let analytics = {
    downloads: [],
    visits: []
};

const loadData = () => {
    try {
        const data = fs.readFileSync(dataPath, 'utf8');
        db = JSON.parse(data);
        if (Array.isArray(db)) db = { apps: db, categories: [], banners: [], notices: [], settings: {}, submissions: [] };
        if (!db.categories) db.categories = [];
        if (!db.banners) db.banners = [];
        if (!db.notices) db.notices = [];
        if (!db.settings) db.settings = {};
        if (!db.submissions) db.submissions = [];
        if (!db.drafts) db.drafts = [];
        
        // Ensure fields exist
        db.apps.forEach(app => {
            if (!app.comments) app.comments = [];
            if (app.isPinned === undefined) app.isPinned = false;
            if (app.sortOrder === undefined) app.sortOrder = 0;
            if (app.ratingCount === undefined) app.ratingCount = 0;
            if (app.isVisible === undefined) app.isVisible = true; // Default visible

            // Helper to clean URLs (Migration)
            const cleanUrl = (url) => {
                if (!url || typeof url !== 'string') return url;
                if (url.includes('/uploads/')) {
                    // If it's an absolute URL, make it relative
                    // e.g. https://xsal.iepose.cn/uploads/foo.png -> /uploads/foo.png
                    const match = url.match(/\/uploads\/.*$/);
                    return match ? match[0] : url;
                }
                return url;
            };

            app.icon = cleanUrl(app.icon);
            app.downloadUrl = cleanUrl(app.downloadUrl);
            if (app.screenshots) app.screenshots = app.screenshots.map(cleanUrl);

            if (!app.versions) {
                // Migrate old version format to versions array
                app.versions = [{
                    version: app.version || '1.0',
                    code: 1, // Default code
                    size: app.size || '0MB',
                    downloadUrl: cleanUrl(app.downloadUrl) || '',
                    date: app.updatedAt || new Date().toISOString().split('T')[0]
                }];
            } else {
                app.versions.forEach(v => {
                    v.downloadUrl = cleanUrl(v.downloadUrl);
                });
            }
        });

        // Clean Banners
        db.banners.forEach(b => {
            const cleanUrl = (url) => {
                if (!url || typeof url !== 'string') return url;
                if (url.includes('/uploads/')) {
                    const match = url.match(/\/uploads\/.*$/);
                    return match ? match[0] : url;
                }
                return url;
            };
            b.image = cleanUrl(b.image);
            // Ensure sortOrder exists
            if (b.sortOrder === undefined) b.sortOrder = 0;
        });
        
        // Clean Submissions
        db.submissions.forEach(s => {
             const cleanUrl = (url) => {
                if (!url || typeof url !== 'string') return url;
                if (url.includes('/uploads/')) {
                    const match = url.match(/\/uploads\/.*$/);
                    return match ? match[0] : url;
                }
                return url;
            };
            s.icon = cleanUrl(s.icon);
            s.downloadUrl = cleanUrl(s.downloadUrl);
            if (s.screenshots) s.screenshots = s.screenshots.map(cleanUrl);
        });

    } catch (err) {
        console.error("Error reading data.json", err);
        db = { apps: [], categories: [], banners: [], notices: [], settings: {}, submissions: [], drafts: [] };
    }

    try {
        if (fs.existsSync(analyticsPath)) {
            const data = fs.readFileSync(analyticsPath, 'utf8');
            analytics = JSON.parse(data);
        }
    } catch (err) {
        console.error("Error reading analytics.json", err);
    }
};

const saveData = (data = db) => {
    const temporaryPath = `${dataPath}.${process.pid}.tmp`;
    try {
        fs.writeFileSync(temporaryPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(temporaryPath, dataPath);
    } finally {
        fs.rmSync(temporaryPath, { force: true });
    }
};

const saveAnalytics = () => {
    fs.writeFileSync(analyticsPath, JSON.stringify(analytics, null, 2), { encoding: 'utf8', mode: 0o600 });
};

// 首次启动立即创建完整的数据结构，后续备份和恢复不依赖手动建文件。
if (!fs.existsSync(dataPath)) saveData();
if (!fs.existsSync(analyticsPath)) saveAnalytics();
loadData();

// Optional access/download passwords. Only bcrypt hashes are persisted.
const downloadTokens = new Map();
const DOWNLOAD_TOKEN_TTL = 30 * 60 * 1000;
const siteSessionKey = crypto.randomBytes(32);
const SITE_COOKIE_NAME = 'xun-site-session';

function getSecuritySettings() {
    const security = db.settings && db.settings.security ? db.settings.security : {};
    return {
        sitePasswordEnabled: security.sitePasswordEnabled === true,
        downloadPasswordEnabled: security.downloadPasswordEnabled === true,
        sitePasswordHash: security.sitePasswordHash || '',
        downloadPasswordHash: security.downloadPasswordHash || '',
        appPasswordHashes: security.appPasswordHashes || {},
        adminRoute: validAdminRoute(security.adminRoute) ? security.adminRoute : '/xun',
        siteAccessVersion: security.siteAccessVersion || 'initial'
    };
}

function getPublicSecuritySettings() {
    const security = getSecuritySettings();
    return {
        sitePasswordEnabled: security.sitePasswordEnabled,
        downloadPasswordEnabled: security.downloadPasswordEnabled,
        siteAccessVersion: security.siteAccessVersion
    };
}

function siteSignature(nonce, version) {
    return crypto.createHmac('sha256', siteSessionKey).update(`${version}:${nonce}`).digest('hex');
}

function issueSiteSession(req, res, security) {
    const nonce = crypto.randomBytes(24).toString('hex');
    const token = `${nonce}.${siteSignature(nonce, security.siteAccessVersion)}`;
    res.cookie(SITE_COOKIE_NAME, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: GATEWAY_PREFIX + '/' });
}

function requestCookie(req, name) {
    return req.headers.cookie?.split(';').map(item => item.trim())
        .find(item => item.startsWith(name + '='))?.slice(name.length + 1);
}

function siteAccessGranted(req) {
    const security = getSecuritySettings();
    if (!security.sitePasswordEnabled) return true;
    const token = requestCookie(req, SITE_COOKIE_NAME);
    if (!token || !/^[0-9a-f]{48}\.[0-9a-f]{64}$/.test(token)) return false;
    const [nonce, signature] = token.split('.');
    return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(siteSignature(nonce, security.siteAccessVersion), 'hex'));
}

app.use(['/api/apps', '/api/categories', '/api/banners', '/api/notices', '/api/submissions', '/api/download', '/api/access/download', '/api/random-bg'], (req, res, next) => {
    if (siteAccessGranted(req)) return next();
    if (req.headers.authorization) return checkAuth(req, res, next);
    res.set('Cache-Control', 'private, no-store').status(401).json({ message: '请先验证网站访问密码' });
});

function isPasswordValid(value, minimum = 8) {
    return typeof value === 'string' && value.length >= minimum && Buffer.byteLength(value, 'utf8') <= 72;
}

function validAdminRoute(value) {
    return typeof value === 'string' && /^\/[a-z0-9][a-z0-9_-]{1,47}$/.test(value) &&
        !value.startsWith('/api') && !value.startsWith('/uploads') &&
        !['/app', '/assets'].includes(value);
}

function normalizeAdminRoute(value) {
    if (typeof value !== 'string') return '';
    const route = value.trim();
    return route.startsWith('/') ? route : '/' + route;
}

async function prepareSecurity(body, previous) {
    const next = { ...previous };
    for (const key of ['sitePassword', 'downloadPassword']) {
        const password = body[key];
        const confirmation = body[key + 'Confirm'];
        if (password || confirmation) {
            if (!isPasswordValid(password)) throw new Error('密码至少 8 个字符，且不能超过 72 字节');
            if (password !== confirmation) throw new Error('两次输入的密码不一致');
            next[key + 'Hash'] = await bcrypt.hash(password, 10);
        }
        const enabled = key + 'Enabled';
        if (typeof body[enabled] === 'boolean') next[enabled] = body[enabled];
        if (next[enabled] && !next[key + 'Hash']) throw new Error('开启验证前请先设置并确认密码');
    }
    if (body.adminRoute !== undefined) {
        const route = normalizeAdminRoute(body.adminRoute);
        if (!validAdminRoute(route)) throw new Error('后台路径需为 2–48 位的小写字母、数字、短横线或下划线，且不能使用保留路径');
        if (route !== previous.adminRoute && route !== normalizeAdminRoute(body.adminRouteConfirm)) {
            throw new Error('两次输入的后台路径不一致');
        }
        next.adminRoute = route;
    }
    if (next.sitePasswordHash !== previous.sitePasswordHash || next.sitePasswordEnabled !== previous.sitePasswordEnabled) {
        next.siteAccessVersion = crypto.randomUUID();
    }
    return next;
}

function saveSecurity(security) {
    const next = { ...db, settings: { ...db.settings, security } };
    saveData(next);
    db = next;
}

function securityAdminView() {
    const security = getSecuritySettings();
    return {
        ...getPublicSecuritySettings(),
        adminRoute: security.adminRoute,
        sitePasswordSet: Boolean(security.sitePasswordHash),
        downloadPasswordSet: Boolean(security.downloadPasswordHash)
    };
}

function downloadPolicy(appId) {
    const security = getSecuritySettings();
    const appHash = appId === undefined ? '' : security.appPasswordHashes[String(appId)];
    if (appHash) return { scope: `app-${appId}`, hash: appHash };
    return security.downloadPasswordEnabled && security.downloadPasswordHash
        ? { scope: 'global', hash: security.downloadPasswordHash }
        : null;
}

function issueDownloadToken(policy) {
    const now = Date.now();
    for (const [token, { expiresAt }] of downloadTokens) {
        if (expiresAt <= now) downloadTokens.delete(token);
    }
    const token = crypto.randomBytes(32).toString('base64url');
    downloadTokens.set(token, { ...policy, expiresAt: now + DOWNLOAD_TOKEN_TTL });
    return token;
}

function isDownloadTokenValid(token, policy) {
    if (typeof token !== 'string') return false;
    const entry = downloadTokens.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
        downloadTokens.delete(token);
        return false;
    }
    return entry.scope === policy.scope && entry.hash === policy.hash;
}

function revokeDownloadTokens(scopes) {
    for (const [token, entry] of downloadTokens) {
        if (scopes.has(entry.scope)) downloadTokens.delete(token);
    }
}

function uploadKey(value) {
    try {
        const normalized = path.posix.normalize('/' + decodeURIComponent(value).replace(/\\/g, '/').replace(/^\/+/, ''));
        return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    } catch {
        return null;
    }
}

function requestOrigin(req) {
    return `${req.protocol}://${req.get('host')}`;
}

function packageKey(value, req) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
        const origin = requestOrigin(req);
        const url = new URL(value, origin);
        if (url.origin !== origin && url.origin !== SITE_ORIGIN) return null;
        const match = stripGatewayPrefix(url.pathname).match(/^\/(?:api\/)?uploads(\/.*)$/i);
        return match ? uploadKey(match[1]) : null;
    } catch {
        return null;
    }
}

function appDownloadUrls(app) {
    const versions = Array.isArray(app.versions) ? app.versions : [];
    return [app.downloadUrl, ...versions.map(version => version.downloadUrl)];
}

function publicApp(app) {
    if (!downloadPolicy(app.id)) return app;
    const endpoint = `/api/download/${encodeURIComponent(app.id)}/file`;
    return {
        ...app,
        downloadUrl: app.downloadUrl ? endpoint : '',
        versions: Array.isArray(app.versions) ? app.versions.map((version, index) => ({
            ...version,
            downloadUrl: version.downloadUrl ? `${endpoint}?version=${index}` : ''
        })) : app.versions
    };
}

// Helper to parse UA
const parseUA = (uaString) => {
    const parser = new UAParser(uaString);
    return parser.getResult();
};

const ANALYTICS_COOKIE = 'qinmo-analytics';

function isKnownIp(ip) {
    return typeof ip === 'string' && ip !== '0.0.0.0' && ip !== '::' && isIP(ip) !== 0;
}

function getClientIp(req) {
    const candidates = [
        req.get('cf-connecting-ip'),
        req.get('x-client-ip'),
        ...(req.get('x-forwarded-for') || '').split(','),
        req.get('x-real-ip'),
        req.clientIp,
        req.ip,
        req.socket.remoteAddress,
    ];
    for (const candidate of candidates) {
        const ip = candidate?.trim().replace(/^::ffff:/i, '');
        if (isKnownIp(ip)) return ip;
    }
    return null;
}

function analyticsVisitor(req, res) {
    const ip = getClientIp(req);
    if (ip) return { ip };

    // The gateway's Unix socket has no peer IP. Use a browser session only for analytics deduplication.
    let id = requestCookie(req, ANALYTICS_COOKIE);
    if (!id || !/^[a-f0-9]{32}$/.test(id)) {
        id = crypto.randomBytes(16).toString('hex');
        res.cookie(ANALYTICS_COOKIE, id, {
            httpOnly: true,
            sameSite: 'lax',
            secure: req.secure,
            path: GATEWAY_PREFIX + '/',
        });
        res.set('Cache-Control', 'private, no-store');
    }
    return { ip: null, visitorKey: crypto.createHash('sha256').update(id).digest('hex') };
}

function sameAnalyticsVisitor(entry, visitor) {
    return visitor.ip ? entry.ip === visitor.ip : entry.visitorKey === visitor.visitorKey;
}

function analyticsDetails(req, ip) {
    const ua = parseUA(req.get('user-agent'));
    const geo = ip ? geoip.lookup(ip) : null;
    return {
        location: geo ? [geo.country, geo.region, geo.city].filter(Boolean).join(', ') : 'Unknown',
        device: ua.device.type || 'desktop',
        device_model: [ua.device.vendor, ua.device.model].filter(Boolean).join(' ') || 'Unknown',
        browser: [ua.browser.name, ua.browser.version].filter(Boolean).join(' ') || 'Unknown',
        os: [ua.os.name, ua.os.version].filter(Boolean).join(' ') || 'Unknown',
    };
}

function recordVisit(req, res, route) {
    const visitor = analyticsVisitor(req, res);
    const time = new Date().toISOString();
    const today = time.slice(0, 10);
    const visitedToday = analytics.visits.some(entry =>
        (entry.date || entry.time?.slice(0, 10)) === today && sameAnalyticsVisitor(entry, visitor)
    );
    if (visitedToday) return;

    analytics.visits.push({
        ...visitor,
        ...analyticsDetails(req, visitor.ip),
        date: today,
        time,
        path: route,
    });
    saveAnalytics();
}

// Routes

// === Public Routes ===

// 1. Get All Apps (with Sort)
app.get('/api/apps', (req, res) => {
    const { category, search, sort, platform } = req.query;
    // Public responses never include hidden apps, regardless of query parameters.
    let result = db.apps.filter(app => app.isVisible !== false);

    if (category && category !== '全部') {
        // 选中上级分类时，把它的子分类应用一起返回
        const names = categoryBranchNames(category);
        result = result.filter(app => names.has(app.category));
    }

    if (platform && platform !== '全部') {
        const wanted = String(platform).split(',').map(normalizePlatform).filter(Boolean);
        if (wanted.length) result = result.filter(app => wanted.includes(normalizePlatform(app.platform)));
    }

    const lowerSearch = typeof search === 'string' ? search.trim().toLowerCase() : '';
    if (lowerSearch) {
        result = result.filter(app => 
            String(app.name ?? '').toLowerCase().includes(lowerSearch) ||
            String(app.description ?? '').toLowerCase().includes(lowerSearch)
        );
    }

    if (sort) {
        if (sort === 'downloads') {
            result.sort((a, b) => {
                const getNum = (str) => parseInt((str || "0").replace(/[^0-9]/g, '')) || 0;
                return getNum(b.downloads) - getNum(a.downloads);
            });
        } else if (sort === 'rating') {
            result.sort((a, b) => (b.rating || 0) - (a.rating || 0));
        } else if (sort === 'newest') {
            result.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        }
    } else {
        // Default Sort: Pinned First (High Order -> Low Order), then UpdatedAt Desc
        result.sort((a, b) => {
            if (a.isPinned !== b.isPinned) {
                return a.isPinned ? -1 : 1; // Pinned first
            }
            // Sort by sortOrder DESC (High weight first)
            if ((a.sortOrder || 0) !== (b.sortOrder || 0)) {
                return (b.sortOrder || 0) - (a.sortOrder || 0);
            }
            // Finally sort by updatedAt DESC (Newest first)
            return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });
    }

    res.json(result.map(publicApp));
});

// Full application list, including hidden entries, is restricted to administrators.
app.get('/api/xun/apps', checkAuth, (req, res) => {
    const result = [...db.apps].sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        if ((a.sortOrder || 0) !== (b.sortOrder || 0)) return (b.sortOrder || 0) - (a.sortOrder || 0);
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
    res.json(result.map(app => ({ ...app, hasDownloadPassword: Boolean(getSecuritySettings().appPasswordHashes[String(app.id)]) })));
});

// 2. Get App Details
app.get('/api/apps/:id', (req, res) => {
    const app = db.apps.find(a => a.id == req.params.id && a.isVisible !== false);
    if (app) {
        res.json(publicApp(app));
    } else {
        res.status(404).json({ message: 'App not found' });
    }
});

// 3. Get Categories
app.get('/api/categories', (req, res) => {
    if (db.categories.length > 0) {
        res.json([...db.categories]
            .map(category => ({ ...category, parentId: category.parentId ?? null }))
            .sort((a, b) => (b.sort || 0) - (a.sort || 0)));
    } else {
        const categories = [...new Set(db.apps.map(app => app.category))].map((name, id) => ({ id, name, parentId: null }));
        res.json(categories);
    }
});

// 4. Get Banners
app.get('/api/banners', (req, res) => {
    // Sort banners by sortOrder DESC
    const sortedBanners = [...db.banners].sort((a, b) => (b.sortOrder || 0) - (a.sortOrder || 0));
    res.json(sortedBanners);
});

// 5. Login (Secure)
app.post('/api/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body;
    
    // Reload config
    if (fs.existsSync(adminPath)) {
        try {
             adminConfig = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
        } catch (e) { console.error(e); }
    }

    if (!adminConfig) {
        return res.status(503).json({ message: 'Please complete the initial setup first' });
    }

    // Check Lockout
    if (adminConfig.lockedUntil && new Date() < new Date(adminConfig.lockedUntil)) {
        const waitMinutes = Math.ceil((new Date(adminConfig.lockedUntil) - new Date()) / 60000);
        return res.status(429).json({ message: `Account locked. Try again in ${waitMinutes} minutes.` });
    }

    // Check Credentials
    let isValid = false;
    if (username === adminConfig.username) {
        isValid = await bcrypt.compare(password, adminConfig.passwordHash);
    }

    if (isValid) {
        // Reset attempts
        adminConfig.loginAttempts = 0;
        adminConfig.lockedUntil = null;
        saveAdminConfig();
        
        // Return Basic Auth Token (Base64 of user:pass)
        // Client uses this for subsequent requests
        const token = Buffer.from(`${username}:${password}`).toString('base64');
        res.json({ message: 'Login successful', token });
    } else {
        // Handle Failed Attempt
        adminConfig.loginAttempts = (adminConfig.loginAttempts || 0) + 1;
        if (adminConfig.loginAttempts >= 5) {
            adminConfig.lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // Lock for 15 mins
        }
        saveAdminConfig();
        
        res.status(401).json({ message: 'Invalid credentials' });
    }
});

// 5.1 Change Password/Username
app.post('/api/xun/change-password', checkAuth, async (req, res) => {
    const { oldPassword, newPassword, newPasswordConfirm, newUsername } = req.body;
    
    if ((newPassword || newPasswordConfirm) && (!isPasswordValid(newPassword) || newPassword !== newPasswordConfirm)) {
        return res.status(400).json({ message: '请确认新登录密码，至少 8 个字符且两次输入必须一致' });
    }

    // Verify old password
    const match = typeof oldPassword === 'string' && oldPassword && await bcrypt.compare(oldPassword, adminConfig.passwordHash);
    if (!match) {
        return res.status(403).json({ message: '当前管理员密码错误' });
    }

    let changes = false;

    // Update Username
    if (typeof newUsername === 'string' && newUsername.trim() && !newUsername.includes(':') && newUsername.trim() !== adminConfig.username) {
        adminConfig.username = newUsername.trim();
        changes = true;
    }

    // Update Password
    if (newPassword) {
        const salt = await bcrypt.genSalt(10);
        const hash = await bcrypt.hash(newPassword, salt);
        
        adminConfig.passwordHash = hash;
        changes = true;
    }
    
    if (!changes) {
        return res.status(400).json({ message: 'No changes made' });
    }

    adminConfig.loginAttempts = 0;
    adminConfig.lockedUntil = null;
    saveAdminConfig();

    res.json({ message: 'Account updated successfully. Please login again.' });
});

// 5.2 Recover Password (Forgot Password)
app.post('/api/recover-password', loginLimiter, async (req, res) => {
    const { recoveryCode, newPassword } = req.body;
    
    // Reload config
    if (fs.existsSync(adminPath)) {
         adminConfig = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
    }

    if (!adminConfig) {
        return res.status(503).json({ message: 'Please complete the initial setup first' });
    }

    if (!recoveryCode || !newPassword) {
        return res.status(400).json({ message: 'Recovery code and new password required' });
    }
    
    if (newPassword.length < 8) {
        return res.status(400).json({ message: 'New password must be at least 8 characters' });
    }

    const match = await bcrypt.compare(recoveryCode, adminConfig.recoveryCodeHash);
    if (!match) {
        // Add artificial delay to prevent timing attacks / brute force on recovery code
        await new Promise(resolve => setTimeout(resolve, 1000));
        return res.status(401).json({ message: 'Invalid recovery code' });
    }

    // Reset Password
    const salt = await bcrypt.genSalt(10);
    const passHash = await bcrypt.hash(newPassword, salt);
    
    // Rotate Recovery Code
    const newRecoveryCode = crypto.randomBytes(24).toString('base64url');
    const recoveryHash = await bcrypt.hash(newRecoveryCode, salt);

    adminConfig.passwordHash = passHash;
    adminConfig.recoveryCodeHash = recoveryHash;
    adminConfig.loginAttempts = 0;
    adminConfig.lockedUntil = null;
    saveAdminConfig();

    res.json({ 
        message: 'Password reset successfully.', 
        newRecoveryCode: newRecoveryCode,
        info: 'IMPORTANT: A new recovery code has been generated. Please save it immediately!' 
    });
});

// 6. Track Download
app.post('/api/download/:id', (req, res) => {
    const appId = parseInt(req.params.id);
    const appIndex = db.apps.findIndex(a => Number(a.id) === appId && a.isVisible !== false);
    
    if (appIndex === -1) {
        return res.status(404).json({ message: 'App not found' });
    }
    const policy = downloadPolicy(appId);
    if (policy && !isDownloadTokenValid(req.body?.token, policy)) {
        return res.status(401).json({ message: '请先验证下载密码' });
    }

    const visitor = analyticsVisitor(req, res);
    const hasDownloaded = analytics.downloads.some(entry =>
        entry.appId === appId && sameAnalyticsVisitor(entry, visitor)
    );

    if (!hasDownloaded) {
        analytics.downloads.push({
            appId,
            appName: db.apps[appIndex].name,
            ...visitor,
            ...analyticsDetails(req, visitor.ip),
            time: new Date().toISOString(),
        });
        saveAnalytics();

        let currentDownloads = db.apps[appIndex].downloads || "0";
        let num = parseInt(currentDownloads.replace(/[^0-9]/g, ''));
        if (isNaN(num)) num = 0;
        
        if (currentDownloads.includes('万') || currentDownloads.includes('亿')) {
            // Keep legacy format
        } else {
            db.apps[appIndex].downloads = (num + 1).toString();
            saveData();
        }
    }

    res.json({ message: 'Download tracked', unique: !hasDownloaded });
});

// Track Visit
app.post('/api/visit', (req, res) => {
    const route = typeof req.body?.path === 'string' && req.body.path.startsWith('/')
        ? stripGatewayPrefix(req.body.path).slice(0, 1024)
        : '/';
    recordVisit(req, res, route);
    res.json({ success: true });
});

// 7. Post Comment
app.post('/api/apps/:id/comments', (req, res) => {
    const appId = parseInt(req.params.id);
    const appIndex = db.apps.findIndex(a => a.id === appId);
    
    if (appIndex === -1) {
        return res.status(404).json({ message: 'App not found' });
    }

    const { user, content } = req.body;
    if (!user || !content) {
        return res.status(400).json({ message: 'User and content are required' });
    }

    const newComment = {
        id: Date.now().toString(),
        user,
        content,
        date: new Date().toISOString().split('T')[0],
        reply: null // Add reply field
    };

    if (!db.apps[appIndex].comments) {
        db.apps[appIndex].comments = [];
    }
    db.apps[appIndex].comments.unshift(newComment); // Add to top
    saveData();

    res.status(201).json(newComment);
});

// Get Paginated Comments
app.get('/api/apps/:id/comments', (req, res) => {
    const appId = parseInt(req.params.id);
    const app = db.apps.find(a => a.id === appId);
    
    if (!app) {
        return res.status(404).json({ message: 'App not found' });
    }

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const startIndex = (page - 1) * limit;
    const endIndex = page * limit;
    
    const allComments = app.comments || [];
    const results = allComments.slice(startIndex, endIndex);
    
    res.json({
        total: allComments.length,
        page,
        limit,
        totalPages: Math.ceil(allComments.length / limit),
        data: results
    });
});


// Reply to Comment (Admin)
app.post('/api/comments/:appId/:commentId/reply', checkAuth, (req, res) => {
    const appId = parseInt(req.params.appId);
    const appIndex = db.apps.findIndex(a => a.id === appId);
    
    if (appIndex === -1) {
        return res.status(404).json({ message: 'App not found' });
    }

    const commentIndex = db.apps[appIndex].comments.findIndex(c => c.id === req.params.commentId);
    if (commentIndex !== -1) {
        const { replyContent } = req.body;
        db.apps[appIndex].comments[commentIndex].reply = {
            content: replyContent,
            date: new Date().toISOString().split('T')[0]
        };
        saveData();
        res.json(db.apps[appIndex].comments[commentIndex]);
    } else {
        res.status(404).json({ message: 'Comment not found' });
    }
});


// === Protected Routes (Write Access) ===

// Backup Data (admin only; the frontend downloads it with an authenticated request)
app.get('/api/xun/backup', checkAuth, (req, res) => {
    res.download(dataPath, `backup-${new Date().toISOString().split('T')[0]}.json`);
});

// Restore Data
app.post('/api/xun/restore', checkAuth, upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
    }

    try {
        const fileContent = fs.readFileSync(req.file.path, 'utf8');
        const backupData = JSON.parse(fileContent);

        // Basic validation
        if (!Array.isArray(backupData.apps)) {
            throw new Error('Invalid backup format: missing apps array');
        }

        const security = getSecuritySettings();
        // Overwrite db
        db = backupData;
        
        // Ensure defaults
        if (!db.categories) db.categories = [];
        if (!db.banners) db.banners = [];
        if (!db.notices) db.notices = [];
        db.settings = { ...db.settings, security };
        if (!db.submissions) db.submissions = [];
        if (!db.drafts) db.drafts = [];

        saveData();

        // Cleanup uploaded file
        fs.unlinkSync(req.file.path);

        res.json({ message: 'Restore successful' });
    } catch (err) {
        console.error('Restore failed:', err);
        // Cleanup uploaded file
        if (req.file && req.file.path && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        res.status(400).json({ message: 'Restore failed: ' + err.message });
    }
});

// Analytics Data
app.get('/api/analytics', checkAuth, (req, res) => {
    res.json(analytics);
});

// Paginated Analytics - Downloads
app.get('/api/analytics/downloads', checkAuth, (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 30;
    const startIndex = (page - 1) * limit;
    const endIndex = page * limit;
    
    const allDownloads = [...analytics.downloads].reverse();
    const results = allDownloads.slice(startIndex, endIndex);
    
    res.json({
        total: allDownloads.length,
        page,
        limit,
        totalPages: Math.ceil(allDownloads.length / limit),
        data: results
    });
});

// Paginated Analytics - Visits
app.get('/api/analytics/visits', checkAuth, (req, res) => {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 30;
    const startIndex = (page - 1) * limit;
    const endIndex = page * limit;
    
    const knownIpOnly = req.query.knownIpOnly === 'true';
    const allVisits = knownIpOnly ? analytics.visits.filter(visit => isKnownIp(visit.ip)) : [...analytics.visits];
    allVisits.reverse();
    const results = allVisits.slice(startIndex, endIndex);
    
    res.json({
        total: allVisits.length,
        ...(knownIpOnly ? { overallTotal: analytics.visits.length } : {}),
        page,
        limit,
        totalPages: Math.ceil(allVisits.length / limit),
        data: results
    });
});

// Get All Comments (Flattened)
app.get('/api/comments/all', checkAuth, (req, res) => {
    let allComments = [];
    db.apps.forEach(app => {
        if (app.comments) {
            app.comments.forEach(c => {
                allComments.push({ ...c, appName: app.name, appId: app.id });
            });
        }
    });
    // Sort by date descending (using id as rough timestamp proxy or date string)
    allComments.sort((a, b) => parseInt(b.id) - parseInt(a.id));
    res.json(allComments);
});

// Delete Comment
app.delete('/api/comments/:appId/:commentId', checkAuth, (req, res) => {
    const appId = parseInt(req.params.appId);
    const appIndex = db.apps.findIndex(a => a.id === appId);
    
    if (appIndex === -1) {
        return res.status(404).json({ message: 'App not found' });
    }

    const commentIndex = db.apps[appIndex].comments.findIndex(c => c.id === req.params.commentId);
    if (commentIndex !== -1) {
        db.apps[appIndex].comments.splice(commentIndex, 1);
        saveData();
        res.json({ message: 'Comment deleted' });
    } else {
        res.status(404).json({ message: 'Comment not found' });
    }
});

// --- APK Parsing ---
// app-info-parser 能解析资源表（应用名、图标路径）；部分 APK 的资源表格式特殊会抛错，
// 这时退回 adbkit-apkreader 只读清单，再用文件名规则在包里找图标。
const APK_ICON_ENTRY_RE = /(^|\/)res\/.*(ic_launcher|app_icon|icon|logo).*\.(png|webp|jpg|jpeg)$/i;
const APK_ICON_MAX_BYTES = 8 * 1024 * 1024;

const readApkEntries = (filePath) => new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: false }, (err, zip) => {
        if (err) return reject(err);
        const entries = new Map();
        zip.on('entry', entry => {
            if (!entry.fileName.endsWith('/')) entries.set(entry.fileName, entry);
            zip.readEntry();
        });
        zip.on('end', () => resolve({ zip, entries }));
        zip.on('error', reject);
        zip.readEntry();
    });
});

const readZipEntry = (zip, entry) => new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
        if (err) return reject(err);
        const chunks = [];
        stream.on('data', chunk => chunks.push(chunk));
        stream.on('end', () => resolve(Buffer.concat(chunks)));
        stream.on('error', reject);
    });
});

// 优先用清单里解析出的图标路径，取体积最大的一张（通常是高密度版本）
const extractApkIcon = async (filePath, iconPaths) => {
    const { zip, entries } = await readApkEntries(filePath);
    try {
        const usable = entry => entry && entry.uncompressedSize > 0 && entry.uncompressedSize <= APK_ICON_MAX_BYTES;
        let candidates = (iconPaths || []).map(name => entries.get(name)).filter(usable);
        if (!candidates.length) {
            candidates = [...entries.values()].filter(entry => usable(entry) && APK_ICON_ENTRY_RE.test(entry.fileName));
        }
        if (!candidates.length) return null;
        candidates.sort((a, b) => b.uncompressedSize - a.uncompressedSize);
        const best = candidates[0];
        const buffer = await readZipEntry(zip, best);
        return { buffer, ext: path.extname(best.fileName).toLowerCase() || '.png' };
    } finally {
        zip.close();
    }
};

// kind: 'apk' 走资源表 + 清单 + 包内图标；'ipa' 直接读 Info.plist，图标由解析库转换后内联返回
const parsePackageFile = async (filePath, kind) => {
    const { size } = fs.statSync(filePath);
    const info = {
        packageName: '',
        versionName: '',
        versionCode: '',
        label: '',
        icon: null,
        sizeBytes: size,
        size: formatFileSize(size),
        parsed: false
    };

    let iconPaths = [];
    let inlineIcon = '';
    if (kind === 'ipa') {
        try {
            const parsed = await new AppInfoParser(filePath).parse();
            info.packageName = parsed.CFBundleIdentifier || '';
            info.versionName = parsed.CFBundleShortVersionString ? String(parsed.CFBundleShortVersionString) : '';
            info.versionCode = parsed.CFBundleVersion || '';
            info.label = String(parsed.CFBundleDisplayName || parsed.CFBundleName || '').trim();
            inlineIcon = typeof parsed.icon === 'string' ? parsed.icon : '';
        } catch (err) {
            console.error('IPA 解析失败:', err.message);
        }
    } else {
        try {
            const parsed = await new AppInfoParser(filePath).parse();
            info.packageName = parsed.package || '';
            info.versionName = parsed.versionName ? String(parsed.versionName) : '';
            info.versionCode = parsed.versionCode ?? '';
            info.label = typeof parsed.application?.label === 'string' ? parsed.application.label.trim() : '';
            iconPaths = Array.isArray(parsed.application?.icon) ? parsed.application.icon : [];
            inlineIcon = typeof parsed.icon === 'string' ? parsed.icon : '';
        } catch (err) {
            console.error('APK 资源表解析失败，改用清单解析:', err.message);
        }

        if (!info.packageName || !info.versionName) {
            try {
                const manifest = await (await ApkReader.open(filePath)).readManifest();
                info.packageName = info.packageName || manifest.package || '';
                info.versionName = info.versionName || (manifest.versionName ? String(manifest.versionName) : '');
                info.versionCode = info.versionCode || manifest.versionCode || '';
            } catch (err) {
                console.error('APK 清单解析失败:', err.message);
            }
        }

        try {
            info.icon = await extractApkIcon(filePath, iconPaths);
        } catch (err) {
            console.error('APK 图标提取失败:', err.message);
        }
    }

    if (!info.icon && inlineIcon.startsWith('data:image/')) {
        const [meta, base64] = inlineIcon.split(',');
        const ext = (meta.match(/data:image\/(\w+)/) || [])[1] || 'png';
        info.icon = { buffer: Buffer.from(base64, 'base64'), ext: `.${ext}` };
    }

    info.parsed = Boolean(info.packageName || info.versionName || info.icon);
    return info;
};

// Upload with package parsing
app.post('/api/upload', checkAuth, upload.single('file'), async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
    }
    // Store a stable, relative URL regardless of the process working directory or OS.
    const fileUrl = getUploadUrl(req.file.path);
    const filePath = req.file.path;
    const size = formatFileSize(req.file.size);
    const platform = detectPlatform(req.file.originalname) || 'PC';

    let apkInfo = null;
    const kind = /\.apk$/i.test(req.file.originalname) ? 'apk' : /\.ipa$/i.test(req.file.originalname) ? 'ipa' : '';

    if (kind) {
        try {
            const parsed = await parsePackageFile(filePath, kind);
            apkInfo = {
                packageName: parsed.packageName,
                versionCode: parsed.versionCode,
                versionName: parsed.versionName,
                label: parsed.label,
                size: parsed.size,
                sizeBytes: parsed.sizeBytes,
                parsed: parsed.parsed,
                platform: kind === 'ipa' ? 'iOS' : 'Android',
                iconUrl: ''
            };

            if (parsed.icon) {
                const iconPath = path.join(path.dirname(filePath), `icon-${Date.now()}${parsed.icon.ext}`);
                fs.writeFileSync(iconPath, parsed.icon.buffer);
                apkInfo.iconUrl = getUploadUrl(iconPath);
            }

            // Check for duplicates
            const existingApp = db.apps.find(a => a.packageName && a.packageName === apkInfo.packageName);
            if (existingApp) {
                apkInfo.existingAppId = existingApp.id;
                apkInfo.existingAppName = existingApp.name;
                apkInfo.existingVersion = existingApp.version;
            }
        } catch (err) {
            console.error("Error parsing package", err);
        }
    }

    res.json({ url: fileUrl, size, platform, apkInfo });
});

// --- Apps ---
const buildAppRecord = (fields) => {
    let id = Date.now();
    while (db.apps.some(app => Number(app.id) === id)) id += 1;
    const today = new Date().toISOString().split('T')[0];
    return {
        ...fields,
        id,
        isPinned: fields.isPinned || false,
        sortOrder: fields.sortOrder || 0,
        platform: fields.platform || 'Android',
        rating: fields.rating || 0,
        isVisible: fields.isVisible !== false,
        downloads: "0",
        comments: [],
        updatedAt: today,
        versions: fields.versions || [{
            version: fields.version,
            code: 1,
            size: fields.size,
            downloadUrl: fields.downloadUrl,
            date: today
        }]
    };
};

const createApp = (req, res) => {
    const fields = req.body;
    const submissionId = req.params.id;
    let submission;
    if (submissionId !== undefined) {
        submission = db.submissions.find(item => item.id == submissionId);
        if (!submission) return res.status(404).json({ message: '投稿不存在' });
        if (submission.status && submission.status !== 'pending') {
            const published = db.apps.find(app => app.id === submission.publishedAppId);
            if (published) return res.json(published);
            return res.status(409).json({ message: '该投稿已审核' });
        }
    }

    const newApp = buildAppRecord(fields);
    const nextData = { ...db, apps: [...db.apps, newApp] };
    if (submission) {
        nextData.submissions = db.submissions.map(item => item === submission
            ? { ...item, status: 'approved', publishedAppId: newApp.id }
            : item);
    }
    saveData(nextData);
    db = nextData;
    res.status(201).json(newApp);
};

app.post('/api/apps', checkAuth, createApp);

app.put('/api/apps/:id', checkAuth, (req, res) => {
    const index = db.apps.findIndex(a => a.id == req.params.id);
    if (index !== -1) {
        const currentApp = db.apps[index];
        
        // Handle Version History
        // If version or downloadUrl changed, add to history
        const newVersion = req.body.version;
        const newDownloadUrl = req.body.downloadUrl;
        
        // Check if we have a new version that differs from the current one
        // We only add to history if it's explicitly a new version upload
        // The frontend sends `version` and `downloadUrl` in top-level fields
        if (newVersion && newVersion !== currentApp.version) {
            const versionObj = {
                version: newVersion,
                code: Date.now(), // Simple version code generation
                size: req.body.size || currentApp.size,
                downloadUrl: newDownloadUrl || currentApp.downloadUrl,
                date: new Date().toISOString().split('T')[0]
            };
            
            if (!currentApp.versions) currentApp.versions = [];
            
            // Add new version to top
            currentApp.versions.unshift(versionObj);
        } else if (!currentApp.versions || currentApp.versions.length === 0) {
             // Initialize versions if empty with current
             currentApp.versions = [{
                version: currentApp.version,
                code: 1,
                size: currentApp.size,
                downloadUrl: currentApp.downloadUrl,
                date: currentApp.updatedAt
             }];
        }

        // Merge updates
        db.apps[index] = { ...db.apps[index], ...req.body };
        
        // Ensure versions array is preserved/updated (req.body might not have it or have stale one)
        // actually ...req.body might overwrite versions if we are not careful
        // But AppModal doesn't send versions, so it should be fine.
        // However, if we modified currentApp.versions above, we need to make sure it sticks.
        db.apps[index].versions = currentApp.versions;
        
        // If versions array is provided explicitly (e.g. reordering), use it
        if (req.body.versions && req.body.versions.length > 0) {
             // If frontend explicitly sent versions, trust it? 
             // Currently frontend doesn't edit versions list directly.
        }

        saveData();
        res.json(db.apps[index]);
    } else {
        res.status(404).json({ message: 'App not found' });
    }
});

app.post('/api/apps/:id/rate', (req, res) => {
    const appId = parseInt(req.params.id);
    const appIndex = db.apps.findIndex(a => a.id === appId);
    
    if (appIndex === -1) {
        return res.status(404).json({ message: 'App not found' });
    }

    const { score } = req.body;
    if (!score || score < 1 || score > 5) {
        return res.status(400).json({ message: 'Invalid score (1-5)' });
    }

    const app = db.apps[appIndex];
    const currentRating = app.rating || 0;
    const currentCount = app.ratingCount || 0;
    const currentSum = currentRating * (currentCount || 1); // Approximate if count missing, or 0

    // If it was a legacy app with rating but no count, assume count=1
    const actualCount = app.ratingCount !== undefined ? app.ratingCount : (app.rating ? 1 : 0);
    const actualSum = app.rating ? (app.rating * actualCount) : 0;

    const newCount = actualCount + 1;
    const newSum = actualSum + score;
    const newRating = Number((newSum / newCount).toFixed(1));

    db.apps[appIndex].rating = newRating;
    db.apps[appIndex].ratingCount = newCount;
    
    saveData();
    res.json({ rating: newRating, ratingCount: newCount });
});

app.delete('/api/apps/:id', checkAuth, (req, res) => {
    const index = db.apps.findIndex(a => a.id == req.params.id);
    if (index !== -1) {
        const appToDelete = db.apps[index];

        // Helper to delete file by URL
        const deleteFileByUrl = (url) => {
            if (!url || typeof url !== 'string') return;
            try {
                if (url.includes('/uploads/')) {
                    const filename = url.split('/uploads/').pop();
                    if (filename) {
                        const filePath = path.join(UPLOADS_DIR, filename);
                        if (fs.existsSync(filePath)) {
                            fs.unlinkSync(filePath);
                        }
                    }
                }
            } catch (err) {
                console.error(`Error deleting file for url ${url}:`, err);
            }
        };

        // Delete Files
        deleteFileByUrl(appToDelete.icon);
        deleteFileByUrl(appToDelete.downloadUrl);
        if (appToDelete.versions && Array.isArray(appToDelete.versions)) {
            appToDelete.versions.forEach(v => deleteFileByUrl(v.downloadUrl));
        }
        if (appToDelete.screenshots && Array.isArray(appToDelete.screenshots)) {
            appToDelete.screenshots.forEach(s => deleteFileByUrl(s));
        }

        // Delete App Directory
        try {
            if (appToDelete.category && appToDelete.name) {
                 const safeCategory = appToDelete.category.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_\-\s]/g, '').trim();
                 const safeAppName = appToDelete.name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_\-\s]/g, '').trim();
                 if (safeCategory && safeAppName) {
                      const appDir = path.join(UPLOADS_DIR, safeCategory, safeAppName);
                     if (fs.existsSync(appDir)) {
                         fs.rmSync(appDir, { recursive: true, force: true });
                         console.log(`Deleted directory: ${appDir}`);
                     }
                 }
            }
        } catch (err) {
            console.error("Error deleting app directory", err);
        }

        const deletedApp = db.apps.splice(index, 1);
        saveData();
        res.json(deletedApp);
    } else {
        res.status(404).json({ message: 'App not found' });
    }
});

// --- Drafts ---
app.get('/api/xun/drafts', checkAuth, (req, res) => {
    const drafts = [...db.drafts].sort((a, b) => new Date(b.savedAt || 0) - new Date(a.savedAt || 0));
    res.json(drafts);
});

app.post('/api/xun/drafts', checkAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const fields = { ...body };
    const hasId = fields.id !== undefined && fields.id !== null && fields.id !== '';
    const id = hasId ? Number(fields.id) : null;
    delete fields.id;
    const savedAt = new Date().toISOString();

    if (id !== null) {
        const index = db.drafts.findIndex(draft => Number(draft.id) === id);
        if (index === -1) return res.status(404).json({ message: '草稿不存在' });
        db.drafts[index] = { ...db.drafts[index], ...fields, id, savedAt };
        saveData();
        return res.json(db.drafts[index]);
    }

    const draft = { ...fields, id: Date.now(), savedAt };
    db.drafts.push(draft);
    saveData();
    res.status(201).json(draft);
});

app.delete('/api/xun/drafts/:id', checkAuth, (req, res) => {
    const index = db.drafts.findIndex(draft => String(draft.id) === String(req.params.id));
    if (index === -1) return res.status(404).json({ message: '草稿不存在' });
    db.drafts.splice(index, 1);
    saveData();
    res.json({ message: '草稿已删除' });
});

// 草稿批量操作：删除、批量改分类/系统标识、直接发布
app.post('/api/xun/drafts/batch', checkAuth, (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(id => Number.isFinite(id)) : [];
    const action = req.body.action;
    const selected = db.drafts.filter(draft => ids.includes(Number(draft.id)));
    if (!selected.length) return res.status(404).json({ message: '没有选中草稿' });

    if (action === 'delete') {
        db.drafts = db.drafts.filter(draft => !ids.includes(Number(draft.id)));
        saveData();
        return res.json({ updated: selected.length });
    }

    if (action === 'update') {
        const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
        const platform = typeof req.body.platform === 'string' ? req.body.platform.trim() : '';
        if (!category && !platform) return res.status(400).json({ message: '请选择要修改的分类或系统' });
        if (category && !db.categories.some(item => item.name === category)) return res.status(400).json({ message: '分类不存在' });
        if (platform && !PLATFORMS.includes(platform)) return res.status(400).json({ message: '系统标识无效' });
        const savedAt = new Date().toISOString();
        db.drafts = db.drafts.map(draft => ids.includes(Number(draft.id))
            ? { ...draft, ...(category ? { category } : {}), ...(platform ? { platform } : {}), savedAt }
            : draft);
        saveData();
        return res.json({ updated: selected.length });
    }

    if (action === 'publish') {
        const published = [];
        for (const draft of selected) {
            const { id, sourceFile, savedAt, ...fields } = draft;
            // 逐个入库，保证同一毫秒创建的多个应用也能拿到不重复的 ID
            const app = buildAppRecord(fields);
            db.apps.push(app);
            published.push(app);
        }
        db.drafts = db.drafts.filter(draft => !ids.includes(Number(draft.id)));
        saveData();
        return res.json({ published: published.length });
    }

    return res.status(400).json({ message: '未知操作' });
});

// --- Import a local package folder ---
const IMPORT_FILE_RE = /\.(apk|xapk|apks|ipa|exe|msi|msix|dmg|pkg|deb|rpm|appimage|snap|flatpak|zip|7z|rar)$/i;
const IMPORT_MAX_FILES = 200;
const IMPORT_MAX_DEPTH = 4;

const collectPackageFiles = (folder, depth = 0, found = []) => {
    if (depth > IMPORT_MAX_DEPTH || found.length >= IMPORT_MAX_FILES) return found;
    let entries = [];
    try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch (err) {
        console.error('读取文件夹失败:', folder, err.message);
        return found;
    }
    for (const entry of entries) {
        if (found.length >= IMPORT_MAX_FILES) break;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) collectPackageFiles(full, depth + 1, found);
        else if (entry.isFile() && (IMPORT_FILE_RE.test(entry.name) || /\.tar\.gz$/i.test(entry.name))) found.push(full);
    }
    return found;
};

app.post('/api/xun/import-folder', checkAuth, async (req, res) => {
    const rawPath = typeof req.body.path === 'string' ? req.body.path.trim() : '';
    const mode = req.body.mode === 'publish' ? 'publish' : 'draft';
    const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
    if (!rawPath) return res.status(400).json({ message: '请输入文件夹路径' });
    if (!category) return res.status(400).json({ message: '请选择分类' });
    if (!db.categories.some(item => item.name === category)) return res.status(400).json({ message: '分类不存在' });

    const folder = path.resolve(rawPath);
    let stats;
    try {
        stats = fs.statSync(folder);
    } catch {
        return res.status(404).json({ message: '文件夹不存在或无法访问' });
    }
    if (!stats.isDirectory()) return res.status(400).json({ message: '该路径不是文件夹' });

    const files = collectPackageFiles(folder);
    const items = [];
    let imported = 0;

    for (const file of files) {
        const fileName = path.basename(file);
        try {
            const kind = /\.apk$/i.test(fileName) ? 'apk' : /\.ipa$/i.test(fileName) ? 'ipa' : '';
            const parsed = kind ? await parsePackageFile(file, kind) : null;
            const packageName = parsed ? parsed.packageName : '';
            const version = parsed ? parsed.versionName : '';
            const name = (parsed && parsed.label) || fileName.replace(/\.(tar\.gz|[^.]+)$/i, '');
            const size = parsed ? parsed.size : formatFileSize(fs.statSync(file).size);
            const platform = detectPlatform(fileName) || 'PC';

            const duplicated = db.apps.some(app => packageName
                ? app.packageName === packageName && (app.version || '') === version
                : app.name === name && app.size === size)
                || db.drafts.some(draft => draft.sourceFile === file
                    || (packageName && draft.packageName === packageName && (draft.version || '') === version));
            if (duplicated) {
                items.push({ file: fileName, status: 'skipped', reason: '已存在相同安装包' });
                continue;
            }

            const targetDir = path.join(UPLOADS_DIR, safeFolderSegment(category) || 'Uncategorized', safeFolderSegment(name) || 'Unnamed');
            fs.mkdirSync(targetDir, { recursive: true });
            const target = path.join(targetDir, `${Date.now()}-${fileName.replace(/[^\w.\-\u4e00-\u9fa5 ]/g, '_')}`);
            await fs.promises.copyFile(file, target);

            let iconUrl = '';
            if (parsed && parsed.icon) {
                const iconPath = path.join(targetDir, `icon-${Date.now()}${parsed.icon.ext}`);
                fs.writeFileSync(iconPath, parsed.icon.buffer);
                iconUrl = getUploadUrl(iconPath);
            }

            const entry = {
                name,
                description: '',
                category,
                developer: '',
                version,
                size,
                icon: iconUrl,
                downloadUrl: getUploadUrl(target),
                screenshots: [],
                platform,
                packageName,
                isPinned: false,
                sortOrder: 0,
                isVisible: true
            };

            if (mode === 'publish') {
                db.apps.push(buildAppRecord(entry));
            } else {
                db.drafts.push({ ...entry, sourceFile: file, id: Date.now(), savedAt: new Date().toISOString() });
            }
            imported += 1;
            items.push({ file: fileName, status: 'imported', name, version, size, parsed: Boolean(parsed && parsed.parsed) });
        } catch (err) {
            console.error('导入安装包失败:', file, err.message);
            items.push({ file: fileName, status: 'failed', reason: err.message });
        }
    }

    if (imported > 0) saveData();
    res.json({
        mode,
        total: files.length,
        imported,
        skipped: items.filter(item => item.status === 'skipped').length,
        failed: items.filter(item => item.status === 'failed').length,
        truncated: files.length >= IMPORT_MAX_FILES,
        items
    });
});

// --- Submissions ---
app.post('/api/submissions/:id/approve', checkAuth, createApp);

app.get('/api/submissions', checkAuth, (req, res) => {
    if (!db.submissions) db.submissions = [];
    const { page = '1', limit = '30', search = '', status = 'pending' } = req.query;
    const p = parseInt(page); const l = parseInt(limit);
    const s = (search || '').toString().toLowerCase();
    const st = (status || 'pending').toString();

    let all = [...db.submissions];
    if (st) all = all.filter(sub => (sub.status || 'pending') === st);
    if (s) all = all.filter(sub =>
        (sub.name || '').toLowerCase().includes(s) ||
        (sub.developer || '').toLowerCase().includes(s) ||
        (sub.category || '').toLowerCase().includes(s)
    );

    const total = all.length;
    const start = (p - 1) * l;
    const data = all.slice(start, start + l);
    res.json({ total, page: p, limit: l, totalPages: Math.ceil(total / l), data });
});

app.post('/api/submissions', upload.fields([{ name: 'icon', maxCount: 1 }, { name: 'apk', maxCount: 1 }, { name: 'screenshots', maxCount: 5 }]), (req, res) => {
    // Public endpoint
    const { name, description, category, developer, version, size, platform } = req.body;
    
    const files = req.files;
    const iconFile = files['icon'] ? files['icon'][0] : null;
    const apkFile = files['apk'] ? files['apk'][0] : null;
    const screenshotFiles = files['screenshots'] || [];

    const getUrl = (file) => file ? getUploadUrl(file.path) : '';

    const newSubmission = {
        id: Date.now(),
        name,
        description,
        category,
        developer,
        version,
        size,
        icon: getUrl(iconFile),
        downloadUrl: getUrl(apkFile),
        screenshots: screenshotFiles.map(f => getUrl(f)),
        status: 'pending',
        platform: platform === 'PC' ? 'PC' : 'Android',
        date: new Date().toISOString()
    };

    if (!db.submissions) db.submissions = [];
    db.submissions.push(newSubmission);
    saveData();

    res.status(201).json({ message: 'Submission received', id: newSubmission.id });
});

app.put('/api/submissions/:id', checkAuth, (req, res) => {
    if (!db.submissions) db.submissions = [];
    const index = db.submissions.findIndex(s => s.id == req.params.id);
    if (index !== -1) {
        db.submissions[index] = { ...db.submissions[index], ...req.body };
        saveData();
        res.json(db.submissions[index]);
    } else {
        res.status(404).json({ message: 'Submission not found' });
    }
});

app.delete('/api/submissions/:id', checkAuth, (req, res) => {
    if (!db.submissions) db.submissions = [];
    const index = db.submissions.findIndex(s => s.id == req.params.id);
    if (index !== -1) {
        const sub = db.submissions[index];
        // Clean up files if rejected/deleted
        // ... (Reuse delete logic if needed, but maybe safer to keep manually or impl later)
        
        db.submissions.splice(index, 1);
        saveData();
        res.json({ message: 'Submission deleted' });
    } else {
        res.status(404).json({ message: 'Submission not found' });
    }
});

// --- Categories ---
// 分类最多三级：顶级(1) → 二级(2) → 三级(3)。应用按分类名归属，所以分类名保持全局唯一。
const CATEGORY_MAX_LEVEL = 3;

function categoryChildren(id) {
    return db.categories.filter(category => category.parentId != null && String(category.parentId) === String(id));
}

// 分类自身所在的层级，顶级为 1
function categoryLevel(id) {
    let level = 0;
    let current = db.categories.find(category => String(category.id) === String(id));
    const seen = new Set();
    while (current && !seen.has(String(current.id))) {
        seen.add(String(current.id));
        level += 1;
        current = current.parentId == null ? null : db.categories.find(category => String(category.id) === String(current.parentId));
    }
    return level;
}

// 以该分类为根的子树共有几层
function categoryHeight(id, seen = new Set()) {
    if (seen.has(String(id))) return 1;
    seen.add(String(id));
    const children = categoryChildren(id);
    return children.length ? 1 + Math.max(...children.map(child => categoryHeight(child.id, seen))) : 1;
}

// 分类名 + 全部后代分类名，用于按上级分类筛选应用
function categoryBranchNames(name) {
    const names = new Set([name]);
    const queue = db.categories.filter(category => category.name === name).map(category => category.id);
    while (queue.length) {
        const parentId = queue.shift();
        categoryChildren(parentId).forEach(child => {
            if (names.has(child.name)) return;
            names.add(child.name);
            queue.push(child.id);
        });
    }
    return names;
}

// 校验上级分类，返回 { parentId } 或 { error }
function resolveCategoryParent(rawParentId, selfId) {
    if (rawParentId === undefined || rawParentId === null || rawParentId === '') return { parentId: null };
    const parent = db.categories.find(category => String(category.id) === String(rawParentId));
    if (!parent) return { error: '上级分类不存在' };
    if (selfId != null && String(parent.id) === String(selfId)) return { error: '不能把分类设为自己的上级' };
    const height = selfId == null ? 1 : categoryHeight(selfId);
    if (categoryLevel(parent.id) + height > CATEGORY_MAX_LEVEL) return { error: `分类最多支持 ${CATEGORY_MAX_LEVEL} 级` };
    return { parentId: parent.id };
}

app.post('/api/categories', checkAuth, (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ message: '请输入分类名称' });
    if (db.categories.some(item => item.name === name)) {
        return res.status(409).json({ message: '分类名称已存在' });
    }
    const parent = resolveCategoryParent(req.body.parentId, null);
    if (parent.error) return res.status(400).json({ message: parent.error });
    const newCat = { ...req.body, id: Date.now(), name, parentId: parent.parentId };
    db.categories.push(newCat);
    saveData();
    res.status(201).json(newCat);
});

app.put('/api/categories/:id', checkAuth, (req, res) => {
    const index = db.categories.findIndex(c => c.id == req.params.id);
    if (index !== -1) {
        const category = db.categories[index];
        let name = category.name;
        if (req.body.name !== undefined) {
            name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        }
        if (!name) return res.status(400).json({ message: '请输入分类名称' });
        if (name !== category.name && db.categories.some(item => item.name === name)) {
            return res.status(409).json({ message: '分类名称已存在' });
        }
        let parentId = category.parentId ?? null;
        if (req.body.parentId !== undefined) {
            const parent = resolveCategoryParent(req.body.parentId, category.id);
            if (parent.error) return res.status(400).json({ message: parent.error });
            parentId = parent.parentId;
        }
        const updatedCategory = { ...category, ...req.body, id: category.id, name, parentId };
        const categories = [...db.categories];
        categories[index] = updatedCategory;
        const nextData = { ...db, categories };
        if (name !== category.name) {
            const rename = item => item.category === category.name ? { ...item, category: name } : item;
            nextData.apps = db.apps.map(rename);
            nextData.submissions = db.submissions.map(rename);
            nextData.drafts = db.drafts.map(rename);
        }
        saveData(nextData);
        db = nextData;
        res.json(updatedCategory);
    } else {
        res.status(404).json({ message: 'Category not found' });
    }
});

app.delete('/api/categories/:id', checkAuth, (req, res) => {
    const index = db.categories.findIndex(c => c.id == req.params.id);
    if (index !== -1) {
        if (categoryChildren(db.categories[index].id).length) {
            return res.status(409).json({ message: '请先删除该分类下的子分类' });
        }
        db.categories.splice(index, 1);
        saveData();
        res.json({ message: 'Category deleted' });
    } else {
        res.status(404).json({ message: 'Category not found' });
    }
});

// --- Banners ---
app.post('/api/banners', checkAuth, (req, res) => {
    const newBanner = { 
        id: Date.now(), 
        ...req.body,
        actionType: req.body.actionType || 'none',
        actionValue: req.body.actionValue || ''
    };
    db.banners.push(newBanner);
    saveData();
    res.status(201).json(newBanner);
});

app.put('/api/banners/:id', checkAuth, (req, res) => {
    const index = db.banners.findIndex(b => b.id == req.params.id);
    if (index !== -1) {
        db.banners[index] = { 
            ...db.banners[index], 
            ...req.body,
            actionType: req.body.actionType || db.banners[index].actionType || 'none',
            actionValue: req.body.actionValue !== undefined ? req.body.actionValue : db.banners[index].actionValue
        };
        saveData();
        res.json(db.banners[index]);
    } else {
        res.status(404).json({ message: 'Banner not found' });
    }
});

app.delete('/api/banners/:id', checkAuth, (req, res) => {
    const index = db.banners.findIndex(b => b.id == req.params.id);
    if (index !== -1) {
        db.banners.splice(index, 1);
        saveData();
        res.json({ message: 'Banner deleted' });
    } else {
        res.status(404).json({ message: 'Banner not found' });
    }
});

// --- Notices ---
app.get('/api/notices', (req, res) => {
    const activeNotices = db.notices ? db.notices.filter(n => n.enabled) : [];
    res.json(activeNotices);
});

app.get('/api/xun/notices', checkAuth, (req, res) => {
    res.json(db.notices || []);
});

app.post('/api/notices', checkAuth, (req, res) => {
    const newNotice = { id: Date.now(), ...req.body, date: new Date().toISOString().split('T')[0] };
    if (!db.notices) db.notices = [];
    db.notices.push(newNotice);
    saveData();
    res.status(201).json(newNotice);
});

app.put('/api/notices/:id', checkAuth, (req, res) => {
    if (!db.notices) db.notices = [];
    const index = db.notices.findIndex(n => n.id == req.params.id);
    if (index !== -1) {
        db.notices[index] = { ...db.notices[index], ...req.body };
        saveData();
        res.json(db.notices[index]);
    } else {
        res.status(404).json({ message: 'Notice not found' });
    }
});

app.delete('/api/notices/:id', checkAuth, (req, res) => {
    if (!db.notices) db.notices = [];
    const index = db.notices.findIndex(n => n.id == req.params.id);
    if (index !== -1) {
        db.notices.splice(index, 1);
        saveData();
        res.json({ message: 'Notice deleted' });
    } else {
        res.status(404).json({ message: 'Notice not found' });
    }
});

// --- Settings ---
function publicSiteTitle(value) {
    const title = typeof value === 'string' ? value.trim() : '';
    return title && title !== '真寻资源站' ? title : SITE_NAME;
}

function publicSiteSettings() {
    const { security, ...settings } = db.settings || {};
    return { ...settings, title: publicSiteTitle(settings.title), security: getPublicSecuritySettings() };
}

app.get('/api/settings', (req, res) => {
    // 设置必须实时：被浏览器/代理缓存会让“关闭随机图”后仍然读到旧的开启状态，背景图先闪一下再消失
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json(publicSiteSettings());
});

app.put('/api/settings', checkAuth, (req, res) => {
    const updates = Object.fromEntries(['logo', 'title', 'showAdminLink', 'enableApiBackground', 'apiBackgroundUrl']
        .filter(key => Object.hasOwn(req.body, key)).map(key => [key, req.body[key]]));
    if (Object.hasOwn(req.body, 'pageAnimation')) {
        const value = req.body.pageAnimation;
        if (!PAGE_ANIMATIONS.includes(value)) return res.status(400).json({ message: '动画效果无效' });
        updates.pageAnimation = value;
    }
    // 轮播图总开关：关闭后首页不显示轮播图
    if (typeof req.body.showBanners === 'boolean') updates.showBanners = req.body.showBanners;
    // 手机端可以单独选一套动画；不填就跟随电脑端
    if (Object.hasOwn(req.body, 'pageAnimationMobile')) {
        const value = req.body.pageAnimationMobile;
        if (!PAGE_ANIMATIONS.includes(value)) return res.status(400).json({ message: '手机端动画效果无效' });
        updates.pageAnimationMobile = value;
    }
    // 首页应用列表的加载方式：分页或滚动加载，由后台开关决定
    if (Object.hasOwn(req.body, 'listMode')) {
        const value = req.body.listMode;
        if (!LIST_MODES.includes(value)) return res.status(400).json({ message: '列表加载方式无效' });
        updates.listMode = value;
    }
    db.settings = { ...db.settings, ...updates };
    saveData();
    res.json(publicSiteSettings());
});

app.get('/api/navigation', (req, res) => {
    const { adminRoute } = getSecuritySettings();
    const pathname = typeof req.query.path === 'string' ? req.query.path.replace(/\/$/, '') : '';
    const showLink = db.settings.showAdminLink !== false;
    res.set('Cache-Control', 'no-store').json({ adminRoute: showLink || pathname === adminRoute ? adminRoute : null });
});

app.post('/api/access/site', loginLimiter, async (req, res) => {
    const security = getSecuritySettings();
    if (!security.sitePasswordEnabled) return res.json({ success: true, version: security.siteAccessVersion });
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const valid = password && security.sitePasswordHash && await bcrypt.compare(password, security.sitePasswordHash);
    if (!valid) return res.status(401).json({ message: '访问密码错误' });
    if (getSecuritySettings().siteAccessVersion !== security.siteAccessVersion) {
        return res.status(409).json({ message: '访问密码已更新，请重新验证' });
    }
    issueSiteSession(req, res, security);
    res.json({ success: true, version: security.siteAccessVersion });
});

app.get('/api/access/site/status', (req, res) => {
    res.set('Cache-Control', 'private, no-store').json({ allowed: siteAccessGranted(req) });
});

function visibleDownloadApp(id) {
    return db.apps.find(app => String(app.id) === String(id) && app.isVisible !== false);
}

app.get('/api/access/download/:id', (req, res) => {
    const app = visibleDownloadApp(req.params.id);
    if (!app) return res.status(404).json({ message: '应用不存在或已下架' });
    const policy = downloadPolicy(app.id);
    res.set('Cache-Control', 'no-store').json({ required: Boolean(policy), scope: policy?.scope });
});

app.post('/api/access/download', loginLimiter, async (req, res) => {
    const { appId } = req.body;
    const app = appId === undefined ? null : visibleDownloadApp(appId);
    if (appId !== undefined && !app) return res.status(404).json({ message: '应用不存在或已下架' });
    const policy = downloadPolicy(app?.id);
    if (!policy) return res.json({ success: true, token: '' });
    const existingToken = typeof req.body.token === 'string' ? req.body.token : '';
    if (existingToken && isDownloadTokenValid(existingToken, policy)) {
        return res.json({ success: true, token: existingToken, expiresIn: (downloadTokens.get(existingToken).expiresAt - Date.now()) / 1000 });
    }
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const valid = password && await bcrypt.compare(password, policy.hash);
    if (!valid) return res.status(401).json({ message: '下载密码错误' });
    const current = downloadPolicy(app?.id);
    if (current?.hash !== policy.hash || current.scope !== policy.scope) {
        return res.status(409).json({ message: '下载密码已更新，请重新验证' });
    }
    res.json({ success: true, token: issueDownloadToken(policy), expiresIn: DOWNLOAD_TOKEN_TTL / 1000 });
});

app.get('/api/download/:id/file', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const app = visibleDownloadApp(req.params.id);
    if (!app) return res.status(404).json({ message: '应用不存在或已下架' });
    const policy = downloadPolicy(app.id);
    if (policy && !isDownloadTokenValid(req.query.downloadToken, policy)) {
        return res.status(401).json({ message: '请先验证下载密码' });
    }
    const version = req.query.version;
    const rawUrl = version === undefined
        ? app.downloadUrl
        : /^\d+$/.test(version) && app.versions?.[Number(version)]?.downloadUrl;
    if (!rawUrl) return res.status(404).json({ message: '下载链接不存在' });
    const origin = requestOrigin(req);
    let url;
    try { url = new URL(rawUrl, origin); } catch { return res.status(404).json({ message: '下载链接无效' }); }
    if (!['http:', 'https:'].includes(url.protocol)) return res.status(404).json({ message: '下载链接无效' });
    if ((policy || GATEWAY_PREFIX) && packageKey(rawUrl, req)) {
        url = new URL(url.pathname + url.search + url.hash, origin);
        if (policy) url.searchParams.set('downloadToken', req.query.downloadToken);
        if (GATEWAY_PREFIX) {
            const localPath = stripGatewayPrefix(url.pathname) + url.search + url.hash;
            return res.set('Referrer-Policy', 'no-referrer').redirect(GATEWAY_PREFIX + localPath);
        }
    }
    res.set('Referrer-Policy', 'no-referrer').redirect(url.href);
});

app.get('/api/xun/security', checkAuth, (req, res) => {
    res.json(securityAdminView());
});

async function verifyCurrentAdminPassword(req, res, next) {
    const { currentPassword } = req.body;
    if (typeof currentPassword !== 'string' || !currentPassword || !(await bcrypt.compare(currentPassword, adminConfig.passwordHash))) {
        return res.status(403).json({ message: '请输入正确的当前管理员密码' });
    }
    next();
}

app.put(['/api/xun/security', '/api/xun/security/configuration'], checkAuth, verifyCurrentAdminPassword, async (req, res) => {
    const original = db.settings.security;
    const previous = getSecuritySettings();
    let next;
    try {
        next = await prepareSecurity(req.body, previous);
    } catch (error) {
        return res.status(400).json({ message: error.message });
    }
    if (db.settings.security !== original) return res.status(409).json({ message: '安全设置已更新，请刷新后重试' });
    saveSecurity(next);
    if (next.sitePasswordEnabled) issueSiteSession(req, res, next);
    else res.clearCookie(SITE_COOKIE_NAME, { path: '/' });
    if (next.downloadPasswordEnabled !== previous.downloadPasswordEnabled || next.downloadPasswordHash !== previous.downloadPasswordHash) {
        revokeDownloadTokens(new Set(['global']));
    }
    res.json(securityAdminView());
});

app.put('/api/xun/apps/download-password', checkAuth, verifyCurrentAdminPassword, async (req, res) => {
    const { appIds, action, password, passwordConfirm, confirmRemove } = req.body;
    if (!Array.isArray(appIds) || !appIds.length || !appIds.every(Number.isSafeInteger)) {
        return res.status(400).json({ message: '请先选择应用' });
    }
    if (action !== 'set' && !(action === 'remove' && confirmRemove === true)) {
        return res.status(400).json({ message: '请确认设置或取消应用下载密码' });
    }
    if (action === 'set' && (!isPasswordValid(password, 4) || password !== passwordConfirm)) {
        return res.status(400).json({ message: '请确认下载密码，至少 4 个字符且两次输入必须一致' });
    }
    const hash = action === 'set' ? await bcrypt.hash(password, 10) : null;
    const ids = [...new Set(appIds)];
    if (!ids.every(id => db.apps.some(app => Number(app.id) === id))) {
        return res.status(404).json({ message: '所选应用中有应用已被删除，请刷新后重试' });
    }
    const security = getSecuritySettings();
    const appPasswordHashes = { ...security.appPasswordHashes };
    for (const id of ids) {
        if (hash) appPasswordHashes[id] = hash;
        else delete appPasswordHashes[id];
    }
    saveSecurity({ ...security, appPasswordHashes });
    revokeDownloadTokens(new Set(ids.map(id => `app-${id}`)));
    res.json({ updated: ids.length });
});

// --- 随机背景图：维护小图池，每次请求随机返回池中一张（刷新就换）；
// 池不满时后台补图；图片压到 1280 宽减少体积 ---
const { execFile } = require('child_process');
const BG_POOL_MAX = 8;
const BG_SRC_DEFAULT = 'https://www.dmoe.cc/random.php';
const __bgPool = [];
let __bgPoolSource = BG_SRC_DEFAULT;
let __bgFetching = false;

function compressBg(buf) {
    return new Promise((resolve) => {
        const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const tmpIn = path.join(osTmpDir(), `bg_in_${stamp}`);
        const tmpOut = path.join(osTmpDir(), `bg_out_${stamp}.jpg`);
        try {
            fs.writeFileSync(tmpIn, buf);
        } catch (e) {
            return resolve(buf);
        }
        execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmpIn,
            '-vf', 'scale=1280:-2', '-q:v', '4', tmpOut], { timeout: 20000 }, (err) => {
            let out = buf;
            try {
                if (!err) {
                    const small = fs.readFileSync(tmpOut);
                    if (small.length > 1000 && small.length < buf.length) out = small;
                }
            } catch (e) { /* keep original */ }
            try { fs.unlinkSync(tmpIn); } catch (e) { /* ignore */ }
            try { fs.unlinkSync(tmpOut); } catch (e) { /* ignore */ }
            resolve(out);
        });
    });
}

function osTmpDir() {
    return process.env.TMPDIR || require('os').tmpdir();
}

async function fetchOneBg(src) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(src, { redirect: 'follow', signal: controller.signal });
        if (!response.ok) return false;
        const declaredSize = Number(response.headers.get('content-length') || 0);
        if (declaredSize > 12 * 1024 * 1024) return false;
        const raw = Buffer.from(await response.arrayBuffer());
        if (raw.length > 12 * 1024 * 1024) return false;
        const small = await compressBg(raw);
        // A slow response from an old API must not enter the newly selected pool.
        if (src !== __bgPoolSource) return false;
        if (small && small.length > 1000) {
            const responseType = (response.headers.get('content-type') || '').split(';')[0];
            const type = small === raw
                ? (/^image\//i.test(responseType) ? responseType : 'image/png')
                : 'image/jpeg';
            __bgPool.push({ data: small, type });
            while (__bgPool.length > BG_POOL_MAX) __bgPool.shift();
            return true;
        }
    } catch (e) { /* The client has a local fallback background. */ }
    finally { clearTimeout(timer); }
    return false;
}

function ensureBgPool(src) {
    if (src !== __bgPoolSource) {
        __bgPoolSource = src;
        __bgPool.length = 0;
    }
    if (__bgFetching || __bgPool.length >= BG_POOL_MAX) return;
    __bgFetching = true;
    fetchOneBg(src || BG_SRC_DEFAULT).finally(() => { __bgFetching = false; });
}

function configuredBackgroundSource() {
    const source = db.settings.apiBackgroundUrl;
    return typeof source === 'string' && /^https?:\/\//i.test(source) ? source : BG_SRC_DEFAULT;
}

app.get('/api/random-bg', async (req, res) => {
    if (!db.settings.enableApiBackground) return res.sendStatus(404);
    const src = configuredBackgroundSource();

    if (src !== __bgPoolSource) {
        __bgPoolSource = src;
        __bgPool.length = 0;
    }
    if (__bgPool.length === 0) {
        await fetchOneBg(src);
    } else {
        ensureBgPool(src);
    }

    if (__bgPool.length === 0) return res.status(502).end();

    const pick = __bgPool[Math.floor(Math.random() * __bgPool.length)];
    res.setHeader('Content-Type', pick.type);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pick.data);
});

// --- 前端静态托管（部署时加入）---
const DIST_DIR = path.join(__dirname, '..', 'dist');
app.use(express.static(DIST_DIR, {
    // 关掉 static 的默认 index.html，否则访问 / 会绕过下面的动态 SEO 渲染，标题又是空的
    index: false,
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=604800');
        }
    },
}));
// --- SEO：动态注入 title / description / OG / JSON-LD，并给爬虫留可读文本 ---
const SITE_NAME = '沁沫市场';
const SITE_ORIGIN = (process.env.SITE_ORIGIN || 'https://xunos.cn').replace(/\/+$/, '');
const SITE_DESC = '沁沫市场是自托管的应用资源库，可集中管理安装包、历史版本、用户投稿和下载权限。';
// IndexNow：必应/Yandex 的主动推送通道，只要域名下能访问到同名 key 文件即可，不需要账号
const INDEXNOW_KEY = '9c775a4e20fdea12246515899562f384';

let __htmlTemplate = null;
let __htmlMtimeMs = 0;
let __htmlCheckedAt = 0;
function getTemplate() {
    const file = path.join(DIST_DIR, 'index.html');
    // 每 3 秒最多 stat 一次：重新构建后模板要自动换新，否则一直返回旧的 hash
    const now = Date.now();
    if (__htmlTemplate === null || now - __htmlCheckedAt > 3000) {
        try {
            const st = fs.statSync(file);
            if (__htmlTemplate === null || st.mtimeMs !== __htmlMtimeMs) {
                __htmlTemplate = fs.readFileSync(file, 'utf8');
                __htmlMtimeMs = st.mtimeMs;
            }
            __htmlCheckedAt = now;
        } catch (e) {
            if (__htmlTemplate === null) throw e;
        }
    }
    return __htmlTemplate;
}

function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function absUrl(u, origin) {
    if (!u) return origin + '/site-icon.png?v=2';
    if (/^https?:\/\//i.test(u)) return encodeURI(u);
    const p = u.startsWith('/') ? u : '/' + u;
    // 上传目录里有中文路径（如 /uploads/电脑/xxx/），不编码的话爬虫取不到图
    return origin + encodeURI(p);
}

function readSeoDb() {
    try {
        return JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    } catch (e) {
        return null;
    }
}

function renderSeoPage(req, res, page) {
    const { title, desc, url, image, h1, preloadText, app, appList } = page;
    const origin = publicOrigin(req);
    const noIndex = Boolean(res.get('X-Robots-Tag'));
    const jsonLd = app ? {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: app.name,
        description: desc,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: app.platform || 'Android / Windows',
        softwareVersion: app.version || undefined,
        fileSize: app.size || undefined,
        author: { '@type': 'Organization', name: app.developer || SITE_NAME },
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
        aggregateRating: (app.rating && app.ratingCount) ? {
            '@type': 'AggregateRating',
            ratingValue: app.rating,
            ratingCount: app.ratingCount,
        } : undefined,
    } : {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: SITE_NAME,
        url: origin,
        potentialAction: {
            '@type': 'SearchAction',
            target: `${origin}/?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
        },
    };

    const head = [
        `<meta name="description" content="${escHtml(desc)}">`,
        `<meta name="keywords" content="${escHtml(`${SITE_NAME},${app ? app.name + ',' : ''}应用资源库,安装包,历史版本,自托管`)}">`,
        `<meta name="robots" content="${noIndex ? 'noindex,nofollow' : 'index,follow,max-image-preview:large'}">`,
        `<link rel="canonical" href="${escHtml(url)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:site_name" content="${escHtml(SITE_NAME)}">`,
        `<meta property="og:title" content="${escHtml(title)}">`,
        `<meta property="og:description" content="${escHtml(desc)}">`,
        `<meta property="og:url" content="${escHtml(url)}">`,
        `<meta property="og:image" content="${escHtml(image)}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:title" content="${escHtml(title)}">`,
        `<meta name="twitter:description" content="${escHtml(desc)}">`,
        `<meta name="twitter:image" content="${escHtml(image)}">`,
        `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
    ].join('\n    ');

    // 种子文本必须放 noscript：塞进 #root 的话，浏览器会先把它画出来，
    // 等 React（500KB JS）加载完再替换，用户就会看到一段裸文字闪一下。
    // noscript 在正常浏览时不渲染，但爬虫照样读得到。
    let seedBody = `<h1 style="font-size:22px">${escHtml(h1)}</h1>`
        + `<p style="line-height:1.7">${escHtml(preloadText)}</p>`;

    if (app) {
        const meta = [
            app.version ? `版本 ${app.version}` : '',
            app.size ? `大小 ${app.size}` : '',
            app.developer ? `开发者 ${app.developer}` : '',
            app.category ? `分类 ${app.category}` : '',
            app.platform ? `平台 ${app.platform}` : '',
        ].filter(Boolean).join(' ｜ ');
        if (meta) seedBody += `<p>${escHtml(meta)}</p>`;
        seedBody += `<p><a href="/">返回${escHtml(SITE_NAME)}首页</a></p>`;
    }

    // 首页把全部应用的真实 <a href> 铺出来，爬虫才有入口进到每个详情页
    if (Array.isArray(appList) && appList.length) {
        seedBody += `<h2 style="font-size:18px">全部应用</h2><ul>`
            + appList.map(a =>
                `<li><a href="${GATEWAY_PREFIX}/app/${encodeURIComponent(a.id)}">${escHtml(a.name)}</a>`
                + (a.description ? ` — ${escHtml(String(a.description).slice(0, 60))}` : '')
                + `</li>`
            ).join('')
            + `</ul>`;
    }

    const seed = `<noscript><div style="font-family:system-ui;padding:24px;max-width:720px;margin:0 auto;color:#333;background:#fff">`
        + seedBody
        + `</div></noscript>`;

    let html = getTemplate()
        .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
        .replace('</head>', () => `  ${head}\n  </head>`)
        .replace('<div id="root"></div>', () => `<div id="root"></div>${seed}`);

    if (req.method === 'GET') recordVisit(req, res, req.path);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache');
    res.status(200).send(html);
}

function publicOrigin(req) {
    return (process.env.APPLIANCE_MODE === '1' && !process.env.SITE_ORIGIN ? requestOrigin(req) : SITE_ORIGIN) + GATEWAY_PREFIX;
}

function buildSitemap(db, origin) {
    const urls = [{ loc: origin + '/', pr: '1.0', cf: 'daily' }];
    const apps = (db && Array.isArray(db.apps)) ? db.apps : [];
    for (const a of apps) {
        if (a.isVisible === false) continue;
        if (!a.name) continue;
        urls.push({ loc: `${origin}/app/${encodeURIComponent(a.id)}`, pr: '0.8', cf: 'weekly' });
    }
    const body = urls.map(u =>
        `  <url><loc>${escHtml(u.loc)}</loc><changefreq>${u.cf}</changefreq><priority>${u.pr}</priority></url>`
    ).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = req.path;
    const origin = publicOrigin(req);
    if (p.startsWith('/api') || p.startsWith('/uploads') || p.startsWith('/.')) return next();

    if (p.replace(/\/$/, '') === getSecuritySettings().adminRoute) {
        res.set('X-Robots-Tag', 'noindex, nofollow');
        renderSeoPage(req, res, {
            title: '管理后台',
            desc: '',
            url: origin + p,
            image: absUrl('', origin),
            h1: '管理后台',
            preloadText: '',
            app: null
        });
        return;
    }

    if (p === '/robots.txt') {
        res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(
            `User-agent: *\nAllow: /\nDisallow: /xun\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`
        );
        return;
    }

    // IndexNow 校验文件（必应/Yandex 用它确认域名归属，不用站长平台账号）
    if (p === '/' + INDEXNOW_KEY + '.txt') {
        res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=86400').send(INDEXNOW_KEY);
        return;
    }

    if (p === '/sitemap.xml') {
        const protectedSite = getSecuritySettings().sitePasswordEnabled;
        res.type('application/xml; charset=utf-8').set('Cache-Control', protectedSite ? 'private, no-store' : 'public, max-age=600').send(buildSitemap(protectedSite ? null : readSeoDb(), origin));
        return;
    }

    const protectedSite = getSecuritySettings().sitePasswordEnabled;
    if (protectedSite) res.set('Cache-Control', 'private, no-store').set('X-Robots-Tag', 'noindex, nofollow');
    const db = siteAccessGranted(req) ? readSeoDb() : null;

    // 应用详情：标题按「沁沫市场-应用名」输出
    const m = p.match(/^\/app\/([^/]+)\/?$/);
    if (m) {
        const id = decodeURIComponent(m[1]);
        const app = (db && Array.isArray(db.apps)) ? db.apps.find(a => String(a.id) === id && a.isVisible !== false) : null;
        if (app && app.name) {
            const baseDesc = (app.description && app.description.trim())
                ? app.description.trim().slice(0, 120)
                : `${app.name} 免费下载。${app.version ? '版本 ' + app.version + '，' : ''}${app.size ? '体积 ' + app.size + '，' : ''}安装即用。`;
            const desc = `${baseDesc} 来自${SITE_NAME}。`;
            renderSeoPage(req, res, {
                title: `${SITE_NAME}-${app.name}`,
                desc,
                url: `${origin}/app/${encodeURIComponent(id)}`,
                image: absUrl(app.icon, origin),
                h1: `${SITE_NAME}-${app.name}`,
                preloadText: desc,
                app,
            });
            return;
        }
        // 应用不存在也正常渲染 SPA，由前端提示
    }

    const configured = publicSiteTitle(db?.settings?.title);
    const homeTitle = configured !== SITE_NAME
        ? `${SITE_NAME} - ${configured}`
        : SITE_NAME;
    const visibleApps = (db && Array.isArray(db.apps))
        ? db.apps.filter(a => a.isVisible !== false && a.name)
        : [];
    renderSeoPage(req, res, {
        title: homeTitle,
        desc: SITE_DESC,
        url: origin + (p === '/' ? '/' : p),
        image: absUrl(db && db.settings ? db.settings.logo : '', origin),
        h1: SITE_NAME,
        preloadText: SITE_DESC,
        app: null,
        appList: visibleApps,
    });
});

if (SOCKET_PATH) {
    app.listen(SOCKET_PATH, () => console.log(`Server listening on Unix socket ${SOCKET_PATH}`));
} else {
    app.listen(PORT, HOST, () => console.log(`Server is running on http://${HOST}:${PORT}`));
}
