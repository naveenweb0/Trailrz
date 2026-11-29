export const CLEANUP_CATEGORY_IDS = [
  "events",
  "ticket_types",
  "bookings",
  "tickets",
  "payments",
  "customers",
  "notifications",
  "gate_scans",
  "subscribers",
  "contact_messages",
  "webhook_events",
  "audit_logs",
] as const;

export type CleanupCategoryId = (typeof CLEANUP_CATEGORY_IDS)[number];

export interface CleanupCategoryMeta {
  id: CleanupCategoryId;
  label: string;
  description: string;
  /** Categories that MUST also be deleted due to foreign-key constraints when this category is deleted. */
  dependsOn: CleanupCategoryId[];
}

export const CLEANUP_CATEGORIES: CleanupCategoryMeta[] = [
  {
    id: "events",
    label: "Events",
    description: "All events except the protected demo event (which is kept as Draft).",
    dependsOn: ["ticket_types", "bookings", "tickets", "payments", "notifications"],
  },
  {
    id: "ticket_types",
    label: "Ticket Types / Ticket Tiers",
    description: "All ticket tiers for non-demo events.",
    dependsOn: ["tickets"],
  },
  {
    id: "bookings",
    label: "Bookings",
    description: "All booking reservations, holds, and confirmations.",
    dependsOn: ["tickets", "payments", "notifications"],
  },
  {
    id: "tickets",
    label: "Tickets",
    description: "All issued ticket passes, serials, and QR codes.",
    dependsOn: [],
  },
  {
    id: "payments",
    label: "Payments",
    description: "All Razorpay and UPI QR payment records.",
    dependsOn: [],
  },
  {
    id: "customers",
    label: "Customers",
    description: "All customer profiles created during checkout.",
    dependsOn: ["bookings", "tickets", "payments", "notifications"],
  },
  {
    id: "notifications",
    label: "Notifications",
    description: "All queued, sent, and failed email delivery logs.",
    dependsOn: [],
  },
  {
    id: "gate_scans",
    label: "Gate Scans",
    description: "All gate check-in and admission scan logs.",
    dependsOn: [],
  },
  {
    id: "subscribers",
    label: "Subscribers",
    description: "All newsletter and checkout marketing subscribers.",
    dependsOn: [],
  },
  {
    id: "contact_messages",
    label: "Contact Messages",
    description: "All public contact form inquiries.",
    dependsOn: [],
  },
  {
    id: "webhook_events",
    label: "Webhook Events",
    description: "All stored Razorpay and Resend webhook event IDs.",
    dependsOn: [],
  },
  {
    id: "audit_logs",
    label: "Audit Logs",
    description: "All administrative action and configuration history logs.",
    dependsOn: [],
  },
];

export const CLEANUP_CATEGORY_MAP: Record<CleanupCategoryId, CleanupCategoryMeta> =
  Object.fromEntries(CLEANUP_CATEGORIES.map((c) => [c.id, c])) as Record<
    CleanupCategoryId,
    CleanupCategoryMeta
  >;

export interface DependencyExplanation {
  category: CleanupCategoryId;
  requiredBy: CleanupCategoryId[];
  reason: string;
}

const DEPENDENCY_REASONS: Partial<Record<CleanupCategoryId, string>> = {
  ticket_types: "Ticket tiers belong to events and cascade when events are deleted.",
  bookings: "Bookings reference events and customers via foreign keys.",
  tickets: "Tickets reference bookings, ticket types, events, and customers.",
  payments: "Payments belong to bookings and cascade when bookings are deleted.",
  notifications: "Notifications belong to bookings and cascade when bookings are deleted.",
};

/**
 * Resolves all required dependent categories for a given selection,
 * returning both the full effective set and explanations for any
 * dependencies that were not explicitly selected.
 */
export function resolveCleanupPlan(selected: CleanupCategoryId[]): {
  selected: CleanupCategoryId[];
  dependencies: DependencyExplanation[];
  effective: CleanupCategoryId[];
} {
  const uniqueSelected = Array.from(
    new Set(selected.filter((id): id is CleanupCategoryId => id in CLEANUP_CATEGORY_MAP))
  );
  const selectedSet = new Set<CleanupCategoryId>(uniqueSelected);
  const requiredByMap = new Map<CleanupCategoryId, Set<CleanupCategoryId>>();

  for (const cat of uniqueSelected) {
    const meta = CLEANUP_CATEGORY_MAP[cat];
    for (const dep of meta.dependsOn) {
      if (!selectedSet.has(dep)) {
        if (!requiredByMap.has(dep)) {
          requiredByMap.set(dep, new Set());
        }
        requiredByMap.get(dep)!.add(cat);
      }
    }
  }

  const dependencies: DependencyExplanation[] = [];
  for (const id of CLEANUP_CATEGORY_IDS) {
    const reqBy = requiredByMap.get(id);
    if (reqBy && reqBy.size > 0) {
      dependencies.push({
        category: id,
        requiredBy: Array.from(reqBy),
        reason:
          DEPENDENCY_REASONS[id] ||
          `Required foreign-key dependent of ${Array.from(reqBy)
            .map((r) => CLEANUP_CATEGORY_MAP[r].label)
            .join(", ")}.`,
      });
    }
  }

  const effectiveSet = new Set<CleanupCategoryId>([
    ...uniqueSelected,
    ...dependencies.map((d) => d.category),
  ]);
  const effective = CLEANUP_CATEGORY_IDS.filter((id) => effectiveSet.has(id));

  return {
    selected: uniqueSelected,
    dependencies,
    effective,
  };
}
