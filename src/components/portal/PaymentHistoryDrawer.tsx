"use client";

import { useState } from "react";
import { ArrowLeft, Printer, X } from "lucide-react";
import { formatDateTime, formatNGN } from "@/lib/currency";
import { getStatusMeta } from "@/lib/status-styles";
import type { PaymentRecord } from "@/lib/marketplace";

interface PaymentHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  role: "plumber" | "customer";
  actorName: string;
  payments: PaymentRecord[];
  totalAmount: number;
}

export function PaymentHistoryDrawer({
  open,
  onClose,
  role,
  actorName,
  payments,
  totalAmount,
}: PaymentHistoryDrawerProps) {
  const [selectedPayment, setSelectedPayment] = useState<PaymentRecord | null>(null);

  if (!open) return null;

  const isPlumber = role === "plumber";
  const title = isPlumber ? "Payouts" : "Payments";

  const esc = (value: unknown) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const closeAll = () => {
    setSelectedPayment(null);
    onClose();
  };

  const handlePrint = (payment: PaymentRecord) => {
    const win = window.open("", "_blank", "width=720,height=900");
    if (!win) {
      window.print();
      return;
    }
    const statusLabel = esc(getStatusMeta(payment.verification_status).label);
    const isPaid = ['verified', 'confirmed'].includes(String(payment.verification_status));
    const dateText = formatDateTime(payment.payment_date || payment.created_at);
    const amountShown = isPlumber ? payment.plumber_payable : payment.total_payment;
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>FlowGuard Receipt — ${esc(payment.ticket_number)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #14213D; background: #fff; margin: 0; padding: 32px; }
    .card { max-width: 600px; margin: 0 auto; border: 1px solid #E7DFD0; border-radius: 16px; overflow: hidden; }
    .head { background: #0B1F3A; color: #fff; padding: 24px 28px; display: flex; justify-content: space-between; align-items: flex-start; }
    .head h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
    .head p { margin: 4px 0 0; font-size: 12px; color: #C9D3E0; }
    .badge { background: #F5B301; color: #0B1F3A; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; }
    .body { padding: 24px 28px; }
    .hero { border-bottom: 1px solid #E7DFD0; padding-bottom: 16px; margin-bottom: 16px; }
    .hero-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #6B6557; font-weight: 600; }
    .hero-val { font-size: 30px; font-weight: 800; color: #0B1F3A; margin: 4px 0 0; font-variant-numeric: tabular-nums; }
    .row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #E7DFD0; font-size: 13px; }
    .row:last-child { border-bottom: none; }
    .label { color: #6B6557; }
    .val { font-weight: 600; color: #14213D; font-variant-numeric: tabular-nums; }
    .foot { background: #FBF7F0; padding: 14px 28px; font-size: 11px; color: #6B6557; text-align: center; }
    @media print { body { padding: 0; } .card { border: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div>
        <h1>FlowGuard Plumbing</h1>
        <p>Kano State, Nigeria · 0806 329 8575</p>
      </div>
      <span class="badge">${statusLabel}</span>
    </div>
    <div class="body">
      <div class="hero">
        <div class="hero-label">${isPlumber ? (isPaid ? "Net payout" : "Payout pending") : isPaid ? "Payment receipt" : "Payment pending"}</div>
        <div class="hero-val">${formatNGN(amountShown)}</div>
      </div>
      <div class="row"><span class="label">Ticket</span><span class="val">${esc(payment.ticket_number)}</span></div>
      <div class="row"><span class="label">${isPlumber ? "Technician" : "Customer"}</span><span class="val">${esc(actorName)}</span></div>
      <div class="row"><span class="label">Date</span><span class="val">${dateText}</span></div>
      <div class="row"><span class="label">Method</span><span class="val">${esc((payment.payment_method || "bank_transfer").replace(/_/g, " "))}</span></div>
      ${payment.transaction_ref ? `<div class="row"><span class="label">Reference</span><span class="val">${esc(payment.transaction_ref)}</span></div>` : ""}
      <div class="row"><span class="label">Labour</span><span class="val">${formatNGN(payment.labour_portion)}</span></div>
      <div class="row"><span class="label">Materials</span><span class="val">${formatNGN(payment.materials_portion)}</span></div>
      ${isPlumber ? `<div class="row"><span class="label">Platform commission</span><span class="val">-${formatNGN(payment.company_commission)}</span></div>` : ""}
      <div class="row"><span class="label">${isPlumber ? "Net payout" : isPaid ? "Total paid" : "Total due"}</span><span class="val">${formatNGN(amountShown)}</span></div>
    </div>
    <div class="foot">FlowGuard Plumbing Enterprises · Official Receipt</div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0B1F3A]/45">
      <div className="flex h-full w-full flex-col bg-[#FBF7F0] shadow-2xl md:w-[540px]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E7DFD0] px-5 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={selectedPayment ? () => setSelectedPayment(null) : closeAll}
              aria-label="Back"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#0B1F3A]"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h3 className="font-heading text-lg font-bold tracking-[-0.02em] text-[#0B1F3A]">
                {selectedPayment ? selectedPayment.ticket_number : title}
              </h3>
              <p className="text-xs text-[#6B6557]">
                {selectedPayment
                  ? getStatusMeta(selectedPayment.verification_status).label
                  : `${payments.length} record${payments.length === 1 ? "" : "s"}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAll}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[#6B6557] hover:text-[#0B1F3A]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 pb-[calc(2rem+env(safe-area-inset-bottom))]">
          {selectedPayment ? (
            <div className="space-y-5">
              <div className="rounded-[20px] bg-[#0B1F3A] px-5 py-5 text-white">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                  {isPlumber ? "Net payout" : "Total paid"}
                </p>
                <p className="mt-1 font-heading text-3xl font-bold tracking-[-0.03em] tabular-nums">
                  {formatNGN(
                    isPlumber
                      ? selectedPayment.plumber_payable
                      : selectedPayment.total_payment
                  )}
                </p>
                <p className="mt-1 text-xs text-white/75">
                  {formatDateTime(selectedPayment.payment_date || selectedPayment.created_at)}
                </p>
              </div>

              <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0] text-sm">
                <div className="flex items-center justify-between py-3">
                  <span className="text-[#6B6557]">Ticket</span>
                  <span className="font-mono font-semibold text-[#14213D]">
                    {selectedPayment.ticket_number}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3">
                  <span className="text-[#6B6557]">Status</span>
                  <span className="font-semibold text-[#0B1F3A]">
                    {getStatusMeta(selectedPayment.verification_status).label}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3">
                  <span className="text-[#6B6557]">Method</span>
                  <span className="font-medium capitalize text-[#14213D]">
                    {(selectedPayment.payment_method || "bank_transfer").replace(/_/g, " ")}
                  </span>
                </div>
                {selectedPayment.transaction_ref && (
                  <div className="flex items-center justify-between py-3">
                    <span className="text-[#6B6557]">Reference</span>
                    <span className="font-mono text-xs font-semibold text-[#14213D]">
                      {selectedPayment.transaction_ref}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between py-3">
                  <span className="text-[#6B6557]">Labour</span>
                  <span className="font-semibold tabular-nums text-[#14213D]">
                    {formatNGN(selectedPayment.labour_portion)}
                  </span>
                </div>
                <div className="flex items-center justify-between py-3">
                  <span className="text-[#6B6557]">Materials</span>
                  <span className="font-semibold tabular-nums text-[#14213D]">
                    {formatNGN(selectedPayment.materials_portion)}
                  </span>
                </div>
                {isPlumber && (
                  <div className="flex items-center justify-between py-3">
                    <span className="text-[#6B6557]">Commission</span>
                    <span className="font-semibold tabular-nums text-[#14213D]">
                      -{formatNGN(selectedPayment.company_commission)}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => handlePrint(selectedPayment)}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150"
              >
                <Printer className="h-4 w-4" />
                Print receipt
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Summary total */}
              <div className="rounded-[20px] bg-[#0B1F3A] px-5 py-5 text-white">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                  {isPlumber ? "Verified payouts" : "Total paid"}
                </p>
                <p className="mt-1 font-heading text-3xl font-bold tracking-[-0.03em] tabular-nums">
                  {formatNGN(totalAmount)}
                </p>
              </div>

              {payments.length === 0 ? (
                <p className="border-t border-[#E7DFD0] py-10 text-center text-sm text-[#6B6557]">
                  No {isPlumber ? "payouts" : "payments"} recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0]">
                  {payments.map((p) => {
                    const badge = getStatusMeta(p.verification_status);
                    const amount = isPlumber ? p.plumber_payable : p.total_payment;
                    return (
                      <div
                        key={p.id}
                        className="flex min-h-[68px] items-center justify-between gap-3 py-3.5"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedPayment(p)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="font-mono text-xs font-semibold text-[#0B1F3A]">
                            {p.ticket_number} · {badge.label}
                          </p>
                          <p className="mt-0.5 text-xs text-[#6B6557]">
                            {formatDateTime(p.payment_date || p.created_at)}
                          </p>
                        </button>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedPayment(p)}
                            className="font-heading text-sm font-bold tabular-nums text-[#0B1F3A]"
                          >
                            {formatNGN(amount)}
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrint(p)}
                            aria-label={`Print receipt for ${p.ticket_number}`}
                            className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#0B1F3A] hover:bg-[#0B1F3A]/5"
                          >
                            <Printer className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
