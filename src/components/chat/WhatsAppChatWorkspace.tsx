"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Loader2,
  Lock,
  MessageSquare,
  Mic,
  Paperclip,
  Pencil,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import {
  editCommunicationMessageAction,
} from "@/app/actions/marketplace-actions";
import {
  ChatAttachmentBubble,
  type ChatPresenceState,
  MAX_CHAT_FILE_BYTES,
  MessageReceiptTick,
  PendingAttachmentPill,
  uploadChatFile,
} from "@/components/chat/ChatAttachment";
import { Avatar } from "@/components/ui";
import {
  NOTIFICATION_NAV_EVENT,
  type NotificationNavigationRequest,
} from "@/lib/notification-navigation";
import {
  mergePresenceSnapshots,
  resolveThreadPresenceStatus,
} from "@/lib/presence-display";
import { broadcastRealtimeEvent, useRealtimeHub } from "@/lib/realtime-hub";
import { getStatusMeta } from "@/lib/status-styles";
import type { ChatAttachment, JobMessage, ServiceRequestRecord } from "@/lib/marketplace";
import { messageChangedForDisplay, receiptForMessage } from "@/lib/chat-receipts";

interface FailedSend {
  id: string;
  ticket: string;
  text: string;
  file: File | null;
  isInternal: boolean;
  replyId: string | null;
  /** Text shown in the bubble when there is no typed text (voice notes). */
  label?: string;
}

interface WhatsAppChatWorkspaceProps {
  actorRole: "admin" | "customer" | "plumber";
  actorId: string;
  actorName: string;
  requests: ServiceRequestRecord[];
  initialMessages: JobMessage[];
  initialTicket?: string | null;
  initialMessageId?: string | null;
  navigationKey?: string | null;
  emptyTitle?: string;
  emptyDescription?: string;
  onTicketRead?: (ticketNumber: string) => void;
  onTargetChange?: (ticket: string | null, messageId: string | null) => void;
  plumberAvatars?: Record<string, string>;
}

function formatDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((today - target) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatLastSeen(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = formatDayLabel(iso);
  const time = formatTimeShort(iso);
  if (day === "Today") return `Last seen today at ${time}`;
  if (day === "Yesterday") return `Last seen yesterday at ${time}`;
  return `Last seen ${day} at ${time}`;
}

export function WhatsAppChatWorkspace({
  actorRole,
  actorId,
  actorName,
  requests,
  initialMessages,
  initialTicket = null,
  initialMessageId = null,
  navigationKey = null,
  emptyTitle = "No conversations yet",
  emptyDescription = "Messages for your service requests and active jobs will appear here.",
  onTicketRead,
  onTargetChange,
  plumberAvatars,
}: WhatsAppChatWorkspaceProps) {
  const [messages, setMessages] = useState<JobMessage[]>(initialMessages);
  const [selectedTicket, setSelectedTicket] = useState<string | null>(initialTicket);
  const [listSearch, setListSearch] = useState("");
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);

  // Target message deep-linking & highlight states
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{
    ticket: string;
    messageId: string;
    navKey: string;
  } | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [highlightPulseCount, setHighlightPulseCount] = useState(0);
  const [targetLoading, setTargetLoading] = useState(false);
  const [targetStatusBanner, setTargetStatusBanner] = useState<{
    type: "error" | "warning";
    title: string;
    message: string;
  } | null>(null);

  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<JobMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<JobMessage | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<BlobPart[]>([]);
  const voiceTimerRef = useRef<number | null>(null);
  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [visTick, setVisTick] = useState(0);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [visibilityMode, setVisibilityMode] = useState<"public_customer" | "private_plumber">(
    "public_customer"
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [typingInfo, setTypingInfo] = useState<{ ticket: string; name: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const emptyPresence: ChatPresenceState = {
    adminOnline: false,
    plumberOnline: false,
    customerOnline: false,
    onlineAdminIds: [],
    onlinePlumberIds: [],
    onlineCustomerIds: [],
    lastSeenMap: {},
  };
  const rtPresenceRef = useRef<ChatPresenceState>({ ...emptyPresence });
  const serverPresenceRef = useRef<ChatPresenceState>({ ...emptyPresence });
  useEffect(() => {
    const el = draftTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxH = 144;
    const nextH = Math.min(el.scrollHeight, maxH);
    el.style.height = `${Math.max(44, nextH)}px`;
    el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
  }, [draft]);

  const [presence, setPresence] = useState<ChatPresenceState>({ ...emptyPresence });
  const [unseenBelowCount, setUnseenBelowCount] = useState(0);

  const endRef = useRef<HTMLDivElement | null>(null);
  const messagesFeedRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const lastThreadMsgIdRef = useRef<string | null>(null);
  const lastScrolledTicketRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftsRef = useRef<Record<string, string>>({});
  const prevTicketRef = useRef<string | null>(initialTicket);
  const suppressAutoScrollBottomRef = useRef<boolean>(Boolean(initialMessageId));
  const lastHandledNavKeyRef = useRef<string>("");
  const messagesRef = useRef<JobMessage[]>(messages);
  const failedSendsRef = useRef<Record<string, FailedSend>>({});
  const markSendFailed = (id: string, info: FailedSend) => {
    failedSendsRef.current[id] = info;
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, receipt_status: "failed" } : m)));
  };
  const requestsRef = useRef<ServiceRequestRecord[]>(requests);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    requestsRef.current = requests;
  }, [requests]);

  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 0) return initialMessages;
      const byId = new Map(prev.map((m) => [m.id, m]));
      let changed = initialMessages.length !== prev.length;
      for (const m of initialMessages) {
        const existing = byId.get(m.id);
        if (!existing || messageChangedForDisplay(existing, m)) {
          changed = true;
        }
        byId.set(m.id, m);
      }
      if (!changed) return prev;
      return Array.from(byId.values()).sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
    });
  }, [initialMessages]);

  const executeTargetNavigation = useCallback(
    async (
      rawTicket: string | null | undefined,
      rawMessageId: string | null | undefined,
      navKey: string
    ) => {
      const cleanTicket = (rawTicket || "").trim();
      const cleanMsgId = (rawMessageId || "").trim();
      if (!cleanTicket && !cleanMsgId) return;

      // Clear search filters so the target conversation & message are visible
      setListSearch("");
      setUnreadOnly(false);
      setThreadSearchOpen(false);
      setThreadSearch("");
      setTargetStatusBanner(null);

      if (cleanMsgId) {
        suppressAutoScrollBottomRef.current = true;
      }

      const currentRequests = requestsRef.current;
      const currentMessages = messagesRef.current;

      // Immediate local selection & scroll for already-loaded messages on repeated clicks
      if (cleanTicket && cleanMsgId) {
        const localAllowed = currentRequests.some(
          (r) => r.ticket_number === cleanTicket
        );
        const localMsg = currentMessages.find(
          (m) => m.id === cleanMsgId && m.ticket_number === cleanTicket
        );
        if (
          localAllowed &&
          localMsg &&
          !localMsg.deleted_for_everyone &&
          !(
            Array.isArray(localMsg.deleted_by_ids) &&
            localMsg.deleted_by_ids.includes(actorId)
          ) &&
          !(actorRole === "customer" && localMsg.is_internal)
        ) {
          setSelectedTicket(cleanTicket);
          setPendingScrollTarget({
            ticket: cleanTicket,
            messageId: cleanMsgId,
            navKey,
          });
        }
      } else if (cleanTicket && !cleanMsgId) {
        const localAllowed = currentRequests.some(
          (r) => r.ticket_number === cleanTicket
        );
        if (localAllowed) {
          suppressAutoScrollBottomRef.current = false;
          setSelectedTicket(cleanTicket);
        }
      }

      // Server verification & message hydration (handles permissions, older messages, and deleted messages)
      setTargetLoading(true);
      try {
        const qs = new URLSearchParams();
        if (cleanTicket) qs.set("ticket", cleanTicket);
        if (cleanMsgId) qs.set("message", cleanMsgId);
        qs.set("role", actorRole);

        const res = await fetch(`/api/chat/resolve-target?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json().catch(() => null);

        if (
          !res.ok ||
          data?.status === "access_denied" ||
          data?.status === "unauthorized" ||
          data?.status === "not_found"
        ) {
          setPendingScrollTarget(null);
          setHighlightedMessageId(null);
          const isDenied =
            res.status === 403 ||
            res.status === 401 ||
            data?.status === "access_denied" ||
            data?.status === "unauthorized";
          setSelectedTicket(null);
          setTargetStatusBanner({
            type: isDenied ? "error" : "warning",
            title: isDenied ? "Access Denied" : "Destination Unavailable",
            message:
              data?.reason ||
              (isDenied
                ? "Access denied: You do not have permission to view this conversation or message."
                : "The requested conversation or message could not be found."),
          });
          return;
        }

        if (Array.isArray(data?.messages)) {
          const fetched: JobMessage[] = data.messages;
          setMessages((prev) => {
            const byId = new Map<string, JobMessage>();
            for (const m of prev) byId.set(m.id, m);
            for (const m of fetched) {
              byId.set(m.id, m);
              // A retried or slow send can land before its optimistic bubble is replaced.
              if (m.id.startsWith("cm-")) byId.delete(`optimistic-${m.id.slice(3)}`);
            }
            return Array.from(byId.values()).sort((a, b) =>
              a.created_at.localeCompare(b.created_at)
            );
          });
        }

        const resolvedTicket = String(data?.ticketNumber || cleanTicket);
        if (resolvedTicket) {
          setSelectedTicket(resolvedTicket);
        }

        if (data?.status === "message_deleted") {
          suppressAutoScrollBottomRef.current = true;
          setPendingScrollTarget(null);
          setHighlightedMessageId(null);
          setTargetStatusBanner({
            type: "warning",
            title: "Original Message Unavailable",
            message:
              data?.reason ||
              "The specific message from this notification has been deleted and is no longer available.",
          });
          return;
        }

        if (data?.messageId) {
          suppressAutoScrollBottomRef.current = true;
          setPendingScrollTarget({
            ticket: resolvedTicket,
            messageId: String(data.messageId),
            navKey,
          });
        } else {
          suppressAutoScrollBottomRef.current = false;
        }
      } catch {
        // Ignore transient network errors if local fast-path already resolved
      } finally {
        setTargetLoading(false);
      }
    },
    [actorRole, actorId]
  );

  // Trigger target navigation when initialTicket / initialMessageId / navigationKey props change
  useEffect(() => {
    if (!initialTicket && !initialMessageId) return;
    const effectiveKey =
      navigationKey || `prop-${initialTicket || ""}-${initialMessageId || ""}`;
    if (lastHandledNavKeyRef.current === effectiveKey) return;
    lastHandledNavKeyRef.current = effectiveKey;
    executeTargetNavigation(initialTicket, initialMessageId, effectiveKey);
  }, [initialTicket, initialMessageId, navigationKey, executeTargetNavigation]);

  // Listen for explicit notification click events even when URL and props are unchanged
  useEffect(() => {
    const handleNavEvent = (ev: Event) => {
      const custom = ev as CustomEvent<NotificationNavigationRequest>;
      const detail = custom.detail;
      if (!detail) return;
      if (!detail.ticket && !detail.messageId) return;
      if (lastHandledNavKeyRef.current === detail.navKey) return;
      lastHandledNavKeyRef.current = detail.navKey;
      onTargetChange?.(detail.ticket, detail.messageId);
      executeTargetNavigation(detail.ticket, detail.messageId, detail.navKey);
    };

    window.addEventListener(NOTIFICATION_NAV_EVENT, handleNavEvent);
    return () => {
      window.removeEventListener(NOTIFICATION_NAV_EVENT, handleNavEvent);
    };
  }, [executeTargetNavigation, onTargetChange]);

  // Preserve per-conversation drafts when switching threads
  useEffect(() => {
    const prev = prevTicketRef.current;
    if (prev && prev !== selectedTicket) {
      draftsRef.current[prev] = draft;
    }
    if (selectedTicket && prev !== selectedTicket) {
      setDraft(draftsRef.current[selectedTicket] || "");
      setEditingMsg(null);
      setEditDraft("");
      setReplyTo(null);
      setSendError(null);
    }
    prevTicketRef.current = selectedTicket;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTicket]);

  const syncInFlightRef = useRef<string | null>(null);
  const lastSyncAtRef = useRef<Record<string, number>>({});
  const syncTicketMessages = useCallback(
    async (ticket: string, force = false) => {
      if (syncInFlightRef.current === ticket) return;
      const now = Date.now();
      if (!force && now - (lastSyncAtRef.current[ticket] || 0) < 5000) return;
      syncInFlightRef.current = ticket;
      lastSyncAtRef.current[ticket] = now;
      try {
        const res = await fetch(
          `/api/chat/presence?ticket=${encodeURIComponent(ticket)}&role=${actorRole}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data?.presence) {
          serverPresenceRef.current = data.presence;
          setPresence(mergePresenceSnapshots(rtPresenceRef.current, serverPresenceRef.current));
        }
        if (Array.isArray(data?.messages)) {
          const fetched: JobMessage[] = data.messages;
          setMessages((prev) => {
            const byId = new Map<string, JobMessage>();
            for (const m of prev) {
              // Keep in-flight optimistic messages so UI never flickers while sending
              if (m.id.startsWith("optimistic-")) {
                byId.set(m.id, m);
              } else {
                byId.set(m.id, m);
              }
            }
            for (const m of fetched) byId.set(m.id, m);
            return Array.from(byId.values()).sort((a, b) =>
              a.created_at.localeCompare(b.created_at)
            );
          });
        }
      } catch {
        // Ignore transient network errors
      } finally {
        if (syncInFlightRef.current === ticket) {
          syncInFlightRef.current = null;
        }
      }
    },
    [actorRole]
  );

  // Presence heartbeat & offline unload signal (independent of selectedTicket)
  useEffect(() => {
    let active = true;
    const pingPresence = () => {
      if (document.visibilityState === "hidden") return;
      fetch("/api/chat/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: actorRole }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data?.presence) {
            serverPresenceRef.current = data.presence;
            setPresence(mergePresenceSnapshots(rtPresenceRef.current, serverPresenceRef.current));
          }
        })
        .catch(() => {});
    };

    pingPresence();
    const timer = setInterval(pingPresence, 25000);

    const handlePageHide = () => {
      const payload = JSON.stringify({ role: actorRole, action: "offline" });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(
          "/api/chat/presence",
          new Blob([payload], { type: "application/json" })
        );
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [actorRole]);

  // Fallback ticket message sync, visibility listener & online reconnect sync
  useEffect(() => {
    if (selectedTicket) {
      void syncTicketMessages(selectedTicket, true);
    }
    const syncTimer = setInterval(() => {
      if (document.visibilityState === "visible" && selectedTicket) {
        void syncTicketMessages(selectedTicket, true);
      }
    }, 20000);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        setVisTick((v) => v + 1);
        if (selectedTicket) void syncTicketMessages(selectedTicket);
      }
    };

    const handleOnline = () => {
      if (selectedTicket) void syncTicketMessages(selectedTicket, true);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);

    return () => {
      clearInterval(syncTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
    };
  }, [selectedTicket, syncTicketMessages]);

  // A new message arrived (signal only). Fetch just that one message, stamp it
  // delivered, and read if the person is looking at the chat, then tell the sender.
  // This is what makes the chat feel instant instead of reloading the whole thread.
  const ingestIncoming = (ticket: string, messageId: string) => {
    if (messagesRef.current.some((m) => m.id === messageId)) return;
    const looking =
      selectedTicket === ticket &&
      typeof document !== "undefined" &&
      document.visibilityState === "visible";
    fetch(
      `/api/chat/message?id=${encodeURIComponent(messageId)}&role=${actorRole}&seen=${looking ? "read" : "delivered"}`,
      { cache: "no-store" }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error("fetch failed");
        const data = (await res.json()) as { message?: JobMessage };
        const msg = data.message;
        if (!msg) throw new Error("no message");
        if (msg.sender_role === actorRole) return;
        setMessages((prev) =>
          prev.some((m) => m.id === msg.id)
            ? prev.map((m) => (m.id === msg.id ? msg : m))
            : [...prev, msg].sort((a, b) => a.created_at.localeCompare(b.created_at))
        );
        broadcastRealtimeEvent(looking ? "messages_read" : "messages_delivered", {
          ticketNumber: ticket,
          viewerRole: actorRole,
          messageId: msg.id,
        });
        if (looking) window.dispatchEvent(new Event("notifications-refresh"));
      })
      .catch(() => {
        void syncTicketMessages(ticket, true);
      });
  };

  // The person a message was SENT TO has received/read it: flip our ticks right away.
  // Only the addressed role counts, never someone else (an admin) opening the chat.
  const applyRecipientReceipt = (
    ticket: string,
    viewerRole: "admin" | "plumber" | "customer",
    status: "delivered" | "read",
    messageId?: string
  ) => {
    const nowIso = new Date().toISOString();
    setMessages((prev) =>
      prev.map((m) => {
        if (m.ticket_number !== ticket || m.sender_role !== actorRole) return m;
        if (m.id.startsWith("optimistic-")) return m;
        if (m.recipient_role !== viewerRole) return m;
        if (messageId && m.id !== messageId) return m;
        if (m.receipt_status === "read" || (status === "delivered" && m.receipt_status === "delivered")) {
          return m;
        }
        return {
          ...m,
          receipt_status: status,
          delivered_at: m.delivered_at || nowIso,
          ...(status === "read" ? { read_at: m.read_at || nowIso } : {}),
        };
      })
    );
  };

  useRealtimeHub({
    role: actorRole,
    userId: actorId,
    onMessageSignal: ({ ticketNumber, messageId }) => {
      if (!ticketNumber) return;
      if (messageId) {
        ingestIncoming(ticketNumber, messageId);
        return;
      }
      syncTicketMessages(ticketNumber, true);
    },
    onMessage: (msg) => {
      if (actorRole === "customer" && msg.is_internal) return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      syncTicketMessages(msg.ticket_number);
    },
    // Ticks are decided ONLY by the server (who the message was sent to, and whether
    // that person really received/opened it). A read/delivered signal just triggers a
    // fresh fetch; it must never flip ticks locally for whoever happened to open the chat.
    onRead: ({ ticketNumber, viewerRole, messageId }) => {
      if (!ticketNumber) return;
      applyRecipientReceipt(ticketNumber, viewerRole, "read", messageId);
      // Confirm with the server only when the signal was not about one message.
      if (!messageId) syncTicketMessages(ticketNumber, true);
    },
    onDelivered: ({ ticketNumber, viewerRole, messageId }) => {
      if (!ticketNumber) return;
      applyRecipientReceipt(ticketNumber, viewerRole, "delivered", messageId);
      if (!messageId) syncTicketMessages(ticketNumber, true);
    },
    onTyping: (data) => {
      if (data.senderRole === actorRole) return;
      if (data.isTyping) {
        setTypingInfo({ ticket: data.ticketNumber, name: data.senderName || data.senderRole });
        setTimeout(() => {
          setTypingInfo((curr) => (curr?.ticket === data.ticketNumber ? null : curr));
        }, 3000);
      } else {
        setTypingInfo((curr) => (curr?.ticket === data.ticketNumber ? null : curr));
      }
    },
    onMessageDeleted: ({ messageId, mode }) => {
      if (mode === "for_everyone") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, deleted_for_everyone: true, message: "This message was deleted", attachment: undefined }
              : m
          )
        );
      }
    },
    onPresenceSync: (p) => {
      rtPresenceRef.current = {
        adminOnline: p.adminOnline,
        plumberOnline: p.plumberOnline,
        customerOnline: p.customerOnline,
        onlineAdminIds: p.onlineAdminIds,
        onlinePlumberIds: p.onlinePlumberIds,
        onlineCustomerIds: p.onlineCustomerIds,
      };
      setPresence(mergePresenceSnapshots(rtPresenceRef.current, serverPresenceRef.current));
    },
  });

  // Visible messages (excluding deleted_for_me and customer internal notes)
  const visibleMessages = useMemo(
    () =>
      messages.filter((m) => {
        if (actorRole === "customer" && m.is_internal) return false;
        if (Array.isArray(m.deleted_by_ids) && m.deleted_by_ids.includes(actorId)) return false;
        return true;
      }),
    [messages, actorRole, actorId]
  );

  // Build conversations list sorted by latest message / request updated_at
  const threads = useMemo(() => {
    const map = new Map<
      string,
      {
        ticket: string;
        req?: ServiceRequestRecord;
        title: string;
        subtitle: string;
        lastMessage?: JobMessage;
        unreadCount: number;
        lastActivity: string;
        isOnline: boolean;
        statusText: string;
        avatarUrl?: string;
      }
    >();

    for (const req of requests) {
      const title =
        actorRole === "admin"
          ? req.customer_name || req.ticket_number
          : actorRole === "plumber"
            ? req.customer_name || req.problem_category || req.ticket_number
            : req.assigned_technician || req.problem_category || "FlowGuard";

      const subtitle =
        actorRole === "admin"
          ? `${req.ticket_number} • ${req.problem_category}${req.assigned_technician ? ` • ${req.assigned_technician}` : ""}`
          : `${req.ticket_number} • ${req.city_lga || req.address_in_kano}`;

      const pres = resolveThreadPresenceStatus({
        actorRole,
        assignedPlumberId: req.assigned_plumber_id,
        customerId: req.customer_id,
        presence,
      });

      const avatarUrl =
        actorRole !== "plumber" && plumberAvatars
          ? (req.assigned_plumber_id && plumberAvatars[req.assigned_plumber_id]) ||
            (req.assigned_technician &&
              plumberAvatars[req.assigned_technician.trim().toLowerCase()]) ||
            undefined
          : undefined;

      map.set(req.ticket_number, {
        ticket: req.ticket_number,
        req,
        title,
        subtitle,
        unreadCount: 0,
        lastActivity: req.updated_at || req.created_at,
        isOnline: pres.isOnline,
        statusText: pres.statusText,
        avatarUrl,
      });
    }

    for (const m of visibleMessages) {
      const fallbackPres = resolveThreadPresenceStatus({
        actorRole,
        presence,
      });
      const existing = map.get(m.ticket_number) || {
        ticket: m.ticket_number,
        title: m.ticket_number,
        subtitle: m.sender_name,
        unreadCount: 0,
        lastActivity: m.created_at,
        isOnline: fallbackPres.isOnline,
        statusText: fallbackPres.statusText,
      };

      const isUnread =
        m.sender_role !== actorRole &&
        !(Array.isArray(m.read_by) && m.read_by.includes(actorRole));

      if (isUnread) existing.unreadCount += 1;
      if (!existing.lastMessage || m.created_at >= existing.lastMessage.created_at) {
        existing.lastMessage = m;
        if (m.created_at > existing.lastActivity) existing.lastActivity = m.created_at;
      }
      map.set(m.ticket_number, existing);
    }

    const q = listSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((t) => {
        if (unreadOnly && t.unreadCount === 0) return false;
        if (!q) return true;
        return (
          t.ticket.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.subtitle.toLowerCase().includes(q) ||
          (t.lastMessage?.message || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
  }, [requests, visibleMessages, actorRole, presence, listSearch, unreadOnly, plumberAvatars]);

  const activeThread = useMemo(
    () => threads.find((t) => t.ticket === selectedTicket) || null,
    [threads, selectedTicket]
  );

  const threadMessages = useMemo(() => {
    if (!selectedTicket) return [];
    const q = threadSearch.trim().toLowerCase();
    return visibleMessages
      .filter((m) => m.ticket_number === selectedTicket)
      .filter((m) => (!q ? true : m.message.toLowerCase().includes(q) || m.sender_name.toLowerCase().includes(q)))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [visibleMessages, selectedTicket, threadSearch]);

  // Track first unread incoming message in active thread for unread divider
  const firstUnreadId = useMemo(() => {
    const first = threadMessages.find(
      (m) =>
        m.sender_role !== actorRole &&
        !(Array.isArray(m.read_by) && m.read_by.includes(actorRole))
    );
    return first?.id || null;
  }, [threadMessages, actorRole]);

  // Mark active thread messages & linked message notifications as read ONLY when page is visible
  const lastReadSyncedTicketRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedTicket) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    const hasUnread = visibleMessages.some((m) => {
      if (m.ticket_number !== selectedTicket || m.sender_role === actorRole) return false;
      const inReadBy = Array.isArray(m.read_by) && m.read_by.includes(actorRole);
      return !inReadBy;
    });
    const isNewlyOpenedTicket = lastReadSyncedTicketRef.current !== selectedTicket;
    if (!hasUnread && !isNewlyOpenedTicket) return;
    lastReadSyncedTicketRef.current = selectedTicket;

    fetch("/api/chat/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticketNumber: selectedTicket, viewerRole: actorRole }),
    })
      .then((res) => {
        if (!res.ok) return;
        broadcastRealtimeEvent("messages_read", {
          ticketNumber: selectedTicket,
          viewerRole: actorRole,
        });
        broadcastRealtimeEvent("notification_sync", { recipientRole: actorRole });
        setMessages((prev) =>
          prev.map((m) =>
            m.ticket_number === selectedTicket && m.sender_role !== actorRole
              ? {
                  ...m,
                  read_at: m.read_at || new Date().toISOString(),
                  read_by: Array.from(new Set([...(m.read_by || []), actorRole])),
                  ...(actorRole === "admin" ? { admin_read: true } : {}),
                }
              : m
          )
        );
        onTicketRead?.(selectedTicket);
        window.dispatchEvent(new Event("admin-signals-refresh"));
        window.dispatchEvent(new Event("notifications-refresh"));
      })
      .catch(() => {});
  }, [selectedTicket, visibleMessages, actorRole, onTicketRead, visTick]);

  // Coordinate scrolling & highlighting with actual DOM rendering of the target message
  useEffect(() => {
    if (!pendingScrollTarget) return;
    if (selectedTicket !== pendingScrollTarget.ticket) return;

    const targetId = pendingScrollTarget.messageId;
    const existsInThread = threadMessages.some((m) => m.id === targetId);
    if (!existsInThread) return;

    let cancelled = false;
    let observer: MutationObserver | null = null;

    const scrollAndHighlight = (el: HTMLElement) => {
      if (cancelled) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMessageId(targetId);
      setHighlightPulseCount((c) => c + 1);
      setPendingScrollTarget(null);

      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId((curr) => (curr === targetId ? null : curr));
      }, 4500);
    };

    const escapeAttr = (val: string) =>
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(val)
        : val.replace(/["\\]/g, "\\$&");

    const tryLocateElement = (): boolean => {
      const container = messagesFeedRef.current || document;
      const el = container.querySelector<HTMLElement>(
        `[data-message-id="${escapeAttr(targetId)}"]`
      );
      if (el) {
        requestAnimationFrame(() => scrollAndHighlight(el));
        return true;
      }
      return false;
    };

    if (!tryLocateElement() && messagesFeedRef.current) {
      observer = new MutationObserver(() => {
        if (tryLocateElement() && observer) {
          observer.disconnect();
          observer = null;
        }
      });
      observer.observe(messagesFeedRef.current, {
        childList: true,
        subtree: true,
      });
    }

    return () => {
      cancelled = true;
      if (observer) observer.disconnect();
    };
  }, [pendingScrollTarget, selectedTicket, threadMessages]);

  useEffect(() => {
    if (
      suppressAutoScrollBottomRef.current ||
      pendingScrollTarget ||
      highlightedMessageId
    ) {
      return;
    }
    if (!selectedTicket) {
      lastScrolledTicketRef.current = null;
      lastThreadMsgIdRef.current = null;
      return;
    }

    const latestMsg = threadMessages.length > 0 ? threadMessages[threadMessages.length - 1] : null;
    const latestId = latestMsg?.id || null;
    const ticketChanged = lastScrolledTicketRef.current !== selectedTicket;

    if (ticketChanged) {
      lastScrolledTicketRef.current = selectedTicket;
      lastThreadMsgIdRef.current = latestId;
      isNearBottomRef.current = true;
      setUnseenBelowCount(0);
      requestAnimationFrame(() => {
        endRef.current?.scrollIntoView({ behavior: "auto" });
      });
      return;
    }

    if (latestId && latestId !== lastThreadMsgIdRef.current) {
      lastThreadMsgIdRef.current = latestId;
      const isMine = latestMsg?.sender_role === actorRole;
      if (isMine || isNearBottomRef.current) {
        setUnseenBelowCount(0);
        requestAnimationFrame(() => {
          endRef.current?.scrollIntoView({ behavior: "smooth" });
        });
      } else {
        setUnseenBelowCount((c) => c + 1);
      }
    }
  }, [
    threadMessages,
    selectedTicket,
    actorRole,
    pendingScrollTarget,
    highlightedMessageId,
  ]);

  const handleSelectThread = (ticket: string) => {
    suppressAutoScrollBottomRef.current = false;
    setPendingScrollTarget(null);
    setHighlightedMessageId(null);
    setTargetStatusBanner(null);
    setSelectedTicket(ticket);
    onTargetChange?.(ticket, null);
  };

  // Press Escape on desktop to close overlays or exit the currently open chat
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editingMsg) {
        setEditingMsg(null);
        setEditDraft("");
        return;
      }
      if (threadSearchOpen) {
        setThreadSearchOpen(false);
        setThreadSearch("");
        return;
      }
      if (replyTo) {
        setReplyTo(null);
        return;
      }
      if (selectedTicket) {
        setPendingScrollTarget(null);
        setHighlightedMessageId(null);
        setTargetStatusBanner(null);
        setSelectedTicket(null);
        onTargetChange?.(null, null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingMsg, threadSearchOpen, replyTo, selectedTicket, onTargetChange]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!selectedTicket) return;
    broadcastRealtimeEvent("typing", {
      ticketNumber: selectedTicket,
      senderRole: actorRole,
      senderName: actorName,
      isTyping: val.trim().length > 0,
    });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      broadcastRealtimeEvent("typing", {
        ticketNumber: selectedTicket,
        senderRole: actorRole,
        senderName: actorName,
        isTyping: false,
      });
    }, 2000);
  };

  const handleSend = () => {
    void sendMessage();
  };

  const handleRetrySend = (messageId: string) => {
    const info = failedSendsRef.current[messageId];
    if (!info) return;
    void sendMessage(info);
  };

  const handleDiscardFailed = (messageId: string) => {
    delete failedSendsRef.current[messageId];
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  const sendMessage = async (retry?: FailedSend) => {
    const retryTicket = retry?.ticket;
    if (!retryTicket && !selectedTicket) return;
    const text = retry ? retry.text : draft.trim();
    const attachedFile = retry ? retry.file : pendingFile;
    if (!text && !attachedFile) return;

    setSendError(null);
    suppressAutoScrollBottomRef.current = false;
    setHighlightedMessageId(null);

    const targetTicket = (retryTicket || selectedTicket) as string;
    const isInternal = retry
      ? retry.isInternal
      : (actorRole === "admin" || actorRole === "plumber") &&
        (visibilityMode === "private_plumber" || Boolean(replyTo?.is_internal));
    const replyId = retry ? retry.replyId : replyTo?.id || null;

    const optimisticId =
      retry?.id ?? `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimisticMsg: JobMessage = {
      id: optimisticId,
      request_id: activeThread?.req?.id || targetTicket,
      ticket_number: targetTicket,
      sender_role: actorRole,
      sender_name: actorName,
      recipient_role: isInternal
        ? actorRole === "plumber"
          ? "admin"
          : "plumber"
        : actorRole === "customer"
          ? activeThread?.req?.assigned_plumber_id
            ? "plumber"
            : "admin"
          : "customer",
      message: text || retry?.label || (attachedFile ? attachedFile.name : ""),
      is_internal: isInternal,
      reply_to_id: replyId,
      read_by: [actorRole],
      receipt_status: "sending",
      created_at: new Date().toISOString(),
    };

    // Instant zero-delay optimistic render before network call
    if (retry) {
      setMessages((prev) =>
        prev.map((m) => (m.id === optimisticId ? { ...m, receipt_status: "sending" } : m))
      );
    } else {
      setMessages((prev) => [...prev, optimisticMsg]);
      setDraft("");
      draftsRef.current[targetTicket] = "";
      setPendingFile(null);
      setReplyTo(null);
    }
    setUnseenBelowCount(0);
    isNearBottomRef.current = true;
    requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    });

    try {
      let attachment: ChatAttachment | undefined;
      if (attachedFile) {
        setUploading(true);
        attachment = await uploadChatFile(attachedFile, targetTicket, actorRole);
        setUploading(false);
      }

      const response = await fetch("/api/chat/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticketNumber: targetTicket,
          actorRole,
          message: text,
          attachment,
          isInternal,
          replyToId: replyId,
          clientMessageId: optimisticId.replace(/^optimistic-/, "cm-"),
        }),
      });
      const res = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: JobMessage;
        aiReply?: JobMessage | null;
        error?: string;
      } | null;

      if (response.ok && res?.success && res.message) {
        delete failedSendsRef.current[optimisticId];
        const sentMsg = res.message;
        const aiMsg = res.aiReply;
        setMessages((prev) => {
          const alreadyHasReal = prev.some((m) => m.id === sentMsg.id);
          let next = alreadyHasReal
            ? prev.filter((m) => m.id !== optimisticId)
            : prev.map((m) => (m.id === optimisticId ? sentMsg : m));
          if (aiMsg && !next.some((m) => m.id === aiMsg.id)) {
            next = [...next, aiMsg];
          }
          return next;
        });
        // Signal only: the message text is never pushed over the shared public channel.
        broadcastRealtimeEvent("new_message", { ticketNumber: targetTicket, messageId: sentMsg.id });
        broadcastRealtimeEvent("notification_sync", {});
        if (actorRole === "customer" && !isInternal) {
          // The support reply is generated after the send; pick it up when it lands.
          for (const ms of [4000, 10000, 20000]) {
            window.setTimeout(() => void syncTicketMessages(targetTicket, true), ms);
          }
        }
      } else {
        markSendFailed(optimisticId, { id: optimisticId, ticket: targetTicket, text, file: attachedFile, isInternal, replyId });
        setSendError(res?.error || "Could not send message.");
      }
    } catch (err: any) {
      setUploading(false);
      markSendFailed(optimisticId, { id: optimisticId, ticket: targetTicket, text, file: attachedFile, isInternal, replyId });
      setSendError(err?.message || "Failed to send message.");
    }
  };

  const cleanupVoiceStream = useCallback(() => {
    if (voiceTimerRef.current != null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (voiceStreamRef.current) {
      voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      voiceStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  useEffect(() => {
    return () => cleanupVoiceStream();
  }, [cleanupVoiceStream]);

  const startVoiceRecording = async () => {
    if (!selectedTicket || recordingVoice || uploading) return;
    setSendError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setSendError("Voice recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
        "audio/ogg",
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      voiceChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          voiceChunksRef.current.push(ev.data);
        }
      };
      recorder.start(250);
      mediaRecorderRef.current = recorder;
      setVoiceSeconds(0);
      setRecordingVoice(true);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((s) => s + 1);
      }, 1000);
    } catch {
      cleanupVoiceStream();
      setSendError("Microphone permission is required for voice notes.");
    }
  };

  const cancelVoiceRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      try {
        rec.stop();
      } catch {}
    }
    voiceChunksRef.current = [];
    setRecordingVoice(false);
    setVoiceSeconds(0);
    cleanupVoiceStream();
  };

  const sendVoiceRecording = () => {
    const rec = mediaRecorderRef.current;
    if (!rec || !selectedTicket) {
      cancelVoiceRecording();
      return;
    }
    const targetTicket = selectedTicket;
    const isInternal =
      actorRole !== "customer" &&
      (visibilityMode === "private_plumber" || Boolean(replyTo?.is_internal));
    const replyId = replyTo?.id || null;

    rec.onstop = async () => {
      const chunks = voiceChunksRef.current;
      const actualMime = rec.mimeType || "audio/webm";
      const ext = actualMime.includes("mp4")
        ? ".m4a"
        : actualMime.includes("ogg")
          ? ".ogg"
          : ".webm";
      const blob = new Blob(chunks, { type: actualMime });
      const durationSec = voiceSeconds;
      voiceChunksRef.current = [];
      setRecordingVoice(false);
      setVoiceSeconds(0);
      cleanupVoiceStream();

      if (blob.size <= 0) {
        setSendError("Voice note was empty. Please try again.");
        return;
      }

      const file = new File([blob], `chat_voice_${Date.now()}${ext}`, {
        type: actualMime.split(";")[0],
      });

      const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const optimisticVoice: JobMessage = {
        id: optimisticId,
        request_id: activeThread?.req?.id || targetTicket,
        ticket_number: targetTicket,
        sender_role: actorRole,
        sender_name: actorName,
        recipient_role: isInternal
          ? actorRole === "plumber"
            ? "admin"
            : "plumber"
          : actorRole === "customer"
            ? activeThread?.req?.assigned_plumber_id
              ? "plumber"
              : "admin"
            : "customer",
        message: `Voice Note (${durationSec}s)`,
        is_internal: isInternal,
        reply_to_id: replyId,
        read_by: [actorRole],
        receipt_status: "sending",
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticVoice]);
      setReplyTo(null);
      requestAnimationFrame(() => {
        endRef.current?.scrollIntoView({ behavior: "smooth" });
      });

      try {
        setUploading(true);
        const attachment = await uploadChatFile(file, targetTicket, actorRole);
        setUploading(false);
        const response = await fetch("/api/chat/message", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ticketNumber: targetTicket,
            actorRole,
            message: "",
            attachment,
            isInternal,
            replyToId: replyId,
            clientMessageId: optimisticId.replace(/^optimistic-/, "cm-"),
          }),
        });
        const res = (await response.json().catch(() => null)) as {
          success?: boolean;
          message?: JobMessage;
          error?: string;
        } | null;
        if (response.ok && res?.success && res.message) {
          const sentMsg = res.message;
          setMessages((prev) =>
            prev.some((m) => m.id === sentMsg.id)
              ? prev.filter((m) => m.id !== optimisticId)
              : prev.map((m) => (m.id === optimisticId ? sentMsg : m))
          );
          broadcastRealtimeEvent("new_message", { ticketNumber: targetTicket, messageId: sentMsg.id });
          broadcastRealtimeEvent("notification_sync", {});
        } else {
          markSendFailed(optimisticId, { id: optimisticId, ticket: targetTicket, text: "", file, isInternal, replyId, label: `Voice Note (${durationSec}s)` });
          setSendError(res?.error || "Could not send voice note.");
        }
      } catch (err: any) {
        setUploading(false);
        markSendFailed(optimisticId, { id: optimisticId, ticket: targetTicket, text: "", file, isInternal, replyId, label: `Voice Note (${durationSec}s)` });
        setSendError(err?.message || "Failed to upload voice note.");
      }
    };

    try {
      rec.stop();
    } catch {
      cancelVoiceRecording();
    }
  };

  const handleSaveEdit = () => {
    if (!editingMsg || !editDraft.trim()) return;
    const target = editingMsg;
    const nextText = editDraft.trim();
    setSendError(null);
    startTransition(async () => {
      const res = await editCommunicationMessageAction({
        messageId: target.id,
        actorRole,
        newMessage: nextText,
      });
      if (res.success && res.message) {
        setMessages((prev) => prev.map((m) => (m.id === target.id ? res.message! : m)));
        setEditingMsg(null);
        setEditDraft("");
        broadcastRealtimeEvent("new_message", { ticketNumber: target.ticket_number });
      } else {
        setSendError(res.error || "Could not edit message.");
      }
    });
  };

  const handleDeleteMessage = async (msg: JobMessage, mode: "for_me" | "for_everyone") => {
    const res = await fetch("/api/chat/message", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: msg.id, mode, actorRole }),
    });
    if (res.ok) {
      if (mode === "for_me") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id ? { ...m, deleted_by_ids: [...(m.deleted_by_ids || []), actorId] } : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? { ...m, deleted_for_everyone: true, message: "This message was deleted", attachment: undefined }
              : m
          )
        );
        broadcastRealtimeEvent("message_deleted", { messageId: msg.id, mode: "for_everyone" });
      }
    }
  };

  const mobileThreadOpen = Boolean(selectedTicket || targetStatusBanner);

  return (
    <div
      className={
        mobileThreadOpen
          ? "fixed inset-0 z-50 flex h-[100dvh] w-full max-w-full flex-col overflow-hidden bg-[#FBF7F0] md:static md:z-auto md:h-[calc(100dvh-6.5rem)] md:min-h-[560px]"
          : "flex h-[calc(100dvh-8.5rem)] min-h-[480px] w-full max-w-full flex-col overflow-hidden bg-[#FBF7F0] md:h-[calc(100dvh-6.5rem)] md:min-h-[560px]"
      }
    >
      {/* CONVERSATION LIST (standalone full-width view when no chat is open) */}
      <aside
        className={`flex h-full w-full flex-col bg-[#FBF7F0] ${
          mobileThreadOpen ? "hidden" : "flex"
        }`}
      >
        <div className="border-b border-[#E7DFD0] px-1 pb-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-xl font-bold tracking-[-0.02em] text-[#0B1F3A]">
              Chats
            </h2>
            <button
              type="button"
              onClick={() => setUnreadOnly((v) => !v)}
              className={`min-h-[36px] rounded-full px-3.5 text-xs font-semibold transition ${
                unreadOnly
                  ? "bg-[#0B1F3A] text-white"
                  : "border border-[#E7DFD0] bg-transparent text-[#6B6557] hover:text-[#0B1F3A]"
              }`}
            >
              Unread
            </button>
          </div>
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6557]" />
            <input
              type="search"
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              placeholder="Search..."
              className="min-h-[44px] w-full rounded-full border border-[#E7DFD0] bg-white pl-10 pr-4 text-base text-[#14213D] placeholder:text-[#6B6557]/70 focus:border-[#0B1F3A] focus:outline-none md:text-sm"
            />
          </div>
        </div>

        <div className="flex-1 divide-y divide-[#E7DFD0] overflow-y-auto">
          {threads.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <MessageSquare className="h-8 w-8 text-[#6B6557]/40" />
              <p className="mt-2 font-heading text-base font-bold text-[#0B1F3A]">
                {emptyTitle}
              </p>
            </div>
          ) : (
            threads.map((t) => {
              return (
                <button
                  key={t.ticket}
                  type="button"
                  onClick={() => handleSelectThread(t.ticket)}
                  className="flex min-h-[72px] w-full items-center gap-3.5 px-1 py-3.5 text-left transition-colors hover:bg-[#0B1F3A]/[0.02]"
                >
                  <div className="relative shrink-0">
                    <Avatar name={t.title} src={t.avatarUrl} size="md" />
                    {t.isOnline && (
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#FBF7F0] bg-emerald-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[15px] font-semibold text-[#14213D]">
                        {t.title}
                      </p>
                      <span className="shrink-0 text-xs text-[#6B6557]">
                        {formatTimeShort(t.lastActivity)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <p className="truncate text-xs text-[#6B6557]">
                        {t.lastMessage
                          ? t.lastMessage.deleted_for_everyone
                            ? "Deleted"
                            : t.lastMessage.message || "Attachment"
                          : "Tap to chat"}
                      </p>
                      {t.unreadCount > 0 && (
                        <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#F5B301] px-1.5 text-[11px] font-bold text-[#0B1F3A]">
                          {t.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* ACTIVE CONVERSATION (standalone full-width view when a chat is open) */}
      <section
        className={`h-full min-w-0 w-full max-w-full flex-1 flex-col overflow-hidden bg-[#FBF7F0] ${
          mobileThreadOpen ? "flex" : "hidden"
        }`}
      >
        {!activeThread ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            {targetStatusBanner ? (
              <div
                role="alert"
                data-testid="chat-target-status-banner"
                className={`max-w-md rounded-2xl border p-6 text-left shadow-sm ${
                  targetStatusBanner.type === "error"
                    ? "border-rose-200 bg-rose-50 text-rose-950"
                    : "border-amber-200 bg-amber-50 text-amber-950"
                }`}
              >
                <div className="flex items-start gap-3">
                  {targetStatusBanner.type === "error" ? (
                    <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-rose-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" />
                  )}
                  <div className="flex-1">
                    <h3 className="text-base font-bold">
                      {targetStatusBanner.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed opacity-90">
                      {targetStatusBanner.message}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetStatusBanner(null);
                        onTargetChange?.(null, null);
                      }}
                      className="mt-4 inline-flex h-9 items-center justify-center rounded-lg bg-[#0B1F3A] px-3.5 text-xs font-semibold text-white hover:bg-[#132f57]"
                    >
                      Back to Conversations
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0B1F3A]/10 text-[#0B1F3A]">
                  <MessageSquare className="h-7 w-7" />
                </div>
                <h3 className="mt-4 text-base font-bold text-[#0B1F3A]">Select a conversation</h3>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  Choose a service request thread on the left to view messages, delivery receipts, and attachments.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <header className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#0B1F3A] px-3.5 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] text-white md:border-[#E7DFD0] md:bg-[#FBF7F0] md:px-5 md:py-3.5 md:pt-3.5 md:text-[#0B1F3A]">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTicket(null);
                    setTargetStatusBanner(null);
                    onTargetChange?.(null, null);
                  }}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/10 md:text-[#0B1F3A] md:hover:bg-[#0B1F3A]/8"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <Avatar name={activeThread.title} src={activeThread.avatarUrl} size="sm" />
                <div className="min-w-0">
                  <p className="truncate font-heading text-[15px] font-bold tracking-[-0.02em] text-white md:text-[#0B1F3A]">
                    {activeThread.title}
                  </p>
                  <p className="truncate text-xs text-white/70 md:text-[#6B6557]">
                    {typingInfo?.ticket === activeThread.ticket ? (
                      <span className="font-semibold text-[#F5B301] md:text-emerald-700">
                        Typing...
                      </span>
                    ) : activeThread.isOnline ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300 md:text-emerald-700">
                        <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 md:bg-emerald-500" />
                        <span>Online</span>
                      </span>
                    ) : (
                      "Offline"
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setThreadSearchOpen((v) => !v);
                  setThreadSearch("");
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10 md:border md:border-[#E7DFD0] md:bg-white md:text-[#0B1F3A] md:hover:bg-[#0B1F3A]/5"
                aria-label="Search in conversation"
              >
                <Search className="h-4 w-4" />
              </button>
            </header>

            {targetStatusBanner && (
              <div
                role="alert"
                data-testid="chat-target-status-banner"
                className={`flex items-start justify-between gap-3 border-b px-4 py-2.5 text-xs ${
                  targetStatusBanner.type === "error"
                    ? "border-rose-200 bg-rose-50 text-rose-900"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                <div className="flex items-start gap-2">
                  {targetStatusBanner.type === "error" ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  )}
                  <div>
                    <span className="font-bold">{targetStatusBanner.title}: </span>
                    <span>{targetStatusBanner.message}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTargetStatusBanner(null)}
                  className="rounded p-0.5 opacity-70 hover:opacity-100"
                  aria-label="Dismiss notice"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {targetLoading && (
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-[11px] font-medium text-slate-600">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0B1F3A]" />
                <span>Locating message...</span>
              </div>
            )}

            {threadSearchOpen && (
              <div className="border-b border-slate-200 bg-white px-4 py-2">
                <input
                  type="search"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder="Search messages in this thread..."
                  className="h-8 w-full rounded-lg border border-slate-200 px-3 text-xs focus:border-[#0B1F3A] focus:outline-none"
                />
              </div>
            )}

            {/* Messages Feed */}
            <div className="relative flex-1 overflow-hidden bg-[#F6F0E4] bg-[radial-gradient(#E2D7C3_0.8px,transparent_0.8px)] [background-size:18px_18px]">
              <div
                ref={messagesFeedRef}
                onScroll={() => {
                  const el = messagesFeedRef.current;
                  if (!el) return;
                  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
                  isNearBottomRef.current = nearBottom;
                  if (nearBottom && unseenBelowCount > 0) {
                    setUnseenBelowCount(0);
                  }
                }}
                className="mx-auto h-full max-w-3xl overflow-y-auto px-3.5 py-4 sm:px-5"
              >
              {threadMessages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#0B1F3A] shadow-sm">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <p className="mt-3 font-heading text-base font-bold tracking-[-0.02em] text-[#0B1F3A]">
                    Say hello
                  </p>
                </div>
              ) : (
                threadMessages.map((msg, idx) => {
                  const isMine = msg.sender_role === actorRole;
                  const prevMsg = idx > 0 ? threadMessages[idx - 1] : null;
                  const dayLabel = formatDayLabel(msg.created_at);
                  const prevDayLabel = prevMsg ? formatDayLabel(prevMsg.created_at) : "";
                  const showDay = dayLabel !== prevDayLabel;
                  const sameSenderAsPrev =
                    Boolean(prevMsg) &&
                    !showDay &&
                    prevMsg!.sender_role === msg.sender_role &&
                    prevMsg!.sender_name === msg.sender_name &&
                    Boolean(prevMsg!.is_internal) === Boolean(msg.is_internal);
                  const quoted = msg.reply_to_id
                    ? visibleMessages.find((m) => m.id === msg.reply_to_id)
                    : null;

                  // The server computes ticks from the addressed person's receipts. When it
                  // gave none, fall back to the same rule (never "someone opened the chat").
                  const tick =
                    msg.receipt_status ??
                    receiptForMessage(msg as unknown as Record<string, unknown>) ??
                    "sent";
                  const isHighlighted = highlightedMessageId === msg.id;

                  return (
                    <div
                      key={msg.id}
                      id={`chat-msg-${msg.id}`}
                      data-message-id={msg.id}
                      data-highlighted={isHighlighted ? "true" : "false"}
                      data-highlight-pulse={isHighlighted ? String(highlightPulseCount) : undefined}
                      className={`scroll-mt-20 ${sameSenderAsPrev ? "mt-1" : "mt-3.5"}`}
                    >
                      {showDay && (
                        <div className="my-3 flex justify-center">
                          <span className="rounded-full bg-[#E7DFD0]/85 px-3 py-1 text-[11px] font-medium text-[#6B6557]">
                            {dayLabel}
                          </span>
                        </div>
                      )}
                      {firstUnreadId === msg.id && (
                        <div className="my-3 flex items-center gap-2">
                          <span className="h-px flex-1 bg-[#F5B301]/50" />
                          <span className="rounded-full bg-[#F5B301]/25 px-3 py-0.5 text-[11px] font-semibold text-[#0B1F3A]">
                            New
                          </span>
                          <span className="h-px flex-1 bg-[#F5B301]/50" />
                        </div>
                      )}
                      <div className={`group flex items-end gap-1.5 ${isMine ? "justify-end" : "justify-start"}`}>
                        {/* Floating action pills on left for outgoing */}
                        {isMine && !msg.deleted_for_everyone && (
                          <div className="mb-1 hidden items-center gap-0.5 rounded-full border border-[#E7DFD0] bg-white/95 px-1.5 py-0.5 text-[#6B6557] opacity-0 shadow-xs transition group-hover:opacity-100 sm:flex">
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(msg);
                                if (msg.is_internal && (actorRole === "admin" || actorRole === "plumber")) {
                                  setVisibilityMode("private_plumber");
                                }
                              }}
                              title="Reply"
                              className="rounded-full p-1 hover:bg-[#0B1F3A]/8 hover:text-[#0B1F3A]"
                            >
                              <Reply className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(msg.message || "");
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1500);
                              }}
                              title="Copy"
                              className="rounded-full p-1 hover:bg-[#0B1F3A]/8 hover:text-[#0B1F3A]"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            {msg.message && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsg(msg);
                                  setEditDraft(msg.message);
                                  setReplyTo(null);
                                }}
                                title="Edit"
                                className="rounded-full p-1 hover:bg-[#0B1F3A]/8 hover:text-[#0B1F3A]"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteMessage(msg, "for_everyone")
                              }
                              title="Delete"
                              className="rounded-full p-1 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}

                        <div
                          className={`relative max-w-[82%] px-3.5 py-2 text-[14.5px] leading-[1.45] transition-all duration-200 sm:max-w-[70%] ${
                            msg.is_internal
                              ? "rounded-[20px] rounded-bl-[6px] border border-[#F5B301]/50 bg-[#FFF8E1] text-[#14213D] shadow-[0_1px_2px_rgba(11,31,58,0.06)]"
                              : isMine
                                ? "rounded-[20px] rounded-br-[6px] bg-[#0B1F3A] text-white shadow-[0_1px_3px_rgba(11,31,58,0.18)]"
                                : "rounded-[20px] rounded-bl-[6px] bg-white text-[#14213D] shadow-[0_1px_2px_rgba(11,31,58,0.08)]"
                          } ${
                            isHighlighted
                              ? "ring-2 ring-[#F5B301] ring-offset-2 ring-offset-[#F6F0E4]"
                              : ""
                          }`}
                        >
                          {((!isMine && !sameSenderAsPrev) || msg.is_internal) && (
                            <div className="mb-0.5 flex items-center gap-1.5 text-[11px]">
                              <span
                                className={`font-semibold ${
                                  msg.is_internal
                                    ? "text-[#8A6200]"
                                    : "text-[#0B1F3A]"
                                }`}
                              >
                                {msg.sender_name}
                              </span>
                              {msg.is_internal && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#F5B301]/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#0B1F3A]">
                                  <Lock className="h-2.5 w-2.5" /> Private
                                </span>
                              )}
                            </div>
                          )}

                          {quoted && (
                            <div
                              className={`mb-1.5 rounded-[12px] border-l-2 px-2.5 py-1.5 text-xs ${
                                isMine
                                  ? "border-[#F5B301] bg-white/10 text-white/85"
                                  : "border-[#0B1F3A] bg-[#FBF7F0] text-[#6B6557]"
                              }`}
                            >
                              <p className="font-semibold">{quoted.sender_name}</p>
                              <p className="truncate opacity-85">{quoted.message || "Attachment"}</p>
                            </div>
                          )}

                          {msg.deleted_for_everyone ? (
                            <p className="italic opacity-65">{msg.message}</p>
                          ) : (
                            <>
                              {msg.message && <p className="whitespace-pre-wrap break-words">{msg.message}</p>}
                              {msg.attachment && (
                                <div className="mt-1.5">
                                  <ChatAttachmentBubble attachment={msg.attachment} isDark={isMine} />
                                </div>
                              )}
                            </>
                          )}

                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                              isMine && !msg.is_internal ? "text-white/65" : "text-[#6B6557]"
                            }`}
                          >
                            {copiedId === msg.id && <span className="mr-1 text-emerald-400">Copied</span>}
                            {msg.edited_at && !msg.deleted_for_everyone && (
                              <span className="mr-1 italic opacity-80">Edited</span>
                            )}
                            <span>{formatTimeShort(msg.created_at)}</span>
                            {isMine && msg.receipt_status === "failed" && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleRetrySend(msg.id)}
                                  className="ml-1 font-semibold text-red-300 underline underline-offset-2"
                                >
                                  Not sent. Retry
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDiscardFailed(msg.id)}
                                  aria-label="Discard unsent message"
                                  className="ml-1 opacity-70"
                                >
                                  Delete
                                </button>
                              </>
                            )}
                            {isMine && !msg.deleted_for_everyone && (
                              <MessageReceiptTick status={tick} light />
                            )}
                          </div>
                        </div>

                        {/* Floating action pills on right for incoming */}
                        {!isMine && !msg.deleted_for_everyone && (
                          <div className="mb-1 hidden items-center gap-0.5 rounded-full border border-[#E7DFD0] bg-white/95 px-1.5 py-0.5 text-[#6B6557] opacity-0 shadow-xs transition group-hover:opacity-100 sm:flex">
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(msg);
                                if (msg.is_internal && (actorRole === "admin" || actorRole === "plumber")) {
                                  setVisibilityMode("private_plumber");
                                }
                              }}
                              title="Reply"
                              className="rounded-full p-1 hover:bg-[#0B1F3A]/8 hover:text-[#0B1F3A]"
                            >
                              <Reply className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(msg.message || "");
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1500);
                              }}
                              title="Copy"
                              className="rounded-full p-1 hover:bg-[#0B1F3A]/8 hover:text-[#0B1F3A]"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteMessage(
                                  msg,
                                  actorRole === "admin" ? "for_everyone" : "for_me"
                                )
                              }
                              title="Delete"
                              className="rounded-full p-1 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
              </div>
              {unseenBelowCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    isNearBottomRef.current = true;
                    setUnseenBelowCount(0);
                    endRef.current?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className="absolute bottom-3 right-4 z-10 inline-flex items-center gap-1.5 rounded-full bg-[#0B1F3A] px-3.5 py-1.5 text-xs font-semibold text-white shadow-md"
                >
                  ↓ {unseenBelowCount} new
                </button>
              )}
            </div>

            {/* Composer */}
            <div className="border-t border-[#E7DFD0] bg-[#FBF7F0] px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] md:px-5 md:py-3">
              {sendError && (
                <p className="mb-2 rounded-[12px] bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700">
                  {sendError}
                </p>
              )}
              {editingMsg && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-[14px] border-l-4 border-[#0B1F3A] bg-white px-3 py-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[#0B1F3A]">Edit</p>
                    <input
                      type="text"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSaveEdit();
                        } else if (e.key === "Escape") {
                          setEditingMsg(null);
                          setEditDraft("");
                        }
                      }}
                      className="mt-1 h-9 w-full rounded-[10px] border border-[#E7DFD0] bg-[#FBF7F0] px-2.5 text-sm text-[#14213D] focus:border-[#0B1F3A] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    disabled={isPending || !editDraft.trim()}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0B1F3A] text-white disabled:opacity-40"
                    aria-label="Save edit"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg(null);
                      setEditDraft("");
                    }}
                    aria-label="Cancel edit"
                  >
                    <X className="h-4 w-4 text-[#6B6557]" />
                  </button>
                </div>
              )}
              {replyTo && (
                <div className="mb-2 flex items-center justify-between rounded-[14px] border-l-4 border-[#F5B301] bg-white px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0B1F3A]">{replyTo.sender_name}</p>
                    <p className="truncate text-[#6B6557]">{replyTo.message || "Attachment"}</p>
                  </div>
                  <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
                    <X className="h-4 w-4 text-[#6B6557]" />
                  </button>
                </div>
              )}
              {pendingFile && (
                <div className="mb-2">
                  <PendingAttachmentPill file={pendingFile} onRemove={() => setPendingFile(null)} />
                </div>
              )}

              {(actorRole === "admin" || actorRole === "plumber") && (
                <div className="mb-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(replyTo?.is_internal)}
                    onClick={() => setVisibilityMode("public_customer")}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                      visibilityMode === "public_customer" && !replyTo?.is_internal
                        ? "bg-[#0B1F3A] text-white"
                        : "border border-[#E7DFD0] bg-white text-[#6B6557]"
                    }`}
                  >
                    Public
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibilityMode("private_plumber")}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold ${
                      visibilityMode === "private_plumber" || replyTo?.is_internal
                        ? "bg-[#F5B301] text-[#0B1F3A]"
                        : "border border-[#E7DFD0] bg-white text-[#6B6557]"
                    }`}
                  >
                    <Lock className="h-3 w-3" /> Private
                  </button>
                </div>
              )}

              {recordingVoice ? (
                <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2">
                  <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
                  <span className="flex-1 text-xs font-bold text-red-700 tabular-nums">
                    Recording voice note… {Math.floor(voiceSeconds / 60)}:
                    {String(voiceSeconds % 60).padStart(2, "0")}
                  </span>
                  <button
                    type="button"
                    onClick={cancelVoiceRecording}
                    className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-red-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                    aria-label="Cancel voice note"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Cancel
                  </button>
                  <button
                    type="button"
                    onClick={sendVoiceRecording}
                    className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-lg bg-[#0B1F3A] px-3 text-xs font-bold text-white hover:bg-[#0B1F3A]/90"
                    aria-label="Send voice note"
                  >
                    <Send className="h-3.5 w-3.5" /> Send
                  </button>
                </div>
              ) : (
                <div className="flex items-end gap-1.5 sm:gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        if (f.size > MAX_CHAT_FILE_BYTES) {
                          setSendError("File size must not exceed 20 MB.");
                        } else {
                          setPendingFile(f);
                        }
                      }
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={startVoiceRecording}
                    disabled={isPending || uploading}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#0B1F3A] hover:bg-[#0B1F3A]/5 disabled:opacity-40"
                    aria-label="Record voice note"
                    title="Record voice note"
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E7DFD0] bg-white text-[#6B6557] hover:text-[#0B1F3A]"
                    aria-label="Attach file"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>
                  <textarea
                    ref={draftTextareaRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder="Message..."
                    className="max-h-36 min-h-[44px] min-w-0 flex-1 resize-none overflow-hidden rounded-[22px] border border-[#E7DFD0] bg-white px-4 py-2.5 text-base leading-snug text-[#14213D] placeholder:text-[#6B6557]/70 focus:border-[#0B1F3A] focus:outline-none md:text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={uploading || (!draft.trim() && !pendingFile)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#F5B301] text-sm font-bold text-[#0B1F3A] active:scale-[0.96] transition-transform duration-150 disabled:opacity-40 sm:w-auto sm:px-5"
                    aria-label="Send message"
                  >
                    {uploading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
