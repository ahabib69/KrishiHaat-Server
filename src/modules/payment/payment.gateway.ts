import config from '../../config';
import AppError from '../../utils/AppError';

// Everything that talks to SSLCommerz lives in this file.
// The store ID and password are read from the server .env and are only ever sent to SSLCommerz.

const SANDBOX_URL = 'https://sandbox.sslcommerz.com';
const LIVE_URL = 'https://securepay.sslcommerz.com';

// Stop waiting for SSLCommerz after 15 seconds instead of keeping the buyer's request open
const GATEWAY_TIMEOUT_MS = 15000;

const PAYMENT_NOT_AVAILABLE = 'Online payment is not available right now. Please try again later.';

const getGatewayUrl = () => (config.sslc.isLive ? LIVE_URL : SANDBOX_URL);

const isLocalAddress = (url: string) => /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url);

// The buyer sees a short friendly message. The real reason goes to the server log for the developer.
const checkIsReady = () => {
  if (!config.sslc.storeId || !config.sslc.storePasswd) {
    console.error('SSLCommerz: SSLC_STORE_ID and SSLC_STORE_PASSWD are missing in the server .env file');
    throw new AppError(503, PAYMENT_NOT_AVAILABLE);
  }

  // SSLCommerz cannot reach "localhost" from the internet, so a deployed server must use its public URL
  if (config.nodeEnv === 'production' && isLocalAddress(config.serverUrl)) {
    console.error('SSLCommerz: SERVER_URL must be the public URL of this server in production, not localhost');
    throw new AppError(503, PAYMENT_NOT_AVAILABLE);
  }
};

export type TPaymentSession = {
  tranId: string;
  totalAmount: number;
  productName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  customerCity: string;
};

// Opens a payment session and returns the address of the SSLCommerz payment page
const createSession = async (session: TPaymentSession) => {
  checkIsReady();

  const callbackUrl = `${config.serverUrl}/api/payments`;

  const form = new URLSearchParams({
    store_id: config.sslc.storeId,
    store_passwd: config.sslc.storePasswd,
    total_amount: session.totalAmount.toFixed(2),
    currency: 'BDT',
    tran_id: session.tranId,
    // SSLCommerz sends the buyer's browser to one of these three after the payment page
    success_url: `${callbackUrl}/success`,
    fail_url: `${callbackUrl}/fail`,
    cancel_url: `${callbackUrl}/cancel`,
    // ...and calls this one from its own server, in case the buyer closes the browser too early
    ipn_url: `${callbackUrl}/ipn`,
    product_name: session.productName,
    product_category: 'Agriculture',
    product_profile: 'general',
    cus_name: session.customerName,
    cus_email: session.customerEmail,
    cus_phone: session.customerPhone,
    cus_add1: session.customerAddress,
    cus_city: session.customerCity,
    // A required field, but KrishiHaat does not ask buyers for a postcode
    cus_postcode: '0000',
    cus_country: 'Bangladesh',
    // The delivery details stay in our own order, SSLCommerz does not need them
    shipping_method: 'NO',
  });

  let result: { status?: string; GatewayPageURL?: string; failedreason?: string };

  try {
    const response = await fetch(`${getGatewayUrl()}/gwprocess/v4/api.php`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });

    result = await response.json();
  } catch (error) {
    console.error('SSLCommerz: could not open a payment session:', (error as Error).message);
    throw new AppError(502, 'Could not reach the payment gateway. Please try again.');
  }

  if (result.status !== 'SUCCESS' || !result.GatewayPageURL) {
    console.error('SSLCommerz: payment session was refused:', result.failedreason || result.status);
    throw new AppError(502, 'The payment gateway could not start this payment. Please try again.');
  }

  return result.GatewayPageURL;
};

// The fields we use from the SSLCommerz validation answer
export type TPaymentValidation = {
  status: string;
  tran_id: string;
  val_id: string;
  amount: string;
  currency_type: string;
  card_type: string;
};

// Asks SSLCommerz itself whether the payment behind this val_id is real.
// Returns null when there is no answer we can trust.
const validatePayment = async (valId: string): Promise<TPaymentValidation | null> => {
  if (!valId || !config.sslc.storeId || !config.sslc.storePasswd) {
    return null;
  }

  const query = new URLSearchParams({
    val_id: valId,
    store_id: config.sslc.storeId,
    store_passwd: config.sslc.storePasswd,
    format: 'json',
  });

  try {
    const response = await fetch(`${getGatewayUrl()}/validator/api/validationserverAPI.php?${query}`, {
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });

    return (await response.json()) as TPaymentValidation;
  } catch (error) {
    // Only the message is logged: the request URL contains the store password
    console.error('SSLCommerz: could not validate a payment:', (error as Error).message);
    return null;
  }
};

export const PaymentGateway = {
  checkIsReady,
  createSession,
  validatePayment,
};
