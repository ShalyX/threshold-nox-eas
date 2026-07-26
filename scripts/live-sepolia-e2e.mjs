import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  createPublicClient,
  createWalletClient,
  decodeAbiParameters,
  decodeEventLog,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { createViemHandleClient } from "@iexec-nox/handle";
import { buildRegisterArgs, encryptCredential, waitForDecision } from "../src/lib/credential.mjs";

const NOX_COMPUTE = "0x24Ef36Ec5b626D7DCD09a98F3083c2758F0F77bF";
const ACL_ABI = [
  {
    type: "function",
    name: "isPubliclyDecryptable",
    stateMutability: "view",
    inputs: [{ name: "handle", type: "bytes32" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "isViewer",
    stateMutability: "view",
    inputs: [{ name: "handle", type: "bytes32" }, { name: "viewer", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
];
const deployment = JSON.parse(await readFile(new URL("../evidence/deployment-sepolia.json", import.meta.url), "utf8"));
const CONTRACT = process.env.THRESHOLD_CONTRACT_ADDRESS ?? deployment.contract;
const rpcUrl = globalThis.process.env["SEPOLIA_RPC_URL"];
const privateKey = globalThis.process.env["SEPOLIA_DEPLOYER_PRIVATE_KEY"];
if (!rpcUrl || !privateKey) throw new Error("deployment environment is required");

const artifact = JSON.parse(await readFile(new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url), "utf8"));
const easArtifact = JSON.parse(await readFile(new URL("../node_modules/@ethereum-attestation-service/eas-contracts/deployments/sepolia/EAS.json", import.meta.url), "utf8"));
const EAS = deployment.eas;
const account = privateKeyToAccount(privateKey);
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain: sepolia, transport });
const publicClient = createPublicClient({ chain: sepolia, transport });
const handleClient = await createViemHandleClient(wallet);
const zeroUID = `0x${"0".repeat(64)}`;

function eligibilityEvent(receipt) {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== CONTRACT.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: artifact.abi, data: log.data, topics: log.topics, strict: true });
      if (decoded.eventName === "EligibilityRequested") return decoded.args;
    } catch {}
  }
  throw new Error("evaluation emitted no decision handle");
}

async function evaluate(policyId) {
  const tx = await wallet.writeContract({
    address: CONTRACT,
    abi: artifact.abi,
    functionName: "evaluate",
    args: [account.address, policyId],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  assert.equal(receipt.status, "success");
  const event = eligibilityEvent(receipt);
  assert.equal(event.subject.toLowerCase(), account.address.toLowerCase());
  assert.equal(event.verifier.toLowerCase(), account.address.toLowerCase());
  assert.equal(event.policyId, policyId);
  const [version, decisionRecord] = await Promise.all([
    publicClient.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "credentialVersion", args: [account.address] }),
    publicClient.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "decisionFor", args: [account.address, event.credentialVersion, policyId] }),
  ]);
  assert.equal(event.credentialVersion, version);
  assert.equal(decisionRecord[0], event.decisionHandle);
  assert.equal(decisionRecord[1], true);
  return { tx, receipt, event };
}

console.log(`contract=${CONTRACT}`);
console.log(`subject=${account.address}`);
const previousEasUID = await publicClient.readContract({
  address: CONTRACT,
  abi: artifact.abi,
  functionName: "credentialAttestation",
  args: [account.address],
});
console.log("encrypting=jurisdiction,risk,accreditation");
const encrypted = await encryptCredential(handleClient, CONTRACT, {
  jurisdiction: 840n,
  riskScore: 78n,
  accredited: true,
});
for (const [name, input] of Object.entries(encrypted)) console.log(`${name}_handle=${input.handle}`);

