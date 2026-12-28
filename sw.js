/* 固盘助手 · Service Worker
 * 作用：首次联网打开时预缓存应用外壳与 3 个 CDN 库；之后断网也能打开、扫码、拍照、导入导出。
 * 发布新版本时请把 CACHE_VERSION 的末尾数字 +1，避免用户一直用到旧缓存。
 */
const CACHE_VERSION = 'gupan-v1.0.0-2';

// 应用外壳（相对 sw.js 所在目录，支持 GitHub Pages / Cloudflare Pages 子路径部署）
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

// 与 index.html 中 <script src> 保持完全一致
const CDN_ASSETS = [
  'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const all = CORE_ASSETS.concat(CDN_ASSETS);
    // 逐个缓存：任一资源失败不影响其他资源；CDN 使用 no-cors 以允许 opaque 响应入缓存
    await Promise.all(all.map(async url => {
      try {
        const isCross = /^https?:\/\//i.test(url) && !url.startsWith(self.location.origin);
        const req = new Request(url, { cache: 'reload', mode: isCross ? 'no-cors' : 'same-origin' });
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res.clone());
      } catch (err) {
        console.warn('[固盘助手] 预缓存失败：', url, err);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // 页面导航：网络优先（拿到新版本 HTML），断网时回退到缓存的应用外壳
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          cache.put('./index.html', fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch (e) {
        const cached = (await cache.match('./index.html')) || (await cache.match('./'));
        if (cached) return cached;
        return new Response(
          '<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;padding:32px;line-height:1.7"><h2>当前处于离线状态</h2><p>还没有缓存到应用页面。请先联网打开一次固盘助手，之后即可离线使用。</p></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }

  const sameOrigin = url.origin === self.location.origin;
  // 静态资源 / CDN 脚本：缓存优先，未命中再走网络并写入缓存
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(req, { ignoreSearch: sameOrigin });
    if (cached) {
      if (sameOrigin) {
        // 同源静态资源后台顺手更新缓存，不阻塞本次返回
        event.waitUntil(fetch(req).then(async res => {
          if (res && res.ok) await cache.put(req, res.clone());
        }).catch(() => {}));
      }
      return cached;
    }
    try {
      const res = await fetch(req);
      if (res && (res.ok || res.type === 'opaque')) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (e) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
