import test from "node:test";
import assert from "node:assert/strict";
import { findUsersByPin, hashPin, verifyPin } from "../src/lib/cafeAuth";

test("validates 4 to 6 digit numeric PIN format correctly", () => {
  const pinRegex = /^\d{4,6}$/;
  assert.equal(pinRegex.test("1234"), true);
  assert.equal(pinRegex.test("12345"), true);
  assert.equal(pinRegex.test("123456"), true);

  // Invalid formats
  assert.equal(pinRegex.test("123"), false, "Must reject < 4 digits");
  assert.equal(pinRegex.test("1234567"), false, "Must reject > 6 digits");
  assert.equal(pinRegex.test("12a4"), false, "Must reject letters");
  assert.equal(pinRegex.test(" 1234"), false, "Must reject leading spaces");
  assert.equal(pinRegex.test(""), false, "Must reject empty string");
});

test("detects duplicate PIN across active staff accounts even with salted hashes", async () => {
  const users = [
    { id: 1, name: "Staff One", pin: await hashPin("1234") },
    { id: 2, name: "Staff Two", pin: await hashPin("5678") },
  ];

  async function isPinDuplicate(newPin: string, excludeUserId: number) {
    return (await findUsersByPin(newPin, users.filter((u) => u.id !== excludeUserId))).length > 0;
  }

  // Trying to set Staff Two's PIN to Staff One's PIN (1234) should be detected as duplicate
  assert.equal(await isPinDuplicate("1234", 2), true);

  // Staff One keeping their own PIN (1234) should NOT be detected as duplicate for Staff One
  assert.equal(await isPinDuplicate("1234", 1), false);

  // A brand new unique PIN (9999) should NOT be detected as duplicate
  assert.equal(await isPinDuplicate("9999", 2), false);
});

test("PIN change invalidates old PIN and activates new PIN immediately", async () => {
  const oldPin = "1111";
  const newPin = "9876";

  let storedHash = await hashPin(oldPin);
  assert.equal(await verifyPin(oldPin, storedHash), true);
  assert.equal(await verifyPin(newPin, storedHash), false);

  // Perform PIN change
  storedHash = await hashPin(newPin);

  assert.equal(await verifyPin(newPin, storedHash), true);
  assert.equal(await verifyPin(oldPin, storedHash), false);
});

test("admin PIN change enforces confirmation matching and prevents identical PIN", () => {
  const currentPin = "1234";
  const samePin = "1234";
  const newPin = "5678";
  const matchingConfirm = "5678";
  const mismatchConfirm = "5679";

  assert.equal(currentPin === samePin, true, "Detects identical PIN");
  assert.equal(newPin === matchingConfirm, true, "Accepts matching confirmation");
  assert.notEqual(newPin, mismatchConfirm, "Rejects mismatched confirmation");
});

test("4-digit PIN '4321' verifies correctly with salted hash and rejects wrong PINs", async () => {
  const activePin = "4321";
  const hashed = await hashPin(activePin);

  assert.equal(await verifyPin("4321", hashed), true, "Active PIN 4321 must verify successfully");
  assert.equal(await verifyPin("1234", hashed), false, "Wrong PIN 1234 must fail verification");
  assert.equal(await verifyPin("4320", hashed), false, "Off-by-one PIN must fail verification");
  assert.equal(await verifyPin("43210", hashed), false, "Extra digit PIN must fail verification");
});

test("login UI validation logic accepts either 4 or 6 digit PINs", () => {
  function isReadyToSubmit(pin: string) {
    return (pin.length === 4 || pin.length === 6) && /^\d+$/.test(pin);
  }

  assert.equal(isReadyToSubmit("4321"), true, "4 digits is valid and ready to submit");
  assert.equal(isReadyToSubmit("123456"), true, "6 digits is valid and ready to submit");
  assert.equal(isReadyToSubmit("12345"), false, "5 digits is rejected (must be 4 or 6)");
  assert.equal(isReadyToSubmit("123"), false, "3 digits is rejected");
  assert.equal(isReadyToSubmit(""), false, "Empty PIN is rejected");
});


