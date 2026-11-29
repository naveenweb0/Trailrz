import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { DEMO_EVENT_SLUG, ensureDemoEvent } from "@/lib/demo-event";
import {
  CLEANUP_CATEGORY_IDS,
  CLEANUP_CATEGORY_MAP,
  CleanupCategoryId,
  resolveCleanupPlan,
} from "@/lib/database-cleanup";
import { jsonOk, handleApiError, ApiError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

const clearSchema = z.object({
  categories: z.array(z.enum(CLEANUP_CATEGORY_IDS)).min(1, "Select at least one category to clear"),
  approved_dependencies: z.array(z.enum(CLEANUP_CATEGORY_IDS)).default([]),
  confirm: z.string(),
});

async function getCategoryCounts(): Promise<Record<CleanupCategoryId, number>> {
  const [
    events,
    ticket_types,
    bookings,
    tickets,
    payments,
    customers,
    notifications,
    gate_scans,
    subscribers,
    contact_messages,
    webhook_events,
    audit_logs,
  ] = await Promise.all([
    prisma.event.count({ where: { slug: { not: DEMO_EVENT_SLUG } } }),
    prisma.ticketType.count({ where: { event: { slug: { not: DEMO_EVENT_SLUG } } } }),
    prisma.booking.count(),
    prisma.ticket.count(),
    prisma.payment.count(),
    prisma.customer.count(),
    prisma.notification.count(),
    prisma.gateScan.count(),
    prisma.subscriber.count(),
    prisma.contactMessage.count(),
    prisma.webhookEvent.count(),
    prisma.auditLog.count(),
  ]);

  return {
    events,
    ticket_types,
    bookings,
    tickets,
    payments,
    customers,
    notifications,
    gate_scans,
    subscribers,
    contact_messages,
    webhook_events,
    audit_logs,
  };
}

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, "superadmin");

    const counts = await getCategoryCounts();
    const { searchParams } = new URL(request.url);
    const rawCats = searchParams.get("categories");

    if (!rawCats) {
      return jsonOk({ counts });
    }

    const requested = rawCats
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is CleanupCategoryId => s in CLEANUP_CATEGORY_MAP);

    const plan = resolveCleanupPlan(requested);
    return jsonOk({
      counts,
      selected: plan.selected,
      dependencies: plan.dependencies.map((d) => ({
        ...d,
        label: CLEANUP_CATEGORY_MAP[d.category].label,
        count: counts[d.category],
      })),
      effective: plan.effective.map((id) => ({
        category: id,
        label: CLEANUP_CATEGORY_MAP[id].label,
        count: counts[id],
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const member = await requireRole(request, "superadmin");

    const body = await request.json().catch(() => ({}));
    const parsed = clearSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid cleanup request");
    }

    if (parsed.data.confirm.trim() !== "DELETE") {
      throw new ApiError(400, 'Confirmation phrase "DELETE" is required');
    }

    const plan = resolveCleanupPlan(parsed.data.categories);
    const approvedSet = new Set<CleanupCategoryId>([
      ...plan.selected,
      ...parsed.data.approved_dependencies,
    ]);

    const unapproved = plan.dependencies.filter((d) => !approvedSet.has(d.category));
    if (unapproved.length > 0) {
      const names = unapproved.map((d) => CLEANUP_CATEGORY_MAP[d.category].label).join(", ");
      throw new ApiError(
        422,
        `Dependent categories must be approved before deletion: ${names}`
      );
    }

    const selectedSet = new Set<CleanupCategoryId>(plan.selected);
    const effectiveSet = new Set<CleanupCategoryId>(plan.effective);
    const nonDemoEventFilter = { slug: { not: DEMO_EVENT_SLUG } };

    // Determine whether booking/ticket/payment/notification deletions are global or scoped to non-demo events
    const clearAllBookings = selectedSet.has("bookings") || selectedSet.has("customers");
    const clearAllTickets = clearAllBookings || selectedSet.has("tickets");
    const clearAllPayments = clearAllBookings || selectedSet.has("payments");
    const clearAllNotifications = clearAllBookings || selectedSet.has("notifications");

    const deleted: Partial<Record<CleanupCategoryId, number>> = {};

    await prisma.$transaction(async (tx) => {
      if (effectiveSet.has("notifications")) {
        const res = await tx.notification.deleteMany(
          clearAllNotifications
            ? {}
            : { where: { booking: { event: nonDemoEventFilter } } }
        );
        deleted.notifications = res.count;
      }

      if (effectiveSet.has("payments")) {
        const res = await tx.payment.deleteMany(
          clearAllPayments
            ? {}
            : { where: { booking: { event: nonDemoEventFilter } } }
        );
        deleted.payments = res.count;
      }

      if (effectiveSet.has("tickets")) {
        const res = await tx.ticket.deleteMany(
          clearAllTickets
            ? {}
            : { where: { event: nonDemoEventFilter } }
        );
        deleted.tickets = res.count;
      }

      if (effectiveSet.has("bookings")) {
        const res = await tx.booking.deleteMany(
          clearAllBookings
            ? {}
            : { where: { event: nonDemoEventFilter } }
        );
        deleted.bookings = res.count;
      }

      if (effectiveSet.has("ticket_types")) {
        const res = await tx.ticketType.deleteMany({
          where: { event: nonDemoEventFilter },
        });
        deleted.ticket_types = res.count;
      }

      if (effectiveSet.has("events")) {
        const res = await tx.event.deleteMany({
          where: nonDemoEventFilter,
        });
        deleted.events = res.count;
      }

      if (effectiveSet.has("customers")) {
        const res = await tx.customer.deleteMany({});
        deleted.customers = res.count;
      }

      if (effectiveSet.has("gate_scans")) {
        const res = await tx.gateScan.deleteMany({});
        deleted.gate_scans = res.count;
      }

      if (effectiveSet.has("subscribers")) {
        const res = await tx.subscriber.deleteMany({});
        deleted.subscribers = res.count;
      }

      if (effectiveSet.has("contact_messages")) {
        const res = await tx.contactMessage.deleteMany({});
        deleted.contact_messages = res.count;
      }

      if (effectiveSet.has("webhook_events")) {
        const res = await tx.webhookEvent.deleteMany({});
        deleted.webhook_events = res.count;
      }

      if (effectiveSet.has("audit_logs")) {
        const res = await tx.auditLog.deleteMany({});
        deleted.audit_logs = res.count;
      }

      // If all bookings were cleared, reset sold/reserved counters on remaining ticket types
      if (clearAllBookings && !effectiveSet.has("ticket_types")) {
        await tx.ticketType.updateMany({
          data: { sold: 0, reserved: 0 },
        });
      }
    });

    // Preserve protected demo event in Draft status when events or bookings are cleared
    let demoId: string | null = null;
    if (effectiveSet.has("events") || clearAllBookings) {
      const demo = await ensureDemoEvent("draft");
      demoId = demo.id;
      await prisma.$transaction([
        ...(effectiveSet.has("events")
          ? [
              prisma.event.update({
                where: { id: demo.id },
                data: { status: "draft" },
              }),
            ]
          : []),
        prisma.ticketType.updateMany({
          where: { eventId: demo.id },
          data: { sold: 0, reserved: 0 },
        }),
      ]);
    }

    const totalDeleted = Object.values(deleted).reduce(
      (acc, n) => acc + Number(n || 0),
      0
    );

    await audit(member, "database.selective_clear", plan.effective.join(","), {
      selected: plan.selected,
      approved_dependencies: plan.dependencies.map((d) => d.category),
      deleted,
      total_deleted: totalDeleted,
    });

    return jsonOk({
      ok: true,
      selected: plan.selected,
      effective: plan.effective,
      deleted,
      total_deleted: totalDeleted,
      ...(demoId ? { demo_event_id: demoId, demo_event_status: "draft" } : {}),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
