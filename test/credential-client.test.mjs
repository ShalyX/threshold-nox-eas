import assert from "node:assert/strict";
import test from "node:test";
import {
  DecisionTimeoutError,
  buildRegisterArgs,
  clearPendingDecision,
  decisionLabel,
  encryptCredential,
  isRetryableDecisionError,
  loadPendingDecision,
  loadPendingIssuance,
  loadPendingOperationFragment,
  pendingDecisionKey,
  pendingIssuanceKey,
  pendingOperationFragment,
  savePendingDecision,
  savePendingIssuance,
  validateDecisionEvidence,
  validateConnectedSession,
  waitForDecision,
  withExclusiveSubmission,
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

test("waitForDecision applies bounded exponential backoff while computation is pending", async () => {
  let attempts = 0;
  const delays = [];
  const result = await waitForDecision(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        const error = new Error("Handle is not yet computed");
        error.name = "NotYetComputedHandleError";
        throw error;
      }
      return { value: true, solidityType: "bool", decryptionProof: "0xproof" };
    },
    "0xhandle",
    {
      attempts: 3,
      initialDelayMs: 10,
      maxDelayMs: 100,
      sleep: async (delay) => delays.push(delay),
    },
  );

  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);
  assert.equal(result.value, true);
});

test("waitForDecision does not retry terminal authorization failures", async () => {
  let attempts = 0;
  await assert.rejects(
    waitForDecision(
      async () => {
        attempts += 1;
        throw new Error("user is not authorized to decrypt it");
      },
      "0xhandle",
      { attempts: 4, initialDelayMs: 0 },
    ),
    /not authorized/,
  );
  assert.equal(attempts, 1);
});

test("retry classification allows only known transient failures and walks causes", () => {
  assert.equal(isRetryableDecisionError(Object.assign(new Error("pending"), { name: "NotYetComputedHandleError" })), true);
  assert.equal(isRetryableDecisionError(Object.assign(new Error("status: 503"), { name: "HttpRequestError", status: 503 })), true);
  assert.equal(isRetryableDecisionError(new Error('Unexpected response from Handle Gateway (status: 403, data: {"error":"access_denied","message":"Access denied: not publicly decryptable"})')), false);
  assert.equal(isRetryableDecisionError(new Error('Unexpected response from Handle Gateway (status: 403, data: {"error":"access_denied","message":"Access denied: not a viewer"})')), false);
  assert.equal(isRetryableDecisionError(new Error("Unexpected response from Handle Gateway (status: 403, access denied)")), false);
  assert.equal(isRetryableDecisionError(Object.assign(new Error("status: 401 unauthorized"), { name: "HttpRequestError", status: 401 })), false);
  assert.equal(isRetryableDecisionError(Object.assign(new Error("is unknown"), { name: "UnknownHandleError" })), false);
  assert.equal(isRetryableDecisionError(new Error("Unexpected response from Handle Gateway")), false);
  const wrappedRejection = new Error("Failed to sign data access authorization", {
    cause: Object.assign(new Error("User rejected the request"), { name: "UserRejectedRequestError" }),
  });
  assert.equal(isRetryableDecisionError(wrappedRejection), false);
});

test("waitForDecision timeout preserves the handle and last gateway error", async () => {
  const gatewayError = Object.assign(new Error("still computing"), {
    name: "NotYetComputedHandleError",
  });
  await assert.rejects(
    waitForDecision(
      async () => { throw gatewayError; },
      "0xdecision",
      { attempts: 2, initialDelayMs: 0 },
    ),
    (error) => {
      assert(error instanceof DecisionTimeoutError);
      assert.equal(error.handle, "0xdecision");
      assert.equal(error.attempts, 2);
      assert.equal(error.cause, gatewayError);
      return true;
    },
  );
});

test("connection state commits only for the current account, chain, and operation", () => {
  const account = "0x2222222222222222222222222222222222222222";
  assert.equal(validateConnectedSession({
    operationId: 4,
    currentOperationId: 4,
    expectedAccount: account,
    currentAccounts: [account.toUpperCase().replace("0X", "0x")],
    chainId: 11155111,
    expectedChainId: 11155111,
  }), true);
  assert.throws(() => validateConnectedSession({
    operationId: 4,
    currentOperationId: 5,
    expectedAccount: account,
    currentAccounts: [account],
    chainId: 11155111,
    expectedChainId: 11155111,
  }));
  assert.throws(() => validateConnectedSession({
    operationId: 4,
    currentOperationId: 4,
    expectedAccount: account,
    currentAccounts: ["0x3333333333333333333333333333333333333333"],
    chainId: 11155111,
    expectedChainId: 11155111,
  }));
  assert.throws(() => validateConnectedSession({
    operationId: 4,
    currentOperationId: 4,
    expectedAccount: account,
    currentAccounts: [account],
    chainId: 1,
    expectedChainId: 11155111,
  }));
});

test("exclusive submission fails closed and rejects cross-tab contention", async () => {
  let calls = 0;
  const available = {
    request: async (name, options, callback) => {
      assert.equal(name, "threshold:test");
      assert.deepEqual(options, { ifAvailable: true });
      return callback({ name });
    },
  };
  assert.equal(await withExclusiveSubmission(available, "threshold:test", async () => {
    calls += 1;
    return "submitted";
  }), "submitted");
  assert.equal(calls, 1);

  const contended = { request: async (_name, _options, callback) => callback(null) };
  await assert.rejects(
    withExclusiveSubmission(contended, "threshold:test", async () => { calls += 1; }),
    /Another Threshold tab/,
  );
  await assert.rejects(
    withExclusiveSubmission(undefined, "threshold:test", async () => { calls += 1; }),
    /cannot safely prevent duplicate submissions/,
  );
  assert.equal(calls, 1);
});

