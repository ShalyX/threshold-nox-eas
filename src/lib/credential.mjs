/**
 * Encrypt the credential attributes in parallel. Each handle is bound to the
 * deployed Threshold application contract by the Nox gateway proof.
 */
export async function encryptCredential(handleClient, applicationContract, values) {
  const accredited = values.accredited ? 1n : 0n;
  const [jurisdiction, riskScore, accreditedResult] = await Promise.all([
    handleClient.encryptInput(values.jurisdiction, "uint256", applicationContract),
    handleClient.encryptInput(values.riskScore, "uint256", applicationContract),
    handleClient.encryptInput(accredited, "uint256", applicationContract),
  ]);

  return {
    jurisdiction,
    riskScore,
    accredited: accreditedResult,
  };
}

export function buildRegisterArgs(subject, encrypted) {
  return [
    subject,
    encrypted.jurisdiction.handle,
    encrypted.jurisdiction.handleProof,
    encrypted.riskScore.handle,
    encrypted.riskScore.handleProof,
    encrypted.accredited.handle,
    encrypted.accredited.handleProof,
  ];
}

export function decisionLabel(value) {
  return value === true ? "Eligible" : "Not eligible";
}

export function validateConnectedSession({
  operationId,
  currentOperationId,
  expectedAccount,
  currentAccounts,
  chainId,
  expectedChainId,
}) {
  if (operationId !== currentOperationId) throw new Error("Wallet connection was superseded.");
  if (chainId !== expectedChainId) throw new Error("Wallet network changed during connection.");
  if (
    currentAccounts.length !== 1 ||
    currentAccounts[0].toLowerCase() !== expectedAccount.toLowerCase()
  ) throw new Error("Wallet account changed during connection.");
  return true;
}

export async function withExclusiveSubmission(lockManager, name, action) {
  if (!lockManager?.request) {
    throw new Error("This browser cannot safely prevent duplicate submissions across tabs.");
  }
  return lockManager.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error("Another Threshold tab is already submitting for this wallet.");
    return action();
  });
}

export function validateDecisionEvidence(evidence, expected) {
  const sameAddress = (left, right) => (
    typeof left === "string" &&
    typeof right === "string" &&
    left.toLowerCase() === right.toLowerCase()
  );
  const fail = (message) => { throw new Error(`Invalid decision evidence: ${message}`); };
  const { transaction, receipt, event, currentCredentialVersion, decisionRecord } = evidence;
  if (receipt?.status !== "success") fail("transaction reverted");
  if (!sameAddress(receipt?.to, expected.contract) || !sameAddress(transaction?.to, expected.contract)) fail("wrong contract");
  if (!sameAddress(receipt?.from, expected.verifier) || !sameAddress(transaction?.from, expected.verifier)) fail("wrong verifier");
  if (transaction?.functionName !== "evaluate") fail("wrong function");
  if (!sameAddress(transaction?.args?.[0], expected.subject) || transaction?.args?.[1] !== expected.policyId) fail("wrong calldata");
  if (!sameAddress(event?.address, expected.contract)) fail("wrong emitter");
  if (!sameAddress(event?.subject, expected.subject) || !sameAddress(event?.verifier, expected.verifier)) fail("wrong event identity");
  if (event?.policyId !== expected.policyId) fail("wrong event policy");
  if (event?.credentialVersion !== currentCredentialVersion) fail("stale credential version");
  if (!decisionRecord?.[1] || decisionRecord[0]?.toLowerCase() !== event?.decisionHandle?.toLowerCase()) fail("decision readback mismatch");
  return {
    subject: event.subject,
    verifier: event.verifier,
    policyId: event.policyId,
    credentialVersion: event.credentialVersion,
    decisionHandle: event.decisionHandle,
  };
}

export class DecisionTimeoutError extends Error {
  constructor(handle, attempts, cause) {
    super(`Decision ${handle} is still pending after ${attempts} attempts.`, { cause });
    this.name = "DecisionTimeoutError";
    this.handle = handle;
    this.attempts = attempts;
  }
}

const RETRYABLE_DECISION_ERROR_NAMES = new Set([
  "NotYetComputedHandleError",
  "SubgraphOutOfSyncError",
  "TimeoutError",
  "NetworkError",
  "FetchError",
]);

const RETRYABLE_DECISION_MESSAGES = [
  "fetch failed",
  "network error",
  "network request failed",
  "timed out",
  "timeout",
  "temporarily unavailable",
  "socket hang up",
  "econnreset",
  "status: 429",
  "status: 502",
  "status: 503",
  "status: 504",
];

const TERMINAL_DECISION_ERROR_NAMES = new Set([
  "UnknownHandleError",
  "GatewayTrustError",
  "UserRejectedRequestError",
  "AbortError",
]);

function errorChain(error) {
  const chain = [];
  const seen = new Set();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = typeof current === "object" ? current.cause : undefined;
  }
  return chain;
}

export function isRetryableDecisionError(error) {
  const chain = errorChain(error);
  if (chain.some((item) => TERMINAL_DECISION_ERROR_NAMES.has(item?.name))) return false;
  if (chain.some((item) => RETRYABLE_DECISION_ERROR_NAMES.has(item?.name))) return true;
  return chain.some((item) => {
    const message = item instanceof Error ? item.message.toLowerCase() : String(item).toLowerCase();
    return RETRYABLE_DECISION_MESSAGES.some((fragment) => message.includes(fragment));
  });
}

function abortError() {
  const error = new Error("Decision check cancelled.");
  error.name = "AbortError";
  return error;
}

