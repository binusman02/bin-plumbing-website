export type ReceiptTick = "sent" | "delivered" | "read";

/**
 * WhatsApp rule: a tick only changes when the person the message was SENT TO has
 * really received (delivered_at) or opened (read_at / read_by) it. Being "online"
 * or someone else opening the chat must never upgrade the tick.
 *
 * Client-safe (no server imports) so chat bubbles and conversation lists share it.
 */
export function receiptForMessage(
  m: Record<string, unknown> | null
): ReceiptTick | null {
  if (!m) return null;
  const recipient = String(m.recipient_role || "");
  const readBy = Array.isArray(m.read_by) ? (m.read_by as unknown[]).map(String) : [];
  if (m.read_at != null || (recipient && readBy.includes(recipient))) return "read";
  if (m.delivered_at != null) return "delivered";
  return "sent";
}

interface DisplayFields {
  message?: string | null;
  read_at?: string | null;
  delivered_at?: string | null;
  edited_at?: string | null;
  receipt_status?: string | null;
  deleted_for_everyone?: boolean;
}

/** True when a fetched message differs from the one on screen in a way the UI shows. */
export function messageChangedForDisplay(a: DisplayFields, b: DisplayFields): boolean {
  return (
    a.message !== b.message ||
    a.read_at !== b.read_at ||
    a.delivered_at !== b.delivered_at ||
    a.edited_at !== b.edited_at ||
    a.receipt_status !== b.receipt_status ||
    Boolean(a.deleted_for_everyone) !== Boolean(b.deleted_for_everyone)
  );
}
