import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createPublicClient, createWalletClient, decodeFunctionData, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const EAS_SEPOLIA = "0xC2679fBD37d54388Ce493F1DB75320D236e1815e";
const EXISTING_SCHEMA_UID = "0xdee570625cda7d35beecabaf2d457309f700ca421fe02ea3531f5a14a2d537f6";
const rpcUrl = process.env.SEPOLIA_RPC_URL;
const privateKey = process.env.SEPOLIA_DEPLOYER_PRIVATE_KEY;
const mode = process.env.THRESHOLD_DEPLOY_MODE;

if (mode !== "fresh" && mode !== "resume") {
  throw new Error('Set THRESHOLD_DEPLOY_MODE to exactly "fresh" or "resume".');
}
if (!rpcUrl || !privateKey) {
  throw new Error("Set SEPOLIA_RPC_URL and SEPOLIA_DEPLOYER_PRIVATE_KEY. Never commit either value.");
}
if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
  throw new Error("SEPOLIA_DEPLOYER_PRIVATE_KEY must be a 32-byte 0x-prefixed key.");
}

const artifactPath = new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url);
const artifact = JSON.parse(await readFile(artifactPath, "utf8"));
const account = privateKeyToAccount(privateKey);
const verifierAddress = process.env.SEPOLIA_VERIFIER_ADDRESS ?? account.address;
if (!/^0x[0-9a-fA-F]{40}$/.test(verifierAddress)) {
  throw new Error("SEPOLIA_VERIFIER_ADDRESS must be a 20-byte 0x-prefixed address.");
}

const policies = [
  { id: "1", expectedJurisdiction: "840", minimumRiskScore: "70", requiresAccreditation: true, publicResult: true },
  { id: "2", expectedJurisdiction: "840", minimumRiskScore: "70", requiresAccreditation: true, publicResult: false },
];
const evidenceDirectory = new URL("../evidence/", import.meta.url);
const evidencePath = new URL("../evidence/deployment-sepolia.json", import.meta.url);
await mkdir(evidenceDirectory, { recursive: true });
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain: sepolia, transport });
const publicClient = createPublicClient({ chain: sepolia, transport });

