export const DEFAULT_UPI_ID = "9988324455@kotakbank";
export const DEFAULT_MERCHANT_NAME = "TRAILRZ";

const UPI_ID_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
const UTR_REGEX = /^[A-Z0-9]{8,35}$/;

export function validateUpiId(upiId: string): boolean {
  if (typeof upiId !== "string") return false;
  const trimmed = upiId.trim();
  if (!trimmed || trimmed.length > 128) return false;
  return UPI_ID_REGEX.test(trimmed);
}

export function normalizeUtr(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/\s+/g, "").toUpperCase();
  if (!UTR_REGEX.test(cleaned)) return null;
  return cleaned;
}

export interface UpiUriParams {
  upiId: string;
  merchantName?: string;
  amountPaise: number;
  bookingReference: string;
}

/**
 * Builds a standard NPCI UPI payment URI with exact amount, merchant VPA,
 * merchant display name, and booking reference in transaction ref/note.
 */
export function buildUpiUri({
  upiId,
  merchantName,
  amountPaise,
  bookingReference,
}: UpiUriParams): string {
  const pa = (upiId || "").trim();
  const pn = (merchantName || DEFAULT_MERCHANT_NAME).trim() || DEFAULT_MERCHANT_NAME;
  const am = (Math.max(0, Math.round(amountPaise)) / 100).toFixed(2);
  const tr = (bookingReference || "").trim();
  const tn = tr ? `${pn} ${tr}` : pn;

  const params = new URLSearchParams({
    pa,
    pn,
    tr,
    tn,
    am,
    cu: "INR",
  });

  return `upi://pay?${params.toString()}`;
}
