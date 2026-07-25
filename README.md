# Threshold

Confidential eligibility attestations for DeFi and RWA access.

Threshold adds a private eligibility layer to Ethereum Attestation Service. An approved issuer encrypts jurisdiction, risk score, and accreditation status with iExec Nox. EAS records the credential's issuer and Nox handles. An approved verifier can evaluate a narrow policy and reveal one boolean result. Raw attributes are never published.

## Status

- Local contract compilation: verified
- Contract and client tests: 9 passing
- Production browser build: verified
- Ethereum Sepolia deployment: live and RPC-verified
- Nox encrypted credential → EAS attestation → confidential predicate → public boolean: live and verified

Live contract: `0xe7896e613ae64b88ac93d66d7deadc20f342ce8d`

The full evidence packet is in [`CHAIN_VERIFICATION.md`](./CHAIN_VERIFICATION.md) and [`evidence/live-sepolia.json`](./evidence/live-sepolia.json).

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
- a policy result after an approved verifier requests public decryption

Threshold does not hide wallet addresses, transaction timing, attestation existence, or the final requested decision.

## Architecture

1. The issuer encrypts three `uint256` values with `@iexec-nox/handle` and binds the proofs to the Threshold contract.
2. `ThresholdEligibility.registerCredential` verifies the encrypted inputs and grants the contract and subject access to the handles.
3. The contract creates a native EAS attestation under a schema it registers during deployment.
4. An approved verifier calls `evaluate` with a public jurisdiction and minimum-risk policy.
5. Nox evaluates jurisdiction equality, risk threshold, and accreditation entirely over encrypted values.
6. Only the resulting `ebool` is made publicly decryptable.

## Stack

- Solidity 0.8.35
- `@iexec-nox/nox-protocol-contracts` 0.2.4
- `@iexec-nox/handle` 0.1.0-beta.13
- Ethereum Attestation Service contracts 1.8.0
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
functions=8
events=3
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
npm run deploy:sepolia
```

Set the resulting contract address for the web app:

```bash
cp .env.example .env.local
# set VITE_THRESHOLD_CONTRACT_ADDRESS
npm run build
```

The deployer is the initial issuer and verifier. It can authorize another verifier with `setVerifier`.

## Test limits

The local suite verifies the contract surface, Nox primitive composition, client input ordering, asynchronous decryption polling, artifact ABI, deployment bytecode, and production browser build.

The live Ethereum Sepolia run additionally proves Nox encryption, input-proof acceptance, native EAS attestation creation, encrypted predicate evaluation, and public decryption of the intended boolean. Re-running the live scripts requires a funded testnet signer and RPC URL; neither is committed.

## License

MIT
