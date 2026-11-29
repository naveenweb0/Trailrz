import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { STAFF } from "@/lib/constants";
import { finalizeBooking } from "@/lib/booking";
import { audit } from "@/lib/audit";
import { jsonOk, handleApiError, ApiError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const member = await requireRole(request, ...STAFF);
    const { id } = await params;

    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { booking: true },
    });

    if (!payment) {
      throw new ApiError(404, "Payment record not found");
    }

    if (payment.gateway !== "upi_qr") {
      throw new ApiError(400, "Only manual UPI QR payments can be approved here");
    }

    if (payment.status === "paid") {
      return jsonOk({
        status: "paid",
        booking_status: payment.booking.status,
        reference: payment.bookingReference,
      });
    }

    if (payment.status !== "pending_verification") {
      throw new ApiError(409, `Cannot approve a payment in "${payment.status}" status`);
    }

    // Backend amount validation
    if (payment.amount !== payment.booking.amount || payment.amount <= 0) {
      throw new ApiError(422, "Payment amount does not match the booking amount");
    }

    const updated = await prisma.payment.updateMany({
      where: {
        id: payment.id,
        status: "pending_verification",
      },
      data: {
        status: "paid",
        verifiedBy: member.email || member.userId,
        updatedAt: new Date(),
      },
    });

    if (updated.count === 0) {
      throw new ApiError(409, "Payment was already processed by another administrator");
    }

    const confirmedBooking = await finalizeBooking(payment.bookingId, { id: payment.id });

    await audit(member, "payment.upi_approve", payment.id, {
      booking_id: payment.bookingId,
      booking_reference: payment.bookingReference,
      utr: payment.utr,
      amount: payment.amount,
      upi_id_snapshot: payment.upiIdSnapshot,
    });

    return jsonOk({
      status: "paid",
      booking_status: confirmedBooking.status,
      reference: payment.bookingReference,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
