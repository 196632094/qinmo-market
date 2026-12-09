# 沁沫市场（xunos.cn）源码部署说明

前后端分离：前端 Vite + React 18 + TypeScript + Tailwind，后端 Express（Node.js）。

## 目录

```
src/                      前端源码（页面、组件）
public/                   前端静态资源
index.html                前端入口
vite.config.ts            前端构建配置
tailwind.config.js        Tailwind 配置
package.json              前端依赖
server/
  index.js                后端全部逻辑（Express，单文件）
  package.json            后端依赖
```

## 环境

- Node.js 18 或 20（建议 20 LTS）
- npm 9+

## 一、后端

```bash
cd server
npm ci
npm start
```

默认监听 `0.0.0.0:2500`，可通过环境变量调整：

- `PORT`：监听端口，默认 `2500`
- `DATA_DIR`：运行数据目录，默认 `server/`；测试或多实例部署时建议单独设置
- `SITE_ORIGIN`：正式站点完整域名，如 `https://xunos.cn`

首次启动会创建 `data.json`、`analytics.json` 和 `uploads/`。打开网站会自动进入初始化向导，按页面提示创建管理员账号、密码和安全恢复码；恢复码只在向导中展示，请妥善保存。已有 `admin.json` 时不会重复初始化。

后台地址为 `/xun`。构建前端后可运行 `npm test` 执行接口回归测试。后台「访问安全」模块支持按需开启网站访问密码和下载密码；安装包下载凭证有效期为 30 分钟。

## 二、前端

```bash
# 回到项目根目录
npm install
npm run build          # 依次跑 tsc 和 vite build，产物在 dist/
```

`dist/` 就是纯静态文件。开发时用 `npm run dev`（默认 5173，需要在 vite.config.ts 里配 proxy 指向后端 2500）。

## 三、nginx 反代（推荐做法）

后端有个细节：`/` 和 `/app/:id` 由后端动态注入 SEO 头（title / description / JSON-LD），
`dist/` 里的静态资源也由后端托管。所以最省事的做法是**全部交给 2500 的 Node**：

```nginx
server {
    listen 80;
    server_name your-domain.com;
    location /.well-known/acme-challenge/ { root /www/wwwroot/acme; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    server_name your-domain.com;
    ssl_certificate     /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;
    client_max_body_size 64m;
    location /.well-known/acme-challenge/ { root /www/wwwroot/acme; }
    location / {
        proxy_pass http://127.0.0.1:2500;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
}
```

`X-Forwarded-For $remote_addr` 这一行别省，后端靠它记录真实访客 IP，写错会全变成 127.0.0.1。

## 四、数据

源码包里**不含**这些（属于运行时数据，自己那边会重新生成）：

- `server/data.json`    应用列表、分类、设置、公告、轮播
- `server/admin.json`   管理员账号
- `server/analytics.json` 访问统计
- `server/uploads/`     应用安装包和截图

要迁移老数据的话，从老机器上单独把这几个拷过去即可。

## 五、改站名 / 域名

默认站名在 `server/index.js` 和 `src/utils/siteBrand.ts` 中配置。部署域名通过环境变量设置，无需再改源码：

```bash
SITE_ORIGIN=https://your-domain.com
```

`SITE_ORIGIN` 用于 canonical、og:url 和 sitemap。务必设为当前正式域名，否则搜索引擎会认为它是 xunos.cn 的重复镜像。

## 六、SEO 相关（已内置于后端）

- `/robots.txt`、`/sitemap.xml` 由后端动态生成
- `/<INDEXNOW_KEY>.txt` 是 IndexNow 的归属验证文件
- 首页和应用页的 `<title>` 在服务端注入，格式 `沁沫市场` / `沁沫市场-应用名`
- 注意：`express.static` 必须带 `index: false`，否则 `/` 会被静态 index.html 抢走，动态标题失效
