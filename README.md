# Threshold

Confidential eligibility attestations for DeFi and RWA access.

Threshold adds a private eligibility layer to Ethereum Attestation Service. An approved issuer encrypts jurisdiction, risk score, and accreditation status with iExec Nox. EAS records the credential's issuer and Nox handles. An approved verifier can evaluate a narrow policy and reveal one boolean result. Raw attributes are never published.

## Status

- Local contract compilation: verified
- Contract and client tests: 43 passing
- Production browser build: verified
- Ethereum Sepolia deployment: live and RPC-verified
- Nox encrypted credential → EAS attestation → public and verifier-only policy decisions: live and verified

Live app: https://threshold-beige.vercel.app

Live contract: `0x8b5e290529e440e828ddd6399761c688db118355`

The full evidence packet is in [`CHAIN_VERIFICATION.md`](./CHAIN_VERIFICATION.md) and [`evidence/live-sepolia-v2.json`](./evidence/live-sepolia-v2.json).

## Why this exists

EAS private-data attestations can commit to hidden values, but low-cardinality fields remain vulnerable to guessing when implemented without adequate salts. Developers have also requested first-class private-data proof tooling:

- https://github.com/ethereum-attestation-service/eas-sdk/issues/33
- https://github.com/ethereum-attestation-service/eas-sdk/issues/64

Threshold uses confidential computation rather than publishing the attributes or relying on a guessable commitment alone.

## Disclosure boundary

Private:
- jurisdiction code
- risk score
- accreditation status

Public:
- EAS attestation UID
- Nox encrypted handles
- issuer and subject addresses
- a policy result only when the policy is public and the subject consented before evaluation

Threshold does not hide wallet addresses, transaction timing, attestation existence, or the final requested decision.

## Architecture

1. The issuer encrypts three `uint256` values with `@iexec-nox/handle` and binds the proofs to the Threshold contract.
2. `ThresholdEligibility.registerCredential` verifies the encrypted inputs and grants the contract and subject access to the handles.
3. The contract creates a native EAS attestation under an existing schema that the constructor validates exactly.
4. An approved verifier calls `evaluate` with an issuer-defined immutable policy ID.
5. Nox evaluates jurisdiction equality, risk threshold, and accreditation entirely over encrypted values.
6. The policy-bound `ebool` is either publicly decryptable after subject consent or restricted to that policy's approved verifier.

## Stack

- Solidity 0.8.35
- `@iexec-nox/nox-protocol-contracts` 0.2.4
- `@iexec-nox/handle` 0.1.0-beta.13
- Ethereum Attestation Service contracts 1.9.0
- Hardhat 3.8.0
- React 19, Vite 7, Viem 2

## Local verification

Requirements: Node.js 22+ and npm.

```bash
npm install
npm run check
```

Expected contract evidence includes:

```text
THRESHOLD_CONTRACT_OK
functions=18
events=7
bytecode_bytes=...
```

Run the browser app:

```bash
npm run dev
```

The landing page is `/`. The product is `/app`.

## Sepolia deployment

The official EAS Sepolia contract is configured in the deployment script:

`0xC2679fBD37d54388Ce493F1DB75320D236e1815e`

Use a dedicated funded testnet wallet. Never commit its key.

```bash
export SEPOLIA_RPC_URL='https://...'
export SEPOLIA_DEPLOYER_PRIVATE_KEY='0x...'
export THRESHOLD_DEPLOY_MODE='fresh'
npm run deploy:sepolia
```

Set the resulting contract address for the web app:

```bash
cp .env.example .env.local
# set VITE_THRESHOLD_CONTRACT_ADDRESS
npm run build
```

The deployer is the initial issuer and verifier. It can authorize another verifier globally with `setVerifier` and per policy with `setPolicyVerifier`. A global disable does not erase policy grants; re-enabling the same address reactivates its existing policy grants. Remove obsolete policy grants explicitly before re-enabling an address. Use `THRESHOLD_DEPLOY_MODE=resume` to continue from the transaction-by-transaction checkpoint, then run the Sepolia audit before treating the deployment as configured.

## Test limits

The local suite verifies the contract surface, policy-scoped ACLs, subject consent, policy-bound encrypted decisions, client evidence binding, account/chain race fencing, durable transaction recovery, resumable deployment, artifact ABI, deployment bytecode, and production browser build.

The live Ethereum Sepolia run additionally proves Nox encryption, input-proof acceptance, native EAS attestation creation, subject-approved public decryption, cached evaluation, distinct policy-bound handles, and verifier-only decryption with a non-public ACL. Re-running the live scripts requires a funded testnet signer and RPC URL; neither is committed.

Nox viewer grants are persistent for handles already disclosed. Revoking a verifier prevents future evaluations but cannot erase historical access to an old handle. Public decryption is also irreversible after publication. Subject consent is durable per policy and persists across credential reissues until the subject explicitly revokes it.

## License

MIT
