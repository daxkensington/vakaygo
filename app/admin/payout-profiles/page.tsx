"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, DollarSign, Loader2, ShieldCheck, XCircle } from "lucide-react";

type PayoutProfile = {
  id: string;
  listingId: string;
  listingTitle: string;
  islandName: string;
  operatorEmail: string;
  operatorName: string | null;
  businessLegalName: string | null;
  businessCountry: string | null;
  payoutMethod: "paypal" | "wise" | "bank_wire";
  payoutCurrency: string;
  paypalEmail: string | null;
  wiseRecipientEmail: string | null;
  wiseAccountId: string | null;
  bankName: string | null;
  bankCountry: string | null;
  bankAccountHolder: string | null;
  bankAccountNumberMasked: string | null;
  bankSwiftBic: string | null;
  minimumPayoutUsd: number;
  taxCountry: string | null;
  taxId: string | null;
  businessRegistrationNumber: string | null;
  taxDetailsConfirmed: boolean;
  usFormOnFile: boolean;
  status: "pending_review" | "verified" | "rejected";
  adminNotes: string | null;
  updatedAt: string;
  version: string;
};

export default function AdminPayoutProfilesPage() {
  const [profiles, setProfiles] = useState<PayoutProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/payout-profiles");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load payout profiles");
      setProfiles(data.profiles || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(profile: PayoutProfile, decision: "verified" | "rejected" | "revoked") {
    const profileId = profile.id;
    setBusy(profileId);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/payout-profiles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "review_profile", profileId, version: profile.version, decision, adminNotes: notes[profileId] || "" }),
      });
      const data = await res.json();
      // Show the details as they are now before saying they changed.
      if (res.status === 409) await load();
      if (!res.ok) throw new Error(data.error || "Action failed");
      setNotes((current) => ({ ...current, [profileId]: "" }));
      await load();
      setNotice(decision !== "verified"
        ? `${profile.listingTitle} is asked to check the details and send them again.`
        : data.warning || (data.listingActivated
          ? `Payout details approved for ${profile.listingTitle}. Online bookings also require current price confirmation and all other checks to pass.`
          : `Approved. ${profile.listingTitle} can't be booked yet because something else is still missing. The owner is told by email where to finish.`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="p-6 md:p-8">
      <div className="flex items-center gap-3 mb-2">
        <DollarSign className="text-gold-700" size={28} />
        <h1 className="text-2xl font-bold text-navy-700" style={{ fontFamily: "var(--font-display)" }}>
          Caribbean &amp; Direct Payout Profiles
        </h1>
      </div>
      <p className="text-navy-400 text-sm mb-6">
        Review and verify operator PayPal, Wise, and Bank Wire payout details and the tax details each business gave.
      </p>

      {error && <div role="alert" className="bg-red-50 text-red-600 text-sm px-4 py-3 rounded-xl mb-4">{error}</div>}
      {notice && <div role="status" className="bg-teal-50 text-teal-800 text-sm px-4 py-3 rounded-xl mb-4">{notice}</div>}

      {loading ? (
        <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-gold-700" /></div>
      ) : profiles.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-navy-400">No direct payout profiles submitted yet.</div>
      ) : (
        <div className="space-y-4">
          {profiles.map((p) => (
            <div key={p.id} className="bg-white rounded-2xl p-6 shadow-[var(--shadow-card)] flex flex-col lg:flex-row justify-between gap-4">
              <div className="space-y-2 text-sm text-navy-700">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-lg text-navy-800">{p.listingTitle}</span>
                  <span className="text-navy-400">· {p.islandName}</span>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${p.status === "verified" ? "bg-teal-50 text-teal-700" : p.status === "pending_review" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-600"}`}>
                    {p.status}
                  </span>
                </div>
                <p className="text-navy-500">Operator: {p.operatorName || p.operatorEmail} ({p.operatorEmail}) · Legal: {p.businessLegalName || "—"} ({p.businessCountry || "—"})</p>
                <p><strong>Account holder:</strong> {p.bankAccountHolder || "—"}</p>
                <p><strong>Rail:</strong> {p.payoutMethod.toUpperCase()} ({p.payoutCurrency}) · {p.paypalEmail || p.wiseRecipientEmail || `${p.bankName} (${p.bankSwiftBic}) ${p.bankAccountNumberMasked}`}</p>
                <p className="flex items-center gap-1.5 text-teal-800">
                  <ShieldCheck size={15} />
                  <span><strong>Tax:</strong> {p.taxDetailsConfirmed || p.usFormOnFile
                    ? `Pays tax in ${p.taxCountry || "unknown"} · Tax number: ${p.taxId || (p.taxDetailsConfirmed ? "says it has none" : "not given")} · Registration: ${p.businessRegistrationNumber || "not given"}${p.taxDetailsConfirmed ? "" : " · Approved earlier on the US form"}`
                    : "Not confirmed"}</span>
                </p>
              </div>
              <div className="w-full lg:w-72 shrink-0 space-y-2">
                {p.status === "rejected" && p.adminNotes && <p className="text-xs text-navy-500"><strong>Last note to the business:</strong> {p.adminNotes}</p>}
                <label className="block text-xs text-navy-500">
                  If you send it back: what should they fix? They will see this.
                  <input
                    value={notes[p.id] || ""}
                    maxLength={1000}
                    onChange={(e) => setNotes((n) => ({ ...n, [p.id]: e.target.value }))}
                    className="mt-1 w-full border border-cream-300 rounded-xl px-3 py-2 text-sm"
                  />
                </label>
                <div className="flex gap-2">
                  {p.status !== "verified" && (
                    <button onClick={() => void review(p, "verified")} disabled={busy === p.id} className="flex-1 bg-teal-600 hover:bg-teal-700 text-white py-2 rounded-xl font-semibold text-sm flex items-center justify-center gap-1.5">
                      <BadgeCheck size={15} /> Verify
                    </button>
                  )}
                  <button onClick={() => void review(p, p.status === "verified" ? "revoked" : "rejected")} disabled={busy === p.id} className="flex-1 bg-white hover:bg-red-50 text-red-600 border border-red-200 py-2 rounded-xl font-semibold text-sm flex items-center justify-center gap-1.5">
                    <XCircle size={15} /> {p.status === "verified" ? "Revoke" : "Reject"}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
