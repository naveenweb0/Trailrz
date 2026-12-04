import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBookingWithKey, finalizeBooking } from "@/lib/booking";
import { checkPayqOrderStatus, payqReady } from "@/lib/payq";
import { jsonOk, handleApiError, ApiError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ booking_id: string }> }
) {
  try {
    const { booking_id } = await params;
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key") || request.headers.get("x-booking-key");

    const b = await getBookingWithKey(booking_id, key);
    if (!payqReady()) {
      throw new ApiError(400, "PayQ gateway is not configured");
    }

    const body = await request.json().catch(() => ({}));
    const requestedOrderId = typeof body?.order_id === "string" ? body.order_id.trim() : "";

    const p = await prisma.payment.findFirst({
      where: {
        bookingId: b.id,
        gateway: "payq",
        ...(requestedOrderId ? { orderId: requestedOrderId } : {}),
      },
      orderBy: { createdAt: "desc" },
    });

    if (!p) {
      throw new ApiError(404, "PayQ payment order not found");
    }

    if (b.status === "confirmed" && p.status === "paid") {
      return jsonOk({ status: "confirmed", reference: b.reference });
    }

    let statusRes;
    try {
      statusRes = await checkPayqOrderStatus(p.orderId);
    } catch {
      throw new ApiError(
        502,
        "Could not confirm payment with PayQ yet. Please wait a moment and check again."
      );
    }

    const topStatus = String(statusRes.status || "").toUpperCase();
    const innerStatus = String(statusRes.result?.status || "").toUpperCase();
    const txnStatus = String(statusRes.result?.txnStatus || "").toUpperCase();
    const isCompleted =
      topStatus === "COMPLETED" ||
      innerStatus === "SUCCESS" ||
      txnStatus === "COMPLETED";

    if (!isCompleted) {
      if (topStatus === "FAILURE" || innerStatus === "FAILED") {
        await prisma.payment.updateMany({
          where: { id: p.id, status: "created" },
          data: { status: "failed", updatedAt: new Date() },
        });
        return jsonOk({
          status: "failed",
          message: statusRes.message || "Payment was not completed. You can try again.",
        });
      }
      return jsonOk({
        status: "pending",
        message: "Payment is still being confirmed. Please wait a few seconds.",
      });
    }

    const reportedPaise = Math.round(Number(statusRes.result?.amount ?? 0) * 100);
    if (reportedPaise !== p.amount) {
      throw new ApiError(400, "Payment amount mismatch");
    }

    const utr = statusRes.result?.utr ? String(statusRes.result.utr).trim() : null;
    const payId = utr || p.orderId;

    await prisma.payment.updateMany({
      where: { id: p.id, status: { notIn: ["paid", "refunded"] } },
      data: {
        status: "paid",
        paymentId: payId,
        ...(utr ? { utr } : {}),
        verifiedBy: "payq_status_api",
        updatedAt: new Date(),
      },
    });

    const done = await finalizeBooking(b.id, { id: payId });

    return jsonOk({
      status: done.status,
      reference: done.reference,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
