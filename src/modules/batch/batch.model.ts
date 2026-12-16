import { model, Schema } from 'mongoose';
import { DISTRICTS } from '../../constants/districts';
import { CROP_CATEGORIES } from '../crop/crop.interface';
import { BATCH_STATUSES, TBatch } from './batch.interface';

const batchSchema = new Schema<TBatch>(
  {
    cropId: { type: Schema.Types.ObjectId, ref: 'Crop', required: [true, 'Crop is required'] },
    cropName: { type: String, required: [true, 'Crop name is required'], trim: true },
    category: { type: String, required: [true, 'Category is required'], enum: CROP_CATEGORIES },
    title: { type: String, required: [true, 'Title is required'], trim: true },
    description: { type: String, required: [true, 'Description is required'], trim: true },
    image: { type: String, required: [true, 'Image is required'] },
    district: { type: String, required: [true, 'District is required'], enum: DISTRICTS },
    harvestDate: { type: Date, required: [true, 'Harvest date is required'] },
    totalKg: { type: Number, required: [true, 'Total kg is required'], min: [1, 'Total kg must be at least 1'] },
    // Goes down when an order is paid. It can reach 0 but never below (Challenge 4).
    availableKg: {
      type: Number,
      required: [true, 'Available kg is required'],
      min: [0, 'Available kg cannot be negative'],
    },
    pricePerKg: { type: Number, required: [true, 'Price per kg is required'], min: [1, 'Price must be at least 1'] },
    minOrderKg: {
      type: Number,
      required: [true, 'Minimum order is required'],
      min: [1, 'Minimum order must be at least 1 kg'],
    },
    deliveryCharge: {
      type: Number,
      required: [true, 'Delivery charge is required'],
      min: [0, 'Delivery charge cannot be negative'],
    },
    status: { type: String, enum: BATCH_STATUSES, default: 'open' },
    operatorName: { type: String, required: [true, 'Operator name is required'] },
    operatorEmail: { type: String, required: [true, 'Operator email is required'], lowercase: true, trim: true },
    farmName: { type: String, required: [true, 'Farm name is required'], trim: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Indexes for the queries the app runs most often
batchSchema.index({ status: 1, harvestDate: 1 }); // public listing of open batches
batchSchema.index({ operatorEmail: 1 }); // "My Batches" in the operator dashboard
batchSchema.index({ cropId: 1 }); // batches of one crop

export const Batch = model<TBatch>('Batch', batchSchema);
