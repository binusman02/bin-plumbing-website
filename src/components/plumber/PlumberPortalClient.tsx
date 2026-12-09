"use client";

import { startTransition as startBackgroundTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronRight,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Navigation,
  Phone,
  Receipt,
  User,
  WifiOff,
  Wrench,
} from "lucide-react";
import { WhatsAppChatWorkspace } from "@/components/chat/WhatsAppChatWorkspace";
import { pushUrlIfChanged } from "@/lib/history";
import { PaymentHistoryDrawer } from "@/components/portal/PaymentHistoryDrawer";
import { ProfileManager } from "@/components/portal/ProfileManager";
import {
  markPlumberArrivedAction,
  postCommunicationMessageAction,
  startPlumberTripAction,
  stopLocationSharingAction,
  submitQuotationAction,
  togglePlumberAvailabilityAction,
  updateRequestStatusByTicketAction,
} from "@/app/actions/marketplace-actions";
import { logoutPlumberAction } from "@/app/actions/portal-auth";
import { PlumberAuthView } from "@/components/plumber/PlumberAuthView";
import { PlumberJobDrawer } from "@/components/plumber/PlumberJobDrawer";
import { PortalShell, type PortalNavGroup } from "@/components/portal/PortalShell";
import { useNowTick, useRoadRoute } from "@/hooks/useLiveTracking";
import { usePlumberLocationSharing } from "@/hooks/usePlumberLocationSharing";
import { usePortalRealtimeChat } from "@/hooks/usePortalRealtimeChat";
import { useScreenWakeLock } from "@/hooks/useScreenWakeLock";
import { formatNGN } from "@/lib/currency";
import { calculateDistanceKm, formatDistance } from "@/lib/geo";
import { deriveJobTripState, formatAgo } from "@/lib/live-location";
import { broadcastRealtimeEvent, useRealtimeHub } from "@/lib/realtime-hub";
import { getStatusMeta } from "@/lib/status-styles";
import type {
  JobMessage,
  PaymentRecord,
  PlumberProfile,
  QuotationLineItem,
  RequestStatus,
  ServiceRequestRecord,
  StructuredQuotation,
} from "@/lib/marketplace";

const FLOWGUARD_SUPPORT_PHONE = "+2348063298575";

function shortArea(address?: string | null): string {
  const raw = (address || "Kano").trim();
  const first = raw.split(",")[0]?.trim() || raw;
  return first.length > 26 ? `${first.slice(0, 24).trim()}…` : first;
}

function shortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function compactStatus(status: RequestStatus): { label: string; tone: string } {
  switch (status) {
    case "completed":
    case "work_completed":
      return { label: "Done", tone: "bg-emerald-50 text-emerald-800" };
    case "cancelled":
      return { label: "Cancelled", tone: "bg-[#E7DFD0]/60 text-[#6B6557]" };
    case "in_progress":
      return { label: "Working", tone: "bg-[#F5B301]/20 text-[#0B1F3A]" };
    case "awaiting_approval":
    case "quotation_submitted":
      return { label: "Quote", tone: "bg-[#F5B301]/20 text-[#0B1F3A]" };
    case "awaiting_final_payment":
      return { label: "Pay", tone: "bg-[#F5B301]/25 text-[#0B1F3A]" };
    case "scheduled":
    case "approved":
      return { label: "Booked", tone: "bg-[#0B1F3A]/8 text-[#0B1F3A]" };
    case "inspection_required":
      return { label: "Inspect", tone: "bg-[#0B1F3A]/8 text-[#0B1F3A]" };
    default:
      return { label: "New", tone: "bg-[#0B1F3A]/8 text-[#0B1F3A]" };
  }
}

interface PlumberPortalClientProps {
  initialPlumberId?: string | null;
  authenticatedAccount?: {
    fullName: string;
    phone: string;
    email: string;
  } | null;
  plumbers: PlumberProfile[];
  requests: ServiceRequestRecord[];
  quotations: StructuredQuotation[];
  payments: PaymentRecord[];
  messages: JobMessage[];
}

type PlumberTab = "home" | "jobs" | "messages" | "profile";

