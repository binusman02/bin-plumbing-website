"use client";

import { startTransition as startBackgroundTransition, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronRight,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  MessageSquareWarning,
  Phone,
  Plus,
  Receipt,
  Star,
  User,
  WifiOff,
  Wrench,
} from "lucide-react";
import { pushUrlIfChanged } from "@/lib/history";
import { WhatsAppChatWorkspace } from "@/components/chat/WhatsAppChatWorkspace";
import { PaymentHistoryDrawer } from "@/components/portal/PaymentHistoryDrawer";
import { ProfileManager } from "@/components/portal/ProfileManager";
import {
  customerQuotationDecisionAction,
  submitComplaintAction,
  submitCustomerRequestAction,
  submitCustomerReviewAction,
  submitPaymentReceiptAction,
} from "@/app/actions/marketplace-actions";
import { logoutCustomerAction } from "@/app/actions/portal-auth";
import { CustomerAuthView } from "@/components/customer/CustomerAuthView";
import { ZainabConciergeWidget } from "@/components/customer/ZainabConciergeWidget";
import {
  type BankDetailsInfo,
  CustomerNewRequestModal,
  CustomerRequestDrawer,
} from "@/components/customer/CustomerRequestModals";
import { PortalShell, type PortalNavGroup } from "@/components/portal/PortalShell";
import { ClassicSelect } from "@/components/ui/ClassicSelect";
import {
  useLiveTracking,
  useNowTick,
  useRoadRoute,
  projectTrackedStatus,
} from "@/hooks/useLiveTracking";
import { usePortalRealtimeChat } from "@/hooks/usePortalRealtimeChat";
import { broadcastRealtimeEvent, useRealtimeHub } from "@/lib/realtime-hub";
import { formatNGN } from "@/lib/currency";
import { calculateDistanceKm, formatDistance } from "@/lib/geo";
import {
  CUSTOMER_TRACKING_COPY,
  deriveCustomerTrackingState,
} from "@/lib/live-location";
import { getStatusMeta } from "@/lib/status-styles";
import type {
  CustomerProfile,
  JobMessage,
  PaymentRecord,
  RequestStatus,
  ServiceCategorySetting,
  ServiceRequestRecord,
  StructuredQuotation,
} from "@/lib/marketplace";

interface CustomerPortalClientProps {
  initialCustomerId?: string | null;
  customers: CustomerProfile[];
  requests: ServiceRequestRecord[];
  quotations: StructuredQuotation[];
  payments: PaymentRecord[];
  messages: JobMessage[];
  plumberAvatars?: Record<string, string>;
  plumberLocations?: Record<string, { lat: number; lng: number; updatedAt?: string }>;
  activeLocations?: string[];
  serviceCategories?: ServiceCategorySetting[];
  bankDetails?: BankDetailsInfo;
  initialAuthMode?: "signin" | "register" | "forgot";
}

type CustomerTab = "home" | "requests" | "messages" | "profile";

