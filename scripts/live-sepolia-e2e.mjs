import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { createViemHandleClient } from "@iexec-nox/handle";
import { buildRegisterArgs, encryptCredential, waitForPublicDecision } from "../src/lib/credential.mjs";

const CONTRACT = "0xe7896e613ae64b88ac93d66d7deadc20f342ce8d";
const rpcUrl = globalThis.process.env["SEPOLIA_RPC_URL"];
const privateKey = globalThis.process.env["SEPOLIA_DEPLOYER_PRIVATE_KEY"];
if (!rpcUrl || !privateKey) throw new Error("deployment environment is required");

const artifact = JSON.parse(await readFile(new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url), "utf8"));
const account = privateKeyToAccount(privateKey);
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain: sepolia, transport });
const publicClient = createPublicClient({ chain: sepolia, transport });
const handleClient = await createViemHandleClient(wallet);

console.log(`subject=${account.address}`);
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
const easUID = await publicClient.readContract({
  address: CONTRACT,
  abi: artifact.abi,
  functionName: "credentialAttestation",
  args: [account.address],
});
assert.notEqual(easUID, `0x${"0".repeat(64)}`);
console.log(`eas_uid=${easUID}`);

const evaluateTx = await wallet.writeContract({
  address: CONTRACT,
  abi: artifact.abi,
  functionName: "evaluate",
  args: [account.address, 840n, 70n],
});
console.log(`evaluate_tx=${evaluateTx}`);
const evaluateReceipt = await publicClient.waitForTransactionReceipt({ hash: evaluateTx });
assert.equal(evaluateReceipt.status, "success");
let decisionHandle;
for (const log of evaluateReceipt.logs) {
  try {
    const decoded = decodeEventLog({ abi: artifact.abi, data: log.data, topics: log.topics, strict: false });
    if (decoded.eventName === "EligibilityRequested") {
      decisionHandle = decoded.args.decisionHandle;
      break;
    }
  } catch {}
}
assert(decisionHandle, "evaluation emitted no decision handle");
console.log(`decision_handle=${decisionHandle}`);
console.log("public_decryption=pending");
const decrypted = await waitForPublicDecision(
  (handle) => handleClient.publicDecrypt(handle),
  decisionHandle,
  { attempts: 30, delayMs: 4_000 },
);
assert.equal(decrypted.value, true);
console.log(`decision=${decrypted.value}`);
console.log("THRESHOLD_NOX_E2E_OK");

const evidence = {
  chainId: sepolia.id,
  contract: CONTRACT,
  subject: account.address,
  credential: {
    jurisdictionHandle: encrypted.jurisdiction.handle,
    riskHandle: encrypted.riskScore.handle,
    accreditedHandle: encrypted.accredited.handle,
    issueTx,
    easUID,
  },
  policy: { expectedJurisdiction: "840", minimumRisk: "70", requiresAccreditation: true },
  result: { evaluateTx, decisionHandle, eligible: decrypted.value },
  capturedAt: new Date().toISOString(),
};
await mkdir(new URL("../evidence/", import.meta.url), { recursive: true });
await writeFile(new URL("../evidence/live-sepolia.json", import.meta.url), `${JSON.stringify(evidence, null, 2)}\n`);
