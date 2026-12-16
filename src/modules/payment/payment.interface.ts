import { Types } from 'mongoose';

export const PAYMENT_RESULTS = ['VALID', 'FAILED', 'CANCELLED'] as const;
export type TPaymentResult = (typeof PAYMENT_RESULTS)[number];

export type TPayment = {
  orderId: Types.ObjectId;
  batchId: Types.ObjectId;
  tranId: string;
  valId: string;
  amount: number;
  currency: string;
  status: TPaymentResult;
  cardType: string;
  buyerEmail: string;
  operatorEmail: string;
  cropName: string;
  createdAt: Date;
};
