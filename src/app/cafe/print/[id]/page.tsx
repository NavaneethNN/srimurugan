"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import KitchenOrderTicketModal, { type KotOrder } from "@/components/KitchenOrderTicket";
import { KotPrintArea } from "@/components/KotPaper";
import AdminPasswordPrompt from "@/components/AdminPasswordPrompt";
import PrinterSetup from "@/components/PrinterSetup";
import { useKotPrinter } from "@/components/useKotPrinter";
import Icon from "@/components/Icon";

export default function CafePrintPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const orderId = params?.id ? Number(params.id) : null;
  const autoPrint = searchParams?.get("autoprint") === "1";

  const [order, setOrder] = useState<KotOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [staffUser, setStaffUser] = useState<{ id: number; name: string; isAdmin?: boolean } | null>(null);
  const [showPrinterSetup, setShowPrinterSetup] = useState(false);
  // Printer settings are admin-only: unless an admin is signed in here, an admin's user name and
  // password are asked every time they are opened.
  const [askPrinterPassword, setAskPrinterPassword] = useState(false);
  const printer = useKotPrinter({ stationsUrl: "/api/cafe/stations" });

  useEffect(() => {
    async function init() {
      try {
        if (!orderId || !Number.isSafeInteger(orderId)) {
          setError("Invalid order ID.");
          setLoading(false);
          return;
        }

        // Session and order load together; the order route checks the session itself.
        const [sessionRes, orderRes] = await Promise.all([
          fetch("/api/cafe/session", { cache: "no-store" }),
          fetch(`/api/cafe/food-orders/${orderId}`, { cache: "no-store" }),
        ]);
        if (!sessionRes.ok || orderRes.status === 401) {
          router.replace("/cafe/login");
          return;
        }
        const [sessionData, orderData] = await Promise.all([sessionRes.json(), orderRes.json()]);
        setStaffUser(sessionData.user);
        if (!orderRes.ok) {
          throw new Error(orderData.error || "Order not found.");
        }
        setOrder(orderData.order);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to load order.");
      } finally {
        setLoading(false);
      }
    }
    void init();
  }, [orderId, router]);

  async function recordPrint(printed: KotOrder, stationKey: string) {
    try {
      const response = await fetch(`/api/cafe/food-orders/${printed.id}/kot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ station: stationKey, auto: false }),
      });
      const data = await response.json();
      if (response.ok && data.claimed) setOrder((current) => (current ? { ...current, kotPrints: data.kotPrints } : current));
    } catch {
      /* the ticket printed; the record is only for the board */
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#eef1f5] text-[#1a2433]">
        <p className="text-sm font-semibold text-[#4a5568]">Loading Kitchen Order Ticket…</p>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#eef1f5] p-4 text-[#1a2433]">
        <div className="w-full max-w-md rounded-lg border border-[#c9d2de] bg-white p-6 text-center">
          <p className="text-sm font-semibold text-rose-700">{error || "Order not found."}</p>
          <Link
            href="/cafe/pos"
            className="mt-4 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-[#1f5fbf] px-4 text-xs font-bold text-white"
          >
            <Icon name="arrowLeft" className="h-3.5 w-3.5" />
            Return to Cafe POS
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#eef1f5]">
      <KitchenOrderTicketModal
        order={order}
        printer={printer}
        currentStaffName={staffUser?.name}
        onPrinted={(printed, stationKey) => void recordPrint(printed, stationKey)}
        onOpenSetup={() => (staffUser?.isAdmin ? setShowPrinterSetup(true) : setAskPrinterPassword(true))}
        onClose={() => router.push("/cafe/pos")}
        autoPrint={autoPrint}
      />
      {askPrinterPassword && (
        <AdminPasswordPrompt
          purpose="printer settings"
          onCancel={() => setAskPrinterPassword(false)}
          onUnlocked={() => {
            setAskPrinterPassword(false);
            setShowPrinterSetup(true);
          }}
        />
      )}
      {showPrinterSetup && <PrinterSetup printer={printer} onClose={() => setShowPrinterSetup(false)} />}
      <KotPrintArea job={printer.job} />
    </div>
  );
}
