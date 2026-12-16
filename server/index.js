const express = require('express');
const http = require('http');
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
const zlib = require('zlib');
const QRCode = require('qrcode');
const os = require('os');
const { isIP } = require('node:net');
const { parsePeFile } = require('./pe');

const app = express();
const PORT = Number(process.env.PORT) || 2500;
// 主服务只绑定本机回环地址，不对 0.0.0.0 暴露；外部访问一律经同机反向代理 / 网关按域名白名单转发
const HOST = '127.0.0.1';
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
        const raw = req.url || '';
        if (raw === GATEWAY_PREFIX || raw.startsWith(GATEWAY_PREFIX + '/') || raw.startsWith(GATEWAY_PREFIX + '?')) {
            req.gatewayPrefixed = true;
        }
        req.url = stripGatewayPrefix(req.url);
        next();
    });
}

app.disable('x-powered-by');
app.use(compression()); // 跨境链路上 gzip 能把 500KB 的 JS 压到约 150KB
app.use(helmet({
    // 内网 HTTP 部署时，upgrade-insecure-requests 会把资源请求强制升级到 https 导致加载失败
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            'upgrade-insecure-requests': null,
            // 后台上传预览用 blob: URL；站点也允许引用外部应用图标 / 背景图
            'img-src': ["'self'", 'data:', 'blob:', 'https:', 'http:'],
            'media-src': ["'self'", 'blob:', 'https:', 'http:'],
            'connect-src': ["'self'"],
            'frame-ancestors': ["'self'"],
        },
    },
    crossOriginEmbedderPolicy: false,
    hsts: { maxAge: 15552000, includeSubDomains: false, preload: false },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
})); // Security Headers

// 额外的浏览器安全响应头
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
});

// CORS 只允许同站来源（按请求 Host 比较），避免任意第三方网页跨域调用站点接口
app.use(cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin) return callback(null, { origin: false });
    let allowed = false;
    try {
        const parsed = new URL(origin);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            const hosts = [req.headers.host, String(req.headers['x-forwarded-host'] || '').split(',')[0]]
                .map(value => String(value || '').trim().toLowerCase())
                .filter(Boolean);
            allowed = hosts.includes(parsed.host.toLowerCase());
        }
    } catch (error) {
        allowed = false;
    }
    callback(null, {
        origin: allowed,
        methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
        maxAge: 600,
    });
}));

// 请求体限制体积；解析后再做一次危险键清理，防原型污染
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
app.use(hpp()); // HTTP Parameter Pollution protection

const stripDangerousKeys = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 8) return;
    if (Array.isArray(value)) {
        for (const item of value) stripDangerousKeys(item, depth + 1);
        return;
    }
    for (const key of Object.keys(value)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
            delete value[key];
            continue;
        }
        stripDangerousKeys(value[key], depth + 1);
    }
};
app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object') stripDangerousKeys(req.body);
    next();
});

// 反向代理只在同机回环（Nginx / 飞牛网关）时信任转发头，直连客户端伪造 X-Forwarded-For 不生效
const rawTrustProxy = process.env.TRUST_PROXY;
const TRUST_PROXY_SETTING = rawTrustProxy === undefined
    ? 'loopback'
    : (/^\d+$/.test(rawTrustProxy) ? Number(rawTrustProxy) : (rawTrustProxy === 'false' ? false : rawTrustProxy));
app.set('trust proxy', TRUST_PROXY_SETTING);
app.use(requestIp.mw());
// 外网访问白名单：开启后，经反向代理 / 端口转发进来的公网请求只有 Host 命中白名单才放行（内网直连不受影响）
app.use(externalAccessGate);

// 网关前缀模式（飞牛 FPK 构建 base 为 /app/xxx/）下，从外网访问端口直接打开 / 时补上前缀，避免前端路由匹配不到
if (GATEWAY_PREFIX) {
    app.use((req, res, next) => {
        if (req.gatewayPrefixed || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        if (req.url === '/' || req.url.startsWith('/?')) {
            return res.redirect(302, GATEWAY_PREFIX + '/' + req.url.slice(1));
        }
        next();
    });
}

const PACKAGE_FILE_RE = /\.(apk|xapk|apks|ipa|exe|msi|msix|msixbundle|appxbundle|dmg|pkg|deb|rpm|appimage|snap|flatpak|fpk|zip|7z|rar|tar|gz|tgz|xz)$/i;
const protectPackageDownloads = (req, res, next) => {
    if (!siteAccessGranted(req)) return res.status(401).json({ message: '请先验证网站访问密码' });
    const file = uploadKey(req.path);
    if (!file) return next();
    const hasPackageExtension = PACKAGE_FILE_RE.test(file);
    const linked = db.apps.filter(app => appDownloadUrls(app).some(url => packageKey(url, req) === file));
    if (!hasPackageExtension && !linked.length) return next();
    res.set('Cache-Control', 'private, no-store');
    const policies = linked.length ? linked.map(app => downloadPolicy(app.id)).filter(Boolean) : [downloadPolicy()].filter(Boolean);
    if (!policies.length || policies.some(policy => isDownloadTokenValid(req.query.downloadToken, policy))) return next();
    return res.status(401).json({ message: 'Download verification required' });
};

// 上传目录静态资源：禁止列目录 / 访问点文件；安装包强制下载，其他文件加 CSP 沙箱避免上传的 SVG/内容被当页面执行
const uploadStaticOptions = {
    maxAge: '30d',
    immutable: true,
    dotfiles: 'deny',
    index: false,
    setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox");
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        if (PACKAGE_FILE_RE.test(filePath)) {
            const filename = path.basename(filePath);
            res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
        }
    },
};
app.use('/uploads', protectPackageDownloads, express.static(UPLOADS_DIR, uploadStaticOptions));
app.use('/api/uploads', protectPackageDownloads, express.static(UPLOADS_DIR, uploadStaticOptions));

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
    message: { message: '尝试次数过多，请稍后再试' },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true, // Do not count successful logins
});

// 公开接口的基本频率限制：防止被脚本刷访问 / 探测
const apiLimiter = rateLimit({
    ...socketRateLimit,
    windowMs: 15 * 60 * 1000,
    max: 1500,
    message: { message: '请求过于频繁，请稍后再试' },
    standardHeaders: true,
    legacyHeaders: false,
});

app.use('/api/', apiLimiter);

// 失败次数保护：按「来源 IP + 设备 cookie」锁定出错的这台设备（10 次，15 分钟起步逐次延长），
// 同一来源 IP 只有在累计 30 次失败时才整体限制，避免一台设备输错密码把管理员其他设备一起锁住
const AUTH_DEVICE_FAILURE_LIMIT = 10;
const AUTH_IP_FAILURE_LIMIT = 30;
const AUTH_FAILURE_WINDOW_MS = 10 * 60 * 1000;
const AUTH_LOCK_BASE_MS = 15 * 60 * 1000;
const AUTH_DEVICE_COOKIE = 'xun-auth-device';
const authFailureState = new Map();

const requestIpKey = (req) => String(req.ip || (req.socket && req.socket.remoteAddress) || 'unknown').replace(/^::ffff:/i, '');

// 给每个访问 /api 的客户端一个长期设备标识（httpOnly cookie），临时锁定只作用在这台设备上
app.use('/api/', (req, res, next) => {
    let deviceId = requestCookie(req, AUTH_DEVICE_COOKIE);
    if (!deviceId || !/^[a-f0-9]{32}$/.test(deviceId)) {
        deviceId = crypto.randomBytes(16).toString('hex');
        res.cookie(AUTH_DEVICE_COOKIE, deviceId, {
            httpOnly: true,
            sameSite: 'lax',
            secure: req.secure,
            maxAge: 400 * 24 * 60 * 60 * 1000,
            path: GATEWAY_PREFIX + '/',
        });
    }
    req.authDeviceId = deviceId;
    next();
});

const authGuardKeys = (req) => {
    const ip = requestIpKey(req);
    return {
        ip,
        device: `${ip}|${req.authDeviceId || requestCookie(req, AUTH_DEVICE_COOKIE) || 'unknown'}`,
    };
};

const pruneAuthFailures = (now) => {
    if (authFailureState.size < 2000) return;
    for (const [key, entry] of authFailureState) {
        if (entry && entry.lockedUntil <= now && now - entry.firstAt > AUTH_FAILURE_WINDOW_MS) authFailureState.delete(key);
    }
};

const getAuthGuard = (req) => {
    const now = Date.now();
    pruneAuthFailures(now);
    const keys = authGuardKeys(req);
    let maxRetry = 0;
    for (const key of [keys.device, keys.ip]) {
        const entry = authFailureState.get(key);
        if (!entry) continue;
        if (entry.lockedUntil > now) {
            maxRetry = Math.max(maxRetry, Math.ceil((entry.lockedUntil - now) / 1000));
        } else if (now - entry.firstAt > AUTH_FAILURE_WINDOW_MS) {
            authFailureState.delete(key);
        }
    }
    if (maxRetry > 0) return { key: keys.device, blocked: true, retryAfter: maxRetry };
    return { key: keys.device, blocked: false, retryAfter: 0 };
};

const bumpAuthFailure = (key, limit, now) => {
    let entry = authFailureState.get(key);
    if (!entry || (now - entry.firstAt > AUTH_FAILURE_WINDOW_MS && entry.lockedUntil <= now)) {
        entry = { count: 0, firstAt: now, lockedUntil: 0, strikes: 0 };
    }
    entry.count += 1;
    if (entry.count >= limit) {
        entry.strikes = (entry.strikes || 0) + 1;
        const lockMs = Math.min(24 * 60 * 60 * 1000, AUTH_LOCK_BASE_MS * Math.pow(2, Math.min(entry.strikes - 1, 4)));
        entry.lockedUntil = now + lockMs;
        entry.count = 0;
        entry.firstAt = now;
    }
    authFailureState.set(key, entry);
};

const recordAuthFailure = (req, details = {}) => {
    const now = Date.now();
    const keys = authGuardKeys(req);
    bumpAuthFailure(keys.device, AUTH_DEVICE_FAILURE_LIMIT, now);
    bumpAuthFailure(keys.ip, AUTH_IP_FAILURE_LIMIT, now);
    recordLoginFailure(req, details);
};

const clearAuthFailures = (req) => {
    const keys = authGuardKeys(req);
    // 只清除当前设备的失败记录；若该 IP 尚未被整体限制，也顺手清掉聚合计数，避免管理员正常登录后仍被残留计数影响
    authFailureState.delete(keys.device);
    const ipEntry = authFailureState.get(keys.ip);
    if (ipEntry && ipEntry.lockedUntil <= Date.now()) authFailureState.delete(keys.ip);
};

const rejectAuthThrottled = (req, res, guard) => {
    // 锁定期间后台会不断重试受保护接口，按「设备 + 60 秒」去重，避免审计日志被 429 刷满
    recordLoginFailure(req, { source: 'throttle', status: 429, blocked: true, reason: '设备已被临时锁定', dedupeMs: 60 * 1000 });
    res.set('Retry-After', String(guard.retryAfter || 900));
    return res.status(429).json({ message: '当前设备尝试次数过多，请稍后再试', retryAfter: guard.retryAfter || 900 });
};

// === 登录失败审计日志（后台「访问安全」模块）===
// 单独文件持久化，不进入业务数据 / 备份；只有管理员鉴权后的接口能读取。
// 飞牛版只保留审计所需的来源、账号和失败原因等信息。
const omitAuditSecrets = process.env.APPLIANCE_MODE === '1';
function auditRecord(entry) {
    if (omitAuditSecrets) {
        delete entry.password;
        delete entry.secretLabel;
    }
    return entry;
}
// 日志不设条数上限，用「一行一条 JSON」追加写入，记录再多也不会每次失败都重写整个文件。
const LOGIN_FAILURES_PATH = path.join(DATA_DIR, 'login-failures.ndjson');
const LEGACY_LOGIN_FAILURES_PATH = path.join(DATA_DIR, 'login-failures.json');
const LOGIN_FAILURE_SOURCES = {
    login: '登录尝试',
    session: '后台鉴权',
    verify: '安全设置核验',
    recover: '找回密码',
    throttle: '触发临时锁定',
};
let loginFailures = [];
const lastThrottleLog = new Map();

const serializeLoginFailures = () => loginFailures.map(entry => JSON.stringify(entry)).join('\n') + (loginFailures.length ? '\n' : '');

function loadLoginFailures() {
    // 兼容早期数组格式，自动迁移为逐行追加格式，已有记录一条不丢
    if (fs.existsSync(LEGACY_LOGIN_FAILURES_PATH) && !fs.existsSync(LOGIN_FAILURES_PATH)) {
        try {
            const legacy = JSON.parse(fs.readFileSync(LEGACY_LOGIN_FAILURES_PATH, 'utf8'));
            if (Array.isArray(legacy)) {
                const rows = legacy.filter(item => item && typeof item === 'object').map(auditRecord);
                fs.writeFileSync(LOGIN_FAILURES_PATH, rows.map(item => JSON.stringify(item)).join('\n') + (rows.length ? '\n' : ''), { encoding: 'utf8', mode: 0o600 });
                fs.rmSync(LEGACY_LOGIN_FAILURES_PATH, { force: true });
            }
        } catch (err) {
            console.error('Failed to migrate login-failures.json', err.message);
        }
    }
    try {
        if (!fs.existsSync(LOGIN_FAILURES_PATH)) return;
        loginFailures = fs.readFileSync(LOGIN_FAILURES_PATH, 'utf8')
            .split('\n')
            .filter(line => line.trim())
            .map(line => { try { return JSON.parse(line); } catch { return null; } })
            .filter(entry => entry && typeof entry === 'object').map(auditRecord);
    } catch (err) {
        console.error('Error reading login-failures.ndjson', err.message);
    }
}

