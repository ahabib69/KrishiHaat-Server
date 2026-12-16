import { model, Schema } from 'mongoose';
import { PAYMENT_RESULTS, TPayment } from './payment.interface';

const paymentSchema = new Schema<TPayment>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: [true, 'Order is required'] },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: [true, 'Batch is required'] },
    // Unique, so a repeated SSLCommerz callback cannot save the same payment twice
    tranId: { type: String, required: [true, 'Transaction ID is required'], unique: true },
    // SSLCommerz only sends a validation ID for successful payments
    valId: { type: String, default: '' },
    amount: { type: Number, required: [true, 'Amount is required'], min: [0, 'Amount cannot be negative'] },
    currency: { type: String, default: 'BDT' },
    status: { type: String, required: [true, 'Payment status is required'], enum: PAYMENT_RESULTS },
    cardType: { type: String, default: '' },
    buyerEmail: { type: String, required: [true, 'Buyer email is required'], lowercase: true, trim: true },
    operatorEmail: { type: String, required: [true, 'Operator email is required'], lowercase: true, trim: true },
    cropName: { type: String, required: [true, 'Crop name is required'] },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

paymentSchema.index({ buyerEmail: 1, createdAt: -1 }); // buyer's payment history
paymentSchema.index({ operatorEmail: 1 }); // operator revenue

export const Payment = model<TPayment>('Payment', paymentSchema);
