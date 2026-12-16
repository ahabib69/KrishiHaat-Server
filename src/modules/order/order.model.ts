import { model, Schema } from 'mongoose';
import { DISTRICTS } from '../../constants/districts';
import { ORDER_STATUSES, PAYMENT_STATUSES, TOrder } from './order.interface';

const orderSchema = new Schema<TOrder>(
  {
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: [true, 'Batch is required'] },

    // Copied from the batch when the order is placed, so the order history and invoice
    // stay the same even if the operator edits the batch later
    batchTitle: { type: Schema.Types.Mixed, required: [true, 'Batch title is required'] },
    cropName: { type: Schema.Types.Mixed, required: [true, 'Crop name is required'] },
    image: { type: Schema.Types.Mixed, required: [true, 'Image is required'] },
    harvestDate: { type: Schema.Types.Mixed, required: [true, 'Harvest date is required'] },
    operatorEmail: { type: String, required: [true, 'Operator email is required'], lowercase: true, trim: true },
    farmName: { type: String, required: [true, 'Farm name is required'] },

    buyerName: { type: String, required: [true, 'Buyer name is required'], trim: true },
    buyerEmail: { type: String, required: [true, 'Buyer email is required'], lowercase: true, trim: true },
    buyerPhone: { type: String, required: [true, 'Phone number is required'], trim: true },
    deliveryAddress: { type: String, required: [true, 'Delivery address is required'], trim: true },
    deliveryDistrict: { type: String, required: [true, 'Delivery district is required'], enum: DISTRICTS },

    quantityKg: { type: Number, required: [true, 'Quantity is required'], min: [1, 'Quantity must be at least 1 kg'] },
    pricePerKg: { type: Number, required: [true, 'Price per kg is required'], min: [0, 'Price cannot be negative'] },
    deliveryCharge: {
      type: Number,
      required: [true, 'Delivery charge is required'],
      min: [0, 'Delivery charge cannot be negative'],
    },
    // Always calculated on the server: quantityKg * pricePerKg + deliveryCharge
    totalAmount: { type: Number, required: [true, 'Total amount is required'], min: [0, 'Total cannot be negative'] },

    status: { type: String, enum: ORDER_STATUSES, default: 'pending' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'unpaid' },
    // Our own transaction ID that is sent to SSLCommerz. One order = one tranId.
    tranId: { type: String, required: [true, 'Transaction ID is required'], unique: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

orderSchema.index({ buyerEmail: 1, createdAt: -1 }); // "My Orders" in the buyer dashboard
orderSchema.index({ operatorEmail: 1, createdAt: -1 }); // orders received by an operator
orderSchema.index({ batchId: 1 }); // orders of one batch

export const Order = model<TOrder>('Order', orderSchema);
