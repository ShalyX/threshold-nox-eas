import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRegisterArgs,
  decisionLabel,
  encryptCredential,
  waitForPublicDecision,
} from "../src/lib/credential.mjs";

const contract = "0x1111111111111111111111111111111111111111";
const subject = "0x2222222222222222222222222222222222222222";

test("encryptCredential binds all three values to the application contract", async () => {
  const calls = [];
  const client = {
    async encryptInput(value, solidityType, applicationContract) {
      calls.push({ value, solidityType, applicationContract });
      return { handle: `handle-${value}`, handleProof: `proof-${value}` };
    },
  };

  const encrypted = await encryptCredential(client, contract, {
    jurisdiction: 840n,
    riskScore: 78n,
    accredited: true,
  });

  assert.deepEqual(calls, [
    { value: 840n, solidityType: "uint256", applicationContract: contract },
    { value: 78n, solidityType: "uint256", applicationContract: contract },
    { value: 1n, solidityType: "uint256", applicationContract: contract },
  ]);
  assert.equal(encrypted.riskScore.handle, "handle-78");
});

test("buildRegisterArgs preserves contract ABI order", () => {
  const args = buildRegisterArgs(subject, {
    jurisdiction: { handle: "j", handleProof: "jp" },
    riskScore: { handle: "r", handleProof: "rp" },
    accredited: { handle: "a", handleProof: "ap" },
  });

  assert.deepEqual(args, [subject, "j", "jp", "r", "rp", "a", "ap"]);
});

test("decisionLabel maps only literal true to eligible", () => {
  assert.equal(decisionLabel(true), "Eligible");
  assert.equal(decisionLabel(false), "Not eligible");
  assert.equal(decisionLabel(1n), "Not eligible");
});

test("waitForPublicDecision retries asynchronous Nox results", async () => {
  let attempts = 0;
  const result = await waitForPublicDecision(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("not ready");
      return { value: true, solidityType: "bool", decryptionProof: "0xproof" };
    },
    "0xhandle",
    { attempts: 3, delayMs: 0 },
  );

  assert.equal(attempts, 3);
  assert.equal(result.value, true);
});

test("waitForPublicDecision surfaces the last gateway error", async () => {
  await assert.rejects(
    waitForPublicDecision(
      async () => {
        throw new Error("still computing");
      },
      "0xhandle",
      { attempts: 2, delayMs: 0 },
    ),
    /still computing/,
  );
});
