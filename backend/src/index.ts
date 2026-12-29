import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import workerRoutes from './routes/workers';
import correctionsRoutes from './routes/corrections';
import auditRoutes from './routes/audit';
import dashboardRoutes from './routes/dashboard';
import reportRoutes from './routes/report';
import advanceRoutes from './routes/advances';
import settingsRoutes from './routes/settings';
import deviceHealthRoutes from './routes/deviceHealth';
import shiftsRoutes from './routes/shifts';
import authRoutes, { stopLoginAttemptPruner } from './routes/auth';
import { authenticateToken, authorizeRoles, httpsEnforcementMiddleware } from './middleware/authMiddleware';
import signupRoutes from './routes/signup';
import { punchRoutes } from './modules/punches';
import { reviewRoutes } from './modules/review';
import { festivalRoutes } from './modules/festival';
import { leaveRoutes } from './modules/leave';
import { payslipRoutes, sharedPayslip } from './modules/payslips';
import { payItemRoutes } from './modules/payItems';
import { backupRoutes } from './modules/backup';
import { createServer } from 'http';
import { closeSocketServer, initSocket } from './socket';
import { initMaintenanceSchedulers, stopMaintenanceSchedulers } from './utils/maintenance';
import { rateLimitMiddleware } from './middleware/rateLimitMiddleware';
import { ensureKioskTokenSetting } from './utils/ensureKioskToken';
import { isAllowedOrigin } from './utils/allowedOrigins';
import { applyAdminPasswordResetFromEnv } from './utils/adminPasswordReset';
import { afterReplyDone } from './utils/afterReply';
import { getLogLevel, logger } from './utils/logger';
import { configureTrustProxy } from './utils/helpers';
import { sessionSecret } from './core/session';
import { resolveCompany } from './core/resolveCompany';
import { captureFailures, intake, owner, reportServerFault } from './owner/routes';
import { pilotIntake } from './owner/pilots';
import { firstCompany } from './core/registry';
import { originSecretReady, proxyAddress } from './utils/proxyAddress';
import { runAsCompany } from './core/tenant';
import { checkRowSecurity } from './db';

// Fail at startup, not on the first sign-in, when the signing secret is missing or short
sessionSecret();

const app = express();
configureTrustProxy(app);
const httpServer = createServer(app);
initSocket(httpServer);
const PORT = process.env.PORT || 3007;

// Global Middleware
// Who is asking comes first: every limit below counts by address
app.use(proxyAddress);
if (process.env.NODE_ENV === 'production' && !originSecretReady()) {
  logger.warn('ORIGIN_SECRET is not set (32 characters or more): visitors through the website may share one address in the rate limits');
}
app.use(rateLimitMiddleware);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
// Fault reports, pilot requests and the owner's dashboard need no company, so they come first
app.use(captureFailures);
app.use('/api/reports', intake);
app.use('/api/owner', owner);
app.use('/api/pilot', pilotIntake);
// A worker with a link has no sign-in; the link itself says which company
app.use('/api/payslips/shared', sharedPayslip);
// Everything after this runs against one company's database
app.use(resolveCompany);
app.use(httpsEnforcementMiddleware);

// Controlled request logging (never logs bodies, cookies, or Authorization)
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const pathOnly = (req.originalUrl || req.url || '').split('?')[0];
    const isHealth = pathOnly === '/api/health' || pathOnly === '/';
    const meta = {
      method: req.method,
      path: pathOnly,
      status: res.statusCode,
      durationMs: duration,
    };

    if (res.statusCode >= 500) {
      logger.error('request', meta);
      return;
    }
    if (res.statusCode >= 400) {
      logger.warn('request', meta);
      return;
    }
    // Keep health checks quiet at info in production; still visible at debug locally
    if (isHealth) {
      logger.debug('request', meta);
      return;
    }
    if (getLogLevel() === 'debug') logger.debug('request', meta);
    else logger.info('request', meta);
  });
  next();
});

