import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle, Check, Copy, Download, Image as ImageIcon, ImagePlus, Link2, Loader2, QrCode, RefreshCw,
  Share2, SlidersHorizontal, Smartphone, Trash2, X,
} from 'lucide-react';
import type { AppData } from '../types';
import { getApiUrl, getAssetUrl } from '../utils/api';
import { platformLabel } from '../utils/platforms';
import { SITE_ICON, SITE_NAME } from '../utils/siteBrand';
import { DEFAULT_POSTER_CONFIG, resolveShareTargetUrl, type SharePosterConfig } from '../utils/shareTarget';
import { useToast } from './Toast';

export interface ShareTarget {
  kind: 'app' | 'site';
  app?: AppData;
  brandTitle?: string;
  brandIcon?: string;
}

interface ShareSummary {
  code: string;
  enabled: boolean;
  target: 'app' | 'site';
  appId: number | null;
  style: string;
  poster?: SharePosterConfig;
  shareCount: number;
  events: Record<string, number>;
  visits: { total: number; unique: number; link: number; qr: number };
}

interface ShareDialogProps {
  open: boolean;
  target: ShareTarget | null;
  onClose: () => void;
}

type PosterStyle = 'card' | 'dark' | 'magazine';
type ShareTab = 'link' | 'poster';
type EventKind = 'link' | 'poster' | 'qr' | 'system';

const POSTER_STYLES: { key: PosterStyle; label: string; hint: string; preview: string }[] = [
  { key: 'card', label: '素纸极简', hint: '留白 · 编辑感', preview: '#f5f2eb' },
  { key: 'dark', label: '哑光墨黑', hint: '黑白 · 海报感', preview: '#111111' },
  { key: 'magazine', label: '撞色色块', hint: '平涂 · 杂志感', preview: '#1d3557' },
];

const FONT = '"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Segoe UI",system-ui,-apple-system,sans-serif';
const POSTER_W = 720;
const POSTER_H = 960;

async function copyText(text: string) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) { /* 使用降级方案 */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (error) {
    return false;
  }
}

/* ----------------------------- Canvas 海报绘制 ----------------------------- */

function roundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient) {
  roundedPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, r: number) {
  ctx.save();
  roundedPath(ctx, x, y, w, h, r);
  ctx.clip();
  const scale = Math.max(w / img.width, h / img.height);
  const sw = img.width * scale;
  const sh = img.height * scale;
  ctx.drawImage(img, x + (w - sw) / 2, y + (h - sh) / 2, sw, sh);
  ctx.restore();
}

function setTracking(ctx: CanvasRenderingContext2D, value: string) {
  try {
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = value;
  } catch (error) { /* 老浏览器不支持字距时忽略 */ }
}

interface PosterPhoto {
  img: HTMLImageElement | null;
  blur: number;
  dim: number;
}

function withAlpha(hex: string, alpha: number) {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map(ch => ch + ch).join('') : raw;
  const num = parseInt(full, 16);
  const safe = Math.max(0, Math.min(1, alpha));
  if (!Number.isFinite(num)) return `rgba(0, 0, 0, ${safe})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${safe})`;
}

// 自定义底图：铺满整张海报，支持虚化；绘制范围外扩一圈，避免模糊后边缘出现透明过渡带
function drawPosterPhoto(ctx: CanvasRenderingContext2D, photo: PosterPhoto, x: number, y: number, w: number, h: number) {
  if (!photo.img) return;
  const blur = Math.max(0, Math.min(30, photo.blur));
  const bleed = Math.min(Math.max(w, h) * 0.14, blur * 2 + 4);
  ctx.save();
  try {
    ctx.filter = blur > 0.05 ? `blur(${blur}px)` : 'none';
  } catch (error) { /* 不支持 filter 时忽略虚化 */ }
  drawCoverImage(ctx, photo.img, x - bleed, y - bleed, w + bleed * 2, h + bleed * 2, 0);
  ctx.restore();
}

function drawIcon(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  name: string,
  x: number,
  y: number,
  size: number,
  radius: number,
  options: { ring?: string; ringWidth?: number; shadow?: boolean } = {}
) {
  ctx.save();
  if (options.shadow) {
    ctx.shadowColor = 'rgba(20, 20, 20, 0.15)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
  }
  fillRoundRect(ctx, x, y, size, size, radius, '#dedad2');
  ctx.restore();
  if (img) {
    drawCoverImage(ctx, img, x, y, size, size, radius);
  } else {
    ctx.save();
    roundedPath(ctx, x, y, size, size, radius);
    ctx.fillStyle = '#2f2c27';
    ctx.fill();
    ctx.fillStyle = '#f7f4ec';
    ctx.font = `700 ${Math.round(size * 0.36)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((name || 'A').trim().charAt(0).toUpperCase(), x + size / 2, y + size / 2 + 2);
    ctx.restore();
  }
  if (options.ring) {
    ctx.save();
    ctx.strokeStyle = options.ring;
    ctx.lineWidth = options.ringWidth ?? 1.5;
    roundedPath(ctx, x, y, size, size, radius);
    ctx.stroke();
    ctx.restore();
  }
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [] as string[];
  const lines: string[] = [];
  let current = '';
  for (const ch of clean) {
    const next = current + ch;
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = ch;
      if (lines.length === maxLines) break;
    } else {
      current = next;
    }
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (clean.slice(consumed).length > 0) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function drawWrapped(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number) {
  const lines = wrapLines(ctx, text, maxWidth, maxLines);
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * lineHeight));
  return lines.length;
}

function fitFontSize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, start: number, min: number, weight = '800') {
  let size = start;
  while (size > min) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number, inner: number, fill: string) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

function drawBrandMini(ctx: CanvasRenderingContext2D, data: PosterData, logo: HTMLImageElement | null, x: number, y: number, color: string, fontSize = 21) {
  const box = Math.round(fontSize * 1.5);
  const radius = Math.round(box * 0.26);
  if (logo) {
    drawCoverImage(ctx, logo, x, y, box, box, radius);
  } else {
    ctx.save();
    ctx.fillStyle = 'rgba(128, 120, 108, 0.22)';
    roundedPath(ctx, x, y, box, box, radius);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(fontSize * 0.78)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((data.brandTitle.trim().charAt(0) || 'A').toUpperCase(), x + box / 2, y + box / 2 + 1);
    ctx.restore();
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `700 ${fontSize}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.brandTitle, x + box + 12, y + box / 2 + 1);
  ctx.restore();
}

