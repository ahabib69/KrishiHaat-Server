import { Types } from 'mongoose';

export const ORDER_STATUSES = ['pending', 'confirmed', 'dispatched', 'delivered', 'failed', 'cancelled'] as const;
export type TOrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ['unpaid', 'paid', 'refund_pending'] as const;
export type TPaymentStatus = (typeof PAYMENT_STATUSES)[number];

export type TOrder = {
  batchId: Types.ObjectId;
  // Snapshot of the batch at the time of ordering (stored as Mixed, as the assignment says)
  batchTitle: unknown;
  cropName: unknown;
  image: unknown;
  harvestDate: unknown;
  operatorEmail: string;
  farmName: string;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  deliveryAddress: string;
  deliveryDistrict: string;
  quantityKg: number;
  pricePerKg: number;
  deliveryCharge: number;
  totalAmount: number;
  status: TOrderStatus;
  paymentStatus: TPaymentStatus;
  tranId: string;
  createdAt: Date;
};
