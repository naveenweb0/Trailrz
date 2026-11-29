import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  CLEANUP_CATEGORIES,
  CLEANUP_CATEGORY_IDS,
  CLEANUP_CATEGORY_MAP,
  resolveCleanupPlan,
} from "@/lib/database-cleanup";

describe("Selective Database Cleanup", () => {
  test("all 12 required categories are defined with descriptions", () => {
    assert.equal(CLEANUP_CATEGORY_IDS.length, 12);
    assert.equal(CLEANUP_CATEGORIES.length, 12);
    for (const id of CLEANUP_CATEGORY_IDS) {
      const meta = CLEANUP_CATEGORY_MAP[id];
      assert.ok(meta, `Missing metadata for ${id}`);
      assert.ok(meta.label.length > 0);
      assert.ok(meta.description.length > 0);
    }
  });

  test("1. selecting Bookings includes only booking dependents and excludes Events/Customers", () => {
    const plan = resolveCleanupPlan(["bookings"]);
    assert.deepEqual(plan.selected, ["bookings"]);
    assert.deepEqual(
      plan.dependencies.map((d) => d.category),
      ["tickets", "payments", "notifications"]
    );
    assert.deepEqual(plan.effective, ["bookings", "tickets", "payments", "notifications"]);
    assert.equal(plan.effective.includes("events"), false);
    assert.equal(plan.effective.includes("ticket_types"), false);
    assert.equal(plan.effective.includes("customers"), false);
  });

  test("2. selecting Customers does not delete Events or Ticket Types", () => {
    const plan = resolveCleanupPlan(["customers"]);
    assert.deepEqual(plan.selected, ["customers"]);
    assert.deepEqual(
      plan.dependencies.map((d) => d.category),
      ["bookings", "tickets", "payments", "notifications"]
    );
    assert.equal(plan.effective.includes("events"), false);
    assert.equal(plan.effective.includes("ticket_types"), false);
    assert.equal(plan.effective.includes("gate_scans"), false);
  });

  test("3. selecting Events explicitly surfaces dependent records and never wipes Customers or Logs", () => {
    const plan = resolveCleanupPlan(["events"]);
    assert.deepEqual(plan.selected, ["events"]);
    assert.deepEqual(
      plan.dependencies.map((d) => d.category),
      ["ticket_types", "bookings", "tickets", "payments", "notifications"]
    );
    assert.equal(plan.effective.includes("customers"), false);
    assert.equal(plan.effective.includes("gate_scans"), false);
    assert.equal(plan.effective.includes("subscribers"), false);
    assert.equal(plan.effective.includes("audit_logs"), false);
  });

  test("4. selecting multiple leaf categories deletes only those exact categories", () => {
    const plan = resolveCleanupPlan(["gate_scans", "subscribers", "contact_messages", "audit_logs"]);
    assert.equal(plan.dependencies.length, 0);
    assert.deepEqual(plan.effective, [
      "gate_scans",
      "subscribers",
      "contact_messages",
      "audit_logs",
    ]);
  });

  test("5. selecting nothing yields empty plan and ignores unknown categories", () => {
    const emptyPlan = resolveCleanupPlan([]);
    assert.deepEqual(emptyPlan.selected, []);
    assert.deepEqual(emptyPlan.dependencies, []);
    assert.deepEqual(emptyPlan.effective, []);

    const invalidPlan = resolveCleanupPlan(["users" as any, "unknown" as any]);
    assert.deepEqual(invalidPlan.selected, []);
    assert.deepEqual(invalidPlan.effective, []);
  });

  test("6. explicitly selecting dependencies removes them from unapproved dependencies list", () => {
    const plan = resolveCleanupPlan(["bookings", "tickets", "payments", "notifications"]);
    assert.equal(plan.dependencies.length, 0);
    assert.deepEqual(plan.effective, ["bookings", "tickets", "payments", "notifications"]);
  });
});
