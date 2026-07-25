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

test("deployment registers the exact encrypted-handle schema with EAS", async () => {
  const solidity = await source();
  assert.match(solidity, /eas\.getSchemaRegistry\(\)\.register\(/);
  assert.match(solidity, /address issuer,bytes32 jurisdictionHandle,bytes32 riskHandle,bytes32 accreditedHandle/);
  assert.doesNotMatch(solidity, /constructor\(IEAS eas_, bytes32 schemaUID_\)/);
});

test("only approved verifiers can request a confidential eligibility decision", async () => {
  const solidity = await source();
  assert.match(solidity, /mapping\(address verifier => bool approved\) public verifiers/);
  assert.match(solidity, /error VerifierNotApproved/);
  assert.match(solidity, /if \(!verifiers\[msg\.sender\]\) revert VerifierNotApproved/);
});

test("evaluation combines jurisdiction accreditation and risk without decrypting attributes", async () => {
  const solidity = await source();
  assert.match(solidity, /Nox\.eq\(/);
  assert.match(solidity, /Nox\.ge\(/);
  assert.match(solidity, /Nox\.select\(/);
  assert.match(solidity, /Nox\.allowPublicDecryption\(decision\)/);
  assert.doesNotMatch(solidity, /getJurisdiction|decryptAttribute|plaintext/);
});