export default function PlumberPortalClient({
  initialPlumberId = null,
  authenticatedAccount = null,
  plumbers,
  requests: initialRequests,
  quotations: initialQuotations,
  payments,
  messages: initialMessages,
}: PlumberPortalClientProps) {
  const router = useRouter();
  const lastSyncRef = useRef(0);
  const myTicketSetRef = useRef<Set<string>>(new Set());
  const authenticatedPlumberId = initialPlumberId;

  const [activeTab, setActiveTabState] = useState<PlumberTab>("home");
  const [activeTicketForChat, setActiveTicketForChat] = useState<string>("");
  const [activeChatMessageId, setActiveChatMessageId] = useState<string | null>(null);
  const [chatNavKey, setChatNavKey] = useState<string>("");

  const quoteSeqRef = useRef(0);
  const setActiveTab = useCallback((tab: PlumberTab) => {
    setActiveTabState(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (tab === "home") {
        url.searchParams.delete("tab");
      } else {
        url.searchParams.set("tab", tab);
      }
      if (tab !== "messages") {
        url.searchParams.delete("ticket");
        url.searchParams.delete("message");
      }
      pushUrlIfChanged(url.pathname + url.search + url.hash);
    }
  }, []);

  const [isOffline, setIsOffline] = useState(false);
  const [showPaymentsDrawer, setShowPaymentsDrawer] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncOnline = () => setIsOffline(!window.navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  useEffect(() => {
    const syncFromUrl = () => {
      const sp = new URLSearchParams(window.location.search);
      const param = sp.get("tab");
      const ticketParam = sp.get("ticket");
      const messageParam = sp.get("message");

      setActiveTicketForChat(ticketParam ?? "");
      setActiveChatMessageId(messageParam ?? null);
      if (ticketParam || messageParam) {
        setChatNavKey(`url-${ticketParam || ""}-${messageParam || ""}`);
      }

      if (param === "home" || param === "jobs" || param === "messages" || param === "profile") {
        setActiveTabState(param);
      } else if (param === "earnings") {
        setActiveTabState("profile");
      } else if (messageParam || ticketParam) {
        setActiveTabState("messages");
      } else {
        setActiveTabState("home");
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);
  const [searchQuery, setSearchQuery] = useState("");
  const [requests, setRequests] = useState<ServiceRequestRecord[]>(initialRequests);
  const [quotations, setQuotations] = useState<StructuredQuotation[]>(initialQuotations);
  const [messages, setMessages] = useState<JobMessage[]>(initialMessages);

  useEffect(() => {
    setRequests(initialRequests);
  }, [initialRequests]);

  useEffect(() => {
    setQuotations(initialQuotations);
  }, [initialQuotations]);

  useEffect(() => {
    setMessages(initialMessages);
  }, [initialMessages]);

  const triggerPortalRefresh = useCallback(() => {
    const now = Date.now();
    if (now - lastSyncRef.current < 1500) return;
    lastSyncRef.current = now;
    startBackgroundTransition(() => {
      router.refresh();
    });
  }, [router]);

  useRealtimeHub({
    role: "plumber",
    userId: authenticatedPlumberId || undefined,
    enabled: Boolean(authenticatedPlumberId),
    onDataSync: (data) => {
      if (
        data?.ticketNumber &&
        data.entity !== "service_requests" &&
        !myTicketSetRef.current.has(data.ticketNumber)
      ) {
        return;
      }
      triggerPortalRefresh();
    },
  });

  useEffect(() => {
    if (!authenticatedPlumberId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && activeTab !== "messages") {
        triggerPortalRefresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authenticatedPlumberId, activeTab, triggerPortalRefresh]);

  const [selectedJob, setSelectedJob] = useState<ServiceRequestRecord | null>(null);
  const [seenJobStatuses, setSeenJobStatuses] = useState<Record<string, string>>({});

  // Quotation form state inside Job Detail
  const [labourAmt, setLabourAmt] = useState("");
  const [materialsAmt, setMaterialsAmt] = useState("");
  const [transportAmt, setTransportAmt] = useState("");
  const [otherAmt, setOtherAmt] = useState("");
  const [scopeSummary, setScopeSummary] = useState("");
  const [quoteItems, setQuoteItems] = useState<QuotationLineItem[]>([
    { id: "item-1", name: "", quantity: 1, unitPrice: 0 },
  ]);
  const [jobFilter, setJobFilter] = useState<"all" | "active" | "completed">("all");
  const [nextJobStatus, setNextJobStatus] = useState<RequestStatus>("in_progress");
  const [busyAction, setBusyAction] = useState<
    "status" | "quote" | "trip" | "arrived" | "quick_status" | "availability" | null
  >(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [quoteFeedback, setQuoteFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [tripFeedback, setTripFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const currentPlumber = useMemo(
    () => plumbers.find((p) => p.id === authenticatedPlumberId) || null,
    [plumbers, authenticatedPlumberId]
  );

  const seenStorageKey = currentPlumber ? `bin_plumber_seen_jobs_${currentPlumber.id}` : null;

  useEffect(() => {
    if (!seenStorageKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(seenStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          setSeenJobStatuses(parsed as Record<string, string>);
        }
      }
    } catch {
      // Ignore invalid storage
    }
  }, [seenStorageKey]);

  const markJobSeen = useCallback(
    (jobId: string, status: string) => {
      setSeenJobStatuses((prev) => {
        if (prev[jobId] === status) return prev;
        const next = { ...prev, [jobId]: status };
        if (seenStorageKey && typeof window !== "undefined") {
          try {
            window.localStorage.setItem(seenStorageKey, JSON.stringify(next));
          } catch {
            // Ignore storage quota errors
          }
        }
        return next;
      });
    },
    [seenStorageKey]
  );

  const [isAvailable, setIsAvailable] = useState(
    currentPlumber?.is_available ?? true
  );

  const myJobs = useMemo(() => {
    if (!currentPlumber) return [];
    return requests.filter(
      (r) =>
        r.assigned_plumber_id === currentPlumber.id ||
        r.assigned_technician === currentPlumber.full_name
    );
  }, [requests, currentPlumber]);

  const activeFieldJobs = useMemo(
    () =>
      myJobs.filter(
        (j) => !["work_completed", "completed", "cancelled"].includes(j.status)
      ),
    [myJobs]
  );

  const activeFieldTickets = useMemo(
    () => activeFieldJobs.map((j) => j.ticket_number),
    [activeFieldJobs]
  );

  const activeOverviewJob = useMemo(
    () =>
      activeFieldJobs.find((j) => deriveJobTripState(j.history) === "on_the_way") ||
      activeFieldJobs.find((j) => j.customer_lat != null && j.customer_lng != null) ||
      activeFieldJobs[0] ||
      null,
    [activeFieldJobs]
  );

  const hasActiveFieldJob = activeFieldTickets.length > 0;
  const activeTripJobs = useMemo(
    () => activeFieldJobs.filter((j) => deriveJobTripState(j.history) === "on_the_way"),
    [activeFieldJobs]
  );
  const activeTripTickets = useMemo(
    () => activeTripJobs.map((j) => j.ticket_number),
    [activeTripJobs]
  );
  // Sharing runs only between Start trip and Arrived (or trip cancelled/completed).
  const shouldShareGps = Boolean(authenticatedPlumberId && activeTripTickets.length > 0);

  const locationSharing = usePlumberLocationSharing({
    enabled: Boolean(authenticatedPlumberId),
    shareToServer: shouldShareGps,
    activeTickets: activeTripTickets,
  });
  const wakeLock = useScreenWakeLock(shouldShareGps);
  const nowMs = useNowTick(
    10_000,
    shouldShareGps || Boolean(locationSharing.lastConfirmedAtMs)
  );

  const plumberCoords = locationSharing.deviceCoords
    ? locationSharing.deviceCoords
    : currentPlumber?.current_lat != null && currentPlumber?.current_lng != null
    ? { lat: currentPlumber.current_lat, lng: currentPlumber.current_lng }
    : null;

  const {
    route: overviewRoadRoute,
    retry: retryOverviewRoute,
  } = useRoadRoute({
    as: "plumber",
    ticket: activeOverviewJob?.ticket_number ?? undefined,
    plumber: plumberCoords,
    destination:
      activeOverviewJob?.customer_lat != null && activeOverviewJob?.customer_lng != null
        ? { lat: activeOverviewJob.customer_lat, lng: activeOverviewJob.customer_lng }
        : null,
    enabled: Boolean(
      activeTab === "home" &&
        activeOverviewJob &&
        plumberCoords &&
        activeOverviewJob.customer_lat != null &&
        activeOverviewJob.customer_lng != null
    ),
  });

  const myTicketSet = useMemo(
    () => new Set(myJobs.map((j) => j.ticket_number)),
    [myJobs]
  );

  useEffect(() => {
    myTicketSetRef.current = myTicketSet;
  }, [myTicketSet]);

  const myMessages = useMemo(
    () => messages.filter((m) => myTicketSet.has(m.ticket_number)),
    [messages, myTicketSet]
  );

  const unreadMessageTickets = useMemo(() => {
    const set = new Set<string>();
    for (const m of myMessages) {
      if (
        m.sender_role !== "plumber" &&
        !(Array.isArray(m.read_by) && m.read_by.includes("plumber"))
      ) {
        set.add(m.ticket_number);
      }
    }
    return set;
  }, [myMessages]);

  const hasJobSignal = useCallback(
    (job: ServiceRequestRecord) => {
      if (unreadMessageTickets.has(job.ticket_number)) {
        return true;
      }
      const seenStatus = seenJobStatuses[job.id];
      if (seenStatus === undefined) {
        return job.status !== "completed" && job.status !== "cancelled";
      }
      return seenStatus !== job.status;
    },
    [seenJobStatuses, unreadMessageTickets]
  );

  const unseenJobsCount = useMemo(
    () => myJobs.filter((j) => hasJobSignal(j)).length,
    [myJobs, hasJobSignal]
  );

  const unreadMessagesCount = useMemo(
    () =>
      myMessages.filter(
        (m) =>
          m.sender_role !== "plumber" &&
          !(Array.isArray(m.read_by) && m.read_by.includes("plumber"))
      ).length,
    [myMessages]
  );

  usePortalRealtimeChat({
    role: "plumber",
    userId: currentPlumber?.id,
    isAvailable,
    ticketSet: myTicketSet,
    activeTicket: activeTicketForChat || myJobs[0]?.ticket_number || "",
    isMessagesTabActive: activeTab === "messages",
    setMessages,
  });

  const myPayments = useMemo(
    () => payments.filter((p) => myTicketSet.has(p.ticket_number)),
    [payments, myTicketSet]
  );

  const verifiedEarnings = useMemo(
    () =>
      myPayments
        .filter((p) => p.verification_status === "verified")
        .reduce((acc, p) => acc + (Number(p.plumber_payable) || 0), 0),
    [myPayments]
  );

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return myJobs;
    return myJobs.filter(
      (j) =>
        j.ticket_number.toLowerCase().includes(q) ||
        j.address_in_kano.toLowerCase().includes(q) ||
        (j.problem_category || j.property_type).toLowerCase().includes(q)
    );
  }, [myJobs, searchQuery]);

  // Unauthenticated or unapproved Plumber -> Auth & Application Gate
  if (
    !authenticatedPlumberId ||
    !currentPlumber ||
    currentPlumber.verification_status !== "approved"
  ) {
    return (
      <PlumberAuthView
        authenticatedAccount={authenticatedAccount}
        currentPlumber={currentPlumber}
      />
    );
  }

  // Authenticated Dashboard -> Shared PortalShell (4 tabs: Today, Jobs, Chat, Me)
  const navGroups: PortalNavGroup[] = [
    {
      label: "Workspace",
      items: [
        { id: "home", label: "Today", icon: LayoutDashboard, onClick: () => setActiveTab("home") },
        {
          id: "jobs",
          label: "Jobs",
          icon: Wrench,
          badge: unseenJobsCount || undefined,
          onClick: () => setActiveTab("jobs"),
        },
        {
          id: "messages",
          label: "Chat",
          icon: MessageSquare,
          badge: unreadMessagesCount || undefined,
          onClick: () => setActiveTab("messages"),
        },
        { id: "profile", label: "Me", icon: User, onClick: () => setActiveTab("profile") },
      ],
    },
  ];

  const bottomNavItems = [
    { id: "home", label: "Today", icon: LayoutDashboard, onClick: () => setActiveTab("home") },
    { id: "jobs", label: "Jobs", icon: Wrench, onClick: () => setActiveTab("jobs") },
    { id: "messages", label: "Chat", icon: MessageSquare, onClick: () => setActiveTab("messages") },
    { id: "profile", label: "Me", icon: User, onClick: () => setActiveTab("profile") },
  ];

  const openJobDetail = (job: ServiceRequestRecord) => {
    markJobSeen(job.id, job.status);
    if (unreadMessageTickets.has(job.ticket_number)) {
      setMessages((prev) =>
        prev.map((m) =>
          m.ticket_number === job.ticket_number && m.sender_role !== "plumber"
            ? { ...m, read_by: Array.from(new Set([...(m.read_by || []), "plumber"])) }
            : m
        )
      );
    }
    void fetch("/api/chat/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticketNumber: job.ticket_number, viewerRole: "plumber" }),
    }).then((res) => {
      if (!res.ok) return;
      broadcastRealtimeEvent("messages_read", {
        ticketNumber: job.ticket_number,
        viewerRole: "plumber",
      });
      broadcastRealtimeEvent("notification_sync", { recipientRole: "plumber" });
      window.dispatchEvent(new Event("notifications-refresh"));
    });
    setSelectedJob(job);
    setNextJobStatus(job.status);
    setStatusFeedback(null);
    setQuoteFeedback(null);
    setTripFeedback(null);
    setLabourAmt("");
    setMaterialsAmt("");
    setTransportAmt("");
    setOtherAmt("");
    setScopeSummary("");
    quoteSeqRef.current += 1;
    setQuoteItems([{ id: `item-${quoteSeqRef.current}`, name: "", quantity: 1, unitPrice: 0 }]);
  };

  const handleSubmitQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob || busyAction === "quote") return;
    const labour = Number(labourAmt) || 0;
    const validItems = quoteItems.filter((it) => it.name.trim().length > 0);
    const itemsTotal = validItems.reduce(
      (sum, it) => sum + Math.max(1, Number(it.quantity) || 1) * Math.max(0, Number(it.unitPrice) || 0),
      0
    );
    const materials = validItems.length > 0 ? itemsTotal : Number(materialsAmt) || 0;
    const transport = Number(transportAmt) || 0;
    const other = Number(otherAmt) || 0;
    if (labour <= 0) {
      setQuoteFeedback({ type: "error", message: "Please enter a valid labour amount." });
      return;
    }
    setQuoteFeedback(null);
    setBusyAction("quote");
    try {
      const res = await submitQuotationAction({
        requestId: selectedJob.id,
        ticketNumber: selectedJob.ticket_number,
        plumberId: currentPlumber.id,
        plumberName: currentPlumber.full_name,
        labourCharge: labour,
        materialsCost: materials,
        transportCharge: transport,
        otherCharges: other,
        notes: scopeSummary.trim() || undefined,
        items: validItems,
      });
      if (res.success && res.quotation) {
        setQuotations((prev) => [res.quotation!, ...prev]);
        setQuoteFeedback({
          type: "success",
          message:
            "Quote sent for approval.",
        });
        setLabourAmt("");
        setMaterialsAmt("");
        setTransportAmt("");
        setOtherAmt("");
        setScopeSummary("");
        setQuoteItems([{ id: `item-${Date.now()}`, name: "", quantity: 1, unitPrice: 0 }]);
        broadcastRealtimeEvent("data_sync", {
          entity: "quotations",
          ticketNumber: selectedJob.ticket_number,
        });
        broadcastRealtimeEvent("notification_sync", {});
        router.refresh();
      } else {
        setQuoteFeedback({
          type: "error",
          message: res.error || "Could not submit quotation.",
        });
      }
    } finally {
      setBusyAction((cur) => (cur === "quote" ? null : cur));
    }
  };

  const handleStatusUpdate = async (overrideStatus?: RequestStatus) => {
    if (!selectedJob) return;
    const actionKey = overrideStatus ? "quick_status" : "status";
    if (busyAction === actionKey) return;
    const statusToApply = overrideStatus || nextJobStatus;
    if (overrideStatus) {
      setTripFeedback(null);
    } else {
      setStatusFeedback(null);
    }
    setBusyAction(actionKey);
    try {
      const res = await updateRequestStatusByTicketAction(
        selectedJob.ticket_number,
        statusToApply
      );
      if (res.success) {
        const updated = { ...selectedJob, status: statusToApply };
        markJobSeen(selectedJob.id, statusToApply);
        setNextJobStatus(statusToApply);
        setRequests((prev) =>
          prev.map((r) => (r.ticket_number === selectedJob.ticket_number ? updated : r))
        );
        setSelectedJob(updated);
        if (overrideStatus) {
          setTripFeedback({
            type: "success",
            message: `Job status updated to ${getStatusMeta(statusToApply).label}.`,
          });
        } else {
          setStatusFeedback({
            type: "success",
            message: `Job status updated to ${getStatusMeta(statusToApply).label}.`,
          });
        }
        broadcastRealtimeEvent("data_sync", {
          entity: "service_requests",
          ticketNumber: selectedJob.ticket_number,
        });
        broadcastRealtimeEvent("notification_sync", {});
        router.refresh();
      } else {
        const errMsg = res.error || "Could not update status.";
        if (overrideStatus) {
          setTripFeedback({ type: "error", message: errMsg });
        } else {
          setStatusFeedback({ type: "error", message: errMsg });
        }
      }
    } finally {
      setBusyAction((cur) => (cur === actionKey ? null : cur));
    }
  };

  const handleStartTrip = async (ticketNumber: string) => {
    if (busyAction === "trip") return;
    setTripFeedback(null);
    setBusyAction("trip");
    try {
      const res = await startPlumberTripAction(
        ticketNumber,
        locationSharing.deviceFix
          ? {
              lat: locationSharing.deviceFix.lat,
              lng: locationSharing.deviceFix.lng,
              accuracyM: locationSharing.deviceFix.accuracyM,
            }
          : plumberCoords
      );
      if (res.success) {
        const entry = {
          id: `trip-start-${Date.now()}`,
          timestamp: res.startedAt || new Date().toISOString(),
          actor: currentPlumber.full_name,
          action: "trip_started",
          details: "Trip started",
        };
        setRequests((prev) =>
          prev.map((r) =>
            r.ticket_number === ticketNumber
              ? { ...r, history: [...(r.history || []), entry] }
              : r
          )
        );
        setSelectedJob((prev) =>
          prev && prev.ticket_number === ticketNumber
            ? { ...prev, history: [...(prev.history || []), entry] }
            : prev
        );
        setTripFeedback({
          type: "success",
          message: "Trip started. Live location sharing is now active.",
        });
        broadcastRealtimeEvent("data_sync", { entity: "service_requests", ticketNumber });
        broadcastRealtimeEvent("notification_sync", {});
        router.refresh();
      } else {
        setTripFeedback({ type: "error", message: res.error || "Could not start trip." });
      }
    } finally {
      setBusyAction((cur) => (cur === "trip" ? null : cur));
    }
  };

  const handleMarkArrived = async (ticketNumber: string) => {
    if (busyAction === "arrived") return;
    setTripFeedback(null);
    setBusyAction("arrived");
    try {
      const res = await markPlumberArrivedAction(
        ticketNumber,
        locationSharing.deviceFix
          ? {
              lat: locationSharing.deviceFix.lat,
              lng: locationSharing.deviceFix.lng,
              accuracyM: locationSharing.deviceFix.accuracyM,
            }
          : plumberCoords
      );
      if (res.success) {
        const entry = {
          id: `trip-arrived-${Date.now()}`,
          timestamp: res.arrivedAt || new Date().toISOString(),
          actor: currentPlumber.full_name,
          action: "arrived",
          details: "Plumber arrived at property",
        };
        setRequests((prev) =>
          prev.map((r) =>
            r.ticket_number === ticketNumber
              ? { ...r, history: [...(r.history || []), entry] }
              : r
          )
        );
        setSelectedJob((prev) =>
          prev && prev.ticket_number === ticketNumber
            ? { ...prev, history: [...(prev.history || []), entry] }
            : prev
        );
        setTripFeedback({
          type: "success",
          message: "Arrival recorded. Customer and admin have been notified.",
        });
        broadcastRealtimeEvent("data_sync", { entity: "service_requests", ticketNumber });
        broadcastRealtimeEvent("notification_sync", {});
        router.refresh();
      } else {
        setTripFeedback({ type: "error", message: res.error || "Could not record arrival." });
      }
    } finally {
      setBusyAction((cur) => (cur === "arrived" ? null : cur));
    }
  };

  const handleToggleAvailability = async () => {
    if (busyAction === "availability") return;
    const next = !isAvailable;
    setIsAvailable(next);
    broadcastRealtimeEvent("plumber_availability", {
      plumberId: currentPlumber.id,
      isAvailable: next,
    });
    setBusyAction("availability");
    try {
      const res = await togglePlumberAvailabilityAction(currentPlumber.id, next);
      if (!res?.success) throw new Error(res?.error || "Could not update availability.");
      if (!next && !hasActiveFieldJob) {
        await stopLocationSharingAction();
      }
    } catch {
      // The server did not change it, so put the switch (and everyone else's view) back.
      setIsAvailable(!next);
      broadcastRealtimeEvent("plumber_availability", {
        plumberId: currentPlumber.id,
        isAvailable: !next,
      });
    } finally {
      setBusyAction((cur) => (cur === "availability" ? null : cur));
    }
  };

  const pageTitleMap: Record<PlumberTab, string> = {
    home: "Today",
    jobs: "Jobs",
    messages: "Chat",
    profile: "Me",
  };

  const completedJobsCount = myJobs.filter((j) =>
    ["work_completed", "completed"].includes(j.status)
  ).length;

  const todayDateStr = new Date(nowMs).toDateString();
  const earnedToday = myPayments
    .filter((p) => {
      if (p.verification_status !== "verified") return false;
      const d = new Date(p.payment_date || p.created_at);
      return !Number.isNaN(d.getTime()) && d.toDateString() === todayDateStr;
    })
    .reduce((sum, p) => sum + Number(p.plumber_payable || 0), 0);

  const laterJobs = myJobs.filter((j) => j.id !== activeOverviewJob?.id);

  const activeDistanceLabel = (() => {
    if (!activeOverviewJob) return null;
    if (overviewRoadRoute?.ok && overviewRoadRoute.distanceM != null) {
      return formatDistance(overviewRoadRoute.distanceM / 1000);
    }
    if (
      plumberCoords &&
      activeOverviewJob.customer_lat != null &&
      activeOverviewJob.customer_lng != null
    ) {
      return formatDistance(
        calculateDistanceKm(
          plumberCoords.lat,
          plumberCoords.lng,
          activeOverviewJob.customer_lat,
          activeOverviewJob.customer_lng
        )
      );
    }
    return null;
  })();

  const activeEtaMins =
    overviewRoadRoute?.ok && overviewRoadRoute.durationS != null
      ? Math.max(1, Math.round(overviewRoadRoute.durationS / 60))
      : null;

  const activeTripState = activeOverviewJob
    ? deriveJobTripState(activeOverviewJob.history)
    : "idle";

  const isMorning = new Date(nowMs).getHours() < 12;

  return (
    <PortalShell
      portalTitle="FlowGuard"
      pageTitle={pageTitleMap[activeTab]}
      navGroups={navGroups}
      activeItemId={activeTab}
      bottomNavItems={bottomNavItems}
      userName={currentPlumber.full_name}
      userRoleLabel={currentPlumber.application_ref || "Verified Plumber"}
      userAvatarUrl={currentPlumber.avatar_url || null}
      portalRole="plumber"
      onNotificationNavigate={(dest, navReq) => {
        if (
          navReq?.tab === "messages" ||
          dest.includes("tab=messages") ||
          Boolean(navReq?.messageId)
        ) {
          setActiveTabState("messages");
          setActiveTicketForChat(navReq?.ticket || "");
          setActiveChatMessageId(navReq?.messageId || null);
          setChatNavKey(
            navReq?.navKey || `nav-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          );
          if (typeof window !== "undefined") {
            pushUrlIfChanged(navReq?.destination || dest);
          }
        } else if (dest.includes("tab=earnings") || dest.includes("tab=profile")) {
          setActiveTab("profile");
        } else {
          setActiveTab("jobs");
        }
      }}
      onSignOut={async () => {
        await logoutPlumberAction();
      }}
      unreadCount={unseenJobsCount}
      globalSearch={searchQuery}
      onGlobalSearchChange={setSearchQuery}
      searchPlaceholder="Search jobs..."
      storageKey="bin_plumber_sidebar_collapsed"
    >
      {isOffline && (
        <div className="mb-4 rounded-[20px] border border-[#E7DFD0] bg-[#0B1F3A] px-4 py-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-[#F5B301]" />
              <div>
                <p className="font-heading text-sm font-bold tracking-tight">
                  You&apos;re offline, your job is not.
                </p>
                <p className="mt-0.5 text-xs text-white/75">
                  {activeOverviewJob
                    ? `Last update: ${activeOverviewJob.ticket_number} · ${getStatusMeta(activeOverviewJob.status).label}`
                    : "Your assigned jobs will sync as soon as you reconnect."}
                </p>
              </div>
            </div>
            <a
              href={`tel:${FLOWGUARD_SUPPORT_PHONE}`}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] bg-[#F5B301] px-3.5 text-xs font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150"
            >
              <Phone className="h-3.5 w-3.5" />
              Call FlowGuard
            </a>
          </div>
        </div>
      )}

      {activeTab === "home" && (
        <div className="space-y-6 lg:grid lg:grid-cols-12 lg:items-start lg:gap-8 lg:space-y-0">
          <div className="space-y-6 lg:col-span-7">
          {/* Edge-to-edge Navy Hero Block on mobile, rounded card on tablet/desktop */}
          <section className="-mx-4 -mt-4 rounded-b-[28px] bg-[#0B1F3A] px-5 pb-6 pt-5 text-white md:mx-0 md:mt-0 md:rounded-[24px] md:p-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2 text-xs text-white/75">
                <span
                  className={`inline-flex h-2 w-2 shrink-0 rounded-full ${
                    activeOverviewJob
                      ? "bg-[#F5B301] animate-pulse"
                      : isAvailable
                      ? "bg-emerald-400"
                      : "bg-white/40"
                  }`}
                />
                <span className="truncate">
                  {activeOverviewJob
                    ? `${
                        activeTripState === "on_the_way"
                          ? "On the way"
                          : activeTripState === "arrived"
                          ? "On site"
                          : "Next job"
                      } · ${activeOverviewJob.ticket_number}`
                    : locationSharing.lastConfirmedAtMs
                    ? `Synced ${formatAgo(
                        Math.max(
                          0,
                          Math.round((nowMs - locationSharing.lastConfirmedAtMs) / 1000)
                        )
                      )}`
                    : isAvailable
                    ? "Online for dispatch"
                    : "Offline"}
                </span>
              </div>

              <button
                type="button"
                onClick={handleToggleAvailability}
                disabled={busyAction === "availability"}
                aria-pressed={isAvailable}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full px-3.5 text-xs font-semibold transition-colors duration-150 ${
                  isAvailable
                    ? "bg-white/12 text-white hover:bg-white/18"
                    : "bg-white/8 text-white/70 hover:bg-white/14"
                }`}
              >
                {busyAction === "availability" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F5B301]" />
                ) : (
                  <span
                    className={`inline-flex h-2.5 w-2.5 rounded-full ${
                      isAvailable ? "bg-emerald-400" : "bg-white/35"
                    }`}
                  />
                )}
                <span>{isAvailable ? "Online" : "Offline"}</span>
              </button>
            </div>

            {activeOverviewJob ? (
              <div className="mt-5">
                {activeEtaMins != null ? (
                  <>
                    <p className="font-heading text-5xl font-bold leading-none tracking-[-0.03em] tabular-nums text-white sm:text-6xl">
                      {activeEtaMins} min
                    </p>
                    <p className="mt-2.5 text-base font-medium text-white/95">
                      {activeOverviewJob.problem_category || activeOverviewJob.property_type}
                    </p>
                  </>
                ) : (
                  <h2 className="font-heading text-3xl font-bold leading-tight tracking-[-0.03em] text-white sm:text-4xl">
                    {activeOverviewJob.problem_category || activeOverviewJob.property_type}
                  </h2>
                )}

                <p className="mt-1.5 text-sm text-white/75">
                  {activeOverviewJob.address_in_kano}
                  {activeDistanceLabel ? ` · ${activeDistanceLabel}` : ""}
                </p>

                {shouldShareGps && locationSharing.phase !== "active" && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-[14px] bg-white/10 px-3.5 py-2 text-xs text-white/85">
                    <span>
                      {locationSharing.message || "Turn on GPS to share your route."}
                    </span>
                    <button
                      type="button"
                      disabled={locationSharing.retrying}
                      onClick={locationSharing.retry}
                      className="shrink-0 font-semibold text-[#F5B301] underline-offset-2 hover:underline"
                    >
                      {locationSharing.retrying ? "Checking..." : "Retry GPS"}
                    </button>
                  </div>
                )}

                <div className="mt-6 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => openJobDetail(activeOverviewJob)}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150"
                  >
                    <Navigation className="h-4 w-4" />
                    Navigate
                  </button>
                  {activeOverviewJob.customer_phone && (
                    <a
                      href={`tel:${activeOverviewJob.customer_phone}`}
                      aria-label="Call customer"
                      className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20 active:scale-[0.96] transition-transform duration-150"
                    >
                      <Phone className="h-5 w-5" />
                    </a>
                  )}
                  <button
                    type="button"
                    aria-label="Message customer"
                    onClick={() => {
                      setActiveTicketForChat(activeOverviewJob.ticket_number);
                      setActiveChatMessageId(null);
                      setChatNavKey(`open-${activeOverviewJob.ticket_number}-${Date.now()}`);
                      setActiveTab("messages");
                    }}
                    className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20 active:scale-[0.96] transition-transform duration-150"
                  >
                    <MessageSquare className="h-5 w-5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5">
                <h2 className="font-heading text-3xl font-bold leading-tight tracking-[-0.03em] text-white">
                  {isAvailable
                    ? isMorning
                      ? "Barka da safiya"
                      : "Ready for dispatch"
                    : "You're off duty"}
                </h2>
                <p className="mt-1.5 text-sm text-white/75">
                  {isAvailable
                    ? "No active job."
                    : "Switch online to receive nearby plumbing jobs."}
                </p>
                <div className="mt-5">
                  {isAvailable ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("jobs")}
                      className="inline-flex min-h-[48px] w-full items-center justify-center rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150 sm:w-auto"
                    >
                      View jobs
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction === "availability"}
                      onClick={handleToggleAvailability}
                      className="inline-flex min-h-[48px] w-full items-center justify-center rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] active:scale-[0.98] transition-transform duration-150 sm:w-auto"
                    >
                      Go online
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Two quiet stats below hero (no boxed card grid) */}
          <div className="grid grid-cols-2 divide-x divide-[#E7DFD0] border-b border-[#E7DFD0] pb-5 lg:border-b-0 lg:pb-0">
            <div className="pr-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                {earnedToday > 0 ? "Earned today" : "Verified payouts"}
              </p>
              <p className="mt-1 font-heading text-2xl font-bold tracking-[-0.02em] tabular-nums text-[#0B1F3A]">
                {formatNGN(earnedToday > 0 ? earnedToday : verifiedEarnings)}
              </p>
            </div>
            <div className="pl-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6557]">
                Jobs done
              </p>
              <p className="mt-1 font-heading text-2xl font-bold tracking-[-0.02em] tabular-nums text-[#0B1F3A]">
                {completedJobsCount}
                <span className="text-base font-medium text-[#6B6557]">
                  {" "}
                  of {myJobs.length}
                </span>
              </p>
            </div>
          </div>
          </div>

          {/* Flat "Later" list (right column on desktop) */}
          <section className="lg:col-span-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-heading text-base font-bold tracking-[-0.02em] text-[#0B1F3A]">
                Later
              </h3>
              {myJobs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab("jobs")}
                  className="min-h-[44px] px-1 text-sm font-medium text-[#6B6557] hover:text-[#0B1F3A]"
                >
                  All jobs
                </button>
              )}
            </div>

            {laterJobs.length === 0 ? (
              <p className="border-t border-[#E7DFD0] py-6 text-sm text-[#6B6557]">
                {activeOverviewJob
                  ? "No other jobs queued right now."
                  : "No jobs assigned yet."}
              </p>
            ) : (
              <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
                {laterJobs.slice(0, 6).map((job) => {
                  const chip = compactStatus(job.status);
                  const hasSignal = hasJobSignal(job);
                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => openJobDetail(job)}
                      className="flex min-h-[68px] w-full items-center justify-between gap-3 py-4 text-left transition-colors hover:bg-[#0B1F3A]/[0.02]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {hasSignal && (
                            <span
                              className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#F5B301]"
                              title="Updated job"
                            />
                          )}
                          <p className="truncate text-[15px] font-semibold text-[#14213D]">
                            {job.problem_category || job.property_type}
                          </p>
                        </div>
                        <p className="mt-1 truncate text-xs text-[#6B6557]">
                          {shortArea(job.address_in_kano)} · {shortDate(job.created_at)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${chip.tone}`}
                        >
                          {chip.label}
                        </span>
                        <ChevronRight className="h-4 w-4 text-[#6B6557]/70" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === "jobs" && (
        <div className="mx-auto max-w-3xl space-y-4 pt-1">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: "all", label: `All (${filteredJobs.length})` },
                {
                  id: "active",
                  label: `Active (${
                    filteredJobs.filter(
                      (j) => !["work_completed", "completed", "cancelled"].includes(j.status)
                    ).length
                  })`,
                },
                {
                  id: "completed",
                  label: `Done (${
                    filteredJobs.filter((j) =>
                      ["work_completed", "completed"].includes(j.status)
                    ).length
                  })`,
                },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setJobFilter(chip.id)}
                className={`min-h-[40px] shrink-0 rounded-full px-4 text-xs font-semibold transition-colors ${
                  jobFilter === chip.id
                    ? "bg-[#0B1F3A] text-white"
                    : "border border-[#E7DFD0] bg-transparent text-[#6B6557] hover:text-[#0B1F3A]"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
          {(() => {
            const visibleJobs = filteredJobs.filter((j) => {
              if (jobFilter === "active") {
                return !["work_completed", "completed", "cancelled"].includes(j.status);
              }
              if (jobFilter === "completed") {
                return ["work_completed", "completed"].includes(j.status);
              }
              return true;
            });
            return visibleJobs.length === 0 ? (
              <div className="border-t border-[#E7DFD0] py-14 text-center">
                <Wrench className="mx-auto mb-3 h-8 w-8 text-[#6B6557]/40" />
                <p className="font-heading text-base font-bold text-[#0B1F3A]">
                  {jobFilter === "all" ? "No jobs yet" : `No ${jobFilter} jobs`}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
                {visibleJobs.map((job) => {
                  const chip = compactStatus(job.status);
                  const hasSignal = hasJobSignal(job);
                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => openJobDetail(job)}
                      className="flex min-h-[72px] w-full items-center justify-between gap-3 py-4 text-left transition-colors hover:bg-[#0B1F3A]/[0.02]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {hasSignal && (
                            <span
                              className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#F5B301]"
                              title="Updated job"
                            />
                          )}
                          <p className="truncate text-[15px] font-semibold text-[#14213D]">
                            {job.problem_category || job.property_type}
                          </p>
                        </div>
                        <p className="mt-1 truncate text-xs text-[#6B6557]">
                          {shortArea(job.address_in_kano)} · {shortDate(job.created_at)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${chip.tone}`}
                        >
                          {chip.label}
                        </span>
                        <ChevronRight className="h-4 w-4 text-[#6B6557]/70" />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {activeTab === "messages" && (
        <WhatsAppChatWorkspace
          actorRole="plumber"
          actorId={currentPlumber.id}
          actorName={currentPlumber.full_name}
          requests={myJobs}
          initialMessages={myMessages}
          initialTicket={activeTicketForChat || null}
          initialMessageId={activeChatMessageId}
          navigationKey={chatNavKey}
          onTargetChange={(ticket, messageId) => {
            setActiveTicketForChat(ticket || "");
            setActiveChatMessageId(messageId || null);
            if (typeof window !== "undefined") {
              const url = new URL(window.location.href);
              url.searchParams.set("tab", "messages");
              if (ticket) url.searchParams.set("ticket", ticket);
              else url.searchParams.delete("ticket");
              if (messageId) url.searchParams.set("message", messageId);
              else url.searchParams.delete("message");
              pushUrlIfChanged(url.pathname + url.search + url.hash);
            }
          }}
          emptyTitle="No job conversations yet"
          emptyDescription="Messages for your assigned jobs with Operations and customers appear here."
          onTicketRead={(ticket) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.ticket_number === ticket && m.sender_role !== "plumber"
                  ? { ...m, read_by: Array.from(new Set([...(m.read_by || []), "plumber"])) }
                  : m
              )
            );
          }}
        />
      )}

      {activeTab === "profile" && (
        <div className="mx-auto max-w-2xl space-y-6">
          <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0]">
            <div className="flex min-h-[68px] items-center justify-between gap-3 py-3.5">
              <div>
                <p className="text-sm font-semibold text-[#14213D]">Availability</p>
                <p className="text-xs text-[#6B6557]">
                  {isAvailable ? "Receiving jobs in Kano" : "Paused"}
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleAvailability}
                disabled={busyAction === "availability"}
                className={`min-h-[44px] rounded-[14px] px-4 text-sm font-bold transition-colors ${
                  isAvailable
                    ? "bg-[#0B1F3A] text-white"
                    : "bg-[#F5B301] text-[#0B1F3A]"
                }`}
              >
                {isAvailable ? "Online" : "Go online"}
              </button>
            </div>

          </div>

          <ProfileManager
            role="plumber"
            initialData={{
              id: currentPlumber.id,
              fullName: currentPlumber.full_name,
              phone: currentPlumber.phone,
              email: currentPlumber.email || "",
              avatarUrl: currentPlumber.avatar_url || null,
              residentialLocation: currentPlumber.residential_location || "",
              preferredLocations: currentPlumber.preferred_locations || [],
              skills: currentPlumber.skills || [],
              availability: currentPlumber.availability || "",
              verificationStatus: currentPlumber.verification_status,
              rating: currentPlumber.rating,
              totalJobs: currentPlumber.total_jobs,
              roleLabel: "Verified Plumber",
            }}
          />

          <div className="border-y border-[#E7DFD0]">
          <button
            type="button"
            onClick={() => setShowPaymentsDrawer(true)}
            className="flex min-h-[68px] w-full items-center justify-between gap-3 py-3.5 text-left transition-colors hover:bg-[#0B1F3A]/[0.02]"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0B1F3A]/8 text-[#0B1F3A]">
                <Receipt className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold text-[#14213D]">
                  Payouts
                </p>
                <p className="text-xs text-[#6B6557]">
                  {myPayments.length} record{myPayments.length === 1 ? "" : "s"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="font-heading text-base font-bold tabular-nums text-[#0B1F3A]">
                {formatNGN(verifiedEarnings)}
              </span>
              <ChevronRight className="h-4 w-4 text-[#6B6557]" />
            </div>
          </button>
          </div>
        </div>
      )}

      <PaymentHistoryDrawer
        open={showPaymentsDrawer}
        onClose={() => setShowPaymentsDrawer(false)}
        role="plumber"
        actorName={currentPlumber.full_name}
        payments={myPayments}
        totalAmount={verifiedEarnings}
      />

      <PlumberJobDrawer
        selectedJob={selectedJob}
        plumberName={currentPlumber.full_name}
        plumberId={currentPlumber.id}
        plumberCoords={plumberCoords}
        nextJobStatus={nextJobStatus}
        setNextJobStatus={setNextJobStatus}
        labourAmt={labourAmt}
        setLabourAmt={setLabourAmt}
        materialsAmt={materialsAmt}
        setMaterialsAmt={setMaterialsAmt}
        transportAmt={transportAmt}
        setTransportAmt={setTransportAmt}
        otherAmt={otherAmt}
        setOtherAmt={setOtherAmt}
        scopeSummary={scopeSummary}
        setScopeSummary={setScopeSummary}
        quoteItems={quoteItems}
        setQuoteItems={setQuoteItems}
        quotations={quotations}
        busyAction={busyAction}
        statusFeedback={statusFeedback}
        quoteFeedback={quoteFeedback}
        tripFeedback={tripFeedback}
        deviceFix={locationSharing.deviceFix}
        wakeLockActive={wakeLock.active}
        onStartTrip={handleStartTrip}
        onMarkArrived={handleMarkArrived}
        onNeedReroute={retryOverviewRoute}
        onClose={() => setSelectedJob(null)}
        onStatusUpdate={() => handleStatusUpdate()}
        onQuickStatusChange={(st) => handleStatusUpdate(st)}
        onSubmitQuote={handleSubmitQuote}
        onOpenChat={(ticketNumber) => {
          setSelectedJob(null);
          setActiveTicketForChat(ticketNumber);
          setActiveChatMessageId(null);
          setChatNavKey(`open-${ticketNumber}-${Date.now()}`);
          setActiveTabState("messages");
          if (typeof window !== "undefined") {
            const url = new URL(window.location.href);
            url.searchParams.set("tab", "messages");
            url.searchParams.set("ticket", ticketNumber);
            url.searchParams.delete("message");
            pushUrlIfChanged(url.pathname + url.search + url.hash);
          }
        }}
        onUploadJobPhoto={async (ticketNumber, photoName, url) => {
          const jobObj = requests.find((r) => r.ticket_number === ticketNumber);
          const res = await postCommunicationMessageAction({
            requestId: jobObj?.id || selectedJob?.id || "",
            ticketNumber,
            senderRole: "plumber",
            senderName: currentPlumber.full_name,
            recipientRole: "admin",
            message: `Job photo uploaded: ${photoName}`,
            attachment: {
              url,
              name: photoName,
              mimeType: "image/jpeg",
              size: 0,
            },
          });
          if (res.success && res.message) {
            setMessages((prev) => [...prev, res.message!]);
          }
        }}
      />
    </PortalShell>
  );
}
