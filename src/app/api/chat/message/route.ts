import { after, NextResponse } from "next/server";
import { captureActionError } from "@/lib/ai-workforce/incident-monitor";
import { triggerWorkforceOnCustomerTicketMessage } from "@/lib/ai-workforce/auto-triggers";
import {
  getAuthorizedRecipients,
  resolveChatActor,
  verifyTicketAccess,
} from "@/lib/chat-auth";
import { dispatchFcmPush } from "@/lib/fcm-push";
import {
  deleteJobMessageById,
  editJobMessageById,
  mapMessageRow,
  markSingleMessageSeenForActor,
  postJobMessage,
} from "@/lib/marketplace";
import { getServiceSupabase } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/security";

const MAX_MESSAGE_CHARS = 4000;

// The AI support reply runs after the response, so allow it time to finish.
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const ticketNumber =
      typeof body?.ticketNumber === "string" ? body.ticketNumber.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    const preferredRole =
      body?.actorRole === "admin" ||
      body?.actorRole === "customer" ||
      body?.actorRole === "plumber"
        ? body.actorRole
        : undefined;

    const actor = await resolveChatActor(preferredRole);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (message.length > MAX_MESSAGE_CHARS) {
      return NextResponse.json(
        { error: `Messages can be at most ${MAX_MESSAGE_CHARS} characters.` },
        { status: 400 }
      );
    }
    if (!ticketNumber || (!message && !body?.attachment)) {
      return NextResponse.json(
        { error: "ticketNumber and message or attachment are required" },
        { status: 400 }
      );
    }

    // Independent checks run together so the send is not slowed by running them in turn.
    const [rate, ctx] = await Promise.all([
      checkRateLimit("chat_message", 60, 60_000, actor.id),
      verifyTicketAccess(actor, ticketNumber),
    ]);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `You are sending messages too fast. Try again in ${rate.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }
    if (!ctx) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // A retry carries the same client id, so a message that already reached the
    // server (but whose response was lost) is returned instead of sent twice.
    let clientMessageId: string | null =
      typeof body?.clientMessageId === "string" && /^cm-[a-z0-9-]{8,60}$/.test(body.clientMessageId)
        ? body.clientMessageId
        : null;
    if (clientMessageId) {
      const { data: existing } = await getServiceSupabase()
        .from("messages")
        .select("*")
        .eq("id", clientMessageId)
        .maybeSingle();
      if (existing) {
        const mine =
          String(existing.ticket_number) === ctx.ticketNumber &&
          String(existing.sender_role) === actor.role &&
          (!existing.sender_id || String(existing.sender_id) === String(actor.id));
        if (mine) {
          return NextResponse.json({ success: true, message: mapMessageRow(existing), aiReply: null });
        }
        clientMessageId = null; // id taken by someone else: let the server pick one
      }
    }

    const canUseInternal = actor.role === "plumber" || actor.role === "admin";
    let isInternal = canUseInternal ? Boolean(body?.isInternal) : false;
    let replyToId =
      typeof body?.replyToId === "string" && body.replyToId.trim().length > 0
        ? body.replyToId.trim()
        : null;

    if (replyToId) {
      const supabase = getServiceSupabase();
      const { data: parentMsg } = await supabase
        .from("messages")
        .select("id, ticket_number, is_internal")
        .eq("id", replyToId)
        .maybeSingle();

      if (!parentMsg || String(parentMsg.ticket_number) !== ctx.ticketNumber) {
        replyToId = null;
      } else if (parentMsg.is_internal) {
        if (canUseInternal) {
          isInternal = true;
        } else {
          // Customers cannot reply to or reference internal messages
          replyToId = null;
          isInternal = false;
        }
      }
    }

    let recipientRole: "admin" | "customer" | "plumber" =
      body?.recipientRole === "customer" ||
      body?.recipientRole === "plumber" ||
      body?.recipientRole === "admin"
        ? body.recipientRole
        : actor.role === "customer"
          ? ctx.assignedPlumberId
            ? "plumber"
            : "admin"
          : actor.role === "plumber"
            ? "customer"
            : "customer";

    if (isInternal) {
      recipientRole = actor.role === "plumber" ? "admin" : "plumber";
    }

    const recipientId =
      recipientRole === "customer"
        ? ctx.customerId
        : recipientRole === "plumber"
          ? ctx.assignedPlumberId
          : null;

    const authorizedRecipients = getAuthorizedRecipients(ctx, actor.role, isInternal);
    const recipients =
      authorizedRecipients.length > 0
        ? authorizedRecipients
        : [
            {
              recipientId: recipientId || "admin",
              recipientRole,
            },
          ];

    const created = await postJobMessage({
      requestId: ctx.requestId,
      ticketNumber: ctx.ticketNumber,
      senderRole: actor.role,
      senderName: actor.name,
      senderId: actor.id,
      recipientRole,
      recipientId,
      recipients,
      message,
      attachment: body?.attachment,
      isInternal,
      replyToId,
      clientMessageId,
    });

    if (
      !isInternal ||
      recipientRole === "admin" ||
      (recipientRole === "plumber" && Boolean(recipientId))
    ) {
      // Push after the response so the sender sees "sent" immediately.
      const pushTitle = isInternal
        ? `Private • ${actor.name} (${ctx.ticketNumber})`
        : `${actor.name} • ${ctx.ticketNumber}`;
      const pushDestination = `/messages?ticket=${encodeURIComponent(ctx.ticketNumber)}`;
      after(async () => {
        await dispatchFcmPush({
          recipientRole,
          recipientId: recipientId || "admin",
          title: pushTitle,
          body: message || "Sent an attachment",
          destination: pushDestination,
          type: "new_message",
        }).catch(() => {});
      });
    }

    // AI support reply: generated after the response so the sender's tick never waits
    // for it. It reaches the chat through the normal realtime and sync paths.
    if (actor.role === "customer" && !isInternal && message.length > 0) {
      const customerName = actor.name;
      const customerMessage = message;
      const ticket = ctx.ticketNumber;
      const requestId = ctx.requestId;
      const customerId = ctx.customerId;
      after(async () => {
        try {
          const outcome = await triggerWorkforceOnCustomerTicketMessage({
            ticketNumber: ticket,
            customerName,
            customerMessage,
          }).catch(() => ({ action: "skipped" as const }));
          if (outcome.action === "replied") {
            await postJobMessage({
              requestId,
              ticketNumber: ticket,
              senderRole: "admin",
              senderName: "Zainab (Support)",
              senderId: null,
              recipientRole: "customer",
              recipientId: customerId,
              recipients: [
                { recipientId: customerId || "customer", recipientRole: "customer" },
              ],
              message: outcome.replyText,
              isInternal: false,
            });
          }
        } catch {
          // The human team still sees the customer's message.
        }
      });
    }

    const aiReply = null;
    return NextResponse.json({ success: true, message: created, aiReply });
  } catch (err) {
    void captureActionError("/api/chat/message:POST", err, { area: "chat" });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to send message" },
      { status: 500 }
    );
  }
}

/**
 * Fetch ONE message the moment a realtime signal says it exists (instead of reloading the
 * whole thread). With seen=delivered|read it also stamps the receipt for the caller, so the
 * sender's ticks can change straight away.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const messageId = (url.searchParams.get("id") || "").trim();
    const roleParam = url.searchParams.get("role");
    const seen = url.searchParams.get("seen");
    const preferredRole =
      roleParam === "admin" || roleParam === "customer" || roleParam === "plumber"
        ? roleParam
        : undefined;
    if (!messageId) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }

    const actor = await resolveChatActor(preferredRole);
    if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const supabase = getServiceSupabase();
    const { data: row } = await supabase
      .from("messages")
      .select("*")
      .eq("id", messageId)
      .maybeSingle();
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (actor.role === "customer" && row.is_internal) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (Array.isArray(row.deleted_by_ids) && row.deleted_by_ids.includes(actor.id)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const ctx = await verifyTicketAccess(actor, String(row.ticket_number));
    if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const mapped = mapMessageRow(row);
    if (seen === "delivered" || seen === "read") {
      const stamped = await markSingleMessageSeenForActor({
        row,
        actorId: actor.id,
        actorRole: actor.role,
        read: seen === "read",
      });
      mapped.delivered_at = stamped.delivered_at;
      mapped.read_at = stamped.read_at;
      if (seen === "read" && !(mapped.read_by || []).includes(actor.role)) {
        mapped.read_by = [...(mapped.read_by || []), actor.role];
      }
    }
    return NextResponse.json(
      { success: true, message: mapped },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err) {
    void captureActionError("/api/chat/message:GET", err, { area: "chat" });
    return NextResponse.json({ error: "Failed to load message" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const messageId = typeof body?.messageId === "string" ? body.messageId : "";
    const newMessage = typeof body?.message === "string" ? body.message.trim() : "";
    const preferredRole =
      body?.actorRole === "admin" || body?.actorRole === "customer" || body?.actorRole === "plumber"
        ? body.actorRole
        : undefined;

    const actor = await resolveChatActor(preferredRole);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!messageId || !newMessage) {
      return NextResponse.json({ error: "messageId and message are required" }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const { data: msg } = await supabase
      .from("messages")
      .select("ticket_number")
      .eq("id", messageId)
      .maybeSingle();
    if (!msg) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const ctx = await verifyTicketAccess(actor, String(msg.ticket_number));
    if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const updated = await editJobMessageById({
      messageId,
      actorId: actor.id,
      actorRole: actor.role,
      newMessage,
    });

    if (!updated) {
      return NextResponse.json({ error: "Permission denied" }, { status: 403 });
    }

    return NextResponse.json({ success: true, message: updated });
  } catch (err) {
    void captureActionError("/api/chat/message:PATCH", err, { area: "chat" });
    return NextResponse.json({ error: "Failed to edit message" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json();
    const messageId = typeof body?.messageId === "string" ? body.messageId : "";
    const mode = body?.mode === "for_everyone" ? "for_everyone" : "for_me";
    const preferredRole =
      body?.actorRole === "admin" || body?.actorRole === "customer" || body?.actorRole === "plumber"
        ? body.actorRole
        : undefined;

    if (!messageId) {
      return NextResponse.json({ error: "messageId is required" }, { status: 400 });
    }

    const actor = await resolveChatActor(preferredRole);
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = getServiceSupabase();
    const { data: msg } = await supabase
      .from("messages")
      .select("ticket_number, is_internal")
      .eq("id", messageId)
      .maybeSingle();
    if (!msg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (actor.role === "customer" && msg.is_internal) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const ctx = await verifyTicketAccess(actor, String(msg.ticket_number));
    if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const ok = await deleteJobMessageById({
      messageId,
      actorId: actor.id,
      actorRole: actor.role,
      mode,
    });

    if (!ok) {
      return NextResponse.json({ error: "Permission denied or message not found" }, { status: 403 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    void captureActionError("/api/chat/message:DELETE", err, { area: "chat" });
    return NextResponse.json({ error: "Failed to delete message" }, { status: 500 });
  }
}
