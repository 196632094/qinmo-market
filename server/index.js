const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const UAParser = require('ua-parser-js');
const requestIp = require('request-ip');
const geoip = require('geoip-lite');
const ApkReader = require('adbkit-apkreader');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const hpp = require('hpp');
const axios = require('axios');
const compression = require('compression');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 2500;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

let SERVER_PUBLIC_IP = null;

// Helper to fetch server public IP
const fetchPublicIp = async () => {
    try {
        const response = await axios.get('https://api.ipify.org?format=json', { timeout: 5000 });
        if (response.data && response.data.ip) {
            SERVER_PUBLIC_IP = response.data.ip;
            console.log(`[INFO] Server Public IP detected: ${SERVER_PUBLIC_IP}`);
        }
    } catch (error) {
        console.warn("[WARN] Failed to fetch public IP:", error.message);
    }
};

// Initial fetch
if (process.env.APPLIANCE_MODE !== '1') {
    fetchPublicIp();
    setInterval(fetchPublicIp, 3600000);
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
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20, // Limit credential brute-force attempts per IP.
    message: { message: 'Too many login attempts, please try again after 15 minutes' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true, // Do not count successful logins
});

const apiLimiter = rateLimit({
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
        // Allow Chinese characters, alphanumeric, spaces, underscores, dashes
        const safeCategory = req.body.category.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_\-\s]/g, '').trim();
        const safeAppName = req.body.appName.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_\-\s]/g, '').trim();
        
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

// Load data
const dataPath = path.join(DATA_DIR, 'data.json');
const analyticsPath = path.join(DATA_DIR, 'analytics.json');

let db = {
    apps: [],
    categories: [],
    banners: [],
    notices: [],
    settings: {},
    submissions: []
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
        db = { apps: [], categories: [], banners: [], notices: [], settings: {}, submissions: [] };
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
    res.cookie(SITE_COOKIE_NAME, token, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });
}

