import path from 'path';
import PDFDocument from 'pdfkit';
import { TPayment } from '../payment/payment.interface';
import { TOrder } from './order.interface';

// Hind Siliguri has Latin letters, Bangla letters and the taka sign, so a name or an address
// typed in Bangla is printed correctly. The fonts built into PDF only know Latin letters.
const FONT_FOLDER = path.join(process.cwd(), 'assets', 'fonts');

const GREEN = '#1f5c3a';
const BROWN = '#9a4f1e';
const DARK = '#1f2a22';
const GREY = '#5b665e';
const LINE = '#d9d0bd';

// An A4 page is 595 points wide. The content sits between these two edges.
const LEFT = 50;
const RIGHT = 545;
const WIDTH = RIGHT - LEFT;

// The three number columns of the item table, each right-aligned inside its own width
const QUANTITY_COLUMN = { x: 290, width: 70 };
const PRICE_COLUMN = { x: 365, width: 85 };
const AMOUNT_COLUMN = { x: 455, width: 90 };

const formatTaka = (amount: number) => {
  return `৳${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
};

// The day as it is in Bangladesh. harvestDate is a Mixed field, so it can be a Date or a string.
const formatDate = (date: unknown) => {
  const parsed = new Date(date as string);

  if (Number.isNaN(parsed.getTime())) {
    return 'Not available';
  }

  return parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });
};

const drawLine = (doc: PDFKit.PDFDocument, y: number) => {
  doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(1).strokeColor(LINE).stroke();
};

const drawSectionTitle = (doc: PDFKit.PDFDocument, title: string, x: number, y: number) => {
  doc.font('bold').fontSize(9).fillColor(GREY).text(title, x, y);
};

// Builds the invoice of one paid order. Every value comes from the order and the payment
// saved in the database. The caller sends the document to the response and ends it.
export const createInvoicePdf = (order: TOrder, payment: TPayment) => {
  const doc = new PDFDocument({
    size: 'A4',
    margin: LEFT,
    info: { Title: `KrishiHaat invoice ${order.tranId}`, Author: 'KrishiHaat' },
  });

  doc.registerFont('regular', path.join(FONT_FOLDER, 'HindSiliguri-Regular.ttf'));
  doc.registerFont('bold', path.join(FONT_FOLDER, 'HindSiliguri-SemiBold.ttf'));

  // ----- Header: the marketplace on the left, the invoice number on the right -----
  doc.font('bold').fontSize(22).fillColor(GREEN).text('KrishiHaat', LEFT, 50);
  doc.font('regular').fontSize(10).fillColor(GREY).text('Farm-to-Home Harvest Pre-Order');

  doc.font('bold').fontSize(20).fillColor(DARK).text('INVOICE', LEFT, 50, { width: WIDTH, align: 'right' });
  doc
    .font('regular')
    .fontSize(10)
    .fillColor(GREY)
    .text(`Invoice no. ${order.tranId}`, { width: WIDTH, align: 'right' })
    .text(`Order date: ${formatDate(order.createdAt)}`, { width: WIDTH, align: 'right' });

  drawLine(doc, 118);

  // ----- Payment state -----
  // A refund is only recorded in this system, so the invoice must not say the money was sent back
  const isRefundPending = order.paymentStatus === 'refund_pending';

  doc
    .font('bold')
    .fontSize(11)
    .fillColor(isRefundPending ? BROWN : GREEN)
    .text(isRefundPending ? 'PAID, REFUND PENDING' : 'PAID', LEFT, 132);

  if (isRefundPending) {
    doc
      .font('regular')
      .fontSize(9)
      .fillColor(GREY)
      .text('The payment below was received, but this order will not be delivered. The refund has not been sent yet.', {
        width: WIDTH,
      });
  }

  // ----- Buyer and seller, side by side -----
  const partiesTop = doc.y + 16;

  drawSectionTitle(doc, 'BILLED TO', LEFT, partiesTop);
  doc.font('bold').fontSize(11).fillColor(DARK).text(order.buyerName, { width: 240 });
  doc
    .font('regular')
    .fontSize(10)
    .text(order.buyerEmail, { width: 240 })
    .text(order.buyerPhone, { width: 240 })
    .text(order.deliveryAddress, { width: 240 })
    .text(order.deliveryDistrict, { width: 240 });
  const buyerBottom = doc.y;

  drawSectionTitle(doc, 'SOLD BY', 320, partiesTop);
  doc.font('bold').fontSize(11).fillColor(DARK).text(order.farmName, { width: 225 });
  doc.font('regular').fontSize(10).fillColor(GREY).text('Farmer group on KrishiHaat', { width: 225 });

  // ----- The ordered batch -----
  const tableTop = Math.max(buyerBottom, doc.y) + 26;

  drawSectionTitle(doc, 'ITEM', LEFT, tableTop);
  doc.text('QUANTITY', QUANTITY_COLUMN.x, tableTop, { width: QUANTITY_COLUMN.width, align: 'right' });
  doc.text('PRICE PER KG', PRICE_COLUMN.x, tableTop, { width: PRICE_COLUMN.width, align: 'right' });
  doc.text('AMOUNT', AMOUNT_COLUMN.x, tableTop, { width: AMOUNT_COLUMN.width, align: 'right' });
  drawLine(doc, tableTop + 16);

  const rowTop = tableTop + 24;
  const subtotal = order.quantityKg * order.pricePerKg;

  doc.font('bold').fontSize(11).fillColor(DARK).text(String(order.batchTitle), LEFT, rowTop, { width: 230 });
  doc
    .font('regular')
    .fontSize(9)
    .fillColor(GREY)
    .text(`${String(order.cropName)}, harvest date ${formatDate(order.harvestDate)}`, { width: 230 });
  const rowBottom = doc.y;

  doc.font('regular').fontSize(11).fillColor(DARK);
  doc.text(`${order.quantityKg.toLocaleString('en-US')} kg`, QUANTITY_COLUMN.x, rowTop, {
    width: QUANTITY_COLUMN.width,
    align: 'right',
  });
  doc.text(formatTaka(order.pricePerKg), PRICE_COLUMN.x, rowTop, { width: PRICE_COLUMN.width, align: 'right' });
  doc.text(formatTaka(subtotal), AMOUNT_COLUMN.x, rowTop, { width: AMOUNT_COLUMN.width, align: 'right' });
  drawLine(doc, rowBottom + 10);

  // ----- Totals, under the price and amount columns -----
  const totalsTop = rowBottom + 22;

  doc.font('regular').fontSize(11).fillColor(DARK);
  doc.text('Subtotal', PRICE_COLUMN.x, totalsTop, { width: PRICE_COLUMN.width, align: 'right' });
  doc.text(formatTaka(subtotal), AMOUNT_COLUMN.x, totalsTop, { width: AMOUNT_COLUMN.width, align: 'right' });
  doc.text('Delivery charge', PRICE_COLUMN.x, totalsTop + 20, { width: PRICE_COLUMN.width, align: 'right' });
  doc.text(formatTaka(order.deliveryCharge), AMOUNT_COLUMN.x, totalsTop + 20, {
    width: AMOUNT_COLUMN.width,
    align: 'right',
  });

  doc.font('bold').fontSize(13).fillColor(GREEN);
  doc.text('Total', PRICE_COLUMN.x, totalsTop + 44, { width: PRICE_COLUMN.width, align: 'right' });
  doc.text(formatTaka(order.totalAmount), AMOUNT_COLUMN.x, totalsTop + 44, {
    width: AMOUNT_COLUMN.width,
    align: 'right',
  });

  // ----- The payment SSLCommerz confirmed -----
  const paymentTop = totalsTop + 90;
  const paymentRows = [
    ['Paid on', formatDate(payment.createdAt)],
    ['Paid with', payment.cardType || 'SSLCommerz'],
    ['Transaction ID', payment.tranId],
    ['Validation ID', payment.valId || 'Not available'],
    ['Amount received', `${formatTaka(payment.amount)} (${payment.currency})`],
  ];

  drawSectionTitle(doc, 'PAYMENT', LEFT, paymentTop);
  drawLine(doc, paymentTop + 16);

  paymentRows.forEach(([label, value], index) => {
    const y = paymentTop + 26 + index * 18;

    doc.font('regular').fontSize(10).fillColor(GREY).text(label, LEFT, y);
    doc.fillColor(DARK).text(value, 170, y, { width: RIGHT - 170 });
  });

  // ----- Footer, kept above the bottom margin so the invoice stays on one page -----
  drawLine(doc, 752);
  doc
    .font('regular')
    .fontSize(9)
    .fillColor(GREY)
    .text('This invoice was created by KrishiHaat from the saved order and its confirmed payment.', LEFT, 762, {
      width: WIDTH,
      align: 'center',
    });

  return doc;
};