async function readEvidence() {
  try {
    return JSON.parse(await readFile(evidencePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  }
}

let state;
async function checkpoint(status = state.status) {
  state.status = status;
  state.updatedAt = new Date().toISOString();
  const temporaryPath = new URL(`../evidence/.deployment-sepolia.${process.pid}.tmp`, import.meta.url);
  await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`);
  await rename(temporaryPath, evidencePath);
}

async function settleCheckpointedWrite(hash, expectedFunction, expectedArgs) {
  if (!hash) return false;
  let transaction;
  try {
    transaction = await publicClient.getTransaction({ hash });
  } catch (error) {
    throw new Error(`Unable to inspect checkpoint transaction ${hash}; resume aborted without rebroadcasting.`, { cause: error });
  }
  if (
    transaction.from.toLowerCase() !== account.address.toLowerCase()
    || transaction.to?.toLowerCase() !== state.contract.toLowerCase()
  ) throw new Error(`checkpoint transaction ${hash} has the wrong sender or target`);
  const decoded = decodeFunctionData({ abi: artifact.abi, data: transaction.input });
  if (decoded.functionName !== expectedFunction) throw new Error(`checkpoint transaction ${hash} has unexpected calldata`);
  const serialize = (value) => JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item);
  if (serialize(decoded.args) !== serialize(expectedArgs)) {
    throw new Error(`checkpoint transaction ${hash} arguments do not match the deployment plan`);
  }
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`checkpoint transaction reverted: ${hash}`);
  return true;
}

if (mode === "resume") {
  state = await readEvidence();
  if (!state?.contract) throw new Error("No resumable deployment checkpoint exists.");
  if (state.chainId !== sepolia.id) throw new Error("Checkpoint chain does not match Sepolia.");
  if (state.deployer?.toLowerCase() !== account.address.toLowerCase()) throw new Error("Checkpoint deployer does not match the active key.");
  if (state.verifier?.toLowerCase() !== verifierAddress.toLowerCase()) throw new Error("Checkpoint verifier does not match SEPOLIA_VERIFIER_ADDRESS.");
  if (state.pendingWrite) throw new Error(`Unresolved pre-submit reservation for ${state.pendingWrite.operation}. Reconcile wallet history and evidence manually; resume will not rebroadcast.`);
  const code = await publicClient.getBytecode({ address: state.contract });
  if (!code || code === "0x") throw new Error("Checkpoint contract has no deployed bytecode.");
} else {
  const previous = await readEvidence();
  if (previous) {
    const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
    const archivePath = new URL(`../evidence/deployment-sepolia-${stamp}.json`, import.meta.url);
    await rename(evidencePath, archivePath);
    console.log(`archived=${archivePath.pathname}`);
  }

  console.log(`deployer=${account.address}`);
  console.log(`eas=${EAS_SEPOLIA}`);
  const hash = await wallet.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    args: [EAS_SEPOLIA, EXISTING_SCHEMA_UID],
  });
  console.log(`transaction=${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deployment failed: ${hash}`);

  state = {
    version: 2,
    status: "contract-deployed",
    chainId: sepolia.id,
    contract: receipt.contractAddress,
    deployer: account.address,
    verifier: verifierAddress,
    eas: EAS_SEPOLIA,
    schemaUID: EXISTING_SCHEMA_UID,
    deploymentTx: hash,
    deploymentBlock: receipt.blockNumber.toString(),
    verifierApprovalTx: null,
    pendingWrite: null,
    policies: policies.map((policy) => ({ ...policy, transaction: null, verifier: verifierAddress, verifierTransaction: null })),
    createdAt: new Date().toISOString(),
  };
  await checkpoint("contract-deployed");
}

const contract = state.contract;
const [issuer, schemaUID] = await Promise.all([
  publicClient.readContract({ address: contract, abi: artifact.abi, functionName: "issuer" }),
  publicClient.readContract({ address: contract, abi: artifact.abi, functionName: "schemaUID" }),
]);
if (issuer.toLowerCase() !== account.address.toLowerCase()) throw new Error("issuer readback failed");
if (schemaUID.toLowerCase() !== EXISTING_SCHEMA_UID.toLowerCase()) throw new Error("schema readback failed");

let globallyApproved = await publicClient.readContract({
  address: contract,
  abi: artifact.abi,
  functionName: "verifiers",
  args: [verifierAddress],
});
if (!globallyApproved && state.verifierApprovalTx) {
  await settleCheckpointedWrite(state.verifierApprovalTx, "setVerifier", [verifierAddress, true]);
  globallyApproved = await publicClient.readContract({
    address: contract,
    abi: artifact.abi,
    functionName: "verifiers",
    args: [verifierAddress],
  });
}
if (!globallyApproved) {
  const verifierApprovalTx = await wallet.writeContract({
    address: contract,
    abi: artifact.abi,
    functionName: "setVerifier",
    args: [verifierAddress, true],
  });
  state.verifierApprovalTx = verifierApprovalTx;
  await checkpoint("verifier-approval-submitted");
  const receipt = await publicClient.waitForTransactionReceipt({ hash: verifierApprovalTx });
  if (receipt.status !== "success") throw new Error(`verifier approval failed: ${verifierApprovalTx}`);
  await checkpoint("verifier-approved");
  globallyApproved = true;
}
if (!globallyApproved) throw new Error("global verifier readback failed");

for (const policy of state.policies) {
  const policyId = BigInt(policy.id);
  let raw = await publicClient.readContract({ address: contract, abi: artifact.abi, functionName: "policies", args: [policyId] });
  if (!raw[4] && policy.transaction) {
    await settleCheckpointedWrite(policy.transaction, "createPolicy", [
      BigInt(policy.expectedJurisdiction),
      BigInt(policy.minimumRiskScore),
      policy.requiresAccreditation,
      policy.publicResult,
    ]);
    raw = await publicClient.readContract({ address: contract, abi: artifact.abi, functionName: "policies", args: [policyId] });
    if (!raw[4]) throw new Error(`checkpointed policy ${policy.id} transaction mined without creating the expected policy`);
  }
  if (!raw[4]) {
    const nextPolicyId = await publicClient.readContract({ address: contract, abi: artifact.abi, functionName: "nextPolicyId" });
    if (nextPolicyId !== policyId) throw new Error(`Cannot safely create policy ${policy.id}; nextPolicyId is ${nextPolicyId}.`);
    state.pendingWrite = {
      operation: "createPolicy",
      policyId: policy.id,
      expectedJurisdiction: policy.expectedJurisdiction,
      minimumRiskScore: policy.minimumRiskScore,
      requiresAccreditation: policy.requiresAccreditation,
      publicResult: policy.publicResult,
    };
    await checkpoint(`policy-${policy.id}-reserved`);
    const policyTx = await wallet.writeContract({
      address: contract,
      abi: artifact.abi,
      functionName: "createPolicy",
      args: [BigInt(policy.expectedJurisdiction), BigInt(policy.minimumRiskScore), policy.requiresAccreditation, policy.publicResult],
    });
    policy.transaction = policyTx;
    state.pendingWrite = null;
    await checkpoint(`policy-${policy.id}-submitted`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: policyTx });
    if (receipt.status !== "success") throw new Error(`policy creation failed: ${policyTx}`);
    await checkpoint(`policy-${policy.id}-created`);
    raw = await publicClient.readContract({ address: contract, abi: artifact.abi, functionName: "policies", args: [policyId] });
  }
  if (
    raw[0] !== BigInt(policy.expectedJurisdiction) ||
    raw[1] !== BigInt(policy.minimumRiskScore) ||
    raw[2] !== policy.requiresAccreditation ||
    raw[3] !== policy.publicResult ||
    !raw[4]
  ) throw new Error(`policy ${policy.id} readback failed`);

  let policyApproved = await publicClient.readContract({
    address: contract,
    abi: artifact.abi,
    functionName: "policyVerifiers",
    args: [policyId, verifierAddress],
  });
  if (!policyApproved && policy.verifierTransaction) {
    await settleCheckpointedWrite(policy.verifierTransaction, "setPolicyVerifier", [policyId, verifierAddress, true]);
    policyApproved = await publicClient.readContract({
      address: contract,
      abi: artifact.abi,
      functionName: "policyVerifiers",
      args: [policyId, verifierAddress],
    });
  }
  if (!policyApproved) {
    const policyVerifierTx = await wallet.writeContract({
      address: contract,
      abi: artifact.abi,
      functionName: "setPolicyVerifier",
      args: [policyId, verifierAddress, true],
    });
    policy.verifierTransaction = policyVerifierTx;
    await checkpoint(`policy-${policy.id}-verifier-submitted`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: policyVerifierTx });
    if (receipt.status !== "success") throw new Error(`policy verifier approval failed: ${policyVerifierTx}`);
    await checkpoint(`policy-${policy.id}-verifier-approved`);
    policyApproved = true;
  }
  if (!policyApproved) throw new Error(`policy ${policy.id} verifier readback failed`);
}

await checkpoint("configuration-written");
await import("./audit-sepolia.mjs");
await checkpoint("configured-audited");
console.log(`contract=${contract}`);
console.log(`schemaUID=${schemaUID}`);
console.log(`public_policy_tx=${state.policies[0].transaction ?? "existing"}`);
console.log(`private_policy_tx=${state.policies[1].transaction ?? "existing"}`);
console.log(`explorer=https://sepolia.etherscan.io/address/${contract}`);
