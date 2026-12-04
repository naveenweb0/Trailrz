import crypto from "crypto";
import { getPayqUserToken, getPayqWebhookSecret } from "./env";

const PAYQ_BASE_URL = "https://payq.cc/api";

export function payqReady(): boolean {
  return Boolean(getPayqUserToken() && getPayqWebhookSecret());
}

export function extractTenDigitMobile(phone: string): string {
  const digitsOnly = String(phone || "").replace(/\D/g, "");
  return digitsOnly.slice(-10);
}

export interface CreatePayqOrderInput {
  customerMobile: string;
  amountPaise: number;
  orderId: string;
  redirectUrl: string;
  remark1?: string;
  remark2?: string;
}

export interface CreatePayqOrderResult {
  orderId: string;
  paymentUrl: string;
}

export async function createPayqOrder(
  input: CreatePayqOrderInput
): Promise<CreatePayqOrderResult> {
  const userToken = getPayqUserToken();
  if (!userToken) {
    throw new Error("PayQ user_token is not configured");
  }

  const mobile = extractTenDigitMobile(input.customerMobile);
  if (mobile.length !== 10) {
    throw new Error("A valid 10-digit mobile number is required for UPI payment");
  }

  const amountInr = (input.amountPaise / 100).toFixed(2);
  if (Number(amountInr) < 1) {
    throw new Error("PayQ minimum order amount is ₹1.00");
  }

  const form = new URLSearchParams();
  form.set("customer_mobile", mobile);
  form.set("user_token", userToken);
  form.set("amount", amountInr);
  form.set("order_id", input.orderId);
  form.set("redirect_url", input.redirectUrl);
  if (input.remark1) form.set("remark1", input.remark1);
  if (input.remark2) form.set("remark2", input.remark2);

  const res = await fetch(`${PAYQ_BASE_URL}/create-order`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.status || !data?.result?.payment_url) {
    throw new Error(data?.message || `PayQ create-order failed (${res.status})`);
  }

  return {
    orderId: String(data.result.orderId || input.orderId),
    paymentUrl: String(data.result.payment_url),
  };
}

export interface PayqStatusResponse {
  status: string;
  message?: string;
  result?: {
    txnStatus?: string;
    resultInfo?: string;
    orderId?: string;
    status?: string;
    amount?: string | number;
    date?: string;
    utr?: string | null;
    customer_mobile?: string;
    remark1?: string;
    remark2?: string;
  };
}

export async function checkPayqOrderStatus(
  orderId: string
): Promise<PayqStatusResponse> {
  const userToken = getPayqUserToken();
  if (!userToken) {
    throw new Error("PayQ user_token is not configured");
  }

  const form = new URLSearchParams();
  form.set("user_token", userToken);
  form.set("order_id", orderId);

  const res = await fetch(`${PAYQ_BASE_URL}/check-order-status`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await res.json().catch(() => null)) as PayqStatusResponse | null;
  if (!data) {
    throw new Error(`PayQ check-order-status invalid response (${res.status})`);
  }
  return data;
}

export function verifyPayqWebhookHash(rawBody: string, secret: string): {
  valid: boolean;
  params: URLSearchParams;
} {
  const incoming = new URLSearchParams(rawBody);
  const receivedHash = (incoming.get("hash") || "").trim().toLowerCase();

  const signedParams = new URLSearchParams();
  for (const [k, v] of incoming.entries()) {
    if (k !== "hash") {
      signedParams.append(k, v);
    }
  }

  if (!receivedHash || !secret) {
    return { valid: false, params: incoming };
  }

  const expectedHash = crypto
    .createHmac("sha256", secret)
    .update(signedParams.toString())
    .digest("hex")
    .toLowerCase();

  const bufReceived = Buffer.from(receivedHash, "utf8");
  const bufExpected = Buffer.from(expectedHash, "utf8");

  const valid =
    bufReceived.length === bufExpected.length &&
    crypto.timingSafeEqual(bufReceived, bufExpected);

  return { valid, params: incoming };
}