test("decision evidence binds transaction, event, credential version, and contract readback", () => {
  const verifier = "0x2222222222222222222222222222222222222222";
  const subject = "0x3333333333333333333333333333333333333333";
  const handle = `0x${"a".repeat(64)}`;
  const evidence = {
    transaction: { to: contract, from: verifier, functionName: "evaluate", args: [subject, 1n] },
    receipt: { to: contract, from: verifier, status: "success" },
    event: { address: contract, subject, verifier, policyId: 1n, credentialVersion: 3n, decisionHandle: handle },
    currentCredentialVersion: 3n,
    decisionRecord: [handle, true],
  };
  assert.deepEqual(validateDecisionEvidence(evidence, { contract, verifier, subject, policyId: 1n }), {
    subject,
    verifier,
    policyId: 1n,
    credentialVersion: 3n,
    decisionHandle: handle,
  });

  const mutations = [
    { transaction: { ...evidence.transaction, from: "0x4444444444444444444444444444444444444444" } },
    { transaction: { ...evidence.transaction, args: [subject, 2n] } },
    { event: { ...evidence.event, address: "0x4444444444444444444444444444444444444444" } },
    { event: { ...evidence.event, subject: "0x4444444444444444444444444444444444444444" } },
    { event: { ...evidence.event, credentialVersion: 2n } },
    { currentCredentialVersion: 4n },
    { decisionRecord: [`0x${"b".repeat(64)}`, true] },
    { decisionRecord: [handle, false] },
  ];
  for (const mutation of mutations) {
    assert.throws(() => validateDecisionEvidence({ ...evidence, ...mutation }, { contract, verifier, subject, policyId: 1n }));
  }
});

test("pending decision state survives reload and clears only on success", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const key = pendingDecisionKey(contract, "0x2222222222222222222222222222222222222222", 11155111);
  const pending = {
    subject: "0x3333333333333333333333333333333333333333",
    policyId: "1",
    transactionHash: `0x${"d".repeat(64)}`,
  };

  assert.equal(savePendingDecision(storage, key, pending), true);
  assert.deepEqual(loadPendingDecision(storage, key), pending);
  assert.equal(clearPendingDecision(storage, key), true);
  assert.equal(loadPendingDecision(storage, key), undefined);
});

test("issuance and URL-fragment recovery survive blocked local storage", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const account = "0x2222222222222222222222222222222222222222";
  const issuance = {
    subject: "0x3333333333333333333333333333333333333333",
    transactionHash: `0x${"e".repeat(64)}`,
  };
  const key = pendingIssuanceKey(contract, account, 11155111);
  assert.equal(savePendingIssuance(storage, key, issuance), true);
  assert.deepEqual(loadPendingIssuance(storage, key), issuance);
  const scope = { contract, account, chainId: 11155111 };
  const fragment = pendingOperationFragment("issuance", issuance, scope);
  assert.deepEqual(loadPendingOperationFragment(fragment), { kind: "issuance", ...issuance, ...scope });

  const decision = {
    subject: issuance.subject,
    policyId: "2",
    transactionHash: `0x${"f".repeat(64)}`,
  };
  assert.deepEqual(
    loadPendingOperationFragment(pendingOperationFragment("decision", decision, scope)),
    { kind: "decision", ...decision, ...scope },
  );
  assert.equal(loadPendingOperationFragment("#threshold-recovery=%7Bbad"), undefined);
  assert.throws(() => pendingOperationFragment("decision", decision));
  assert.equal(loadPendingOperationFragment(
    `#threshold-recovery=${encodeURIComponent(JSON.stringify({ kind: "decision", ...decision }))}`,
  ), undefined);
});

test("storage failures are explicit so callers can install durable fallback recovery", () => {
  const storage = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
    removeItem: () => { throw new Error("blocked"); },
  };
  const key = pendingDecisionKey(contract, "0x2222222222222222222222222222222222222222", 11155111);
  assert.equal(savePendingDecision(storage, key, { handle: "0xabc", subject: "0x3333333333333333333333333333333333333333", policyId: "1", publicResult: true, transactionHash: "0xdef" }), false);
  assert.equal(loadPendingDecision(storage, key), undefined);
  assert.equal(clearPendingDecision(storage, key), false);
});

test("malformed pending records are ignored", () => {
  const key = pendingDecisionKey(contract, "0x2222222222222222222222222222222222222222", 11155111);
  const valid = {
    subject: "0x3333333333333333333333333333333333333333",
    policyId: "1",
    transactionHash: `0x${"d".repeat(64)}`,
  };
  const malformed = [
    { handle: "0xabc" },
    { ...valid, handle: `0x${"a".repeat(64)}` },
    { ...valid, subject: "not-an-address" },
    { ...valid, subject: `0x${"0".repeat(40)}` },
    { ...valid, policyId: "0" },
    { ...valid, policyId: "01" },
    { ...valid, transactionHash: "0xdef" },
    { ...valid, transactionHash: `0x${"0".repeat(64)}` },
  ];
  for (const record of malformed) {
    const storage = { getItem: () => JSON.stringify(record) };
    assert.equal(loadPendingDecision(storage, key), undefined);
  }
});
