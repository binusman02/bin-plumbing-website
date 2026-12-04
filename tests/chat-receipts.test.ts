import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { receiptForMessage } from "../src/lib/conversations";

describe("WhatsApp-style ticks: only the intended recipient changes them", () => {
  it("is null when there is no message", () => {
    assert.equal(receiptForMessage(null), null);
  });

  it("stays 'sent' while nobody has received it (online presence must not matter)", () => {
    assert.equal(
      receiptForMessage({ sender_role: "plumber", recipient_role: "customer", read_by: ["plumber"] }),
      "sent"
    );
  });

  it("becomes 'delivered' only when delivered_at is stamped", () => {
    assert.equal(
      receiptForMessage({
        sender_role: "plumber",
        recipient_role: "customer",
        read_by: ["plumber"],
        delivered_at: "2026-12-04T06:00:00Z",
      }),
      "delivered"
    );
  });

  it("an admin reading a plumber->customer message does NOT make it 'read'", () => {
    assert.equal(
      receiptForMessage({
        sender_role: "plumber",
        recipient_role: "customer",
        read_by: ["plumber", "admin"],
        delivered_at: null,
        read_at: null,
      }),
      "sent"
    );
  });

  it("is 'read' once the intended recipient has read it", () => {
    assert.equal(
      receiptForMessage({
        sender_role: "plumber",
        recipient_role: "customer",
        read_by: ["plumber", "customer"],
      }),
      "read"
    );
  });
});