// 追加一条：O(1) 写入，不受日志总量影响
function appendLoginFailure(entry) {
    auditRecord(entry);
    fs.appendFileSync(LOGIN_FAILURES_PATH, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
    loginFailures.push(entry);
}

// 删除记录后全量重写（原子替换，避免写坏）
function saveLoginFailures() {
    const temporaryPath = `${LOGIN_FAILURES_PATH}.${process.pid}.tmp`;
    try {
        fs.writeFileSync(temporaryPath, serializeLoginFailures(), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(temporaryPath, LOGIN_FAILURES_PATH);
    } finally {
        fs.rmSync(temporaryPath, { force: true });
    }
}

// 完整解析 User-Agent：浏览器 / 系统 / 设备类型、厂商、型号、CPU 与渲染引擎都记下来
function loginClientDetails(req, ip) {
    const uaString = String(req.get('user-agent') || '').slice(0, 500);
    let ua = {};
    try { ua = parseUA(uaString) || {}; } catch { /* 解析不了也要把原始 UA 留下 */ }
    const geo = ip ? geoip.lookup(ip) : null;
    // 本地 / 内网 IP 本来就没有公开归属地数据，明确标注出来，避免被误认为「没查出来」
    const ipType = !ip || ip === '未知' ? 'unknown' : isLoopbackIp(ip) ? 'loopback' : isPrivateNetworkIp(ip) ? 'private' : 'public';
    const locationNote = ipType === 'loopback' || ipType === 'private'
        ? '本地 / 内网地址'
        : ipType === 'unknown' ? '未获取到 IP' : '公网地址（暂无归属地数据）';
    const join = (...parts) => parts.filter(Boolean).join(' ');
    const browserName = ua.browser && ua.browser.name || '';
    const browserVersion = ua.browser && ua.browser.version || '';
    const osName = ua.os && ua.os.name || '';
    const osVersion = ua.os && ua.os.version || '';
    const deviceVendor = ua.device && ua.device.vendor || '';
    const deviceModel = ua.device && ua.device.model || '';
    const deviceType = (ua.device && ua.device.type) || (uaString ? 'desktop' : 'unknown');
    const missing = uaString ? '未识别' : '未提供 UA';
    return {
        location: geo ? [geo.country, geo.region, geo.city].filter(Boolean).join(', ') : 'Unknown',
        country: geo ? geo.country || '' : '',
        region: geo ? geo.region || '' : '',
        city: geo ? geo.city || '' : '',
        ipType,
        locationNote,
        userAgent: uaString,
        browserName, browserVersion,
        browser: join(browserName, browserVersion) || missing,
        osName, osVersion,
        os: join(osName, osVersion) || missing,
        deviceType, deviceVendor, deviceModel,
        device: deviceType,
        device_model: join(deviceVendor, deviceModel) || missing,
        cpu: (ua.cpu && ua.cpu.architecture) || '',
        engine: join(ua.engine && ua.engine.name, ua.engine && ua.engine.version),
    };
}

function basicAuthCredentials(req) {
    const match = /^Basic\s+(.+)$/i.exec(String(req.headers.authorization || '').trim());
    if (!match) return { username: '', password: '' };
    try {
        const decoded = Buffer.from(match[1], 'base64').toString('utf8');
        const separator = decoded.indexOf(':');
        if (separator < 0) return { username: decoded, password: '' };
        return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
    } catch {
        return { username: '', password: '' };
    }
}

function guessLoginFailureSource(req) {
    const route = String(req.path || req.originalUrl || '');
    if (route.includes('/recover-password')) return 'recover';
    if (route.endsWith('/login')) return 'login';
    if (route.includes('/security')) return 'verify';
    return 'session';
}

function recordLoginFailure(req, options = {}) {
    try {
        const now = Date.now();
        const source = LOGIN_FAILURE_SOURCES[options.source] ? options.source : guessLoginFailureSource(req);
        const deviceKey = authGuardKeys(req).device;
        if (options.dedupeMs) {
            const last = lastThrottleLog.get(deviceKey) || 0;
            if (now - last < options.dedupeMs) return;
            lastThrottleLog.set(deviceKey, now);
            if (lastThrottleLog.size > 2000) {
                for (const [key, value] of lastThrottleLog) if (now - value > 24 * 60 * 60 * 1000) lastThrottleLog.delete(key);
            }
        }
        const ip = getClientIp(req) || requestIpKey(req);
        const details = loginClientDetails(req, ip);
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        let credentials = options.credentials;
        if (!credentials) {
            const basic = basicAuthCredentials(req);
            credentials = basic.username || basic.password
                ? basic
                : { username: body.username, password: body.password };
        }
        const clean = (value) => String(value === undefined || value === null ? '' : value).slice(0, 256);
        appendLoginFailure({
            id: `${now.toString(36)}-${crypto.randomBytes(5).toString('hex')}`,
            time: new Date(now).toISOString(),
            timestamp: now,
            ip: ip || '未知',
            location: details.location,
            country: details.country,
            region: details.region,
            city: details.city,
            ipType: details.ipType,
            locationNote: details.locationNote,
            username: clean(credentials.username),
            password: clean(credentials.password),
            secretLabel: options.secretLabel || '密码',
            source,
            reason: String(options.reason || LOGIN_FAILURE_SOURCES[source] || '登录失败').slice(0, 120),
            status: Number(options.status) || 401,
            blocked: options.blocked === true,
            deviceId: String(req.authDeviceId || requestCookie(req, AUTH_DEVICE_COOKIE) || '').slice(0, 64),
            path: String(req.path || req.originalUrl || '').slice(0, 300),
            method: String(req.method || '').slice(0, 10),
            userAgent: details.userAgent,
            browser: details.browser,
            browserName: details.browserName,
            browserVersion: details.browserVersion,
            os: details.os,
            osName: details.osName,
            osVersion: details.osVersion,
            device: details.device,
            deviceType: details.deviceType,
            deviceVendor: details.deviceVendor,
            deviceModel: details.deviceModel,
            device_model: details.device_model,
            cpu: details.cpu,
            engine: details.engine,
            forwardedFor: String(req.headers['x-forwarded-for'] || '').slice(0, 300),
        });
    } catch (err) {
        console.error('Failed to record login failure', err.message);
    }
}

loadLoginFailures();

// 用于用户名不匹配时也做一次等时 bcrypt 比较，避免通过响应时间枚举账号
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('xun-auth-dummy-password-not-real', 10);

// Auth Middleware
const checkAuth = async (req, res, next) => {
    if (!adminConfig) {
        return res.status(503).json({ message: 'Please complete the initial setup first' });
    }
    const guard = getAuthGuard(req);
    if (guard.blocked) return rejectAuthThrottled(req, res, guard);
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return res.status(401).json({ message: 'Unauthorized: No credentials provided' });
    }

    try {
        const basicMatch = /^Basic\s+(.+)$/i.exec(String(authHeader).trim());
        if (!basicMatch) {
            recordAuthFailure(req, { source: 'session', status: 403, reason: '鉴权格式无效' });
            return res.status(403).json({ message: 'Forbidden: Invalid format' });
        }
        const credentials = Buffer.from(basicMatch[1], 'base64').toString();
        const separator = credentials.indexOf(':');
        if (separator < 0) {
            recordAuthFailure(req, { source: 'session', status: 403, reason: '鉴权格式无效' });
            return res.status(403).json({ message: 'Forbidden: Invalid format' });
        }
        const user = credentials.slice(0, separator);
        const pass = credentials.slice(separator + 1);

        // Reload config to ensure latest data
        if (fs.existsSync(adminPath)) {
             adminConfig = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
        }

        const userMatches = user === adminConfig.username;
        const match = await bcrypt.compare(pass, userMatches ? adminConfig.passwordHash : DUMMY_PASSWORD_HASH);
        if (userMatches && match) {
            clearAuthFailures(req);
            res.set('Cache-Control', 'no-store');
            return next();
        }
        recordAuthFailure(req, {
            source: 'session', status: 403,
            credentials: { username: user, password: pass },
            reason: userMatches ? '管理员密码错误' : '管理员账号不存在',
        });
        return res.status(403).json({ message: 'Forbidden: Invalid credentials' });
    } catch (e) {
        recordAuthFailure(req, { source: 'session', status: 403, reason: '鉴权格式无效' });
        return res.status(403).json({ message: 'Forbidden: Invalid format' });
    }
};

// First-run setup is available only while admin.json does not exist.
app.get('/api/setup/status', (req, res) => {
    const instanceId = db.settings && typeof db.settings.siteInstanceId === 'string' ? db.settings.siteInstanceId : '';
    res.json({ required: !fs.existsSync(adminPath), instanceId });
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
const UPLOAD_MAX_BYTES = Number(process.env.MAX_UPLOAD_BYTES) || 2 * 1024 * 1024 * 1024;
const UPLOAD_ALLOWED_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.jfif', '.webp', '.gif', '.bmp', '.ico', '.svg', '.avif',
    '.apk', '.xapk', '.apks', '.ipa', '.exe', '.msi', '.msix', '.msixbundle', '.appxbundle',
    '.dmg', '.pkg', '.deb', '.rpm', '.appimage', '.snap', '.flatpak', '.fpk',
    '.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.xz'
]);
const rejectUnsupportedUpload = () => {
    const error = new Error('UNSUPPORTED_FILE_TYPE');
    error.status = 400;
    return error;
};
const upload = multer({
    storage,
    limits: { fileSize: UPLOAD_MAX_BYTES, files: 12, fields: 30, fieldSize: 64 * 1024, parts: 48 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        if (!UPLOAD_ALLOWED_EXTENSIONS.has(ext)) return cb(rejectUnsupportedUpload());
        cb(null, true);
    },
});

// 恢复备份：只接受 .json，流式写临时文件不占内存、不限制文件大小（数据量再大也能恢复）
const restoreUpload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            const dir = path.join(os.tmpdir(), 'xun-restore');
            try { fs.mkdirSync(dir, { recursive: true }); } catch (error) { /* 目录已存在 */ }
            cb(null, dir);
        },
        filename: (req, file, cb) => cb(null, `restore-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.json`),
    }),
    limits: { files: 1, fields: 10 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        if (ext !== '.json') return cb(rejectUnsupportedUpload());
        cb(null, true);
    },
});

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
    deb: 'Linux', rpm: 'Linux', appimage: 'Linux', snap: 'Linux', flatpak: 'Linux',
    fpk: 'fnOS'
};
const PLATFORMS = ['Android', 'iOS', 'Windows', 'macOS', 'Linux', 'PC', 'fnOS'];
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
    if (key === 'fnos' || key === 'nas' || key === 'feiniu') return 'fnOS';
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
    drafts: [],
    shares: [],
    autoImports: []
};

let analytics = {
    downloads: [],
    visits: []
};