function siteAccessGranted(req) {
    const security = getSecuritySettings();
    if (!security.sitePasswordEnabled) return true;
    const token = req.headers.cookie?.split(';').map(item => item.trim())
        .find(item => item.startsWith(SITE_COOKIE_NAME + '='))?.slice(SITE_COOKIE_NAME.length + 1);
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
        const match = url.pathname.match(/^\/(?:api\/)?uploads(\/.*)$/i);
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

// Helper to get Client IP (robust, prefers first public IP in X-Forwarded-For chain)
const getClientIp = (req) => {
    const headers = req.headers || {};
    const xf = headers['x-forwarded-for'];
    const xr = headers['x-real-ip'];
    const cf = headers['cf-connecting-ip'];
    const xc = headers['x-client-ip'];

    const stripIpv6Prefix = (ip) => ip.replace(/^::ffff:/, '').trim();

    let ip = '0.0.0.0';

    // 1) Cloud/CDN specific header
    if (cf) {
        ip = cf;
    } else if (xc) {
        ip = xc;
    } 
    // 2) Scan X-Forwarded-For from left to right and pick first public IP
    else if (xf) {
        const chain = xf.split(',').map(s => s.trim()).filter(Boolean);
        if (chain.length > 0) ip = chain[0];
    }
    // 3) X-Real-IP
    else if (xr) {
        ip = xr;
    }
    // 4) request-ip middleware
    else if (req.clientIp) {
        ip = req.clientIp;
    }
    // 5) Fallbacks
    else {
        ip = req.ip || (req.connection && req.connection.remoteAddress) || '0.0.0.0';
    }

    const finalIp = stripIpv6Prefix(ip);

    // If localhost is detected, try to use the server's public IP
    if ((finalIp === '127.0.0.1' || finalIp === '::1') && SERVER_PUBLIC_IP) {
        return SERVER_PUBLIC_IP;
    }

    return finalIp;
};

// Middleware to log visits
app.use((req, res, next) => {
    // Log every request to debug
    // console.log(`[DEBUG] Request received: ${req.method} ${req.path}`);
    
    if (req.method === 'GET' && !req.path.startsWith('/uploads') && !req.path.startsWith('/api/analytics')) {
        const clientIp = getClientIp(req);
        // console.log(`[DEBUG] Processing visit logic for IP: ${clientIp}`);

        // Debug logging for localhost IPs to troubleshoot missing headers
        // if (clientIp === '::1' || clientIp === '127.0.0.1') {
        //      console.log(`[DEBUG] Localhost detected (${clientIp}). Headers: X-Forwarded-For=${req.headers['x-forwarded-for']}, X-Real-IP=${req.headers['x-real-ip']}`);
        // }

        const ua = parseUA(req.headers['user-agent']);
        const geo = geoip.lookup(clientIp);
        
        const today = new Date().toISOString().split('T')[0];
        const hasVisitedToday = analytics.visits.some(v => v.ip === clientIp && v.date === today);

        if (!hasVisitedToday) {
            console.log(`[DEBUG] New visit recorded for IP: ${clientIp}`);
            
            let location = 'Unknown';
            if (geo) {
                location = [geo.country, geo.region, geo.city].filter(Boolean).join(', ');
            }

            analytics.visits.push({
                ip: clientIp,
                location: location,
                date: today,
                time: new Date().toISOString(),
                device: ua.device.type || 'desktop',
                device_model: [ua.device.vendor, ua.device.model].filter(Boolean).join(' ') || 'Unknown',
                browser: `${ua.browser.name || 'Unknown'} ${ua.browser.version || ''}`.trim(),
                os: `${ua.os.name || 'Unknown'} ${ua.os.version || ''}`.trim(),
                path: req.path
            });
            saveAnalytics();
        }
    }
    next();
});

// Routes

// === Public Routes ===

// 1. Get All Apps (with Sort)
app.get('/api/apps', (req, res) => {
    const { category, search, sort } = req.query;
    // Public responses never include hidden apps, regardless of query parameters.
    let result = db.apps.filter(app => app.isVisible !== false);

    if (category && category !== '全部') {
        result = result.filter(app => app.category === category);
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
        res.json([...db.categories].sort((a, b) => (b.sort || 0) - (a.sort || 0)));
    } else {
        const categories = [...new Set(db.apps.map(app => app.category))].map((name, id) => ({ id, name }));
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

    const clientIp = getClientIp(req);
    const ua = parseUA(req.headers['user-agent']);
    const geo = geoip.lookup(clientIp);
    
    let location = 'Unknown';
    if (geo) {
        location = [geo.country, geo.region, geo.city].filter(Boolean).join(', ');
    }
    
    const hasDownloaded = analytics.downloads.some(d => d.appId === appId && d.ip === clientIp);

    if (!hasDownloaded) {
        analytics.downloads.push({
            appId,
            appName: db.apps[appIndex].name,
            ip: clientIp,
            location: location,
            time: new Date().toISOString(),
            device: ua.device.type || 'desktop',
            device_model: [ua.device.vendor, ua.device.model].filter(Boolean).join(' ') || 'Unknown',
            browser: `${ua.browser.name || 'Unknown'} ${ua.browser.version || ''}`.trim(),
            os: `${ua.os.name || 'Unknown'} ${ua.os.version || ''}`.trim()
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
    const clientIp = getClientIp(req);
    const ua = parseUA(req.headers['user-agent']);
    const geo = geoip.lookup(clientIp);
    
    let location = 'Unknown';
    if (geo) {
        location = [geo.country, geo.region, geo.city].filter(Boolean).join(', ');
    }
    
    analytics.visits.push({
        ip: clientIp,
        location: location,
        time: new Date().toISOString(),
        path: req.body.path || '/',
        device: ua.device.type || 'desktop',
        device_model: [ua.device.vendor, ua.device.model].filter(Boolean).join(' ') || 'Unknown',
        browser: `${ua.browser.name || 'Unknown'} ${ua.browser.version || ''}`.trim(),
        os: `${ua.os.name || 'Unknown'} ${ua.os.version || ''}`.trim()
    });
    saveAnalytics();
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
    
    const allVisits = [...analytics.visits].reverse();
    const results = allVisits.slice(startIndex, endIndex);
    
    res.json({
        total: allVisits.length,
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

// Upload with APK Parsing
app.post('/api/upload', checkAuth, upload.single('file'), async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
    }
    // Store a stable, relative URL regardless of the process working directory or OS.
    const fileUrl = getUploadUrl(req.file.path);
    const filePath = req.file.path;
    
    let apkInfo = null;

    if (req.file.originalname.match(/\.(apk|png|jpg|jpeg|gif|webp|svg)$/i)) {
        if (req.file.originalname.endsWith('.apk')) {
            try {
                const reader = await ApkReader.open(filePath);
                const manifest = await reader.readManifest();
                
                // Better label extraction: manifest.application.label can be a string or resource ID
                // If it's a resource ID, we might need to resolve it (adbkit-apkreader might do this automatically or we need a helper)
                // For now, let's log what we get
                console.log("APK Manifest Label:", manifest.application.label);

                let label = 'Unknown App';
                if (typeof manifest.application.label === 'string') {
                    // Check if it looks like a resource ID (e.g. @string/app_name or @0x7f...)
                    if (manifest.application.label.startsWith('@')) {
                        // Try to resolve resource
                        try {
                            const resources = await reader.readResources();
                            // Handle hex or string ID
                            const id = manifest.application.label; // e.g. "@0x7f090001" or "@string/app_name"
                            const resolved = resources.resolve(id);
                            if (resolved) {
                                // Resolved can be array of values (locales), take first or default
                                if (Array.isArray(resolved)) {
                                    label = resolved[0].value || resolved[0];
                                } else {
                                    label = resolved;
                                }
                            }
                        } catch (resErr) {
                            console.error("Resource resolution failed:", resErr);
                            // Fallback: try to guess or leave as is (though user saw ID)
                            label = 'Unknown App (Resource ID)';
                        }
                    } else {
                        label = manifest.application.label;
                    }
                } else if (Array.isArray(manifest.application.label) && manifest.application.label.length > 0) {
                    label = manifest.application.label[0];
                } else if (typeof manifest.application.label === 'number') {
                     // If it is a raw number resource ID
                     try {
                        const resources = await reader.readResources();
                        const resolved = resources.resolve(manifest.application.label);
                        if (resolved) {
                            if (Array.isArray(resolved)) {
                                label = resolved[0].value || resolved[0]; // Usually value property has the string
                            } else {
                                label = resolved;
                            }
                        }
                     } catch (resErr) {
                         console.error("Resource resolution failed for number ID:", resErr);
                     }
                }

                apkInfo = {
                    packageName: manifest.package,
                    versionCode: manifest.versionCode,
                    versionName: manifest.versionName,
                    label: label
                };

                // Extract Icon
                try {
                    const iconBuffer = await reader.readIcon();
                    if (iconBuffer) {
                        const iconFilename = `icon-${Date.now()}.png`;
                        const iconPath = path.join(path.dirname(filePath), iconFilename);
                        fs.writeFileSync(iconPath, iconBuffer);
                        
                        // Construct URL robustly
                        // The file is saved in uploads/Category/AppName/ (if provided) or uploads/
                        // We want the path relative to uploads root
                        
                        // Get path relative to the 'uploads' directory
                        const uploadsDir = UPLOADS_DIR;
                        let relativePath = path.relative(uploadsDir, iconPath);
                        
                        // Normalize to forward slashes for URL
                        relativePath = relativePath.split(path.sep).join('/');
                        
                        apkInfo.iconUrl = `/uploads/${relativePath}`;
                    }
                } catch (iconErr) {
                    console.error("Error extracting icon from APK:", iconErr);
                }
                
                // Check for duplicates
                const existingApp = db.apps.find(a => a.packageName === apkInfo.packageName);
                if (existingApp) {
                    apkInfo.existingAppId = existingApp.id;
                    apkInfo.existingAppName = existingApp.name;
                    apkInfo.existingVersion = existingApp.version;
                }

            } catch (err) {
                console.error("Error parsing APK", err);
            }
        }
    }

    res.json({ url: fileUrl, apkInfo });
});

// --- Apps ---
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

    let id = Date.now();
    while (db.apps.some(app => Number(app.id) === id)) id += 1;
    const newApp = {
        ...fields,
        id,
        isPinned: req.body.isPinned || false,
        sortOrder: req.body.sortOrder || 0,
        platform: req.body.platform || 'Android',
        rating: req.body.rating || 0,
        isVisible: req.body.isVisible !== false,
        downloads: "0",
        comments: [],
        updatedAt: new Date().toISOString().split('T')[0],
        versions: req.body.versions || [{
            version: req.body.version,
            code: 1,
            size: req.body.size,
            downloadUrl: req.body.downloadUrl,
            date: new Date().toISOString().split('T')[0]
        }]
    };
    const nextData = { ...db, apps: [...db.apps, newApp] };
    if (submission) {
        nextData.submissions = db.submissions.map(item => item === submission
            ? { ...item, status: 'approved', publishedAppId: id }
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
app.post('/api/categories', checkAuth, (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ message: '请输入分类名称' });
    if (db.categories.some(item => item.name === name)) {
        return res.status(409).json({ message: '分类名称已存在' });
    }
    const newCat = { ...req.body, id: Date.now(), name };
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
        const updatedCategory = { ...category, ...req.body, id: category.id, name };
        const categories = [...db.categories];
        categories[index] = updatedCategory;
        const nextData = { ...db, categories };
        if (name !== category.name) {
            const rename = item => item.category === category.name ? { ...item, category: name } : item;
            nextData.apps = db.apps.map(rename);
            nextData.submissions = db.submissions.map(rename);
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
    res.json(publicSiteSettings());
});

app.put('/api/settings', checkAuth, (req, res) => {
    const updates = Object.fromEntries(['logo', 'title', 'showAdminLink', 'enableApiBackground', 'apiBackgroundUrl']
        .filter(key => Object.hasOwn(req.body, key)).map(key => [key, req.body[key]]));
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
    if (policy && packageKey(rawUrl, req)) {
        url = new URL(url.pathname + url.search + url.hash, origin);
        url.searchParams.set('downloadToken', req.query.downloadToken);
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
                `<li><a href="/app/${encodeURIComponent(a.id)}">${escHtml(a.name)}</a>`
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

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache');
    res.status(200).send(html);
}

function publicOrigin(req) {
    return process.env.APPLIANCE_MODE === '1' && !process.env.SITE_ORIGIN ? requestOrigin(req) : SITE_ORIGIN;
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

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on http://0.0.0.0:${PORT}`);
});
