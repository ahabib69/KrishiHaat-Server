import { Types } from 'mongoose';
import { TCropCategory } from '../crop/crop.interface';

export const BATCH_STATUSES = ['open', 'dispatched', 'delivered', 'cancelled'] as const;
export type TBatchStatus = (typeof BATCH_STATUSES)[number];

export type TBatch = {
  cropId: Types.ObjectId;
  // cropName and category are copied from the crop so listing and search do not need a join
  cropName: string;
  category: TCropCategory;
  title: string;
  description: string;
  image: string;
  district: string;
  harvestDate: Date;
  totalKg: number;
  availableKg: number;
  pricePerKg: number;
  minOrderKg: number;
  deliveryCharge: number;
  status: TBatchStatus;
  operatorName: string;
  operatorEmail: string;
  farmName: string;
  createdAt: Date;
};
