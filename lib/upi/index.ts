/**
 * lib/upi: the simulated UPI gateway and its payment callbacks.
 * Only lib/guard, app/api/upi and app/store may import this (ESLint enforces it). Never lib/ai.
 */
export {
  SIM_UPI_SUFFIX,
  UPI_PAYMENT_LIMIT_CENTS,
  UpiError,
  createPaymentRequest,
  fromUpiAmount,
  isSimulatedUpiId,
  payToUpiId,
  refundPayment,
  shopUpiId,
  simulatedUtr,
  toUpiAmount,
  upiIntentUri,
  type PaymentRequest,
  type PaymentRequestInput,
} from "./gateway";
export {
  SIGNATURE_HEADER,
  handleCallback,
  normalizeEvent,
  signCallback,
  simulatePaymentCallback,
  simulateRefundCallback,
  verifyCallback,
  type ApplyResult,
  type Callback,
  type CallbackDeps,
  type PaymentOutcome,
  type UpiEvent,
} from "./callback";
