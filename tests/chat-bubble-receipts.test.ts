import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { messageChangedForDisplay, receiptForMessage } from "../src/lib/chat-receipts";
import { receiptForMessage as receiptFromConversations } from "../src/lib/conversations";

describe("chat bubble ticks", () => {
  it("an admin or other staff viewing a customer->plumber message never makes it read", () => {
    assert.equal(
      receiptForMessage({
        sender_role: "customer",
        recipient_role: "plumber",
        read_by: ["customer", "admin"],
        delivered_at: "2026-12-09T10:00:00Z",
      }),
      "delivered"
    );
  });

  it("becomes read when the addressed person reads it", () => {
    assert.equal(
      receiptForMessage({
        sender_role: "customer",
        recipient_role: "plumber",
        read_by: ["customer", "plumber"],
      }),
      "read"
    );
    assert.equal(
      receiptForMessage({
        sender_role: "customer",
        recipient_role: "plumber",
        read_at: "2026-12-09T10:01:00Z",
      }),
      "read"
    );
  });

  it("the conversation list and the bubble use the same rule", () => {
    assert.equal(receiptFromConversations, receiptForMessage);
  });
});

describe("chat sync change detection", () => {
  it("notices a delivered tick arriving on its own", () => {
    assert.equal(
      messageChangedForDisplay({ delivered_at: null }, { delivered_at: "2026-12-09T10:00:00Z" }),
      true
    );
  });

  it("notices the server tick changing", () => {
    assert.equal(
      messageChangedForDisplay({ receipt_status: "sent" }, { receipt_status: "delivered" }),
      true
    );
  });

  it("notices edits and ignores identical messages", () => {
    assert.equal(
      messageChangedForDisplay({ edited_at: null }, { edited_at: "2026-12-09T10:00:00Z" }),
      true
    );
    assert.equal(messageChangedForDisplay({ message: "hi" }, { message: "hi" }), false);
  });
});
