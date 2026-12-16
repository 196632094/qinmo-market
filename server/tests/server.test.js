const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const serverDir = path.resolve(__dirname, '..');
const distEntry = path.resolve(serverDir, '..', 'dist', 'index.html');

function getFreePort() {
    return new Promise((resolve, reject) => {
        const socket = net.createServer();
        socket.once('error', reject);
        socket.listen(0, '127.0.0.1', () => {
            const { port } = socket.address();
            socket.close(() => resolve(port));
        });
    });
}

function rawHttpStatus(port, headers, requestPath = '/api/apps') {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: requestPath, method: 'GET', headers }, res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.end();
    });
}

function rawTcpStatus(port, payload) {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ host: '127.0.0.1', port }, () => socket.write(payload));
        let buffer = '';
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8');
            const lineEnd = buffer.indexOf('\r\n');
            if (lineEnd >= 0) {
                socket.destroy();
                resolve(Number(buffer.slice(0, lineEnd).split(' ')[1]));
            }
        });
        socket.on('error', reject);
    });
}

async function waitUntilReady(baseUrl, child, getOutput) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        if (child.exitCode !== null) {
            throw new Error(`Server exited before becoming ready.\n${getOutput()}`);
        }
        try {
            const response = await fetch(`${baseUrl}/api/settings`);
            if (response.ok) return;
        } catch (error) {
            // The listener may not be ready yet.
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Server readiness timed out.\n${getOutput()}`);
}

test('production server regression suite', async (t) => {
    assert.ok(fs.existsSync(distEntry), 'Build the frontend with npm run build before running server tests');

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xun-resource-server-'));
    const now = new Date().toISOString().split('T')[0];
    const initialData = {
        apps: [
            {
                id: 101,
                name: '公开应用',
                icon: '/uploads/public.png',
                description: 'public app',
                category: '工具',
                rating: 5,
                ratingCount: 1,
                downloads: '0',
                size: '1 MB',
                version: '1.0.0',
                screenshots: [],
                downloadUrl: '/uploads/public.apk',
                updatedAt: now,
                isVisible: true
            },
            {
                id: 202,
                name: '隐藏应用',
                icon: '/uploads/hidden.png',
                description: 'hidden app',
                category: '工具',
                rating: 0,
                ratingCount: 0,
                downloads: '0',
                size: '1 MB',
                version: '1.0.0',
                screenshots: [],
                downloadUrl: '/uploads/hidden.apk',
                updatedAt: now,
                isVisible: false
            }
        ],
        categories: [{ id: 1, name: '工具' }],
        banners: [],
        notices: [],
        settings: {},
        submissions: []
    };
    fs.writeFileSync(path.join(dataDir, 'data.json'), JSON.stringify(initialData), 'utf8');

    const child = spawn(process.execPath, [path.join(serverDir, 'index.js')], {
        cwd: serverDir,
        env: {
            ...process.env,
            PORT: String(port),
            DATA_DIR: dataDir,
            ADMIN_USERNAME: 'test-admin',
            ADMIN_PASSWORD: 'test-only-password',
            SITE_ORIGIN: baseUrl,
            NODE_ENV: 'test'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { output += chunk.toString(); });

    t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit');
            child.kill();
            await Promise.race([
                exited,
                new Promise(resolve => setTimeout(resolve, 3000))
            ]);
        }
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    await waitUntilReady(baseUrl, child, () => output);

    await t.test('public list cannot expose hidden apps through query parameters', async () => {
        const response = await fetch(`${baseUrl}/api/apps?includeHidden=true`);
        assert.equal(response.status, 200);
        const apps = await response.json();
        assert.deepEqual(apps.map(app => app.id), [101]);
    });

    await t.test('hidden app detail returns 404 while visible app remains available', async () => {
        assert.equal((await fetch(`${baseUrl}/api/apps/202`)).status, 404);
        assert.equal((await fetch(`${baseUrl}/api/apps/101`)).status, 200);
    });

    let authHeader;
    await t.test('first run requires web setup before administrator login', async () => {
        const status = await fetch(`${baseUrl}/api/setup/status`);
        const statusBody = await status.json();
        assert.equal(statusBody.required, true);
        assert.equal(typeof statusBody.instanceId, 'string');
        assert.ok(statusBody.instanceId.length > 0);
        const login = await fetch(`${baseUrl}/api/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'test-admin', password: 'test-only-password' })
        });
        assert.equal(login.status, 503);
    });

    await t.test('setup creates the account once and public settings never expose hashes', async () => {
        const setup = await fetch(`${baseUrl}/api/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: 'test-admin',
                password: 'test-only-password',
                confirmPassword: 'test-only-password',
                recoveryCode: 'test-recovery-code-123456'
            })
        });
        assert.equal(setup.status, 201, output);
        const result = await setup.json();
        assert.ok(result.token);
        authHeader = { Authorization: `Basic ${result.token}` };

        const duplicate = await fetch(`${baseUrl}/api/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'other-admin', password: 'another-password', recoveryCode: 'another-recovery-code' })
        });
        assert.equal(duplicate.status, 403);

        const settings = await (await fetch(`${baseUrl}/api/settings`)).json();
        assert.equal(settings.security.sitePasswordEnabled, false);
        assert.equal(settings.security.downloadPasswordEnabled, false);
        assert.equal(typeof settings.security.siteAccessVersion, 'string');
        assert.equal(JSON.stringify(settings).includes('PasswordHash'), false);
    });

    await t.test('admin list and backup reject anonymous requests', async () => {
        assert.equal((await fetch(`${baseUrl}/api/xun/apps`)).status, 401);
        assert.equal((await fetch(`${baseUrl}/api/xun/backup`)).status, 401);
    });
    await t.test('configured admin can log in and access protected data', async () => {
        const loginResponse = await fetch(`${baseUrl}/api/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'test-admin', password: 'test-only-password' })
        });
        assert.equal(loginResponse.status, 200, output);
        const login = await loginResponse.json();
        assert.ok(login.token);
        authHeader = { Authorization: `Basic ${login.token}` };

        const appsResponse = await fetch(`${baseUrl}/api/xun/apps`, { headers: authHeader });
        assert.equal(appsResponse.status, 200);
        const apps = await appsResponse.json();
        assert.deepEqual(apps.map(app => app.id).sort(), [101, 202]);

        const backupResponse = await fetch(`${baseUrl}/api/xun/backup`, { headers: authHeader });
        assert.equal(backupResponse.status, 200);
        const backup = await backupResponse.json();
        assert.equal(backup.apps.length, 2);
        assert.equal(backup.settings && typeof backup.settings === 'object', true);
    });

    await t.test('external access whitelist is not bypassed by local-looking Host or proxy headers', async () => {
        const externalPort = await getFreePort();
        const configHeaders = { ...authHeader, 'Content-Type': 'application/json' };
        const enableResponse = await fetch(`${baseUrl}/api/xun/external-access`, {
            method: 'PUT', headers: configHeaders,
            body: JSON.stringify({
                enabled: true, port: externalPort, bindHost: '127.0.0.1',
                allowedHosts: ['allowed.example.test'], confirmRisk: true
            })
        });
        assert.equal(enableResponse.status, 200, output);
        try {
            assert.equal(await rawHttpStatus(port, { Host: 'evil.example.test' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost', 'X-Forwarded-For': '203.0.113.9' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost', 'X-Forwarded-For': '203.0.113.9, 192.168.1.5' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost', 'X-Forwarded-For': '192.168.1.5', 'X-Real-IP': '203.0.113.9' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost', Forwarded: 'for=203.0.113.9;proto=https' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: '192.168.1.5', 'X-Forwarded-For': '203.0.113.9' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: '100.64.1.2' }), 403);
            assert.equal(await rawHttpStatus(port, { Host: 'allowed.example.test', 'X-Forwarded-For': '203.0.113.9' }), 200);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost' }), 200);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost', 'X-Forwarded-Host': 'allowed.example.test', 'X-Forwarded-For': '203.0.113.9' }), 200);
            assert.equal(await rawHttpStatus(port, { Host: 'localhost', 'X-Forwarded-Host': 'evil.example.test', 'X-Forwarded-For': '203.0.113.9' }), 403);
            assert.equal(await rawTcpStatus(port, 'GET /api/apps HTTP/1.0\r\n\r\n'), 403);
            // 独立外网入口上，本机回环连接按穿透客户端 / 本地反代处理
            assert.equal(await rawHttpStatus(externalPort, { Host: `127.0.0.1:${externalPort}` }), 403);
            assert.equal(await rawHttpStatus(externalPort, { Host: 'allowed.example.test' }), 200);
            assert.equal(await rawHttpStatus(externalPort, { Host: 'evil.example.test' }), 403);
        } finally {
            await fetch(`${baseUrl}/api/xun/external-access`, {
                method: 'PUT', headers: configHeaders,
                body: JSON.stringify({ enabled: false, port: externalPort, bindHost: '127.0.0.1', allowedHosts: ['allowed.example.test'] })
            });
        }
    });

    await t.test('home banners default to off and follow the saved admin preference', async () => {
        const readSettings = async () => (await fetch(`${baseUrl}/api/settings`)).json();
        assert.equal((await readSettings()).showBanners, false);
        for (const showBanners of [true, false]) {
            const response = await fetch(`${baseUrl}/api/settings`, {
                method: 'PUT',
                headers: { ...authHeader, 'Content-Type': 'application/json' },
                body: JSON.stringify({ showBanners })
            });
            assert.equal(response.status, 200);
            assert.equal((await response.json()).showBanners, showBanners);
            assert.equal((await readSettings()).showBanners, showBanners);
        }
    });

    await t.test('upload paths are stable and files are served from /uploads', async () => {
        const form = new FormData();
        form.append('category', '测试分类');
        form.append('appName', '测试应用');
        form.append('file', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'pixel.png');

        const response = await fetch(`${baseUrl}/api/upload`, {
            method: 'POST',
            headers: authHeader,
            body: form
        });
        assert.equal(response.status, 200, output);
        const uploaded = await response.json();
        assert.match(uploaded.url, /^\/uploads\/测试分类\/测试应用\/.+\.png$/);
        assert.equal((await fetch(`${baseUrl}${uploaded.url}`)).status, 200);
    });

    await t.test('optional access passwords and protected package downloads work end to end', async () => {
        const form = new FormData();
        form.append('category', '安全测试');
        form.append('appName', '示例包');
        form.append('file', new Blob([Buffer.from('test-package')], { type: 'application/zip' }), 'package.zip');
        const uploadResponse = await fetch(`${baseUrl}/api/upload`, { method: 'POST', headers: authHeader, body: form });
        assert.equal(uploadResponse.status, 200);
        const uploaded = await uploadResponse.json();

        const securityResponse = await fetch(`${baseUrl}/api/xun/security`, {
            method: 'PUT',
            headers: { ...authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                sitePasswordEnabled: true,
                downloadPasswordEnabled: true,
                currentPassword: 'test-only-password',
                sitePassword: 'site-test-password',
                sitePasswordConfirm: 'site-test-password',
                downloadPassword: 'download-test-password',
                downloadPasswordConfirm: 'download-test-password'
            })
        });
        assert.equal(securityResponse.status, 200, output);

        const publicSettings = await (await fetch(`${baseUrl}/api/settings`)).json();
        assert.equal(publicSettings.security.sitePasswordEnabled, true);
        assert.equal(publicSettings.security.downloadPasswordEnabled, true);
        assert.equal(JSON.stringify(publicSettings).includes('Hash'), false);

        assert.equal((await fetch(`${baseUrl}/api/access/site`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong-password' })
        })).status, 401);
        const authorized = await fetch(`${baseUrl}/api/access/site`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'site-test-password' })
        });
        assert.equal(authorized.status, 200);
        const cookieHeader = authorized.headers.getSetCookie().find(value => value.startsWith('xun-site-session='));
        assert.match(cookieHeader, /HttpOnly/);
        const cookie = cookieHeader.split(';')[0];
        assert.equal((await fetch(`${baseUrl}/api/apps`)).status, 401);
        assert.equal((await fetch(`${baseUrl}/api/apps`, { headers: { Cookie: cookie } })).status, 200);
        const anonymousPage = await (await fetch(`${baseUrl}/app/101`)).text();
        assert.doesNotMatch(anonymousPage, /公开应用/);

        assert.equal((await fetch(`${baseUrl}${uploaded.url}`)).status, 401);
        const downloadResponse = await fetch(`${baseUrl}/api/access/download`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ password: 'download-test-password' })
        });
        assert.equal(downloadResponse.status, 200);
        const download = await downloadResponse.json();
        assert.ok(download.token);
        assert.equal((await fetch(`${baseUrl}${uploaded.url}?downloadToken=${encodeURIComponent(download.token)}`, { headers: { Cookie: cookie } })).status, 200);

        const disableResponse = await fetch(`${baseUrl}/api/xun/security`, {
            method: 'PUT',
            headers: { ...authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ sitePasswordEnabled: false, downloadPasswordEnabled: false, currentPassword: 'test-only-password' })
        });
        assert.equal(disableResponse.status, 200);
        assert.equal((await fetch(`${baseUrl}${uploaded.url}`)).status, 200);
    });

    await t.test('built SPA and dynamic SEO metadata are served', async () => {
        const response = await fetch(`${baseUrl}/`);
        assert.equal(response.status, 200);
        const html = await response.text();
        assert.match(html, /<html lang="zh-CN">/);
        assert.match(html, /<title>沁沫市场<\/title>/);
        assert.ok(html.includes(`<link rel="canonical" href="${baseUrl}/">`));
    });

    await t.test('new branding replaces the old default and preserves custom site names', async () => {
        const changeTitle = async title => {
            const response = await fetch(`${baseUrl}/api/settings`, {
                method: 'PUT',
                headers: { ...authHeader, 'Content-Type': 'application/json' },
                body: JSON.stringify({ title })
            });
            assert.equal(response.status, 200);
            return (await response.json()).title;
        };
        assert.equal(await changeTitle('真寻资源站'), '沁沫市场');
        const legacyHome = await (await fetch(baseUrl)).text();
        assert.match(legacyHome, /<title>沁沫市场<\/title>/);
        assert.equal(await changeTitle('自定义资源库'), '自定义资源库');
        const customHome = await (await fetch(baseUrl)).text();
        assert.match(customHome, /<title>自定义资源库<\/title>/);
        await changeTitle('');
    });

    await t.test('approval creates one application with a real ID and clears the pending submission', async () => {
        const form = new FormData();
        form.append('name', '待审核应用');
        form.append('category', '工具');
        const missingPackage = await fetch(`${baseUrl}/api/submissions`, { method: 'POST', body: form });
        assert.equal(missingPackage.status, 400);
        form.append('apk', new Blob([Buffer.from('213c617263683e0a', 'hex')]), 'sample.deb');
        const submitted = await fetch(`${baseUrl}/api/submissions`, { method: 'POST', body: form });
        assert.equal(submitted.status, 201);
        const { id: submissionId } = await submitted.json();
        const approve = () => fetch(`${baseUrl}/api/submissions/${submissionId}/approve`, {
            method: 'POST',
            headers: { ...authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...initialData.apps[0], id: 0, name: '待审核应用' })
        });

        const responses = await Promise.all([approve(), approve()]);
        assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
        const [first, second] = await Promise.all(responses.map(response => response.json()));
        assert.ok(first.id > 0 && first.id !== 101);
        assert.equal(second.id, first.id);
        const pending = await (await fetch(`${baseUrl}/api/submissions`, { headers: authHeader })).json();
        assert.equal(pending.data.some(item => item.id === submissionId), false);
        const apps = await (await fetch(`${baseUrl}/api/apps`)).json();
        assert.equal(apps.filter(app => app.name === '待审核应用').length, 1);
    });

    await t.test('renaming a category preserves matching apps and submissions', async () => {
        const renamed = await fetch(`${baseUrl}/api/categories/1`, {
            method: 'PUT',
            headers: { ...authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: '实用工具', sort: 10 })
        });
        assert.equal(renamed.status, 200);
        const category = encodeURIComponent('实用工具');
        const apps = await (await fetch(`${baseUrl}/api/apps?category=${category}`)).json();
        assert.ok(apps.some(app => app.id === 101));
        const submissions = await (await fetch(`${baseUrl}/api/submissions?status=approved`, { headers: authHeader })).json();
        assert.equal(submissions.data[0].category, '实用工具');
    });

    await t.test('changing security verifies current password, matching inputs and custom route visibility', async () => {
        const configuration = (data) => fetch(`${baseUrl}/api/xun/security/configuration`, {
            method: 'PUT', headers: { ...authHeader, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        const change = { adminRoute: '/team-panel', adminRouteConfirm: '/team-panel' };
        const currentPassword = 'test-only-password';
        assert.equal((await configuration(change)).status, 403);
        assert.equal((await configuration({ ...change, currentPassword: 'wrong' })).status, 403);
        assert.equal((await configuration({ ...change, currentPassword, sitePassword: 'new-site-value', sitePasswordConfirm: 'different' })).status, 400);
        assert.equal((await configuration({ ...change, currentPassword, adminRouteConfirm: '/wrong' })).status, 400);
        assert.equal((await configuration({ adminRoute: '/assets', adminRouteConfirm: '/assets', currentPassword })).status, 400);
        assert.equal((await configuration({ ...change, currentPassword })).status, 200);
        const siteOptions = await fetch(`${baseUrl}/api/settings`, {
            method: 'PUT', headers: { ...authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ showAdminLink: false, security: { adminRoute: '/other' } })
        });
        assert.equal(siteOptions.status, 200);
        assert.equal(JSON.stringify(await siteOptions.json()).includes('Hash'), false);
        const entry = (path) => fetch(`${baseUrl}/api/navigation?path=${encodeURIComponent(path)}`).then(response => response.json());
        assert.deepEqual(await entry('/'), { adminRoute: null });
        assert.deepEqual(await entry('/xun'), { adminRoute: null });
        assert.deepEqual(await entry('/team-panel'), { adminRoute: '/team-panel' });
        assert.equal((await fetch(`${baseUrl}/team-panel`)).headers.get('x-robots-tag'), 'noindex, nofollow');
    });

    await t.test('app-specific download passwords, global fallback, version URLs and scoped tokens', async () => {
        const headers = { ...authHeader, 'Content-Type': 'application/json' };
        const update = (route, data) => fetch(baseUrl + route, { method: 'PUT', headers, body: JSON.stringify(data) });
        const currentPassword = 'test-only-password';
        const batch = (data) => update('/api/xun/apps/download-password', { currentPassword, ...data });
        const unlock = (appId, password) => fetch(baseUrl + '/api/access/download', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appId, password })
        });
        const upload = async (name) => {
            const form = new FormData();
            form.append('file', new Blob(['example package'], { type: 'application/zip' }), name);
            const response = await fetch(baseUrl + '/api/upload', { method: 'POST', headers: authHeader, body: form });
            assert.equal(response.status, 200);
            return (await response.json()).url;
        };
        const one = await upload('first.zip');
        const two = await upload('second.zip');
        const history = await upload('history.zip');
        const created = await fetch(baseUrl + '/api/apps', {
            method: 'POST', headers, body: JSON.stringify({ name: '第二个应用', downloadUrl: two, version: '1' })
        });
        const { id: secondId } = await created.json();
        assert.equal((await update('/api/apps/101', { version: '2', downloadUrl: history })).status, 200);
        assert.equal((await update('/api/apps/101', { version: '3', downloadUrl: one })).status, 200);
        assert.equal((await update('/api/xun/security/configuration', {
            currentPassword, downloadPasswordEnabled: true, downloadPassword: 'global-eight', downloadPasswordConfirm: 'global-eight'
        })).status, 200);
        const globalToken = (await (await unlock(101, 'global-eight')).json()).token;
        assert.ok(globalToken);
        const bulkData = { appIds: [101, secondId], action: 'set', password: 'first-password', passwordConfirm: 'first-password' };
        assert.equal((await batch({ ...bulkData, currentPassword: 'wrong' })).status, 403);
        assert.equal((await batch({ ...bulkData, passwordConfirm: 'different' })).status, 400);
        assert.equal((await batch(bulkData)).status, 200);
        assert.equal((await batch({ ...bulkData, appIds: [secondId], password: 'second-password', passwordConfirm: 'second-password' })).status, 200);
        const direct = (file, token) => fetch(baseUrl + file + (token ? '?downloadToken=' + token : ''));
        assert.equal((await direct(one)).status, 401);
        assert.equal((await direct(one, globalToken)).status, 401);
        assert.equal((await unlock(101, 'global-eight')).status, 401);
        const appToken = (await (await unlock(101, 'first-password')).json()).token;
        assert.ok(appToken);
        assert.equal((await direct(two, appToken)).status, 401);
        assert.equal((await direct(one, appToken)).status, 200);
        const publicApp = await (await fetch(baseUrl + '/api/apps/101')).json();
        assert.equal(publicApp.downloadUrl, '/api/download/101/file');
        assert.equal(JSON.stringify(publicApp).includes('history.zip'), false);
        const version = await fetch(baseUrl + '/api/download/101/file?version=1&downloadToken=' + appToken);
        assert.equal(version.status, 200);
        assert.ok(new URL(version.url).pathname.endsWith('.zip'));
        assert.equal((await unlock(secondId, 'first-password')).status, 401);
        assert.equal((await unlock(secondId, 'second-password')).status, 200);
        assert.equal((await batch({ appIds: [101, secondId], action: 'remove' })).status, 400);
        assert.equal((await batch({ appIds: [101, secondId], action: 'remove', confirmRemove: true })).status, 200);
        assert.equal((await direct(one, appToken)).status, 401);
        assert.equal((await direct(one, globalToken)).status, 200);
        const publicSettings = await (await fetch(baseUrl + '/api/settings')).json();
        assert.equal(JSON.stringify(publicSettings).includes('appPasswordHashes'), false);
    });
});

test('fresh install seeds a deletable default application category', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xun-default-category-'));
    const children = [];
    const startServer = async () => {
        const port = await getFreePort();
        const baseUrl = `http://127.0.0.1:${port}`;
        const child = spawn(process.execPath, [path.join(serverDir, 'index.js')], {
            cwd: serverDir,
            env: {
                ...process.env,
                PORT: String(port),
                DATA_DIR: dataDir,
                SITE_ORIGIN: baseUrl,
                NODE_ENV: 'test'
            },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        children.push(child);
        let output = '';
        child.stdout.on('data', chunk => { output += chunk.toString(); });
        child.stderr.on('data', chunk => { output += chunk.toString(); });
        await waitUntilReady(baseUrl, child, () => output);
        return { child, baseUrl };
    };
    t.after(async () => {
        for (const child of children) {
            if (child.exitCode === null && child.signalCode === null) {
                const exited = once(child, 'exit');
                child.kill();
                await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
            }
        }
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    const first = await startServer();
    const firstInstance = (await fetch(`${first.baseUrl}/api/setup/status`).then(response => response.json())).instanceId;
    assert.ok(firstInstance);
    const setup = await fetch(`${first.baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            username: 'category-admin',
            password: 'test-only-password',
            confirmPassword: 'test-only-password',
            recoveryCode: 'test-recovery-code-123456'
        })
    });
    assert.equal(setup.status, 201);
    const { token } = await setup.json();
    assert.equal((await fetch(`${first.baseUrl}/api/settings`).then(response => response.json())).defaultCategorySeeded, undefined);

    let categories = await fetch(`${first.baseUrl}/api/categories`).then(response => response.json());
    assert.equal(categories.length, 1);
    assert.equal(categories[0].name, '应用');
    assert.equal(categories[0].parentId, null);

    const removed = await fetch(`${first.baseUrl}/api/categories/${categories[0].id}`, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${token}` }
    });
    assert.equal(removed.status, 200);
    categories = await fetch(`${first.baseUrl}/api/categories`).then(response => response.json());
    assert.deepEqual(categories, []);

    const exited = once(first.child, 'exit');
    first.child.kill();
    await exited;
    const second = await startServer();
    categories = await fetch(`${second.baseUrl}/api/categories`).then(response => response.json());
    assert.deepEqual(categories, [], 'deleted default category must not be seeded again on restart');
    const secondStatus = await fetch(`${second.baseUrl}/api/setup/status`).then(response => response.json());
    assert.equal(secondStatus.instanceId, firstInstance, 'instance id must persist across restarts');

    // 模拟卸载时选择「清除数据」：数据目录整个删掉后重装，应得到新实例 id 和重新补回的默认分类
    const exitedSecond = once(second.child, 'exit');
    second.child.kill();
    await exitedSecond;
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
    const third = await startServer();
    const thirdStatus = await fetch(`${third.baseUrl}/api/setup/status`).then(response => response.json());
    assert.equal(thirdStatus.required, true);
    assert.notEqual(thirdStatus.instanceId, firstInstance);
    categories = await fetch(`${third.baseUrl}/api/categories`).then(response => response.json());
    assert.equal(categories.length, 1);
    assert.equal(categories[0].name, '应用');
});

