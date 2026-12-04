"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useStaff } from "@/views/admin/AdminLayout";
import { useLoad, fmtDT, fmtDate, rupees as inr, errMsg } from "@/lib/api";
import { validateUpiId } from "@/lib/upi";
import {
  CLEANUP_CATEGORIES,
  CLEANUP_CATEGORY_MAP,
  resolveCleanupPlan,
} from "@/lib/database-cleanup";
import { PageHead, DataTable, Pill, Select, Pager } from "@/components/admin/AdminKit";
import { Loading, ErrorState } from "@/components/common/States";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

const Integrations = ({ i }) => (
  <div className="grid grid-cols-2 md:grid-cols-6 gap-2 mb-4" data-testid="integration-status">
    {[["razorpay", "Razorpay payments"], ["razorpay_webhook", "Razorpay webhook"], ["resend", "Email (Resend)"], ["resend_webhook", "Email delivery webhook"], ["cloudinary", "Image uploads"], ["whatsapp", "WhatsApp"]].map(([k, l]) => (
      <div key={k} className="bg-surface border hairline p-3 text-xs"><p className="eyebrow">{l}</p><p className={`mt-1 font-semibold ${i[k] ? "text-granted" : "text-mineral"}`}>{i[k] ? "Configured" : "Not configured"}</p></div>
    ))}
  </div>
);

