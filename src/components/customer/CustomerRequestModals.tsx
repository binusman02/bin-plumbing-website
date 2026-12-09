"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, CheckCircle2, Copy, Crosshair, Loader2, MapPin, MessageSquare, Phone, Printer, RefreshCw, Star, Upload, X } from "lucide-react";
import { uploadChatFile } from "@/components/chat/ChatAttachment";
import { LiveMap, type LiveMapMarker } from "@/components/map/LiveMap";
import { QuotationPreviewModal, type QuotationPreviewData } from "@/components/portal/QuotationPreviewModal";
import { Avatar } from "@/components/ui";
import { ClassicSelect } from "@/components/ui/ClassicSelect";
import { useNowTick, useRoadRoute } from "@/hooks/useLiveTracking";
import { formatNGN } from "@/lib/currency";
import { calculateDistanceKm, formatDistance } from "@/lib/geo";
import { getStatusMeta } from "@/lib/status-styles";
import type {
  PaymentRecord,
  RequestStatus,
  ServiceCategorySetting,
  ServiceRequestRecord,
  StructuredQuotation,
} from "@/lib/marketplace";

function getCustomerProgressSegments(status: RequestStatus): number {
  if (status === "completed") return 4;
  if (status === "in_progress" || status === "work_completed" || status === "awaiting_final_payment") return 3;
  if (
    status === "contacted" ||
    status === "scheduled" ||
    status === "inspection_required" ||
    status === "quotation_submitted" ||
    status === "awaiting_approval" ||
    status === "approved"
  ) {
    return 2;
  }
  return 1;
}

export interface BankDetailsInfo {
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
}

interface CustomerRequestDrawerProps {
  selectedRequest: ServiceRequestRecord | null;
  assignedPlumberAvatar?: string;
  assignedPlumberLocation?: { lat: number; lng: number; updatedAt?: string };
  quotations: StructuredQuotation[];
  payments?: PaymentRecord[];
  bankDetails?: BankDetailsInfo;
  supportPhone?: string;
  isPending: boolean;
  onClose: () => void;
  onOpenChat?: (ticketNumber: string) => void;
  onQuoteDecision: (quote: StructuredQuotation, decision: "approved" | "rejected") => void;
  onRequestAgain?: (req: ServiceRequestRecord) => void;
  onLeaveReview?: (req: ServiceRequestRecord) => void;
  onUploadPaymentProof?: (ticketNumber: string, fileName: string, url: string) => Promise<void>;
}

