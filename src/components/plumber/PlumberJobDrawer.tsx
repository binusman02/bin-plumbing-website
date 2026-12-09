"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Camera, CheckCircle2, Eye, Loader2, MessageSquare, Navigation, Phone, Plus, Printer, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { uploadChatFile } from "@/components/chat/ChatAttachment";
import { LiveMap, type LiveMapMarker, type OwnPositionFix } from "@/components/map/LiveMap";
import {
  QuotationPreviewModal,
  type QuotationPreviewData,
} from "@/components/portal/QuotationPreviewModal";
import { ClassicSelect } from "@/components/ui/ClassicSelect";
import { useRoadRoute } from "@/hooks/useLiveTracking";
import { formatNGN } from "@/lib/currency";
import { calculateDistanceKm, formatDistance } from "@/lib/geo";
import { deriveJobTripState } from "@/lib/live-location";
import type {
  QuotationLineItem,
  RequestStatus,
  ServiceRequestRecord,
  StructuredQuotation,
} from "@/lib/marketplace";
import { getStatusMeta, PLUMBER_UPDATABLE_STATUSES } from "@/lib/status-styles";

function getStepIndex(status: RequestStatus): number {
  if (status === "completed" || status === "work_completed" || status === "awaiting_final_payment") return 3;
  if (status === "in_progress" || status === "approved") return 2;
  if (status === "inspection_required" || status === "quotation_submitted" || status === "awaiting_approval") return 1;
  return 0;
}

