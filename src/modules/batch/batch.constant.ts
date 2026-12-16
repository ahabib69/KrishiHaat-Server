import { TBatchStatus } from './batch.interface';

// Challenge 3: the public listing always shows 9 batches per page
export const BATCHES_PER_PAGE = 9;

// The only status changes an operator may make. Delivered and cancelled are final.
export const ALLOWED_STATUS_CHANGES: Record<TBatchStatus, TBatchStatus[]> = {
  open: ['dispatched', 'cancelled'],
  dispatched: ['delivered'],
  delivered: [],
  cancelled: [],
};
