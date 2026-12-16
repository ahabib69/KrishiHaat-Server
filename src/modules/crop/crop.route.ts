import { Router } from 'express';
import { verifyAdmin, verifyToken } from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { CropController } from './crop.controller';
import { CropValidation } from './crop.validation';

const router = Router();

// Public
router.get('/', CropController.getAllCrops);

// Admin only
router.post(
  '/',
  verifyToken,
  verifyAdmin,
  validateRequest(CropValidation.createCropValidationSchema),
  CropController.createCrop,
);
router.patch(
  '/:id',
  verifyToken,
  verifyAdmin,
  validateRequest(CropValidation.updateCropValidationSchema),
  CropController.updateCrop,
);
router.delete('/:id', verifyToken, verifyAdmin, CropController.deleteCrop);

export const CropRoutes = router;
