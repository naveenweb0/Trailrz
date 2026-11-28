export interface BundleRuleConfig {
  threePlusUnitPrice?: number | null; // per-ticket price for 3+ tickets in paise (or rupees in UI)
}

export interface BundleTierLike {
  price: number; // 1-ticket price in paise (or consistent unit)
  maxPerBooking?: number;
  max_per_booking?: number;
  bundleEnabled?: boolean;
  bundle_enabled?: boolean;
  twoTicketPrice?: number | null;
  two_ticket_price?: number | null;
  bundlePrices?: unknown;
  bundle_prices?: unknown;
  bundleRule?: unknown;
  bundle_rule?: unknown;
  resolved_prices?: Record<string, number> | null;
}

export interface BundlePriceEntry {
  quantity: number;
  price: number;
  isOverride: boolean;
  perTicket: number;
}

/**
 * Normalizes a raw bundle prices map into `{ [quantityString]: nonNegativeInt }`.
 */
export function normalizeBundleOverrides(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const qty = Number(k);
    const val = Number(v);
    if (Number.isInteger(qty) && qty >= 2 && Number.isFinite(val) && val >= 0) {
      out[String(qty)] = Math.round(val);
    }
  }
  return out;
}

/**
 * Normalizes the 3+ per-ticket pricing rule.
 */
export function normalizeBundleRule(raw: unknown): BundleRuleConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { threePlusUnitPrice: null };
  }
  const r = raw as Record<string, unknown>;
  const rawVal =
    r.threePlusUnitPrice ??
    r.three_plus_unit_price ??
    r.extraTicketPrice ??
    r.extra_ticket_price;
  const threePlusUnitPrice =
    rawVal !== null &&
    rawVal !== undefined &&
    String(rawVal) !== "" &&
    Number.isFinite(Number(rawVal)) &&
    Number(rawVal) >= 0
      ? Math.round(Number(rawVal))
      : null;
  return { threePlusUnitPrice };
}

/**
 * Resolves the authoritative price for `quantity` tickets.
 * Uses server-provided `resolved_prices` when available so the public frontend
 * never independently recalculates admin-configured pricing.
 */
export function getTierQuantityPrice(
  tier: BundleTierLike,
  quantity: number
): number {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return 0;
  }
  const serverPrice = tier.resolved_prices?.[String(quantity)];
  if (typeof serverPrice === "number" && Number.isFinite(serverPrice) && serverPrice >= 0) {
    return serverPrice;
  }
  return calculateBundleQuantityPrice(tier, quantity);
}

/**
 * Calculates total price for `quantity` tickets of a tier.
 *
 * Formula when bundle pricing is enabled:
 * - Quantity 1: 1-ticket price
 * - Quantity 2: 2-ticket bundle price
 * - Quantity >= 3: quantity * configured 3+ per-ticket price
 */
export function calculateBundleQuantityPrice(
  tier: BundleTierLike,
  quantity: number
): number {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return 0;
  }

  const one = Math.max(0, Math.round(Number(tier.price) || 0));
  const enabled = Boolean(tier.bundleEnabled ?? tier.bundle_enabled);

  if (!enabled) {
    return one * quantity;
  }

  if (quantity === 1) {
    return one;
  }

  const rawTwo = tier.twoTicketPrice ?? tier.two_ticket_price;
  const two =
    rawTwo !== null && rawTwo !== undefined && Number.isFinite(Number(rawTwo))
      ? Math.max(0, Math.round(Number(rawTwo)))
      : one * 2;

  if (quantity === 2) {
    return two;
  }

  const rule = normalizeBundleRule(tier.bundleRule ?? tier.bundle_rule);
  const threePlusUnit =
    rule.threePlusUnitPrice !== null && rule.threePlusUnitPrice !== undefined
      ? rule.threePlusUnitPrice
      : one;

  return Math.max(0, quantity * threePlusUnit);
}

/**
 * Generates the complete quantity -> price schedule up to maxPerBooking.
 */
export function generateBundleSchedule(
  tier: BundleTierLike
): BundlePriceEntry[] {
  const rawMax = Number(tier.maxPerBooking ?? tier.max_per_booking ?? 10);
  const maxQ = Number.isFinite(rawMax) ? Math.max(1, Math.min(50, Math.round(rawMax))) : 10;

  const schedule: BundlePriceEntry[] = [];
  for (let q = 1; q <= maxQ; q++) {
    const price = calculateBundleQuantityPrice(tier, q);
    schedule.push({
      quantity: q,
      price,
      isOverride: false,
      perTicket: Math.round(price / q),
    });
  }
  return schedule;
}

/**
 * Validates tier pricing configuration. Returns an error message or null if valid.
 */
export function validateBundlePricing(params: {
  price: number;
  bundleEnabled: boolean;
  twoTicketPrice?: number | null;
  maxPerBooking: number;
  bundleRule?: unknown;
}): string | null {
  if (!Number.isFinite(params.price) || params.price < 0) {
    return "Single ticket price must be 0 or greater.";
  }

  if (
    !Number.isInteger(params.maxPerBooking) ||
    params.maxPerBooking < 1 ||
    params.maxPerBooking > 50
  ) {
    return "Max per booking must be between 1 and 50.";
  }

  if (!params.bundleEnabled) {
    return null;
  }

  if (params.maxPerBooking < 2) {
    return "Max per booking must be at least 2 when bundle pricing is enabled.";
  }

  if (
    params.twoTicketPrice === null ||
    params.twoTicketPrice === undefined ||
    !Number.isFinite(params.twoTicketPrice) ||
    params.twoTicketPrice < 0
  ) {
    return "2-ticket bundle price must be 0 or greater.";
  }

  if (params.bundleRule && typeof params.bundleRule === "object" && !Array.isArray(params.bundleRule)) {
    const r = params.bundleRule as Record<string, unknown>;
    const rawVal =
      r.threePlusUnitPrice ??
      r.three_plus_unit_price ??
      r.extraTicketPrice ??
      r.extra_ticket_price;
    if (
      rawVal !== null &&
      rawVal !== undefined &&
      String(rawVal) !== "" &&
      (!Number.isFinite(Number(rawVal)) || Number(rawVal) < 0)
    ) {
      return "Per-ticket price for 3+ tickets must be 0 or greater.";
    }
  }

  return null;
}
