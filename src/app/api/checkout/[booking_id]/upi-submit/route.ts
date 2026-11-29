import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getBookingWithKey } from "@/lib/booking";
import { expireHold } from "@/lib/inventory";
import { enforceRateLimit } from "@/lib/rate-limit";
import { normalizeUtr } from "@/lib/upi";
import { jsonOk, handleApiError, ApiError } from "@/lib/api-response";

const submitSchema = z.object({
  utr: z.string().min(1),
});

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ booking_id: string }> }
) {
  try {
    const { booking_id } = await params;
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key") || request.headers.get("x-booking-key");

    await enforceRateLimit(request, "upi_submit", 15, 60);

    const b = await getBookingWithKey(booking_id, key);

    if (b.status === "confirmed") {
      return jsonOk({ status: "confirmed", reference: b.reference });
    }

    if (
      b.status === "held" &&
      !b.finalizing &&
      b.paymentStatus !== "pending_verification" &&
      b.holdExpiresAt < new Date()
    ) {
      await expireHold(b.id, "expired");
      throw new ApiError(409, "Your reservation hold has expired. Please select your passes again.");
    }

    if (b.status !== "held") {
      throw new ApiError(409, "Your reservation hold has expired. Please select your passes again.");
    }

    if (b.amount <= 0) {
      throw new ApiError(400, "No payment is required for free passes.");
    }

    if (!b.upiUri || !b.upiIdSnapshot) {
      throw new ApiError(400, "UPI payment is not enabled for this booking.");
    }

    if (b.paymentStatus === "pending_verification") {
      throw new ApiError(409, "A UTR submission is already pending admin verification for this booking.");
    }

    const body = await request.json();
    const parsed = submitSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(422, "Enter your UPI Transaction Reference / UTR number.");
    }

    const utr = normalizeUtr(parsed.data.utr);
    if (!utr) {
      throw new ApiError(422, "Enter a valid UPI UTR / transaction reference (8–35 alphanumeric characters).");
    }

    // Prevent duplicate UTR usage across all payments
    const existingUtr = await prisma.payment.findUnique({
      where: { utr },
      select: { id: true, bookingId: true },
    });
    if (existingUtr) {
      throw new ApiError(
        409,
        existingUtr.bookingId === b.id
          ? "This UTR has already been submitted for this booking."
          : "This UTR / transaction reference has already been used for another booking."
      );
    }

    const cust = (b.customerSnapshot as Record<string, any>) || {};
    const orderId = `upi_${b.reference}_${Date.now()}`;

    const payment = await prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          bookingId: b.id,
          bookingReference: b.reference,
          customerId: b.customerId,
          customerName: cust.name || "",
          gateway: "upi_qr",
          orderId,
          paymentId: utr,
          utr,
          upiIdSnapshot: b.upiIdSnapshot,
          amount: b.amount, // Always use server-validated booking amount
          currency: "INR",
          status: "pending_verification",
          verifiedBy: null,
        },
      });

      await tx.booking.update({
        where: { id: b.id },
        data: {
          paymentStatus: "pending_verification",
          paymentId: created.id,
          updatedAt: new Date(),
        },
      });

      return created;
    });

    return jsonOk({
      status: "pending_verification",
      payment_id: payment.id,
      utr,
      amount: b.amount,
      reference: b.reference,
      upi_id: b.upiIdSnapshot,
      message: "UTR submitted. Your passes will be issued once an administrator verifies the payment.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
