import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  readSessionClaims,
  signCustomerSessionToken,
  signPlumberSessionToken,
} from "../src/lib/customer-session";
import { isRevokedByRows } from "../src/lib/session-revocation";

describe("session claims", () => {
  it("exposes jti, iat and exp and still enforces role", () => {
    const token = signCustomerSessionToken("cust-1");
    const claims = readSessionClaims(token, "customer");
    assert.equal(claims?.id, "cust-1");
    assert.match(claims?.jti ?? "", /^[0-9a-f]{24}$/);
    assert.ok((claims?.iat ?? 0) > 0);
    assert.ok((claims?.exp ?? 0) > Date.now());
    assert.equal(readSessionClaims(token, "plumber"), null);
    assert.equal(readSessionClaims(undefined, "customer"), null);
  });

  it("gives each login a distinct jti", () => {
    const a = readSessionClaims(signPlumberSessionToken("p-1"), "plumber");
    const b = readSessionClaims(signPlumberSessionToken("p-1"), "plumber");
    assert.notEqual(a?.jti, b?.jti);
  });
});

describe("revocation decision", () => {
  const iat = Date.parse("2026-12-04T10:00:00Z");

  it("allows a token when nothing matches", () => {
    assert.equal(isRevokedByRows([], { jti: "abc", iat }), false);
  });

  it("revokes a logged-out token by jti only", () => {
    const rows = [{ kind: "jti" as const, key: "abc", valid_after: "2026-12-04T10:05:00Z" }];
    assert.equal(isRevokedByRows(rows, { jti: "abc", iat }), true);
    assert.equal(isRevokedByRows(rows, { jti: "other", iat }), false);
  });

  it("revokes tokens issued before a subject cutoff but not after it", () => {
    const rows = [
      { kind: "subject" as const, key: "customer:c1", valid_after: "2026-12-04T10:05:00Z" },
    ];
    assert.equal(isRevokedByRows(rows, { jti: "x", iat }), true);
    assert.equal(
      isRevokedByRows(rows, { jti: "y", iat: Date.parse("2026-12-04T10:05:00.010Z") }),
      false
    );
  });

  it("treats legacy tokens without iat as older than any cutoff", () => {
    const rows = [
      { kind: "subject" as const, key: "plumber:p1", valid_after: "2026-12-04T10:05:00Z" },
    ];
    assert.equal(isRevokedByRows(rows, { jti: undefined, iat: undefined }), true);
  });
});
