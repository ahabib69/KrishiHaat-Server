import AppError from '../../utils/AppError';
import escapeRegex from '../../utils/escapeRegex';
import { Batch } from '../batch/batch.model';
import { TCrop } from './crop.interface';
import { Crop } from './crop.model';

// "Mango" and "mango" are the same crop, so the name check ignores upper / lower case.
// The unique index on crops.name is still there as a second line of defence.
const isNameTaken = async (name: string, ignoreId?: string) => {
  const crop = await Crop.findOne({ name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } });

  return Boolean(crop) && crop?._id.toString() !== ignoreId;
};

const createCrop = async (payload: Partial<TCrop>) => {
  if (await isNameTaken(payload.name as string)) {
    throw new AppError(409, 'A crop with this name already exists');
  }

  return Crop.create(payload);
};

// The public catalog only shows active crops. The admin table asks for all of them.
const getAllCrops = async (includeInactive: boolean) => {
  const filter = includeInactive ? {} : { isActive: true };

  return Crop.find(filter).sort({ name: 1 });
};

const updateCrop = async (id: string, payload: Partial<TCrop>) => {
  const crop = await Crop.findById(id);

  if (!crop) {
    throw new AppError(404, 'Crop not found');
  }

  if (payload.name && (await isNameTaken(payload.name, id))) {
    throw new AppError(409, 'A crop with this name already exists');
  }

  crop.set(payload);
  await crop.save();

  // Batches keep a copy of the crop name and category (used by search and filters),
  // so the copies are updated when the admin renames a crop or moves it to another category
  if (payload.name || payload.category) {
    await Batch.updateMany({ cropId: crop._id }, { cropName: crop.name, category: crop.category });
  }

  return crop;
};

const deleteCrop = async (id: string) => {
  const crop = await Crop.findById(id);

  if (!crop) {
    throw new AppError(404, 'Crop not found');
  }

  // A crop that batches point to must stay, otherwise those batches would lose their crop
  const isUsed = await Batch.exists({ cropId: crop._id });

  if (isUsed) {
    throw new AppError(400, 'This crop is used by existing batches and cannot be deleted. Deactivate it instead.');
  }

  await crop.deleteOne();

  return crop;
};

export const CropService = {
  createCrop,
  getAllCrops,
  updateCrop,
  deleteCrop,
};
