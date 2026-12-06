"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminNav from "@/components/AdminNav";

type Role = "staff" | "admin";

type CafeUser = {
  id: number;
  name: string;
  role: Role;
  username: string | null;
  hasPin: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt?: string;
};

export default function CafeUsersPage() {
  const router = useRouter();
  // Session expired mid-action: leave the message on screen briefly, then go to the login page,
  // which brings the admin back here afterwards.
  const sendToLogin = () => {
    setTimeout(() => router.replace("/admin/login?redirect=/admin/cafe-users"), 1500);
  };
  const [users, setUsers] = useState<CafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Form states
  const [formName, setFormName] = useState("");
  const [formRole, setFormRole] = useState<Role>("staff");
  const [formUsername, setFormUsername] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  // The signed-in admin: they cannot remove their own admin access.
  const [meId, setMeId] = useState<number | null>(null);
  const editingUser = users.find((user) => user.id === editingId) ?? null;

  const loadUsers = useCallback(async () => {
    try {
      const [response, meResponse] = await Promise.all([
        fetch("/api/admin/cafe-users", { cache: "no-store" }),
        fetch("/api/admin/login", { cache: "no-store" }),
      ]);
      const data = await response.json();
      if (meResponse.ok) setMeId((await meResponse.json()).user?.id ?? null);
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

    const isAdmin = formRole === "admin";
    // Staff sign in to the POS with a PIN; admins sign in to the back office with a user name and
    // password (and may have a PIN too, to use the POS).
    if (!isAdmin && !/^\d{4}$/.test(formUsername.trim())) {
      setMessage({ type: "error", text: "Staff need a 4-digit user name to sign in to the POS." });
      return;
    }
    if (isAdmin && !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(formUsername.trim().toLowerCase())) {
      setMessage({ type: "error", text: "An admin needs a user name of 3–40 letters, numbers, dots, dashes or underscores." });
      return;
    }
    const hadPassword = editingUser?.role === "admin";
    if (isAdmin && (formPassword || !hadPassword) && (formPassword.length < 8 || formPassword.length > 128)) {
      setMessage({ type: "error", text: hadPassword ? "A new password must be 8–128 characters." : "An admin needs a password of 8–128 characters." });
      return;
    }


    setSaving(true);
    setMessage(null);

    try {
      const url = editingId ? `/api/admin/cafe-users/${editingId}` : "/api/admin/cafe-users";
      const payload: { name: string; role: Role; username?: string; password?: string } = {
        name: formName.trim(),
        role: formRole,
      };
      payload.username = formUsername.trim().toLowerCase();
      if (isAdmin && formPassword) payload.password = formPassword;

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
        sendToLogin();
        return;
      }

      if (!response.ok) throw new Error(data.error || "Failed to save staff member");

      setMessage({
        type: "success",
        text: editingId
          ? `"${formName.trim()}" updated${isAdmin ? " (admin)" : ""}.`
          : isAdmin
            ? `Admin "${formName.trim()}" added. They sign in to the back office as "${payload.username}".`
            : `Staff member "${formName.trim()}" added with user name ${payload.username}. They create their own PIN the first time they sign in.`,
      });

      resetForm();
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
    setFormRole(user.role);
    setFormUsername(user.username ?? "");
    setFormPassword("");
    setMessage(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  function resetForm() {
    setEditingId(null);
    setFormName("");
    setFormRole("staff");
    setFormUsername("");
    setFormPassword("");
  }
  const handleCancelEdit = resetForm;

  const handleResetPin = async (user: CafeUser) => {
    if (!confirm(`Reset the PIN of "${user.name}"? Their PIN is deleted, and they create a new one the next time they sign in with user name ${user.username ?? ""}.`)) return;
    try {
      const response = await fetch(`/api/admin/cafe-users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetPin: true }),
      });
      const data = await response.json();
      if (response.status === 401) {
        setMessage({ type: "error", text: "Admin session expired. Redirecting to login..." });
        sendToLogin();
        return;
      }
      if (!response.ok) throw new Error(data.error || "Failed to reset the PIN");
      setMessage({ type: "success", text: `PIN of "${user.name}" reset. They create a new one at their next sign-in.` });
      await loadUsers();
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "Failed to reset the PIN" });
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
        sendToLogin();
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
        sendToLogin();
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
  const adminCount = users.filter((u) => u.isActive && u.role === "admin").length;

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Users & Roles" />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Top Header */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold text-[#1a2433] sm:text-2xl">
                Users &amp; Roles
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1f5fbf]/40 bg-[#1f5fbf]/10 px-3 py-1 text-xs font-semibold text-[#1f5fbf]">
                <span className="h-2 w-2 rounded-full bg-emerald-600" />
                {activeCount} active · {adminCount} admin{adminCount === 1 ? "" : "s"}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-[#64748b]">
              Staff sign in to the POS with a PIN. Admins also sign in to this back office with a user name and password.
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
                    {editingId ? "Edit User" : "Add a User"}
                  </h2>
                  {editingId && (
                    <span className="rounded-full bg-[#1f5fbf]/15 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-[#1f5fbf] border border-[#1f5fbf]/30">
                      Editing #{editingId}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#4a5568] mt-0.5">
                  {editingId
                    ? "Change the name, user name or role"
                    : "Staff get a 4-digit user name; admins also get a back-office sign-in"}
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

                <fieldset>
                  <legend className="block text-sm font-medium text-[#1a2433]">Role</legend>
                  <div className="mt-1.5 grid grid-cols-2 gap-2">
                    {(["staff", "admin"] as const).map((role) => {
                      const ownAccount = editingId !== null && editingId === meId && role === "staff";
                      return (
                        <label
                          key={role}
                          className={`flex cursor-pointer flex-col rounded-md border px-3 py-2 text-xs transition ${
                            formRole === role ? "border-[#1f5fbf] bg-[#1f5fbf]/10" : "border-[#c9d2de] bg-[#f7f9fc]"
                          } ${ownAccount ? "cursor-not-allowed opacity-50" : ""}`}
                        >
                          <span className="flex items-center gap-2 font-semibold text-[#1a2433]">
                            <input
                              type="radio"
                              name="role"
                              value={role}
                              checked={formRole === role}
                              disabled={ownAccount}
                              onChange={() => {
                                setFormRole(role);
                                // Staff user names are 4 digits; an admin's is a name.
                                if (role === "staff" && !/^\d{4}$/.test(formUsername)) setFormUsername("");
                              }}
                              className="accent-[#1f5fbf]"
                            />
                            {role === "admin" ? "Admin" : "Staff"}
                          </span>
                          <span className="mt-0.5 text-[#4a5568]">{role === "admin" ? "POS and back office" : "POS only"}</span>
                        </label>
                      );
                    })}
                  </div>
                  {editingId !== null && editingId === meId && (
                    <p className="mt-1 text-xs text-[#4a5568]">This is you. Another admin must remove your admin role.</p>
                  )}
                </fieldset>

                {formRole === "staff" && (
                  <div>
                    <label htmlFor="staff-code" className="block text-sm font-medium text-[#1a2433]">
                      POS user name <span className="text-[#1f5fbf]">*</span>
                    </label>
                    <input
                      id="staff-code"
                      type="text"
                      inputMode="numeric"
                      value={formUsername}
                      onChange={(e) => setFormUsername(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="4 digits, e.g. 1042"
                      autoComplete="off"
                      required
                      className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 font-mono text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                    />
                    <p className="mt-1 text-xs text-[#4a5568]">The 4-digit number staff type, with their PIN, to sign in to the POS.</p>
                  </div>
                )}

                {formRole === "admin" && (
                  <>
                    <div>
                      <label htmlFor="user-username" className="block text-sm font-medium text-[#1a2433]">
                        Back-office user name <span className="text-[#1f5fbf]">*</span>
                      </label>
                      <input
                        id="user-username"
                        type="text"
                        value={formUsername}
                        onChange={(e) => setFormUsername(e.target.value.toLowerCase().replace(/\s/g, ""))}
                        placeholder="e.g. ramesh"
                        maxLength={40}
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        required
                        className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 font-mono text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                      />
                    </div>
                    <div>
                      <label htmlFor="user-password" className="block text-sm font-medium text-[#1a2433]">
                        {editingUser?.role === "admin" ? "New password" : "Password"}{" "}
                        {editingUser?.role !== "admin" && <span className="text-[#1f5fbf]">*</span>}
                      </label>
                      <input
                        id="user-password"
                        type="password"
                        value={formPassword}
                        onChange={(e) => setFormPassword(e.target.value)}
                        placeholder={editingUser?.role === "admin" ? "Leave blank to keep the current password" : "At least 8 characters"}
                        maxLength={128}
                        autoComplete="new-password"
                        required={editingUser?.role !== "admin"}
                        className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                      />
                      <p className="mt-1 text-xs text-[#4a5568]">
                        {editingUser?.role === "admin"
                          ? "Changing it signs this admin out of the back office everywhere."
                          : "8 to 128 characters, used with the user name to sign in to the back office."}
                      </p>
                    </div>
                  </>
                )}

                {formRole === "staff" && (
                  <p className="rounded-md bg-[#eef1f5] px-3 py-2 text-xs text-[#4a5568]">
                    You set only the user name. The staff member creates their own PIN at their first sign-in, so nobody else
                    ever knows it. If they forget it, use <strong>Reset PIN</strong> on their card.
                  </p>
                )}

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : editingId ? "Save Changes" : formRole === "admin" ? "Add Admin" : "Add Staff Member"}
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
                    <span>Each staff member has a unique 4-digit user name; they create their own 4-digit PIN at first sign-in</span>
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
                    <span>Nobody, not even an admin, can see a PIN. A forgotten PIN is cleared with Reset PIN, and the staff member creates a new one</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>Admins sign in at <code className="rounded bg-[#eef1f5] px-1 py-0.5 text-[#1f5fbf]">/admin/login</code> with their user name and password, and can add users and give them the admin role</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="text-[#1f5fbf]">•</span>
                    <span>On a POS, printer settings need an admin: signed in there, or entering their user name and password</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Staff List Grid */}
            <div>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-bold text-[#1a2433]">Users ({users.length})</h2>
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

                    const isMe = user.id === meId;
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
                                <h3 className="text-sm font-bold text-[#1a2433]">
                                  {user.name}
                                  {isMe && <span className="ml-1.5 text-xs font-semibold text-[#4a5568]">(you)</span>}
                                </h3>
                                <p className="text-xs text-[#4a5568]">
                                  {user.role === "admin" ? (
                                    <>
                                      <span className="rounded bg-[#1a2433] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Admin</span>
                                      {user.username && <span className="ml-1.5 font-mono">{user.username}</span>}
                                    </>
                                  ) : (
                                    <>POS Staff{user.username && <span className="ml-1.5 font-mono">{user.username}</span>}</>
                                  )}{" "}
                                  • #{user.id}
                                </p>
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
                              {user.hasPin ? (
                                <span className="font-semibold text-emerald-700">Created by staff</span>
                              ) : user.role === "staff" ? (
                                <span className="font-semibold text-amber-700">Not created yet</span>
                              ) : (
                                <span className="text-[#64748b]">None (back office only)</span>
                              )}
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
                          {/* Reset PIN */}
                          <button
                            type="button"
                            onClick={() => void handleResetPin(user)}
                            disabled={!user.hasPin}
                            title={user.hasPin ? "Clear the PIN so the staff member creates a new one" : "No PIN to reset"}
                            className="flex items-center justify-center gap-1.5 rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-3 py-1.5 text-xs font-bold text-[#1f5fbf] transition hover:bg-[#1f5fbf]/25 hover:border-[#1f5fbf] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <span>Reset PIN</span>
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
                            <span>Edit</span>
                          </button>

                          {/* Toggle Active Button */}
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(user)}
                            disabled={isMe}
                            title={isMe ? "You cannot deactivate your own account" : undefined}
                            className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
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
                            disabled={isMe}
                            title={isMe ? "You cannot delete your own account" : undefined}
                            className="disabled:cursor-not-allowed disabled:opacity-40 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20"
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
    </main>
  );
}
