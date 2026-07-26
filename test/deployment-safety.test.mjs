import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const deployPath = new URL("../scripts/deploy-sepolia.mjs", import.meta.url);
const auditPath = new URL("../scripts/audit-sepolia.mjs", import.meta.url);
const livePath = new URL("../scripts/live-sepolia-e2e.mjs", import.meta.url);

async function source() {
  return readFile(deployPath, "utf8");
}

test("deployment checkpoints the contract before policy setup", async () => {
  const script = await source();
  const deployReceipt = script.indexOf("waitForTransactionReceipt({ hash })");
  const checkpoint = script.indexOf('status: "contract-deployed"');
  const firstPolicyWrite = script.indexOf('functionName: "createPolicy"');
  assert.ok(deployReceipt >= 0, "deployment receipt wait is missing");
  assert.ok(checkpoint > deployReceipt, "contract checkpoint must follow the deployment receipt");
  assert.ok(firstPolicyWrite > checkpoint, "contract checkpoint must precede policy writes");
});

test("deployment has explicit fresh/resume modes and preserves prior evidence", async () => {
  const script = await source();
  assert.match(script, /THRESHOLD_DEPLOY_MODE/);
  assert.match(script, /mode !== "fresh" && mode !== "resume"/);
  assert.match(script, /rename\(evidencePath, archivePath\)/);
  assert.match(script, /mode === "resume"/);
  assert.match(script, /getBytecode/);
});

test("deployment checkpoints every submitted configuration transaction", async () => {
  const script = await source();
  assert.match(script, /async function checkpoint/);
  assert.match(script, /verifierApprovalTx/);
  assert.match(script, /policy\.transaction = policyTx;\s*state\.pendingWrite = null;\s*await checkpoint/);
  assert.match(script, /policy\.verifierTransaction = policyVerifierTx;\s*await checkpoint/);
});

test("deployment authorizes the configured verifier for every policy", async () => {
  const script = await source();
  assert.match(script, /functionName: "setPolicyVerifier"/);
  assert.match(script, /policyVerifiers/);
  assert.match(script, /verifierAddress/);
  assert.match(script, /EXISTING_SCHEMA_UID/);
  assert.match(script, /args: \[EAS_SEPOLIA, EXISTING_SCHEMA_UID\]/);
});

test("live audit verifies policy-scoped authorization", async () => {
  const script = await readFile(auditPath, "utf8");
  assert.match(script, /setPolicyVerifier\(uint256,address,bool\)/);
  assert.match(script, /functionName: "policyVerifiers"/);
  assert.match(script, /deployment\.verifier/);
  assert.match(script, /getChainId\(\)/);
  assert.match(script, /sepolia\.id/);
});

test("resume settles and validates checkpointed writes before rebroadcasting", async () => {
  const script = await source();
  assert.match(script, /async function settleCheckpointedWrite/);
  assert.match(script, /getTransaction\(\{ hash \}\)/);
  assert.match(script, /decodeFunctionData/);
  assert.match(script, /await settleCheckpointedWrite\(policy\.transaction, "createPolicy"/);
  assert.match(script, /await import\("\.\/audit-sepolia\.mjs"\)/);
  assert.match(script, /checkpoint\("configured-audited"\)/);
});

test("resume aborts rather than rebroadcasting when checkpoint lookup is uncertain", async () => {
  const script = await source();
  const helper = script.slice(
    script.indexOf("async function settleCheckpointedWrite"),
    script.indexOf("if (mode === \"resume\")"),
  );
  assert.doesNotMatch(helper, /catch\s*\{\s*return false;/);
  assert.match(helper, /Unable to inspect checkpoint transaction/);
});

test("policy creation persists a fail-closed reservation before broadcast", async () => {
  const script = await source();
  assert.match(script, /if \(state\.pendingWrite\) throw new Error\(`Unresolved pre-submit reservation/);
  assert.match(script, /state\.pendingWrite = \{[\s\S]*operation: "createPolicy"[\s\S]*await checkpoint\(`policy-\$\{policy\.id\}-reserved`\);[\s\S]*wallet\.writeContract\(\{[\s\S]*functionName: "createPolicy"/);
  assert.match(script, /policy\.transaction = policyTx;\s*state\.pendingWrite = null;\s*await checkpoint\(`policy-\$\{policy\.id\}-submitted`\)/);
  assert.match(script, /writeFile\(temporaryPath[\s\S]*rename\(temporaryPath, evidencePath\)/);
});

test("live E2E binds contract logs and canonical EAS readback", async () => {
  const script = await readFile(livePath, "utf8");
  assert.match(script, /log\.address\.toLowerCase\(\) !== CONTRACT\.toLowerCase\(\)/);
  assert.match(script, /strict: true/);
  assert.match(script, /functionName: "getAttestation"/);
  assert.match(script, /decodeAbiParameters/);
  assert.match(script, /previousRecord\.revocationTime > 0n/);
  assert.match(script, /functionName: "decisionFor"/);
});
