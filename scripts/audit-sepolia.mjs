import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createPublicClient,
  http,
  keccak256,
  toFunctionSelector,
} from "viem";
import { sepolia } from "viem/chains";

const EXPECTED_EAS = "0xC2679fBD37d54388Ce493F1DB75320D236e1815e";
const rpcUrl = globalThis.process.env["SEPOLIA_RPC_URL"];
if (!rpcUrl) throw new Error("SEPOLIA_RPC_URL is required");

const [artifact, deployment] = await Promise.all([
  readFile(new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../evidence/deployment-sepolia.json", import.meta.url), "utf8").then(JSON.parse),
]);
const CONTRACT = deployment.contract;
const DEPLOY_TX = deployment.deploymentTx;
const configuredVerifier = deployment.verifier;
if (!configuredVerifier) throw new Error("deployment evidence is missing the configured verifier");
const client = createPublicClient({ transport: http(rpcUrl) });
assert.equal(await client.getChainId(), sepolia.id, "RPC is not Ethereum Sepolia");
const receipt = await client.getTransactionReceipt({ hash: DEPLOY_TX });
const code = await client.getCode({ address: CONTRACT });

assert.equal(receipt.status, "success");
assert.equal(receipt.contractAddress?.toLowerCase(), CONTRACT.toLowerCase());
assert(code && code !== "0x", "on-chain runtime bytecode is empty");

function maskImmutables(bytecode) {
  const bytes = bytecode.slice(2).match(/../g) ?? [];
  for (const entries of Object.values(artifact.immutableReferences ?? {})) {
    for (const { start, length } of entries) {
      for (let i = start; i < start + length; i += 1) bytes[i] = "00";
    }
  }
  return `0x${bytes.join("")}`;
}

const normalizedOnchain = maskImmutables(code);
const normalizedCompiled = maskImmutables(artifact.deployedBytecode);
assert.equal(normalizedOnchain, normalizedCompiled, "runtime differs outside immutable slots");

const signatures = [
  "registerCredential(address,bytes32,bytes,bytes32,bytes,bytes32,bytes)",
  "evaluate(address,uint256)",
  "createPolicy(uint256,uint256,bool,bool)",
  "decisionFor(address,uint256,uint256)",
  "setVerifier(address,bool)",
  "setPolicyVerifier(uint256,address,bool)",
];
for (const signature of signatures) {
  const selector = toFunctionSelector(signature);
  assert(code.toLowerCase().includes(selector.slice(2).toLowerCase()), `selector missing: ${signature}`);
}

const [eas, schemaUID, issuer, issuerApproved, publicPolicy, privatePolicy, publicPolicyVerifier, privatePolicyVerifier] = await Promise.all([
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "eas" }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "schemaUID" }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "issuer" }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "verifiers", args: [configuredVerifier] }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "policies", args: [1n] }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "policies", args: [2n] }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "policyVerifiers", args: [1n, deployment.verifier] }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "policyVerifiers", args: [2n, deployment.verifier] }),
]);
assert.equal(eas.toLowerCase(), EXPECTED_EAS.toLowerCase());
assert.equal(schemaUID.toLowerCase(), deployment.schemaUID.toLowerCase());
assert.equal(issuer.toLowerCase(), receipt.from.toLowerCase());
assert.equal(issuerApproved, true);
assert.deepEqual(publicPolicy.slice(0, 5), [840n, 70n, true, true, true]);
assert.deepEqual(privatePolicy.slice(0, 5), [840n, 70n, true, false, true]);
assert.equal(publicPolicyVerifier, true);
assert.equal(privatePolicyVerifier, true);

console.log("THRESHOLD_V2_SEPOLIA_OK");
console.log(`contract=${CONTRACT}`);
console.log(`deploy_tx=${DEPLOY_TX}`);
console.log(`block=${receipt.blockNumber}`);
console.log(`deployer=${receipt.from}`);
console.log(`runtime_bytes=${(code.length - 2) / 2}`);
console.log(`runtime_hash=${keccak256(code)}`);
console.log(`normalized_runtime_hash=${keccak256(normalizedOnchain)}`);
console.log("runtime_match_outside_immutables=true");
console.log(`schema_uid=${schemaUID}`);
console.log("public_policy_verified=true");
console.log("private_policy_verified=true");
console.log(`policy_verifier=${configuredVerifier}`);
console.log("policy_acl_verified=true");
for (const signature of signatures) console.log(`selector_${signature.split("(")[0]}=${toFunctionSelector(signature)}`);
