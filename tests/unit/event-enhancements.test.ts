import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  calculateBundleQuantityPrice,
  generateBundleSchedule,
  getTierQuantityPrice,
  validateBundlePricing,
} from "@/lib/pricing";
import { tierPublic } from "@/lib/public-events";
import { findIndianCity, searchIndianCities, INDIAN_CITIES } from "@/lib/indian-cities";

describe("Advanced Ticket Bundle Pricing", () => {
  test("applies special discount only on 2-ticket bundle and fixed per-ticket price for 3+ tickets up to maximum booking limit", () => {
    // Example: 1 Ticket = ₹70 (7000p), 2 Tickets = ₹100 (10000p), 3+ Tickets = ₹50/ticket (5000p)
    const tier = {
      price: 7000,
      bundleEnabled: true,
      twoTicketPrice: 10000,
      bundleRule: { threePlusUnitPrice: 5000 },
      maxPerBooking: 10,
    };

    // Expected:
    // 1 = ₹70
    // 2 = ₹100
    // 3 = ₹150
    // 4 = ₹200
    // 5 = ₹250
    // 6 = ₹300
    // 7 = ₹350
    // 8 = ₹400
    // 9 = ₹450
    // 10 = ₹500
    assert.equal(calculateBundleQuantityPrice(tier, 1), 7000);
    assert.equal(calculateBundleQuantityPrice(tier, 2), 10000);
    assert.equal(calculateBundleQuantityPrice(tier, 3), 15000);
    assert.equal(calculateBundleQuantityPrice(tier, 4), 20000);
    assert.equal(calculateBundleQuantityPrice(tier, 5), 25000);
    assert.equal(calculateBundleQuantityPrice(tier, 6), 30000);
    assert.equal(calculateBundleQuantityPrice(tier, 7), 35000);
    assert.equal(calculateBundleQuantityPrice(tier, 8), 40000);
    assert.equal(calculateBundleQuantityPrice(tier, 9), 45000);
    assert.equal(calculateBundleQuantityPrice(tier, 10), 50000);

    // Maximum booking limit boundary (50 tickets)
    const maxTier = { ...tier, maxPerBooking: 50 };
    assert.equal(calculateBundleQuantityPrice(maxTier, 50), 50 * 5000);

    const schedule = generateBundleSchedule(tier);
    assert.equal(schedule.length, 10);
    assert.deepEqual(
      schedule.map((s) => s.price),
      [7000, 10000, 15000, 20000, 25000, 30000, 35000, 40000, 45000, 50000]
    );
    assert.deepEqual(
      schedule.map((s) => s.perTicket),
      [7000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000]
    );
  });

  test("tierPublic resolves exact server prices for 1..maxPerBooking and getTierQuantityPrice trusts server", () => {
    const dbTier = {
      id: "tier-1",
      name: "General Entry",
      description: "",
      price: 7000,
      bundleEnabled: true,
      twoTicketPrice: 10000,
      bundlePrices: {},
      bundleRule: { threePlusUnitPrice: 5000 },
      capacity: 100,
      sold: 0,
      reserved: 0,
      maxPerBooking: 6,
      saleStartsAt: null,
      saleEndsAt: null,
      active: true,
    };

    const pub = tierPublic(dbTier);
    assert.deepEqual(pub.resolved_prices, {
      "1": 7000,
      "2": 10000,
      "3": 15000,
      "4": 20000,
      "5": 25000,
      "6": 30000,
    });

    for (let q = 1; q <= 6; q++) {
      assert.equal(
        getTierQuantityPrice(pub, q),
        (pub.resolved_prices as Record<string, number>)[String(q)]
      );
    }

    // Updated 3+ per-ticket price reflected immediately
    const updatedPub = tierPublic({
      ...dbTier,
      bundleRule: { threePlusUnitPrice: 6000 },
    });
    assert.equal(getTierQuantityPrice(updatedPub, 2), 10000);
    assert.equal(getTierQuantityPrice(updatedPub, 3), 18000);
    assert.equal(getTierQuantityPrice(updatedPub, 4), 24000);
  });

  test("falls back to linear multiplication when bundle pricing is disabled", () => {
    const tier = {
      price: 7000,
      bundleEnabled: false,
      twoTicketPrice: 10000,
      bundleRule: { threePlusUnitPrice: 5000 },
      maxPerBooking: 10,
    };

    for (let q = 1; q <= 10; q++) {
      assert.equal(calculateBundleQuantityPrice(tier, q), 7000 * q);
    }
  });

  test("validates non-negative prices, required bundle fields, and maxPerBooking bounds", () => {
    assert.equal(
      validateBundlePricing({
        price: 7000,
        bundleEnabled: true,
        twoTicketPrice: 10000,
        maxPerBooking: 6,
        bundleRule: { threePlusUnitPrice: 5000 },
      }),
      null
    );

    assert.ok(
      validateBundlePricing({
        price: -100,
        bundleEnabled: false,
        maxPerBooking: 5,
      })?.includes("0 or greater")
    );

    assert.ok(
      validateBundlePricing({
        price: 7000,
        bundleEnabled: true,
        twoTicketPrice: 10000,
        maxPerBooking: 1,
      })?.includes("at least 2")
    );

    assert.ok(
      validateBundlePricing({
        price: 7000,
        bundleEnabled: true,
        twoTicketPrice: null,
        maxPerBooking: 5,
        bundleRule: { threePlusUnitPrice: 5000 },
      })?.includes("2-ticket bundle price must be 0 or greater")
    );

    assert.ok(
      validateBundlePricing({
        price: 7000,
        bundleEnabled: true,
        twoTicketPrice: 10000,
        maxPerBooking: 5,
        bundleRule: { threePlusUnitPrice: null },
      })?.includes("3+ tickets must be 0 or greater")
    );

    assert.ok(
      validateBundlePricing({
        price: 7000,
        bundleEnabled: true,
        twoTicketPrice: 10000,
        maxPerBooking: 5,
        bundleRule: { threePlusUnitPrice: -10 },
      })?.includes("0 or greater")
    );
  });
});

describe("Indian Cities Dataset & Search", () => {
  test("includes required major Indian cities with state and coordinates", () => {
    const required = [
      "Chandigarh",
      "Mohali",
      "Panchkula",
      "Delhi",
      "Mumbai",
      "Bengaluru",
      "Hyderabad",
      "Pune",
      "Jaipur",
      "Amritsar",
      "Ludhiana",
      "Patiala",
    ];
    for (const name of required) {
      const found = findIndianCity(name);
      assert.ok(found, `Expected city ${name} to be present`);
      assert.ok(found.state.length > 0);
      assert.ok(Number.isFinite(found.lat));
      assert.ok(Number.isFinite(found.lng));
    }
    assert.ok(INDIAN_CITIES.length >= 90);
  });

  test("searches by city name, alias, and state", () => {
    assert.equal(searchIndianCities("chandigarh")[0]?.city, "Chandigarh");
    assert.equal(searchIndianCities("Bangalore")[0]?.city, "Bengaluru");
    const punjabCities = searchIndianCities("Punjab");
    assert.ok(punjabCities.some((c) => c.city === "Amritsar"));
    assert.ok(punjabCities.some((c) => c.city === "Ludhiana"));
  });
});
