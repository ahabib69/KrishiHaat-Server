import { Router } from 'express';
import { verifyAdmin, verifyToken } from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { UserController } from './user.controller';
import { verifyOperatorValidationSchema } from './user.validation';

const router = Router();

router.get('/token', UserController.getToken);
router.get('/me', verifyToken, UserController.getMe);

export const UserRoutes = router;

// Mounted at /api/admin/users
const adminRouter = Router();

adminRouter.get('/', verifyToken, verifyAdmin, UserController.getAllUsers);
adminRouter.patch(
  '/:id/verify',
  verifyToken,
  verifyAdmin,
  validateRequest(verifyOperatorValidationSchema),
  UserController.setOperatorVerification,
);

export const AdminUserRoutes = adminRouter;
