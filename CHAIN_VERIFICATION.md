# Ethereum Sepolia verification

Network: Ethereum Sepolia (`11155111`)

## Deployment

- Contract: [`0xe7896e613ae64b88ac93d66d7deadc20f342ce8d`](https://sepolia.etherscan.io/address/0xe7896e613ae64b88ac93d66d7deadc20f342ce8d)
- Deployment transaction: [`0x7641316822457653238a5ea026cc6bd02fb6b15e058f6bf2e6f53f4089da1c81`](https://sepolia.etherscan.io/tx/0x7641316822457653238a5ea026cc6bd02fb6b15e058f6bf2e6f53f4089da1c81)
- Block: `11350859`
- Deployer: `0x709f18f797347fbb8d53fb60567892751dd14b11`
- EAS contract: `0xC2679fBD37d54388Ce493F1DB75320D236e1815e`
- Registered schema UID: `0xdee570625cda7d35beecabaf2d457309f700ca421fe02ea3531f5a14a2d537f6`

## Runtime proof

RPC readback produced:

```text
runtime_bytes=3317
runtime_hash=0xda355826ad1deca28b12079504dbc36b4d6b6b261b10e56a20ad9d8ee0da72d9
normalized_runtime_hash=0xf5596fff7dcb0a3e8ebd69410a1831e86058c8edff5596db8d837b4fb58531c7
runtime_match_outside_immutables=true
selector_evaluate=0x41a33c36
selector_setVerifier=0xac9b5671
```

The deployed runtime is an exact match to the compiled runtime after masking the expected immutable EAS, schema UID, and issuer slots. Receipt status, contract address, EAS address, schema UID, issuer, initial verifier authorization, and critical selectors were read directly through Sepolia RPC by `scripts/audit-sepolia.mjs`.

## Live Nox → EAS → decision run

Credential issuance transaction:

[`0x8992d0edfa116ac854a44b423a352abbcf0c211949193cb49616a02969cf71ac`](https://sepolia.etherscan.io/tx/0x8992d0edfa116ac854a44b423a352abbcf0c211949193cb49616a02969cf71ac)

EAS attestation:

[`0xf371ba0ef4008602fd5baa9603ca80333a747f2f4fb478ac09f31e5805bfbe99`](https://sepolia.easscan.org/attestation/view/0xf371ba0ef4008602fd5baa9603ca80333a747f2f4fb478ac09f31e5805bfbe99)

Encrypted handles:

```text
jurisdiction=0x0000aa36a723011221d6b37d66f0d21ca7e00ee3846d8e48f423b72f9ef27ec7
risk=0x0000aa36a72301df09f3a098c3c58dda018f52ced4b0023602d2da3c15b5052b
accredited=0x0000aa36a72301ba8b5c7584ec8c004100c439df8a73e1c4dba8d4eb01a29335
```

RPC EAS readback confirmed:

```text
valid=true
schema=0xdee570625cda7d35beecabaf2d457309f700ca421fe02ea3531f5a14a2d537f6
recipient=0x709F18F797347FbB8D53Fb60567892751dd14B11
attester=0xe7896e613Ae64b88ac93D66d7DEadc20F342cE8D
issuer=0x709F18F797347FbB8D53Fb60567892751dd14B11
```

Policy evaluation transaction:

[`0x4b6130ed7d10e224a49b4b8ecae4add622f5c7ffae24943b720e8368ea8f5c46`](https://sepolia.etherscan.io/tx/0x4b6130ed7d10e224a49b4b8ecae4add622f5c7ffae24943b720e8368ea8f5c46)

Policy:

```text
expected jurisdiction=840
minimum risk=70
accreditation required=true
```

Nox decision handle:

`0x0000aa36a70001c5259f4fc871bbae1d001cd9042809bcff3f8037b749aec7bd`

Public decryption result:

```text
eligible=true
THRESHOLD_NOX_E2E_OK
```

The plaintext jurisdiction, risk, and accreditation values do not appear in the EAS attestation data. The attestation contains the issuer and encrypted handles. The verifier request reveals the policy parameters and final boolean result.
