import express, { Express, Router } from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env, resolveExpressTrustProxy } from './config/env';
import { isOriginAllowed } from './config/cors';
import { connectDatabase } from './database/db';
import { errorHandler } from './middleware/errorHandler';
import { enforceCsrfProtection } from './middleware/csrf';
import { rejectUnsafeMongoKeysMiddleware } from './utils/querySecurity';
import { sanitizeLoggedPath } from './services/securityMonitor';

import authRouter from './modules/auth/auth.routes';
import businessRouter from './modules/business/business.routes';
import customerRouter from './modules/customer/customer.routes';
import productRouter from './modules/product/product.routes';
import assetRouter from './modules/asset/asset.routes';
import invoiceRouter from './modules/invoice/invoice.routes';
import gstInvoiceRouter from './modules/gst-invoice/gst-invoice.routes';
import gstAnalyticsRouter from './modules/gst-analytics/gst-analytics.routes';
import paymentAccountRouter from './modules/payment-account/payment-account.routes';
import dashboardRouter from './modules/dashboard/dashboard.routes';
import analyticsRouter from './modules/analytics/analytics.routes';
import publicInvoiceRouter from './modules/invoice/public.routes';
import uploadSessionRouter from './modules/upload-session/upload-session.routes';
import amcRouter from './modules/amc/amc.routes';
import purchaseRouter from './modules/purchase/purchase.routes';
import vendorRouter from './modules/purchase/vendor.routes';
import conditionRouter from './modules/condition/condition.routes';
import fileRouter from './modules/file/file.routes';
import securityRouter from './modules/security/security.routes';

const app: Express = express();
app.disable('x-powered-by');
app.set('trust proxy', resolveExpressTrustProxy(env.TRUST_PROXY_HOPS));

// Auto-connect to database on incoming requests if disconnected
app.use((_req, _res, next) => {
  if (mongoose.connection.readyState === 0) {
    connectDatabase().catch((err) => {
      console.error('⚠️ On-demand MongoDB connection error:', err.message);
    });
  }
  next();
});

// Security Middlewares & Headers Configuration
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, or server-to-server)
      if (!origin) return callback(null, true);

      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        console.warn(`⚠️ CORS blocked request from untrusted origin: ${origin}`);
        callback(null, false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'Idempotency-Key',
      'idempotency-key',
      'x-business-id',
      'X-Business-Id',
      'x-request-id',
      'X-Request-Id',
      'x-scan-operation-id',
      'X-Scan-Operation-Id',
      'x-correlation-id',
      'X-Correlation-Id',
    ],
    exposedHeaders: ['Content-Disposition'],
    maxAge: 86400,
  })
);

// Standard HTTP security response headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Content-Security-Policy', "default-src 'self'");
  if (env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Body parsers with payload restrictions (max 10MB)
app.use(cookieParser());
app.use(enforceCsrfProtection);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(rejectUnsafeMongoKeysMiddleware);

// Dev / Access HTTP Logger (sanitized against public share, mobile QR, and reset tokens)
morgan.token('safe-url', (req: express.Request) => sanitizeLoggedPath(req.originalUrl || req.url));
if (env.NODE_ENV !== 'test') {
  app.use(morgan(':method :safe-url :status :res[content-length] - :response-time ms'));
}

// ----------------------------------------------------
// Health Endpoints
// ----------------------------------------------------
const healthHandler = async (_req: express.Request, res: express.Response) => {
  const dbStatus = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      database: dbStatus,
      timestamp: new Date().toISOString(),
    },
  });
};

app.get('/api/health', healthHandler);
app.get('/api/backend/api/health', healthHandler);
app.get('/api/backend/health', healthHandler);
app.get('/health', healthHandler);

// ----------------------------------------------------
// Modular Routing Architecture Foundation
// ----------------------------------------------------
const apiRouter = Router();

// Mount modules
apiRouter.use('/auth', authRouter);
apiRouter.use('/business', businessRouter);
apiRouter.use('/customers', customerRouter);
apiRouter.use('/products', productRouter);
apiRouter.use('/assets', assetRouter);
apiRouter.use('/invoices', invoiceRouter);
apiRouter.use('/gst-invoices', gstInvoiceRouter);
apiRouter.use('/gst-analytics', gstAnalyticsRouter);
apiRouter.use('/payment-accounts', paymentAccountRouter);
apiRouter.use('/upload-sessions', uploadSessionRouter);
apiRouter.use('/dashboard', dashboardRouter);
apiRouter.use('/analytics', analyticsRouter);
apiRouter.use('/public/invoices', publicInvoiceRouter);
apiRouter.use('/amc', amcRouter);
apiRouter.use('/purchases', purchaseRouter);
apiRouter.use('/vendors', vendorRouter);
apiRouter.use('/conditions', conditionRouter);
apiRouter.use('/files', fileRouter);
apiRouter.use('/security', securityRouter);

// Support direct /api, same-domain proxy /api/backend/api, and /api/backend
app.use('/api', apiRouter);
app.use('/api/backend/api', apiRouter);
app.use('/api/backend', apiRouter);

// ----------------------------------------------------
// Catch-All 404 Route handler
// ----------------------------------------------------
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `The endpoint ${req.method} ${req.path} does not exist on this server.`,
      details: {},
    },
  });
});

// ----------------------------------------------------
// Global Central Error Handler Middleware
// ----------------------------------------------------
app.use(errorHandler);

export default app;
