import { prisma } from "./prisma";
import { payqReady } from "./payq";
import { razorpayReady } from "./razorpay";

export type PaymentGateway = "payq" | "upi_qr" | "razorpay";
export type PaymentRoutingMode = "same" | "split";

export interface GatewayAvailability {
  payq: boolean;
  upi_qr: boolean;
  razorpay: boolean;
}

export interface ResolvedGatewayConfig {
  gateway: PaymentGateway | null;
  mode: PaymentRoutingMode;
  desktopGateway: PaymentGateway;
  mobileGateway: PaymentGateway;
  available: GatewayAvailability;
}

const MOBILE_UA_RE =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i;

export function isMobileRequest(request: { headers: Headers }): boolean {
  const chMobile = request.headers.get("sec-ch-ua-mobile");
  if (chMobile === "?1") return true;
  if (chMobile === "?0") return false;
  const ua = request.headers.get("user-agent") || "";
  return MOBILE_UA_RE.test(ua);
}

function normalizeGateway(
  raw: string | null | undefined,
  fallback: PaymentGateway
): PaymentGateway {
  if (raw === "payq" || raw === "upi_qr" || raw === "razorpay") return raw;
  return fallback;
}

function normalizeMode(raw: string | null | undefined): PaymentRoutingMode {
  return raw === "same" ? "same" : "split";
}

export async function resolveCheckoutGateway(
  isMobile: boolean,
  hasBookingUpi = true
): Promise<ResolvedGatewayConfig> {
  const setting = await prisma.platformSetting.findUnique({
    where: { id: "platform" },
    select: {
      upiEnabled: true,
      paymentRoutingMode: true,
      desktopGateway: true,
      mobileGateway: true,
    },
  });

  const mode = normalizeMode(setting?.paymentRoutingMode);
  const desktopGateway = normalizeGateway(setting?.desktopGateway, "payq");
  const mobileGateway = normalizeGateway(setting?.mobileGateway, "upi_qr");

  const available: GatewayAvailability = {
    payq: payqReady(),
    upi_qr: (setting?.upiEnabled ?? true) && hasBookingUpi,
    razorpay: razorpayReady(),
  };

  const preferred = mode === "same" ? desktopGateway : isMobile ? mobileGateway : desktopGateway;
  const fallbackOrder: PaymentGateway[] = [preferred, "payq", "upi_qr", "razorpay"];
  const gateway = fallbackOrder.find((g) => available[g]) || null;

  return {
    gateway,
    mode,
    desktopGateway,
    mobileGateway,
    available,
  };
}