interface PosterData {
  title: string;
  description: string;
  iconSrc: string;
  brandTitle: string;
  brandIconSrc: string;
  qrSrc: string;
  isSite: boolean;
  category: string;
  platform: string;
  rating: string;
  size: string;
  version: string;
}

interface SiteBrand {
  title: string;
  logo: string;
}

function buildPosterData(target: ShareTarget, qrSrc: string, siteBrand?: SiteBrand): PosterData {
  // 品牌名 / 图标优先用调用方显式传入，其次用站点设置（后台「网站名称 / Logo」），最后才回退到内置默认值
  const brandTitle = target.brandTitle || siteBrand?.title || SITE_NAME;
  const brandIconSrc = getAssetUrl(target.brandIcon || siteBrand?.logo || SITE_ICON);
  if (target.kind === 'app' && target.app) {
    const app = target.app;
    return {
      title: app.name,
      description: (app.description || '').replace(/\s+/g, ' ').trim(),
      iconSrc: getAssetUrl(app.icon),
      brandTitle,
      brandIconSrc,
      qrSrc,
      isSite: false,
      category: app.category || '应用',
      platform: platformLabel(app.platform) || '通用',
      rating: app.rating ? Number(app.rating).toFixed(1) : '',
      size: app.size || '',
      version: app.version ? `v${String(app.version).replace(/^v/i, '')}` : '',
    };
  }
  return {
    title: brandTitle,
    description: '精选安卓、电脑与飞牛 NAS 应用和工具，支持分类检索、版本记录与一键分享。',
    iconSrc: brandIconSrc,
    brandTitle,
    brandIconSrc,
    qrSrc,
    isSite: true,
    category: '站点主页',
    platform: '应用资源站',
    rating: '',
    size: '',
    version: '',
  };
}