function Broadcast({ onDone }) {
  const { http } = useStaff();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ event_id: "", kind: "event_update", subject: "", message: "" });
  const { data } = useLoad(async () => (await http.get("/admin/events?status=published")).data, [http]);
  const send = async (e) => {
    e.preventDefault();
    try { const { data: r } = await http.post(`/admin/events/${f.event_id}/broadcast`, f); toast.success(`${r.queued} email(s) queued`); setOpen(false); onDone(); } catch (er) { toast.error(errMsg(er)); }
  };
  return (
    <>
      <button onClick={() => setOpen(true)} data-testid="broadcast-open" className="btn-ink h-10 text-sm">Message attendees</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-parchment max-w-lg">
          <DialogTitle className="font-display text-3xl font-normal">Message attendees</DialogTitle>
          <form onSubmit={send} className="space-y-3">
            <select required data-testid="broadcast-event" className="field" value={f.event_id} onChange={(e) => setF({ ...f, event_id: e.target.value })}>
              <option value="">Choose an event…</option>{(data?.items || []).map((e) => <option key={e.id} value={e.id}>{e.title} — {fmtDate(e.start_at)}</option>)}
            </select>
            <select data-testid="broadcast-kind" className="field" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="event_update">Important update</option><option value="event_reminder">Reminder</option><option value="cancellation">Cancellation notice</option>
            </select>
            <input required minLength={3} data-testid="broadcast-subject" placeholder="Subject" className="field" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
            <textarea required minLength={5} rows={5} data-testid="broadcast-message" placeholder="Message" className="field h-auto py-2" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
            <p className="text-xs text-mineral">Sent by email to every confirmed booking for the event. Delivery is tracked per recipient.</p>
            <button data-testid="broadcast-send" className="btn-ink">Queue emails</button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Notifications() {
  const { http } = useStaff();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useLoad(async () => (await http.get(`/admin/notifications?page=${page}${status ? `&status=${status}` : ""}`)).data, [status, page, http]);
  const retry = async (n) => {
    try { const { data: r } = await http.post(`/admin/notifications/${n.id}/retry`); toast.message(`Status: ${r.status.replace("_", " ")}`); reload(); } catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <div data-testid="admin-notifications">
      <PageHead title="Notifications" sub="'Sent' means the provider accepted it; 'delivered' appears only after the provider's signed delivery webhook confirms it.">
        <Select value={status} onChange={(v) => { setStatus(v); setPage(1); }} testid="notifications-status-filter" label="Status" options={[["", "All"], ["queued", "Queued"], ["sent", "Sent"], ["delivered", "Delivered"], ["failed", "Failed"], ["not_configured", "Not configured"]]} />
        <Broadcast onDone={reload} />
      </PageHead>
      {data && <Integrations i={data.integrations} />}
      <DataTable loading={loading} error={error} onRetry={reload} testid="notifications-table" rows={data?.items || []} empty="No notifications yet."
        cols={[
          { label: "Type", render: (r) => r.kind.replace(/_/g, " ") },
          { label: "Channel", render: (r) => r.channel },
          { label: "To", render: (r) => r.to },
          { label: "Booking", render: (r) => <span className="font-serial text-xs">{r.booking_reference}</span> },
          { label: "Status", render: (r) => <Pill v={r.status} /> },
          { label: "Attempts", right: true, render: (r) => r.attempts },
          { label: "Last update", nowrap: true, render: (r) => fmtDT(r.updated_at) },
          { label: "Error", render: (r) => <span className="text-xs text-mineral">{r.last_error || ""}</span> },
          { label: "", render: (r) => ["failed", "not_configured"].includes(r.status) ? <button onClick={() => retry(r)} data-testid={`notification-retry-${r.id}`} className="text-xs underline">Retry</button> : null },
        ]} />
      <Pager page={page} total={data?.total || 0} limit={30} onPage={setPage} />
    </div>
  );
}


export function Reports() {
  const { http } = useStaff();
  const { data, loading, error, reload } = useLoad(async () => (await http.get("/admin/reports/events")).data, [http]);
  const exportCsv = () => {
    const rows = [["event", "city", "category", "date", "status", "capacity", "sold", "redeemed", "bookings", "revenue_inr"], ...(data?.items || []).map((e) => [e.title, e.city, e.category, e.start_at, e.status, e.capacity, e.sold, e.redeemed, e.bookings, e.revenue / 100])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" }));
    a.download = "trailrz-event-report.csv";
    a.click();
  };
  return (
    <div data-testid="admin-reports">
      <PageHead title="Reports" sub="Event performance from confirmed bookings and gate admissions."><button onClick={exportCsv} data-testid="reports-export" className="btn-line h-10 text-sm">Export CSV</button></PageHead>
      <DataTable loading={loading} error={error} onRetry={reload} testid="reports-table" rows={data?.items || []} empty="No events yet."
        cols={[
          { label: "Event", render: (r) => <div><p className="font-medium">{r.title}</p><p className="text-xs text-mineral">{r.category} · {r.city}</p></div> },
          { label: "Date", nowrap: true, render: (r) => fmtDate(r.start_at) },
          { label: "Status", render: (r) => <Pill v={r.status} /> },
          { label: "Sold / Cap", right: true, render: (r) => `${r.sold} / ${r.capacity}` },
          { label: "Occupancy", right: true, render: (r) => (r.capacity ? `${Math.round((r.sold / r.capacity) * 100)}%` : "—") },
          { label: "Admitted", right: true, render: (r) => `${r.redeemed}${r.sold ? ` (${Math.round((r.redeemed / r.sold) * 100)}%)` : ""}` },
          { label: "Bookings", right: true, render: (r) => r.bookings },
          { label: "Revenue", right: true, render: (r) => inr(r.revenue) },
        ]} />
    </div>
  );
}

function Users() {
  const { http, me } = useStaff();
  const { data, loading, error, reload } = useLoad(async () => (await http.get("/users")).data, [http]);
  const ev = useLoad(async () => (await http.get("/admin/events")).data, [http]);
  const [assign, setAssign] = useState(null);
  const setRole = async (u, role) => {
    try { await http.patch(`/users/${u.user_id}/role`, { role }); toast.success("Role updated"); reload(); } catch (e) { toast.error(errMsg(e)); }
  };
  const saveAssign = async () => {
    try { await http.patch(`/users/${assign.user_id}/assignments`, { event_ids: assign.assigned_event_ids }); toast.success("Assignments saved"); setAssign(null); reload(); } catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <section className="mt-8">
      <h2 className="font-display text-3xl mb-2">Authorized users</h2>
      <p className="text-sm text-mineral mb-4">Staff sign up at /sign-up, then appear here as "pending" with no access until you assign a role. Gate operators only see the events assigned to them.</p>
      <DataTable loading={loading} error={error} onRetry={reload} testid="users-table" rowKey="user_id" rows={data?.users || []}
        cols={[
          { label: "User", render: (u) => <div><p className="font-medium">{u.name}</p><p className="text-xs text-mineral">{u.email}</p></div> },
          { label: "Role", render: (u) => u.user_id === me.user_id ? <Pill v={u.role} /> : (
            <select aria-label="Role" data-testid={`user-role-${u.user_id}`} value={u.role} onChange={(e) => setRole(u, e.target.value)} className="field h-9 text-sm w-auto">
              {(data.roles.includes(u.role) ? data.roles : [u.role, ...data.roles]).map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}
            </select>) },
          { label: "Assigned events", render: (u) => u.role === "gate_operator" ? <button data-testid={`user-assign-${u.user_id}`} onClick={() => setAssign({ ...u, assigned_event_ids: u.assigned_event_ids || [] })} className="text-sm underline">{(u.assigned_event_ids || []).length} event(s) — edit</button> : <span className="text-mineral text-xs">{u.role === "pending" ? "No access" : "All"}</span> },
          { label: "Joined", nowrap: true, render: (u) => fmtDT(u.created_at) },
        ]} />
      <Dialog open={!!assign} onOpenChange={(o) => !o && setAssign(null)}>
        <DialogContent className="bg-parchment max-w-lg">
          <DialogTitle className="font-display text-3xl font-normal">Assign events</DialogTitle>
          <div className="max-h-80 overflow-y-auto space-y-2">
            {(ev.data?.items || []).filter((e) => e.status === "published").map((e) => (
              <label key={e.id} className="flex items-center gap-3 text-sm"><input type="checkbox" data-testid={`assign-event-${e.id}`} checked={assign?.assigned_event_ids.includes(e.id) || false}
                onChange={(x) => setAssign({ ...assign, assigned_event_ids: x.target.checked ? [...assign.assigned_event_ids, e.id] : assign.assigned_event_ids.filter((i) => i !== e.id) })} />{e.title} — {fmtDate(e.start_at)}</label>
            ))}
          </div>
          <button onClick={saveAssign} data-testid="assign-save" className="btn-ink">Save assignments</button>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function DangerZone({ onCleared }) {
  const { http, me } = useStaff();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("select"); // "select" | "preview" | "confirm"
  const [selected, setSelected] = useState([]);
  const [counts, setCounts] = useState(null);
  const [countsLoading, setCountsLoading] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);

  if (me?.role !== "superadmin") return null;

  const openModal = async () => {
    setStep("select");
    setSelected([]);
    setConfirmText("");
    setOpen(true);
    setCountsLoading(true);
    try {
      const { data } = await http.get("/admin/database/clear");
      setCounts(data.counts || {});
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setCountsLoading(false);
    }
  };

  const closeModal = () => {
    if (busy) return;
    setOpen(false);
  };

  const toggleCategory = (id) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAll = () => setSelected(CLEANUP_CATEGORIES.map((c) => c.id));
  const deselectAll = () => setSelected([]);

  const plan = resolveCleanupPlan(selected);

  const handleClear = async (e) => {
    e.preventDefault();
    if (confirmText.trim() !== "DELETE" || plan.selected.length === 0) return;
    setBusy(true);
    try {
      const { data } = await http.post("/admin/database/clear", {
        categories: plan.selected,
        approved_dependencies: plan.dependencies.map((d) => d.category),
        confirm: confirmText.trim(),
      });
      const total = Number(data?.total_deleted || 0);
      toast.success(`Selected data cleared (${total} record${total === 1 ? "" : "s"} deleted).`);
      setConfirmText("");
      setSelected([]);
      setOpen(false);
      onCleared?.();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-10 border border-[#d99b92] bg-[#fdf5f3] p-5" data-testid="admin-danger-zone">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="eyebrow text-[#9e3324]">Danger zone</p>
          <h2 className="font-display text-3xl mt-1">Clear database</h2>
          <p className="text-sm text-mineral mt-1 max-w-2xl">
            Selectively delete specific data categories from the database. Staff accounts in Users and the protected demo event (unpublished to Draft) are always preserved.
          </p>
        </div>
        <button
          type="button"
          onClick={openModal}
          data-testid="clear-database-open"
          className="h-10 px-5 text-sm font-medium bg-[#9e3324] text-white hover:bg-[#7d271b] transition-colors"
        >
          Clear database
        </button>
      </div>

      <Dialog open={open} onOpenChange={(o) => !o && closeModal()}>
        <DialogContent className="bg-parchment max-w-2xl max-h-[90vh] overflow-y-auto">
          {step === "select" && (
            <div data-testid="cleanup-step-select">
              <DialogTitle className="font-display text-3xl font-normal">Select Data to Clear</DialogTitle>
              <p className="text-sm text-mineral mt-1">
                Choose the exact categories to delete. Staff accounts and the protected demo event are never deleted.
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pb-3 border-b hairline">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={selectAll}
                    data-testid="cleanup-select-all"
                    className="btn-line h-8 px-3 text-xs"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={deselectAll}
                    data-testid="cleanup-deselect-all"
                    className="btn-line h-8 px-3 text-xs"
                  >
                    Deselect All
                  </button>
                </div>
                <span className="text-xs text-mineral">
                  {selected.length} of {CLEANUP_CATEGORIES.length} selected
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5 mt-4">
                {CLEANUP_CATEGORIES.map((cat) => {
                  const checked = selected.includes(cat.id);
                  const count = counts ? counts[cat.id] : null;
                  return (
                    <label
                      key={cat.id}
                      data-testid={`cleanup-cat-${cat.id}`}
                      className={`flex items-start gap-3 p-3 border cursor-pointer transition-colors ${
                        checked ? "border-[#9e3324] bg-[#fdf5f3]" : "hairline bg-surface hover:bg-tint/60"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCategory(cat.id)}
                        data-testid={`cleanup-checkbox-${cat.id}`}
                        className="mt-0.5 accent-[#9e3324]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-ink">{cat.label}</span>
                          <span className="text-xs font-serial text-mineral tabular">
                            {countsLoading ? "…" : count ?? 0}
                          </span>
                        </div>
                        <p className="text-xs text-mineral mt-0.5 leading-snug">{cat.description}</p>
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t hairline">
                <button type="button" onClick={closeModal} className="btn-line h-10 text-sm">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selected.length === 0}
                  onClick={() => setStep("preview")}
                  data-testid="cleanup-add-selected"
                  className="h-10 px-5 text-sm font-medium bg-[#9e3324] text-white hover:bg-[#7d271b] disabled:opacity-40"
                >
                  Add Selected ({selected.length})
                </button>
              </div>
            </div>
          )}

          {step === "preview" && (
            <div data-testid="cleanup-step-preview">
              <DialogTitle className="font-display text-3xl font-normal">Review Cleanup Summary</DialogTitle>
              <p className="text-sm text-mineral mt-1">
                Verify the categories and affected record counts before proceeding.
              </p>

              <div className="mt-4 bg-surface border hairline p-4">
                <p className="eyebrow mb-2">Selected for deletion</p>
                <ul className="divide-y hairline text-sm">
                  {plan.selected.map((id) => (
                    <li key={id} className="py-2 flex items-center justify-between gap-3">
                      <span className="font-medium">{CLEANUP_CATEGORY_MAP[id].label}</span>
                      <span className="font-serial text-xs text-mineral tabular">
                        {counts ? `${counts[id] ?? 0} record(s)` : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {plan.dependencies.length > 0 && (
                <div className="mt-4 border border-[#d99b92] bg-[#fdf5f3] p-4" data-testid="cleanup-dependencies-box">
                  <p className="eyebrow text-[#9e3324] mb-1">Dependent records required by database constraints</p>
                  <p className="text-xs text-mineral mb-3">
                    Deleting the selected categories also requires removing these linked records:
                  </p>
                  <ul className="space-y-2 text-sm">
                    {plan.dependencies.map((dep) => (
                      <li key={dep.category} className="flex items-start justify-between gap-3 bg-surface border hairline p-2.5">
                        <div>
                          <span className="font-medium text-ink">{CLEANUP_CATEGORY_MAP[dep.category].label}</span>
                          <p className="text-xs text-mineral mt-0.5">{dep.reason}</p>
                        </div>
                        <span className="font-serial text-xs text-mineral tabular shrink-0">
                          {counts ? `${counts[dep.category] ?? 0} record(s)` : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 mt-6 pt-4 border-t hairline">
                <button
                  type="button"
                  onClick={() => setStep("select")}
                  data-testid="cleanup-edit-selection"
                  className="btn-line h-10 text-sm"
                >
                  Edit Selection
                </button>
                <div className="flex gap-3">
                  <button type="button" onClick={closeModal} className="btn-line h-10 text-sm">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => { setConfirmText(""); setStep("confirm"); }}
                    data-testid="cleanup-proceed-confirm"
                    className="h-10 px-5 text-sm font-medium bg-[#9e3324] text-white hover:bg-[#7d271b]"
                  >
                    Clear Selected Data
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === "confirm" && (
            <form onSubmit={handleClear} data-testid="cleanup-step-confirm" className="space-y-4">
              <DialogTitle className="font-display text-3xl font-normal text-[#9e3324]">Confirm Permanent Deletion</DialogTitle>
              <p className="text-sm text-ink font-medium leading-relaxed">
                Are you absolutely sure? This action permanently deletes the selected data and cannot be undone.
              </p>

              <div className="bg-surface border hairline p-3 text-xs space-y-1">
                <p className="eyebrow mb-1">Categories to be permanently deleted</p>
                <div className="flex flex-wrap gap-1.5">
                  {plan.effective.map((id) => (
                    <span key={id} className="px-2 py-0.5 bg-[#fdf5f3] border border-[#d99b92] text-[#9e3324] font-medium">
                      {CLEANUP_CATEGORY_MAP[id].label}
                    </span>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-medium">Type <code className="font-serial">DELETE</code> to confirm</span>
                <input
                  required
                  data-testid="clear-database-confirm-input"
                  className="field mt-1 bg-surface font-serial"
                  placeholder="DELETE"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                />
              </label>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setStep("preview")}
                  className="btn-line h-10 text-sm"
                >
                  Back
                </button>
                <div className="flex gap-3">
                  <button type="button" disabled={busy} onClick={closeModal} className="btn-line h-10 text-sm">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy || confirmText.trim() !== "DELETE"}
                    data-testid="clear-database-submit"
                    className="h-10 px-5 text-sm font-medium bg-[#9e3324] text-white disabled:opacity-40"
                  >
                    {busy ? "Deleting…" : "Permanently Delete"}
                  </button>
                </div>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function SettingsPage() {
  const { http } = useStaff();
  const [s, setS] = useState(null);
  const [savedUpi, setSavedUpi] = useState(null);
  const [extra, setExtra] = useState(null);
  const [err, setErr] = useState(null);
  const [upiBusy, setUpiBusy] = useState(false);
  const audit = useLoad(async () => (await http.get("/admin/audit")).data, [http]);
  useEffect(() => {
    http.get("/admin/settings").then((r) => {
      setS(r.data.settings);
      setSavedUpi({
        upi_id: r.data.settings.upi_id,
        upi_merchant_name: r.data.settings.upi_merchant_name,
        upi_enabled: r.data.settings.upi_enabled,
        payment_routing_mode: r.data.settings.payment_routing_mode || "split",
        desktop_gateway: r.data.settings.desktop_gateway || "payq",
        mobile_gateway: r.data.settings.mobile_gateway || "upi_qr",
      });
      setExtra(r.data);
    }).catch((e) => setErr(errMsg(e)));
  }, [http]);
  if (err) return <ErrorState message={err} />;
  if (!s) return <Loading />;
  const save = async (e) => {
    e.preventDefault();
    try {
      const { data } = await http.put("/admin/settings", s);
      setS(data.settings);
      setSavedUpi({
        upi_id: data.settings.upi_id,
        upi_merchant_name: data.settings.upi_merchant_name,
        upi_enabled: data.settings.upi_enabled,
      });
      toast.success("Settings saved");
      audit.reload();
    } catch (er) {
      toast.error(errMsg(er));
    }
  };
  const savePaymentConfig = async (e) => {
    e.preventDefault();
    const trimmedUpi = (s.upi_id || "").trim();
    const trimmedName = (s.upi_merchant_name || "").trim();
    if (!validateUpiId(trimmedUpi)) {
      toast.error("Enter a valid Merchant UPI ID (e.g. 9988324455@kotakbank)");
      return;
    }
    if (!trimmedName) {
      toast.error("Merchant display name is required");
      return;
    }
    setUpiBusy(true);
    try {
      const { data } = await http.put("/admin/settings", {
        ...s,
        upi_id: trimmedUpi,
        upi_merchant_name: trimmedName,
        upi_enabled: Boolean(s.upi_enabled),
        payment_routing_mode: s.payment_routing_mode || "split",
        desktop_gateway: s.desktop_gateway || "payq",
        mobile_gateway:
          s.payment_routing_mode === "same"
            ? (s.desktop_gateway || "payq")
            : (s.mobile_gateway || "upi_qr"),
      });
      setS(data.settings);
      setExtra(data);
      setSavedUpi({
        upi_id: data.settings.upi_id,
        upi_merchant_name: data.settings.upi_merchant_name,
        upi_enabled: data.settings.upi_enabled,
        payment_routing_mode: data.settings.payment_routing_mode || "split",
        desktop_gateway: data.settings.desktop_gateway || "payq",
        mobile_gateway: data.settings.mobile_gateway || "upi_qr",
      });
      toast.success("Payment configuration saved");
      audit.reload();
    } catch (er) {
      toast.error(errMsg(er));
    } finally {
      setUpiBusy(false);
    }
  };
  const gwAvail = extra?.gateway_availability || {};
  const gwLabel = (g) => {
    const names = {
      payq: "PayQ (payq.cc)",
      upi_qr: "Built-in UPI QR (Manual UTR)",
      razorpay: "Razorpay",
    };
    const ready = g === "upi_qr" ? Boolean(s?.upi_enabled) : Boolean(gwAvail[g]);
    return `${names[g] || g}${ready ? "" : " (not configured)"}`;
  };
  const inp = (k, label, props = {}) => <label className="block"><span className="text-xs font-medium">{label}</span><input data-testid={`settings-${k}`} className="field mt-1 bg-surface" value={s[k] ?? ""} onChange={(e) => setS({ ...s, [k]: e.target.value })} {...props} /></label>;
  return (
    <div data-testid="admin-settings">
      <PageHead title="Settings" sub={`Checkout holds last ${extra.hold_minutes} minutes. Secrets are managed in the hosting secrets panel and are never shown here.`} />
      <Integrations i={extra.integrations} />

      <section className="bg-surface border hairline p-5 mb-6" data-testid="payment-configuration-section">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b hairline pb-4 mb-4">
          <div>
            <p className="eyebrow">Payment Configuration</p>
            <h2 className="font-display text-3xl mt-1">Dynamic UPI QR &amp; Merchant Settings</h2>
            <p className="text-sm text-mineral mt-1">
              Changes apply immediately to all new bookings. Existing bookings keep their original payment destination snapshot.
            </p>
          </div>
          <div className="bg-parchment/70 border hairline px-4 py-2.5 text-xs space-y-1 min-w-[240px]" data-testid="payment-config-status">
            <div className="flex items-center justify-between gap-3">
              <span className="text-mineral uppercase tracking-wider font-semibold">Status</span>
              <Pill v={savedUpi?.upi_enabled ? "confirmed" : "archived"} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-mineral">Active UPI ID</span>
              <span className="font-serial text-ink" data-testid="payment-config-active-upi">{savedUpi?.upi_id}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-mineral">Display Name</span>
              <span className="font-medium text-ink">{savedUpi?.upi_merchant_name}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-mineral">Desktop Gateway</span>
              <span className="font-serial text-ink uppercase">{savedUpi?.desktop_gateway || "payq"}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-mineral">Mobile Gateway</span>
              <span className="font-serial text-ink uppercase">
                {savedUpi?.payment_routing_mode === "same"
                  ? (savedUpi?.desktop_gateway || "payq")
                  : (savedUpi?.mobile_gateway || "upi_qr")}
              </span>
            </div>
          </div>
        </div>

        <form onSubmit={savePaymentConfig} className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2 bg-parchment/50 border hairline p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Checkout Gateway Routing</p>
                <p className="text-xs text-mineral">
                  Use the same payment gateway everywhere or pick different gateways for Desktop/Web and Mobile.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="routing-mode-same"
                  onClick={() => setS({ ...s, payment_routing_mode: "same" })}
                  className={`px-3 py-1.5 text-xs border transition-colors ${
                    s.payment_routing_mode === "same"
                      ? "bg-ink text-parchment border-ink"
                      : "bg-surface text-ink border-linen hover:border-ink"
                  }`}
                >
                  Same on Mobile &amp; Web
                </button>
                <button
                  type="button"
                  data-testid="routing-mode-split"
                  onClick={() => setS({ ...s, payment_routing_mode: "split" })}
                  className={`px-3 py-1.5 text-xs border transition-colors ${
                    (s.payment_routing_mode || "split") === "split"
                      ? "bg-ink text-parchment border-ink"
                      : "bg-surface text-ink border-linen hover:border-ink"
                  }`}
                >
                  Different on Mobile &amp; Web
                </button>
              </div>
            </div>

            {s.payment_routing_mode === "same" ? (
              <label className="block max-w-sm">
                <span className="text-xs font-medium">Active Payment Gateway (Web &amp; Mobile)</span>
                <select
                  data-testid="settings-same-gateway"
                  className="field mt-1 bg-surface"
                  value={s.desktop_gateway || "payq"}
                  onChange={(e) => setS({ ...s, desktop_gateway: e.target.value, mobile_gateway: e.target.value })}
                >
                  <option value="payq">{gwLabel("payq")}</option>
                  <option value="upi_qr">{gwLabel("upi_qr")}</option>
                  <option value="razorpay">{gwLabel("razorpay")}</option>
                </select>
              </label>
            ) : (
              <div className="grid sm:grid-cols-2 gap-4">
                <label className="block">
                  <span className="text-xs font-medium">Desktop / Web Gateway</span>
                  <select
                    data-testid="settings-desktop-gateway"
                    className="field mt-1 bg-surface"
                    value={s.desktop_gateway || "payq"}
                    onChange={(e) => setS({ ...s, desktop_gateway: e.target.value })}
                  >
                    <option value="payq">{gwLabel("payq")}</option>
                    <option value="upi_qr">{gwLabel("upi_qr")}</option>
                    <option value="razorpay">{gwLabel("razorpay")}</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium">Mobile Gateway</span>
                  <select
                    data-testid="settings-mobile-gateway"
                    className="field mt-1 bg-surface"
                    value={s.mobile_gateway || "upi_qr"}
                    onChange={(e) => setS({ ...s, mobile_gateway: e.target.value })}
                  >
                    <option value="payq">{gwLabel("payq")}</option>
                    <option value="upi_qr">{gwLabel("upi_qr")}</option>
                    <option value="razorpay">{gwLabel("razorpay")}</option>
                  </select>
                </label>
              </div>
            )}
          </div>
          <label className="block">
            <span className="text-xs font-medium">Merchant UPI ID</span>
            <input
              data-testid="settings-upi-id"
              required
              placeholder="e.g. 9988324455@kotakbank"
              className="field mt-1 bg-surface font-serial"
              value={s.upi_id ?? ""}
              onChange={(e) => setS({ ...s, upi_id: e.target.value })}
            />
            {s.upi_id && !validateUpiId(s.upi_id) && (
              <span className="text-xs text-invalid mt-1 block">Invalid UPI ID format (expected handle@bank)</span>
            )}
          </label>
          <label className="block">
            <span className="text-xs font-medium">Merchant Display Name</span>
            <input
              data-testid="settings-upi-merchant-name"
              required
              maxLength={50}
              placeholder="TRAILRZ"
              className="field mt-1 bg-surface"
              value={s.upi_merchant_name ?? ""}
              onChange={(e) => setS({ ...s, upi_merchant_name: e.target.value })}
            />
          </label>
          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-4 pt-1">
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                data-testid="settings-upi-enabled"
                checked={Boolean(s.upi_enabled)}
                onChange={(e) => setS({ ...s, upi_enabled: e.target.checked })}
              />
              <span>Enable UPI QR payments on checkout</span>
            </label>
            <button type="submit" disabled={upiBusy} data-testid="settings-upi-save" className="btn-ink h-10 text-sm">
              {upiBusy ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </section>

      <form onSubmit={save} className="bg-surface border hairline p-5 grid sm:grid-cols-2 gap-4">
        {inp("platform_name", "Platform name")}
        {inp("support_email", "Support email", { type: "email" })}
        {inp("support_phone", "Support phone")}
        <label className="block"><span className="text-xs font-medium">Supported cities (comma separated)</span>
          <input data-testid="settings-cities" className="field mt-1 bg-surface" value={s.supported_cities.join(", ")} onChange={(e) => setS({ ...s, supported_cities: e.target.value.split(",").map((c) => c.trim()).filter(Boolean) })} /></label>
        {["instagram", "facebook", "x", "youtube"].map((k) => (
          <label key={k} className="block"><span className="text-xs font-medium capitalize">{k} URL</span>
            <input data-testid={`settings-social-${k}`} className="field mt-1 bg-surface" value={s.socials?.[k] || ""} onChange={(e) => setS({ ...s, socials: { ...s.socials, [k]: e.target.value } })} /></label>
        ))}
        <div className="sm:col-span-2"><button data-testid="settings-save" className="btn-ink h-10 text-sm">Save settings</button></div>
      </form>
      <Users />
      <section className="mt-8">
        <h2 className="font-display text-3xl mb-4">Audit log</h2>
        <DataTable loading={audit.loading} error={audit.error} testid="audit-table" rows={(audit.data?.items || []).map((a, i) => ({ ...a, id: a.id || i }))} empty="No activity yet."
          cols={[{ label: "When", nowrap: true, render: (a) => fmtDT(a.at) }, { label: "Who", render: (a) => a.actor_email || a.actor_id }, { label: "Action", render: (a) => a.action }, { label: "Target", render: (a) => <span className="font-serial text-xs">{a.target}</span> }]} />
      </section>
      <DangerZone onCleared={audit.reload} />
    </div>
  );
}

export { inr };

