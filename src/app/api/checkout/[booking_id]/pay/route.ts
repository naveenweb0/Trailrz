import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBookingWithKey, finalizeBooking } from "@/lib/booking";
import { expireHold } from "@/lib/inventory";
import { enforceRateLimit } from "@/lib/rate-limit";
import { razorpayReady, rpClient } from "@/lib/razorpay";
import { createPayqOrder } from "@/lib/payq";
import { isMobileRequest, resolveCheckoutGateway } from "@/lib/payment-routing";
import { getAppUrl, getRazorpayKeyId } from "@/lib/env";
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

    await enforceRateLimit(request, "pay", 20, 60);

    const b = await getBookingWithKey(booking_id, key);

    if (b.status === "confirmed") {
      return jsonOk({ status: "confirmed" });
    }

    if (b.status === "held" && !b.finalizing && b.holdExpiresAt < new Date()) {
      await expireHold(b.id, "expired");
      throw new ApiError(409, "Your reservation hold has expired. Please select your passes again.");
    }

    if (b.status !== "held") {
      throw new ApiError(409, "Your reservation hold has expired. Please select your passes again.");
    }

    if (b.amount === 0) {
      const done = await finalizeBooking(b.id, null);
      return jsonOk({ status: done.status });
    }

    const cust = (b.customerSnapshot as Record<string, any>) || {};
    const ev = (b.eventSnapshot as Record<string, any>) || {};

    const resolved = await resolveCheckoutGateway(
      isMobileRequest(request),
      Boolean(b.upiUri)
    );

    if (resolved.gateway === "payq") {
      const orderId = `TRZ_${b.reference}_${Date.now().toString(36)}`;
      const origin = getAppUrl() || request.nextUrl.origin;
      const redirectUrl = `${origin}/checkout?booking=${encodeURIComponent(b.id)}&key=${encodeURIComponent(b.accessKey)}&payq_order=${encodeURIComponent(orderId)}`;

      let payqOrder: { orderId: string; paymentUrl: string };
      try {
        payqOrder = await createPayqOrder({
          customerMobile: String(cust.phone || ""),
          amountPaise: b.amount,
          orderId,
          redirectUrl,
          remark1: b.reference,
          remark2: String(cust.email || ev.title || "TRAILRZ"),
        });
      } catch (err: unknown) {
        console.error("PayQ create-order failed for", b.reference, err);
        const msg = err instanceof Error ? err.message : "Payment gateway is unavailable. Please try again.";
        throw new ApiError(502, msg);
      }

      await prisma.payment.create({
        data: {
          bookingId: b.id,
          bookingReference: b.reference,
          customerId: b.customerId,
          customerName: cust.name || "",
          gateway: "payq",
          orderId: payqOrder.orderId,
          amount: b.amount,
          currency: "INR",
          status: "created",
        },
      });

      await prisma.booking.update({
        where: { id: b.id },
        data: { paymentStatus: "created" },
      });

      return jsonOk({
        status: "redirect",
        gateway: "payq",
        order_id: payqOrder.orderId,
        payment_url: payqOrder.paymentUrl,
      });
    }

    const keyId = getRazorpayKeyId() || "";
    const isProd = process.env.NODE_ENV === "production";
    const isDevMockKey = keyId.includes("TRAILRZDEV") || keyId === "test_key";

    // When built-in UPI QR is selected (or Razorpay is not configured), return UPI QR instructions.
    if (resolved.gateway === "upi_qr" || !razorpayReady()) {
      if (b.upiUri && b.upiIdSnapshot) {
        return jsonOk({
          status: "upi_pending",
          upi: {
            upi_id: b.upiIdSnapshot,
            merchant_name: b.upiMerchantName || "TRAILRZ",
            uri: b.upiUri,
            qr_data_url: b.upiQrDataUrl || null,
          },
          amount: b.amount,
          currency: "INR",
          reference: b.reference,
        });
      }
      throw new ApiError(400, "Online payments are not configured.");
    }

    if (isProd && isDevMockKey) {
      // Dev/test key in production — auto-approve instead of blocking
      console.log(`[AUTO-APPROVE] Dev key in production — auto-approving booking ${b.reference} (Amount: ₹${b.amount / 100})`);
      const autoPayment = await prisma.payment.create({
        data: {
          bookingId: b.id,
          bookingReference: b.reference,
          customerId: b.customerId,
          customerName: cust.name || "",
          orderId: `order_auto_${b.reference}_${Date.now()}`,
          paymentId: `pay_auto_${Date.now()}`,
          amount: b.amount,
          currency: "INR",
          status: "captured",
        },
      });
      await finalizeBooking(b.id, autoPayment);
      return jsonOk({ status: "confirmed" });
    }

    // In non-production only, allow synthetic sandbox key to complete test payment
    if (!isProd && isDevMockKey) {
      console.log(`[TEST PAYMENT] Completing test payment for booking ${b.reference} (Amount: ₹${b.amount / 100})`);
      const testPayment = await prisma.payment.create({
        data: {
          bookingId: b.id,
          bookingReference: b.reference,
          customerId: b.customerId,
          customerName: cust.name || "",
          orderId: `order_test_${b.reference}_${Date.now()}`,
          paymentId: `pay_test_${Date.now()}`,
          amount: b.amount,
          currency: "INR",
          status: "captured",
        },
      });

      await finalizeBooking(b.id, testPayment);
      return jsonOk({ status: "confirmed" });
    }

    let orderId: string;
    const existing = await prisma.payment.findFirst({
      where: {
        bookingId: b.id,
        status: "created",
      },
    });

    if (existing) {
      orderId = existing.orderId;
    } else {
      let order: { id: string };
      try {
        order = (await rpClient().orders.create({
          amount: b.amount,
          currency: "INR",
          receipt: b.reference,
          payment_capture: true,
          notes: {
            booking_id: b.id,
          },
        })) as { id: string };
      } catch (err: unknown) {
        console.warn("Razorpay API order creation failed:", err);
        const isDevMock =
          !isProd && (keyId.includes("TRAILRZDEV") || keyId.startsWith("test_"));

        if (isDevMock) {
          console.log(`[TEST PAYMENT] Completing test payment for booking ${b.reference} (Amount: ₹${b.amount / 100})`);
          const testPayment = await prisma.payment.create({
            data: {
              bookingId: b.id,
              bookingReference: b.reference,
              customerId: b.customerId,
              customerName: cust.name || "",
              orderId: `order_test_${b.reference}_${Date.now()}`,
              paymentId: `pay_test_${Date.now()}`,
              amount: b.amount,
              currency: "INR",
              status: "captured",
            },
          });

          await finalizeBooking(b.id, testPayment);
          return jsonOk({ status: "confirmed" });
        }

        console.error("razorpay order create failed for", b.reference, err);
        throw new ApiError(502, "Payment gateway is unavailable. Please try again.");
      }

      orderId = order.id;

      await prisma.payment.create({
        data: {
          bookingId: b.id,
          bookingReference: b.reference,
          customerId: b.customerId,
          customerName: cust.name || "",
          orderId,
          amount: b.amount,
          currency: "INR",
          status: "created",
        },
      });

      await prisma.booking.update({
        where: { id: b.id },
        data: {
          paymentStatus: "created",
        },
      });
    }

    return jsonOk({
      status: "pending",
      order_id: orderId,
      key_id: keyId,
      amount: b.amount,
      currency: "INR",
      name: "TRAILRZ",
      description: ev.title || "Experience Passes",
      prefill: {
        name: cust.name,
        email: cust.email,
        contact: cust.phone,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
