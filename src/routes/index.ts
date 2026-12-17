import { Router } from 'express';
import { AiRoutes } from '../modules/ai/ai.route';
import { AdminBatchRoutes, BatchRoutes } from '../modules/batch/batch.route';
import { CropRoutes } from '../modules/crop/crop.route';
import { OrderRoutes } from '../modules/order/order.route';
import { AdminPaymentRoutes, PaymentRoutes } from '../modules/payment/payment.route';
import { StatsRoutes } from '../modules/stats/stats.route';
import { AdminUserRoutes, UserRoutes } from '../modules/user/user.route';

const router = Router();

// Each feature module owns its routes. They are all mounted under /api in app.ts.
const moduleRoutes = [
  { path: '/crops', route: CropRoutes },
  { path: '/batches', route: BatchRoutes },
  { path: '/orders', route: OrderRoutes },
  { path: '/payments', route: PaymentRoutes },
  { path: '/ai', route: AiRoutes },
  { path: '/users', route: UserRoutes },
  // Admin-only parts of the user, batch and payment modules
  { path: '/admin/users', route: AdminUserRoutes },
  { path: '/admin/batches', route: AdminBatchRoutes },
  { path: '/admin/payments', route: AdminPaymentRoutes },
  // /user/stats, /operator/stats and /admin/stats
  { path: '/', route: StatsRoutes },
];

moduleRoutes.forEach(({ path, route }) => router.use(path, route));

export default router;
