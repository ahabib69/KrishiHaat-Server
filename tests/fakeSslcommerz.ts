import { vi } from 'vitest';
import config from '../src/config';

// A stand-in for SSLCommerz. The tests never call the real gateway: global fetch is replaced
// by fakeFetch below, which answers the two SSLCommerz endpoints the way the real ones do.

export const TEST_STORE = { storeId: 'krishihaat_test', storePasswd: 'test-store-password' };

const SESSION_PATH = '/gwprocess/v4/api.php';
const VALIDATION_PATH = '/validator/api/validationserverAPI.php';

export const fakeGateway = {
  isDown: false,
  // Every request that reached the fake gateway, newest last
  sessionRequests: [] as { url: string; form: URLSearchParams }[],
  validationRequests: [] as URLSearchParams[],
  // The payments the gateway "knows", by val_id
  payments: new Map<string, Record<string, string>>(),
};

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

const isOurStore = (params: URLSearchParams) => {
  return params.get('store_id') === TEST_STORE.storeId && params.get('store_passwd') === TEST_STORE.storePasswd;
};

const fakeFetch = async (input: string | URL | Request, options?: RequestInit) => {
  const url = new URL(String(input));

  if (!url.hostname.endsWith('sslcommerz.com')) {
    throw new Error(`The tests must not call ${url.hostname}`);
  }

  if (fakeGateway.isDown) {
    throw new TypeError('fetch failed');
  }

  if (url.pathname === SESSION_PATH) {
    const form = options?.body as URLSearchParams;
    fakeGateway.sessionRequests.push({ url: url.origin + url.pathname, form });

    if (!isOurStore(form)) {
      return json({ status: 'FAILED', failedreason: 'Store Credential Error Or Store is De-active' });
    }

    return json({
      status: 'SUCCESS',
      sessionkey: 'FAKESESSIONKEY',
      GatewayPageURL: `${url.origin}/EasyCheckOut/test${form.get('tran_id')}`,
    });
  }

  if (url.pathname === VALIDATION_PATH) {
    fakeGateway.validationRequests.push(url.searchParams);

    const payment = fakeGateway.payments.get(url.searchParams.get('val_id') || '');

    if (!isOurStore(url.searchParams) || !payment) {
      return json({ status: 'INVALID_TRANSACTION' });
    }

    return json(payment);
  }

  throw new Error(`Unknown SSLCommerz path ${url.pathname}`);
};

// Call in beforeAll: gives the server test store credentials and switches the fake gateway on
export const startFakeGateway = () => {
  config.sslc.storeId = TEST_STORE.storeId;
  config.sslc.storePasswd = TEST_STORE.storePasswd;
  config.sslc.isLive = false;

  vi.stubGlobal('fetch', vi.fn(fakeFetch));
};

// Call in beforeEach, so one test never sees the requests of another
export const resetFakeGateway = () => {
  fakeGateway.isDown = false;
  fakeGateway.sessionRequests = [];
  fakeGateway.validationRequests = [];
  fakeGateway.payments.clear();
};

let paymentCount = 0;

// Pretends the buyer paid on the SSLCommerz page. The gateway now knows the payment, and the
// returned object is the form SSLCommerz would post to our success URL.
// "changes" lets a test register a payment that does not fit the order (wrong amount, currency ...).
export const payAtGateway = (order: { tranId: string; totalAmount: number }, changes: Record<string, string> = {}) => {
  paymentCount += 1;

  const payment = {
    status: 'VALID',
    tran_id: order.tranId,
    val_id: `VAL-${paymentCount}`,
    amount: order.totalAmount.toFixed(2),
    currency_type: 'BDT',
    card_type: 'BKASH-BKash',
    ...changes,
  };

  fakeGateway.payments.set(payment.val_id, payment);

  return payment;
};
