import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appUrl = new URL("../src/App.tsx", import.meta.url);

async function source() {
  return readFile(appUrl, "utf8");
}

test("verify submits an issuer-defined policy ID instead of arbitrary thresholds", async () => {
  const app = await source();
  assert.match(app, /functionName: "evaluate",\s*args: \[submittedSubject, BigInt\(selectedPolicyId\)\]/);
  assert.match(app, /Policy ID/);
  assert.doesNotMatch(app, /args: \[subject, BigInt\(jurisdiction\), BigInt\(minimumRisk\)\]/);
});

test("pending operations are durably recoverable without another transaction", async () => {
  const app = await source();
  assert.match(app, /savePendingDecision\(\s*localStorage/);
  assert.match(app, /loadPendingDecision\(\s*localStorage/);
  assert.match(app, /savePendingIssuance\(\s*localStorage/);
  assert.match(app, /loadPendingIssuance\(\s*localStorage/);
  assert.match(app, /installRecoveryFragment\("decision", submitted, connected\)/);
  assert.match(app, /installRecoveryFragment\("issuance", submitted, connected\)/);
  assert.match(app, /async function resumeDecision\(/);
  assert.match(app, /async function resumeIssuance\(/);
  assert.match(app, /Check result again/);
  assert.match(app, /Check issuance again/);
  assert.match(app, /if \(pendingDecision \|\| pendingIssuance\) return/);
  assert.match(app, /Boolean\(pendingDecision\) \|\| Boolean\(pendingIssuance\)/);
});

test("recovery derives and binds its handle from the mined contract event", async () => {
  const app = await source();
  assert.match(app, /waitForTransactionReceipt\(\{ hash: pending\.transactionHash \}\)/);
  assert.doesNotMatch(app, /let handle = pending\.handle/);
  assert.match(app, /log\.address\.toLowerCase\(\) !== contractAddress\.toLowerCase\(\)/);
  assert.match(app, /args\.subject\.toLowerCase\(\) !== pending\.subject\.toLowerCase\(\)/);
  assert.match(app, /args\.verifier\.toLowerCase\(\) !== connectedAccount\.toLowerCase\(\)/);
  assert.match(app, /args\.policyId !== BigInt\(pending\.policyId\)/);
});

test("recovery re-reads policy visibility and wallet changes invalidate stale clients", async () => {
  const app = await source();
  assert.match(app, /await readPolicy\(pending\.policyId, operationId\)/);
  assert.match(app, /await assertCurrentSession\(operationId, connected\)/);
  assert.match(app, /withSubmissionLock\(connected/);
  assert.match(app, /Unverified submitted transaction/);
  assert.match(app, /accountsChanged/);
  assert.match(app, /chainChanged/);
  assert.match(app, /useRef\(false\)/);
});

test("decryption method follows the policy visibility", async () => {
  const app = await source();
  assert.match(app, /publicResult\s*\?\s*connected\.handleClient\.publicDecrypt/);
  assert.match(app, /:\s*connected\.handleClient\.decrypt/);
});

test("every write reloads scoped recovery while holding the cross-tab lock", async () => {
  const app = await source();
  const guardedWrites = app.match(/await assertNoStoredSubmission\(operationId, connected\);/g) ?? [];
  assert.equal(guardedWrites.length, 3);
  assert.match(app, /loadPendingIssuance\([\s\S]*pendingIssuanceKey\(contractAddress, connected\.account, sepolia\.id\)/);
  assert.match(app, /loadPendingDecision\([\s\S]*pendingDecisionKey\(contractAddress, connected\.account, sepolia\.id\)/);
});

test("non-idempotent writes reserve durable shared recovery before opening the wallet", async () => {
  const app = await source();
  const reservations = app.match(/reserveSubmission\([^;]+;/g) ?? [];
  assert.equal(reservations.length, 3, "helper plus issuance and evaluation reservations must be present");
  assert.match(app, /reserveSubmission\(issuanceKey, "issuance", submittedSubject\);[\s\S]*walletClient\.writeContract/);
  assert.match(app, /reserveSubmission\(decisionKey, "decision", submittedSubject, selectedPolicyId\);[\s\S]*walletClient\.writeContract/);
  assert.match(app, /savePendingIssuance\(\s*localStorage,\s*issuanceKey/);
  assert.match(app, /savePendingDecision\(\s*localStorage,\s*decisionKey/);
  assert.match(app, /Unresolved write lock/);
  assert.match(app, /onClick=\{clearUnresolvedWrite\}/);
  assert.match(app, /localStorage\.removeItem\(unresolvedWriteKey\);\s*if \(localStorage\.getItem\(unresolvedWriteKey\) !== null\)/);
});