const defaultSleep = (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs));

/**
 * @typedef {Object} DecisionWaitOptions
 * @property {number} [attempts]
 * @property {number} [initialDelayMs]
 * @property {number} [maxDelayMs]
 * @property {number} [backoffFactor]
 * @property {(delayMs: number) => Promise<unknown>} [sleep]
 * @property {AbortSignal} [signal]
 * @property {(progress: {attempt: number, attempts: number, delayMs: number, handle: unknown}) => void} [onAttempt]
 */

/** @param {DecisionWaitOptions} [options] */
export async function waitForDecision(
  decrypt,
  handle,
  options = {},
) {
  const {
    attempts = 6,
    initialDelayMs = 1_000,
    maxDelayMs = 16_000,
    backoffFactor = 2,
    sleep = defaultSleep,
    signal,
    onAttempt,
  } = options;
  let lastError;
  let delayMs = initialDelayMs;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (signal?.aborted) throw abortError();
    onAttempt?.({ attempt, attempts, delayMs, handle });
    try {
      return await decrypt(handle);
    } catch (error) {
      lastError = error;
      if (!isRetryableDecisionError(error)) throw error;
      if (attempt < attempts && delayMs > 0) {
        await sleep(delayMs);
        if (signal?.aborted) throw abortError();
        delayMs = Math.min(maxDelayMs, Math.max(0, delayMs * backoffFactor));
      }
    }
  }

  throw new DecisionTimeoutError(handle, attempts, lastError);
}

export function pendingDecisionKey(applicationContract, account, chainId = 11155111) {
  return `threshold:pending:${chainId}:${applicationContract.toLowerCase()}:${account.toLowerCase()}`;
}

export function pendingIssuanceKey(applicationContract, account, chainId = 11155111) {
  return `threshold:pending-issuance:${chainId}:${applicationContract.toLowerCase()}:${account.toLowerCase()}`;
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const nonzeroHex = (value) => !/^0x0+$/.test(value);

function validRecoveryScope(scope) {
  if (
    !scope ||
    typeof scope !== "object" ||
    typeof scope.contract !== "string" ||
    !ADDRESS.test(scope.contract) ||
    !nonzeroHex(scope.contract) ||
    typeof scope.account !== "string" ||
    !ADDRESS.test(scope.account) ||
    !nonzeroHex(scope.account) ||
    !Number.isSafeInteger(scope.chainId) ||
    scope.chainId <= 0
  ) return undefined;
  return {
    contract: scope.contract,
    account: scope.account,
    chainId: scope.chainId,
  };
}

function validPendingIssuance(pending) {
  if (
    !pending ||
    typeof pending !== "object" ||
    typeof pending.transactionHash !== "string" ||
    !BYTES32.test(pending.transactionHash) ||
    !nonzeroHex(pending.transactionHash) ||
    typeof pending.subject !== "string" ||
    !ADDRESS.test(pending.subject) ||
    !nonzeroHex(pending.subject)
  ) return undefined;
  return { transactionHash: pending.transactionHash, subject: pending.subject };
}

function validPendingDecision(pending) {
  const base = validPendingIssuance(pending);
  if (
    !base ||
    pending.handle !== undefined ||
    typeof pending.policyId !== "string" ||
    !/^[1-9][0-9]*$/.test(pending.policyId)
  ) return undefined;
  return { ...base, policyId: pending.policyId };
}

function savePending(storage, key, pending) {
  try {
    storage.setItem(key, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
}

function loadPending(storage, key, validate) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return undefined;
    return validate(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function savePendingDecision(storage, key, pending) {
  return savePending(storage, key, pending);
}

export function loadPendingDecision(storage, key) {
  return loadPending(storage, key, validPendingDecision);
}

export function savePendingIssuance(storage, key, pending) {
  return savePending(storage, key, pending);
}

export function loadPendingIssuance(storage, key) {
  return loadPending(storage, key, validPendingIssuance);
}

export function pendingOperationFragment(kind, pending, scope) {
  if (kind !== "decision" && kind !== "issuance") throw new Error("Invalid recovery operation kind.");
  const validScope = validRecoveryScope(scope);
  if (!validScope) throw new Error("Invalid recovery operation scope.");
  return `#threshold-recovery=${encodeURIComponent(JSON.stringify({ kind, ...pending, ...validScope }))}`;
}

export function loadPendingOperationFragment(fragment) {
  try {
    const prefix = "#threshold-recovery=";
    if (!fragment.startsWith(prefix)) return undefined;
    const pending = JSON.parse(decodeURIComponent(fragment.slice(prefix.length)));
    const scope = validRecoveryScope(pending);
    if (!scope) return undefined;
    if (pending.kind === "decision") {
      const valid = validPendingDecision(pending);
      return valid ? { kind: "decision", ...valid, ...scope } : undefined;
    }
    if (pending.kind === "issuance") {
      const valid = validPendingIssuance(pending);
      return valid ? { kind: "issuance", ...valid, ...scope } : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function clearPendingDecision(storage, key) {
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// Compatibility for the live V1 evidence script while V2 callers migrate.
export async function waitForPublicDecision(decrypt, handle, options = {}) {
  const { delayMs, ...rest } = options;
  return waitForDecision(decrypt, handle, {
    ...rest,
    initialDelayMs: delayMs ?? rest.initialDelayMs,
    maxDelayMs: delayMs ?? rest.maxDelayMs,
    backoffFactor: delayMs === undefined ? rest.backoffFactor : 1,
  });
}
