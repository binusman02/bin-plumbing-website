import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  claimCodeMatches,
  generateClaimCode,
  hashClaimCode,
  maskEmail,
} from "../src/lib/account-claim";
import { phonesMatch } from "../src/lib/phone-match";
import { claimUnlinkedCustomerRequests } from "../src/lib/marketplace";

const SECRET = "unit-test-secret-1234567890";

describe("guest account claim codes", () => {
  it("makes six digit codes", () => {
    for (let i = 0; i < 50; i++) assert.match(generateClaimCode(), /^\d{6}$/);
  });

  it("accepts the right code and rejects wrong, malformed and other-claim codes", () => {
    const hash = hashClaimCode("clm-1", "123456", SECRET);
    assert.equal(claimCodeMatches(hash, "clm-1", "123456", SECRET), true);
    assert.equal(claimCodeMatches(hash, "clm-1", "654321", SECRET), false);
    assert.equal(claimCodeMatches(hash, "clm-1", "12345", SECRET), false);
    assert.equal(claimCodeMatches(hash, "clm-1", "abcdef", SECRET), false);
    assert.equal(claimCodeMatches(hash, "clm-2", "123456", SECRET), false);
  });

  it("masks the email without revealing it", () => {
    assert.equal(maskEmail("aisha@gmail.com"), "a***@gmail.com");
    assert.equal(maskEmail("nonsense"), "your email");
  });
});

describe("phone matching", () => {
  it("matches the same number in different formats", () => {
    assert.equal(phonesMatch("0806 329 8575", "+234 806 329 8575"), true);
  });

  it("never matches short, empty or merely overlapping numbers", () => {
    assert.equal(phonesMatch("", "08063298575"), false);
    assert.equal(phonesMatch("3298575", "08063298575"), false);
    assert.equal(phonesMatch("08063298575", "08063298576"), false);
  });
});

describe("claiming earlier guest bookings", () => {
  it("links nothing without proof of the email, even with a phone and email supplied", async () => {
    const linked = await claimUnlinkedCustomerRequests({
      customerId: "cust-1",
      email: "victim@example.com",
      phone: "08063298575",
    });
    assert.equal(linked, 0);
  });
});
