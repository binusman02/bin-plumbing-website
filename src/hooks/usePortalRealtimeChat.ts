"use client";

import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { ChatPresenceState } from "@/components/chat/ChatAttachment";
import type { JobMessage } from "@/lib/marketplace";
import { broadcastRealtimeEvent, useRealtimeHub } from "@/lib/realtime-hub";

interface UsePortalRealtimeChatOptions {
  role: "customer" | "plumber";
  userId?: string | null;
  isAvailable?: boolean;
  ticketSet: Set<string>;
  activeTicket: string;
  isMessagesTabActive: boolean;
  filterIncomingMessage?: (msg: JobMessage) => boolean;
  setMessages: Dispatch<SetStateAction<JobMessage[]>>;
}

export function usePortalRealtimeChat({
  role,
  userId,
  isAvailable,
  ticketSet,
  activeTicket,
  isMessagesTabActive,
  filterIncomingMessage,
  setMessages,
}: UsePortalRealtimeChatOptions) {
  const [presence, setPresence] = useState<ChatPresenceState>({
    adminOnline: false,
    plumberOnline: false,
    customerOnline: false,
    onlinePlumberIds: [],
    onlineCustomerIds: [],
  });

  const syncTicketMessages = useCallback(
    async (ticket: string) => {
      if (!ticket || !ticketSet.has(ticket)) return;
      try {
        const res = await fetch(
          `/api/chat/presence?ticket=${encodeURIComponent(ticket)}&role=${role}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data.presence) setPresence(data.presence);
        if (Array.isArray(data.messages)) {
          const visible = filterIncomingMessage
            ? (data.messages as JobMessage[]).filter(filterIncomingMessage)
            : (data.messages as JobMessage[]);
          setMessages((prev) => {
            const others = prev.filter((m) => m.ticket_number !== ticket);
            return [...others, ...visible];
          });
        }
      } catch {
        // Ignore transient network errors
      }
    },
    [ticketSet, role, filterIncomingMessage, setMessages]
  );

  // Fast path: fetch only the one new message, stamp it delivered (or read when this
  // person is looking at that chat), and let the sender know straight away.
  const ingestIncoming = (ticket: string, messageId: string) => {
    const looking =
      isMessagesTabActive &&
      activeTicket === ticket &&
      typeof document !== "undefined" &&
      document.visibilityState === "visible";
    fetch(
      `/api/chat/message?id=${encodeURIComponent(messageId)}&role=${role}&seen=${looking ? "read" : "delivered"}`,
      { cache: "no-store" }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error("fetch failed");
        const data = (await res.json()) as { message?: JobMessage };
        const msg = data.message;
        if (!msg || msg.sender_role === role) return;
        if (filterIncomingMessage && !filterIncomingMessage(msg)) return;
        setMessages((prev) =>
          prev.some((m) => m.id === msg.id)
            ? prev.map((m) => (m.id === msg.id ? msg : m))
            : [...prev, msg]
        );
        broadcastRealtimeEvent(looking ? "messages_read" : "messages_delivered", {
          ticketNumber: ticket,
          viewerRole: role,
          messageId: msg.id,
        });
      })
      .catch(() => {
        void syncTicketMessages(ticket);
      });
  };

  useRealtimeHub({
    role,
    userId: userId || undefined,
    isAvailable,
    enabled: Boolean(userId),
    onMessageSignal: ({ ticketNumber, messageId }) => {
      if (!ticketNumber || !ticketSet.has(ticketNumber)) return;
      if (messageId) {
        ingestIncoming(ticketNumber, messageId);
        return;
      }
      syncTicketMessages(ticketNumber);
    },
    onMessage: (msg) => {
      if (!ticketSet.has(msg.ticket_number)) return;
      if (filterIncomingMessage && !filterIncomingMessage(msg)) return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      syncTicketMessages(msg.ticket_number);
    },
    // Ticks come from the server only; a read signal just refreshes the thread.
    onRead: ({ ticketNumber }) => {
      if (ticketNumber && ticketSet.has(ticketNumber)) syncTicketMessages(ticketNumber);
    },
    onPresenceSync: (p) => {
      setPresence((prev) => ({
        ...prev,
        adminOnline: p.adminOnline,
        plumberOnline: p.plumberOnline,
        customerOnline: p.customerOnline,
        onlineAdminIds: p.onlineAdminIds,
        onlinePlumberIds: p.onlinePlumberIds,
        onlineCustomerIds: p.onlineCustomerIds,
      }));
    },
  });

  useEffect(() => {
    if (!userId) return;
    let active = true;
    const sendPresence = () => {
      if (document.visibilityState === "hidden") return;
      fetch("/api/chat/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && data?.presence) setPresence(data.presence);
        })
        .catch(() => {});
    };
    sendPresence();
    const id = window.setInterval(sendPresence, 20000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [role, userId]);

  useEffect(() => {
    if (!userId || !isMessagesTabActive || !activeTicket) return;

    if (typeof document === "undefined" || document.visibilityState === "visible") {
      fetch("/api/chat/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketNumber: activeTicket, viewerRole: role }),
      }).catch(() => {});
      broadcastRealtimeEvent("messages_read", { ticketNumber: activeTicket, viewerRole: role });
    }

    const syncOnce = () => {
      if (document.visibilityState === "hidden") return;
      syncTicketMessages(activeTicket);
    };
    const id = window.setInterval(syncOnce, 8000);
    window.addEventListener("online", syncOnce);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", syncOnce);
    };
  }, [userId, isMessagesTabActive, activeTicket, role, syncTicketMessages]);

  return { presence, setPresence };
}
