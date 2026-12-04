import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { finalizeBooking } from "@/lib/booking";
import { getPayqWebhookSecret } from "@/lib/env";
import { verifyPayqWebhookHash } from "@/lib/payq";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const secret = getPayqWebhookSecret();
    if (!secret) {
      return NextResponse.json({ status: "not_configured" }, { status: 503 });
    }

    const rawBody = await request.text();
    const { valid, params } = verifyPayqWebhookHash(rawBody, secret);

    if (!valid) {
      return NextResponse.json({ status: "invalid_signature" }, { status: 401 });
    }

    const status = String(params.get("status") || "").toUpperCase();
    const orderId = String(params.get("order_id") || "").trim();
    const utr = String(params.get("utr") || "").trim() || null;
    const amountPaise = Math.round(Number(params.get("amount") || 0) * 100);

    if (!orderId) {
      return NextResponse.json({ status: "missing_order_id" }, { status: 400 });
    }

    const eventId = `payq_${orderId}_${status}`;
    const existingEvent = await prisma.webhookEvent.findUnique({
      where: { id: eventId },
    });
    if (existingEvent) {
      return NextResponse.json({ status: "success" }, { status: 200 });
    }

    const p = await prisma.payment.findUnique({
      where: { orderId },
    });

    if (p && status === "SUCCESS" && amountPaise === p.amount) {
      const payId = utr || orderId;
      await prisma.payment.updateMany({
        where: { id: p.id, status: { notIn: ["paid", "refunded"] } },
        data: {
          status: "paid",
          paymentId: payId,
          ...(utr ? { utr } : {}),
          verifiedBy: "webhook:payq",
          updatedAt: new Date(),
        },
      });
      await finalizeBooking(p.bookingId, { id: payId });
    } else if (p && status !== "SUCCESS" && status !== "PENDING" && p.status === "created") {
      await prisma.payment.updateMany({
        where: { id: p.id, status: "created" },
        data: {
          status: "failed",
          updatedAt: new Date(),
        },
      });
    }

    await prisma.webhookEvent
      .create({
        data: { id: eventId },
      })
      .catch(() => {});

    return NextResponse.json({ status: "success" }, { status: 200 });
  } catch (err) {
    console.error("PayQ webhook error:", err);
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}