function getCustomerHeroSegments(status: RequestStatus): number {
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

export default function CustomerPortalClient({
  initialCustomerId = null,
  customers,
  requests: initialRequests,
  quotations: initialQuotations,
  payments,
  messages: initialMessages,
  plumberAvatars,
  plumberLocations,
  activeLocations = [],
  serviceCategories = [],
  bankDetails,
  initialAuthMode = "signin",
}: CustomerPortalClientProps) {
  const router = useRouter();
  const lastSyncRef = useRef(0);
  const myTicketSetRef = useRef<Set<string>>(new Set());
  const authenticatedCustomerId = initialCustomerId;

  // Dashboard states
  const [activeTab, setActiveTabState] = useState<CustomerTab>("home");
  const [activeChatTicket, setActiveChatTicket] = useState<string>("");
  const [activeChatMessageId, setActiveChatMessageId] = useState<string | null>(null);
  const [chatNavKey, setChatNavKey] = useState<string>("");

  const setActiveTab = useCallback((tab: CustomerTab) => {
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

  useEffect(() => {
    const syncFromUrl = () => {
      const sp = new URLSearchParams(window.location.search);
      const param = sp.get("tab") as CustomerTab | null;
      const ticketParam = sp.get("ticket");
      const messageParam = sp.get("message");

      setActiveChatTicket(ticketParam ?? "");
      setActiveChatMessageId(messageParam ?? null);
      if (ticketParam || messageParam) {
        setChatNavKey(`url-${ticketParam || ""}-${messageParam || ""}`);
      }

      if (
        param === "home" ||
        param === "requests" ||
        param === "messages" ||
        param === "profile"
      ) {
        setActiveTabState(param);
      } else if ((param as string | null) === "payments") {
        setActiveTabState("requests");
      } else if (messageParam) {
        setActiveTabState("messages");
      } else {
        setActiveTabState("home");
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  const [isOffline, setIsOffline] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncOnline = () => setIsOffline(!navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  const [searchQuery, setSearchQuery] = useState("");
  const [requests, setRequests] = useState<ServiceRequestRecord[]>(initialRequests);
  const [quotations, setQuotations] = useState<StructuredQuotation[]>(initialQuotations);
  const [messages, setMessages] = useState<JobMessage[]>(initialMessages);
  const [selectedRequest, setSelectedRequest] = useState<ServiceRequestRecord | null>(null);
  const [seenRequestStatuses, setSeenRequestStatuses] = useState<Record<string, string>>({});

  useEffect(() => {
    setRequests(initialRequests);
  }, [initialRequests]);

  useEffect(() => {
    setQuotations(initialQuotations);
  }, [initialQuotations]);

  useEffect(() => {
    setMessages(initialMessages);
  }, [initialMessages]);

  const liveTrackingRefreshRef = useRef<() => void>(() => {});

  const triggerPortalRefresh = useCallback(() => {
    const now = Date.now();
    if (now - lastSyncRef.current < 1500) return;
    lastSyncRef.current = now;
    liveTrackingRefreshRef.current();
    startBackgroundTransition(() => {
      router.refresh();
    });
  }, [router]);

  useRealtimeHub({
    role: "customer",
    userId: authenticatedCustomerId || undefined,
    enabled: Boolean(authenticatedCustomerId),
    onDataSync: (data) => {
      if (data?.ticketNumber && !myTicketSetRef.current.has(data.ticketNumber)) return;
      triggerPortalRefresh();
    },
  });

  useEffect(() => {
    if (!authenticatedCustomerId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && activeTab !== "messages") {
        triggerPortalRefresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authenticatedCustomerId, activeTab, triggerPortalRefresh]);

  const [zainabOpen, setZainabOpen] = useState(false);

  // New Request Modal
  const [showNewRequestModal, setShowNewRequestModal] = useState(false);
  const [showPaymentsDrawer, setShowPaymentsDrawer] = useState(false);
  const [newCategory, setNewCategory] = useState("Pipework & Leaks");
  const [newPropertyType] = useState("Residential Home");
  const [newAddress, setNewAddress] = useState("");
  const [newTiming] = useState("Earliest Available");
  const [newPriority, setNewPriority] = useState<"standard" | "urgent">("standard");
  const [newDescription, setNewDescription] = useState("");
  const [newCoords, setNewCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [newLocationSource, setNewLocationSource] = useState<
    "gps" | "map_pin" | "address_only"
  >("address_only");

  // Complaint / Feedback state
  const [feedbackTicket, setFeedbackTicket] = useState("");
  const [feedbackCategory, setFeedbackCategory] = useState<"feedback" | "complaint">("feedback");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [reviewTarget, setReviewTarget] = useState<(typeof requests)[number] | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [busyCustomerAction, setBusyCustomerAction] = useState<"feedback" | "review" | null>(null);
  const [feedbackSubmitMsg, setFeedbackSubmitMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const currentCustomer = useMemo(
    () => customers.find((c) => c.id === authenticatedCustomerId) || null,
    [customers, authenticatedCustomerId]
  );

  const seenStorageKey = currentCustomer
    ? `bin_customer_seen_requests_${currentCustomer.id}`
    : null;

  useEffect(() => {
    if (!seenStorageKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(seenStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          setSeenRequestStatuses(parsed as Record<string, string>);
        }
      }
    } catch {
      // Ignore invalid storage
    }
  }, [seenStorageKey]);

  const markRequestSeen = useCallback(
    (requestId: string, status: string) => {
      setSeenRequestStatuses((prev) => {
        if (prev[requestId] === status) return prev;
        const next = { ...prev, [requestId]: status };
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

  const myRequests = useMemo(() => {
    if (!currentCustomer) return [];
    // Server already scopes `requests` to this customer (including linked auth_user_id rows)
    // when a single authenticated customer profile is passed in.
    if (customers.length <= 1) return requests;
    const norm = (s?: string | null) => (s || "").replace(/\D/g, "").slice(-10);
    const cPhone = norm(currentCustomer.phone);
    return requests.filter((r) => {
      if (r.customer_id && r.customer_id === currentCustomer.id) return true;
      if (cPhone && r.customer_phone && norm(r.customer_phone) === cPhone) return true;
      if (
        currentCustomer.phone &&
        r.issue_description &&
        r.issue_description.includes(currentCustomer.phone)
      ) {
        return true;
      }
      return false;
    });
  }, [requests, customers.length, currentCustomer]);

  const myTicketSet = useMemo(
    () => new Set(myRequests.map((r) => r.ticket_number)),
    [myRequests]
  );

  useEffect(() => {
    myTicketSetRef.current = myTicketSet;
  }, [myTicketSet]);

  const activeTrackingRequests = useMemo(
    () => myRequests.filter((r) => !["completed", "cancelled"].includes(r.status)),
    [myRequests]
  );

  const activeMapRequest = useMemo(
    () => activeTrackingRequests[0] || null,
    [activeTrackingRequests]
  );

  const canTrackPlumberOnOverview = Boolean(
    activeMapRequest &&
      !["completed", "cancelled"].includes(activeMapRequest.status) &&
      (activeMapRequest.assigned_plumber_id || activeMapRequest.assigned_technician)
  );

  const activeMapPlumberLoc = useMemo(() => {
    if (!activeMapRequest || !canTrackPlumberOnOverview || !plumberLocations) return null;
    if (activeMapRequest.assigned_plumber_id && plumberLocations[activeMapRequest.assigned_plumber_id]) {
      return plumberLocations[activeMapRequest.assigned_plumber_id];
    }
    if (activeMapRequest.assigned_technician) {
      return plumberLocations[activeMapRequest.assigned_technician.trim().toLowerCase()] || null;
    }
    return null;
  }, [activeMapRequest, canTrackPlumberOnOverview, plumberLocations]);

  const activeWatchTickets = useMemo(
    () => activeTrackingRequests.map((r) => r.ticket_number),
    [activeTrackingRequests]
  );

  const liveTracking = useLiveTracking({
    as: "customer",
    ticket: activeMapRequest?.ticket_number ?? undefined,
    enabled: Boolean(authenticatedCustomerId && activeTab === "home" && activeMapRequest),
    watchTickets: activeWatchTickets,
  });

  useEffect(() => {
    liveTrackingRefreshRef.current = liveTracking.refresh;
  }, [liveTracking.refresh]);

  const nowMs = useNowTick(
    10_000,
    Boolean(authenticatedCustomerId && activeTab === "home" && canTrackPlumberOnOverview)
  );

  const trackedJob = useMemo(
    () =>
      liveTracking.snapshot?.jobs.find(
        (j) => j.ticketNumber === activeMapRequest?.ticket_number
      ) ?? null,
    [liveTracking.snapshot, activeMapRequest?.ticket_number]
  );

  const trackedPlumber = useMemo(() => {
    if (!canTrackPlumberOnOverview) return null;
    if (trackedJob?.plumber) return trackedJob.plumber;
    if (activeMapPlumberLoc) {
      return {
        plumberId: activeMapRequest?.assigned_plumber_id || "legacy",
        name: activeMapRequest?.assigned_technician || "Assigned Plumber",
        isAvailable: true,
        ticketNumbers: activeMapRequest ? [activeMapRequest.ticket_number] : [],
        lat: activeMapPlumberLoc.lat,
        lng: activeMapPlumberLoc.lng,
        accuracyM: null,
        accuracyClass: "unknown" as const,
        heading: null,
        speed: null,
        sharingEnabled: true,
        status: "live" as const,
        statusLabel: "LIVE",
        ageSeconds: null,
        coordinatesAt: activeMapPlumberLoc.updatedAt ?? null,
        lastConfirmedAt: activeMapPlumberLoc.updatedAt ?? null,
      };
    }
    return null;
  }, [
    canTrackPlumberOnOverview,
    trackedJob,
    activeMapPlumberLoc,
    activeMapRequest,
  ]);

  const plumberStatus = useMemo(
    () =>
      trackedPlumber
        ? projectTrackedStatus(trackedPlumber, nowMs, liveTracking.serverOffsetMs)
        : null,
    [trackedPlumber, nowMs, liveTracking.serverOffsetMs]
  );

  const directDistanceMeters = useMemo(() => {
    if (
      trackedPlumber?.lat == null ||
      trackedPlumber?.lng == null ||
      activeMapRequest?.customer_lat == null ||
      activeMapRequest?.customer_lng == null
    ) {
      return null;
    }
    return (
      calculateDistanceKm(
        trackedPlumber.lat,
        trackedPlumber.lng,
        activeMapRequest.customer_lat,
        activeMapRequest.customer_lng
      ) * 1000
    );
  }, [trackedPlumber, activeMapRequest]);

  const customerTrackingState = useMemo(
    () =>
      deriveCustomerTrackingState({
        requestStatus: activeMapRequest?.status || "new",
        hasAssignedPlumber: Boolean(
          activeMapRequest?.assigned_plumber_id || activeMapRequest?.assigned_technician
        ),
        locationStatus: plumberStatus?.status ?? null,
        distanceMeters: directDistanceMeters,
      }),
    [
      activeMapRequest?.status,
      activeMapRequest?.assigned_plumber_id,
      activeMapRequest?.assigned_technician,
      plumberStatus?.status,
      directDistanceMeters,
    ]
  );

  const { route: overviewRoadRoute } = useRoadRoute({
    as: "customer",
    ticket: activeMapRequest?.ticket_number ?? undefined,
    plumber:
      trackedPlumber?.lat != null && trackedPlumber?.lng != null
        ? { lat: trackedPlumber.lat, lng: trackedPlumber.lng }
        : null,
    destination:
      activeMapRequest?.customer_lat != null && activeMapRequest?.customer_lng != null
        ? { lat: activeMapRequest.customer_lat, lng: activeMapRequest.customer_lng }
        : null,
    enabled: Boolean(
      activeTab === "home" &&
        canTrackPlumberOnOverview &&
        trackedPlumber?.lat != null &&
        trackedPlumber?.lng != null &&
        activeMapRequest?.customer_lat != null &&
        activeMapRequest?.customer_lng != null
    ),
  });

  const myMessages = useMemo(
    () => messages.filter((m) => myTicketSet.has(m.ticket_number)),
    [messages, myTicketSet]
  );

  const unreadMessagesCount = useMemo(
    () =>
      myMessages.filter(
        (m) =>
          !m.is_internal &&
          m.sender_role !== "customer" &&
          !(Array.isArray(m.read_by) && m.read_by.includes("customer"))
      ).length,
    [myMessages]
  );

  const filterIncomingCustomerMessage = useCallback(
    (msg: JobMessage) =>
      !msg.is_internal &&
      !(msg.sender_role === "admin" && msg.recipient_role === "plumber") &&
      !(msg.sender_role === "plumber" && msg.recipient_role === "admin"),
    []
  );

  usePortalRealtimeChat({
    role: "customer",
    userId: currentCustomer?.id,
    ticketSet: myTicketSet,
    activeTicket: activeChatTicket || myRequests[0]?.ticket_number || "",
    isMessagesTabActive: activeTab === "messages",
    filterIncomingMessage: filterIncomingCustomerMessage,
    setMessages,
  });

  const myPayments = useMemo(
    () => payments.filter((p) => myTicketSet.has(p.ticket_number)),
    [payments, myTicketSet]
  );

  const pendingQuotations = useMemo(
    () =>
      quotations.filter(
        (q) => myTicketSet.has(q.ticket_number) && q.customer_approval_status === "pending"
      ),
    [quotations, myTicketSet]
  );

  const unreadMessageTickets = useMemo(() => {
    const set = new Set<string>();
    for (const m of myMessages) {
      if (
        !m.is_internal &&
        m.sender_role !== "customer" &&
        !(Array.isArray(m.read_by) && m.read_by.includes("customer"))
      ) {
        set.add(m.ticket_number);
      }
    }
    return set;
  }, [myMessages]);

  const hasRequestSignal = useCallback(
    (req: ServiceRequestRecord) => {
      if (unreadMessageTickets.has(req.ticket_number)) {
        return true;
      }
      const seenStatus = seenRequestStatuses[req.id];
      if (seenStatus === undefined) {
        return req.status !== "completed" && req.status !== "cancelled";
      }
      return seenStatus !== req.status;
    },
    [seenRequestStatuses, unreadMessageTickets]
  );

  const unseenRequestsCount = useMemo(
    () => myRequests.filter((r) => hasRequestSignal(r)).length,
    [myRequests, hasRequestSignal]
  );

  const awaitingPaymentRequests = useMemo(
    () =>
      myRequests.filter((r) => {
        if (!["work_completed", "awaiting_final_payment"].includes(r.status)) return false;
        const hasVerified = myPayments.some(
          (p) => p.ticket_number === r.ticket_number && p.verification_status === "verified"
        );
        return !hasVerified;
      }),
    [myRequests, myPayments]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return myRequests;
    return myRequests.filter(
      (r) =>
        r.ticket_number.toLowerCase().includes(q) ||
        (r.problem_category || r.property_type).toLowerCase().includes(q) ||
        r.address_in_kano.toLowerCase().includes(q)
    );
  }, [myRequests, searchQuery]);

  // Unauthenticated View -> Shared AuthLayout
  if (!authenticatedCustomerId || !currentCustomer) {
    return (
      <CustomerAuthView
        activeLocations={activeLocations}
        initialMode={initialAuthMode}
      />
    );
  }

  // Authenticated Dashboard -> PortalShell (4 tabs: Home, Jobs, Chat, Me)
  const navGroups: PortalNavGroup[] = [
    {
      label: "FlowGuard",
      items: [
        { id: "home", label: "Home", icon: LayoutDashboard, onClick: () => setActiveTab("home") },
        {
          id: "requests",
          label: "Jobs",
          icon: Wrench,
          badge: unseenRequestsCount || undefined,
          onClick: () => setActiveTab("requests"),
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
    { id: "home", label: "Home", icon: LayoutDashboard, onClick: () => setActiveTab("home") },
    { id: "requests", label: "Jobs", icon: Wrench, badge: unseenRequestsCount || undefined, onClick: () => setActiveTab("requests") },
    { id: "messages", label: "Chat", icon: MessageSquare, badge: unreadMessagesCount || undefined, onClick: () => setActiveTab("messages") },
    { id: "profile", label: "Me", icon: User, onClick: () => setActiveTab("profile") },
  ];

  const openRequestDetail = (req: ServiceRequestRecord) => {
    markRequestSeen(req.id, req.status);
    if (unreadMessageTickets.has(req.ticket_number)) {
      setMessages((prev) =>
        prev.map((m) =>
          m.ticket_number === req.ticket_number && m.sender_role !== "customer"
            ? { ...m, read_by: Array.from(new Set([...(m.read_by || []), "customer"])) }
            : m
        )
      );
    }
    void fetch("/api/chat/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticketNumber: req.ticket_number, viewerRole: "customer" }),
    }).then((res) => {
      if (!res.ok) return;
      broadcastRealtimeEvent("messages_read", {
        ticketNumber: req.ticket_number,
        viewerRole: "customer",
      });
      broadcastRealtimeEvent("notification_sync", { recipientRole: "customer" });
      window.dispatchEvent(new Event("notifications-refresh"));
    });
    setSelectedRequest(req);
  };

  const handleQuoteDecision = (quote: StructuredQuotation, decision: "approved" | "rejected") => {
    startTransition(async () => {
      const res = await customerQuotationDecisionAction(
        quote.id,
        quote.ticket_number,
        decision
      );
      if (res.success) {
        setQuotations((prev) =>
          prev.map((q) =>
            q.id === quote.id
              ? {
                  ...q,
                  customer_approval_status: decision,
                  admin_approved: decision === "approved",
                }
              : q
          )
        );
        setActionFeedback(`Quotation ${decision}.`);
        broadcastRealtimeEvent("data_sync", { entity: "quotations", ticketNumber: quote.ticket_number });
        broadcastRealtimeEvent("notification_sync", {});
        router.refresh();
      }
    });
  };

  const handleCreateRequest = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = await submitCustomerRequestAction({
        customerId: currentCustomer.id,
        customerName: currentCustomer.full_name,
        customerPhone: currentCustomer.phone,
        problemCategory: newCategory,
        propertyType: newPropertyType,
        addressInKano: newAddress || currentCustomer.city_lga || currentCustomer.address_in_kano || "On file",
        preferredTiming: newTiming,
        priority: newPriority,
        issueDescription: newDescription.trim(),
        customerLat: newCoords?.lat ?? undefined,
        customerLng: newCoords?.lng ?? undefined,
        customerLocationSource: newCoords ? newLocationSource : "address_only",
      });
      if (res.success && res.request) {
        setRequests((prev) => [res.request!, ...prev]);
        setShowNewRequestModal(false);
        setNewDescription("");
        setNewCoords(null);
        setNewLocationSource("address_only");
        setActionFeedback(`Request ${res.request.ticket_number} submitted.`);
        broadcastRealtimeEvent("data_sync", {
          entity: "service_requests",
          ticketNumber: res.request.ticket_number,
        });
        broadcastRealtimeEvent("admin_signal", {});
        broadcastRealtimeEvent("notification_sync", { recipientRole: "admin" });
        router.refresh();
      }
    });
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackMessage.trim() || busyCustomerAction === "feedback") return;
    setFeedbackSubmitMsg(null);
    setBusyCustomerAction("feedback");
    try {
      const res = await submitComplaintAction({
        ticketNumber: feedbackTicket || undefined,
        customerName: currentCustomer.full_name,
        customerPhone: currentCustomer.phone,
        category: feedbackCategory,
        message: feedbackMessage.trim(),
      });
      if (res.success) {
        setFeedbackMessage("");
        setFeedbackSubmitMsg("Your feedback / complaint has been sent to our coordination team.");
      }
    } finally {
      setBusyCustomerAction((cur) => (cur === "feedback" ? null : cur));
    }
  };

  const pageTitleMap: Record<CustomerTab, string> = {
    home: "Home",
    requests: "Jobs",
    messages: "Chat",
    profile: "Me",
  };

  const openChatForTicket = (ticketNumber: string) => {
    setActiveTabState("messages");
    setActiveChatTicket(ticketNumber);
    setActiveChatMessageId(null);
    setChatNavKey(`chat-${ticketNumber}-${Date.now()}`);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", "messages");
      url.searchParams.set("ticket", ticketNumber);
      url.searchParams.delete("message");
      pushUrlIfChanged(url.pathname + url.search + url.hash);
    }
  };

  const openNewRequest = () => {
    if (
      serviceCategories.length > 0 &&
      !serviceCategories.some((c) => (c.title || c.name || c.slug) === newCategory)
    ) {
      setNewCategory(
        serviceCategories[0].title || serviceCategories[0].name || serviceCategories[0].slug
      );
    }
    setShowNewRequestModal(true);
  };

  const telHref = "tel:+2348063298575";
  const firstName = (currentCustomer.full_name || "there").split(/\s+/)[0];
  const isMorning = new Date().getHours() < 12;

  const getJobPrice = (ticketNumber: string): number | null => {
    const paid = myPayments.find(
      (p) =>
        p.ticket_number === ticketNumber &&
        (p.verification_status === "verified" ||
          (p.verification_status as string) === "confirmed")
    );
    if (paid && paid.total_payment > 0) return paid.total_payment;
    const approvedQuote = quotations.find(
      (q) => q.ticket_number === ticketNumber && q.customer_approval_status === "approved"
    );
    if (approvedQuote && approvedQuote.total_amount > 0) return approvedQuote.total_amount;
    const latestQuote = quotations.find((q) => q.ticket_number === ticketNumber);
    if (latestQuote && latestQuote.total_amount > 0) return latestQuote.total_amount;
    return null;
  };

  const activeHeroJob = activeMapRequest || activeTrackingRequests[0] || null;
  const earlierJobs = myRequests.filter((r) => !activeHeroJob || r.id !== activeHeroJob.id);

  const heroEtaHeadline = (() => {
    if (!activeHeroJob) return "";
    if (
      overviewRoadRoute?.ok &&
      overviewRoadRoute.durationS != null &&
      canTrackPlumberOnOverview
    ) {
      const mins = Math.max(1, Math.round(overviewRoadRoute.durationS / 60));
      return `${mins} min`;
    }
    if (directDistanceMeters != null && canTrackPlumberOnOverview) {
      return formatDistance(directDistanceMeters / 1000);
    }
    const pendingForHero = pendingQuotations.find(
      (q) => q.ticket_number === activeHeroJob.ticket_number
    );
    if (pendingForHero) return formatNGN(pendingForHero.total_amount);
    return getStatusMeta(activeHeroJob.status).label;
  })();

  const heroStatusLine = (() => {
    if (!activeHeroJob) return "";
    const techName = activeHeroJob.assigned_technician?.split(/\s+/)[0];
    const area = activeHeroJob.address_in_kano || "your property";
    const pendingForHero = pendingQuotations.find(
      (q) => q.ticket_number === activeHeroJob.ticket_number
    );
    if (pendingForHero) {
      return `Quote ready for ${area}. Approve before work starts.`;
    }
    if (["work_completed", "awaiting_final_payment"].includes(activeHeroJob.status)) {
      return `Work is done at ${area}. Upload your transfer receipt.`;
    }
    if (trackedJob?.tripState === "on_the_way" && techName) {
      return `${techName} is on the way to ${area}.`;
    }
    if (activeHeroJob.status === "in_progress" && techName) {
      return `${techName} is working at ${area}.`;
    }
    if (techName) {
      return `${techName} is assigned to ${area}.`;
    }
    return CUSTOMER_TRACKING_COPY[customerTrackingState]?.body || "Our dispatch desk is assigning a plumber.";
  })();

  const lastKnownUpdate = (() => {
    const ref = activeHeroJob || myRequests[0];
    if (!ref) return "No recent job updates yet.";
    const last = ref.history?.[ref.history.length - 1];
    if (last?.action) return `${ref.ticket_number} · ${last.action}`;
    return `${ref.ticket_number} · ${getStatusMeta(ref.status).label}`;
  })();

  return (
    <PortalShell
      portalTitle="FlowGuard"
      pageTitle={pageTitleMap[activeTab]}
      navGroups={navGroups}
      activeItemId={activeTab}
      bottomNavItems={bottomNavItems}
      userName={currentCustomer.full_name}
      userRoleLabel={currentCustomer.phone}
      userAvatarUrl={currentCustomer.avatar_url || null}
      portalRole="customer"
      onNotificationNavigate={(dest, navReq) => {
        if (
          navReq?.tab === "messages" ||
          dest.includes("tab=messages") ||
          Boolean(navReq?.messageId)
        ) {
          setActiveTabState("messages");
          setActiveChatTicket(navReq?.ticket || "");
          setActiveChatMessageId(navReq?.messageId || null);
          setChatNavKey(
            navReq?.navKey || `nav-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          );
          if (typeof window !== "undefined") {
            pushUrlIfChanged(navReq?.destination || dest);
          }
        } else {
          setActiveTab("requests");
        }
      }}
      onSignOut={async () => {
        await logoutCustomerAction();
      }}
      unreadCount={pendingQuotations.length}
      globalSearch={searchQuery}
      onGlobalSearchChange={setSearchQuery}
      searchPlaceholder="Search jobs..."
      storageKey="bin_customer_sidebar_collapsed"
    >
      {isOffline && (
        <section className="mb-4 rounded-[20px] border border-[#E7DFD0] bg-[#0B1F3A] p-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="flex items-center gap-2 font-heading text-base font-bold">
                <WifiOff className="h-4 w-4 text-[#F5B301]" />
                You&apos;re offline, your job is not.
              </p>
              <p className="text-xs text-[#C9D3E0]">Last update: {lastKnownUpdate}</p>
            </div>
            <a
              href={telHref}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[14px] bg-[#F5B301] px-3.5 text-xs font-bold text-[#0B1F3A]"
            >
              <Phone className="h-3.5 w-3.5" />
              Call FlowGuard
            </a>
          </div>
        </section>
      )}

      {actionFeedback && (
        <div className="mb-4 flex items-center gap-2 rounded-[14px] border border-[#E7DFD0] bg-white px-4 py-3 text-sm font-medium text-[#14213D]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>{actionFeedback}</span>
        </div>
      )}

      {activeTab === "home" && (
        <div className="space-y-6 lg:grid lg:grid-cols-12 lg:items-start lg:gap-8 lg:space-y-0">
          <div className="space-y-6 lg:col-span-7">
          {/* Navy hero block — edge-to-edge on phone, rounded on tablet/desktop */}
          <section className="-mx-3.5 -mt-3.5 rounded-b-[28px] bg-[#0B1F3A] px-5 pb-6 pt-5 text-white sm:-mx-5 md:mx-0 md:mt-0 md:rounded-[24px] md:p-7">
            {activeHeroJob ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 text-xs text-[#C9D3E0]">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full bg-[#F5B301] animate-pulse"
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium text-white">
                      {activeHeroJob.problem_category || activeHeroJob.property_type}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] uppercase tracking-wider text-[#C9D3E0]">
                    {activeHeroJob.ticket_number}
                  </span>
                </div>

                <div>
                  <h2 className="font-heading text-[44px] font-bold leading-none tracking-[-0.03em] tabular-nums text-white sm:text-[56px]">
                    {heroEtaHeadline}
                  </h2>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#C9D3E0]">
                    {heroStatusLine}
                  </p>
                </div>

                {/* Four-segment progress line */}
                <div className="grid grid-cols-4 gap-1.5 pt-1" aria-label="Job progress">
                  {[1, 2, 3, 4].map((seg) => (
                    <span
                      key={seg}
                      className={`h-1.5 rounded-full ${
                        seg <= getCustomerHeroSegments(activeHeroJob.status)
                          ? "bg-[#F5B301]"
                          : "bg-white/20"
                      }`}
                    />
                  ))}
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => openRequestDetail(activeHeroJob)}
                    className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90"
                  >
                    <MapPin className="h-4 w-4" />
                    Watch on map
                  </button>
                  <a
                    href={telHref}
                    aria-label="Call FlowGuard"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/12 text-white transition duration-150 hover:bg-white/20 active:opacity-80"
                  >
                    <Phone className="h-5 w-5" />
                  </a>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs font-medium text-[#F5B301]">
                  {isMorning ? `Barka da safiya, ${firstName}` : `Hello, ${firstName}`}
                </p>
                <div>
                  <h2 className="font-heading text-3xl font-bold tracking-[-0.025em] text-white sm:text-4xl">
                    Need a plumber in Kano?
                  </h2>
                  <p className="mt-2 text-sm text-[#C9D3E0]">
                    Get an upfront itemised quote before any work starts.
                  </p>
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={openNewRequest}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90 sm:w-auto"
                  >
                    <Plus className="h-4 w-4" />
                    Request a plumber
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Pending quote or payment attention row — flat, no nested cards */}
          {(pendingQuotations.length > 0 || awaitingPaymentRequests.length > 0) && (
            <section className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0]">
              {pendingQuotations.slice(0, 1).map((q) => {
                const req = myRequests.find((r) => r.ticket_number === q.ticket_number);
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => req && openRequestDetail(req)}
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 py-3 text-left transition active:opacity-80"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#14213D]">Approve quote</p>
                      <p className="truncate text-xs text-[#6B6557]">
                        {q.ticket_number} · By {q.plumber_name}
                      </p>
                    </div>
                    <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-[#14213D]">
                      {formatNGN(q.total_amount)}
                    </span>
                  </button>
                );
              })}
              {awaitingPaymentRequests.slice(0, 1).map((req) => (
                <button
                  key={req.id}
                  type="button"
                  onClick={() => openRequestDetail(req)}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 py-3 text-left transition active:opacity-80"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#14213D]">Upload payment receipt</p>
                    <p className="truncate text-xs text-[#6B6557]">
                      {req.ticket_number} · {req.address_in_kano}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-bold text-[#14213D]">Pay</span>
                </button>
              ))}
            </section>
          )}

          {/* Earlier flat list & Book another row (right column on desktop) */}
          </div>
          <div className="space-y-6 lg:col-span-5">
          {earlierJobs.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-heading text-base font-bold text-[#14213D]">Earlier</h3>
                {earlierJobs.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("requests")}
                    className="min-h-[44px] px-1 text-xs font-semibold text-[#6B6557] hover:text-[#14213D]"
                  >
                    All jobs
                  </button>
                )}
              </div>
              <div className="divide-y divide-[#E7DFD0] border-t border-[#E7DFD0]">
                {earlierJobs.slice(0, 6).map((req) => {
                  const price = getJobPrice(req.ticket_number);
                  const meta = getStatusMeta(req.status);
                  return (
                    <button
                      key={req.id}
                      type="button"
                      onClick={() => openRequestDetail(req)}
                      className="flex min-h-[60px] w-full items-center justify-between gap-3 py-3.5 text-left transition active:opacity-75"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#14213D]">
                          {req.problem_category || req.property_type}
                        </p>
                        <p className="truncate text-xs text-[#6B6557]">
                          {req.address_in_kano} · {meta.label}
                        </p>
                      </div>
                      <span className="shrink-0 font-heading text-sm font-bold tabular-nums text-[#14213D]">
                        {price != null ? formatNGN(price) : "View"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Plain Book another plumber row */}
          <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0]">
            <button
              type="button"
              onClick={openNewRequest}
              className="flex min-h-[52px] w-full items-center justify-between py-3 text-left text-sm font-semibold text-[#14213D] transition active:opacity-75"
            >
              <span className="flex items-center gap-2.5">
                <Plus className="h-4 w-4 text-[#6B6557]" />
                Book another plumber
              </span>
              <ChevronRight className="h-4 w-4 text-[#6B6557]" />
            </button>
            <button
              type="button"
              onClick={() => setZainabOpen(true)}
              className="flex min-h-[52px] w-full items-center justify-between py-3 text-left text-sm font-medium text-[#6B6557] transition hover:text-[#14213D] active:opacity-75"
            >
              <span>Need help? Ask Zainab</span>
              <ChevronRight className="h-4 w-4 text-[#6B6557]" />
            </button>
          </div>
          </div>
        </div>
      )}

      {activeTab === "requests" && (
        <div className="mx-auto max-w-2xl space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-heading text-2xl font-bold tracking-tight text-[#14213D]">
              Jobs
            </h2>
            <button
              type="button"
              onClick={openNewRequest}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[14px] bg-[#F5B301] px-4 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90"
            >
              <Plus className="h-4 w-4" />
              New
            </button>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="border-y border-[#E7DFD0] py-12 text-center">
              <p className="font-heading text-lg font-bold text-[#14213D]">No jobs yet</p>
              <p className="mt-1 text-sm text-[#6B6557]">
                Book a reviewed plumber in Kano with upfront quotation approval.
              </p>
              <button
                type="button"
                onClick={openNewRequest}
                className="mt-4 inline-flex min-h-[48px] items-center gap-2 rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A]"
              >
                <Plus className="h-4 w-4" />
                Request a plumber
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#E7DFD0] border-y border-[#E7DFD0]">
              {filteredRequests.map((req) => {
                const badge = getStatusMeta(req.status);
                const hasSignal = hasRequestSignal(req);
                const price = getJobPrice(req.ticket_number);
                const area = (req.address_in_kano || "Kano").split(",")[0]?.trim() || "Kano";
                const shortArea = area.length > 26 ? `${area.slice(0, 24).trim()}…` : area;
                const d = new Date(req.created_at);
                const shortDate = Number.isNaN(d.getTime())
                  ? ""
                  : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
                return (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => openRequestDetail(req)}
                    className="flex min-h-[72px] w-full items-center justify-between gap-3 py-4 text-left transition active:opacity-75"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {hasSignal && (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-[#F5B301]"
                            aria-hidden="true"
                          />
                        )}
                        <p className="truncate text-[15px] font-semibold text-[#14213D]">
                          {req.problem_category || req.property_type}
                        </p>
                      </div>
                      <p className="mt-1 truncate text-xs text-[#6B6557]">
                        {shortArea}
                        {shortDate ? ` · ${shortDate}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        {price != null && (
                          <p className="font-heading text-sm font-bold tabular-nums text-[#0B1F3A]">
                            {formatNGN(price)}
                          </p>
                        )}
                        <span className="inline-block rounded-full bg-[#0B1F3A]/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-[#14213D]">
                          {badge.label}
                        </span>
                      </div>
                      <ChevronRight className="h-4 w-4 text-[#6B6557]/70" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === "messages" && (
        <WhatsAppChatWorkspace
          actorRole="customer"
          actorId={currentCustomer.id}
          actorName={currentCustomer.full_name}
          requests={myRequests}
          initialMessages={myMessages}
          plumberAvatars={plumberAvatars}
          initialTicket={activeChatTicket || null}
          initialMessageId={activeChatMessageId}
          navigationKey={chatNavKey}
          onTargetChange={(ticket, messageId) => {
            setActiveChatTicket(ticket || "");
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
          emptyTitle="No service conversations yet"
          emptyDescription="Messages with FlowGuard Plumbing dispatch and your assigned plumber appear here."
          onTicketRead={(ticket) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.ticket_number === ticket && m.sender_role !== "customer"
                  ? { ...m, read_by: Array.from(new Set([...(m.read_by || []), "customer"])) }
                  : m
              )
            );
          }}
        />
      )}

      {activeTab === "profile" && (
        <div className="mx-auto max-w-2xl space-y-6">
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
                    Payments &amp; receipts
                  </p>
                  <p className="text-xs text-[#6B6557]">
                    {myPayments.length} record{myPayments.length === 1 ? "" : "s"} · Tap to view &amp; print
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-heading text-base font-bold tabular-nums text-[#0B1F3A]">
                  {formatNGN(
                    myPayments
                      .filter(
                        (p) =>
                          p.verification_status === "verified" ||
                          (p.verification_status as string) === "confirmed"
                      )
                      .reduce((sum, p) => sum + Number(p.total_payment || 0), 0)
                  )}
                </span>
                <ChevronRight className="h-4 w-4 text-[#6B6557]" />
              </div>
            </button>
          </div>

          <ProfileManager
            role="customer"
            initialData={{
              id: currentCustomer.id,
              fullName: currentCustomer.full_name,
              phone: currentCustomer.phone,
              email: currentCustomer.email || "",
              avatarUrl: currentCustomer.avatar_url || null,
              cityLga: currentCustomer.city_lga || currentCustomer.address_in_kano || "",
              address: currentCustomer.address_in_kano || "",
              state: currentCustomer.state || "Kano",
              roleLabel: "Customer Account",
            }}
          />

          <form
            onSubmit={handleSubmitComplaint}
            className="space-y-4 border-t border-[#E7DFD0] pt-6"
          >
            <div className="flex items-center gap-2">
              <MessageSquareWarning className="h-4 w-4 text-[#F5B301]" />
              <h3 className="font-heading text-base font-bold text-[#14213D]">
                Feedback or complaint
              </h3>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ClassicSelect
                value={feedbackCategory}
                onChange={(val) =>
                  setFeedbackCategory(val as "feedback" | "complaint")
                }
                options={[
                  { value: "feedback", label: "Service feedback" },
                  { value: "complaint", label: "Report a complaint" },
                ]}
              />
              <ClassicSelect
                value={feedbackTicket}
                onChange={setFeedbackTicket}
                options={[
                  { value: "", label: "General (no specific ticket)" },
                  ...myRequests.map((r) => ({
                    value: r.ticket_number,
                    label: r.ticket_number,
                  })),
                ]}
              />
            </div>
            <textarea
              rows={3}
              required
              value={feedbackMessage}
              onChange={(e) => setFeedbackMessage(e.target.value)}
              placeholder="Tell us what went well or what needs attention..."
              className="w-full rounded-[14px] border border-[#E7DFD0] bg-white p-3.5 text-base text-[#14213D]"
            />
            <button
              type="submit"
              disabled={busyCustomerAction === "feedback"}
              className="min-h-[48px] w-full rounded-[14px] bg-[#F5B301] px-5 text-sm font-bold text-[#0B1F3A] transition duration-150 active:opacity-90 disabled:opacity-60 sm:w-auto"
            >
              {busyCustomerAction === "feedback" ? "Sending..." : "Send to support"}
            </button>
            {feedbackSubmitMsg && (
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{feedbackSubmitMsg}</span>
              </div>
            )}
          </form>
        </div>
      )}

      <PaymentHistoryDrawer
        open={showPaymentsDrawer}
        onClose={() => setShowPaymentsDrawer(false)}
        role="customer"
        actorName={currentCustomer.full_name}
        payments={myPayments}
        totalAmount={myPayments
          .filter(
            (p) =>
              p.verification_status === "verified" ||
              (p.verification_status as string) === "confirmed"
          )
          .reduce((sum, p) => sum + Number(p.total_payment || 0), 0)}
      />

      <CustomerRequestDrawer
        selectedRequest={selectedRequest}
        assignedPlumberAvatar={
          selectedRequest && plumberAvatars
            ? (selectedRequest.assigned_plumber_id &&
                plumberAvatars[selectedRequest.assigned_plumber_id]) ||
              (selectedRequest.assigned_technician &&
                plumberAvatars[selectedRequest.assigned_technician.trim().toLowerCase()]) ||
              undefined
            : undefined
        }
        assignedPlumberLocation={
          selectedRequest && plumberLocations
            ? (selectedRequest.assigned_plumber_id &&
                plumberLocations[selectedRequest.assigned_plumber_id]) ||
              (selectedRequest.assigned_technician &&
                plumberLocations[selectedRequest.assigned_technician.trim().toLowerCase()]) ||
              undefined
            : undefined
        }
        quotations={quotations}
        payments={payments}
        bankDetails={bankDetails}
        isPending={isPending}
        onClose={() => setSelectedRequest(null)}
        onOpenChat={openChatForTicket}
        onQuoteDecision={handleQuoteDecision}
        onRequestAgain={(req) => {
          setSelectedRequest(null);
          setNewCategory(req.problem_category || "Pipework & Leaks");
          setNewAddress(req.address_in_kano || "");
          setNewDescription("");
          setShowNewRequestModal(true);
        }}
        onLeaveReview={(req) => {
          setSelectedRequest(null);
          setReviewTarget(req);
          setReviewRating(5);
          setReviewComment("");
        }}
        onUploadPaymentProof={async (ticketNumber, fileName, url) => {
          const reqObj = requests.find((r) => r.ticket_number === ticketNumber);
          const res = await submitPaymentReceiptAction({
            requestId: reqObj?.id || selectedRequest?.id || "",
            ticketNumber,
            fileName,
            url,
          });
          if (res.success) {
            if (res.message) setMessages((prev) => [...prev, res.message!]);
            setActionFeedback(
              `Payment receipt uploaded for ${ticketNumber}. Admin has been notified.`
            );
            broadcastRealtimeEvent("data_sync", {
              entity: "payments",
              ticketNumber,
            });
          } else {
            throw new Error(res.error || "Failed to submit payment receipt.");
          }
        }}
      />

      <CustomerNewRequestModal
        open={showNewRequestModal}
        serviceCategories={serviceCategories}
        newCategory={newCategory}
        setNewCategory={setNewCategory}
        newPriority={newPriority}
        setNewPriority={setNewPriority}
        newAddress={newAddress}
        setNewAddress={setNewAddress}
        newDescription={newDescription}
        setNewDescription={setNewDescription}
        coords={newCoords}
        setCoords={setNewCoords}
        locationSource={newLocationSource}
        setLocationSource={setNewLocationSource}
        isPending={isPending}
        onClose={() => setShowNewRequestModal(false)}
        onSubmit={handleCreateRequest}
      />

      {reviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-[#0B1F3A]">
              Leave a Review — {reviewTarget.ticket_number}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Your review will appear on our site once verified by our team.
            </p>
            <div className="mt-4">
              <label className="mb-1.5 block text-xs font-semibold text-slate-600">
                Rating
              </label>
              <div className="flex gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setReviewRating(star)}
                    className={`rounded-lg border px-2.5 py-2 transition-colors ${
                      star <= reviewRating
                        ? "border-[#F5B301] bg-amber-50 text-[#F5B301]"
                        : "border-slate-200 text-slate-300"
                    }`}
                  >
                    <Star className="h-5 w-5 fill-current" />
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-4">
              <label className="mb-1.5 block text-xs font-semibold text-slate-600">
                Your Experience
              </label>
              <textarea
                rows={4}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Share how the inspection, quotation, and repair went..."
                className="w-full rounded-xl border border-slate-200 p-3 text-sm"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyCustomerAction === "review" || !reviewComment.trim()}
                onClick={async () => {
                  const target = reviewTarget;
                  if (!target || busyCustomerAction === "review") return;
                  setBusyCustomerAction("review");
                  try {
                    const res = await submitCustomerReviewAction({
                      ticketNumber: target.ticket_number,
                      customerName: currentCustomer.full_name,
                      area: target.address_in_kano || undefined,
                      serviceCategory: target.problem_category || undefined,
                      rating: reviewRating,
                      comment: reviewComment,
                    });
                    if (res.success) {
                      setReviewTarget(null);
                      setActionFeedback("Thank you! Your review has been submitted for moderation.");
                    } else {
                      setActionFeedback(res.error || "Could not submit review.");
                    }
                  } finally {
                    setBusyCustomerAction((cur) => (cur === "review" ? null : cur));
                  }
                }}
                className="h-10 rounded-xl bg-[#F5B301] px-4 text-sm font-bold text-[#07152B] disabled:opacity-50"
              >
                {busyCustomerAction === "review" ? "Submitting..." : "Submit Review"}
              </button>
            </div>
          </div>
        </div>
      )}
      <ZainabConciergeWidget
        customerId={currentCustomer.id}
        customerName={currentCustomer.full_name}
        open={zainabOpen}
        onOpenChange={setZainabOpen}
      />
    </PortalShell>
  );
}
