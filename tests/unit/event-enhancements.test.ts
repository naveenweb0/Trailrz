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
  test("applies special discount only on 2-ticket bundle and fixed per-ticket price for 3+ tickets", () => {
    // Example: 1 Ticket = ₹70 (7000p), 2 Tickets = ₹100 (10000p), 3+ Tickets = ₹50/ticket (5000p)
    const tier = {
      price: 7000,
      bundleEnabled: true,
      twoTicketPrice: 10000,
      bundleRule: { threePlusUnitPrice: 5000 },
      maxPerBooking: 6,
    };

    assert.equal(calculateBundleQuantityPrice(tier, 1), 7000);
    assert.equal(calculateBundleQuantityPrice(tier, 2), 10000);
    assert.equal(calculateBundleQuantityPrice(tier, 3), 15000);
    assert.equal(calculateBundleQuantityPrice(tier, 4), 20000);
    assert.equal(calculateBundleQuantityPrice(tier, 5), 25000);
    assert.equal(calculateBundleQuantityPrice(tier, 6), 30000);

    const schedule = generateBundleSchedule(tier);
    assert.equal(schedule.length, 6);
    assert.deepEqual(
      schedule.map((s) => s.price),
      [7000, 10000, 15000, 20000, 25000, 30000]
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
      maxPerBooking: 4,
    };

    assert.equal(calculateBundleQuantityPrice(tier, 1), 7000);
    assert.equal(calculateBundleQuantityPrice(tier, 2), 14000);
    assert.equal(calculateBundleQuantityPrice(tier, 3), 21000);
    assert.equal(calculateBundleQuantityPrice(tier, 4), 28000);
  });

  test("validates non-negative prices and maxPerBooking bounds", () => {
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