export function CustomerRequestDrawer({
  selectedRequest,
  assignedPlumberAvatar,
  assignedPlumberLocation,
  quotations,
  payments = [],
  bankDetails,
  supportPhone = "+2348063298575",
  isPending,
  onClose,
  onOpenChat,
  onQuoteDecision,
  onRequestAgain,
  onLeaveReview,
  onUploadPaymentProof,
}: CustomerRequestDrawerProps) {
  const proofInputRef = useRef<HTMLInputElement | null>(null);
  const [proofUploading, setProofUploading] = useState(false);
  const [proofMessage, setProofMessage] = useState<string | null>(null);
  const [previewQuote, setPreviewQuote] = useState<QuotationPreviewData | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => {
        setCopiedField((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const nowMs = useNowTick(30_000, Boolean(selectedRequest));

  const isTrackable =
    selectedRequest != null &&
    !["completed", "cancelled"].includes(selectedRequest.status);

  const { route: drawerRoadRoute } = useRoadRoute({
    as: "customer",
    ticket: selectedRequest?.ticket_number ?? undefined,
    plumber: assignedPlumberLocation
      ? { lat: assignedPlumberLocation.lat, lng: assignedPlumberLocation.lng }
      : null,
    destination:
      selectedRequest?.customer_lat != null && selectedRequest?.customer_lng != null
        ? { lat: selectedRequest.customer_lat, lng: selectedRequest.customer_lng }
        : null,
    enabled: Boolean(
      isTrackable &&
        assignedPlumberLocation &&
        selectedRequest?.customer_lat != null &&
        selectedRequest?.customer_lng != null
    ),
  });

  if (!selectedRequest) return null;

  const reqQuotes = quotations.filter((q) => q.ticket_number === selectedRequest.ticket_number);
  const reqPayments = payments.filter((p) => p.ticket_number === selectedRequest.ticket_number);
  const hasConfirmedPayment = reqPayments.some((p) => p.verification_status === "verified");
  const hasApprovedQuote = reqQuotes.some((q) => q.customer_approval_status === "approved");
  const isWorkCompleted = ["work_completed", "awaiting_final_payment"].includes(
    selectedRequest.status
  );

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setProofUploading(true);
    setProofMessage(null);
    try {
      const attachment = await uploadChatFile(file);
      if (onUploadPaymentProof) {
        await onUploadPaymentProof(selectedRequest.ticket_number, file.name, attachment.url);
      }
      setProofMessage("Payment proof uploaded. Status will show Confirmed once verified by Admin.");
    } catch (err) {
      setProofMessage(err instanceof Error ? err.message : "Failed to upload payment proof.");
    } finally {
      setProofUploading(false);
    }
  };

  const showFullBleedMap =
    !["completed", "cancelled"].includes(selectedRequest.status) &&
    Boolean(
      assignedPlumberLocation ||
        (selectedRequest.customer_lat != null && selectedRequest.customer_lng != null)
    );

  const etaHeadline = (() => {
    if (
      drawerRoadRoute?.ok &&
      drawerRoadRoute.durationS != null &&
      assignedPlumberLocation
    ) {
      const arrival = new Date(nowMs + Math.max(60, drawerRoadRoute.durationS) * 1000);
      return `Arrives ${arrival.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    }
    const meta = getStatusMeta(selectedRequest.status);
    return meta.label;
  })();

  const distanceLabel = (() => {
    if (
      !assignedPlumberLocation ||
      selectedRequest.customer_lat == null ||
      selectedRequest.customer_lng == null
    ) {
      return null;
    }
    if (drawerRoadRoute?.ok && drawerRoadRoute.distanceM != null) {
      return formatDistance(drawerRoadRoute.distanceM / 1000);
    }
    const km = calculateDistanceKm(
      assignedPlumberLocation.lat,
      assignedPlumberLocation.lng,
      selectedRequest.customer_lat,
      selectedRequest.customer_lng
    );
    return formatDistance(km);
  })();

  const progressSegments = getCustomerProgressSegments(selectedRequest.status);
  const telHref = `tel:${supportPhone.replace(/\s+/g, "")}`;
  const activeQuote =
    reqQuotes.find((q) => q.customer_approval_status === "approved") || reqQuotes[0];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0B1F3A]/55"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-[#FBF7F0] text-[#14213D] shadow-2xl md:w-[70%] md:max-w-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {showFullBleedMap ? (
          <div className="relative h-[40vh] min-h-[240px] w-full shrink-0 bg-[#0B1F3A]">
            <LiveMap
              markers={(() => {
                const list: LiveMapMarker[] = [];
                if (
                  selectedRequest.customer_lat != null &&
                  selectedRequest.customer_lng != null
                ) {
                  list.push({
                    id: "customer-loc",
                    lat: selectedRequest.customer_lat,
                    lng: selectedRequest.customer_lng,
                    label: "Your Property",
                    subtitle: selectedRequest.address_in_kano,
                    kind: "customer",
                  });
                }
                if (assignedPlumberLocation) {
                  list.push({
                    id: "plumber-loc",
                    lat: assignedPlumberLocation.lat,
                    lng: assignedPlumberLocation.lng,
                    label: selectedRequest.assigned_technician || "Plumber",
                    subtitle: "Live technician GPS",
                    kind: "plumber_online",
                  });
                }
                return list;
              })()}
              roadRoutePoints={
                drawerRoadRoute?.ok &&
                drawerRoadRoute.points &&
                drawerRoadRoute.points.length >= 2
                  ? drawerRoadRoute.points
                  : undefined
              }
              straightLine={
                !(
                  drawerRoadRoute?.ok &&
                  drawerRoadRoute.points &&
                  drawerRoadRoute.points.length >= 2
                ) &&
                assignedPlumberLocation &&
                selectedRequest.customer_lat != null &&
                selectedRequest.customer_lng != null
                  ? [
                      [assignedPlumberLocation.lat, assignedPlumberLocation.lng],
                      [selectedRequest.customer_lat, selectedRequest.customer_lng],
                    ]
                  : undefined
              }
              heightClassName="h-full"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="absolute left-3.5 top-3.5 z-20 flex h-11 w-11 items-center justify-center rounded-full bg-[#FBF7F0] text-[#14213D] shadow-md transition duration-150 active:opacity-80"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="absolute right-3.5 top-3.5 z-20 rounded-full bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold tabular-nums text-white shadow-md">
              {selectedRequest.ticket_number}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between border-b border-[#E7DFD0] bg-[#FBF7F0] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#14213D] transition duration-150 active:opacity-80"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider tabular-nums text-[#6B6557]">
                  {selectedRequest.ticket_number}
                </p>
                <h3 className="font-heading text-lg font-bold tracking-tight text-[#14213D]">
                  {selectedRequest.problem_category || selectedRequest.property_type}
                </h3>
              </div>
            </div>
          </div>
        )}

        {/* Bottom sheet with drag handle */}
        <div
          className={`relative z-10 flex-1 overflow-y-auto bg-[#FBF7F0] px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] ${
            showFullBleedMap ? "-mt-6 rounded-t-[28px] shadow-[0_-8px_30px_rgba(11,31,58,0.14)]" : "pt-4"
          }`}
        >
          {showFullBleedMap && (
            <div className="flex justify-center pb-2 pt-3">
              <span className="h-1.5 w-10 rounded-full bg-[#E7DFD0]" aria-hidden="true" />
            </div>
          )}

          {/* Primary ETA / Status Hero Row */}
          <div className="flex items-baseline justify-between gap-3 pb-4 pt-1">
            <div>
              <h3 className="font-heading text-2xl font-bold tracking-tight tabular-nums text-[#14213D]">
                {etaHeadline}
              </h3>
              <p className="mt-0.5 text-sm text-[#6B6557]">
                {selectedRequest.problem_category || selectedRequest.property_type} · {selectedRequest.address_in_kano}
              </p>
            </div>
            {distanceLabel && (
              <span className="shrink-0 font-heading text-base font-bold tabular-nums text-[#14213D]">
                {distanceLabel}
              </span>
            )}
          </div>

          {/* 4-segment progress line */}
          <div className="mb-5 grid grid-cols-4 gap-1.5" aria-label="Job progress">
            {[1, 2, 3, 4].map((seg) => (
              <span
                key={seg}
                className={`h-1.5 rounded-full ${
                  seg <= progressSegments ? "bg-[#F5B301]" : "bg-[#E7DFD0]"
                }`}
              />
            ))}
          </div>

          {/* Flat rows list — no cards inside cards */}
          <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
            {/* Plumber row */}
            <div className="flex items-center justify-between gap-3 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar
                  name={selectedRequest.assigned_technician || "FlowGuard"}
                  src={assignedPlumberAvatar}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-[#14213D]">
                    {selectedRequest.assigned_technician || "Assigning a plumber"}
                  </p>
                  <p className="text-xs text-[#6B6557]">
                    {selectedRequest.assigned_technician ? "4.9 ★ · Verified technician" : "Kano dispatch desk"}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a
                  href={telHref}
                  aria-label="Call FlowGuard"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F5B301] text-[#0B1F3A] transition duration-150 active:opacity-85"
                >
                  <Phone className="h-4 w-4" />
                </a>
                {onOpenChat && (
                  <button
                    type="button"
                    aria-label="Chat"
                    onClick={() => {
                      const ticket = selectedRequest.ticket_number;
                      onClose();
                      onOpenChat(ticket);
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#14213D] transition duration-150 active:opacity-80"
                  >
                    <MessageSquare className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Quote rows */}
            {reqQuotes.length === 0 ? (
              <div className="flex items-center justify-between py-4 text-sm">
                <span className="text-[#6B6557]">Quote</span>
                <span className="font-medium text-[#14213D]">Pending inspection</span>
              </div>
            ) : (
              reqQuotes.map((q) => {
                const statusWord =
                  q.customer_approval_status === "approved"
                    ? "Approved"
                    : q.customer_approval_status === "rejected"
                      ? "Declined"
                      : "Waiting";
                return (
                  <div key={q.id} className="space-y-3 py-4 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-[#6B6557]">Quote</p>
                        <p className="font-heading text-lg font-bold tabular-nums text-[#14213D]">
                          {formatNGN(q.total_amount)}{" "}
                          <span className="font-sans text-xs font-semibold text-[#6B6557]">
                            · {statusWord}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewQuote({
                            id: q.id,
                            ticketNumber: q.ticket_number,
                            revisionNumber: q.revision_number,
                            createdAt: q.created_at,
                            status: q.customer_approval_status,
                            plumberName: q.plumber_name,
                            customerName: selectedRequest.customer_name,
                            customerPhone: selectedRequest.customer_phone,
                            customerAddress: selectedRequest.address_in_kano,
                            serviceCategory: selectedRequest.problem_category,
                            labourCharge: q.labour_charge,
                            materialsCost: q.materials_cost,
                            transportCharge: q.transport_charge || 0,
                            otherCharges: q.other_charges || 0,
                            totalAmount: q.total_amount,
                            items: q.items,
                            notes: q.notes,
                          })
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 px-2 text-xs font-semibold text-[#14213D] underline-offset-4 hover:underline"
                      >
                        <Printer className="h-3.5 w-3.5 text-[#6B6557]" />
                        Print
                      </button>
                    </div>

                    <div className="space-y-1 text-xs text-[#6B6557]">
                      <div className="flex justify-between">
                        <span>Labour</span>
                        <span className="font-medium tabular-nums text-[#14213D]">
                          {formatNGN(q.labour_charge)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Materials</span>
                        <span className="font-medium tabular-nums text-[#14213D]">
                          {formatNGN(q.materials_cost)}
                        </span>
                      </div>
                      {(q.transport_charge || 0) > 0 && (
                        <div className="flex justify-between">
                          <span>Transport</span>
                          <span className="font-medium tabular-nums text-[#14213D]">
                            {formatNGN(q.transport_charge)}
                          </span>
                        </div>
                      )}
                      {(q.other_charges || 0) > 0 && (
                        <div className="flex justify-between">
                          <span>Other</span>
                          <span className="font-medium tabular-nums text-[#14213D]">
                            {formatNGN(q.other_charges)}
                          </span>
                        </div>
                      )}
                    </div>

                    {q.items && q.items.length > 0 && (
                      <div className="space-y-1 border-t border-[#E7DFD0] pt-2 text-xs text-[#6B6557]">
                        {q.items.map((item, idx) => (
                          <div key={idx} className="flex justify-between gap-2">
                            <span>
                              {item.name}
                              {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                            </span>
                            <span className="font-medium tabular-nums text-[#14213D]">
                              {formatNGN(item.unitPrice * item.quantity)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {q.notes && <p className="text-xs text-[#6B6557]">{q.notes}</p>}

                    {q.customer_approval_status === "pending" && (
                      <div className="flex items-center gap-3 pt-1">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => onQuoteDecision(q, "approved")}
                          className="min-h-[48px] flex-1 rounded-[14px] bg-[#F5B301] px-4 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90 disabled:opacity-60"
                        >
                          Approve quote
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => onQuoteDecision(q, "rejected")}
                          className="min-h-[48px] rounded-[14px] px-4 text-sm font-semibold text-[#6B6557] transition hover:text-[#14213D] disabled:opacity-60"
                        >
                          Decline
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Payment row — lives inside each job next to the quote */}
            {(isWorkCompleted || hasApprovedQuote || reqPayments.length > 0) && (
              <div className="space-y-3 py-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-[#6B6557]">Payment</p>
                    <p className="font-heading text-base font-bold tabular-nums text-[#14213D]">
                      {hasConfirmedPayment
                        ? `${formatNGN(reqPayments[0]?.total_payment || activeQuote?.total_amount || 0)} · Paid`
                        : isWorkCompleted
                          ? "Ready to pay"
                          : "Pay after work"}
                    </p>
                  </div>
                  {hasConfirmedPayment && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      Verified
                    </span>
                  )}
                </div>

                {!hasConfirmedPayment && bankDetails?.bankAccountNumber && (
                  <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0] text-xs">
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-[#6B6557]">Bank</span>
                      <span className="font-semibold text-[#14213D]">
                        {bankDetails.bankName || "Configured Bank"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-2.5">
                      <span className="text-[#6B6557]">Account name</span>
                      <span className="text-right font-semibold text-[#14213D]">
                        {bankDetails.bankAccountName || "FlowGuard Plumbing Enterprises"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-2">
                      <span className="text-[#6B6557]">Account number</span>
                      <button
                        type="button"
                        onClick={() => handleCopy("acct", bankDetails.bankAccountNumber || "")}
                        className="inline-flex min-h-[36px] items-center gap-1.5 font-mono text-xs font-bold tabular-nums text-[#14213D]"
                      >
                        {bankDetails.bankAccountNumber}
                        {copiedField === "acct" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-[#6B6557]" />
                        )}
                      </button>
                    </div>
                    {activeQuote && activeQuote.total_amount > 0 && (
                      <div className="flex items-center justify-between gap-2 py-2">
                        <span className="text-[#6B6557]">Amount</span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy("amount", String(Math.round(activeQuote.total_amount)))
                          }
                          className="inline-flex min-h-[36px] items-center gap-1.5 font-bold tabular-nums text-[#14213D]"
                        >
                          {formatNGN(activeQuote.total_amount)}
                          {copiedField === "amount" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-[#6B6557]" />
                          )}
                        </button>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 py-2">
                      <span className="text-[#6B6557]">Reference</span>
                      <button
                        type="button"
                        onClick={() => handleCopy("ref", selectedRequest.ticket_number)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 font-mono text-xs font-semibold text-[#14213D]"
                      >
                        {selectedRequest.ticket_number}
                        {copiedField === "ref" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-[#6B6557]" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {!hasConfirmedPayment && (
                  <div>
                    <input
                      ref={proofInputRef}
                      type="file"
                      accept="image/*,.pdf"
                      onChange={handleProofUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={proofUploading}
                      onClick={() => proofInputRef.current?.click()}
                      className={`inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] text-sm font-bold transition duration-150 active:opacity-90 ${
                        isWorkCompleted
                          ? "bg-[#F5B301] text-[#0B1F3A]"
                          : "border border-[#E7DFD0] bg-white text-[#14213D]"
                      }`}
                    >
                      {proofUploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                      Upload receipt
                    </button>
                    {proofMessage && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        {proofMessage}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Issue description row */}
            {selectedRequest.issue_description && (
              <div className="py-4 text-sm">
                <p className="text-xs font-medium text-[#6B6557]">Notes</p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[#14213D]">
                  {selectedRequest.issue_description}
                </p>
              </div>
            )}

            {/* Completed actions */}
            {selectedRequest.status === "completed" && (
              <div className="flex flex-wrap items-center gap-3 py-4">
                {onRequestAgain && (
                  <button
                    type="button"
                    onClick={() => onRequestAgain(selectedRequest)}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-4 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Request again
                  </button>
                )}
                {onLeaveReview && (
                  <button
                    type="button"
                    onClick={() => onLeaveReview(selectedRequest)}
                    className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[14px] px-4 text-sm font-semibold text-[#14213D] hover:underline"
                  >
                    <Star className="h-4 w-4 text-[#F5B301]" />
                    Leave review
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {/* The preview sits inside the drawer overlay; stop its clicks from closing the drawer. */}
      <div onClick={(e) => e.stopPropagation()}>
        <QuotationPreviewModal
          quote={previewQuote}
          onClose={() => setPreviewQuote(null)}
        />
      </div>
    </div>
  );
}

interface CustomerNewRequestModalProps {
  open: boolean;
  serviceCategories?: ServiceCategorySetting[];
  newCategory: string;
  setNewCategory: (v: string) => void;
  newPriority: "standard" | "urgent";
  setNewPriority: (v: "standard" | "urgent") => void;
  newAddress: string;
  setNewAddress: (v: string) => void;
  newDescription: string;
  setNewDescription: (v: string) => void;
  coords: { lat: number; lng: number } | null;
  setCoords: (coords: { lat: number; lng: number } | null) => void;
  locationSource: "gps" | "map_pin" | "address_only";
  setLocationSource: (source: "gps" | "map_pin" | "address_only") => void;
  isPending: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function CustomerNewRequestModal({
  open,
  serviceCategories = [],
  newCategory,
  setNewCategory,
  newPriority,
  setNewPriority,
  newAddress,
  setNewAddress,
  newDescription,
  setNewDescription,
  coords,
  setCoords,
  locationSource,
  setLocationSource,
  isPending,
  onClose,
  onSubmit,
}: CustomerNewRequestModalProps) {
  const [locating, setLocating] = useState(false);
  const [showPinMap, setShowPinMap] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  if (!open) return null;

  const handleUseGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError("GPS is not available on this device. You can pin your property on the map instead.");
      return;
    }
    setLocating(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocationSource("gps");
        setShowPinMap(true);
        setLocating(false);
      },
      () => {
        setLocating(false);
        setGpsError("Location permission denied or unavailable. You can still submit by address or pin on the map.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-[#0B1F3A]/55 p-0 sm:items-center sm:p-4">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-[#FBF7F0] p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-[#14213D] shadow-2xl sm:my-4 sm:rounded-[24px] sm:p-6">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#E7DFD0] sm:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between border-b border-[#E7DFD0] pb-3">
          <h3 className="font-heading text-xl font-bold tracking-tight text-[#14213D]">Request a plumber</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[#6B6557] hover:bg-[#E7DFD0]/40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={onSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B6557]">
                Service
              </label>
              <ClassicSelect
                value={newCategory}
                onChange={setNewCategory}
                options={(() => {
                  const baseOptions =
                    serviceCategories.length > 0
                      ? serviceCategories.map((cat) => {
                          const label = cat.title || cat.name || cat.slug;
                          return { value: label, label };
                        })
                      : [
                          { value: "Pipework & Leaks", label: "Pipework & Leaks" },
                          { value: "Water Tanks & Pumps", label: "Water Tanks & Pumps" },
                          { value: "Bathroom & Kitchen", label: "Bathroom & Kitchen" },
                          { value: "Drainage & Blockages", label: "Drainage & Blockages" },
                        ];
                  if (newCategory && !baseOptions.some((opt) => opt.value === newCategory)) {
                    return [{ value: newCategory, label: newCategory }, ...baseOptions];
                  }
                  return baseOptions;
                })()}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6B6557]">
                Urgency
              </label>
              <ClassicSelect
                value={newPriority}
                onChange={(val) => setNewPriority(val as "standard" | "urgent")}
                options={[
                  { value: "standard", label: "Standard" },
                  { value: "urgent", label: "Urgent" },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#6B6557]">
              Address in Kano *
            </label>
            <input
              type="text"
              required
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder="House number, street, area (e.g. Hotoro)"
              className="h-12 w-full rounded-[14px] border border-[#E7DFD0] bg-white px-3.5 text-base text-[#14213D]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#6B6557]">
              Pin location (optional)
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleUseGps}
                disabled={locating}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[14px] border px-3.5 text-xs font-semibold transition ${
                  locationSource === "gps" && coords
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "border-[#E7DFD0] bg-white text-[#14213D]"
                }`}
              >
                {locating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Crosshair className="h-3.5 w-3.5 text-[#F5B301]" />
                )}
                Use GPS
              </button>
              <button
                type="button"
                onClick={() => setShowPinMap((v) => !v)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[14px] border px-3.5 text-xs font-semibold transition ${
                  locationSource === "map_pin" && coords
                    ? "border-[#F5B301] bg-amber-50 text-[#14213D]"
                    : "border-[#E7DFD0] bg-white text-[#14213D]"
                }`}
              >
                <MapPin className="h-3.5 w-3.5" />
                {showPinMap ? "Hide map" : "Pin on map"}
              </button>
              {coords && (
                <button
                  type="button"
                  onClick={() => {
                    setCoords(null);
                    setLocationSource("address_only");
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-[14px] px-3 text-xs font-medium text-[#6B6557]"
                >
                  Clear pin
                </button>
              )}
            </div>
            {gpsError && (
              <p className="mt-1.5 text-xs text-amber-800">{gpsError}</p>
            )}
            {coords && (
              <p className="mt-1.5 text-xs font-medium text-emerald-700">
                Location pinned. Tap the map to adjust.
              </p>
            )}
            {showPinMap && (
              <div className="mt-2 overflow-hidden rounded-[16px] border border-[#E7DFD0]">
                <LiveMap
                  heightClassName="h-44"
                  interactivePicker
                  onPickLocation={(lat, lng) => {
                    setCoords({ lat, lng });
                    setLocationSource("map_pin");
                  }}
                  markers={
                    coords
                      ? [
                          {
                            id: "new-req-pin",
                            lat: coords.lat,
                            lng: coords.lng,
                            label: "Your Property",
                            kind: "customer",
                          },
                        ]
                      : []
                  }
                />
              </div>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#6B6557]">
              What needs fixing? *
            </label>
            <textarea
              rows={3}
              required
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Leaking kitchen tap, blocked sink, pump fault..."
              className="w-full rounded-[14px] border border-[#E7DFD0] bg-white p-3.5 text-base text-[#14213D]"
            />
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="min-h-[48px] w-full rounded-[14px] bg-[#F5B301] text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90 disabled:opacity-60"
          >
            {isPending ? "Sending..." : "Request a plumber"}
          </button>
        </form>
      </div>
    </div>
  );
}