const loadData = () => {
    try {
        const data = fs.readFileSync(dataPath, 'utf8');
        db = JSON.parse(data);
        if (Array.isArray(db)) db = { apps: db, categories: [], banners: [], notices: [], settings: {}, submissions: [], shares: [], autoImports: [] };
        if (!db.categories) db.categories = [];
        if (!db.banners) db.banners = [];
        if (!db.notices) db.notices = [];
        if (!db.settings) db.settings = {};
        if (!db.submissions) db.submissions = [];
        if (!db.drafts) db.drafts = [];
        if (!Array.isArray(db.shares)) db.shares = [];
        if (!Array.isArray(db.autoImports)) db.autoImports = [];
        if (!Array.isArray(db.autoImports)) db.autoImports = [];
        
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
        db = { apps: [], categories: [], banners: [], notices: [], settings: {}, submissions: [], drafts: [], shares: [], autoImports: [] };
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

// 首次启动 / 升级到该版本时补一个默认分类，避免全新安装后分类列表为空、发布应用没有分类可选。
// 只执行一次（写入 settings 标记），之后管理员把它删掉也不会被自动加回来。
const DEFAULT_CATEGORY_NAME = '应用';
function ensureDefaultCategory() {
    if (!db.settings || typeof db.settings !== 'object') db.settings = {};
    if (db.settings.defaultCategorySeeded === true) return;
    if (!Array.isArray(db.categories)) db.categories = [];
    db.settings.defaultCategorySeeded = true;
    if (!db.categories.length) {
        let id = Date.now();
        while (db.categories.some(category => String(category.id) === String(id))) id += 1;
        db.categories.push({ id, name: DEFAULT_CATEGORY_NAME, sort: 0, parentId: null });
    }
    saveData();
}

// 每次全新初始化 / 数据被清空后生成新的实例 id，前端据此清理浏览器里上一套站点的主题与缓存。
function ensureSiteInstanceId() {
    if (!db.settings || typeof db.settings !== 'object') db.settings = {};
    if (typeof db.settings.siteInstanceId === 'string' && db.settings.siteInstanceId.trim()) return;
    db.settings.siteInstanceId = crypto.randomUUID();
    saveData();
}

// 首次启动立即创建完整的数据结构，后续备份和恢复不依赖手动建文件。
if (!fs.existsSync(dataPath)) saveData();
if (!fs.existsSync(analyticsPath)) saveAnalytics();
loadData();
ensureDefaultCategory();
ensureSiteInstanceId();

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

function forwardedHeaderIps(req, header) {
    return String(req.headers[header] || '')
        .split(',').map(item => normalizeIpAddress(item)).filter(Boolean);
}

// 反向代理 / 内网穿透客户端可能跑在 NAS 本机（回环、Unix socket）或局域网其它设备上：
// 只有 TCP 对端是这些内网地址时才采信转发头；公网直连完全不读转发头，客户端伪造无效。
function isTrustedForwardingPeer(socketIp) {
    return !socketIp || isPrivateNetworkIp(socketIp);
}

// 记录真实的公网访问 IP：
// - 直接连接：只认 TCP 对端地址，客户端自己塞的 X-Forwarded-For / CF-Connecting-IP 等一概不信
// - 同机回环反向代理 / 飞牛网关 / 局域网里的内网穿透客户端：取 X-Forwarded-For 最右侧
//   （离服务最近的代理亲眼看到的客户端）地址，X-Real-IP 等常见头同样识别
// - 穿透工具不传任何真实 IP 头时只能看到代理自己的地址，需在穿透配置里开启真实 IP 透传
// - CDN（如 Cloudflare）可在可信代理后用 CLIENT_IP_HEADER=cf-connecting-ip 指定真实 IP 请求头
function getClientIp(req) {
    const socket = req.socket || req.connection || {};
    const socketIp = normalizeIpAddress(socket.remoteAddress);
    const trustEnabled = TRUST_PROXY_SETTING !== false;
    const behindTrustedProxy = !socketIp || (trustEnabled && isPrivateNetworkIp(socketIp));

    if (behindTrustedProxy) {
        const configuredHeader = String(process.env.CLIENT_IP_HEADER || '').trim().toLowerCase();
        if (configuredHeader && req.headers[configuredHeader] !== undefined) {
            const values = forwardedHeaderIps(req, configuredHeader);
            if (values.length) return values[values.length - 1];
        }
        // 常见内网穿透 / CDN 的真实 IP 头：只在可信代理之后采信，
        // 公网直连时完全不读这些头，客户端伪造无效。
        for (const header of ['cf-connecting-ip', 'true-client-ip', 'x-client-ip']) {
            if (req.headers[header] === undefined) continue;
            const values = forwardedHeaderIps(req, header);
            if (values.length) return values[values.length - 1];
        }
        // RFC 7239 Forwarded: for=203.0.113.45;proto=https
        const forwardedHeader = String(req.headers['forwarded'] || '');
        const forMatch = /for=([^;,\s]+)/i.exec(forwardedHeader);
        if (forMatch) {
            const value = forMatch[1].replace(/^"|"$/g, '').replace(/^\[|\]$/g, '');
            const ip = normalizeIpAddress(value);
            if (ip && !isLoopbackIp(ip)) return ip;
        }
        // XFF 从右往左取第一个非回环地址，避免多层同机代理把最右侧写成 127.0.0.1 被误判成内网
        const forwarded = forwardedHeaderIps(req, 'x-forwarded-for');
        for (let index = forwarded.length - 1; index >= 0; index--) {
            if (!isLoopbackIp(forwarded[index])) return forwarded[index];
        }
        const realIp = normalizeIpAddress(String(req.headers['x-real-ip'] || ''));
        if (realIp) return realIp;
        if (forwarded.length) return forwarded[forwarded.length - 1];
    }

    const expressIp = normalizeIpAddress(String(req.ip || ''));
    // 直接连接或非可信对端：使用 TCP 对端地址（Express 在非回环对端上也不会采信伪造的 XFF）
    if (expressIp && isKnownIp(expressIp)) return expressIp;
    if (socketIp && isKnownIp(socketIp)) return socketIp;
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

// === 外网访问（主服务默认只监听 127.0.0.1；开启后额外单独监听一个「本机 IP:端口」，关闭即停）===
const EXTERNAL_ACCESS_DEFAULT_PORT = 18300;
const EXTERNAL_ACCESS_LOOPBACK_HOST = '127.0.0.1';
// 外网入口只绑定一个具体本机 IP，绝不绑定 0.0.0.0；主服务的监听地址不受影响
const EXTERNAL_PORT_MIN = 1024;
const EXTERNAL_PORT_MAX = 65535;
// 飞牛 NAS 第三方应用端口规范：1024 以下需要 root 权限，系统服务端口要避开，建议使用 18000–19999
const EXTERNAL_PORT_RECOMMENDED_MIN = 18000;
const EXTERNAL_PORT_RECOMMENDED_MAX = 19999;
const FN_OS_RESERVED_PORTS = {
    22: '飞牛 NAS 的 SSH 服务',
    445: '飞牛 NAS 的 SMB 文件共享',
    2049: '飞牛 NAS 的 NFS 文件共享',
    5005: '飞牛 NAS 的 WebDAV 服务',
    5006: '飞牛 NAS 的 WebDAV 服务',
    5666: '飞牛 NAS 系统 Web 界面',
    5667: '飞牛 NAS 系统 Web 界面',
    8000: '飞牛影视',
};

function getExternalAccessConfig() {
    const raw = db.settings && db.settings.externalAccess && typeof db.settings.externalAccess === 'object'
        ? db.settings.externalAccess
        : {};
    const port = Number.isInteger(raw.port) && raw.port > 0 && raw.port <= 65535 ? raw.port : EXTERNAL_ACCESS_DEFAULT_PORT;
    const allowedHosts = [];
    if (Array.isArray(raw.allowedHosts)) {
        for (const item of raw.allowedHosts) {
            const parsed = normalizeHostEntry(item);
            if (parsed.ok && !allowedHosts.includes(parsed.host)) allowedHosts.push(parsed.host);
        }
    }
    return {
        enabled: raw.enabled === true,
        port,
        allowedHosts,
        bindHost: typeof raw.bindHost === 'string' ? raw.bindHost.trim() : '',
    };
}

function listLanAddresses() {
    const addresses = [];
    try {
        const interfaces = os.networkInterfaces();
        for (const entries of Object.values(interfaces)) {
            for (const entry of entries || []) {
                const family = typeof entry.family === 'string' ? entry.family : (entry.family === 4 ? 'IPv4' : '');
                if (family === 'IPv4' && !entry.internal && entry.address) addresses.push(entry.address);
            }
        }
    } catch (error) {
        // 读取网卡失败不影响功能，前端只是少显示几个内网地址
    }
    return [...new Set(addresses)];
}

// 外网入口可选的绑定地址：仅本机真实拥有的 IP，不含 0.0.0.0
function externalBindCandidates() {
    return [...new Set([EXTERNAL_ACCESS_LOOPBACK_HOST, ...listLanAddresses()])];
}

// 自动选一个最可能是「局域网地址」的本机 IP（优先 192.168.x，其次 10.x / 172.16-31.x），避免选到虚拟网卡
function preferredLanAddress() {
    const score = ip => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
    return [...listLanAddresses()].sort((a, b) => score(a) - score(b))[0] || EXTERNAL_ACCESS_LOOPBACK_HOST;
}

// 留空 / auto 表示自动；显式指定时必须是当前机器真实拥有的地址，否则报错而不是静默回退
function resolveExternalBindHost(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw || raw === 'auto') return preferredLanAddress();
    return externalBindCandidates().includes(raw) ? raw : null;
}

function externalPortRules() {
    const reservedPorts = Object.entries(FN_OS_RESERVED_PORTS).map(([port, label]) => ({ port: Number(port), label }));
    reservedPorts.push({ port: PORT, label: '本站主服务端口' });
    return {
        host: EXTERNAL_ACCESS_LOOPBACK_HOST,
        bindCandidates: externalBindCandidates(),
        minPort: EXTERNAL_PORT_MIN,
        maxPort: EXTERNAL_PORT_MAX,
        recommendedMin: EXTERNAL_PORT_RECOMMENDED_MIN,
        recommendedMax: EXTERNAL_PORT_RECOMMENDED_MAX,
        reservedPorts,
    };
}

function validateExternalPort(value) {
    let port = NaN;
    if (typeof value === 'number') port = value;
    else if (typeof value === 'string' && /^\d{1,5}$/.test(value.trim())) port = Number(value.trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return { ok: false, message: '端口必须是 1–65535 之间的整数' };
    }
    if (port < EXTERNAL_PORT_MIN) {
        return { ok: false, message: '飞牛 NAS 应用以普通用户权限运行，1024 以下端口无法监听，请填写 1024–65535 之间的端口' };
    }
    const reserved = externalPortRules().reservedPorts.find(item => item.port === port);
    if (reserved) {
        return { ok: false, message: `端口 ${port} 不可用（${reserved.label}），请更换其他端口` };
    }
    if (port < EXTERNAL_PORT_RECOMMENDED_MIN || port > EXTERNAL_PORT_RECOMMENDED_MAX) {
        return { ok: true, port, warning: `端口 ${port} 可以使用，飞牛 NAS 第三方应用建议使用 ${EXTERNAL_PORT_RECOMMENDED_MIN}–${EXTERNAL_PORT_RECOMMENDED_MAX} 之间的端口` };
    }
    return { ok: true, port };
}

function normalizeHostEntry(input) {
    let raw = typeof input === 'string' ? input.trim().toLowerCase() : '';
    if (!raw) return { ok: false, message: '请输入域名或 IP' };
    if (raw.length > 320) return { ok: false, message: '域名或 IP 过长' };
    raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
    raw = raw.split(/[/?#]/)[0];
    if (!raw) return { ok: false, message: '请输入域名或 IP' };
    if (raw.includes('@')) return { ok: false, message: '请填写域名或 IP，不要带账号信息' };
    let wildcard = false;
    if (raw.startsWith('*.')) {
        wildcard = true;
        raw = raw.slice(2);
    } else if (raw.includes('*')) {
        return { ok: false, message: '通配符只能写成 *.example.com 的形式' };
    }
    let host = raw;
    if (host.startsWith('[')) {
        const end = host.indexOf(']');
        if (end < 0) return { ok: false, message: 'IPv6 地址格式不正确' };
        const rest = host.slice(end + 1);
        if (rest && !/^:\d{1,5}$/.test(rest)) return { ok: false, message: '域名或 IP 格式不正确' };
        host = host.slice(1, end);
    } else if (host.split(':').length === 2) {
        const [name, port] = host.split(':');
        if (!/^\d{1,5}$/.test(port)) return { ok: false, message: '域名或 IP 格式不正确' };
        host = name;
    }
    host = host.replace(/\.+$/, '');
    if (!host) return { ok: false, message: '请输入域名或 IP' };
    if (isIP(host)) {
        if (wildcard) return { ok: false, message: 'IP 地址不能使用 *. 通配符' };
        return { ok: true, host };
    }
    if (host.length > 253) return { ok: false, message: '域名过长' };
    const labels = host.split('.');
    if (labels.length < 2) return { ok: false, message: '请输入完整域名（如 app.example.com）或 IP 地址' };
    if (!labels.every(label => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
        return { ok: false, message: '域名格式不正确，只能包含字母、数字、短横线和点' };
    }
    if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(labels[labels.length - 1])) {
        return { ok: false, message: '域名后缀格式不正确' };
    }
    return { ok: true, host: wildcard ? `*.${host}` : host };
}

function requestHostname(hostHeader) {
    let value = typeof hostHeader === 'string' ? hostHeader.trim().toLowerCase() : '';
    if (!value) return '';
    if (value.startsWith('[')) {
        const end = value.indexOf(']');
        return end > 0 ? value.slice(1, end) : '';
    }
    if (value.split(':').length === 2) value = value.split(':')[0];
    return value.replace(/\.+$/, '');
}

function isAllowedExternalHost(hostname, allowedHosts) {
    if (!hostname) return false;
    for (const entry of allowedHosts) {
        if (entry === hostname) return true;
        // *.example.com 匹配任意子域名（不含 example.com 本身）
        if (entry.startsWith('*.') && hostname.endsWith(entry.slice(1)) && hostname.length > entry.length - 1) return true;
    }
    return false;
}

function normalizeIpAddress(value) {
    if (typeof value !== 'string') return '';
    let ip = value.trim().toLowerCase();
    if (!ip) return '';
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    const zone = ip.indexOf('%');
    if (zone > -1) ip = ip.slice(0, zone);
    return isIP(ip) ? ip : '';
}

function isLoopbackIp(ip) {
    if (isIP(ip) === 4) return ip.startsWith('127.');
    return ip === '::1';
}

function isPrivateNetworkIp(ip) {
    const version = isIP(ip);
    if (version === 4) {
        const [a, b] = ip.split('.').map(Number);
        if (a === 10 || a === 127) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 169 && b === 254) return true;
        // 100.64.0.0/10 是运营商 CGNAT / 部分内网穿透与 Tailscale 的虚拟网段，不属于局域网；
        // 把它当内网会让穿透入口绕过白名单，这里明确按外网地址处理。
        return false;
    }
    if (version === 6) {
        const first = parseInt(ip.split(':')[0] || '0', 16);
        if (ip === '::1' || ip === '::') return true;
        if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 唯一本地地址
        if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 链路本地
        return false;
    }
    return false;
}

// 收集可信代理传来的全部候选来源 IP（常见转发头 + RFC 7239 Forwarded）
function forwardedHeaderValues(req) {
    const values = [];
    const headers = ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip'];
    const configuredHeader = String(process.env.CLIENT_IP_HEADER || '').trim().toLowerCase();
    if (configuredHeader) headers.unshift(configuredHeader);
    for (const header of headers) {
        for (const ip of forwardedHeaderIps(req, header)) values.push(ip);
    }
    const forwardedHeader = String(req.headers['forwarded'] || '');
    const pattern = /for=("[^"]*"|[^;,\s]+)/gi;
    let match;
    while ((match = pattern.exec(forwardedHeader))) {
        const value = match[1].replace(/^"|"$/g, '').replace(/^\[|\]$/g, '');
        const ip = normalizeIpAddress(value);
        if (ip) values.push(ip);
    }
    return values;
}

// 白名单判定用的来源 IP：与访问统计使用同一套可信代理规则，
// 局域网里的穿透客户端 / 网关转发的 X-Forwarded-For 不会再被丢弃。
function externalGateClientIp(req) {
    const socketIp = normalizeIpAddress(req.socket && req.socket.remoteAddress);
    if (isTrustedForwardingPeer(socketIp)) {
        // 转发链里只要出现公网 / 穿透网段地址，就说明这次请求不是纯内网直连；
        // 即使另一个转发头里写的是内网地址，也要按外网来源校验白名单。
        const externalIp = forwardedHeaderValues(req).find(ip => !isPrivateNetworkIp(ip));
        if (externalIp) return externalIp;
    }
    const detected = getClientIp(req);
    if (detected) return detected;
    return socketIp;
}

// Host 由客户端或反向代理提供，只能作为「访问地址」信号，不能单凭它认定是内网直连。
function isLocalHostname(hostname) {
    return hostname === 'localhost' || isLoopbackIp(hostname);
}

function isPrivateHostname(hostname) {
    return hostname.endsWith('.local') || isPrivateNetworkIp(hostname);
}

// 直连 Host 之外，可信代理还可以用 X-Forwarded-Host 保留客户端原始访问域名。
// 反代 / 穿透把 Host 改写成 127.0.0.1 或内网 IP 时，靠它按原始域名校验白名单。
function requestHostCandidates(req, trustForwardedHost) {
    const names = [];
    const add = value => {
        const hostname = requestHostname(value);
        if (hostname && !names.includes(hostname)) names.push(hostname);
    };
    add(req.headers.host);
    if (trustForwardedHost) {
        const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0];
        add(forwardedHost);
    }
    return names;
}

const EXTERNAL_ACCESS_DENIED_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>访问受限</title>
<style>
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
background:radial-gradient(1200px 600px at 50% -10%,#e0ecff 0%,#f5f7fb 55%,#eef2f7 100%);color:#1e293b}
.card{position:relative;width:100%;max-width:430px;padding:36px 28px 30px;border-radius:26px;text-align:center;background:rgba(255,255,255,.86);
border:1px solid rgba(148,163,184,.22);box-shadow:0 30px 70px -35px rgba(15,23,42,.45);backdrop-filter:blur(10px);animation:rise .5s cubic-bezier(.22,1,.36,1) both}
.shield{position:relative;width:86px;height:86px;margin:0 auto 20px;display:flex;align-items:center;justify-content:center;border-radius:26px;
background:linear-gradient(135deg,#fee2e2,#fff1f2);color:#e11d48;animation:float 3.6s ease-in-out infinite}
.shield:before,.shield:after{content:"";position:absolute;inset:0;border-radius:26px;border:1.5px solid rgba(225,29,72,.35);animation:ring 2.4s ease-out infinite}
.shield:after{animation-delay:1.2s}
.shield svg{width:42px;height:42px;position:relative;z-index:1}
h1{margin:0 0 10px;font-size:21px;letter-spacing:.2px}
p{margin:0;font-size:14px;line-height:1.75;color:#64748b}
.tag{display:inline-flex;align-items:center;gap:7px;margin-top:20px;padding:8px 14px;border-radius:999px;background:#f1f5f9;color:#475569;font-size:12px}
.dot{width:7px;height:7px;border-radius:50%;background:#94a3b8;animation:blink 1.8s ease-in-out infinite}
@keyframes rise{from{opacity:0;transform:translateY(18px) scale(.97)}to{opacity:1;transform:none}}
@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
@keyframes ring{0%{opacity:.7;transform:scale(1)}100%{opacity:0;transform:scale(1.42)}}
@keyframes blink{0%,100%{opacity:.35}50%{opacity:1}}
@media (prefers-color-scheme:dark){body{background:radial-gradient(900px 500px at 50% -10%,#1e2b4d 0%,#0f172a 60%,#0b1220 100%);color:#e2e8f0}
.card{background:rgba(30,41,59,.82);border-color:rgba(100,116,139,.3)}p{color:#94a3b8}.shield{background:linear-gradient(135deg,#3f1d2b,#2a1520)}
.tag{background:#334155;color:#cbd5e1}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style></head>
<body><main class="card">
<div class="shield"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.6-2.9 8.1-7 10-4.1-1.9-7-5.4-7-10V6l7-3z"/><path d="M9.5 12l1.9 1.9 3.6-3.9"/></svg></div>
<h1>该地址暂时无法访问</h1>
<p>当前访问的域名或 IP 不在本站的外网访问白名单中。<br>如需访问，请联系站点管理员将你的域名或 IP 加入白名单；局域网内访问不受影响。</p>
<div class="tag"><span class="dot"></span>外网访问保护已开启</div>
</main></body></html>`;

function sendExternalAccessDenied(req, res) {
    res.status(403);
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    const wantsHtml = (req.headers.accept || '').includes('text/html');
    if (req.path.startsWith('/api') || !wantsHtml) {
        return res.json({ message: '当前访问的域名或 IP 未加入外网访问白名单，无法访问' });
    }
    return res.type('html').send(EXTERNAL_ACCESS_DENIED_HTML);
}

// 管理入口豁免：白名单保护的是站点内容，不能把管理员自己锁在外面。
// 否则开启后从白名单外的域名访问时，连登录接口和「外网访问」配置接口都会被 403 拦住，导致无法再添加域名。
// 这些路径要么自带独立鉴权（后台接口 checkAuth、登录接口校验凭据），要么只是前端外壳 / 静态资源，不泄露站点内容。
function isExternalManagementPath(pathname) {
    if (!pathname) return false;
    if (pathname === '/api/login' || pathname === '/xun' || pathname === '/favicon.ico' || pathname === '/manifest.json' || pathname === '/robots.txt') return true;
    if (pathname.startsWith('/api/xun/') || pathname.startsWith('/xun/') || pathname.startsWith('/assets/')) return true;
    if (GATEWAY_PREFIX) {
        const prefix = GATEWAY_PREFIX.replace(/\/$/, '');
        if (pathname === `${prefix}/xun` || pathname.startsWith(`${prefix}/xun/`) || pathname.startsWith(`${prefix}/assets/`)) return true;
    }
    return false;
}

function externalAccessGate(req, res, next) {
    let config;
    try {
        config = getExternalAccessConfig();
    } catch (error) {
        return next(error);
    }
    if (!config.enabled) return next();
    if (isExternalManagementPath(req.path)) return next();

    const socketIp = normalizeIpAddress(req.socket && req.socket.remoteAddress);
    const trustedProxy = isTrustedForwardingPeer(socketIp);
    const clientIp = externalGateClientIp(req);
    const hostnames = requestHostCandidates(req, trustedProxy);

    // 内网直连的判定必须同时看「访问地址」和「真实来源」，且不能只看 Host：
    // 内网穿透 / 公网 IP:端口 的流量最终也是从 127.0.0.1、Unix socket 或局域网进入 Node，
    // 客户端或反代只要把 Host 写成 localhost / 内网 IP 就会被误判成内网直接放行。
    // 独立「外网访问」入口上，来自本机回环或本机网卡的连接基本是隧道客户端 / 本地反代，
    // 这些请求一律按外网来源校验白名单，不再享受内网直连豁免。
    const selfPeer = Boolean(socketIp && activeExternalState.host
        && normalizeIpAddress(activeExternalState.host) === socketIp);
    const proxiedExternalEntry = Boolean(req.externalAccessEntry && socketIp
        && (isLoopbackIp(socketIp) || selfPeer));
    const hostIsLocal = hostnames.length > 0
        && hostnames.every(hostname => isLocalHostname(hostname) || isPrivateHostname(hostname));
    const clientIsLocal = !clientIp || isPrivateNetworkIp(clientIp);
    if (hostIsLocal && clientIsLocal && !proxiedExternalEntry) return next();

    // 公网域名 / 公网 IP / 穿透网段（含 100.64.0.0/10）必须命中白名单。
    // 有 X-Forwarded-Host 时，所有对外访问域名都要命中，避免只改了 Host 就能绕过。
    const externalHostnames = hostnames.filter(hostname => !isLocalHostname(hostname) && !isPrivateHostname(hostname));
    if (externalHostnames.length > 0) {
        if (externalHostnames.every(hostname => isAllowedExternalHost(hostname, config.allowedHosts))) return next();
        return sendExternalAccessDenied(req, res);
    }

    // Host 看起来是 localhost / 内网地址，但来源不是内网（或来自外网入口上的本机代理）：
    // 除非管理员明确把该地址加入白名单，否则同样拦截。
    if (hostnames.length > 0 && hostnames.every(hostname => isAllowedExternalHost(hostname, config.allowedHosts))) return next();
    return sendExternalAccessDenied(req, res);
}

// 外网访问端口：单独起一个只绑定「某一个本机 IP」的 HTTP 服务，复用同一个 Express 应用；关闭开关后立即销毁
const activeExternalState = { server: null, sockets: new Set(), port: null, host: null, listening: false, error: '' };

function closeExternalListener() {
    const server = activeExternalState.server;
    const sockets = activeExternalState.sockets;
    activeExternalState.server = null;
    activeExternalState.sockets = new Set();
    activeExternalState.port = null;
    activeExternalState.host = null;
    activeExternalState.listening = false;
    for (const socket of sockets) {
        try { socket.destroy(); } catch (error) { /* 已断开 */ }
    }
    if (!server) return Promise.resolve();
    return new Promise(resolve => {
        let settled = false;
        const finish = () => { if (!settled) { settled = true; resolve(); } };
        try { server.close(finish); } catch (error) { finish(); }
        setTimeout(finish, 800).unref?.();
    });
}

function explainExternalListenError(error, port, host) {
    if (error && error.code === 'EADDRINUSE') return `端口 ${port} 已被其他程序占用，请更换端口后重试`;
    if (error && error.code === 'EACCES') return `没有权限监听端口 ${port}，请更换 1024 以上的端口`;
    if (error && error.code === 'EADDRNOTAVAIL') return `无法绑定 ${host}:${port}，该地址可能已不在本机，请重新选择绑定地址`;
    return `端口 ${port} 启动失败：${error && error.message ? error.message : '未知错误'}`;
}

function listenExternalServer(port, host) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            // 标记请求来自独立的「外网访问」入口，白名单门控据此识别本机上的穿透客户端 / 本地反代连接
            req.externalAccessEntry = true;
            app(req, res);
        });
        const sockets = new Set();
        server.on('connection', socket => {
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
        });
        const onStartupError = error => {
            server.removeListener('listening', onListening);
            reject(error);
        };
        const onListening = () => {
            server.removeListener('error', onStartupError);
            server.on('error', error => {
                activeExternalState.error = explainExternalListenError(error, port, host);
                console.error(`[external-access] ${activeExternalState.error}`);
            });
            activeExternalState.server = server;
            activeExternalState.sockets = sockets;
            activeExternalState.port = port;
            activeExternalState.host = host;
            activeExternalState.listening = true;
            activeExternalState.error = '';
            resolve();
        };
        server.once('error', onStartupError);
        server.once('listening', onListening);
        server.listen({ port, host, exclusive: true });
    });
}

let externalAccessApplyChain = Promise.resolve();

function applyExternalAccess() {
    const run = async () => {
        const config = getExternalAccessConfig();
        if (!config.enabled) {
            await closeExternalListener();
            activeExternalState.error = '';
            return { ok: true };
        }
        const bindHost = resolveExternalBindHost(config.bindHost);
        if (!bindHost) {
            await closeExternalListener();
            const message = `绑定的本机 IP「${config.bindHost}」已不存在，请重新选择绑定地址`;
            activeExternalState.error = message;
            return { ok: false, message };
        }
        if (activeExternalState.listening && activeExternalState.server
            && activeExternalState.port === config.port && activeExternalState.host === bindHost) {
            return { ok: true };
        }
        await closeExternalListener();
        try {
            await listenExternalServer(config.port, bindHost);
            return { ok: true };
        } catch (error) {
            const message = explainExternalListenError(error, config.port, bindHost);
            activeExternalState.error = message;
            console.error(`[external-access] ${message}`);
            return { ok: false, message };
        }
    };
    const next = externalAccessApplyChain.then(run, run);
    externalAccessApplyChain = next.then(() => undefined, () => undefined);
    return next;
}

function externalAdminView() {
    const config = getExternalAccessConfig();
    return {
        enabled: config.enabled,
        port: config.port,
        allowedHosts: config.allowedHosts,
        bindHost: config.bindHost,
        runtime: {
            host: activeExternalState.host || resolveExternalBindHost(config.bindHost) || EXTERNAL_ACCESS_LOOPBACK_HOST,
            bindHost: config.bindHost,
            listening: activeExternalState.listening,
            activePort: activeExternalState.port,
            error: activeExternalState.error,
            lanAddresses: listLanAddresses(),
            mainPort: PORT,
            basePath: GATEWAY_PREFIX || '',
        },
        rules: externalPortRules(),
    };
}

// === 分享（链接 / 二维码 / 海报，永久记录 + 统计）===
const SHARE_STYLES = ['card', 'dark', 'magazine'];
const SHARE_VISITOR_COOKIE = 'qm_share_visitor';
const SHARE_MAX_VISITORS = 20000;
const SHARE_POSTER_DIR_NAME = 'share-posters';
const SHARE_POSTER_UPLOAD = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 1 },
});

function normalizeShareJump(value) {
    // 跳转位置只保留「默认（应用详情 / 站点主页）」与「站点主页」两种，不再支持自定义路径
    return typeof value === 'string' && value.trim() === 'site' ? 'site' : '';
}

function normalizePosterConfig(input) {
    const src = input && typeof input === 'object' ? input : {};
    const image = typeof src.image === 'string' && /^\/uploads\/share-posters\/[A-Za-z0-9._-]+$/.test(src.image) ? src.image : '';
    const clampInt = (value, min, max, fallback) => {
        const num = Number(value);
        if (!Number.isFinite(num)) return fallback;
        return Math.max(min, Math.min(max, Math.round(num)));
    };
    return {
        image,
        blur: clampInt(src.blur, 0, 30, 0),
        dim: clampInt(src.dim, 0, 90, 45),
        jump: normalizeShareJump(src.jump),
    };
}

function sharePosterDir() {
    return path.join(UPLOADS_DIR, SHARE_POSTER_DIR_NAME);
}

function sharePosterFilePath(imageUrl) {
    if (typeof imageUrl !== 'string') return '';
    const match = imageUrl.match(/^\/uploads\/share-posters\/([A-Za-z0-9._-]+)$/);
    if (!match) return '';
    const dir = sharePosterDir();
    const filePath = path.join(dir, match[1]);
    return path.dirname(filePath) === dir ? filePath : '';
}

function removeSharePosterFile(imageUrl) {
    const filePath = sharePosterFilePath(imageUrl);
    if (!filePath) return;
    try { fs.rmSync(filePath, { force: true }); } catch (error) { /* 清理失败不影响主流程 */ }
}

function imageBufferExtension(buffer) {
    if (!buffer || buffer.length < 12) return '';
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return '.png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
    return '';
}

function shareTargetPath(share) {
    const poster = share && share.poster ? share.poster : {};
    if (poster.jump === 'site') return '/';
    return share.target === 'site' ? '/' : `/app/${encodeURIComponent(share.appId)}`;
}

function ensureShares() {
    if (!Array.isArray(db.shares)) db.shares = [];
    return db.shares;
}

function generateShareCode() {
    const alphabet = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    do {
        code = Array.from(crypto.randomBytes(8)).map(byte => alphabet[byte % alphabet.length]).join('');
    } while (ensureShares().some(item => item.code === code));
    return code;
}

function normalizeShareRecord(share) {
    if (!share) return share;
    if (!SHARE_STYLES.includes(share.style)) share.style = 'card';
    share.shareCount = Number(share.shareCount) || 0;
    share.events = { link: 0, poster: 0, qr: 0, system: 0, ...(share.events && typeof share.events === 'object' ? share.events : {}) };
    for (const key of Object.keys(share.events)) share.events[key] = Number(share.events[key]) || 0;
    share.visits = { total: 0, unique: 0, link: 0, qr: 0, ...(share.visits && typeof share.visits === 'object' ? share.visits : {}) };
    for (const key of ['total', 'unique', 'link', 'qr']) share.visits[key] = Number(share.visits[key]) || 0;
    if (!Array.isArray(share.visitors)) share.visitors = [];
    if (typeof share.note !== 'string') share.note = '';
    if (typeof share.enabled !== 'boolean') share.enabled = true;
    if (!share.createdAt) share.createdAt = new Date().toISOString();
    share.poster = normalizePosterConfig(share.poster);
    return share;
}

function findShareByCode(code) {
    const value = String(code || '');
    return ensureShares().find(item => item.code === value) || null;
}

function shareAppFor(share) {
    if (!share || share.target !== 'app') return null;
    return db.apps.find(app => String(app.id) === String(share.appId)) || null;
}

function shareIsLive(share) {
    if (!share || share.enabled !== true) return false;
    if (share.target === 'app') {
        const app = shareAppFor(share);
        return Boolean(app && app.isVisible !== false);
    }
    return true;
}

function findOrCreateShare(target, appId) {
    const shares = ensureShares();
    let share = shares.find(item => target === 'site'
        ? item.target === 'site'
        : (item.target === 'app' && String(item.appId) === String(appId)));
    if (share) return { share: normalizeShareRecord(share), created: false };
    let id = Date.now();
    while (shares.some(item => Number(item.id) === id)) id += 1;
    share = normalizeShareRecord({
        id,
        code: generateShareCode(),
        target,
        appId: target === 'app' ? Number(appId) : null,
        enabled: true,
        style: 'card',
        note: '',
        createdAt: new Date().toISOString(),
        shareCount: 0,
    });
    shares.push(share);
    return { share, created: true };
}

function shareSummary(share) {
    normalizeShareRecord(share);
    const app = share.target === 'app' ? shareAppFor(share) : null;
    return {
        id: share.id,
        code: share.code,
        target: share.target,
        appId: share.appId,
        enabled: share.enabled,
        style: share.style,
        poster: share.poster,
        shareCount: share.shareCount,
        events: share.events,
        visits: share.visits,
        app: share.target === 'app' ? {
            id: app ? app.id : share.appId,
            name: app ? app.name : '',
            icon: app ? app.icon : '',
            platform: app ? app.platform : '',
            category: app ? app.category : '',
            available: Boolean(app && app.isVisible !== false),
        } : null,
    };
}

function adminShareRecord(share) {
    normalizeShareRecord(share);
    const app = share.target === 'app' ? shareAppFor(share) : null;
    return {
        id: share.id,
        code: share.code,
        target: share.target,
        appId: share.appId,
        enabled: share.enabled,
        style: share.style,
        poster: share.poster,
        note: share.note,
        createdAt: share.createdAt,
        lastVisitAt: share.lastVisitAt || '',
        shareCount: share.shareCount,
        events: share.events,
        visits: share.visits,
        title: share.target === 'site' ? publicSiteTitle(db.settings && db.settings.title) : (app ? app.name : '应用已删除'),
        app: share.target === 'app' ? {
            id: app ? app.id : share.appId,
            name: app ? app.name : '',
            icon: app ? app.icon : '',
            platform: app ? app.platform : '',
            category: app ? app.category : '',
            available: Boolean(app && app.isVisible !== false),
        } : null,
    };
}

function sharesAdminPayload() {
    const data = ensureShares().map(adminShareRecord).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const totals = data.reduce((acc, item) => {
        acc.shares += 1;
        if (item.enabled) acc.active += 1;
        acc.shareCount += item.shareCount || 0;
        acc.visits += item.visits.total || 0;
        acc.unique += item.visits.unique || 0;
        acc.linkVisits += item.visits.link || 0;
        acc.qrVisits += item.visits.qr || 0;
        return acc;
    }, { shares: 0, active: 0, shareCount: 0, visits: 0, unique: 0, linkVisits: 0, qrVisits: 0 });
    return { data, totals, styles: SHARE_STYLES };
}

// --- 公开接口：确保分享记录存在、记录访问与分享动作、生成二维码 ---
app.post('/api/share/ensure', (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.target === 'site') {
        const { share, created } = findOrCreateShare('site');
        if (created) saveData();
        return res.json({ share: shareSummary(share) });
    }
    const app = db.apps.find(item => String(item.id) === String(body.appId) && item.isVisible !== false);
    if (!app) return res.status(404).json({ message: '应用不存在或已下架' });
    const { share, created } = findOrCreateShare('app', app.id);
    if (created) saveData();
    return res.json({ share: shareSummary(share) });
});

app.post('/api/share/:code/visit', (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share || !shareIsLive(share)) return res.status(410).json({ message: '分享链接已失效' });
    normalizeShareRecord(share);
    const via = req.body && req.body.via === 'qr' ? 'qr' : 'link';
    let visitorId = requestCookie(req, SHARE_VISITOR_COOKIE);
    if (!visitorId || !/^[a-f0-9]{32}$/.test(visitorId)) {
        visitorId = crypto.randomBytes(16).toString('hex');
        res.cookie(SHARE_VISITOR_COOKIE, visitorId, { httpOnly: true, sameSite: 'lax', maxAge: 365 * 24 * 60 * 60 * 1000, secure: req.secure, path: GATEWAY_PREFIX + '/' });
    }
    share.visits.total += 1;
    share.visits[via] += 1;
    share.lastVisitAt = new Date().toISOString();
    const visitorKey = crypto.createHash('sha256').update(`${visitorId}:${share.code}`).digest('hex').slice(0, 32);
    if (!share.visitors.includes(visitorKey)) {
        share.visitors.push(visitorKey);
        if (share.visitors.length > SHARE_MAX_VISITORS) share.visitors.splice(0, share.visitors.length - SHARE_MAX_VISITORS);
    }
    share.visits.unique = share.visitors.length;
    saveData();
    res.json({ ok: true, code: share.code, target: share.target, appId: share.appId });
});

app.post('/api/share/:code/event', (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share || !shareIsLive(share)) return res.status(410).json({ message: '分享链接已失效' });
    normalizeShareRecord(share);
    const kind = req.body && ['link', 'poster', 'qr', 'system'].includes(req.body.kind) ? req.body.kind : 'link';
    share.events[kind] = (share.events[kind] || 0) + 1;
    share.shareCount = Object.values(share.events).reduce((sum, count) => sum + (Number(count) || 0), 0);
    saveData();
    res.json({ ok: true, shareCount: share.shareCount, events: share.events });
});

// 海报自定义：虚化 / 遮罩 / 跳转位置（公开接口，仅对有效分享码生效）
app.put('/api/share/:code/poster', (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share || !shareIsLive(share)) return res.status(410).json({ message: '分享链接已失效' });
    normalizeShareRecord(share);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.jump !== undefined) {
        const rawJump = typeof body.jump === 'string' ? body.jump.trim() : '';
        if (rawJump && rawJump !== 'site') return res.status(400).json({ message: '跳转位置仅支持默认位置或站点主页' });
        share.poster.jump = rawJump === 'site' ? 'site' : '';
    }
    if (body.blur !== undefined) share.poster.blur = Math.max(0, Math.min(30, Math.round(Number(body.blur) || 0)));
    if (body.dim !== undefined) share.poster.dim = Math.max(0, Math.min(90, Math.round(Number(body.dim) || 0)));
    share.poster = normalizePosterConfig(share.poster);
    saveData();
    res.json({ poster: share.poster });
});

// 上传自定义海报底图（JPG / PNG / WebP，最大 8MB）
app.post('/api/share/:code/poster/image', (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share || !shareIsLive(share)) return res.status(410).json({ message: '分享链接已失效' });
    normalizeShareRecord(share);
    SHARE_POSTER_UPLOAD.single('image')(req, res, error => {
        if (error) {
            const message = error.code === 'LIMIT_FILE_SIZE' ? '图片不能超过 8MB' : '图片上传失败';
            return res.status(400).json({ message });
        }
        const buffer = req.file && req.file.buffer;
        const ext = imageBufferExtension(buffer);
        if (!ext) return res.status(400).json({ message: '仅支持 JPG / PNG / WebP 图片' });
        try {
            const dir = sharePosterDir();
            fs.mkdirSync(dir, { recursive: true });
            const filename = `share-${share.code}-${Date.now()}${ext}`;
            fs.writeFileSync(path.join(dir, filename), buffer);
            const previous = share.poster.image;
            share.poster.image = `/uploads/${SHARE_POSTER_DIR_NAME}/${filename}`;
            saveData();
            if (previous && previous !== share.poster.image) removeSharePosterFile(previous);
            res.json({ poster: share.poster });
        } catch (err) {
            console.error('保存分享底图失败:', err.message);
            res.status(500).json({ message: '底图保存失败，请重试' });
        }
    });
});

app.delete('/api/share/:code/poster/image', (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share || !shareIsLive(share)) return res.status(410).json({ message: '分享链接已失效' });
    normalizeShareRecord(share);
    const previous = share.poster.image;
    share.poster.image = '';
    saveData();
    removeSharePosterFile(previous);
    res.json({ poster: share.poster });
});

app.get('/api/share/:code/qr.png', async (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share || !shareIsLive(share)) return res.status(410).json({ message: '分享二维码已失效' });
    let target = '';
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (rawUrl) {
        try {
            const parsed = new URL(rawUrl);
            const allowedHosts = new Set();
            const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0];
            for (const headerValue of [req.headers.host, forwardedHost]) {
                const hostName = requestHostname(headerValue);
                if (hostName) allowedHosts.add(hostName);
            }
            try { allowedHosts.add(new URL(SITE_ORIGIN).hostname.toLowerCase()); } catch (error) { /* 忽略无效配置 */ }
            if (!/^https?:$/.test(parsed.protocol) || !allowedHosts.has(parsed.hostname.toLowerCase())) {
                return res.status(400).json({ message: '二维码地址无效' });
            }
            target = parsed.toString();
        } catch (error) {
            return res.status(400).json({ message: '二维码地址无效' });
        }
    } else {
        const origin = `${req.protocol}://${req.get('host')}${GATEWAY_PREFIX}`;
        try {
            const targetUrl = new URL(`${origin}${shareTargetPath(share)}`);
            targetUrl.searchParams.set('share', share.code);
            targetUrl.searchParams.set('via', 'qr');
            target = targetUrl.toString();
        } catch (error) {
            target = share.target === 'site'
                ? `${origin}/?share=${share.code}&via=qr`
                : `${origin}/app/${encodeURIComponent(share.appId)}?share=${share.code}&via=qr`;
        }
    }
    try {
        const png = await QRCode.toBuffer(target, {
            type: 'png', width: 520, margin: 2, errorCorrectionLevel: 'M',
            color: { dark: '#0f172a', light: '#ffffff' },
        });
        res.set('Content-Type', 'image/png');
        res.set('Cache-Control', 'no-store');
        res.send(png);
    } catch (error) {
        console.error('二维码生成失败:', error.message);
        res.status(500).json({ message: '二维码生成失败' });
    }
});

app.get('/api/share/:code', (req, res) => {
    const share = findShareByCode(req.params.code);
    if (!share) return res.status(404).json({ message: '分享不存在' });
    normalizeShareRecord(share);
    res.set('Cache-Control', 'no-store').json({
        code: share.code, enabled: share.enabled, live: shareIsLive(share),
        target: share.target, appId: share.appId, style: share.style, poster: share.poster,
    });
});

// --- 后台管理：分享列表 / 启停 / 批量修改 / 删除 / 创建 ---
app.get('/api/xun/shares', checkAuth, (req, res) => {
    res.set('Cache-Control', 'no-store').json(sharesAdminPayload());
});

app.post('/api/xun/shares', checkAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let result;
    if (body.target === 'site') {
        result = findOrCreateShare('site');
    } else {
        const app = db.apps.find(item => String(item.id) === String(body.appId));
        if (!app) return res.status(404).json({ message: '应用不存在' });
        result = findOrCreateShare('app', app.id);
    }
    if (result.created) saveData();
    res.json(sharesAdminPayload());
});

app.post('/api/xun/shares/batch', checkAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
    if (!ids.length) return res.status(400).json({ message: '请先选择要操作的分享' });
    const action = body.action;
    const shares = ensureShares();
    const targets = shares.filter(item => ids.includes(Number(item.id)));
    if (!targets.length) return res.status(404).json({ message: '没有找到对应的分享记录' });
    if (action === 'delete') {
        targets.forEach(item => removeSharePosterFile(normalizeShareRecord(item).poster.image));
        db.shares = shares.filter(item => !ids.includes(Number(item.id)));
    } else if (action === 'enable' || action === 'disable') {
        for (const share of targets) normalizeShareRecord(share).enabled = action === 'enable';
    } else if (action === 'style') {
        if (!SHARE_STYLES.includes(body.style)) return res.status(400).json({ message: '分享样式无效' });
        for (const share of targets) normalizeShareRecord(share).style = body.style;
    } else {
        return res.status(400).json({ message: '不支持的批量操作' });
    }
    saveData();
    res.json(sharesAdminPayload());
});

app.put('/api/xun/shares/:id', checkAuth, (req, res) => {
    const share = ensureShares().find(item => String(item.id) === String(req.params.id));
    if (!share) return res.status(404).json({ message: '分享记录不存在' });
    normalizeShareRecord(share);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof body.enabled === 'boolean') share.enabled = body.enabled;
    if (typeof body.style === 'string') {
        if (!SHARE_STYLES.includes(body.style)) return res.status(400).json({ message: '分享样式无效' });
        share.style = body.style;
    }
    if (typeof body.note === 'string') share.note = body.note.trim().slice(0, 120);
    saveData();
    res.json(sharesAdminPayload());
});

app.delete('/api/xun/shares/:id', checkAuth, (req, res) => {
    const share = ensureShares().find(item => String(item.id) === String(req.params.id));
    if (!share) return res.status(404).json({ message: '分享记录不存在' });
    removeSharePosterFile(normalizeShareRecord(share).poster.image);
    db.shares = ensureShares().filter(item => String(item.id) !== String(req.params.id));
    saveData();
    res.json(sharesAdminPayload());
});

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
    const guard = getAuthGuard(req);
    if (guard.blocked) return rejectAuthThrottled(req, res, guard);
    const { username, password } = req.body && typeof req.body === 'object' ? req.body : {};
    const usernameText = typeof username === 'string' ? username : '';
    const passwordText = typeof password === 'string' ? password : '';
    
    // Reload config
    if (fs.existsSync(adminPath)) {
        try {
             adminConfig = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
        } catch (e) { console.error(e); }
    }

    if (!adminConfig) {
        return res.status(503).json({ message: 'Please complete the initial setup first' });
    }

    // 不再按账号全局锁定：失败只锁当前设备（同 IP 的设备各自独立），管理员其他设备可正常登录
    // Check Credentials
    const usernameMatches = usernameText === adminConfig.username;
    const isValid = await bcrypt.compare(passwordText, usernameMatches ? adminConfig.passwordHash : DUMMY_PASSWORD_HASH);

    if (usernameMatches && isValid) {
        // Reset attempts
        clearAuthFailures(req);
        adminConfig.loginAttempts = 0;
        adminConfig.lockedUntil = null;
        saveAdminConfig();
        res.set('Cache-Control', 'no-store');
        // Return Basic Auth Token (Base64 of user:pass)
        // Client uses this for subsequent requests
        const token = Buffer.from(`${usernameText}:${passwordText}`).toString('base64');
        res.json({ message: 'Login successful', token });
    } else {
        recordAuthFailure(req, {
            source: 'login', status: 401,
            credentials: { username: usernameText, password: passwordText },
            reason: usernameMatches ? '管理员密码错误' : '管理员账号不存在',
        });
        // 仅记录失败次数用于排查，不再写入全局锁定时间
        adminConfig.loginAttempts = (adminConfig.loginAttempts || 0) + 1;
        adminConfig.lockedUntil = null;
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
    const guard = getAuthGuard(req);
    if (guard.blocked) return rejectAuthThrottled(req, res, guard);
    const { recoveryCode, newPassword } = req.body && typeof req.body === 'object' ? req.body : {};
    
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

    const match = await bcrypt.compare(String(recoveryCode), adminConfig.recoveryCodeHash);
    if (!match) {
        recordAuthFailure(req, {
            source: 'recover', status: 401, secretLabel: '找回码',
            credentials: { username: '', password: String(recoveryCode || '') },
            reason: '找回码错误',
        });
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
app.post('/api/xun/restore', checkAuth, restoreUpload.single('file'), async (req, res) => {
    if (!req.file || !req.file.path) {
        return res.status(400).json({ message: 'No file uploaded' });
    }

    let fileContent = '';
    try {
        fileContent = await fs.promises.readFile(req.file.path, 'utf8');
    } catch (err) {
        console.error('Restore read failed:', err.message);
        try { fs.rmSync(req.file.path, { force: true }); } catch (error) { /* 忽略清理失败 */ }
        return res.status(400).json({ message: '备份文件读取失败' });
    }
    // 读入后立刻清理临时文件，不把大备份长期留在临时目录
    try { fs.rmSync(req.file.path, { force: true }); } catch (error) { /* 忽略清理失败 */ }

    try {
        const backupData = JSON.parse(fileContent);
        if (!backupData || typeof backupData !== 'object' || Array.isArray(backupData) || !Array.isArray(backupData.apps)) {
            throw new Error('Invalid backup format');
        }
        stripDangerousKeys(backupData);

        const security = getSecuritySettings();
        // Overwrite db
        db = backupData;
        
        // Ensure defaults
        if (!Array.isArray(db.categories)) db.categories = [];
        if (!Array.isArray(db.banners)) db.banners = [];
        if (!Array.isArray(db.notices)) db.notices = [];
        if (!Array.isArray(db.apps)) db.apps = [];
        db.settings = { ...(db.settings && typeof db.settings === 'object' ? db.settings : {}), security };
        if (!Array.isArray(db.submissions)) db.submissions = [];
        if (!Array.isArray(db.drafts)) db.drafts = [];
        if (!Array.isArray(db.shares)) db.shares = [];
        if (!Array.isArray(db.autoImports)) db.autoImports = [];
        ensureDefaultCategory();
        ensureSiteInstanceId();

        saveData();
        // 备份里的外网访问配置也要立刻生效（可能要开/关/换端口）
        await applyExternalAccess();

        res.json({ message: 'Restore successful' });
    } catch (err) {
        console.error('Restore failed:', err.message);
        res.status(400).json({ message: '备份文件格式无效或已损坏' });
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

// xapk / apks / zip 里包着真正的 apk：取出第一个 apk 写到临时目录，交给解析流程
const extractInnerApk = async (filePath) => {
    const { zip, entries } = await readApkEntries(filePath);
    try {
        const candidates = [...entries.values()].filter(entry => /\.apk$/i.test(entry.fileName) && entry.uncompressedSize > 0);
        if (!candidates.length) return '';
        // 优先 base.apk，其次体积最大的那个
        candidates.sort((a, b) => {
            const aBase = /(^|\/)base\.apk$/i.test(a.fileName) ? 1 : 0;
            const bBase = /(^|\/)base\.apk$/i.test(b.fileName) ? 1 : 0;
            if (aBase !== bBase) return bBase - aBase;
            return b.uncompressedSize - a.uncompressedSize;
        });
        const buffer = await readZipEntry(zip, candidates[0]);
        const tempPath = path.join(os.tmpdir(), `apk-parse-${Date.now()}-${Math.round(Math.random() * 1e9)}.apk`);
        fs.writeFileSync(tempPath, buffer);
        return tempPath;
    } finally {
        zip.close();
    }
};

// 安装包资源段里没写版本时，从文件名里取一个像版本号的片段（只认 x.y / x.y.z / x.y.z.w）
const versionFromFileName = (fileName) => {
    const base = String(fileName || '').replace(/\.[^.]+$/, '');
    const matches = base.match(/\d+(?:\.\d+){1,3}/g);
    return matches ? matches[matches.length - 1] : '';
};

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

// 飞牛 fnOS 离线安装包（.fpk）：gzip 压缩的 tar，顶层包含 manifest（INI）、ICON_256.PNG / ICON.PNG
const readTarEntries = (buffer) => {
    const entries = new Map();
    let offset = 0;
    while (offset + 512 <= buffer.length) {
        const header = buffer.subarray(offset, offset + 512);
        if (!header.some(byte => byte !== 0)) break;
        const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '').trim().replace(/^\.\//, '');
        const sizeText = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
        const size = parseInt(sizeText, 8) || 0;
        const type = String.fromCharCode(header[156] || 48);
        offset += 512;
        if ((type === '0' || type === '\0') && size > 0 && name) {
            if (!entries.has(name)) entries.set(name, buffer.subarray(offset, offset + size));
        }
        offset += Math.ceil(size / 512) * 512;
    }
    return entries;
};

const parseFpkFile = async (filePath) => {
    const info = { packageName: '', versionName: '', versionCode: '', label: '', icon: null, parsed: false };
    try {
        const raw = fs.readFileSync(filePath);
        const archive = raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw;
        const entries = readTarEntries(archive);
        const manifestBuffer = entries.get('manifest');
        if (manifestBuffer) {
            const fields = {};
            for (const line of manifestBuffer.toString('utf8').split(/\r?\n/)) {
                const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
                if (match) fields[match[1].toLowerCase()] = match[2];
            }
            info.packageName = fields.appname || '';
            info.versionName = fields.version || '';
            info.label = fields.display_name || fields.appname || '';
        }
        const iconNames = ['ICON_256.PNG', 'ICON.PNG', 'icon_256.png', 'icon.png', 'ICON_256.png', 'ICON_256.PNG'];
        for (const iconName of iconNames) {
            const iconBuffer = entries.get(iconName);
            if (iconBuffer && iconBuffer.length) {
                info.icon = { buffer: Buffer.from(iconBuffer), ext: '.png' };
                break;
            }
        }
        info.parsed = Boolean(info.packageName || info.label || info.icon);
    } catch (err) {
        console.error('FPK 解析失败:', err.message);
    }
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
    // 先按扩展名猜，解析出真实平台后再覆盖（zip/xapk 里包着安卓包时扩展名是认不出来的）
    let platform = detectPlatform(req.file.originalname) || 'PC';

    let apkInfo = null;
    const lowerName = String(req.file.originalname || '').toLowerCase();
    const kind = /\.(apk|xapk|apks|zip)$/.test(lowerName) ? 'apk' : lowerName.endsWith('.ipa') ? 'ipa' : lowerName.endsWith('.exe') ? 'exe' : lowerName.endsWith('.fpk') ? 'fpk' : '';

    if (kind === 'fpk') {
        // 飞牛 fnOS 离线安装包：读 manifest 与图标
        try {
            const parsed = await parseFpkFile(filePath);
            apkInfo = {
                packageName: parsed.packageName,
                versionCode: '',
                versionName: parsed.versionName,
                label: parsed.label,
                size,
                sizeBytes: req.file.size,
                parsed: parsed.parsed,
                platform: 'fnOS',
                iconUrl: ''
            };
            platform = 'fnOS';
            if (parsed.icon) {
                const iconPath = path.join(path.dirname(filePath), `icon-${Date.now()}${parsed.icon.ext}`);
                fs.writeFileSync(iconPath, parsed.icon.buffer);
                apkInfo.iconUrl = getUploadUrl(iconPath);
            }
            if (apkInfo.packageName) {
                const existingApp = db.apps.find(a => a.packageName && a.packageName === apkInfo.packageName);
                if (existingApp) {
                    apkInfo.existingAppId = existingApp.id;
                    apkInfo.existingAppName = existingApp.name;
                    apkInfo.existingVersion = existingApp.version;
                }
            }
        } catch (err) {
            console.error('FPK 解析失败:', err.message);
        }
    } else if (kind === 'exe') {
        // Windows 安装包：读 PE 资源段里的图标和版本信息
        try {
            const parsed = parsePeFile(filePath);
            // 有些安装包资源段里没写版本，退回从文件名里取（只认 x.y[.z[.w]] 这种写法）
            const versionName = parsed.versionName || versionFromFileName(req.file.originalname);
            apkInfo = {
                packageName: '',
                versionCode: '',
                versionName,
                label: parsed.label || '',
                size,
                sizeBytes: req.file.size,
                parsed: Boolean(parsed.icon || versionName || parsed.label),
                platform: 'Windows',
                iconUrl: ''
            };
            platform = 'Windows';
            if (parsed.icon) {
                const iconPath = path.join(path.dirname(filePath), `icon-${Date.now()}.ico`);
                fs.writeFileSync(iconPath, parsed.icon);
                apkInfo.iconUrl = getUploadUrl(iconPath);
            }
        } catch (err) {
            console.error('EXE 解析失败:', err.message);
        }
    } else if (kind) {
        let parsePath = filePath;
        let tempPath = '';
        try {
            // xapk / apks / zip 里包着真正的 apk，先把里面的 apk 取出来再解析
            if (!lowerName.endsWith('.apk')) {
                const extracted = await extractInnerApk(filePath);
                if (extracted) {
                    parsePath = extracted;
                    tempPath = extracted;
                }
            }
            if (parsePath !== filePath || lowerName.endsWith('.apk')) {
                const parsed = await parsePackageFile(parsePath, kind);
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
                // 解析出来的平台最准：压缩包里取出安卓包时，扩展名认不出系统
                platform = apkInfo.platform;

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
            }
        } catch (err) {
            console.error("Error parsing package", err);
        } finally {
            if (tempPath) {
                try { fs.unlinkSync(tempPath); } catch { /* 临时文件删不掉不影响上传 */ }
            }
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
        // 应用删除后，对应的分享链接一并停用，避免二维码/链接继续指向不存在的应用
        ensureShares().forEach(share => {
            if (share.target === 'app' && String(share.appId) === String(req.params.id)) share.enabled = false;
        });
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
const IMPORT_FILE_RE = /\.(apk|xapk|apks|ipa|exe|msi|msix|dmg|pkg|deb|rpm|appimage|snap|flatpak|fpk|zip|7z|rar)$/i;
const IMPORT_MAX_FILES = 200;
const IMPORT_MAX_DEPTH = 4;

const collectPackageFiles = (folder, depth = 0, found = [], maxDepth = IMPORT_MAX_DEPTH, maxFiles = IMPORT_MAX_FILES) => {
    if (depth > maxDepth || found.length >= maxFiles) return found;
    let entries = [];
    try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch (err) {
        console.error('读取文件夹失败:', folder, err.message);
        return found;
    }
    for (const entry of entries) {
        if (found.length >= maxFiles) break;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) collectPackageFiles(full, depth + 1, found, maxDepth, maxFiles);
        else if (entry.isFile() && (IMPORT_FILE_RE.test(entry.name) || /\.tar\.gz$/i.test(entry.name))) found.push(full);
    }
    return found;
};

const packageExtensionOf = (fileName) => {
    const lower = String(fileName || '').toLowerCase();
    if (lower.endsWith('.tar.gz')) return 'tar.gz';
    const match = lower.match(/\.([a-z0-9]+)$/);
    return match ? match[1] : '';
};

const readPackageHeadTail = (filePath, size, bytes = 131072) => {
    const fd = fs.openSync(filePath, 'r');
    try {
        const headLen = Math.min(bytes, size);
        const head = Buffer.alloc(headLen);
        fs.readSync(fd, head, 0, headLen, 0);
        let tail = Buffer.alloc(0);
        if (size > headLen) {
            const tailLen = Math.min(bytes, size);
            tail = Buffer.alloc(tailLen);
            fs.readSync(fd, tail, 0, tailLen, Math.max(0, size - tailLen));
        }
        return { head, tail };
    } finally {
        fs.closeSync(fd);
    }
};

// 判断文件内容是不是真的安装包：不能只看扩展名，防止把改了后缀的普通文件 / 未下载完的残片入库
const isValidPackageFile = (filePath, fileName) => {
    let stat;
    try { stat = fs.statSync(filePath); } catch (error) { return false; }
    if (!stat.isFile() || stat.size < 64) return false;
    const ext = packageExtensionOf(fileName);
    let chunks;
    try { chunks = readPackageHeadTail(filePath, stat.size); } catch (error) { return false; }
    const { head, tail } = chunks;
    const startsWith = (sig) => head.length >= sig.length && sig.every((byte, index) => head[index] === byte);
    const startsWithText = (text) => startsWith(Array.from(Buffer.from(text, 'ascii')));
    const containsText = (chunk, text) => chunk.length >= text.length && chunk.includes(Buffer.from(text, 'ascii'));
    const isZip = startsWith([0x50, 0x4b, 0x03, 0x04]) || startsWith([0x50, 0x4b, 0x05, 0x06]) || startsWith([0x50, 0x4b, 0x07, 0x08]);
    const isGzip = startsWith([0x1f, 0x8b]);
    switch (ext) {
        case 'apk':
            return isZip && (containsText(head, 'AndroidManifest.xml') || containsText(tail, 'AndroidManifest.xml')
                || containsText(head, 'classes.dex') || containsText(tail, 'classes.dex'));
        case 'xapk':
        case 'apks':
        case 'msix':
        case 'zip':
            return isZip;
        case 'pkg':
            return startsWithText('xar!') || isZip;
        case 'ipa':
            return isZip && (containsText(head, 'Payload/') || containsText(tail, 'Payload/') || containsText(tail, '.app/'));
        case 'exe':
            return startsWith([0x4d, 0x5a]);
        case 'msi':
            return startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
        case 'dmg': {
            const trailer = tail.subarray(Math.max(0, tail.length - 512));
            return containsText(trailer, 'koly');
        }
        case 'deb':
            return startsWithText('!<arch>');
        case 'rpm':
            return startsWith([0xed, 0xab, 0xee, 0xdb]);
        case 'appimage':
            return startsWith([0x7f, 0x45, 0x4c, 0x46]);
        case 'snap':
            return startsWithText('hsqs');
        case 'flatpak':
            return containsText(head, 'OSTree') || containsText(head, 'ostree');
        case 'fpk':
            return isGzip || (head.length > 262 && head.subarray(257, 262).toString('ascii') === 'ustar');
        case 'tar.gz':
            return isGzip;
        case '7z':
            return startsWith([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
        case 'rar':
            return startsWith([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]);
        default:
            return false;
    }
};

// 解析并入库单个安装包：自动识别名称 / 版本 / 大小 / 平台与图标，重复包跳过
const importPackageFileToLibrary = async (file, category, mode) => {
    const fileName = path.basename(file);
    if (!isValidPackageFile(file, fileName)) {
        return { file: fileName, status: 'skipped', reason: '不是有效的安装包' };
    }
    const kind = /\.apk$/i.test(fileName) ? 'apk' : /\.ipa$/i.test(fileName) ? 'ipa' : /\.fpk$/i.test(fileName) ? 'fpk' : '';
    const parsed = kind === 'fpk' ? await parseFpkFile(file) : kind ? await parsePackageFile(file, kind) : null;
    // Windows .exe：读 PE 资源段里的版本、产品名和图标（与后台单个上传保持一致）
    let peInfo = null;
    if (!kind && /\.exe$/i.test(fileName)) {
        try {
            const pe = parsePeFile(file);
            if (pe && (pe.icon || pe.versionName || pe.label)) peInfo = pe;
        } catch (err) {
            console.error('EXE 解析失败:', fileName, err.message);
        }
    }
    const packageName = parsed ? parsed.packageName : '';
    const version = (peInfo && peInfo.versionName) || (parsed ? parsed.versionName : '') || versionFromFileName(fileName);
    const name = (peInfo && peInfo.label) || (parsed && parsed.label) || fileName.replace(/\.(tar\.gz|[^.]+)$/i, '');
    const size = kind === 'fpk' ? formatFileSize(fs.statSync(file).size) : (parsed && parsed.size ? parsed.size : formatFileSize(fs.statSync(file).size));
    const platform = kind === 'fpk' ? 'fnOS' : (detectPlatform(fileName) || 'PC');
    const parsedIcon = (parsed && parsed.icon) || (peInfo && peInfo.icon ? { buffer: peInfo.icon, ext: '.ico' } : null);

    const duplicated = db.apps.some(app => packageName
        ? app.packageName === packageName && (app.version || '') === version
        : app.name === name && app.size === size)
        || db.drafts.some(draft => draft.sourceFile === file
            || (packageName
                ? draft.packageName === packageName && (draft.version || '') === version
                : draft.name === name && draft.size === size));
    if (duplicated) {
        return { file: fileName, status: 'skipped', reason: '已存在相同安装包' };
    }

    const targetDir = path.join(UPLOADS_DIR, safeFolderSegment(category) || 'Uncategorized', safeFolderSegment(name) || 'Unnamed');
    fs.mkdirSync(targetDir, { recursive: true });
    const target = path.join(targetDir, `${Date.now()}-${fileName.replace(/[^\w.\-\u4e00-\u9fa5 ]/g, '_')}`);
    await fs.promises.copyFile(file, target);

    let iconUrl = '';
    if (parsedIcon) {
        const iconPath = path.join(targetDir, `icon-${Date.now()}${parsedIcon.ext}`);
        fs.writeFileSync(iconPath, parsedIcon.buffer);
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
        let draftId = Date.now();
        while (db.drafts.some(draft => Number(draft.id) === draftId)) draftId += 1;
        db.drafts.push({ ...entry, sourceFile: file, id: draftId, savedAt: new Date().toISOString() });
    }
    return { file: fileName, status: 'imported', name, version, size, parsed: Boolean(parsed && parsed.parsed) || Boolean(peInfo) };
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
        try {
            const item = await importPackageFileToLibrary(file, category, mode);
            if (item.status === 'imported') imported += 1;
            items.push(item);
        } catch (err) {
            console.error('导入安装包失败:', file, err.message);
            items.push({ file: path.basename(file), status: 'failed', reason: err.message });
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

// --- 自动入库：指定文件夹里新放入的安装包自动解析入库（草稿或直接上架）---
// 检查间隔：0 = 自动（根据磁盘耗时 / 系统负载 / 内存与文件活跃度自适应），其余为自定义秒数（10 秒 – 24 小时）
const AUTO_IMPORT_INTERVALS = [0, 30, 60, 180, 300, 900, 1800, 3600];
const AUTO_IMPORT_MIN_CUSTOM_SEC = 10;
const AUTO_IMPORT_MAX_CUSTOM_SEC = 86400;
const AUTO_IMPORT_TICK_MS = Math.max(1000, Number(process.env.AUTO_IMPORT_TICK_MS) || 5000);
const AUTO_IMPORT_AUTO_MIN_MS = Math.max(1000, Number(process.env.AUTO_IMPORT_AUTO_MIN_MS) || 20000);
const AUTO_IMPORT_AUTO_MAX_MS = Math.max(AUTO_IMPORT_AUTO_MIN_MS, Number(process.env.AUTO_IMPORT_AUTO_MAX_MS) || 10 * 60 * 1000);
const AUTO_IMPORT_MAX_FILES = 1000;
const AUTO_IMPORT_MAX_DEPTH = 5;
const AUTO_IMPORT_LOG_LIMIT = 200;
const autoImportSeen = new Map();
const autoImportRuntime = new Map();
let autoImportActive = 0;
let autoImportChain = Promise.resolve();
let autoImportTickTimer = null;
let autoImportTickAt = 0;
let autoImportEventLoopLag = 0;
let autoImportLastScanCost = 0;

const isValidAutoInterval = (value) => {
    const num = Number(value);
    if (!Number.isInteger(num)) return false;
    return num === 0 || (num >= AUTO_IMPORT_MIN_CUSTOM_SEC && num <= AUTO_IMPORT_MAX_CUSTOM_SEC);
};

const normalizeAutoInterval = (value) => {
    const num = Number(value);
    return isValidAutoInterval(num) ? num : 0;
};

const isDuplicateSkipLog = (item) => Boolean(item && item.status === 'skipped' && item.reason === '已存在相同安装包');

const normalizeAutoImportFolder = (folder) => {
    if (!folder || typeof folder !== 'object') return folder;
    folder.intervalSec = normalizeAutoInterval(folder.intervalSec);
    if (!Array.isArray(folder.logs)) {
        folder.logs = Array.isArray(folder.recent) ? folder.recent.slice(0, AUTO_IMPORT_LOG_LIMIT) : [];
    }
    // 旧版本会把重复包也记成「已跳过」；去掉这类噪声记录，避免看起来像重复入库
    folder.logs = folder.logs.filter(item => item && !isDuplicateSkipLog(item)).slice(0, AUTO_IMPORT_LOG_LIMIT);
    if (!folder.seenFiles || typeof folder.seenFiles !== 'object' || Array.isArray(folder.seenFiles)) folder.seenFiles = {};
    delete folder.recent;
    return folder;
};

const ensureAutoImports = () => {
    if (!Array.isArray(db.autoImports)) db.autoImports = [];
    db.autoImports.forEach(normalizeAutoImportFolder);
    return db.autoImports;
};

const autoImportFolderView = (folder) => {
    normalizeAutoImportFolder(folder);
    const logs = folder.logs;
    return {
        id: folder.id,
        path: folder.path,
        category: folder.category,
        mode: folder.mode === 'publish' ? 'publish' : 'draft',
        intervalSec: folder.intervalSec,
        enabled: folder.enabled !== false,
        createdAt: folder.createdAt || '',
        lastScanAt: folder.lastScanAt || '',
        lastError: folder.lastError || '',
        lastResult: folder.lastResult || null,
        recent: logs.slice(0, 2),
        logTotal: logs.length,
    };
};

const autoImportPayload = () => ({
    folders: ensureAutoImports().map(autoImportFolderView),
    scanning: autoImportActive > 0,
    intervals: AUTO_IMPORT_INTERVALS,
    defaultIntervalSec: 0,
    tickMs: AUTO_IMPORT_TICK_MS,
});

// 串行执行扫描任务，避免定时扫描与手动扫描同时处理同一文件
const enqueueAutoImport = (task) => {
    autoImportActive += 1;
    const run = async () => {
        try {
            return await task();
        } finally {
            autoImportActive = Math.max(0, autoImportActive - 1);
        }
    };
    const queued = autoImportChain.then(run, run);
    autoImportChain = queued.then(() => undefined, () => undefined);
    return queued;
};

const getAutoImportSeen = (id) => {
    const key = String(id);
    if (!autoImportSeen.has(key)) autoImportSeen.set(key, new Map());
    return autoImportSeen.get(key);
};

const getAutoImportRuntime = (id) => {
    const key = String(id);
    if (!autoImportRuntime.has(key)) {
        autoImportRuntime.set(key, {
            nextAt: 0,
            backoffMs: AUTO_IMPORT_AUTO_MIN_MS,
            lastDurationMs: 0,
            running: false,
        });
    }
    return autoImportRuntime.get(key);
};

// 综合系统状态判断现在适不适合扫描：扫描进行中 / 事件循环卡顿 / 内存吃紧 / 高负载叠加慢磁盘时先缓一缓
const autoImportResourceBusy = () => {
    if (autoImportActive > 0) return true;
    if (autoImportEventLoopLag > 220) return true;
    try {
        const total = os.totalmem();
        const free = os.freemem();
        if (total > 0 && free / total < 0.05) return true;
    } catch (error) { /* 读不到内存信息就按不忙处理 */ }
    try {
        const cpus = Math.max(1, os.cpus().length);
        const load = (os.loadavg()[0] || 0) / cpus;
        if (load > 1.4 && autoImportLastScanCost > 120) return true;
    } catch (error) { /* Windows 上 loadavg 恒为 0 */ }
    return false;
};

const computeAutoImportDelay = (folder, runtime, result) => {
    const fixedSec = normalizeAutoInterval(folder.intervalSec);
    if (fixedSec > 0) return fixedSec * 1000;
    const processed = result ? Number(result.processed) || 0 : 0;
    if (processed > 0) {
        // 刚有新文件入库，短时间内再确认一次，随后进入退避
        runtime.backoffMs = AUTO_IMPORT_AUTO_MIN_MS;
        return AUTO_IMPORT_AUTO_MIN_MS;
    }
    // 没有变化就逐步放慢检查，避免反复读盘；上次扫描很慢时进一步拉长间隔
    const slowDiskFloor = Math.max(AUTO_IMPORT_AUTO_MIN_MS, runtime.lastDurationMs * 8);
    const next = runtime.backoffMs ? Math.round(runtime.backoffMs * 1.8) : AUTO_IMPORT_AUTO_MIN_MS;
    runtime.backoffMs = Math.min(AUTO_IMPORT_AUTO_MAX_MS, Math.max(slowDiskFloor, next));
    return runtime.backoffMs;
};

const scanAutoImportFolder = async (folder) => {
    if (!folder || folder.enabled === false) return null;
    normalizeAutoImportFolder(folder);
    const folderPath = path.resolve(String(folder.path || ''));
    const markMeta = (error) => {
        folder.lastScanAt = new Date().toISOString();
        folder.lastError = error || '';
    };
    let stat;
    try {
        stat = fs.statSync(folderPath);
    } catch (error) {
        markMeta('文件夹不存在或无法访问');
        return null;
    }
    if (!stat.isDirectory()) {
        markMeta('该路径不是文件夹');
        return null;
    }
    if (!db.categories.some(item => item.name === folder.category)) {
        markMeta('所选分类已不存在，请重新设置分类');
        return null;
    }
    folder.lastError = '';
    const files = collectPackageFiles(folderPath, 0, [], AUTO_IMPORT_MAX_DEPTH, AUTO_IMPORT_MAX_FILES);
    const state = getAutoImportSeen(folder.id);
    // 重启后从数据库恢复已处理文件的签名，避免把旧安装包重新当成"重复包"再记一遍日志
    if (state.size === 0 && folder.seenFiles) {
        for (const [key, value] of Object.entries(folder.seenFiles)) {
            if (typeof value === 'string' && value) state.set(key, value);
        }
    }
    const liveFiles = new Set(files);
    let imported = 0;
    let skipped = 0;
    let failed = 0;
    let processed = 0;
    let stateChanged = false;
    const newLogs = [];
    const now = Date.now();

    for (const file of files) {
        let fileStat;
        try {
            fileStat = fs.statSync(file);
        } catch (error) {
            continue;
        }
        // 拷贝 / 下载还没写完的文件先跳过，等大小和修改时间稳定后再处理
        if (now - fileStat.mtimeMs < 1500) continue;
        const sig = `${fileStat.size}:${Math.round(fileStat.mtimeMs)}`;
        if (state.get(file) === sig) continue;
        state.set(file, sig);
        stateChanged = true;
        try {
            const item = await importPackageFileToLibrary(file, folder.category, folder.mode === 'publish' ? 'publish' : 'draft');
            // 已存在相同安装包：标记为已处理但不计入统计、不写日志，避免列表里冒出一堆“重复”记录
            if (isDuplicateSkipLog(item)) continue;
            processed += 1;
            if (item.status === 'imported') imported += 1;
            else skipped += 1;
            newLogs.push({ ...item, at: new Date().toISOString() });
        } catch (error) {
            processed += 1;
            failed += 1;
            // 处理失败的文件下次扫描再试一次（例如文件刚拷完被短暂占用）
            state.delete(file);
            console.error('自动入库失败:', file, error.message);
            newLogs.push({ file: path.basename(file), status: 'failed', reason: error.message, at: new Date().toISOString() });
        }
    }

    // 文件被移走后顺带清理已处理记录，避免长期运行占用内存
    if (state.size > files.length + 200) {
        for (const key of state.keys()) {
            if (!liveFiles.has(key)) { state.delete(key); stateChanged = true; }
        }
    }
    // 签名表写回数据库（最多保留 5000 条），重启后不用重新解析旧文件
    if (stateChanged || Object.keys(folder.seenFiles || {}).length !== Math.min(state.size, 5000)) {
        const entries = Array.from(state.entries());
        folder.seenFiles = Object.fromEntries(entries.slice(-5000));
    }

    markMeta('');
    folder.lastResult = {
        total: files.length,
        processed,
        imported,
        skipped,
        failed,
        truncated: files.length >= AUTO_IMPORT_MAX_FILES,
        at: folder.lastScanAt,
    };
    if (newLogs.length > 0) {
        folder.logs = [...newLogs, ...folder.logs].slice(0, AUTO_IMPORT_LOG_LIMIT);
    }
    if (processed > 0 || newLogs.length > 0 || stateChanged) saveData();
    return folder.lastResult;
};

// 扫描 + 更新下次检查时间（自动模式按本次结果与磁盘耗时做退避）
const runFolderAutoImport = async (folder) => {
    if (!folder || folder.enabled === false) return null;
    const runtime = getAutoImportRuntime(folder.id);
    runtime.running = true;
    const started = Date.now();
    try {
        const result = await scanAutoImportFolder(folder);
        runtime.lastDurationMs = Date.now() - started;
        autoImportLastScanCost = runtime.lastDurationMs;
        if (result) {
            runtime.nextAt = Date.now() + computeAutoImportDelay(folder, runtime, result);
        } else {
            runtime.nextAt = Date.now() + (normalizeAutoInterval(folder.intervalSec) || 60) * 1000;
        }
        return result;
    } catch (error) {
        runtime.lastDurationMs = Date.now() - started;
        runtime.nextAt = Date.now() + (normalizeAutoInterval(folder.intervalSec) || 120) * 1000;
        throw error;
    } finally {
        runtime.running = false;
    }
};

// 每次 tick 最多先扫描一个到期文件夹，其余留给后续 tick，避免同一时刻集中读盘
const runAutoImportTick = async () => {
    if (autoImportActive > 0) return;
    const now = Date.now();
    for (const folder of ensureAutoImports()) {
        if (folder.enabled === false) continue;
        const runtime = getAutoImportRuntime(folder.id);
        if (runtime.running) continue;
        if (now < runtime.nextAt) continue;
        if (autoImportResourceBusy()) {
            // 系统忙就先推迟一小会儿再判断，不增加检查次数
            runtime.nextAt = now + 8000 + Math.round(Math.random() * 4000);
            continue;
        }
        runtime.running = true;
        try {
            await enqueueAutoImport(async () => {
                try {
                    await runFolderAutoImport(folder);
                } catch (error) {
                    console.error('自动入库扫描失败:', folder.path, error.message);
                } finally {
                    runtime.running = false;
                }
            });
        } catch (error) {
            runtime.running = false;
        }
        // 一个 tick 只处理一个文件夹，保持主线程流畅
        break;
    }
};

const startAutoImportScheduler = () => {
    if (autoImportTickTimer) return;
    autoImportTickAt = Date.now();
    autoImportTickTimer = setInterval(() => {
        const now = Date.now();
        const expected = autoImportTickAt + AUTO_IMPORT_TICK_MS;
        autoImportEventLoopLag = Math.max(0, Math.min(2000, now - expected));
        autoImportTickAt = now;
        runAutoImportTick().catch(() => {});
    }, AUTO_IMPORT_TICK_MS);
    if (typeof autoImportTickTimer.unref === 'function') autoImportTickTimer.unref();
    const initial = setTimeout(() => {
        runAutoImportTick().catch(() => {});
    }, 1800);
    if (typeof initial.unref === 'function') initial.unref();
};

app.get('/api/xun/auto-import', checkAuth, (req, res) => {
    res.set('Cache-Control', 'no-store').json(autoImportPayload());
});

app.post('/api/xun/auto-import', checkAuth, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const mode = body.mode === 'publish' ? 'publish' : 'draft';
    if (body.intervalSec !== undefined && !isValidAutoInterval(body.intervalSec)) {
        return res.status(400).json({ message: '检查间隔需为 0（自动）或 10 秒到 24 小时之间' });
    }
    const intervalSec = normalizeAutoInterval(body.intervalSec);
    if (!rawPath) return res.status(400).json({ message: '请输入文件夹路径' });
    if (!category) return res.status(400).json({ message: '请选择分类' });
    if (!db.categories.some(item => item.name === category)) return res.status(400).json({ message: '分类不存在' });
    const resolved = path.resolve(rawPath);
    let stat;
    try {
        stat = fs.statSync(resolved);
    } catch (error) {
        return res.status(404).json({ message: '文件夹不存在或无法访问' });
    }
    if (!stat.isDirectory()) return res.status(400).json({ message: '该路径不是文件夹' });
    const folders = ensureAutoImports();
    if (folders.some(item => path.resolve(String(item.path || '')) === resolved)) {
        return res.status(409).json({ message: '这个文件夹已经在自动入库列表里了' });
    }
    let id = Date.now().toString(36);
    while (folders.some(item => String(item.id) === id)) id = `${id}x`;
    const folder = normalizeAutoImportFolder({
        id,
        path: resolved,
        category,
        mode,
        intervalSec,
        enabled: true,
        createdAt: new Date().toISOString(),
        lastScanAt: '',
        lastError: '',
        lastResult: null,
        logs: [],
        seenFiles: {},
    });
    folders.push(folder);
    saveData();
    const runtime = getAutoImportRuntime(folder.id);
    runtime.running = true;
    enqueueAutoImport(async () => {
        try {
            await runFolderAutoImport(folder);
        } catch (error) {
            console.error('自动入库首次扫描失败:', folder.path, error.message);
        } finally {
            runtime.running = false;
        }
    }).catch(() => {});
    res.status(201).json(autoImportPayload());
});

app.put('/api/xun/auto-import/:id', checkAuth, (req, res) => {
    const folder = ensureAutoImports().find(item => String(item.id) === String(req.params.id));
    if (!folder) return res.status(404).json({ message: '自动入库任务不存在' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof body.enabled === 'boolean') folder.enabled = body.enabled;
    if (typeof body.mode === 'string') {
        if (!['draft', 'publish'].includes(body.mode)) return res.status(400).json({ message: '入库方式无效' });
        folder.mode = body.mode;
    }
    if (typeof body.category === 'string') {
        const category = body.category.trim();
        if (!db.categories.some(item => item.name === category)) return res.status(400).json({ message: '分类不存在' });
        folder.category = category;
    }
    const hasInterval = body.intervalSec !== undefined;
    if (hasInterval) {
        const num = Number(body.intervalSec);
        if (!isValidAutoInterval(num)) return res.status(400).json({ message: '检查间隔需为 0（自动）或 10 秒到 24 小时之间' });
        folder.intervalSec = num;
    }
    saveData();
    const runtime = getAutoImportRuntime(folder.id);
    if (folder.enabled === false) {
        runtime.nextAt = 0;
    } else if (hasInterval) {
        // 只在改了频率时重新安排下一次检查，不立刻读盘
        const fixedSec = normalizeAutoInterval(folder.intervalSec);
        runtime.backoffMs = AUTO_IMPORT_AUTO_MIN_MS;
        runtime.nextAt = Date.now() + (fixedSec > 0 ? fixedSec * 1000 : 1500);
    } else if (!runtime.nextAt) {
        runtime.nextAt = Date.now() + 1500;
    }
    res.json(autoImportPayload());
});

app.delete('/api/xun/auto-import/:id', checkAuth, (req, res) => {
    const folders = ensureAutoImports();
    const index = folders.findIndex(item => String(item.id) === String(req.params.id));
    if (index < 0) return res.status(404).json({ message: '自动入库任务不存在' });
    const [removed] = folders.splice(index, 1);
    autoImportSeen.delete(String(removed.id));
    autoImportRuntime.delete(String(removed.id));
    saveData();
    res.json(autoImportPayload());
});

app.post('/api/xun/auto-import/:id/scan', checkAuth, async (req, res) => {
    const folder = ensureAutoImports().find(item => String(item.id) === String(req.params.id));
    if (!folder) return res.status(404).json({ message: '自动入库任务不存在' });
    if (folder.enabled === false) return res.status(400).json({ message: '请先启用这个自动入库任务' });
    const runtime = getAutoImportRuntime(folder.id);
    if (runtime.running) return res.status(409).json({ message: '这个文件夹正在扫描中，请稍候' });
    try {
        runtime.running = true;
        await enqueueAutoImport(() => runFolderAutoImport(folder));
    } catch (error) {
        console.error('手动扫描失败:', error.message);
    } finally {
        runtime.running = false;
    }
    res.json(autoImportPayload());
});

// 入库记录分页查询（卡片上只显示最近两条，更多记录点开弹窗翻页查看；支持搜索与状态筛选）
app.get('/api/xun/auto-import/:id/logs', checkAuth, (req, res) => {
    const folder = ensureAutoImports().find(item => String(item.id) === String(req.params.id));
    if (!folder) return res.status(404).json({ message: '自动入库任务不存在' });
    normalizeAutoImportFolder(folder);
    const allLogs = folder.logs;
    const counts = {
        all: allLogs.length,
        imported: allLogs.filter(item => item.status === 'imported').length,
        skipped: allLogs.filter(item => item.status === 'skipped').length,
        failed: allLogs.filter(item => item.status === 'failed').length,
    };
    const status = ['imported', 'skipped', 'failed'].includes(String(req.query.status || '')) ? String(req.query.status) : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase().slice(0, 80) : '';
    let logs = allLogs;
    if (status) logs = logs.filter(item => item.status === status);
    if (search) {
        logs = logs.filter(item => {
            const haystack = [item.file, item.name, item.version, item.size, item.reason, item.status === 'imported' ? '已入库' : item.status === 'failed' ? '失败' : '已跳过']
                .map(value => String(value || '').toLowerCase()).join(' ');
            return haystack.includes(search);
        });
    }
    const total = logs.length;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 6));
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(totalPages, Math.max(1, parseInt(req.query.page, 10) || 1));
    res.set('Cache-Control', 'no-store').json({
        id: folder.id,
        total,
        page,
        limit,
        totalPages,
        items: logs.slice((page - 1) * limit, page * limit),
        counts,
        search,
        status,
    });
});

// --- Submissions ---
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

app.post('/api/submissions', upload.fields([{ name: 'icon', maxCount: 1 }, { name: 'apk', maxCount: 1 }, { name: 'screenshots', maxCount: 5 }]), async (req, res) => {
    // Public endpoint
    const { name, description, category, developer, version, size, platform } = req.body;
    
    const files = req.files;
    const iconFile = files['icon'] ? files['icon'][0] : null;
    const apkFile = files['apk'] ? files['apk'][0] : null;
    const screenshotFiles = files['screenshots'] || [];

    // 投稿必须带安装包；图标、介绍、版本允许留空
    if (!apkFile) {
        return res.status(400).json({ message: '请上传安装包' });
    }

    const getUrl = (file) => file ? getUploadUrl(file.path) : '';

    // 提交时顺手解析安装包：没填的字段用解析结果补上，平台以解析结果为准
    const lowerName = String(apkFile.originalname || '').toLowerCase();
    const kind = /\.(apk|xapk|apks|zip)$/.test(lowerName) ? 'apk' : lowerName.endsWith('.ipa') ? 'ipa' : lowerName.endsWith('.exe') ? 'exe' : lowerName.endsWith('.fpk') ? 'fpk' : '';
    let parsed = null;
    let tempPath = '';
    try {
        if (kind === 'fpk') {
            const fpk = await parseFpkFile(apkFile.path);
            parsed = {
                label: fpk.label || '',
                versionName: fpk.versionName || '',
                platform: 'fnOS',
                size: formatFileSize(apkFile.size),
                icon: fpk.icon,
            };
        } else if (kind === 'exe') {
            const pe = parsePeFile(apkFile.path);
            parsed = {
                label: pe.label || '',
                versionName: pe.versionName || versionFromFileName(apkFile.originalname),
                platform: 'Windows',
                size: formatFileSize(apkFile.size),
                icon: pe.icon ? { buffer: pe.icon, ext: '.ico' } : null,
            };
        } else if (kind) {
            let parsePath = apkFile.path;
            if (!lowerName.endsWith('.apk')) {
                const extracted = await extractInnerApk(apkFile.path);
                if (extracted) {
                    parsePath = extracted;
                    tempPath = extracted;
                }
            }
            if (parsePath !== apkFile.path || lowerName.endsWith('.apk')) {
                const info = await parsePackageFile(parsePath, kind);
                parsed = {
                    label: info.label || '',
                    versionName: info.versionName || '',
                    platform: kind === 'ipa' ? 'iOS' : 'Android',
                    size: info.size,
                    icon: info.icon,
                };
            }
        }
    } catch (err) {
        console.error('投稿安装包解析失败:', err.message);
    } finally {
        if (tempPath) {
            try { fs.unlinkSync(tempPath); } catch { /* 临时文件删不掉不影响投稿 */ }
        }
    }

    // 没传图标就用安装包里解析出来的
    let iconUrl = getUrl(iconFile);
    if (!iconUrl && parsed?.icon) {
        const iconPath = path.join(path.dirname(apkFile.path), `icon-${Date.now()}${parsed.icon.ext}`);
        fs.writeFileSync(iconPath, parsed.icon.buffer);
        iconUrl = getUploadUrl(iconPath);
    }

    const newSubmission = {
        id: Date.now(),
        name: String(name || '').trim() || parsed?.label || '',
        description,
        category,
        developer,
        version: String(version || '').trim() || parsed?.versionName || '',
        size: String(size || '').trim() || parsed?.size || formatFileSize(apkFile.size),
        icon: iconUrl,
        downloadUrl: getUrl(apkFile),
        screenshots: screenshotFiles.map(f => getUrl(f)),
        status: 'pending',
        // 解析出来的平台最准；解析不出再用提交的，最后才按扩展名猜
        platform: parsed?.platform || (PLATFORMS.includes(platform) ? platform : (detectPlatform(apkFile.originalname) || 'Android')),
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
    // security / externalAccess 只给后台用，不能随公开设置发给访客；初始化标记与实例 id 也不用暴露
    const { security, externalAccess, defaultCategorySeeded, siteInstanceId, ...settings } = db.settings || {};
    return { ...settings, showBanners: settings.showBanners === true, title: publicSiteTitle(settings.title), security: getPublicSecuritySettings() };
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
    const guard = getAuthGuard(req);
    if (guard.blocked) return rejectAuthThrottled(req, res, guard);
    const password = req.body && typeof req.body.password === 'string' ? req.body.password : '';
    const valid = password && security.sitePasswordHash && await bcrypt.compare(password, security.sitePasswordHash);
    if (!valid) {
        recordAuthFailure(req);
        return res.status(401).json({ message: '访问密码错误' });
    }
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
    const guard = getAuthGuard(req);
    if (guard.blocked) return rejectAuthThrottled(req, res, guard);
    const { appId } = req.body && typeof req.body === 'object' ? req.body : {};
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
    if (!valid) {
        recordAuthFailure(req);
        return res.status(401).json({ message: '下载密码错误' });
    }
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

// === 登录失败审计日志接口（分页 / 时间段 / 搜索 / 详情 / 导出 / 清理）===
const LOGIN_FAILURE_BASE = '/api/xun/security/login-failures';

function parseLoginFailureTime(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const raw = value.trim();
    if (/^\d{10,13}$/.test(raw)) {
        const number = Number(raw);
        return raw.length <= 10 ? number * 1000 : number;
    }
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
}

function loginFailureFilter(query = {}) {
    const value = key => (typeof query[key] === 'string' ? query[key] : '');
    return {
        from: parseLoginFailureTime(value('from')),
        to: parseLoginFailureTime(value('to')),
        search: value('search').trim().toLowerCase().slice(0, 120),
        source: LOGIN_FAILURE_SOURCES[value('source')] ? value('source') : '',
        ip: value('ip').trim().slice(0, 100),
        sort: value('sort') === 'oldest' ? 'oldest' : 'newest',
    };
}

function matchesLoginFailure(entry, filter) {
    const timestamp = Number(entry.timestamp) || 0;
    if (filter.from !== null && timestamp < filter.from) return false;
    if (filter.to !== null && timestamp > filter.to) return false;
    if (filter.source && entry.source !== filter.source) return false;
    if (filter.ip && String(entry.ip || '') !== filter.ip) return false;
    if (filter.search) {
        const haystack = [entry.ip, entry.location, entry.locationNote, entry.country, entry.region, entry.city,
            entry.ipType, entry.username, entry.password, entry.reason,
            entry.userAgent, entry.browser, entry.browserName, entry.os, entry.osName,
            entry.device, entry.device_model, entry.deviceVendor, entry.deviceModel, entry.cpu,
            entry.path, entry.source, entry.status, entry.time]
            .map(item => String(item === undefined || item === null ? '' : item).toLowerCase()).join(' ');
        if (!haystack.includes(filter.search)) return false;
    }
    return true;
}

function filteredLoginFailures(filter) {
    const list = loginFailures.filter(entry => matchesLoginFailure(entry, filter));
    return filter.sort === 'oldest' ? list : list.reverse();
}

function loginFailureStats() {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const uniqueIps = new Set();
    const uniqueUsernames = new Set();
    const ipCounts = new Map();
    const usernameCounts = new Map();
    const sourceCounts = {};
    let today = 0, last24h = 0, last7d = 0, blocked = 0, localOnly = 0, withLocation = 0;
    for (const entry of loginFailures) {
        const timestamp = Number(entry.timestamp) || 0;
        if (timestamp >= startOfToday.getTime()) today += 1;
        if (now - timestamp <= 24 * 60 * 60 * 1000) last24h += 1;
        if (now - timestamp <= 7 * 24 * 60 * 60 * 1000) last7d += 1;
        if (entry.blocked) blocked += 1;
        if (entry.ipType === 'loopback' || entry.ipType === 'private') localOnly += 1;
        if (entry.country) withLocation += 1;
        const ip = String(entry.ip || '').trim();
        if (ip && ip !== '未知') {
            uniqueIps.add(ip);
            ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
        }
        const username = String(entry.username || '').trim();
        if (username) {
            uniqueUsernames.add(username);
            usernameCounts.set(username, (usernameCounts.get(username) || 0) + 1);
        }
        sourceCounts[entry.source] = (sourceCounts[entry.source] || 0) + 1;
    }
    const top = map => [...map.entries()]
        .sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([value, count]) => ({ value, count }));
    return {
        total: loginFailures.length,
        today, last24h, last7d, blocked, localOnly, withLocation,
        uniqueIps: uniqueIps.size,
        uniqueUsernames: uniqueUsernames.size,
        topIps: top(ipCounts),
        topUsernames: top(usernameCounts),
        bySource: Object.entries(sourceCounts).map(([source, count]) => ({
            source, label: LOGIN_FAILURE_SOURCES[source] || source, count,
        })),
        lastAt: loginFailures.length ? loginFailures[loginFailures.length - 1].time : null,
        sources: Object.entries(LOGIN_FAILURE_SOURCES).map(([value, label]) => ({ value, label })),
    };
}

const CSV_COLUMNS = [
    ['time', '时间'], ['ip', 'IP'], ['location', '归属地'], ['country', '国家代码'], ['region', '地区代码'], ['city', '城市'],
    ['ipType', 'IP 类型'], ['locationNote', '归属地说明'], ['username', '输入账号'],
    ...(omitAuditSecrets ? [] : [['password', '输入密码'], ['secretLabel', '凭据类型']]), ['reason', '失败原因'],
    ['source', '来源'], ['status', 'HTTP 状态'], ['blocked', '已触发锁定'],
    ['path', '请求路径'], ['method', '请求方法'], ['os', '系统'], ['osName', '系统名称'], ['osVersion', '系统版本'],
    ['browser', '浏览器'], ['browserName', '浏览器名称'], ['browserVersion', '浏览器版本'],
    ['device', '设备类型'], ['deviceVendor', '设备厂商'], ['deviceModel', '设备型号'],
    ['cpu', 'CPU 架构'], ['engine', '渲染引擎'], ['deviceId', '设备标识'],
    ['forwardedFor', '转发链 XFF'], ['userAgent', 'User-Agent'],
];
const csvCell = value => {
    let text = value === undefined || value === null ? '' : String(value);
    if (typeof value === 'boolean') text = value ? '是' : '否';
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
};

app.get(`${LOGIN_FAILURE_BASE}/export`, checkAuth, (req, res) => {
    const filter = loginFailureFilter(req.query);
    const rows = filteredLoginFailures(filter);
    const lines = [CSV_COLUMNS.map(([, label]) => csvCell(label)).join(',')];
    for (const entry of rows) {
        lines.push(CSV_COLUMNS.map(([key]) => csvCell(entry[key])).join(','));
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`登录失败日志-${stamp}.csv`)}`);
    res.send(`\uFEFF${lines.join('\r\n')}`);
});

app.get(LOGIN_FAILURE_BASE, checkAuth, (req, res) => {
    const filter = loginFailureFilter(req.query);
    const page = Math.max(1, Math.min(100000, parseInt(req.query.page, 10) || 1));
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 20));
    const all = filteredLoginFailures(filter);
    res.set('Cache-Control', 'no-store').json({
        total: all.length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(all.length / limit)),
        data: all.slice((page - 1) * limit, page * limit),
        stats: loginFailureStats(),
        passwordsOmitted: omitAuditSecrets,
    });
});

app.get(`${LOGIN_FAILURE_BASE}/:id`, checkAuth, (req, res) => {
    const entry = loginFailures.find(item => item.id === req.params.id);
    if (!entry) return res.status(404).json({ message: '记录不存在或已被清理' });
    res.set('Cache-Control', 'no-store').json(entry);
});

app.delete(LOGIN_FAILURE_BASE, checkAuth, (req, res) => {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : '';
    let remove;
    if (scope === 'all') {
        remove = () => true;
    } else if (scope === 'filtered') {
        const filter = loginFailureFilter(req.query);
        remove = entry => matchesLoginFailure(entry, filter);
    } else if (scope === 'before') {
        const before = parseLoginFailureTime(typeof req.query.before === 'string' ? req.query.before : '');
        if (before === null) return res.status(400).json({ message: '请提供有效的截止时间' });
        remove = entry => (Number(entry.timestamp) || 0) < before;
    } else if (scope === 'ids') {
        const ids = new Set(String(req.query.ids || '').split(',').map(item => item.trim()).filter(Boolean).slice(0, 500));
        if (!ids.size) return res.status(400).json({ message: '请选择要删除的记录' });
        remove = entry => ids.has(entry.id);
    } else {
        return res.status(400).json({ message: '不支持的清理方式' });
    }
    const before = loginFailures.length;
    loginFailures = loginFailures.filter(entry => !remove(entry));
    const deleted = before - loginFailures.length;
    if (deleted) saveLoginFailures();
    res.json({ deleted, remaining: loginFailures.length, stats: loginFailureStats() });
});

app.delete(`${LOGIN_FAILURE_BASE}/:id`, checkAuth, (req, res) => {
    const index = loginFailures.findIndex(item => item.id === req.params.id);
    if (index < 0) return res.status(404).json({ message: '记录不存在或已被清理' });
    loginFailures.splice(index, 1);
    saveLoginFailures();
    res.json({ deleted: 1, remaining: loginFailures.length });
});

async function verifyCurrentAdminPassword(req, res, next) {
    const guard = getAuthGuard(req);
    if (guard.blocked) return rejectAuthThrottled(req, res, guard);
    const { currentPassword } = req.body && typeof req.body === 'object' ? req.body : {};
    const matches = typeof currentPassword === 'string' && currentPassword
        ? await bcrypt.compare(currentPassword, adminConfig.passwordHash)
        : false;
    if (!matches) {
        recordAuthFailure(req, {
            source: 'verify', status: 403, secretLabel: '当前管理员密码',
            credentials: { username: '', password: String(currentPassword || '') },
            reason: '当前管理员密码错误',
        });
        return res.status(403).json({ message: '请输入正确的当前管理员密码' });
    }
    clearAuthFailures(req);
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

// --- 外网访问（后台管理）---
app.get('/api/xun/external-access', checkAuth, (req, res) => {
    res.set('Cache-Control', 'no-store').json(externalAdminView());
});

app.put('/api/xun/external-access', checkAuth, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const previous = getExternalAccessConfig();
    const nextEnabled = body.enabled === true;
    const portCheck = validateExternalPort(body.port);
    if (!portCheck.ok) return res.status(400).json({ message: portCheck.message });
    if (!Array.isArray(body.allowedHosts)) return res.status(400).json({ message: '域名白名单格式无效' });
    if (body.allowedHosts.length > 200) return res.status(400).json({ message: '白名单最多添加 200 个域名或 IP' });
    const allowedHosts = [];
    for (const item of body.allowedHosts) {
        const parsed = normalizeHostEntry(item);
        if (!parsed.ok) return res.status(400).json({ message: parsed.message || '域名或 IP 格式不正确' });
        if (!allowedHosts.includes(parsed.host)) allowedHosts.push(parsed.host);
    }
    if (nextEnabled && !previous.enabled && body.confirmRisk !== true) {
        return res.status(400).json({ message: '开启外网访问前需要先确认风险提示' });
    }
    if (nextEnabled && allowedHosts.length === 0) {
        return res.status(400).json({ message: '请至少添加一个允许访问的域名或 IP，再开启外网访问' });
    }
    const bindHost = typeof body.bindHost === 'string' ? body.bindHost.trim() : previous.bindHost;
    if (nextEnabled && bindHost && bindHost !== 'auto' && !externalBindCandidates().includes(bindHost)) {
        return res.status(400).json({ message: '绑定地址必须是本机拥有的 IP，请重新选择' });
    }

    db.settings = db.settings || {};
    db.settings.externalAccess = { enabled: nextEnabled, port: portCheck.port, allowedHosts, bindHost };
    saveData();

    const applied = await applyExternalAccess();
    if (nextEnabled && !applied.ok) {
        // 端口没起来就不保留"已开启"的假状态：退回关闭，但端口和白名单仍保存，方便换个端口再试
        db.settings.externalAccess.enabled = false;
        saveData();
        return res.status(409).json({ message: applied.message, ...externalAdminView() });
    }
    res.json({ ...externalAdminView(), ...(portCheck.warning ? { warning: portCheck.warning } : {}) });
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
            // 入口 HTML 禁止任何缓存：改了站点名 / 重新构建后，浏览器必须拿到最新 hash 的 JS/CSS，
            // 否则老标签页会用内存里的旧 bundle，出现"改了设置还显示旧站名"的假象
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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
    const { title, desc, url, image, h1, preloadText, app, appList, brand = SITE_NAME, brandLogo = '' } = page;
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
        author: { '@type': 'Organization', name: app.developer || brand },
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'CNY' },
        aggregateRating: (app.rating && app.ratingCount) ? {
            '@type': 'AggregateRating',
            ratingValue: app.rating,
            ratingCount: app.ratingCount,
        } : undefined,
    } : {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: brand,
        url: origin,
        potentialAction: {
            '@type': 'SearchAction',
            target: `${origin}/?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
        },
    };

    const head = [
        `<meta name="description" content="${escHtml(desc)}">`,
        `<meta name="keywords" content="${escHtml(`${brand},${app ? app.name + ',' : ''}应用资源库,安装包,历史版本,自托管`)}">`,
        `<meta name="robots" content="${noIndex ? 'noindex,nofollow' : 'index,follow,max-image-preview:large'}">`,
        `<link rel="canonical" href="${escHtml(url)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:site_name" content="${escHtml(brand)}">`,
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
        seedBody += `<p><a href="/">返回${escHtml(brand)}首页</a></p>`;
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

    // 把站点品牌信息放进 meta 标签（CSP script-src 'self' 禁止内联 script，meta 不受限），
    // 前端首屏初始化从 DOM 直接读取，避免"先显示默认站名/图标再闪成真实值"
    const brandMeta = `<meta name="site-brand" content="${escHtml(JSON.stringify({ title: brand, logo: brandLogo }))}">`;
    // favicon 也在服务端直接替换成真实 Logo：否则浏览器先加载 index.html 里写死的默认图标，
    // 等 SiteMetaManager 异步拉到设置再换，标签图标会闪一下默认值
    const faviconHref = brandLogo || '/site-icon.png?v=2';
    let html = getTemplate()
        .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
        .replace(/<link[^>]*rel=["']icon["'][^>]*\/?>/i, () => `<link rel="icon" href="${escHtml(faviconHref)}" />`)
        .replace('</head>', () => `  ${brandMeta}\n  ${head}\n  </head>`)
        .replace('<div id="root"></div>', () => `<div id="root"></div>${seed}`);

    if (req.method === 'GET') recordVisit(req, res, req.path);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // 强制不缓存：HTML 内联了站点品牌，浏览器若用缓存旧 HTML 就读不到 window.__SITE_BRAND__，首屏会先闪默认站名
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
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
        // 后台首屏也要拿到真实站名 / Logo，避免侧边栏先闪一下默认值
        let adminBrand = SITE_NAME;
        let adminLogo = '';
        try {
            const settingsDb = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
            adminBrand = publicSiteTitle(settingsDb.settings && settingsDb.settings.title);
            adminLogo = (settingsDb.settings && settingsDb.settings.logo) || '';
        } catch (error) { /* 读不到时保留默认 */ }
        renderSeoPage(req, res, {
            title: '管理后台',
            desc: '',
            url: origin + p,
            image: absUrl(adminLogo, origin),
            h1: '管理后台',
            preloadText: '',
            app: null,
            brand: adminBrand,
            brandLogo: adminLogo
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
            // 详情页标题跟随后台「网站名称」，不再固定写死内置品牌名
            const siteName = publicSiteTitle(db?.settings?.title);
            const desc = `${baseDesc} 来自${siteName}。`;
            renderSeoPage(req, res, {
                title: `${siteName}-${app.name}`,
                desc,
                url: `${origin}/app/${encodeURIComponent(id)}`,
                image: absUrl(app.icon, origin),
                h1: `${siteName}-${app.name}`,
                preloadText: desc,
                app,
                brand: siteName,
                brandLogo: db && db.settings ? db.settings.logo || '' : '',
            });
            return;
        }
        // 应用不存在也正常渲染 SPA，由前端提示
    }

    const configured = publicSiteTitle(db?.settings?.title);
    // 首页标签直接用配置后的网站名称，改完设置后全站标题保持一致
    const homeTitle = configured;
    const visibleApps = (db && Array.isArray(db.apps))
        ? db.apps.filter(a => a.isVisible !== false && a.name)
        : [];
    // 描述与种子文本同样跟随站点名：页面未加载 JS（禁用 / 爬虫 / 首屏）时也不能露出旧品牌名
    const siteDesc = `${configured}是自托管的应用资源库，可集中管理安装包、历史版本、用户投稿和下载权限。`;
    renderSeoPage(req, res, {
        title: homeTitle,
        desc: siteDesc,
        url: origin + (p === '/' ? '/' : p),
        image: absUrl(db && db.settings ? db.settings.logo : '', origin),
        h1: configured,
        preloadText: siteDesc,
        app: null,
        appList: visibleApps,
        brand: configured,
        brandLogo: db && db.settings ? db.settings.logo || '' : '',
    });
});

// 统一错误处理：不向外泄露堆栈 / 内部路径，针对常见客户端错误返回明确状态码
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.type === 'entity.too.large') return res.status(413).json({ message: '请求内容过大' });
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) return res.status(400).json({ message: '请求格式无效' });
    if (err && err.message === 'UNSUPPORTED_FILE_TYPE') return res.status(400).json({ message: '不支持的文件类型' });
    if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: '文件体积超出限制' });
    if (err && typeof err.code === 'string' && err.code.startsWith('LIMIT_')) return res.status(400).json({ message: '上传请求无效' });
    if (err && (err.status === 400 || err.status === 413)) return res.status(err.status).json({ message: '请求无效' });
    console.error('Unhandled request error:', err && err.message ? err.message : err);
    res.status(500).json({ message: '服务器暂时无法处理请求，请稍后重试' });
});

const configureServerTimeouts = (server) => {
    try {
        server.headersTimeout = 20000;
        server.requestTimeout = 30 * 60 * 1000;
        server.keepAliveTimeout = 65000;
    } catch (error) { /* 不同 Node 版本属性支持不同，忽略 */ }
    return server;
};

if (SOCKET_PATH) {
    configureServerTimeouts(app.listen(SOCKET_PATH, () => console.log(`Server listening on Unix socket ${SOCKET_PATH}`)));
} else {
    configureServerTimeouts(app.listen(PORT, HOST, () => console.log(`Server is running on http://${HOST}:${PORT}`)));
}

// 启动自动入库定时扫描（每 8 秒检查一次配置的文件夹）
startAutoImportScheduler();

// 开机恢复上次保存的外网访问状态（仅监听 127.0.0.1）
if (getExternalAccessConfig().enabled) {
    applyExternalAccess().then(result => {
        if (result.ok) console.log(`External access listening on ${activeExternalState.host}:${getExternalAccessConfig().port} (allowlist only)`);
        else console.error(`External access failed to start: ${result.message}`);
    });
}