const issueTx = await wallet.writeContract({
  address: CONTRACT,
  abi: artifact.abi,
  functionName: "registerCredential",
  args: buildRegisterArgs(account.address, encrypted),
});
console.log(`issue_tx=${issueTx}`);
const issueReceipt = await publicClient.waitForTransactionReceipt({ hash: issueTx });
assert.equal(issueReceipt.status, "success");
const [easUID, credentialVersion, publicPolicy, privatePolicy] = await Promise.all([
  publicClient.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "credentialAttestation", args: [account.address] }),
  publicClient.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "credentialVersion", args: [account.address] }),
  publicClient.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "policies", args: [1n] }),
  publicClient.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "policies", args: [2n] }),
]);
assert.notEqual(easUID, zeroUID);
assert.equal(publicPolicy[3], true);
assert.equal(privatePolicy[3], false);
const easRecord = await publicClient.readContract({ address: EAS, abi: easArtifact.abi, functionName: "getAttestation", args: [easUID] });
assert.equal(easRecord.uid.toLowerCase(), easUID.toLowerCase());
assert.equal(easRecord.schema.toLowerCase(), deployment.schemaUID.toLowerCase());
assert.equal(easRecord.recipient.toLowerCase(), account.address.toLowerCase());
assert.equal(easRecord.attester.toLowerCase(), CONTRACT.toLowerCase());
assert.equal(easRecord.revocable, true);
assert.equal(easRecord.revocationTime, 0n);
const [attestedIssuer, jurisdictionHandle, riskHandle, accreditedHandle] = decodeAbiParameters(
  [
    { type: "address" },
    { type: "bytes32" },
    { type: "bytes32" },
    { type: "bytes32" },
  ],
  easRecord.data,
);
assert.equal(attestedIssuer.toLowerCase(), account.address.toLowerCase());
assert.equal(jurisdictionHandle, encrypted.jurisdiction.handle);
assert.equal(riskHandle, encrypted.riskScore.handle);
assert.equal(accreditedHandle, encrypted.accredited.handle);
if (previousEasUID !== zeroUID) {
  const previousRecord = await publicClient.readContract({ address: EAS, abi: easArtifact.abi, functionName: "getAttestation", args: [previousEasUID] });
  assert(previousRecord.revocationTime > 0n, "previous EAS attestation was not revoked during reissue");
  const revoked = issueReceipt.logs.some((log) => {
    if (log.address.toLowerCase() !== CONTRACT.toLowerCase()) return false;
    try {
      const decoded = decodeEventLog({ abi: artifact.abi, data: log.data, topics: log.topics, strict: true });
      return decoded.eventName === "CredentialRevoked"
        && decoded.args.subject.toLowerCase() === account.address.toLowerCase()
        && decoded.args.easUID.toLowerCase() === previousEasUID.toLowerCase();
    } catch {
      return false;
    }
  });
  assert.equal(revoked, true, "reissue receipt omitted the previous CredentialRevoked event");
}
console.log(`eas_uid=${easUID}`);
console.log(`credential_version=${credentialVersion}`);

const consentTx = await wallet.writeContract({
  address: CONTRACT,
  abi: artifact.abi,
  functionName: "setPublicResultConsent",
  args: [1n, true],
});
const consentReceipt = await publicClient.waitForTransactionReceipt({ hash: consentTx });
assert.equal(consentReceipt.status, "success");
assert.equal(await publicClient.readContract({
  address: CONTRACT,
  abi: artifact.abi,
  functionName: "publicResultConsent",
  args: [account.address, 1n],
}), true);
console.log(`public_consent_tx=${consentTx}`);

const publicEvaluation = await evaluate(1n);
assert.equal(publicEvaluation.event.policyId, 1n);
assert.equal(publicEvaluation.event.cached, false);
console.log(`public_evaluate_tx=${publicEvaluation.tx}`);
console.log(`public_decision_handle=${publicEvaluation.event.decisionHandle}`);
const publicDecision = await waitForDecision(
  (handle) => handleClient.publicDecrypt(handle),
  publicEvaluation.event.decisionHandle,
  { attempts: 8, initialDelayMs: 2_000, maxDelayMs: 16_000 },
);
assert.equal(publicDecision.value, true);
console.log(`public_decision=${publicDecision.value}`);

