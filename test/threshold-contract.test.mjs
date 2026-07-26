import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const contractUrl = new URL("../contracts/ThresholdEligibility.sol", import.meta.url);

async function source() {
  return readFile(contractUrl, "utf8");
}

test("credential registration binds Nox handles into an EAS attestation", async () => {
  const solidity = await source();
  assert.match(solidity, /IEAS public immutable eas/);
  assert.match(solidity, /eas\.attest\(/);
  assert.match(solidity, /abi\.encode\(/);
  assert.equal(solidity.match(/euint256\.unwrap\(/g)?.length, 3);
});

test("deployment reuses and validates the existing encrypted-handle schema", async () => {
  const solidity = await source();
  assert.match(solidity, /constructor\(IEAS eas_, bytes32 schemaUID_\)/);
  assert.match(solidity, /getSchema\(schemaUID_\)/);
  assert.match(solidity, /keccak256\(bytes\(schema\.schema\)\)/);
  assert.doesNotMatch(solidity, /getSchemaRegistry\(\)\.register\(/);
});

test("only approved verifiers can request a confidential eligibility decision", async () => {
  const solidity = await source();
  assert.match(solidity, /mapping\(address verifier => bool approved\) public verifiers/);
  assert.match(solidity, /error VerifierNotApproved/);
  assert.match(solidity, /if \(!verifiers\[msg\.sender\]\) revert VerifierNotApproved/);
});

test("issuer revocation invalidates the credential and its native EAS attestation", async () => {
  const solidity = await source();
  assert.match(solidity, /function revokeCredential\(address subject\) external onlyIssuer/);
  assert.match(solidity, /eas\.revoke\(/);
  assert.match(solidity, /credential\.initialized = false/);
  assert.match(solidity, /event CredentialRevoked/);
});

test("credential reissue revokes the previous EAS attestation before replacement", async () => {
  const solidity = await source();
  assert.match(solidity, /if \(credentials\[subject\]\.initialized\) \{\s*_revokeCredential\(subject\);\s*\}/);
});

test("verifiers can select only issuer-defined immutable policies", async () => {
  const solidity = await source();
  assert.match(solidity, /struct Policy/);
  assert.match(solidity, /mapping\(uint256 policyId => Policy policy\) public policies/);
  assert.match(solidity, /function createPolicy\(/);
  assert.match(solidity, /function evaluate\(\s*address subject,\s*uint256 policyId\s*\)/);
  assert.doesNotMatch(solidity, /function evaluate\(\s*address subject,\s*uint256 expectedJurisdiction/);
});

test("each policy has an issuer-managed verifier audience", async () => {
  const solidity = await source();
  assert.match(solidity, /mapping\(uint256 policyId => mapping\(address verifier => bool approved\)\) public policyVerifiers/);
  assert.match(solidity, /function setPolicyVerifier\(/);
  assert.match(solidity, /if \(!policyVerifiers\[policyId\]\[msg\.sender\]\) revert PolicyVerifierNotApproved/);
});

test("one encrypted decision is cached per credential version and policy", async () => {
  const solidity = await source();
  assert.match(solidity, /uint256 version/);
  assert.match(solidity, /mapping\(address subject => mapping\(uint256 credentialVersion => mapping\(uint256 policyId => Decision decision\)\)\)/);
  assert.match(solidity, /if \(cached\.initialized\)/);
  assert.match(solidity, /credential\.version/);
});

test("public policy evaluation requires revocable subject consent before irreversible disclosure", async () => {
  const solidity = await source();
  assert.match(solidity, /mapping\(address subject => mapping\(uint256 policyId => bool consented\)\) public publicResultConsent/);
  assert.match(solidity, /function setPublicResultConsent\(uint256 policyId, bool consented\)/);
  assert.match(solidity, /if \(policy\.publicResult && !publicResultConsent\[subject\]\[policyId\]\) revert PublicResultConsentMissing\(\)/);
  assert.match(solidity, /event PublicResultConsentChanged\(address indexed subject, uint256 indexed policyId, bool consented\)/);
});

test("final encrypted decisions are policy-bound before ACL assignment", async () => {
  const solidity = await source();
  assert.match(solidity, /euint256 policyBoundValue = Nox\.select\(\s*decision,\s*Nox\.toEuint256\(policyId\),\s*Nox\.toEuint256\(0\)\s*\)/);
  assert.match(solidity, /decision = Nox\.eq\(policyBoundValue, Nox\.toEuint256\(policyId\)\)/);
  const binding = solidity.indexOf("euint256 policyBoundValue");
  const acl = solidity.indexOf("Nox.allowThis(decision)");
  assert.ok(binding >= 0 && acl > binding, "policy binding must precede ACL assignment");
});

test("policy controls whether the final decision is public or verifier-only", async () => {
  const solidity = await source();
  assert.match(solidity, /bool publicResult/);
  assert.match(solidity, /if \(policy\.publicResult\)/);
  assert.match(solidity, /Nox\.allowPublicDecryption\(decision\)/);
  assert.match(solidity, /Nox\.addViewer\(decision, msg\.sender\)/);
});

test("policy creation rejects zero-score jurisdiction bypasses", async () => {
  const solidity = await source();
  assert.match(solidity, /minimumRiskScore == 0 \|\| minimumRiskScore > 100/);
});

test("evaluation combines issuer-defined conditions without decrypting attributes", async () => {
  const solidity = await source();
  assert.match(solidity, /Nox\.eq\(/);
  assert.match(solidity, /Nox\.ge\(/);
  assert.match(solidity, /Nox\.select\(/);
  assert.doesNotMatch(solidity, /getJurisdiction|decryptAttribute|plaintext/);
});
