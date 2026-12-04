import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBookingWithKey, bookingPublic } from "@/lib/booking";
import { expireHold } from "@/lib/inventory";
import { isMobileRequest, resolveCheckoutGateway } from "@/lib/payment-routing";
import { jsonOk, handleApiError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ booking_id: string }> }
) {
  try {
    const { booking_id } = await params;
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key") || request.headers.get("x-booking-key");

    let b = await getBookingWithKey(booking_id, key);

    if (
      b.status === "held" &&
      !b.finalizing &&
      b.paymentStatus !== "pending_verification" &&
      b.holdExpiresAt < new Date()
    ) {
      const expired = await expireHold(b.id, "expired");
      if (expired) {
        b = { ...b, status: "expired" };
      }
    }

    const latestUpiPayment =
      b.paymentStatus === "pending_verification" || b.paymentStatus === "failed"
        ? await prisma.payment.findFirst({
            where: { bookingId: b.id, gateway: "upi_qr" },
            orderBy: { createdAt: "desc" },
            select: { utr: true, status: true, lastError: true },
          })
        : null;

    const resolved = await resolveCheckoutGateway(
      isMobileRequest(request),
      Boolean(b.upiUri)
    );

    return jsonOk({
      ...bookingPublic(b),
      payment_required: b.amount > 0,
      payments_enabled: Boolean(resolved.gateway),
      active_gateway: resolved.gateway,
      payq_enabled: resolved.gateway === "payq",
      upi_payment: latestUpiPayment,
      server_now: new Date().toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