const cachedEvaluation = await evaluate(1n);
assert.equal(cachedEvaluation.event.cached, true);
assert.equal(cachedEvaluation.event.decisionHandle, publicEvaluation.event.decisionHandle);
console.log(`cached_evaluate_tx=${cachedEvaluation.tx}`);
console.log("cached_handle_match=true");

const privateEvaluation = await evaluate(2n);
assert.equal(privateEvaluation.event.policyId, 2n);
assert.equal(privateEvaluation.event.cached, false);
console.log(`private_evaluate_tx=${privateEvaluation.tx}`);
console.log(`private_decision_handle=${privateEvaluation.event.decisionHandle}`);
const [privateIsPublic, verifierIsViewer] = await Promise.all([
  publicClient.readContract({
    address: NOX_COMPUTE,
    abi: ACL_ABI,
    functionName: "isPubliclyDecryptable",
    args: [privateEvaluation.event.decisionHandle],
  }),
  publicClient.readContract({
    address: NOX_COMPUTE,
    abi: ACL_ABI,
    functionName: "isViewer",
    args: [privateEvaluation.event.decisionHandle, account.address],
  }),
]);
assert.equal(privateIsPublic, false);
assert.equal(verifierIsViewer, true);
const privateDecision = await waitForDecision(
  (handle) => handleClient.decrypt(handle),
  privateEvaluation.event.decisionHandle,
  { attempts: 8, initialDelayMs: 2_000, maxDelayMs: 16_000 },
);
assert.equal(privateDecision.value, true);
console.log(`private_decision=${privateDecision.value}`);
console.log("private_acl_verified=true");
console.log("THRESHOLD_NOX_V2_E2E_OK");

const evidence = {
  chainId: sepolia.id,
  contract: CONTRACT,
  subject: account.address,
  credential: {
    version: credentialVersion.toString(),
    jurisdictionHandle: encrypted.jurisdiction.handle,
    riskHandle: encrypted.riskScore.handle,
    accreditedHandle: encrypted.accredited.handle,
    issueTx,
    easUID,
    canonicalEasVerified: true,
    previousEasUID: previousEasUID === zeroUID ? null : previousEasUID,
    previousEasRevoked: previousEasUID === zeroUID ? null : true,
  },
  policies: {
    public: {
      id: "1",
      expectedJurisdiction: publicPolicy[0].toString(),
      minimumRiskScore: publicPolicy[1].toString(),
      requiresAccreditation: publicPolicy[2],
      publicResult: publicPolicy[3],
      consentTx,
      evaluateTx: publicEvaluation.tx,
      decisionHandle: publicEvaluation.event.decisionHandle,
      eligible: publicDecision.value,
    },
    cachedReplay: {
      evaluateTx: cachedEvaluation.tx,
      sameHandle: cachedEvaluation.event.decisionHandle === publicEvaluation.event.decisionHandle,
      cached: cachedEvaluation.event.cached,
    },
    verifierOnly: {
      id: "2",
      expectedJurisdiction: privatePolicy[0].toString(),
      minimumRiskScore: privatePolicy[1].toString(),
      requiresAccreditation: privatePolicy[2],
      publicResult: privatePolicy[3],
      evaluateTx: privateEvaluation.tx,
      decisionHandle: privateEvaluation.event.decisionHandle,
      eligible: privateDecision.value,
      aclPublic: privateIsPublic,
      verifierInViewers: verifierIsViewer,
    },
  },
  capturedAt: new Date().toISOString(),
};
await mkdir(new URL("../evidence/", import.meta.url), { recursive: true });
await writeFile(new URL("../evidence/live-sepolia-v2.json", import.meta.url), `${JSON.stringify(evidence, null, 2)}\n`);
