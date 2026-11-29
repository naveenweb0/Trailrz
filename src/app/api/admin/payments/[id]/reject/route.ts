import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { STAFF } from "@/lib/constants";
import { audit } from "@/lib/audit";
import { jsonOk, handleApiError, ApiError } from "@/lib/api-response";

const rejectSchema = z.object({
  reason: z.string().max(300).optional(),
});

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const member = await requireRole(request, ...STAFF);
    const { id } = await params;

    const body = await request.json().catch(() => ({}));
    const parsed = rejectSchema.safeParse(body);
    const reason =
      (parsed.success && parsed.data.reason?.trim()) ||
      "UTR could not be verified against merchant transaction records";

    const payment = await prisma.payment.findUnique({
      where: { id },
    });

    if (!payment) {
      throw new ApiError(404, "Payment record not found");
    }

    if (payment.gateway !== "upi_qr") {
      throw new ApiError(400, "Only manual UPI QR payments can be rejected here");
    }

    if (payment.status !== "pending_verification") {
      throw new ApiError(409, `Cannot reject a payment in "${payment.status}" status`);
    }

    await prisma.$transaction(async (tx) => {
      const res = await tx.payment.updateMany({
        where: {
          id: payment.id,
          status: "pending_verification",
        },
        data: {
          status: "failed",
          lastError: reason,
          verifiedBy: member.email || member.userId,
          updatedAt: new Date(),
        },
      });
      if (res.count === 0) {
        throw new ApiError(409, "Payment was already processed by another administrator");
      }

      await tx.booking.updateMany({
        where: {
          id: payment.bookingId,
          status: "held",
        },
        data: {
          paymentStatus: "failed",
          updatedAt: new Date(),
        },
      });
    });

    await audit(member, "payment.upi_reject", payment.id, {
      booking_id: payment.bookingId,
      booking_reference: payment.bookingReference,
      utr: payment.utr,
      reason,
    });

    return jsonOk({
      status: "failed",
      reason,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
