import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createPublicClient,
  http,
  keccak256,
  toFunctionSelector,
} from "viem";

const CONTRACT = "0xe7896e613ae64b88ac93d66d7deadc20f342ce8d";
const DEPLOY_TX = "0x7641316822457653238a5ea026cc6bd02fb6b15e058f6bf2e6f53f4089da1c81";
const EXPECTED_EAS = "0xC2679fBD37d54388Ce493F1DB75320D236e1815e";
const EXPECTED_SCHEMA = "0xdee570625cda7d35beecabaf2d457309f700ca421fe02ea3531f5a14a2d537f6";
const rpcUrl = globalThis.process.env["SEPOLIA_RPC_URL"];
if (!rpcUrl) throw new Error("SEPOLIA_RPC_URL is required");

const artifact = JSON.parse(await readFile(new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url), "utf8"));
const client = createPublicClient({ transport: http(rpcUrl) });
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
  "evaluate(address,uint256,uint256)",
  "setVerifier(address,bool)",
];
for (const signature of signatures) {
  const selector = toFunctionSelector(signature);
  assert(code.toLowerCase().includes(selector.slice(2).toLowerCase()), `selector missing: ${signature}`);
}

const [eas, schemaUID, issuer, issuerApproved] = await Promise.all([
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "eas" }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "schemaUID" }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "issuer" }),
  client.readContract({ address: CONTRACT, abi: artifact.abi, functionName: "verifiers", args: [receipt.from] }),
]);
assert.equal(eas.toLowerCase(), EXPECTED_EAS.toLowerCase());
assert.equal(schemaUID.toLowerCase(), EXPECTED_SCHEMA.toLowerCase());
assert.equal(issuer.toLowerCase(), receipt.from.toLowerCase());
assert.equal(issuerApproved, true);

console.log("THRESHOLD_SEPOLIA_OK");
console.log(`contract=${CONTRACT}`);
console.log(`deploy_tx=${DEPLOY_TX}`);
console.log(`block=${receipt.blockNumber}`);
console.log(`deployer=${receipt.from}`);
console.log(`runtime_bytes=${(code.length - 2) / 2}`);
console.log(`runtime_hash=${keccak256(code)}`);
console.log(`normalized_runtime_hash=${keccak256(normalizedOnchain)}`);
console.log("runtime_match_outside_immutables=true");
console.log(`schema_uid=${schemaUID}`);
for (const signature of signatures) console.log(`selector_${signature.split("(")[0]}=${toFunctionSelector(signature)}`);
