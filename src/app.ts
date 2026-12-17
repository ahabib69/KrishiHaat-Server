import { toNodeHandler } from 'better-auth/node';
import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import config from './config';
import { auth } from './config/auth';
import globalErrorHandler from './middlewares/globalErrorHandler';
import notFound from './middlewares/notFound';
import router from './routes';

const app: Application = express();

// Makes req.ip the visitor's address instead of the address of the proxy in front of us
app.set('trust proxy', config.trustProxyHops);

// Standard security headers on every answer (no content sniffing, no framing, https only once it
// was used) and no "X-Powered-By: Express" header
app.use(helmet());

// Only the KrishiHaat frontend is allowed to call this API from a browser
app.use(cors({ origin: config.clientUrls, credentials: true }));

// BetterAuth handles every /api/auth/* request (sign-up, sign-in, sign-out, session, Google callback).
// It reads the request body by itself, so it must be mounted before express.json().
app.all(
  '/api/auth/{*any}',
  (req, _res, next) => {
    // BetterAuth limits login attempts per IP. We hand it the IP that Express worked out,
    // overwriting anything the browser may have put in this header.
    req.headers['x-client-ip'] = req.ip;
    next();
  },
  toNodeHandler(auth),
);

app.use(express.json());

app.get('/', (_req: Request, res: Response) => {
  res.json({ success: true, message: 'KrishiHaat API is running' });
});

app.get('/api/health', (_req: Request, res: Response) => {
  const isDbConnected = mongoose.connection.readyState === 1;

  res.status(isDbConnected ? 200 : 503).json({
    success: isDbConnected,
    message: isDbConnected ? 'Server and database are healthy' : 'Database is not connected',
    data: {
      database: isDbConnected ? 'connected' : 'disconnected',
      environment: config.nodeEnv,
    },
  });
});

app.use('/api', router);

app.use(notFound);
app.use(globalErrorHandler);

export default app;