function getInitials(name?: string | null): string {
  const parts = (name || "FG").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "FG";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

interface PlumberJobDrawerProps {
  selectedJob: ServiceRequestRecord | null;
  plumberName: string;
  plumberId: string;
  plumberCoords?: { lat: number; lng: number } | null;
  nextJobStatus: RequestStatus;
  setNextJobStatus: (status: RequestStatus) => void;
  labourAmt: string;
  setLabourAmt: (v: string) => void;
  materialsAmt: string;
  setMaterialsAmt?: (v: string) => void;
  transportAmt: string;
  setTransportAmt: (v: string) => void;
  otherAmt: string;
  setOtherAmt: (v: string) => void;
  scopeSummary: string;
  setScopeSummary: (v: string) => void;
  quoteItems: QuotationLineItem[];
  setQuoteItems: (items: QuotationLineItem[]) => void;
  quotations: StructuredQuotation[];
  actionFeedback?: string | null;
  isPending?: boolean;
  busyAction?: "status" | "quote" | "trip" | "arrived" | "quick_status" | "availability" | null;
  statusFeedback?: { type: "success" | "error"; message: string } | null;
  quoteFeedback?: { type: "success" | "error"; message: string } | null;
  tripFeedback?: { type: "success" | "error"; message: string } | null;
  deviceFix?: OwnPositionFix | null;
  wakeLockActive?: boolean;
  onStartTrip?: (ticketNumber: string) => void;
  onMarkArrived?: (ticketNumber: string) => void;
  onNeedReroute?: () => void;
  onQuickStatusChange?: (status: RequestStatus) => void;
  onClose: () => void;
  onStatusUpdate: () => void;
  onSubmitQuote: (e: FormEvent) => void;
  onOpenChat: (ticketNumber: string) => void;
  onUploadJobPhoto?: (ticketNumber: string, photoName: string, url: string) => Promise<void>;
}

export function PlumberJobDrawer({
  selectedJob,
  plumberName,
  plumberCoords,
  nextJobStatus,
  setNextJobStatus,
  labourAmt,
  setLabourAmt,
  materialsAmt,
  transportAmt,
  setTransportAmt,
  otherAmt,
  setOtherAmt,
  scopeSummary,
  setScopeSummary,
  quoteItems,
  setQuoteItems,
  quotations,
  actionFeedback,
  busyAction = null,
  statusFeedback = null,
  quoteFeedback = null,
  tripFeedback = null,
  deviceFix,
  wakeLockActive,
  onStartTrip,
  onMarkArrived,
  onNeedReroute,
  onQuickStatusChange,
  onClose,
  onStatusUpdate,
  onSubmitQuote,
  onOpenChat,
  onUploadJobPhoto,
}: PlumberJobDrawerProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const quoteFormRef = useRef<HTMLFormElement | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);
  const [previewQuote, setPreviewQuote] = useState<QuotationPreviewData | null>(null);

  const destinationCoords =
    selectedJob?.customer_lat != null && selectedJob?.customer_lng != null
      ? { lat: selectedJob.customer_lat, lng: selectedJob.customer_lng }
      : null;

  const isJobActive = Boolean(
    selectedJob && !["work_completed", "completed", "cancelled"].includes(selectedJob.status)
  );

  const { route: roadRoute, status: roadRouteStatus, retry: retryRoadRoute } = useRoadRoute({
    as: "plumber",
    ticket: selectedJob?.ticket_number ?? undefined,
    plumber: plumberCoords ?? null,
    destination: destinationCoords,
    enabled: Boolean(isJobActive && destinationCoords && plumberCoords),
  });

  if (!selectedJob) return null;

  const validItems = quoteItems.filter((it) => it.name.trim().length > 0);
  const itemsTotal = validItems.reduce(
    (sum, it) => sum + Math.max(1, Number(it.quantity) || 1) * Math.max(0, Number(it.unitPrice) || 0),
    0
  );
  const labour = Math.max(0, Number(labourAmt) || 0);
  const materials = validItems.length > 0 ? itemsTotal : Math.max(0, Number(materialsAmt) || 0);
  const transport = Math.max(0, Number(transportAmt) || 0);
  const other = Math.max(0, Number(otherAmt) || 0);
  const totalQuote = labour + materials + transport + other;
  const companyCommission = Math.round(labour * 0.2);
  const plumberReceives = Math.max(0, totalQuote - companyCommission);

  const jobQuotes = quotations.filter((q) => q.ticket_number === selectedJob.ticket_number);

  const handleCameraPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPhotoUploading(true);
    setPhotoStatus(null);
    try {
      const attachment = await uploadChatFile(file);
      if (onUploadJobPhoto) {
        await onUploadJobPhoto(selectedJob.ticket_number, file.name, attachment.url);
      }
      setPhotoStatus("Job photo uploaded to ticket.");
    } catch (err) {
      setPhotoStatus(err instanceof Error ? err.message : "Could not upload job photo.");
    } finally {
      setPhotoUploading(false);
    }
  };

  const tripState = deriveJobTripState(selectedJob.history);
  const firstStep = roadRoute?.ok && roadRoute.steps && roadRoute.steps.length > 0 ? roadRoute.steps[0] : null;
  const estMins = roadRoute?.ok && roadRoute.durationS != null ? Math.max(1, Math.round(roadRoute.durationS / 60)) : null;
  const stepIndex = getStepIndex(selectedJob.status);
  const showFullBleedMap = Boolean(isJobActive && destinationCoords);

  const distanceLabel = (() => {
    if (roadRoute?.ok && roadRoute.distanceM != null) {
      return formatDistance(roadRoute.distanceM / 1000);
    }
    if (destinationCoords && plumberCoords) {
      return formatDistance(
        calculateDistanceKm(
          plumberCoords.lat,
          plumberCoords.lng,
          destinationCoords.lat,
          destinationCoords.lng
        )
      );
    }
    return null;
  })();

  // Single primary gold CTA driven by job & trip state
  const primaryAction: {
    label: string;
    busyLabel: string;
    busy: boolean;
    icon: "nav" | "check";
    onClick: () => void;
  } | null = (() => {
    if (!isJobActive) return null;
    if (tripState === "idle" && onStartTrip) {
      return {
        label: "Start trip",
        busyLabel: "Starting...",
        busy: busyAction === "trip",
        icon: "nav",
        onClick: () => onStartTrip(selectedJob.ticket_number),
      };
    }
    if (tripState === "on_the_way" && onMarkArrived) {
      return {
        label: "Arrived",
        busyLabel: "Recording...",
        busy: busyAction === "arrived",
        icon: "check",
        onClick: () => onMarkArrived(selectedJob.ticket_number),
      };
    }
    if (onQuickStatusChange && selectedJob.status !== "in_progress") {
      return {
        label: "Start work",
        busyLabel: "Updating...",
        busy: busyAction === "quick_status",
        icon: "check",
        onClick: () => onQuickStatusChange("in_progress"),
      };
    }
    if (onQuickStatusChange && selectedJob.status === "in_progress") {
      return {
        label: "Complete",
        busyLabel: "Completing...",
        busy: busyAction === "quick_status",
        icon: "check",
        onClick: () => onQuickStatusChange("work_completed"),
      };
    }
    return null;
  })();

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0B1F3A]/45">
      <div className="flex h-full w-full flex-col bg-[#FBF7F0] shadow-2xl md:w-[70%] md:max-w-xl">
        {/* Top chrome when there is no full-bleed map */}
        {!showFullBleedMap && (
          <div className="flex items-center justify-between border-b border-[#E7DFD0] bg-[#FBF7F0] px-4 py-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#0B1F3A]"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div>
                <p className="font-mono text-[11px] font-semibold text-[#6B6557]">
                  {selectedJob.ticket_number}
                </p>
                <h3 className="font-heading text-base font-bold tracking-[-0.02em] text-[#0B1F3A]">
                  {selectedJob.problem_category || selectedJob.property_type}
                </h3>
              </div>
            </div>
            <span className="rounded-full bg-[#0B1F3A]/8 px-2.5 py-1 text-xs font-semibold text-[#0B1F3A]">
              {getStatusMeta(selectedJob.status).label}
            </span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto pb-32 md:pb-8">
          {/* Full-bleed Map First when active & coordinates exist */}
          {showFullBleedMap && destinationCoords && (
            <div className="relative">
              <LiveMap
                ownPosition={deviceFix}
                destination={destinationCoords}
                navigationMode={tripState === "on_the_way"}
                onNeedReroute={retryRoadRoute || onNeedReroute}
                markers={(() => {
                  const list: LiveMapMarker[] = [
                    {
                      id: "customer-job",
                      lat: destinationCoords.lat,
                      lng: destinationCoords.lng,
                      label: selectedJob.customer_name || "Customer",
                      subtitle: selectedJob.address_in_kano,
                      kind: "customer",
                    },
                  ];
                  if (!deviceFix && plumberCoords) {
                    list.push({
                      id: "plumber-self",
                      lat: plumberCoords.lat,
                      lng: plumberCoords.lng,
                      label: "You",
                      subtitle: "Your live GPS location",
                      kind: "plumber_online",
                    });
                  }
                  return list;
                })()}
                roadRoutePoints={
                  roadRoute?.ok && roadRoute.points && roadRoute.points.length >= 2
                    ? roadRoute.points
                    : undefined
                }
                straightLine={
                  !(roadRoute?.ok && roadRoute.points && roadRoute.points.length >= 2) &&
                  plumberCoords
                    ? [
                        [plumberCoords.lat, plumberCoords.lng],
                        [destinationCoords.lat, destinationCoords.lng],
                      ]
                    : undefined
                }
                heightClassName={
                  tripState === "on_the_way" ? "h-[44vh] min-h-[290px]" : "h-[34vh] min-h-[240px]"
                }
              />

              {/* Floating 44px back button + ticket chip */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between p-4">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Back"
                  className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#0B1F3A] shadow-md"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <span className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-[#0B1F3A] px-3 py-1.5 font-mono text-xs font-semibold text-white shadow-md">
                  {tripState === "on_the_way" && (
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[#F5B301]" />
                  )}
                  {selectedJob.ticket_number}
                </span>
              </div>

              {/* Compact turn-by-turn pill while en route */}
              {tripState === "on_the_way" && firstStep && (
                <div className="absolute inset-x-4 bottom-8 z-20 rounded-[16px] bg-[#0B1F3A] px-4 py-2.5 text-white shadow-lg">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-xs font-semibold">{firstStep.instruction}</p>
                    {firstStep.distanceM > 0 && (
                      <span className="shrink-0 font-heading text-xs font-bold tabular-nums text-[#F5B301]">
                        {firstStep.distanceM < 1000
                          ? `${Math.round(firstStep.distanceM)} m`
                          : `${(firstStep.distanceM / 1000).toFixed(1)} km`}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Warm cream flat-row sheet */}
          <div
            className={`relative z-10 bg-[#FBF7F0] px-5 ${
              showFullBleedMap ? "-mt-5 rounded-t-[28px] pt-3" : "pt-5"
            }`}
          >
            {showFullBleedMap && (
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#E7DFD0]" />
            )}

            {/* Hero summary row */}
            <div className="pb-4">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-heading text-2xl font-bold tracking-[-0.03em] tabular-nums text-[#0B1F3A]">
                  {estMins != null
                    ? `${estMins} min away`
                    : selectedJob.problem_category || selectedJob.property_type}
                </h2>
                {distanceLabel && (
                  <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-[#6B6557]">
                    {distanceLabel}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-[#6B6557]">
                {estMins != null
                  ? `${selectedJob.problem_category || selectedJob.property_type} · ${getStatusMeta(selectedJob.status).label}`
                  : getStatusMeta(selectedJob.status).label}
              </p>

              {/* 4-segment progress line */}
              <div className="mt-4 grid grid-cols-4 gap-1.5" aria-label="Job progress">
                {[0, 1, 2, 3].map((idx) => (
                  <span
                    key={idx}
                    className={`h-1.5 rounded-full ${
                      idx <= stepIndex ? "bg-[#0B1F3A]" : "bg-[#E7DFD0]"
                    }`}
                  />
                ))}
              </div>
            </div>

            {tripState === "on_the_way" && (
              <div className="mb-3 flex items-start gap-2 rounded-[14px] border border-[#E7DFD0] bg-white px-3.5 py-2.5 text-xs text-[#14213D]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#F5B301]" />
                <span>
                  Keep this screen open while driving so live GPS stays active.
                  {wakeLockActive ? " Wake lock on." : ""}
                </span>
              </div>
            )}

            {(tripFeedback || statusFeedback || actionFeedback) && (
              <div
                className={`mb-3 flex items-center gap-2 rounded-[14px] border px-3.5 py-2.5 text-xs font-medium ${
                  tripFeedback?.type === "error" || statusFeedback?.type === "error"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  {tripFeedback?.message || statusFeedback?.message || actionFeedback}
                </span>
              </div>
            )}

            {/* Flat rows with thin #E7DFD0 dividers */}
            <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
              {/* Customer row */}
              <div className="flex items-center justify-between gap-3 py-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0B1F3A] font-heading text-sm font-bold text-[#F5B301]">
                    {getInitials(selectedJob.customer_name)}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#14213D]">
                      {selectedJob.customer_name}
                    </p>
                    <p className="truncate text-xs text-[#6B6557]">
                      {selectedJob.address_in_kano}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenChat(selectedJob.ticket_number)}
                    aria-label="Chat with customer"
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#0B1F3A] hover:bg-[#0B1F3A]/5"
                  >
                    <MessageSquare className="h-4 w-4" />
                  </button>
                  {selectedJob.customer_phone && (
                    <a
                      href={`tel:${selectedJob.customer_phone}`}
                      aria-label="Call customer"
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0B1F3A] text-white"
                    >
                      <Phone className="h-4 w-4" />
                    </a>
                  )}
                </div>
              </div>

              {/* Issue description & photos */}
              <div className="py-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                  Issue
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[#14213D]">
                  {selectedJob.issue_description}
                </p>
                {selectedJob.photos && selectedJob.photos.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {selectedJob.photos.map((url, idx) => (
                      <a key={idx} href={url} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Customer issue ${idx + 1}`}
                          className="aspect-[4/3] w-full rounded-[12px] border border-[#E7DFD0] object-cover"
                        />
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* Turn-by-turn directions row (compact, flat) */}
              {showFullBleedMap && plumberCoords && (
                <div className="py-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                      Route
                    </p>
                    <button
                      type="button"
                      onClick={retryRoadRoute}
                      className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-[#0B1F3A]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Refresh
                    </button>
                  </div>
                  {roadRoute?.ok && roadRoute.steps && roadRoute.steps.length > 0 ? (
                    <ol className="mt-2 max-h-40 divide-y divide-[#E7DFD0] overflow-y-auto text-xs">
                      {roadRoute.steps.map((step, idx) => (
                        <li
                          key={`${idx}-${step.instruction}`}
                          className="flex items-start justify-between gap-2 py-2"
                        >
                          <span className="text-[#14213D]">
                            <span className="mr-1.5 font-semibold text-[#6B6557]">{idx + 1}.</span>
                            {step.instruction}
                          </span>
                          {step.distanceM > 0 && (
                            <span className="shrink-0 font-mono text-[11px] text-[#6B6557]">
                              {step.distanceM < 1000
                                ? `${Math.round(step.distanceM)} m`
                                : `${(step.distanceM / 1000).toFixed(1)} km`}
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : roadRouteStatus === "loading" ? (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[#6B6557]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Calculating road route...
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-[#6B6557]">
                      Direct line shown on map. Use address above if route is unavailable.
                    </p>
                  )}
                </div>
              )}

              {/* Job status & photo upload row */}
              <div className="py-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                    Status &amp; photo
                  </p>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleCameraPhoto}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={photoUploading}
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] underline-offset-2 hover:underline"
                  >
                    {photoUploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Camera className="h-3.5 w-3.5" />
                    )}
                    Add photo
                  </button>
                </div>
                {photoStatus && (
                  <p className="text-xs font-medium text-emerald-700">{photoStatus}</p>
                )}
                <div className="flex items-center gap-2">
                  <ClassicSelect
                    value={nextJobStatus}
                    onChange={(val) => setNextJobStatus(val as RequestStatus)}
                    className="flex-1"
                    options={[
                      ...(!(PLUMBER_UPDATABLE_STATUSES as readonly string[]).includes(
                        selectedJob.status
                      )
                        ? [
                            {
                              value: selectedJob.status,
                              label: `${getStatusMeta(selectedJob.status).label} (Current)`,
                              disabled: true,
                            },
                          ]
                        : []),
                      ...PLUMBER_UPDATABLE_STATUSES.map((st) => ({
                        value: st,
                        label: getStatusMeta(st).label,
                      })),
                    ]}
                  />
                  <button
                    type="button"
                    disabled={busyAction === "status"}
                    onClick={onStatusUpdate}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] border border-[#0B1F3A] bg-transparent px-4 text-sm font-semibold text-[#0B1F3A] transition-colors hover:bg-[#0B1F3A]/5 disabled:opacity-60"
                  >
                    {busyAction === "status" && <Loader2 className="h-4 w-4 animate-spin" />}
                    {busyAction === "status" ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>

              {/* Submitted quotations flat list */}
              {jobQuotes.length > 0 && (
                <div className="py-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                    Quotations
                  </p>
                  <div className="mt-2 divide-y divide-[#E7DFD0]">
                    {jobQuotes.map((q) => {
                      const badge = getStatusMeta(q.customer_approval_status);
                      return (
                        <div
                          key={q.id}
                          className="flex items-center justify-between gap-2 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="font-heading text-sm font-bold tabular-nums text-[#0B1F3A]">
                              {formatNGN(q.total_amount)} · {badge.label}
                            </p>
                            <p className="truncate text-xs text-[#6B6557]">
                              Rev #{q.revision_number}
                              {q.items && q.items.length > 0
                                ? ` · ${q.items.map((it) => `${it.name} ×${it.quantity}`).join(", ")}`
                                : ""}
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
                                customerName: selectedJob.customer_name,
                                customerPhone: selectedJob.customer_phone,
                                customerAddress: selectedJob.address_in_kano,
                                serviceCategory:
                                  selectedJob.problem_category || selectedJob.property_type,
                                labourCharge: q.labour_charge,
                                materialsCost: q.materials_cost,
                                transportCharge: q.transport_charge,
                                otherCharges: q.other_charges,
                                totalAmount: q.total_amount,
                                items: q.items,
                                notes: q.notes,
                              })
                            }
                            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-xs font-semibold text-[#0B1F3A]"
                          >
                            <Printer className="h-3.5 w-3.5" /> Print
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Create quotation flat section (16px text-base inputs for iOS) */}
              <form ref={quoteFormRef} onSubmit={onSubmitQuote} className="space-y-3 py-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                    New quotation
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setQuoteItems([
                        ...quoteItems,
                        {
                          id: `item-${Date.now()}-${quoteItems.length}`,
                          name: "",
                          quantity: 1,
                          unitPrice: 0,
                        },
                      ])
                    }
                    className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-[#0B1F3A]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add item
                  </button>
                </div>

                <div className="space-y-2">
                  {quoteItems.map((item, idx) => (
                    <div key={item.id} className="grid grid-cols-12 items-center gap-2">
                      <input
                        type="text"
                        placeholder="Part (e.g. PVC pipe)"
                        value={item.name}
                        onChange={(e) => {
                          const next = [...quoteItems];
                          next[idx] = { ...item, name: e.target.value };
                          setQuoteItems(next);
                        }}
                        className="col-span-6 min-h-[44px] rounded-[12px] border border-[#E7DFD0] bg-white px-3 text-base text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                      />
                      <input
                        type="number"
                        min="1"
                        aria-label="Quantity"
                        value={item.quantity}
                        onChange={(e) => {
                          const next = [...quoteItems];
                          next[idx] = {
                            ...item,
                            quantity: Math.max(1, Number(e.target.value) || 1),
                          };
                          setQuoteItems(next);
                        }}
                        className="col-span-2 min-h-[44px] rounded-[12px] border border-[#E7DFD0] bg-white px-2 text-center text-base tabular-nums text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                      />
                      <input
                        type="number"
                        min="0"
                        placeholder="₦"
                        aria-label="Unit price"
                        value={item.unitPrice || ""}
                        onChange={(e) => {
                          const next = [...quoteItems];
                          next[idx] = {
                            ...item,
                            unitPrice: Math.max(0, Number(e.target.value) || 0),
                          };
                          setQuoteItems(next);
                        }}
                        className="col-span-3 min-h-[44px] rounded-[12px] border border-[#E7DFD0] bg-white px-2 text-right text-base tabular-nums text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (quoteItems.length <= 1) {
                            setQuoteItems([
                              { id: `item-${Date.now()}`, name: "", quantity: 1, unitPrice: 0 },
                            ]);
                          } else {
                            setQuoteItems(quoteItems.filter((_, i) => i !== idx));
                          }
                        }}
                        aria-label="Remove item"
                        className="col-span-1 flex h-11 w-full items-center justify-center text-[#6B6557] hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  {materials > 0 && (
                    <div className="flex items-center justify-between text-xs text-[#6B6557]">
                      <span>Materials subtotal</span>
                      <span className="font-semibold tabular-nums text-[#0B1F3A]">
                        {formatNGN(materials)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-xs text-[#6B6557]">Labour (₦) *</label>
                    <input
                      type="number"
                      min="0"
                      required
                      value={labourAmt}
                      onChange={(e) => setLabourAmt(e.target.value)}
                      className="min-h-[44px] w-full rounded-[12px] border border-[#E7DFD0] bg-white px-3 text-base tabular-nums text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#6B6557]">Transport (₦)</label>
                    <input
                      type="number"
                      min="0"
                      value={transportAmt}
                      onChange={(e) => setTransportAmt(e.target.value)}
                      className="min-h-[44px] w-full rounded-[12px] border border-[#E7DFD0] bg-white px-3 text-base tabular-nums text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#6B6557]">Other (₦)</label>
                    <input
                      type="number"
                      min="0"
                      value={otherAmt}
                      onChange={(e) => setOtherAmt(e.target.value)}
                      className="min-h-[44px] w-full rounded-[12px] border border-[#E7DFD0] bg-white px-3 text-base tabular-nums text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                    />
                  </div>
                </div>

                {totalQuote > 0 && (
                  <div className="space-y-1 border-y border-[#E7DFD0] py-2.5 text-xs">
                    <div className="flex justify-between text-[#6B6557]">
                      <span>Customer total</span>
                      <span className="font-semibold tabular-nums text-[#0B1F3A]">
                        {formatNGN(totalQuote)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#6B6557]">
                      <span>Commission (20% labour)</span>
                      <span className="tabular-nums">-{formatNGN(companyCommission)}</span>
                    </div>
                    <div className="flex justify-between font-semibold text-[#0B1F3A]">
                      <span>You receive</span>
                      <span className="tabular-nums">{formatNGN(plumberReceives)}</span>
                    </div>
                  </div>
                )}

                <textarea
                  rows={2}
                  value={scopeSummary}
                  onChange={(e) => setScopeSummary(e.target.value)}
                  placeholder="Short note on work scope..."
                  className="w-full rounded-[12px] border border-[#E7DFD0] bg-white p-3 text-base text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={totalQuote <= 0}
                    onClick={() =>
                      setPreviewQuote({
                        ticketNumber: selectedJob.ticket_number,
                        revisionNumber: jobQuotes.length + 1,
                        plumberName,
                        customerName: selectedJob.customer_name,
                        customerPhone: selectedJob.customer_phone,
                        customerAddress: selectedJob.address_in_kano,
                        serviceCategory:
                          selectedJob.problem_category || selectedJob.property_type,
                        labourCharge: labour,
                        materialsCost: materials,
                        transportCharge: transport,
                        otherCharges: other,
                        totalAmount: totalQuote,
                        items: validItems,
                        notes: scopeSummary.trim() || undefined,
                        isDraftPreview: true,
                      })
                    }
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] border border-[#E7DFD0] bg-white px-4 text-xs font-semibold text-[#0B1F3A] disabled:opacity-40"
                  >
                    <Eye className="h-4 w-4" /> Preview
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === "quote"}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[14px] border border-[#0B1F3A] bg-[#0B1F3A] px-4 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {busyAction === "quote" && <Loader2 className="h-4 w-4 animate-spin" />}
                    {busyAction === "quote" ? "Sending..." : "Send quote"}
                  </button>
                </div>

                {quoteFeedback && (
                  <p
                    className={`text-xs font-medium ${
                      quoteFeedback.type === "error" ? "text-red-700" : "text-emerald-700"
                    }`}
                  >
                    {quoteFeedback.message}
                  </p>
                )}
              </form>
            </div>
          </div>
        </div>

        {/* Sticky footer: ONE gold primary action driven by job state */}
        {primaryAction && (
          <div className="border-t border-[#E7DFD0] bg-[#FBF7F0] px-5 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
            <button
              type="button"
              disabled={primaryAction.busy}
              onClick={primaryAction.onClick}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150 disabled:opacity-60"
            >
              {primaryAction.busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : primaryAction.icon === "nav" ? (
                <Navigation className="h-4 w-4" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              {primaryAction.busy ? primaryAction.busyLabel : primaryAction.label}
            </button>
          </div>
        )}
      </div>

      <QuotationPreviewModal quote={previewQuote} onClose={() => setPreviewQuote(null)} />
    </div>
  );
}
