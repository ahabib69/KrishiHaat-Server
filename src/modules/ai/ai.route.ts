import { Router } from 'express';
import { verifyToken } from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { AiController } from './ai.controller';
import { AiValidation } from './ai.validation';

const router = Router();

// Any logged-in account can ask the Harvest Assistant. Visitors cannot, so the Gemini quota is not open to everyone.
router.post('/chat', verifyToken, validateRequest(AiValidation.chatValidationSchema), AiController.chat);

export const AiRoutes = router;
