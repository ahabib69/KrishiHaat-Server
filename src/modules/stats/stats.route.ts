import { Router } from 'express';
import { verifyAdmin, verifyOperator, verifyToken } from '../../middlewares/auth';
import { StatsController } from './stats.controller';

// Mounted at /api, so the full paths are /api/operator/stats and /api/admin/stats
const router = Router();

router.get('/operator/stats', verifyToken, verifyOperator, StatsController.getOperatorStats);
router.get('/admin/stats', verifyToken, verifyAdmin, StatsController.getAdminStats);

export const StatsRoutes = router;
