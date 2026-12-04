import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { STAFF } from "@/lib/constants";
import { integrations } from "@/lib/admin-events";
import { audit } from "@/lib/audit";
import { jsonOk, handleApiError, ApiError } from "@/lib/api-response";
import { DEFAULT_MERCHANT_NAME, DEFAULT_UPI_ID, validateUpiId } from "@/lib/upi";
import { payqReady } from "@/lib/payq";
import { razorpayReady } from "@/lib/razorpay";

const GATEWAY_ENUM = z.enum(["payq", "upi_qr", "razorpay"]);
const ROUTING_MODE_ENUM = z.enum(["same", "split"]);

const settingsSchema = z.object({
  platform_name: z.string().default("TRAILRZ"),
  support_email: z.string().default(""),
  support_phone: z.string().default(""),
  supported_cities: z.array(z.string()).default(["Chandigarh", "Mohali", "Panchkula"]),
  default_city: z.string().default("Chandigarh"),
  default_max_per_booking: z.number().int().min(1).max(10).default(10),
  socials: z.record(z.string(), z.string()).default({}),
  notify_on_booking: z.boolean().default(true),
  upi_id: z.string().optional(),
  upi_merchant_name: z.string().optional(),
  upi_enabled: z.boolean().optional(),
  payment_routing_mode: ROUTING_MODE_ENUM.optional(),
  desktop_gateway: GATEWAY_ENUM.optional(),
  mobile_gateway: GATEWAY_ENUM.optional(),
});

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ...STAFF);

    const s = await prisma.platformSetting.findUnique({
      where: { id: "platform" },
    });

    const settingsData = {
      platform_name: s?.platformName || "TRAILRZ",
      support_email: s?.supportEmail || "",
      support_phone: s?.supportPhone || "",
      supported_cities: s?.supportedCities || ["Chandigarh", "Mohali", "Panchkula"],
      default_city: s?.defaultCity || "Chandigarh",
      default_max_per_booking: s?.defaultMaxPerBooking ?? 10,
      socials: s?.socials || {},
      notify_on_booking: s?.notifyOnBooking ?? true,
      upi_id: s?.upiId || DEFAULT_UPI_ID,
      upi_merchant_name: s?.upiMerchantName || DEFAULT_MERCHANT_NAME,
      upi_enabled: s?.upiEnabled ?? true,
      payment_routing_mode: (s?.paymentRoutingMode === "same" ? "same" : "split") as "same" | "split",
      desktop_gateway: s?.desktopGateway || "payq",
      mobile_gateway: s?.mobileGateway || "upi_qr",
    };

    return jsonOk({
      settings: settingsData,
      integrations: integrations(),
      gateway_availability: {
        payq: payqReady(),
        upi_qr: settingsData.upi_enabled,
        razorpay: razorpayReady(),
      },
      hold_minutes: parseInt(process.env.HOLD_MINUTES || "10", 10),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const member = await requireRole(request, ...STAFF);

    const body = await request.json();
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) {
      throw parsed.error;
    }

    const {
      platform_name,
      support_email,
      support_phone,
      supported_cities,
      default_city,
      default_max_per_booking,
      socials,
      notify_on_booking,
      upi_id,
      upi_merchant_name,
      upi_enabled,
      payment_routing_mode,
      desktop_gateway,
      mobile_gateway,
    } = parsed.data;

    const existing = await prisma.platformSetting.findUnique({
      where: { id: "platform" },
    });

    const nextUpiId = (upi_id !== undefined ? upi_id : existing?.upiId || DEFAULT_UPI_ID).trim();
    const nextMerchantName = (
      upi_merchant_name !== undefined
        ? upi_merchant_name
        : existing?.upiMerchantName || DEFAULT_MERCHANT_NAME
    ).trim();
    const nextUpiEnabled = upi_enabled ?? existing?.upiEnabled ?? true;
    const nextRoutingMode = payment_routing_mode ?? (existing?.paymentRoutingMode === "same" ? "same" : "split");
    const nextDesktopGateway = desktop_gateway ?? existing?.desktopGateway ?? "payq";
    const nextMobileGateway = mobile_gateway ?? existing?.mobileGateway ?? "upi_qr";

    if (!validateUpiId(nextUpiId)) {
      throw new ApiError(422, "Enter a valid Merchant UPI ID (e.g. 9988324455@kotakbank)");
    }
    if (!nextMerchantName || nextMerchantName.length > 50) {
      throw new ApiError(422, "Merchant display name must be between 1 and 50 characters");
    }

    await prisma.platformSetting.upsert({
      where: { id: "platform" },
      update: {
        platformName: platform_name,
        supportEmail: support_email,
        supportPhone: support_phone,
        supportedCities: supported_cities,
        defaultCity: default_city,
        defaultMaxPerBooking: default_max_per_booking,
        socials,
        notifyOnBooking: notify_on_booking,
        upiId: nextUpiId,
        upiMerchantName: nextMerchantName,
        upiEnabled: nextUpiEnabled,
        paymentRoutingMode: nextRoutingMode,
        desktopGateway: nextDesktopGateway,
        mobileGateway: nextMobileGateway,
      },
      create: {
        id: "platform",
        platformName: platform_name,
        supportEmail: support_email,
        supportPhone: support_phone,
        supportedCities: supported_cities,
        defaultCity: default_city,
        defaultMaxPerBooking: default_max_per_booking,
        socials,
        notifyOnBooking: notify_on_booking,
        upiId: nextUpiId,
        upiMerchantName: nextMerchantName,
        upiEnabled: nextUpiEnabled,
        paymentRoutingMode: nextRoutingMode,
        desktopGateway: nextDesktopGateway,
        mobileGateway: nextMobileGateway,
      },
    });

    const prevUpiId = existing?.upiId || DEFAULT_UPI_ID;
    const prevMerchantName = existing?.upiMerchantName || DEFAULT_MERCHANT_NAME;
    const prevUpiEnabled = existing?.upiEnabled ?? true;

    if (
      prevUpiId !== nextUpiId ||
      prevMerchantName !== nextMerchantName ||
      prevUpiEnabled !== nextUpiEnabled
    ) {
      await audit(member, "settings.payment_config_update", "platform", {
        previous_upi_id: prevUpiId,
        new_upi_id: nextUpiId,
        previous_merchant_name: prevMerchantName,
        new_merchant_name: nextMerchantName,
        previous_upi_enabled: prevUpiEnabled,
        new_upi_enabled: nextUpiEnabled,
      });
    }

    await audit(member, "settings.update", "platform");

    return GET(request);
  } catch (err) {
    return handleApiError(err);
  }
}
