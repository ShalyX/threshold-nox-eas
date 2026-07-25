# iExec Nox feedback

## What worked

- The Solidity API made the confidentiality boundary explicit. `fromExternal`, `allowThis`, `addViewer`, and `allowPublicDecryption` map cleanly to input validation, contract access, subject access, and intentional disclosure.
- Encrypted comparisons and `select` were enough to construct a multi-condition policy without decrypting intermediate values.
- `createViemHandleClient` fit naturally into a Viem-based browser application.
- The official encrypted-input examples were directly useful for binding ciphertext proofs to the target contract.

## What slowed implementation

- The package documentation and the installed package version do not always surface together in search results. A versioned compatibility table for `@iexec-nox/handle`, `@iexec-nox/nox-protocol-contracts`, Solidity, and Hardhat would reduce trial and error.
- Asynchronous public decryption needs a canonical frontend recipe. A mined transaction only confirms the request. The application still needs retry policy, terminal errors, and user-facing progress states.
- A small official example combining encrypted input, contract storage, predicate evaluation, and public decryption on Ethereum Sepolia would be more useful than separate primitive snippets.
- Local end-to-end execution depends on Docker. The docs should flag this before the local-network setup and explain what can still be validated without it.
- Network support information should expose canonical chain IDs, RPC expectations, gateway URLs, and contract addresses in one machine-readable file.

## API suggestions

1. Add `waitForPublicDecrypt(handle, options)` to the JS SDK with bounded retries and typed timeout errors.
2. Export supported-network metadata from the SDK so applications do not duplicate network constants.
3. Provide a typed helper for contract-argument tuples returned by `encryptInput`.
4. Publish a reference EAS integration showing how an attestation can store encrypted handles while preserving EAS composability.
5. Include one deployment smoke-test command that verifies the gateway, ACL, and decryption path on a supported public testnet.

## Documentation correction opportunity

The public-decryption guide should state explicitly that the revealed value is public after decryption. Applications should not describe it as verifier-private unless they use viewer ACLs and user decryption instead.
