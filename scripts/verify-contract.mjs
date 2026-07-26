import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const path = new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url);
const artifact = JSON.parse(await readFile(path, "utf8"));
const functions = artifact.abi.filter((entry) => entry.type === "function").map((entry) => entry.name);
const events = artifact.abi.filter((entry) => entry.type === "event").map((entry) => entry.name);

for (const name of [
  "registerCredential",
  "evaluate",
  "createPolicy",
  "decisionFor",
  "credentialVersion",
  "setVerifier",
  "credentialAttestation",
  "schemaUID",
]) {
  assert(functions.includes(name), `missing function: ${name}`);
}
for (const name of ["CredentialRegistered", "EligibilityRequested", "PolicyCreated", "VerifierApprovalChanged"]) {
  assert(events.includes(name), `missing event: ${name}`);
}
assert.match(artifact.bytecode, /^0x[0-9a-f]+$/i);
assert(artifact.bytecode.length > 2, "deployment bytecode is empty");
assert.equal(Object.keys(artifact.linkReferences ?? {}).length, 0, "unexpected unresolved library links");

console.log("THRESHOLD_CONTRACT_OK");
console.log(`functions=${functions.length}`);
console.log(`events=${events.length}`);
console.log(`bytecode_bytes=${(artifact.bytecode.length - 2) / 2}`);
