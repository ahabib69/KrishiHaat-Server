import { Router } from 'express';
import { verifyToken } from '../../middlewares/auth';
import { UserController } from './user.controller';

const router = Router();

router.get('/token', UserController.getToken);
router.get('/me', verifyToken, UserController.getMe);

export const UserRoutes = router;
