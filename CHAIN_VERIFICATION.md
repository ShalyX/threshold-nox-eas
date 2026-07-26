# Ethereum Sepolia verification

Network: Ethereum Sepolia (`11155111`)

## V2 deployment

- Contract: [`0x8b5e290529e440e828ddd6399761c688db118355`](https://sepolia.etherscan.io/address/0x8b5e290529e440e828ddd6399761c688db118355)
- Deployment transaction: [`0xc6114d524d5b64573cfedb081c8001c629ee3d8271cbd999a0cac353752c4a15`](https://sepolia.etherscan.io/tx/0xc6114d524d5b64573cfedb081c8001c629ee3d8271cbd999a0cac353752c4a15)
- Block: `11355277`
- Deployer and verifier: `0x709F18F797347FbB8D53Fb60567892751dd14B11`
- EAS contract: `0xC2679fBD37d54388Ce493F1DB75320D236e1815e`
- Reused and constructor-validated schema UID: `0xdee570625cda7d35beecabaf2d457309f700ca421fe02ea3531f5a14a2d537f6`

## Runtime proof

`scripts/audit-sepolia.mjs` read the deployment and configuration from Sepolia and returned:

```text
THRESHOLD_V2_SEPOLIA_OK
runtime_bytes=5705
runtime_hash=0x0ba8da1151c8246c02db8458cd5d84977694d6a6b8825cc8ba0fc9766eb78148
normalized_runtime_hash=0x9e3ef9d89d030136f55b5cabfe9c7d54d8b4710542cf6c48d78cbb78322871be
runtime_match_outside_immutables=true
public_policy_verified=true
private_policy_verified=true
policy_acl_verified=true
```

The deployed runtime matches the current compiled runtime after masking only the expected immutable EAS, schema UID, and issuer slots.

## Live encrypted run

The complete machine-readable packet is [`evidence/live-sepolia-v2.json`](./evidence/live-sepolia-v2.json).

Credential issuance:

- Transaction: [`0xb355e1f3838cf76ce8b7ef521178e08097d50b45894b992932d79add8e59304b`](https://sepolia.etherscan.io/tx/0xb355e1f3838cf76ce8b7ef521178e08097d50b45894b992932d79add8e59304b)
- EAS attestation: [`0x5bfad6fa4e6128ab19220ef22058e0acb8d296df8b4af0d952057591200b4716`](https://sepolia.easscan.org/attestation/view/0x5bfad6fa4e6128ab19220ef22058e0acb8d296df8b4af0d952057591200b4716)
- Credential version: `2`

Public policy:

- Subject consent transaction: [`0x5d97b165a75360627ee87dccdda702544e766dc2d5970cc943693056e2dc6038`](https://sepolia.etherscan.io/tx/0x5d97b165a75360627ee87dccdda702544e766dc2d5970cc943693056e2dc6038)
- Evaluation transaction: [`0x35055c898cbaa81393e2956fa952938de8ab109150a807bd0dc40cda0c9c329f`](https://sepolia.etherscan.io/tx/0x35055c898cbaa81393e2956fa952938de8ab109150a807bd0dc40cda0c9c329f)
- Decision handle: `0x0000aa36a7000167b02ed58a130b7f43c3b4b1f8a97f0c8ed0de9acaa82f8058`
- Decrypted decision: `true`
- Cached evaluation transaction: [`0x1c28eb883268340da4173dbc4e62eff913af1f626161df417b473fb78f210155`](https://sepolia.etherscan.io/tx/0x1c28eb883268340da4173dbc4e62eff913af1f626161df417b473fb78f210155)
- Cached handle matched: `true`

Verifier-only policy:

- Evaluation transaction: [`0x6cfa5db310e7861949ea287d8969e851ca94486b229a3f6c636f4d49583cd91d`](https://sepolia.etherscan.io/tx/0x6cfa5db310e7861949ea287d8969e851ca94486b229a3f6c636f4d49583cd91d)
- Decision handle: `0x0000aa36a70001bb8872297e1763f5d8e748d207e3f52a57b746969206f7f921`
- Decrypted decision: `true`
- Publicly decryptable: `false`
- Approved verifier in viewers: `true`

The public and verifier-only policies deliberately use the same predicate. Their handles are different because the final encrypted boolean is policy-bound before ACL assignment. This prevents a public policy from accidentally publishing an equivalent verifier-only result.

## Disclosure boundary

The EAS attestation contains the issuer and encrypted handles, not plaintext jurisdiction, score, or accreditation.

Public-policy results require explicit subject consent. Consent can prevent future publication but cannot undo a result after public decryption.

Verifier-only Nox viewer grants are persistent for the generated handle. Removing verifier authorization blocks future evaluations, but it does not erase access already granted to an old handle. New credential versions and policy-bound handles prevent that historical disclosure from silently becoming a current decision.

Live command result:

```text
THRESHOLD_NOX_V2_E2E_OK
```