// Production Security Middleware (OPT-2: helmet re-enabled, OPT-10: CORS restricted)
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));
// Gzip compression — reduces JSON responses by 60–80%, cuts memory for large payloads
// Threshold: only compress responses > 1 KB (skip tiny health-check pings)
app.use(compression({ threshold: 1024 }));
app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      logger.warn('cors blocked', { origin: origin || 'none' });
      callback(new Error('CORS: Origin not allowed'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/signup', signupRoutes);

// Workers route has individual auth checks inside, so Kiosk can access /faces
app.use('/api/workers', workerRoutes);
app.use('/api/attendance', punchRoutes);
app.use('/api/device-health', deviceHealthRoutes);
app.use('/api/corrections', authenticateToken, correctionsRoutes);
app.use('/api/audit', authenticateToken, auditRoutes);
app.use('/api/dashboard', authenticateToken, dashboardRoutes);
app.use('/api/report', authenticateToken, reportRoutes);
app.use('/api/settings', settingsRoutes); // Permission checks are now inside the router
app.use('/api/shifts', authenticateToken, shiftsRoutes);
app.use('/api/advances', authenticateToken, authorizeRoles('admin', 'supervisor'), advanceRoutes);
app.use('/api/review', authenticateToken, authorizeRoles('admin', 'supervisor'), reviewRoutes);
app.use('/api/festival', authenticateToken, festivalRoutes);
app.use('/api/leave', authenticateToken, authorizeRoles('admin', 'supervisor'), leaveRoutes);
app.use('/api/payslips', authenticateToken, payslipRoutes);
app.use('/api/pay-items', authenticateToken, payItemRoutes);
app.use('/api/backup', authenticateToken, backupRoutes);

// Root — browsers often probe http://LAPTOP_IP:3007/ before /api/health
app.get('/', (_req, res) => {
  res.json({
    service: 'FAMS Backend',
    status: 'ok',
    health: '/api/health',
    api: '/api',
    timestamp: new Date().toISOString(),
  });
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Global Error Handler — MUST be last middleware
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error('unhandled error', { message: err?.message || 'Unknown error', code: err?.code });

  // Don't expose internal error messages to client in production
  const message = process.env.NODE_ENV === 'production'
    ? 'An internal server error occurred'
    : err.message || 'Unknown error';

  res.status(err.status || 500).json({
    error: message,
    code: err.code || 'INTERNAL_ERROR'
  });
});

let shuttingDown = false;

async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutdown started', { signal });

  stopMaintenanceSchedulers();
  stopLoginAttemptPruner();

  try {
    await closeSocketServer();
  } catch (err: any) {
    logger.warn('socket close failed', { message: err?.message });
  }

  await new Promise<void>((resolve) => {
    if (!httpServer.listening) {
      resolve();
      return;
    }
    httpServer.close((err) => {
      if (err) logger.warn('http close failed', { message: err.message });
      resolve();
    });
  });

  // Photos and audit entries of the last punches
  await afterReplyDone();

  logger.info('shutdown complete', { signal });
  process.exit(0);
}

// One server serves every company: a missed error in one request must not stop it
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled rejection', { message: (reason as Error)?.message });
  reportServerFault((reason as Error)?.message || 'Unhandled rejection', (reason as Error)?.stack);
});

process.on('SIGTERM', () => {
  void gracefulShutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void gracefulShutdown('SIGINT');
});

// Refuses to start with several companies if the database user could see them all
checkRowSecurity().then(
  () => httpServer.listen(Number(PORT), '0.0.0.0', onListening),
  (err: Error) => {
    logger.error('startup refused', { message: err.message });
    process.exit(1);
  },
);

async function onListening() {
  logger.info('backend listening', {
    port: Number(PORT),
    apiBase: `http://localhost:${PORT}/api`,
    logLevel: getLogLevel(),
  });
  // Both are set up from environment variables, which belong to the first company
  const forFirstCompany = async (name: string, job: () => Promise<unknown>) => {
    try {
      const company = await firstCompany();
      if (company?.status === 'active') await runAsCompany(company, async () => await job());
    } catch (err) {
      logger.error(`${name} failed`, { message: (err as Error)?.message });
    }
  };
  await forFirstCompany('kiosk token ensure', ensureKioskTokenSetting);
  await forFirstCompany('admin password reset', applyAdminPasswordResetFromEnv);
  initMaintenanceSchedulers();
}

export default app;
