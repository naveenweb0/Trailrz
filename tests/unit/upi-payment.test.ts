import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_UPI_ID,
  DEFAULT_MERCHANT_NAME,
  validateUpiId,
  normalizeUtr,
  buildUpiUri,
} from "@/lib/upi";
import { generateUpiQrDataUrl } from "@/lib/upi-server";
import { bookingPublic } from "@/lib/booking";

describe("Dynamic UPI QR & Admin UPI Management", () => {
  test("initial default merchant UPI ID and display name match requirements", () => {
    assert.equal(DEFAULT_UPI_ID, "9988324455@kotakbank");
    assert.equal(DEFAULT_MERCHANT_NAME, "TRAILRZ");
  });

  test("validates UPI ID format accurately", () => {
    assert.equal(validateUpiId("9988324455@kotakbank"), true);
    assert.equal(validateUpiId("trailrz.events@okicici"), true);
    assert.equal(validateUpiId("merchant_01@ybl"), true);

    assert.equal(validateUpiId(""), false);
    assert.equal(validateUpiId("invalid-upi"), false);
    assert.equal(validateUpiId("@kotakbank"), false);
    assert.equal(validateUpiId("9988324455@"), false);
    assert.equal(validateUpiId("bad space@ybl"), false);
    assert.equal(validateUpiId("a@b"), false);
  });

  test("validates and normalizes UTR / transaction reference", () => {
    assert.equal(normalizeUtr(" 4332 1984 7512 "), "433219847512");
    assert.equal(normalizeUtr("utr123456789abc"), "UTR123456789ABC");
    assert.equal(normalizeUtr("12345"), null);
    assert.equal(normalizeUtr("bad@utr#123"), null);
  });

  test("builds amount-specific UPI URI with merchant name and booking reference", () => {
    const uri = buildUpiUri({
      upiId: "9988324455@kotakbank",
      merchantName: "TRAILRZ",
      amountPaise: 74900, // ₹749
      bookingReference: "TRL-BOOKING-00125",
    });

    assert.ok(uri.startsWith("upi://pay?"));
    const params = new URLSearchParams(uri.replace("upi://pay?", ""));
    assert.equal(params.get("pa"), "9988324455@kotakbank");
    assert.equal(params.get("pn"), "TRAILRZ");
    assert.equal(params.get("am"), "749.00");
    assert.equal(params.get("cu"), "INR");
    assert.equal(params.get("tr"), "TRL-BOOKING-00125");
    assert.equal(params.get("tn"), "TRAILRZ TRL-BOOKING-00125");
  });

  test("generates distinct PNG QR data URLs per booking and amount", async () => {
    const uri1 = buildUpiUri({
      upiId: "9988324455@kotakbank",
      merchantName: "TRAILRZ",
      amountPaise: 74900,
      bookingReference: "TRZ-AAA111",
    });
    const uri2 = buildUpiUri({
      upiId: "9988324455@kotakbank",
      merchantName: "TRAILRZ",
      amountPaise: 149900,
      bookingReference: "TRZ-BBB222",
    });

    const qr1 = await generateUpiQrDataUrl(uri1);
    const qr2 = await generateUpiQrDataUrl(uri2);

    assert.ok(qr1.startsWith("data:image/png;base64,"));
    assert.ok(qr2.startsWith("data:image/png;base64,"));
    assert.notEqual(qr1, qr2);
  });

  test("existing bookings retain original UPI snapshot when merchant UPI ID changes", async () => {
    const oldBooking = {
      id: "bk-old",
      reference: "TRZ-OLD001",
      eventSnapshot: { title: "Night Walk" },
      eventId: "ev-1",
      items: [],
      amount: 74900,
      currency: "INR",
      status: "held",
      paymentStatus: "none",
      upiIdSnapshot: "9988324455@kotakbank",
      upiMerchantName: "TRAILRZ",
      upiUri: buildUpiUri({
        upiId: "9988324455@kotakbank",
        merchantName: "TRAILRZ",
        amountPaise: 74900,
        bookingReference: "TRZ-OLD001",
      }),
      upiQrDataUrl: "data:image/png;base64,OLD",
      customerSnapshot: { name: "A", email: "a@b.com", phone: "9999999999" },
      holdExpiresAt: new Date(Date.now() + 600000),
      createdAt: new Date(),
    };

    // Simulate admin changing UPI ID to updated@ybl for new booking
    const newBooking = {
      ...oldBooking,
      id: "bk-new",
      reference: "TRZ-NEW002",
      upiIdSnapshot: "updated@ybl",
      upiUri: buildUpiUri({
        upiId: "updated@ybl",
        merchantName: "TRAILRZ",
        amountPaise: 74900,
        bookingReference: "TRZ-NEW002",
      }),
      upiQrDataUrl: "data:image/png;base64,NEW",
    };

    const pubOld = bookingPublic(oldBooking);
    const pubNew = bookingPublic(newBooking);

    assert.equal(pubOld.upi?.upi_id, "9988324455@kotakbank");
    assert.ok(pubOld.upi?.uri.includes("9988324455%40kotakbank"));

    assert.equal(pubNew.upi?.upi_id, "updated@ybl");
    assert.ok(pubNew.upi?.uri.includes("updated%40ybl"));
  });
});
