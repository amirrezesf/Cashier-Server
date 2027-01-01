import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config, ensureDirectories } from './server/config.ts';
import { closeDb, getDb } from './server/db/index.ts';
import { attachOptionalUser, verifyCsrf } from './server/middleware/auth.ts';
import { errorHandler } from './server/middleware/errorHandler.ts';
import { backupService } from './server/services/backup.service.ts';
import { backupUploadService } from './server/services/backupUpload.service.ts';
import { eventSyncService } from './server/services/eventSync.service.ts';
import { syncService } from './server/services/sync.service.ts';
import { authRouter } from './server/routes/auth.routes.ts';
import { usersRouter } from './server/routes/users.routes.ts';
import { settingsRouter } from './server/routes/settings.routes.ts';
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
import { backupRouter } from './server/routes/backup.routes.ts';
import { dashboardRouter } from './server/routes/dashboard.routes.ts';
import { partiesRouter } from './server/routes/parties.routes.ts';
import { invoicesRouter } from './server/routes/invoices.routes.ts';
import { deliveriesRouter } from './server/routes/deliveries.routes.ts';
import { heldCartsRouter } from './server/routes/heldCarts.routes.ts';
import { treasuryRouter } from './server/routes/treasury.routes.ts';
import { checksRouter } from './server/routes/checks.routes.ts';
import { installmentsRouter } from './server/routes/installments.routes.ts';
import { remindersRouter } from './server/routes/reminders.routes.ts';
import { accountingRouter } from './server/routes/accounting.routes.ts';
import { reportsRouter } from './server/routes/reports.routes.ts';
import { syncRouter } from './server/routes/sync.routes.ts';
import { registrationRouter } from './server/routes/registration.routes.ts';

async function start() {
  ensureDirectories();
  getDb(); // Initialize SQLite schema, WAL mode, foreign keys, default warehouses & settings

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

  // Attach user session & enforce CSRF checks for mutating /api requests
  app.use('/api', attachOptionalUser);
  app.use('/api', verifyCsrf);

  // REST API routes
  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/features', featuresRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/categories', categoriesRouter);
  app.use('/api/warehouses', warehousesRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/movements', inventoryRouter);
  app.use('/api/serials', requireFeature('serials'), serialsRouter);
  app.use('/api/stock-counts', requireFeature('stockCounts'), stockCountsRouter);
  app.use('/api/excel', importExportRouter);
  app.use('/api/backups', backupRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/parties', partiesRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/deliveries', requireFeature('delivery'), deliveriesRouter);
  app.use('/api/held-carts', heldCartsRouter);
  app.use('/api/treasury', treasuryRouter);
  app.use('/api/checks', requireFeature('checks'), checksRouter);
  app.use('/api/installments', requireFeature('installments'), installmentsRouter);
  app.use('/api/reminders', remindersRouter);
  app.use('/api/accounting', requireFeature('accounting'), accountingRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/sync', syncRouter);
  app.use('/api/registration', registrationRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسیر درخواستی در سرور یافت نشد.' });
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

  // Automatic daily backup scheduler (retains last 14 daily backups)
  const backupTimer = backupService.ensureDailyBackupSchedule();
  // Durable SQLite-backed backup upload worker (no Redis/Celery needed)
  const backupUploadTimer = backupUploadService.startWorker();
  // Automatic near-live two-way event sync worker (warehouses, movements, products, categories)
  const eventSyncTimer = eventSyncService.startWorker();
  // Automatic background sync worker (isolated from core local shop operations)
  const syncTimer = syncService.startWorker();

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`Shop inventory server running at http://localhost:${config.port}`);
  });

  const shutdown = () => {
    clearInterval(backupTimer);
    if (backupUploadTimer) clearInterval(backupUploadTimer);
    if (eventSyncTimer) clearInterval(eventSyncTimer);
    if (syncTimer) clearInterval(syncTimer);
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
