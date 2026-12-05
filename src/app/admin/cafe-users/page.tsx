"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import AdminNav from "@/components/AdminNav";

type CafeUser = {
  id: number;
  name: string;
  pin?: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt?: string;
};

export default function CafeUsersPage() {
  const [users, setUsers] = useState<CafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Form states
  const [formName, setFormName] = useState("");
  const [formPin, setFormPin] = useState("");
  const [showFormPin, setShowFormPin] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  // Dedicated "Change PIN" Modal states
  const [pinModalUser, setPinModalUser] = useState<CafeUser | null>(null);
  const [modalNewPin, setModalNewPin] = useState("");
  const [modalConfirmPin, setModalConfirmPin] = useState("");
  const [modalShowPin, setModalShowPin] = useState(false);
  const [modalSaving, setModalSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/cafe-users", { cache: "no-store" });
      const data = await response.json();
      if (response.status === 401) {
        setMessage({
          type: "error",
          text: "Admin session expired. Please log in again to manage staff accounts.",
        });
        return;
      }
      if (!response.ok) throw new Error(data.error || "Failed to load staff accounts");
      setUsers(data.users || []);
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load staff accounts",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  // Load data on mount.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadUsers();
  }, [loadUsers]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!formName.trim()) {
      setMessage({ type: "error", text: "Staff member name is required." });
      return;
    }

    const cleanPin = formPin.trim();
    if (!editingId && !cleanPin) {
      setMessage({ type: "error", text: "A 4 or 6-digit numeric PIN is required for new staff." });
      return;
    }

    if (cleanPin && !/^(\d{4}|\d{6})$/.test(cleanPin)) {
      setMessage({ type: "error", text: "PIN must be either 4 or 6 numeric digits." });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const url = editingId ? `/api/admin/cafe-users/${editingId}` : "/api/admin/cafe-users";
      const payload: { name: string; pin?: string } = { name: formName.trim() };
      if (cleanPin) {
        payload.pin = cleanPin;
      }

      const response = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (response.status === 401) {
        setMessage({
          type: "error",
          text: "Admin session expired. Redirecting to login...",
        });
        setTimeout(() => {
          window.location.href = "/admin/login?redirect=/admin/cafe-users";
        }, 1500);
        return;
      }

      if (!response.ok) throw new Error(data.error || "Failed to save staff member");

      setMessage({
        type: "success",
        text: editingId
          ? cleanPin
            ? `Staff member "${formName.trim()}" name and PIN updated successfully!`
            : `Staff member "${formName.trim()}" profile updated successfully.`
          : `New staff member "${formName.trim()}" enrolled successfully.`,
      });

      setEditingId(null);
      setFormName("");
      setFormPin("");
      setShowFormPin(false);
      await loadUsers();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save staff member",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (user: CafeUser) => {
    setEditingId(user.id);
    setFormName(user.name);
    setFormPin("");
    setShowFormPin(false);
    setMessage(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setFormName("");
    setFormPin("");
    setShowFormPin(false);
  };

  const handleOpenPinModal = (user: CafeUser) => {
    setPinModalUser(user);
    setModalNewPin("");
    setModalConfirmPin("");
    setModalShowPin(false);
    setModalError(null);
  };

  const handleClosePinModal = () => {
    if (modalSaving) return;
    setPinModalUser(null);
    setModalNewPin("");
    setModalConfirmPin("");
    setModalShowPin(false);
    setModalError(null);
  };

  const handleSavePinModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinModalUser) return;

    const cleanPin = modalNewPin.trim();
    if (!/^(\d{4}|\d{6})$/.test(cleanPin)) {
      setModalError("PIN must be either 4 or 6 numeric digits.");
      return;
    }

    if (!modalConfirmPin.trim()) {
      setModalError("Please re-enter the new PIN to confirm.");
      return;
    }

    if (cleanPin !== modalConfirmPin.trim()) {
      setModalError("Confirmation PIN does not match. Please re-enter.");
      return;
    }

    setModalSaving(true);
    setModalError(null);

    try {
      const response = await fetch(`/api/admin/cafe-users/${pinModalUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: cleanPin }),
      });

      const data = await response.json();

      if (response.status === 401) {
        setModalError("Admin session expired. Redirecting to login...");
        setTimeout(() => {
          window.location.href = "/admin/login?redirect=/admin/cafe-users";
        }, 1500);
        return;
      }

      if (!response.ok) throw new Error(data.error || "Failed to update staff PIN");

      const staffName = pinModalUser.name;
      handleClosePinModal();
      setMessage({
        type: "success",
        text: `PIN for "${staffName}" changed successfully. The new PIN is active immediately for POS login.`,
      });
      await loadUsers();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Failed to update staff PIN");
    } finally {
      setModalSaving(false);
    }
  };

  const handleToggleActive = async (user: CafeUser) => {
    try {
      const response = await fetch(`/api/admin/cafe-users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !user.isActive }),
      });

      const data = await response.json();
      if (response.status === 401) {
        setMessage({
          type: "error",
          text: "Admin session expired. Redirecting to login...",
        });
        setTimeout(() => {
          window.location.href = "/admin/login?redirect=/admin/cafe-users";
        }, 1500);
        return;
      }
      if (!response.ok) throw new Error(data.error || "Failed to update staff status");

      setMessage({
        type: "success",
        text: `Staff member "${user.name}" ${!user.isActive ? "activated" : "deactivated"}.`,
      });
      await loadUsers();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to update staff status",
      });
    }
  };

  const handleDelete = async (user: CafeUser) => {
    if (!confirm(`Are you sure you want to delete staff account "${user.name}"? This cannot be undone.`)) return;

    try {
      const response = await fetch(`/api/admin/cafe-users/${user.id}`, {
        method: "DELETE",
      });

      const data = await response.json();
      if (response.status === 401) {
        setMessage({
          type: "error",
          text: "Admin session expired. Redirecting to login...",
        });
        setTimeout(() => {
          window.location.href = "/admin/login?redirect=/admin/cafe-users";
        }, 1500);
        return;
      }
      if (!response.ok) throw new Error(data.error || "Failed to delete staff member");

      setMessage({ type: "success", text: `Staff account "${user.name}" removed.` });
      await loadUsers();
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete staff member",
      });
    }
  };

  const activeCount = users.filter((u) => u.isActive).length;

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Staff & POS Users" />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Top Header */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold text-[#1a2433] sm:text-2xl">
                Staff &amp; POS Access
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1f5fbf]/40 bg-[#1f5fbf]/10 px-3 py-1 text-xs font-semibold text-[#1f5fbf]">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                {activeCount} Active POS Staff
              </span>
            </div>
            <p className="mt-0.5 text-sm text-[#64748b]">
              Counter staff credentials and POS register authorizations
            </p>
          </div>
        </div>

        {/* Global Message Banner */}
        {message && (
          <div
            className={`mb-6 flex items-start gap-3 rounded-lg border p-4 text-xs font-semibold ${
              message.type === "error"
                ? "border-rose-500/40 bg-rose-50 text-rose-700"
                : "border-emerald-500/40 bg-emerald-50 text-emerald-700"
            }`}
          >
            <svg
              className={`mt-0.5 h-4 w-4 shrink-0 ${message.type === "error" ? "text-rose-700" : "text-emerald-700"}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              {message.type === "error" ? (
                <>
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </>
              ) : (
                <>
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </>
              )}
            </svg>
            <span className="flex-1">{message.text}</span>
            <button
              type="button"
              onClick={() => setMessage(null)}
              className="opacity-70 hover:opacity-100 transition"
              aria-label="Dismiss message"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-[#dde3ea] bg-white text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#1f5fbf]/30 bg-[#1f5fbf]/10 text-[#1f5fbf]">
              <svg className="h-6 w-6 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              </svg>
            </div>
            <p className="mt-4 text-sm font-semibold text-[#1a2433]">Loading staff members...</p>
          </div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[380px_1fr]">
            {/* Form Box */}
            <div className="h-fit rounded-lg border border-[#dde3ea] bg-white p-5 sm:p-6 shadow-sm">
              <div className="mb-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-[#1a2433]">
                    {editingId ? "Edit Staff Account" : "Add New Staff Member"}
                  </h2>
                  {editingId && (
                    <span className="rounded-full bg-[#1f5fbf]/15 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-[#1f5fbf] border border-[#1f5fbf]/30">
                      Editing #{editingId}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#4a5568] mt-0.5">
                  {editingId
                    ? "Update staff name or enter a new PIN below"
                    : "Create a counter POS login with name and secure numeric PIN"}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-[#1a2433]">
                    Full Name <span className="text-[#1f5fbf]">*</span>
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Ramesh K."
                    maxLength={120}
                    required
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-medium text-[#1a2433]">
                      {editingId ? "New POS PIN" : "POS Login PIN"} {!editingId && <span className="text-[#1f5fbf]">*</span>}
                    </label>
                    {formPin.length > 0 && (
                      <span className="text-xs font-mono text-[#1f5fbf]">
                        {formPin.length}/6 digits
                      </span>
                    )}
                  </div>

                  <div className="relative mt-1.5">
                    <input
                      type={showFormPin ? "text" : "password"}
                      inputMode="numeric"
                      value={formPin}
                      onChange={(e) => setFormPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder={editingId ? "Leave blank to keep existing PIN" : "4 or 6-digit numeric PIN"}
                      required={!editingId}
                      className="w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] pl-3.5 pr-10 py-2.5 font-mono text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowFormPin((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#4a5568] hover:text-[#1a2433] transition"
                      aria-label={showFormPin ? "Hide PIN" : "Show PIN"}
                    >
                      {showFormPin ? (
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>

                  <p className="mt-1 text-xs text-[#4a5568]">
                    {editingId
                      ? "Only fill this if you want to replace the current PIN with a new 4 to 6-digit PIN."
                      : "4 to 6 numeric digits used by staff to sign into the POS register."}
                  </p>
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : editingId ? "Update Staff" : "Add Staff Member"}
                  </button>
                  {editingId && (
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-4 py-2.5 text-xs font-semibold text-[#4a5568] transition hover:bg-[#e8edf3] hover:text-[#1a2433]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              {/* POS Access Guidelines */}
              <div className="mt-6 rounded-lg border border-[#1f5fbf]/30 bg-[#1f5fbf]/10 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-[#1f5fbf]">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                  <span>POS Access Guide</span>
                </div>
                <ul className="mt-2.5 space-y-1.5 text-xs text-[#1a2433]">
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>Staff sign into the register at <code className="rounded bg-[#eef1f5] px-1 py-0.5 text-[#1f5fbf]">/cafe/login</code></span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>Each staff member must have a unique numeric PIN (4-6 digits)</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>All PINs are securely salted and hashed in the database</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>Use &ldquo;Change PIN&rdquo; on any staff card to set or reset credentials</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>Staff members cannot change their own PIN — only administrators can manage credentials</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Staff List Grid */}
            <div>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-bold text-[#1a2433]">Staff Roster ({users.length})</h2>
              </div>

              {users.length === 0 ? (
                <div className="flex min-h-[250px] flex-col items-center justify-center rounded-lg border border-dashed border-[#dde3ea] bg-white p-8 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#c9d2de] bg-[#f7f9fc] text-[#1f5fbf]">
                    <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                    </svg>
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-[#1a2433]">No staff members enrolled</h3>
                  <p className="mt-1 text-xs text-[#4a5568]">Use the form to create counter POS accounts for your team</p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {users.map((user) => {
                    const initials = user.name
                      .split(" ")
                      .map((n) => n[0])
                      .join("")
                      .slice(0, 2)
                      .toUpperCase();

                    return (
                      <div
                        key={user.id}
                        className="group flex flex-col justify-between rounded-lg border border-[#dde3ea] bg-white p-4 shadow-sm transition hover:border-[#1f5fbf]/50"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 items-center justify-center rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 font-bold text-[#1f5fbf]">
                                {initials}
                              </div>
                              <div>
                                <h3 className="text-sm font-bold text-[#1a2433]">{user.name}</h3>
                                <p className="text-xs text-[#4a5568]">POS Staff • #{user.id}</p>
                              </div>
                            </div>

                            <span
                              className={`rounded-full px-2 py-0.5 text-sm font-semibold ${
                                user.isActive
                                  ? "bg-emerald-500/15 text-emerald-700 border border-emerald-500/40"
                                  : "bg-rose-500/15 text-rose-700 border border-rose-500/40"
                              }`}
                            >
                              {user.isActive ? "Active" : "Disabled"}
                            </span>
                          </div>

                          <div className="mt-3 space-y-1.5 rounded-md border border-[#dde3ea] bg-[#f7f9fc] p-2.5 text-xs">
                            <div className="flex items-center justify-between text-[#4a5568]">
                              <span className="flex items-center gap-1.5">
                                <svg className="h-3.5 w-3.5 text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                                </svg>
                                <span>PIN Status:</span>
                              </span>
                              <span className="font-mono text-emerald-700 font-semibold">Active (Encrypted)</span>
                            </div>

                            {user.updatedAt && (
                              <div className="flex items-center justify-between text-[#4a5568]">
                                <span>Last Updated:</span>
                                <span className="text-[#1a2433]">
                                  {new Date(user.updatedAt).toLocaleDateString("en-IN", {
                                    day: "numeric",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </span>
                              </div>
                            )}

                            {user.lastLoginAt ? (
                              <div className="flex items-center justify-between text-[#4a5568]">
                                <span>Last Sign In:</span>
                                <span className="text-[#1f5fbf]">
                                  {new Date(user.lastLoginAt).toLocaleString("en-IN", {
                                    day: "numeric",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between text-[#4a5568]">
                                <span>Last Sign In:</span>
                                <span className="text-[#64748b]">No sign-ins yet</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Action Toolbar */}
                        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#dde3ea] pt-3">
                          {/* Change PIN Dedicated Button */}
                          <button
                            type="button"
                            onClick={() => handleOpenPinModal(user)}
                            className="flex items-center justify-center gap-1.5 rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-3 py-1.5 text-xs font-bold text-[#1f5fbf] transition hover:bg-[#1f5fbf]/25 hover:border-[#1f5fbf]"
                          >
                            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M21 2l-2 2m-1.5 1.5L16 7l-1.5-1.5L13 7l-1.5-1.5L10 7 8.5 5.5 7 7l-5 5v5h5l7-7" />
                              <circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
                            </svg>
                            <span>Change PIN</span>
                          </button>

                          {/* Edit Profile Button */}
                          <button
                            type="button"
                            onClick={() => handleEdit(user)}
                            className="flex items-center justify-center gap-1.5 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1a2433] transition hover:border-[#1f5fbf]/50 hover:text-[#1a2433]"
                          >
                            <svg className="h-3.5 w-3.5 text-[#4a5568]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 20h9" />
                              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                            </svg>
                            <span>Edit Name</span>
                          </button>

                          {/* Toggle Active Button */}
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(user)}
                            className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition ${
                              user.isActive
                                ? "border-[#c9d2de] bg-[#f7f9fc] text-[#4a5568] hover:border-amber-500/40 hover:text-amber-700"
                                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20"
                            }`}
                          >
                            {user.isActive ? "Deactivate" : "Activate"}
                          </button>

                          {/* Delete Account Button */}
                          <button
                            type="button"
                            onClick={() => void handleDelete(user)}
                            className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Dedicated Change PIN Modal */}
      {pinModalUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 "
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-[#c9d2de] bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-3 border-b border-[#dde3ea] pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 text-[#1f5fbf]">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  </div>
                  <h3 className="text-base font-bold text-[#1a2433]">Change Staff PIN</h3>
                </div>
                <p className="mt-1 text-xs text-[#4a5568]">
                  Set a new 4 or 6-digit numeric login PIN for <strong className="text-[#1a2433]">{pinModalUser.name}</strong>
                </p>
              </div>

              <button
                type="button"
                onClick={handleClosePinModal}
                disabled={modalSaving}
                className="rounded-lg p-1.5 text-[#4a5568] hover:bg-[#e8edf3] hover:text-[#1a2433] transition disabled:opacity-50"
                aria-label="Close dialog"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-md border border-rose-500/40 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
              >
                <svg className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSavePinModal} className="mt-5 space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-medium text-[#1a2433]">
                    New Numeric PIN <span className="text-[#1f5fbf]">*</span>
                  </label>
                  {modalNewPin.length > 0 && (
                    <span className={`text-xs font-mono ${modalNewPin.length === 4 || modalNewPin.length === 6 ? "text-emerald-700" : "text-amber-700"}`}>
                      {modalNewPin.length} digits {modalNewPin.length === 4 || modalNewPin.length === 6 ? "(Valid)" : "(4 or 6 digits)"}
                    </span>
                  )}
                </div>

                <div className="relative mt-1.5">
                  <input
                    type={modalShowPin ? "text" : "password"}
                    inputMode="numeric"
                    autoFocus
                    value={modalNewPin}
                    onChange={(e) => setModalNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="Enter 4 or 6 digits"
                    required
                    className="w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] pl-3.5 pr-10 py-2.5 font-mono text-sm text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                  />
                  <button
                    type="button"
                    onClick={() => setModalShowPin((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#4a5568] hover:text-[#1a2433] transition"
                    aria-label={modalShowPin ? "Hide PIN" : "Show PIN"}
                  >
                    {modalShowPin ? (
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-medium text-[#1a2433]">
                    Confirm New PIN <span className="text-[#1f5fbf]">*</span>
                  </label>
                  {modalConfirmPin.length > 0 && (
                    <span
                      className={`text-xs font-semibold ${
                        modalNewPin === modalConfirmPin ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {modalNewPin === modalConfirmPin ? "PINs match" : "Does not match"}
                    </span>
                  )}
                </div>

                <input
                  type={modalShowPin ? "text" : "password"}
                  inputMode="numeric"
                  value={modalConfirmPin}
                  onChange={(e) => setModalConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="Re-enter new PIN"
                  required
                  className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 font-mono text-sm text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                />
              </div>

              <div className="flex gap-2.5 pt-3">
                <button
                  type="submit"
                  disabled={
                    modalSaving ||
                    (modalNewPin.length !== 4 && modalNewPin.length !== 6) ||
                    (modalConfirmPin.length !== 4 && modalConfirmPin.length !== 6) ||
                    modalNewPin !== modalConfirmPin
                  }
                  className="flex-1 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {modalSaving ? "Saving PIN..." : "Update PIN Now"}
                </button>
                <button
                  type="button"
                  onClick={handleClosePinModal}
                  disabled={modalSaving}
                  className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-4 py-2.5 text-xs font-semibold text-[#4a5568] transition hover:bg-[#e8edf3] hover:text-[#1a2433] disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