/* 素纸极简：暖白纸面 + 细线 + 单一暖色点缀，靠字号和留白排版 */
function drawPaperPoster(ctx: CanvasRenderingContext2D, data: PosterData, icon: HTMLImageElement | null, qr: HTMLImageElement, logo: HTMLImageElement | null, photo: PosterPhoto) {
  const INK = '#171614';
  const BODY = '#555047';
  const MUTED = '#817B70';
  const RULE = 'rgba(23, 22, 20, 0.14)';
  const ACCENT = '#B4523A';

  ctx.fillStyle = '#F5F2EB';
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  if (photo.img) {
    drawPosterPhoto(ctx, photo, 0, 0, POSTER_W, POSTER_H);
    ctx.fillStyle = withAlpha('#F5F2EB', photo.dim / 100);
    ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  }

  drawBrandMini(ctx, data, logo, 56, 50, INK, 21);
  ctx.save();
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  setTracking(ctx, '2.6px');
  ctx.fillText('APP SHARE', 664, 74);
  ctx.restore();

  ctx.fillStyle = RULE;
  ctx.fillRect(56, 112, 608, 1.5);

  drawIcon(ctx, icon, data.title, 56, 140, 128, 30, { shadow: true, ring: 'rgba(23, 22, 20, 0.08)' });

  ctx.fillStyle = ACCENT;
  ctx.fillRect(208, 154, 22, 4);
  ctx.font = `600 20px ${FONT}`;
  ctx.fillStyle = '#37332C';
  ctx.fillText([data.category, data.platform].filter(Boolean).join(' / '), 208, 196);

  let infoY = 232;
  if (data.rating) {
    drawStar(ctx, 216, infoY - 6, 8.5, 3.8, ACCENT);
    ctx.font = `500 18px ${FONT}`;
    ctx.fillStyle = '#5C564C';
    ctx.fillText(`${data.rating} / 5`, 234, infoY);
    infoY += 32;
  }
  const subInfo = [data.version, data.size].filter(Boolean).join('   ·   ');
  if (subInfo) {
    ctx.font = `500 18px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.fillText(subInfo, 208, infoY);
  }

  ctx.fillStyle = RULE;
  ctx.fillRect(56, 318, 608, 1.5);

  const titleSize = fitFontSize(ctx, data.title, 608, 82, 48, '800');
  const leading = Math.round(titleSize * 1.14);
  ctx.font = `800 ${titleSize}px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.save();
  setTracking(ctx, '-1.5px');
  const titleLines = wrapLines(ctx, data.title, 608, 2);
  titleLines.forEach((line, index) => ctx.fillText(line, 56, 400 + index * leading));
  ctx.restore();
  const titleBottom = 400 + (titleLines.length - 1) * leading;

  if (data.description) {
    ctx.font = `400 24px ${FONT}`;
    ctx.fillStyle = BODY;
    drawWrapped(ctx, data.description, 56, titleBottom + 54, 590, 38, 2);
  }

  ctx.fillStyle = RULE;
  ctx.fillRect(56, 748, 608, 1.5);

  // 右下二维码：白底小卡片 + 细描边，不加发光
  ctx.save();
  ctx.shadowColor = 'rgba(23, 22, 20, 0.10)';
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 8;
  fillRoundRect(ctx, 500, 770, 164, 164, 10, '#FFFFFF');
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(23, 22, 20, 0.12)';
  ctx.lineWidth = 1.5;
  roundedPath(ctx, 500, 770, 164, 164, 10);
  ctx.stroke();
  ctx.restore();
  ctx.save();
  roundedPath(ctx, 516, 786, 132, 132, 4);
  ctx.clip();
  ctx.drawImage(qr, 516, 786, 132, 132);
  ctx.restore();

  ctx.font = `700 34px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(data.isSite ? '扫码打开主页' : '扫码查看详情', 56, 812);
  ctx.save();
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = MUTED;
  setTracking(ctx, '3px');
  ctx.fillText('SCAN TO OPEN', 56, 850);
  ctx.restore();
  ctx.font = `400 18px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(`来自 ${data.brandTitle}`, 56, 902);
}

/* 哑光墨黑：纯黑底 + 白字细线，不做霓虹和渐变 */
function drawInkPoster(ctx: CanvasRenderingContext2D, data: PosterData, icon: HTMLImageElement | null, qr: HTMLImageElement, logo: HTMLImageElement | null, photo: PosterPhoto) {
  const TEXT = '#F4F1EA';
  const BODY = '#A6A29A';
  const MUTED = '#8F8B83';
  const DIM = '#6F6C66';
  const RULE = 'rgba(244, 241, 234, 0.16)';

  ctx.fillStyle = '#101010';
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  if (photo.img) {
    drawPosterPhoto(ctx, photo, 0, 0, POSTER_W, POSTER_H);
    ctx.fillStyle = withAlpha('#101010', photo.dim / 100);
    ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  }

  drawBrandMini(ctx, data, logo, 56, 50, TEXT, 21);
  ctx.save();
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  setTracking(ctx, '2.6px');
  ctx.fillText('APP SHARE', 664, 74);
  ctx.restore();

  ctx.fillStyle = RULE;
  ctx.fillRect(56, 112, 608, 1.5);

  drawIcon(ctx, icon, data.title, 56, 140, 120, 28, { ring: 'rgba(244, 241, 234, 0.16)' });

  ctx.font = `600 19px ${FONT}`;
  ctx.fillStyle = '#D6D2C9';
  ctx.fillText([data.category, data.platform].filter(Boolean).join(' / '), 196, 182);

  let infoY = 218;
  if (data.rating) {
    drawStar(ctx, 205, infoY - 6, 8.5, 3.8, TEXT);
    ctx.font = `500 18px ${FONT}`;
    ctx.fillStyle = BODY;
    ctx.fillText(`${data.rating} / 5`, 224, infoY);
    infoY += 32;
  }
  const subInfo = [data.version, data.size].filter(Boolean).join('   ·   ');
  if (subInfo) {
    ctx.font = `500 18px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.fillText(subInfo, 196, infoY);
  }

  const titleSize = fitFontSize(ctx, data.title, 608, 88, 50, '700');
  const leading = Math.round(titleSize * 1.08);
  ctx.font = `700 ${titleSize}px ${FONT}`;
  ctx.fillStyle = TEXT;
  ctx.save();
  setTracking(ctx, '-1.5px');
  const titleLines = wrapLines(ctx, data.title, 608, 2);
  titleLines.forEach((line, index) => ctx.fillText(line, 56, 398 + index * leading));
  ctx.restore();
  const titleBottom = 398 + (titleLines.length - 1) * leading;

  if (data.description) {
    ctx.font = `400 24px ${FONT}`;
    ctx.fillStyle = BODY;
    drawWrapped(ctx, data.description, 56, titleBottom + 56, 592, 38, 2);
  }

  ctx.fillStyle = RULE;
  ctx.fillRect(56, 716, 608, 1.5);

  // 二维码：纯白方块直角，和细线版式统一
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(56, 760, 150, 150);
  ctx.save();
  ctx.beginPath();
  ctx.rect(68, 772, 126, 126);
  ctx.clip();
  ctx.drawImage(qr, 68, 772, 126, 126);
  ctx.restore();

  ctx.font = `600 38px ${FONT}`;
  ctx.fillStyle = TEXT;
  ctx.fillText(data.isSite ? '扫码打开主页' : '扫码查看详情', 240, 824);
  ctx.save();
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = MUTED;
  setTracking(ctx, '3.4px');
  ctx.fillText('SCAN TO OPEN', 240, 864);
  ctx.restore();
  ctx.font = `400 17px ${FONT}`;
  ctx.fillStyle = DIM;
  ctx.fillText(`分享自 ${data.brandTitle}`, 240, 904);
}

/* 撞色色块：一半纯色块 + 一半纸面，平涂、直角、大字，像印刷品 */
function drawBlockPoster(ctx: CanvasRenderingContext2D, data: PosterData, icon: HTMLImageElement | null, qr: HTMLImageElement, logo: HTMLImageElement | null, photo: PosterPhoto) {
  const PAPER = '#F1ECE2';
  const INK = '#171614';
  const BODY = '#4E493F';
  const MUTED = '#6F695E';
  const CREAM = '#FAF6EC';
  const palette = ['#1D3557', '#2F4858', '#7A3B2E', '#2D4A3E', '#3C3A63'];
  let hash = 0;
  for (const ch of `${data.title}${data.platform}`) hash = (hash + ch.charCodeAt(0)) % 9973;
  const blockColor = palette[hash % palette.length];
  const BLOCK_H = 552;

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  ctx.fillStyle = blockColor;
  ctx.fillRect(0, 0, POSTER_W, BLOCK_H);
  if (photo.img) {
    drawPosterPhoto(ctx, photo, 0, 0, POSTER_W, POSTER_H);
    ctx.fillStyle = withAlpha(blockColor, photo.dim / 100);
    ctx.fillRect(0, 0, POSTER_W, BLOCK_H);
    ctx.fillStyle = withAlpha(PAPER, photo.dim / 100);
    ctx.fillRect(0, BLOCK_H, POSTER_W, POSTER_H - BLOCK_H);
  }

  drawBrandMini(ctx, data, logo, 56, 50, CREAM, 21);
  ctx.save();
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = 'rgba(250, 246, 236, 0.72)';
  ctx.textAlign = 'right';
  setTracking(ctx, '2.6px');
  ctx.fillText('APP SHARE', 664, 74);
  ctx.restore();

  drawIcon(ctx, icon, data.title, 56, 146, 142, 32, { ring: CREAM, ringWidth: 4 });

  const titleSize = fitFontSize(ctx, data.title, 608, 86, 50, '800');
  const leading = Math.round(titleSize * 1.1);
  ctx.font = `800 ${titleSize}px ${FONT}`;
  ctx.fillStyle = CREAM;
  ctx.save();
  setTracking(ctx, '-1.5px');
  const titleLines = wrapLines(ctx, data.title, 608, 2);
  titleLines.forEach((line, index) => ctx.fillText(line, 56, 402 + index * leading));
  ctx.restore();

  ctx.fillStyle = blockColor;
  ctx.fillRect(56, 592, 10, 10);
  ctx.font = `700 18px ${FONT}`;
  ctx.fillStyle = '#2A2620';
  ctx.fillText([data.category, data.platform].filter(Boolean).join(' / '), 78, 603);

  const meta = [
    data.rating ? `评分 ${data.rating}` : '',
    data.version,
    data.size,
  ].filter(Boolean).join('   ·   ');
  if (meta) {
    ctx.font = `500 21px ${FONT}`;
    ctx.fillStyle = '#575147';
    ctx.fillText(meta, 56, 642);
  }

  if (data.description) {
    ctx.font = `400 22px ${FONT}`;
    ctx.fillStyle = BODY;
    drawWrapped(ctx, data.description, 56, 692, 416, 35, 2);
  }

  // 右下二维码：白底细黑框，直角印刷感
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(500, 764, 164, 164);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(500, 764, 164, 164);
  ctx.save();
  ctx.beginPath();
  ctx.rect(516, 780, 132, 132);
  ctx.clip();
  ctx.drawImage(qr, 516, 780, 132, 132);
  ctx.restore();

  ctx.font = `700 36px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(data.isSite ? '扫码打开主页' : '扫码查看详情', 56, 816);
  ctx.save();
  ctx.font = `600 13px ${FONT}`;
  ctx.fillStyle = MUTED;
  setTracking(ctx, '3px');
  ctx.fillText('SCAN TO OPEN', 56, 854);
  ctx.restore();
  ctx.font = `400 18px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(`来自 ${data.brandTitle}`, 56, 900);
}

async function renderPoster(
  target: ShareTarget,
  style: PosterStyle,
  qrSrc: string,
  options: { imageSrc?: string; blur?: number; dim?: number; brandTitle?: string; brandLogo?: string } = {}
): Promise<{ blob: Blob; url: string }> {
  const data = buildPosterData(target, qrSrc, { title: options.brandTitle || '', logo: options.brandLogo || '' });
  const [icon, qr, brandLogo, photoImg] = await Promise.all([
    loadImageSafe(data.iconSrc),
    loadImageSafe(qrSrc),
    loadImageSafe(data.brandIconSrc),
    loadImageSafe(options.imageSrc || ''),
  ]);
  if (!qr) throw new Error('QR load failed');
  const photo: PosterPhoto = { img: photoImg, blur: options.blur ?? 0, dim: options.dim ?? 45 };

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  if (style === 'card') drawPaperPoster(ctx, data, icon, qr, brandLogo, photo);
  else if (style === 'dark') drawInkPoster(ctx, data, icon, qr, brandLogo, photo);
  else drawBlockPoster(ctx, data, icon, qr, brandLogo, photo);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(result) : reject(new Error('Poster export failed')), 'image/png');
  });
  return { blob, url: URL.createObjectURL(blob) };
}

/* ------------------------------- 分享弹窗 ------------------------------- */

const ShareDialog: React.FC<ShareDialogProps> = ({ open, target, onClose }) => {
  const { showToast } = useToast();
  const [share, setShare] = useState<ShareSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<ShareTab>('link');
  const [style, setStyle] = useState<PosterStyle>('card');
  const [copied, setCopied] = useState(false);
  const [qrSaving, setQrSaving] = useState(false);
  const [siteBrand, setSiteBrand] = useState<SiteBrand>({ title: '', logo: '' });
  const [poster, setPoster] = useState<{ blob: Blob; url: string } | null>(null);
  const [posterLoading, setPosterLoading] = useState(false);
  const [posterError, setPosterError] = useState('');
  // 重新上传 / 切样式时先保留旧预览，只有耗时较久才显示「生成中」角标，避免每次切换闪一下
  const [showPosterBusy, setShowPosterBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const posterRef = useRef<{ blob: Blob; url: string } | null>(null);
  const pendingPosterRef = useRef<Promise<void> | null>(null);
  // 海报自定义：底图、虚化模糊、遮罩浓度、二维码/链接跳转位置
  const [posterImage, setPosterImage] = useState('');
  const [posterBlur, setPosterBlur] = useState(0);
  const [posterDim, setPosterDim] = useState(45);
  const [jump, setJump] = useState('');
  const [uploadingBg, setUploadingBg] = useState(false);
  const posterFileInput = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number | undefined>(undefined);
  const ensuredRef = useRef('');

  // 海报上的品牌名 / Logo 必须跟随后台「网站名称 / Logo」设置；每次打开都重新读一次，改完设置不用刷新页面
  useEffect(() => {
    if (!open) return;
    let alive = true;
    axios.get(`${getApiUrl()}/settings`)
      .then(res => {
        if (!alive) return;
        setSiteBrand({
          title: typeof res.data?.title === 'string' ? res.data.title.trim() : '',
          logo: typeof res.data?.logo === 'string' ? res.data.logo.trim() : '',
        });
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [open]);

  const kind = target?.kind || 'site';
  const appId = target?.app?.id;
  const brandTitle = target?.brandTitle || siteBrand.title;
  const brandIcon = target?.brandIcon || siteBrand.logo;
  const title = kind === 'app' ? (target?.app?.name || '应用') : (brandTitle || SITE_NAME);
  const canSystemShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const ensureTargetKey = `${kind}:${appId ?? ''}`;

  // 打开时获取 / 创建永久分享记录
  useEffect(() => {
    if (!open || !target) return;
    let alive = true;
    setShare(null);
    setLoadError('');
    setTab('link');
    setStyle('card');
    posterRef.current = null;
    setPoster(null);
    setPosterError('');
    setCopied(false);
    setPosterImage('');
    setPosterBlur(0);
    setPosterDim(45);
    setJump('');
    setUploadingBg(false);
    setLoading(true);
    ensuredRef.current = ensureTargetKey;
    const payload = kind === 'site' ? { target: 'site' } : { appId };
    axios.post(`${getApiUrl()}/share/ensure`, payload)
      .then(res => {
        if (!alive) return;
        const nextShare = res.data.share as ShareSummary;
        setShare(nextShare);
        const cfg = nextShare.poster || DEFAULT_POSTER_CONFIG;
        setPosterImage(cfg.image || '');
        setPosterBlur(Number.isFinite(cfg.blur) ? cfg.blur : 0);
        setPosterDim(Number.isFinite(cfg.dim) ? cfg.dim : 45);
        // 只保留「站点主页」开关，其余情况回到默认目标（应用详情 / 站点主页）
        setJump(cfg.jump === 'site' && kind !== 'site' ? 'site' : '');
      })
      .catch(err => { if (alive) setLoadError(axios.isAxiosError(err) ? err.response?.data?.message || '分享创建失败，请稍后重试' : '分享创建失败，请稍后重试'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ensureTargetKey, reloadKey]);

  useEffect(() => () => { window.clearTimeout(copyTimer.current); }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // 关闭后释放上一份海报 Blob
  useEffect(() => {
    if (open) return;
    posterRef.current = null;
    setPoster(prev => { if (prev) URL.revokeObjectURL(prev.url); return null; });
  }, [open]);

  useEffect(() => {
    if (!posterLoading || !poster) {
      setShowPosterBusy(false);
      return;
    }
    const timer = window.setTimeout(() => setShowPosterBusy(true), 260);
    return () => window.clearTimeout(timer);
  }, [posterLoading, poster]);

  // 虚化 / 遮罩 / 跳转位置自动保存到该分享记录，下次打开仍保留
  useEffect(() => {
    if (!open || !share?.code || share.enabled === false) return;
    const stored = share.poster || DEFAULT_POSTER_CONFIG;
    if (stored.blur === posterBlur && stored.dim === posterDim && stored.jump === jump) return;
    const timer = window.setTimeout(() => {
      axios.put(`${getApiUrl()}/share/${share.code}/poster`, { blur: posterBlur, dim: posterDim, jump })
        .catch(() => { /* 保存失败不阻塞出图，下次修改会再保存 */ });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [open, share?.code, share?.enabled, share?.poster, posterBlur, posterDim, jump]);

  const linkUrl = useMemo(() => {
    if (!share) return '';
    return resolveShareTargetUrl({ kind, appId, code: share.code, via: 'link', jump });
  }, [share, kind, appId, jump]);

  const qrSrc = useMemo(() => {
    if (!share) return '';
    const qrTarget = resolveShareTargetUrl({ kind, appId, code: share.code, via: 'qr', jump });
    return `${getApiUrl()}/share/${share.code}/qr.png?url=${encodeURIComponent(qrTarget)}`;
  }, [share?.code, kind, appId, jump]);

  const markShare = useCallback(async (eventKind: EventKind) => {
    if (!share?.code || share.enabled === false) return;
    try {
      const res = await axios.post(`${getApiUrl()}/share/${share.code}/event`, { kind: eventKind });
      setShare(prev => prev ? { ...prev, shareCount: res.data.shareCount, events: res.data.events } : prev);
    } catch (error) { /* 统计失败不影响分享 */ }
  }, [share?.code, share?.enabled]);

  // 生成海报：拖动滑杆 / 切换跳转位置时等停顿再重绘 Canvas，旧预览保留不闪；待生成的 Promise 供保存按钮等待
  useEffect(() => {
    if (!open || tab !== 'poster' || !share?.enabled || !target) return;
    let cancelled = false;
    let timer = 0;
    let settle: () => void = () => {};
    const task = new Promise<void>(resolve => { settle = resolve; });
    pendingPosterRef.current = task;
    setPosterError('');
    timer = window.setTimeout(() => {
      setPosterLoading(true);
      renderPoster(target, style, qrSrc, {
        imageSrc: posterImage ? getAssetUrl(posterImage) : '',
        blur: posterBlur,
        dim: posterDim,
        brandTitle: siteBrand.title,
        brandLogo: siteBrand.logo,
      })
        .then(result => {
          if (cancelled) { URL.revokeObjectURL(result.url); return; }
          posterRef.current = result;
          setPoster(prev => { if (prev && prev.url !== result.url) URL.revokeObjectURL(prev.url); return result; });
          setPosterLoading(false);
        })
        .catch(() => {
          if (!cancelled) { setPosterError('海报生成失败，请点击重试'); setPosterLoading(false); }
        })
        .finally(() => settle());
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      settle();
      if (pendingPosterRef.current === task) pendingPosterRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, style, share?.code, share?.enabled, ensureTargetKey, brandTitle, brandIcon, siteBrand.title, siteBrand.logo, qrSrc, posterImage, posterBlur, posterDim, reloadKey]);

  const uploadPosterImage = async (file: File) => {
    if (!share || share.enabled === false) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      showToast('仅支持 JPG / PNG / WebP 图片', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast('图片不能超过 8MB', 'error');
      return;
    }
    setUploadingBg(true);
    try {
      const form = new FormData();
      form.append('image', file);
      const res = await axios.post(`${getApiUrl()}/share/${share.code}/poster/image`, form);
      const nextPoster = { ...DEFAULT_POSTER_CONFIG, ...(res.data.poster || {}) } as SharePosterConfig;
      setShare(prev => prev ? { ...prev, poster: nextPoster } : prev);
      setPosterImage(nextPoster.image);
      showToast('底图已更新', 'success');
    } catch (err) {
      showToast(axios.isAxiosError(err) ? err.response?.data?.message || '底图上传失败' : '底图上传失败', 'error');
    } finally {
      setUploadingBg(false);
    }
  };

  const removePosterImage = async () => {
    if (!share || !posterImage) return;
    setUploadingBg(true);
    try {
      const res = await axios.delete(`${getApiUrl()}/share/${share.code}/poster/image`);
      const nextPoster = { ...DEFAULT_POSTER_CONFIG, ...(res.data.poster || {}) } as SharePosterConfig;
      setShare(prev => prev ? { ...prev, poster: nextPoster } : prev);
      setPosterImage('');
      showToast('已移除底图', 'success');
    } catch (err) {
      showToast(axios.isAxiosError(err) ? err.response?.data?.message || '移除失败' : '移除失败', 'error');
    } finally {
      setUploadingBg(false);
    }
  };

  const handlePosterFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void uploadPosterImage(file);
  };

  const copyLink = async () => {
    if (!linkUrl || share?.enabled === false) return;
    const ok = await copyText(linkUrl);
    if (!ok) { showToast('复制失败，请长按链接手动复制', 'error'); return; }
    setCopied(true);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    void markShare('link');
    showToast('分享链接已复制', 'success');
  };

  const saveQr = async () => {
    if (!share || qrSaving) return;
    setQrSaving(true);
    try {
      const res = await fetch(qrSrc);
      if (!res.ok) throw new Error('bad status');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `share-${share.code}-qrcode.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      void markShare('qr');
      showToast('二维码已保存', 'success');
    } catch (error) {
      showToast('保存失败，请长按二维码图片保存', 'error');
    } finally {
      setQrSaving(false);
    }
  };

  const savePoster = async () => {
    if (pendingPosterRef.current) {
      try { await pendingPosterRef.current; } catch (error) { /* 生成失败下面会走错误提示 */ }
    }
    const current = posterRef.current || poster;
    if (!current || !share) return;
    const safeName = title.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 24) || 'share';
    const anchor = document.createElement('a');
    anchor.href = current.url;
    anchor.download = `${safeName}-${style}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    void markShare('poster');
    showToast('海报已保存到本地', 'success');
  };

  const systemShare = async () => {
    if (!share?.enabled) return;
    const text = kind === 'app'
      ? `推荐一个应用：${title}${target?.app?.category ? `（${target.app.category}）` : ''}`
      : `${title} · 发现好应用`;
    try {
      if (tab === 'poster' && poster) {
        const file = new File([poster.blob], `share-${share.code}.png`, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], title, text });
          void markShare('system');
          return;
        }
      }
      await navigator.share({ title, text, url: linkUrl });
      void markShare('system');
    } catch (error) {
      // 用户取消系统分享时不提示
    }
  };

  // 只有还没有可用海报或生成失败才禁用；刷新海报期间按钮样式、文案保持不变，避免闪烁
  const posterDisabled = !poster || posterError !== '';

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[200] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={`分享 ${title}`}
            initial={{ y: 44, opacity: 0, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 34, opacity: 0, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={event => event.stopPropagation()}
            className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl transition-[max-width] duration-300 ease-out dark:bg-gray-800 sm:rounded-[28px] ${tab === 'poster' && share ? 'max-w-[700px]' : 'max-w-[520px]'}`}
          >
            {/* 头部 */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gray-100 px-5 py-4 dark:border-gray-700">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
                  <Share2 className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold text-gray-900 dark:text-white sm:text-lg">分享「{title}」</h2>
                  <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">链接和二维码永久有效，可随时在后台关闭</p>
                </div>
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08, rotate: 90 }}
                whileTap={{ scale: 0.9 }}
                onClick={onClose}
                aria-label="关闭分享"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
              >
                <X className="h-5 w-5" />
              </motion.button>
            </div>

            {/* 主体 */}
            {loading ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-6 text-center">
                <span className="relative grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </span>
                <p className="text-sm text-gray-500 dark:text-gray-400">正在生成专属分享…</p>
                <div className="mt-2 w-full max-w-xs space-y-2.5">
                  <div className="h-11 animate-pulse rounded-2xl bg-gray-100 dark:bg-gray-700" />
                  <div className="mx-auto h-44 w-44 animate-pulse rounded-3xl bg-gray-100 dark:bg-gray-700" />
                </div>
              </div>
            ) : loadError ? (
              <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 p-6 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-500 dark:bg-rose-500/10">
                  <AlertCircle className="h-7 w-7" />
                </span>
                <p className="text-sm font-medium text-gray-700 dark:text-gray-200">{loadError}</p>
                <motion.button whileTap={{ scale: 0.95 }} onClick={() => setReloadKey(key => key + 1)} className="primary-button mt-1">
                  <RefreshCw className="h-4 w-4" /> 重试
                </motion.button>
              </div>
            ) : share && !share.enabled ? (
              <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 p-6 text-center">
                <motion.span
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="relative grid h-16 w-16 place-items-center rounded-2xl bg-amber-50 text-amber-500 dark:bg-amber-500/10"
                >
                  <span className="anim-ripple-soft absolute inset-0 rounded-2xl border-2 border-amber-300/60" />
                  <AlertCircle className="relative h-8 w-8" />
                </motion.span>
                <p className="text-base font-bold text-gray-800 dark:text-gray-100">该分享已被关闭</p>
                <p className="max-w-xs text-xs leading-relaxed text-gray-500 dark:text-gray-400">管理员已取消这个应用的分享入口。你可以直接访问应用页面，或联系站点管理员重新开启。</p>
                {kind === 'app' && target?.app && (
                  <motion.button whileTap={{ scale: 0.96 }} onClick={onClose} className="mt-1 rounded-xl bg-primary/10 px-4 py-2 text-sm font-semibold text-primary">
                    直接查看应用
                  </motion.button>
                )}
              </div>
            ) : share ? (
              <>
                {/* 切换页签 */}
                <div className="shrink-0 px-5 pt-4">
                  <div className="relative flex rounded-2xl bg-gray-100 p-1 dark:bg-gray-700/70" role="tablist" aria-label="分享方式">
                    {([
                      { key: 'link' as ShareTab, label: '链接 / 二维码', icon: Link2 },
                      { key: 'poster' as ShareTab, label: '海报图片', icon: ImageIcon },
                    ]).map(item => {
                      const Icon = item.icon;
                      const active = tab === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setTab(item.key)}
                          className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-medium transition-colors ${active ? 'text-primary' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'}`}
                        >
                          {active && (
                            <motion.span
                              layoutId="share-tab-pill"
                              className="absolute inset-0 rounded-xl bg-white shadow-sm dark:bg-gray-600"
                              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            />
                          )}
                          <Icon className="relative h-4 w-4" />
                          <span className="relative">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-5">
                  <AnimatePresence mode="wait" initial={false}>
                    {tab === 'link' ? (
                      <motion.div
                        key="link-tab"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        transition={{ duration: 0.18, ease: 'easeOut' }}
                        className="space-y-4"
                      >
                        {/* 链接 */}
                        <div>
                          <p className="mb-2 text-xs font-semibold text-gray-500 dark:text-gray-400">专属分享链接（永久有效）</p>
                          <div className="flex items-center gap-2 rounded-2xl border border-gray-200 bg-gray-50/80 p-2 pl-3.5 dark:border-gray-600 dark:bg-gray-900/40">
                            <Link2 className="h-4 w-4 shrink-0 text-gray-400" />
                            <input
                              readOnly
                              value={linkUrl}
                              aria-label="分享链接"
                              onFocus={event => event.currentTarget.select()}
                              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-gray-700 outline-none dark:text-gray-200"
                            />
                            <motion.button
                              type="button"
                              whileTap={{ scale: 0.95 }}
                              onClick={() => { void copyLink(); }}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-primary/30 transition-colors hover:bg-primary/90"
                            >
                              <AnimatePresence mode="wait" initial={false}>
                                {copied ? (
                                  <motion.span key="ok" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} className="inline-flex items-center gap-1">
                                    <Check className="h-3.5 w-3.5" strokeWidth={3} /> 已复制
                                  </motion.span>
                                ) : (
                                  <motion.span key="copy" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} className="inline-flex items-center gap-1">
                                    <Copy className="h-3.5 w-3.5" /> 复制
                                  </motion.span>
                                )}
                              </AnimatePresence>
                            </motion.button>
                          </div>
                        </div>

                        {/* 二维码 */}
                        <div className="relative overflow-hidden rounded-2xl border border-gray-100 bg-gradient-to-b from-gray-50 to-white px-4 pb-4 pt-5 text-center dark:border-gray-700 dark:from-gray-900/40 dark:to-gray-800">
                          <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-primary/10 blur-2xl" />
                          <p className="relative text-xs font-semibold text-gray-500 dark:text-gray-400">扫一扫，直接打开{kind === 'app' ? '应用详情' : '站点主页'}</p>
                          <motion.div
                            initial={{ scale: 0.9, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                            className="relative mx-auto mt-3 w-fit rounded-[22px] border border-gray-100 bg-white p-2.5 shadow-[0_14px_34px_-20px_rgba(15,23,42,0.45)] dark:border-gray-600"
                          >
                            <img src={qrSrc} alt="分享二维码" className="h-40 w-40 rounded-xl object-contain sm:h-44 sm:w-44" draggable={false} />
                          </motion.div>
                          <p className="relative mt-3 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
                            扫码访问会计入「扫码访问」统计；在后台关闭分享后，链接与二维码立即失效。
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <motion.button
                            type="button"
                            whileHover={{ y: -1 }}
                            whileTap={{ scale: 0.96 }}
                            onClick={() => { void saveQr(); }}
                            disabled={qrSaving}
                            className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-60 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                          >
                            {qrSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
                            保存二维码
                          </motion.button>
                          {canSystemShare ? (
                            <motion.button
                              type="button"
                              whileHover={{ y: -1 }}
                              whileTap={{ scale: 0.96 }}
                              onClick={() => { void systemShare(); }}
                              className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-primary/10 px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/15"
                            >
                              <Share2 className="h-4 w-4" /> 系统分享
                            </motion.button>
                          ) : (
                            <motion.button
                              type="button"
                              whileHover={{ y: -1 }}
                              whileTap={{ scale: 0.96 }}
                              onClick={() => { void copyLink(); }}
                              className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-primary/10 px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/15"
                            >
                              <Copy className="h-4 w-4" /> 复制链接
                            </motion.button>
                          )}
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="poster-tab"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        transition={{ duration: 0.18, ease: 'easeOut' }}
                        className="space-y-4"
                      >
                        <div className="grid gap-4 sm:grid-cols-[236px_minmax(0,1fr)] sm:items-start">
                          {/* 海报预览：手机端按正常文档流排列，桌面端左栏吸顶 */}
                          <div className="relative sm:sticky sm:top-0 sm:z-10">
                            <div className="relative mx-auto w-[228px] overflow-hidden rounded-[22px] border border-gray-100 bg-gray-100 shadow-[0_18px_40px_-22px_rgba(15,23,42,0.5)] dark:border-gray-700 dark:bg-gray-900 sm:w-full">
                              <div className="aspect-[3/4] w-full">
                                <AnimatePresence mode="wait" initial={false}>
                                  {poster && !posterError ? (
                                    <motion.img
                                      key="poster-preview"
                                      src={poster.url}
                                      alt="分享海报预览"
                                      initial={{ opacity: 0, scale: 1.02 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      exit={{ opacity: 0 }}
                                      transition={{ duration: 0.2 }}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <motion.div key="ph" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex h-full flex-col items-center justify-center gap-2 text-gray-400">
                                      {posterError ? <AlertCircle className="h-7 w-7 text-rose-400" /> : <Loader2 className="h-6 w-6 animate-spin" />}
                                      <span className="text-xs">{posterError || '正在排版…'}</span>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </div>
                              <AnimatePresence>
                                {posterLoading && poster && showPosterBusy && !posterError && (
                                  <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    className="absolute inset-0 grid place-items-center bg-white/35 backdrop-blur-[1px] dark:bg-gray-900/35"
                                  >
                                    <span className="flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-xs font-medium text-gray-600 shadow dark:bg-gray-800/90 dark:text-gray-200">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> 生成中…
                                    </span>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                              {posterError && (
                                <button
                                  type="button"
                                  onClick={() => setReloadKey(key => key + 1)}
                                  className="absolute inset-0 grid place-items-center bg-white/70 text-sm font-semibold text-primary dark:bg-gray-900/70"
                                >
                                  <span className="inline-flex items-center gap-1.5"><RefreshCw className="h-4 w-4" /> 重新生成</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="min-w-0 space-y-4">
                            {/* 样式选择 */}
                            <div>
                              <p className="mb-2 text-xs font-semibold text-gray-500 dark:text-gray-400">海报样式</p>
                              <div className="grid grid-cols-3 gap-2">
                                {POSTER_STYLES.map(item => {
                                  const active = style === item.key;
                                  return (
                                    <motion.button
                                      key={item.key}
                                      type="button"
                                      whileTap={{ scale: 0.96 }}
                                      onClick={() => setStyle(item.key)}
                                      aria-pressed={active}
                                      className={`relative overflow-hidden rounded-2xl border-2 p-2 text-left transition-colors ${active ? 'border-primary bg-primary/5' : 'border-gray-200 hover:border-primary/30 dark:border-gray-600'}`}
                                    >
                                      <span className="relative block h-12 w-full overflow-hidden rounded-lg border border-black/5" style={{ background: item.preview }}>
                                        {item.key === 'magazine' && <span className="absolute inset-x-0 bottom-0 h-[42%] bg-[#f1ece2]" />}
                                        <span className={`absolute left-1.5 top-1.5 h-1 w-5 rounded-sm ${item.key === 'card' ? 'bg-black/70' : 'bg-white/85'}`} />
                                        <span className={`absolute left-1.5 top-3.5 h-1 w-8 rounded-sm ${item.key === 'card' ? 'bg-black/25' : 'bg-white/35'}`} />
                                        {item.key === 'magazine' && <span className="absolute bottom-2 left-1.5 h-1.5 w-6 bg-black/55" />}
                                        <span className={`absolute bottom-1.5 right-1.5 h-4 w-4 ${item.key === 'card' ? 'border border-black/25 bg-white' : item.key === 'dark' ? 'bg-white' : 'border border-black/70 bg-white'}`} />
                                      </span>
                                      <span className="mt-1.5 block text-xs font-semibold text-gray-800 dark:text-gray-100">{item.label}</span>
                                      <span className="block text-[10px] text-gray-400 dark:text-gray-500">{item.hint}</span>
                                      <AnimatePresence>
                                        {active && (
                                          <motion.span
                                            initial={{ scale: 0, opacity: 0 }}
                                            animate={{ scale: 1, opacity: 1 }}
                                            exit={{ scale: 0, opacity: 0 }}
                                            transition={{ type: 'spring', stiffness: 520, damping: 24 }}
                                            className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-primary text-white shadow"
                                          >
                                            <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
                                          </motion.span>
                                        )}
                                      </AnimatePresence>
                                    </motion.button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* 自定义底图 */}
                            <div className="rounded-2xl border border-gray-100 p-3.5 dark:border-gray-700">
                              <div className="flex items-center justify-between gap-2">
                                <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 dark:text-gray-300">
                                  <SlidersHorizontal className="h-3.5 w-3.5 text-primary" /> 自定义底图
                                </p>
                                <span className="shrink-0 text-[11px] text-gray-400 dark:text-gray-500">JPG / PNG / WebP · 8MB 内</span>
                              </div>
                              <input
                                ref={posterFileInput}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={handlePosterFileChange}
                              />
                              {posterImage ? (
                                <div className="mt-3 flex items-center gap-3">
                                  <img
                                    src={getAssetUrl(posterImage)}
                                    alt="自定义底图"
                                    className="h-14 w-11 shrink-0 rounded-lg border border-gray-100 object-cover dark:border-gray-700"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-xs font-semibold text-gray-700 dark:text-gray-200">已上传自定义底图</p>
                                    <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">会按当前样式叠在文字下面</p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <motion.button
                                      type="button"
                                      whileTap={{ scale: 0.95 }}
                                      disabled={uploadingBg}
                                      onClick={() => posterFileInput.current?.click()}
                                      className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50 dark:border-gray-600 dark:text-gray-300"
                                    >
                                      {uploadingBg ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '更换'}
                                    </motion.button>
                                    <motion.button
                                      type="button"
                                      whileTap={{ scale: 0.95 }}
                                      disabled={uploadingBg}
                                      onClick={() => { void removePosterImage(); }}
                                      className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" /> 移除
                                    </motion.button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={uploadingBg}
                                  onClick={() => posterFileInput.current?.click()}
                                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-gray-200 bg-gray-50/70 px-3 py-3 text-xs font-medium text-gray-500 transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900/30 dark:text-gray-400"
                                >
                                  {uploadingBg ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                                  {uploadingBg ? '正在上传底图…' : '上传一张图片做海报底图'}
                                </button>
                              )}
                              {posterImage && (
                                <div className="mt-3 space-y-2.5">
                                  <label className="block">
                                    <span className="flex items-center justify-between text-[11px] font-medium text-gray-500 dark:text-gray-400">
                                      <span>虚化模糊</span>
                                      <span className="font-mono tabular-nums">{posterBlur}px</span>
                                    </span>
                                    <input
                                      type="range"
                                      min={0}
                                      max={30}
                                      step={1}
                                      value={posterBlur}
                                      onChange={event => setPosterBlur(Number(event.target.value))}
                                      aria-label="底图虚化程度"
                                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-primary"
                                      style={{ accentColor: 'rgb(var(--primary-500))' }}
                                    />
                                  </label>
                                  <label className="block">
                                    <span className="flex items-center justify-between text-[11px] font-medium text-gray-500 dark:text-gray-400">
                                      <span>遮罩浓度</span>
                                      <span className="font-mono tabular-nums">{posterDim}%</span>
                                    </span>
                                    <input
                                      type="range"
                                      min={0}
                                      max={90}
                                      step={5}
                                      value={posterDim}
                                      onChange={event => setPosterDim(Number(event.target.value))}
                                      aria-label="底图遮罩浓度"
                                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-primary"
                                      style={{ accentColor: 'rgb(var(--primary-500))' }}
                                    />
                                  </label>
                                  <p className="text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
                                    遮罩越高文字越清晰、底图越淡；虚化适合把照片当成柔和背景。
                                  </p>
                                </div>
                              )}
                            </div>

                            {/* 二维码 / 链接跳转位置：仅默认目标或站点主页 */}
                            <div className="rounded-2xl border border-gray-100 p-3.5 dark:border-gray-700">
                              <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 dark:text-gray-300">
                                <Link2 className="h-3.5 w-3.5 text-primary" /> 二维码 / 链接跳转位置
                              </p>
                              <div className="mt-2.5 flex flex-wrap gap-1.5">
                                {([
                                  { key: 'default' as const, label: kind === 'app' ? '默认：应用详情' : '默认：站点主页' },
                                  ...(kind === 'app' ? [{ key: 'site' as const, label: '站点主页' }] : []),
                                ]).map(item => {
                                  const active = item.key === 'site' ? jump === 'site' : jump !== 'site';
                                  return (
                                    <button
                                      key={item.key}
                                      type="button"
                                      onClick={() => setJump(item.key === 'site' ? 'site' : '')}
                                      aria-pressed={active}
                                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${active ? 'bg-primary text-white shadow-soft' : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'}`}
                                    >
                                      {item.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="mt-2 min-h-[36px] text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
                                当前跳转到：
                                <span className="font-medium text-gray-500 dark:text-gray-400">
                                  {jump === 'site' ? '站点主页' : kind === 'app' ? '当前应用详情' : '站点主页'}
                                </span>
                                ；复制链接、二维码和海报会一起生效。
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* 操作 */}
                        <div className="space-y-2.5">
                          <motion.button
                            type="button"
                            whileHover={!posterDisabled ? { y: -1 } : undefined}
                            whileTap={!posterDisabled ? { scale: 0.97 } : undefined}
                            disabled={posterDisabled}
                            onClick={() => { void savePoster(); }}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-primary/25 transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 disabled:shadow-none dark:disabled:bg-gray-700 dark:disabled:text-gray-400"
                          >
                            <Download className="h-4 w-4" />
                            保存海报图片
                          </motion.button>
                          <div className="grid grid-cols-2 gap-2.5">
                            <motion.button
                              type="button"
                              whileTap={{ scale: 0.96 }}
                              onClick={() => { void copyLink(); }}
                              className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:border-primary/40 hover:text-primary dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
                            >
                              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                              {copied ? '已复制链接' : '复制链接'}
                            </motion.button>
                            {canSystemShare ? (
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.96 }}
                                onClick={() => { void systemShare(); }}
                                disabled={posterDisabled}
                                className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-primary/10 px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/15 disabled:opacity-50"
                              >
                                <Smartphone className="h-4 w-4" /> 系统分享
                              </motion.button>
                            ) : (
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.96 }}
                                onClick={() => { void saveQr(); }}
                                className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-primary/10 px-3 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/15"
                              >
                                <QrCode className="h-4 w-4" /> 保存二维码
                              </motion.button>
                            )}
                          </div>
                          <p className="text-center text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
                            保存后可发到微信、QQ 或朋友圈；自定义底图与跳转位置会随该分享保存，后台可随时关闭分享。
                          </p>
                        </div>
                      </motion.div>

                    )}
                  </AnimatePresence>
                </div>
              </>
            ) : null}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default ShareDialog;
