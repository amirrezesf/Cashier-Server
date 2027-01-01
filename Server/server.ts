import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config, ensureDirectories } from './server/config.ts';
import { closeAllStoreDbs, closeDb } from './server/db/index.ts';
import { closeCentralDb, getCentralDb } from './server/db/central.ts';
import { attachOptionalOwner, attachOptionalUser, verifyCsrf } from './server/middleware/auth.ts';
import { errorHandler } from './server/middleware/errorHandler.ts';
import { centralService } from './server/services/central.service.ts';
import { centralAdminRouter, publicStoresRouter, syncBackupRouter, v1LicensingRouter } from './server/routes/central.routes.ts';
import { authRouter } from './server/routes/auth.routes.ts';
import { featuresRouter } from './server/routes/features.routes.ts';
import { requireFeature } from './server/middleware/features.ts';
import { auditRouter } from './server/routes/audit.routes.ts';
import { categoriesRouter } from './server/routes/categories.routes.ts';
import { warehousesRouter } from './server/routes/warehouses.routes.ts';
import { productsRouter } from './server/routes/products.routes.ts';
import { inventoryRouter } from './server/routes/inventory.routes.ts';
import { serialsRouter } from './server/routes/serials.routes.ts';
import { stockCountsRouter } from './server/routes/stockCounts.routes.ts';
import { importExportRouter } from './server/routes/importExport.routes.ts';
import { dashboardRouter } from './server/routes/dashboard.routes.ts';
import { partiesRouter } from './server/routes/parties.routes.ts';
import { treasuryRouter } from './server/routes/treasury.routes.ts';
import { checksRouter } from './server/routes/checks.routes.ts';
import { installmentsRouter } from './server/routes/installments.routes.ts';
import { remindersRouter } from './server/routes/reminders.routes.ts';
import { accountingRouter } from './server/routes/accounting.routes.ts';
import { reportsRouter } from './server/routes/reports.routes.ts';
import { AppError } from './server/utils/errors.ts';

async function start() {
  ensureDirectories();
  getCentralDb(); // Initialize central registry DB, owner account, and sample stores

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));
  app.use(cookieParser());

  // Security headers (allow AI Studio iframe embedding; no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Safe uploaded image serving with strict path confinement
  app.get('/api/uploads/:filename', (req, res) => {
    const base = path.basename(req.params.filename || '');
    if (!base || base !== req.params.filename) {
      res.status(400).json({ error: 'نام فایل نامعتبر است.' });
      return;
    }
    const resolved = path.resolve(config.uploadsDir, base);
    if (!resolved.startsWith(config.uploadsDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'تصویر یافت نشد.' });
      return;
    }
    res.sendFile(resolved);
  });

  // CSRF check for all mutating /api requests (sync endpoint uses API key auth)
  app.use('/api', verifyCsrf);

  // Machine-to-machine backup sync from local store PCs
  app.use('/api/sync', syncBackupRouter);

  // Public store info lookup for /login/:slug
  app.use('/api/stores/public', publicStoresRouter);

  // V1 licensing / device registration API used by local store app
  // (machine-to-machine, not owner-admin — mounted directly, outside /api CSRF scope)
  app.use('/v1', v1LicensingRouter);

  // Central Server Owner API (strictly isolated with central_owner_session cookie)
  app.use('/api/admin', attachOptionalOwner, centralAdminRouter);

  // Central server does NOT allow initial setup page or un-scoped store login
  app.post('/api/auth/setup', (_req, _res, next) => {
    next(new AppError('صفحه راه‌اندازی اولیه در سرور مرکزی غیرفعال است.', 403, 'SETUP_DISABLED'));
  });
  app.post('/api/auth/login', (_req, _res, next) => {
    next(new AppError('برای ورود به پنل فروشگاه از لینک اختصاصی فروشگاه (/login/...) استفاده کنید.', 403, 'USE_STORE_LOGIN'));
  });

  // Store-scoped authentication & isolated DB routing via AsyncLocalStorage
  app.use('/api', attachOptionalUser);

  // Store auth endpoints (status, logout, me, /store/:slug/login)
  app.use('/api/auth', authRouter);

  // Allowed store portal modules ONLY:
  // 1) کالاها (/products, /categories, /excel)
  // 2) انبار و موجودی (/warehouses, /movements, /serials, /stock-counts)
  // 3) پول و چک (/treasury, /checks, /installments, /reminders)
  // 4) گزارش‌ها (/reports, /accounting, /audit, /dashboard/summary)
  // Plus read-only party lookup for EntitySearchSelect inside treasury/checks/installments
  app.use('/api/features', featuresRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/categories', categoriesRouter);
  app.use('/api/warehouses', warehousesRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/movements', inventoryRouter);
  app.use('/api/serials', requireFeature('serials'), serialsRouter);
  app.use('/api/stock-counts', requireFeature('stockCounts'), stockCountsRouter);
  app.use('/api/excel', importExportRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/parties', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next(new AppError('تغییر اطلاعات مشتریان در نسخه سرور مرکزی فعال نیست.', 403, 'MODULE_RESTRICTED'));
      return;
    }
    partiesRouter(req, res, next);
  });
  app.use('/api/treasury', treasuryRouter);
  app.use('/api/checks', requireFeature('checks'), checksRouter);
  app.use('/api/installments', requireFeature('installments'), installmentsRouter);
  app.use('/api/reminders', remindersRouter);
  app.use('/api/accounting', requireFeature('accounting'), accountingRouter);
  app.use('/api/reports', reportsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسیر درخواستی در سرور مرکزی یافت نشد یا برای فروشگاه مجاز نیست.' });
  });

  app.use(errorHandler);

  // Vite dev middleware in development, static built files in production
  const hasVite =
    fs.existsSync(path.resolve(process.cwd(), 'node_modules/vite')) ||
    fs.existsSync(path.resolve(process.cwd(), '../node_modules/vite'));
  const isProd = process.env.NODE_ENV === 'production' || !hasVite;
  if (!isProd && fs.existsSync(path.resolve(process.cwd(), 'vite.config.ts')) && !process.argv[1]?.includes('dist')) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    if (hmrDisabled) {
      // Vite 8 still emits WebSocket connection code inside /@vite/client even with hmr:false/ws:false.
      // Serve a lightweight shim that keeps dev CSS injection working with zero WebSocket traffic.
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
class ErrorOverlay extends HTMLElement {
  close() { this.parentNode?.removeChild(this); }
}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`);
      });
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ...(hmrDisabled ? { ws: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const distAssets = path.resolve(distDir, 'src/assets');
    if (fs.existsSync(distAssets)) {
      app.use('/src/assets', express.static(distAssets));
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  // Automatic daily backup scheduler for ALL registered stores
  const backupTimer = centralService.ensureDailyBackupsSchedule();

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`Central shop server running at http://localhost:${config.port}`);
  });

  const shutdown = () => {
    clearInterval(backupTimer);
    server.close(() => {
      closeAllStoreDbs();
      closeCentralDb();
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start central server:', err);
  process.exit(1);
});
