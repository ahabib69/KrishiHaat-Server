import { model, Schema } from 'mongoose';
import { CROP_CATEGORIES, TCrop } from './crop.interface';

const cropSchema = new Schema<TCrop>(
  {
    name: { type: String, required: [true, 'Crop name is required'], unique: true, trim: true },
    category: { type: String, required: [true, 'Category is required'], enum: CROP_CATEGORIES },
    image: { type: String, required: [true, 'Image is required'] },
    season: { type: String, required: [true, 'Season is required'], trim: true },
    description: { type: String, required: [true, 'Description is required'], trim: true },
    // Admin can hide a crop from the catalog without deleting it
    isActive: { type: Boolean, default: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const Crop = model<TCrop>('Crop', cropSchema);
