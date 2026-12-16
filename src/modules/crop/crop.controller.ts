import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { CropService } from './crop.service';

const createCrop = catchAsync(async (req, res) => {
  const crop = await CropService.createCrop(req.body);

  sendResponse(res, { statusCode: 201, message: 'Crop created', data: crop });
});

const getAllCrops = catchAsync(async (req, res) => {
  // GET /api/crops                       -> active crops (public catalog, add-batch form)
  // GET /api/crops?includeInactive=true  -> every crop (admin table)
  const includeInactive = req.query.includeInactive === 'true';
  const crops = await CropService.getAllCrops(includeInactive);

  sendResponse(res, { statusCode: 200, message: 'Crops retrieved', data: crops });
});

const updateCrop = catchAsync(async (req, res) => {
  const crop = await CropService.updateCrop(req.params.id as string, req.body);

  sendResponse(res, { statusCode: 200, message: 'Crop updated', data: crop });
});

const deleteCrop = catchAsync(async (req, res) => {
  const crop = await CropService.deleteCrop(req.params.id as string);

  sendResponse(res, { statusCode: 200, message: 'Crop deleted', data: crop });
});

export const CropController = {
  createCrop,
  getAllCrops,
  updateCrop,
  deleteCrop,
};
