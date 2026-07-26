import { useEffect, useMemo, useRef, useState } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeEventLog,
  decodeFunctionData,
  isAddress,
  type Address,
  type Hash,
} from "viem";
import { sepolia } from "viem/chains";
import type { Handle } from "@iexec-nox/handle";
import artifact from "../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json";
import {
  buildRegisterArgs,
  clearPendingDecision,
  decisionLabel,
  encryptCredential,
  loadPendingDecision,
  loadPendingIssuance,
  loadPendingOperationFragment,
  pendingDecisionKey,
  pendingIssuanceKey,
  pendingOperationFragment,
  savePendingDecision,
  savePendingIssuance,
  validateConnectedSession,
  validateDecisionEvidence,
  waitForDecision,
  withExclusiveSubmission,
} from "./lib/credential.mjs";

const configuredAddress = import.meta.env.VITE_THRESHOLD_CONTRACT_ADDRESS
  ?? "0x8b5e290529e440e828ddd6399761c688db118355";
const contractAddress = isAddress(configuredAddress)
  ? (configuredAddress as Address)
  : undefined;
const abi = artifact.abi;

type ConnectedClients = {
  account: Address;
  // The concrete injected transport and account generics are established in connect().
  // Keeping this boundary structural avoids widening the chain to undefined in React state.
  walletClient: any;
  publicClient: any;
  handleClient: Awaited<ReturnType<(typeof import("@iexec-nox/handle"))["createViemHandleClient"]>>;
};

type Notice = { kind: "idle" | "working" | "success" | "error"; text: string };
type PolicyView = {
  expectedJurisdiction: bigint;
  minimumRiskScore: bigint;
  requiresAccreditation: boolean;
  publicResult: boolean;
  initialized: boolean;
};
type PendingDecision = {
  transactionHash: Hash;
  subject: Address;
  policyId: string;
};
type PendingIssuance = {
  transactionHash: Hash;
  subject: Address;
};
type ConnectedRole = {
  issuer: boolean;
  verifier: boolean;
  policyVerifier: boolean;
};
type DecisionIdentity = {
  eligible: boolean;
  subject: Address;
  policyId: bigint;
  credentialVersion: bigint;
  transactionHash: Hash;
  publicResult: boolean;
};

function short(value?: string) {
  return value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "";
}

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 7.5h20M6 24.5h20" />
      <path d="M10 7.5v17M22 7.5v17" />
      <path className="mark-signal" d="M10 16h12" />
      <circle cx="16" cy="16" r="2.5" />
    </svg>
  );
}

function Shell({ children, connected, onConnect }: {
  children: React.ReactNode;
  connected?: Address;
  onConnect?: () => void;
}) {
  return (
    <>
      <header className="topbar">
        <a className="brand" href="/" aria-label="Threshold home">
          <BrandMark />
          <span>Threshold</span>
        </a>
        <nav aria-label="Primary">
          <a href="/app">App</a>
          <a href="https://docs.iex.ec/nox-protocol/getting-started/welcome" target="_blank" rel="noreferrer">Nox docs</a>
          {onConnect && (
            <button className="wallet-button" onClick={onConnect}>
              {connected ? short(connected) : "Connect wallet"}
            </button>
          )}
        </nav>
      </header>
      {children}
    </>
  );
}

function Landing() {
  return (
    <Shell>
      <main className="landing-canvas">
        <section className="manifesto">
          <div className="manifesto-meta">
            <span>Confidential eligibility</span>
            <span>Live on Ethereum Sepolia</span>
          </div>
          <h1>
            <span>The chain</span>
            <span>only gets</span>
            <em>the answer.</em>
          </h1>
          <div className="manifesto-foot">
            <p>
              Threshold lets protocols ask whether a wallet qualifies without receiving the record that proves it.
            </p>
            <div className="manifesto-actions">
              <a className="cross-link" href="/app"><span>Cross the threshold</span><b aria-hidden="true">↗</b></a>
              <a className="proof-link" href="https://sepolia.easscan.org/attestation/view/0x5bfad6fa4e6128ab19220ef22058e0acb8d296df8b4af0d952057591200b4716" target="_blank" rel="noreferrer">Inspect the live attestation</a>
            </div>
          </div>
        </section>

        <section className="aperture-story" aria-label="Three encrypted attributes become one public eligibility decision">
          <div className="private-field">
            <span className="field-caption">Kept inside Nox</span>
            <div className="attribute-cloud" aria-hidden="true">
              <span>JURISDICTION</span>
              <span>RISK 78</span>
              <span>ACCREDITED</span>
            </div>
          </div>
          <div className="aperture-neck" aria-hidden="true">
            <i /><i /><i />
            <span>Threshold</span>
          </div>
          <div className="public-field">
            <span className="field-caption">Released to the protocol</span>
            <strong>Eligible</strong>
            <small>One boolean · publicly decryptable</small>
          </div>
        </section>

        <section className="proof-ledger">
          <div className="ledger-title">
            <span>Executed, not illustrated</span>
            <h2>A real private record crossed this boundary.</h2>
          </div>
          <div className="ledger-facts">
            <a href="https://sepolia.etherscan.io/tx/0xb355e1f3838cf76ce8b7ef521178e08097d50b45894b992932d79add8e59304b" target="_blank" rel="noreferrer"><span>Encrypted credential</span><strong>0xb355…304b</strong></a>
            <a href="https://sepolia.easscan.org/attestation/view/0x5bfad6fa4e6128ab19220ef22058e0acb8d296df8b4af0d952057591200b4716" target="_blank" rel="noreferrer"><span>EAS attestation</span><strong>0x5bfa…4716</strong></a>
            <a href="https://sepolia.etherscan.io/tx/0x6cfa5db310e7861949ea287d8969e851ca94486b229a3f6c636f4d49583cd91d" target="_blank" rel="noreferrer"><span>Verifier-only evaluation</span><strong>Eligible ↗</strong></a>
          </div>
        </section>
      </main>
    </Shell>
  );
}

function ProductApp() {
  const [clients, setClients] = useState<ConnectedClients>();
  const [mode, setMode] = useState<"issue" | "verify">("issue");
  const [subject, setSubject] = useState("");
  const [jurisdiction, setJurisdiction] = useState("840");
  const [riskScore, setRiskScore] = useState("78");
  const [accredited, setAccredited] = useState(true);
  const [policyId, setPolicyId] = useState("1");
  const [policy, setPolicy] = useState<PolicyView>();
  const [role, setRole] = useState<ConnectedRole>({ issuer: false, verifier: false, policyVerifier: false });
  const [pendingDecision, setPendingDecision] = useState<PendingDecision>();
  const [pendingIssuance, setPendingIssuance] = useState<PendingIssuance>();
  const [unresolvedWriteKey, setUnresolvedWriteKey] = useState<string>();
  const [notice, setNotice] = useState<Notice>({ kind: "idle", text: "" });
  const operationRef = useRef(0);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const [txHash, setTxHash] = useState<Hash>();
  const [easUID, setEasUID] = useState<Hash>();
  const [decisionHandle, setDecisionHandle] = useState<Hash>();
  const [decision, setDecision] = useState<DecisionIdentity>();

  const ready = Boolean(contractAddress);
  const canRun = Boolean(
    clients
      && contractAddress
      && isAddress(subject),
  );
  const explorerLink = useMemo(
    () => txHash ? `https://sepolia.etherscan.io/tx/${txHash}` : undefined,
    [txHash],
  );

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider?.on) return;
    const invalidateSession = () => {
      operationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = undefined;
      busyRef.current = false;
      setClients(undefined);
      setRole({ issuer: false, verifier: false, policyVerifier: false });
      setPendingDecision(undefined);
      setPendingIssuance(undefined);
      setUnresolvedWriteKey(undefined);
      setPolicy(undefined);
      setTxHash(undefined);
      setEasUID(undefined);
      setDecisionHandle(undefined);
      setDecision(undefined);
      setNotice({ kind: "error", text: "Wallet account or network changed. Reconnect to continue safely." });
    };
    provider.on("accountsChanged", invalidateSession);
    provider.on("chainChanged", invalidateSession);
    return () => {
      provider.removeListener?.("accountsChanged", invalidateSession);
      provider.removeListener?.("chainChanged", invalidateSession);
    };
  }, []);

  async function connect() {
    let operationId: number | undefined;
    try {
      if (!window.ethereum) throw new Error("Install a browser wallet to continue.");
      setNotice({ kind: "working", text: "Connecting to Ethereum Sepolia…" });
      const transport = custom(window.ethereum);
      const walletClient = createWalletClient({ chain: sepolia, transport });
      await walletClient.requestAddresses();
      await walletClient.switchChain({ id: sepolia.id });
      operationId = ++operationRef.current;
      const [account] = await walletClient.getAddresses();
      if (!account) throw new Error("No wallet account is connected.");
      const connectedWallet = createWalletClient({ account, chain: sepolia, transport });
      const publicClient = createPublicClient({ chain: sepolia, transport });
      const { createViemHandleClient } = await import("@iexec-nox/handle");
      const handleClient = await createViemHandleClient(connectedWallet);
      const connected = { account, walletClient: connectedWallet, publicClient, handleClient };
      const [issuerAddress, verifier, policyVerifier] = contractAddress
        ? await Promise.all([
            publicClient.readContract({ address: contractAddress, abi, functionName: "issuer" }) as Promise<Address>,
            publicClient.readContract({ address: contractAddress, abi, functionName: "verifiers", args: [account] }) as Promise<boolean>,
            publicClient.readContract({ address: contractAddress, abi, functionName: "policyVerifiers", args: [1n, account] }) as Promise<boolean>,
          ])
        : ["0x0000000000000000000000000000000000000000" as Address, false, false];
      const [currentAccounts, chainId] = await Promise.all([
        walletClient.getAddresses(),
        publicClient.getChainId(),
      ]);
      validateConnectedSession({
        operationId,
        currentOperationId: operationRef.current,
        expectedAccount: account,
        currentAccounts,
        chainId,
        expectedChainId: sepolia.id,
      });
      clearEvidence();
      setPendingDecision(undefined);
      setPendingIssuance(undefined);
      setUnresolvedWriteKey(undefined);
      setPolicy(undefined);
      setClients(connected);
      setRole({
        issuer: issuerAddress.toLowerCase() === account.toLowerCase(),
        verifier,
        policyVerifier,
      });
      if (contractAddress) {
        const fragmentCandidate = loadPendingOperationFragment(window.location.hash) as
          | ({ kind: "decision"; contract: Address; account: Address; chainId: number } & PendingDecision)
          | ({ kind: "issuance"; contract: Address; account: Address; chainId: number } & PendingIssuance)
          | undefined;
        const fragmentRecovery = fragmentCandidate
          && fragmentCandidate.chainId === sepolia.id
          && fragmentCandidate.contract.toLowerCase() === contractAddress.toLowerCase()
          && fragmentCandidate.account.toLowerCase() === account.toLowerCase()
          ? fragmentCandidate
          : undefined;
        const storedIssuance = loadPendingIssuance(
          localStorage,
          pendingIssuanceKey(contractAddress, account, sepolia.id),
        ) as PendingIssuance | undefined;
        const storedDecision = loadPendingDecision(
          localStorage,
          pendingDecisionKey(contractAddress, account, sepolia.id),
        ) as PendingDecision | undefined;
        const issuanceKey = pendingIssuanceKey(contractAddress, account, sepolia.id);
        const decisionKey = pendingDecisionKey(contractAddress, account, sepolia.id);
        const unresolvedKey = localStorage.getItem(issuanceKey) && !storedIssuance
          ? issuanceKey
          : localStorage.getItem(decisionKey) && !storedDecision
            ? decisionKey
            : undefined;
        if (unresolvedKey) {
          setUnresolvedWriteKey(unresolvedKey);
          setNotice({ kind: "error", text: "An unresolved wallet submission lock was found. Inspect wallet activity before clearing it." });
          return;
        }
        const recoveredOperation = (storedIssuance ? { kind: "issuance" as const, ...storedIssuance } : undefined)
          ?? (storedDecision ? { kind: "decision" as const, ...storedDecision } : undefined)
          ?? fragmentRecovery;
        if (recoveredOperation?.kind === "decision") {
          setPendingDecision(recoveredOperation);
          setSubject(recoveredOperation.subject);
          setPolicyId(recoveredOperation.policyId);
          setMode("verify");
          setNotice({ kind: "error", text: "An unverified decision recovery candidate was found. Validate it without sending another transaction." });
          return;
        }
        if (recoveredOperation?.kind === "issuance") {
          setPendingIssuance(recoveredOperation);
          setSubject(recoveredOperation.subject);
          setMode("issue");
          setNotice({ kind: "error", text: "An unverified issuance recovery candidate was found. Validate it without sending another transaction." });
          return;
        }
      }
      setNotice({ kind: "success", text: "Wallet connected to Ethereum Sepolia." });
    } catch (error) {
      if (operationId === undefined || operationRef.current === operationId) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Wallet connection failed." });
      }
    }
  }

  function clearEvidence() {
    setTxHash(undefined);
    setEasUID(undefined);
    setDecisionHandle(undefined);
    setDecision(undefined);
  }

  async function assertCurrentSession(operationId: number, connected = clients) {
    if (!connected) throw new Error("Wallet session is no longer connected.");
    const [currentAccounts, chainId] = await Promise.all([
      connected.walletClient.getAddresses(),
      connected.publicClient.getChainId(),
    ]);
    validateConnectedSession({
      operationId,
      currentOperationId: operationRef.current,
      expectedAccount: connected.account,
      currentAccounts,
      chainId,
      expectedChainId: sepolia.id,
    });
  }

  async function withSubmissionLock<T>(connected: ConnectedClients, action: () => Promise<T>) {
    const name = `threshold:submit:${sepolia.id}:${contractAddress?.toLowerCase()}:${connected.account.toLowerCase()}`;
    return withExclusiveSubmission(navigator.locks, name, action);
  }

  async function assertNoStoredSubmission(operationId: number, connected: ConnectedClients) {
    if (!contractAddress) throw new Error("Threshold contract is not configured.");
    await assertCurrentSession(operationId, connected);
    const issuanceKey = pendingIssuanceKey(contractAddress, connected.account, sepolia.id);
    const decisionKey = pendingDecisionKey(contractAddress, connected.account, sepolia.id);
    const rawIssuance = localStorage.getItem(issuanceKey);
    const rawDecision = localStorage.getItem(decisionKey);
    const issuance = loadPendingIssuance(localStorage, issuanceKey);
    const decisionRecovery = loadPendingDecision(localStorage, decisionKey);
    await assertCurrentSession(operationId, connected);
    if (issuance) {
      installRecoveryFragment("issuance", issuance, connected);
      setPendingIssuance(issuance);
      throw new Error("A submitted credential transaction must be recovered or discarded before another write.");
    }
    if (decisionRecovery) {
      installRecoveryFragment("decision", decisionRecovery, connected);
      setPendingDecision(decisionRecovery);
      throw new Error("A submitted eligibility transaction must be recovered or discarded before another write.");
    }
    if (rawIssuance || rawDecision) {
      setUnresolvedWriteKey(rawIssuance ? issuanceKey : decisionKey);
      throw new Error("An unresolved wallet submission lock exists. Inspect wallet activity before clearing it.");
    }
  }

  function reserveSubmission(key: string, kind: "issuance" | "decision", submittedSubject: Address, selectedPolicyId?: string) {
    const sentinel = JSON.stringify({
      status: "submitting",
      kind,
      subject: submittedSubject,
      policyId: selectedPolicyId ?? null,
      createdAt: new Date().toISOString(),
    });
    localStorage.setItem(key, sentinel);
    if (localStorage.getItem(key) !== sentinel) {
      throw new Error("Could not reserve durable recovery state before wallet submission.");
    }
  }

  function clearUnresolvedWrite() {
    if (!unresolvedWriteKey || busyRef.current) return;
    try {
      localStorage.removeItem(unresolvedWriteKey);
      if (localStorage.getItem(unresolvedWriteKey) !== null) {
        throw new Error("The unresolved write lock could not be removed from durable storage.");
      }
      setUnresolvedWriteKey(undefined);
      setNotice({ kind: "idle", text: "Unresolved write lock cleared. Confirm that no prior wallet transaction is pending before submitting again." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "The unresolved write lock could not be cleared." });
    }
  }

  function installRecoveryFragment(
    kind: "decision" | "issuance",
    pending: PendingDecision | PendingIssuance,
    connected = clients,
  ) {
    if (!connected || !contractAddress) throw new Error("Cannot scope recovery without a connected wallet.");
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${pendingOperationFragment(kind, pending, {
      contract: contractAddress,
      account: connected.account,
      chainId: sepolia.id,
    })}`);
  }

  function clearRecoveryFragment() {
    if (window.location.hash.startsWith("#threshold-recovery=")) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  }

  async function readPolicy(selectedPolicyId: string, operationId = operationRef.current) {
    if (!clients || !contractAddress) throw new Error("Connect a Sepolia wallet first.");
    const connected = clients;
    const [raw, policyVerifier] = await Promise.all([
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "policies",
        args: [BigInt(selectedPolicyId)],
      }) as Promise<readonly [bigint, bigint, boolean, boolean, boolean]>,
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "policyVerifiers",
        args: [BigInt(selectedPolicyId), connected.account],
      }) as Promise<boolean>,
    ]);
    await assertCurrentSession(operationId, connected);
    const selected = {
      expectedJurisdiction: raw[0],
      minimumRiskScore: raw[1],
      requiresAccreditation: raw[2],
      publicResult: raw[3],
      initialized: raw[4],
    };
    if (!selected.initialized) throw new Error(`Policy ${selectedPolicyId} does not exist.`);
    setPolicy(selected);
    setRole((current) => ({ ...current, policyVerifier }));
    return selected;
  }

  function decisionHandleFromReceipt(receipt: any, pending: PendingDecision) {
    const connectedAccount = clients?.account;
    if (!connectedAccount || !contractAddress) throw new Error("Connect the verifier wallet to recover this decision.");
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true });
        if (decoded.eventName === "EligibilityRequested") {
          const args = decoded.args as unknown as {
            subject: Address;
            verifier: Address;
            policyId: bigint;
            credentialVersion: bigint;
            decisionHandle: Hash;
          };
          if (args.subject.toLowerCase() !== pending.subject.toLowerCase()) {
            throw new Error("Recovered transaction subject does not match the pending request.");
          }
          if (args.verifier.toLowerCase() !== connectedAccount.toLowerCase()) {
            throw new Error("Recovered transaction verifier does not match the connected wallet.");
          }
          if (args.policyId !== BigInt(pending.policyId)) {
            throw new Error("Recovered transaction policy does not match the pending request.");
          }
          return { ...args, address: log.address };
        }
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Recovered transaction")) throw error;
      }
    }
    return undefined;
  }

  async function resolveDecision(
    identity: { subject: Address; policyId: bigint; credentialVersion: bigint; decisionHandle: Hash },
    transactionHash: Hash,
    publicResult: boolean,
    operationId: number,
    signal: AbortSignal,
    connected: ConnectedClients,
  ) {
    if (!contractAddress) throw new Error("Connect the verifier wallet to recover this decision.");
    const key = pendingDecisionKey(contractAddress, connected.account, sepolia.id);
    const decrypt = publicResult
      ? connected.handleClient.publicDecrypt
      : connected.handleClient.decrypt;
    const result = await waitForDecision(
      (value: Handle<"bool">) => decrypt.call(connected.handleClient, value),
      identity.decisionHandle as Handle<"bool">,
      {
        attempts: 6,
        initialDelayMs: 1_000,
        maxDelayMs: 16_000,
        signal,
      },
    );
    await assertCurrentSession(operationId, connected);
    setDecision({
      eligible: result.value === true,
      subject: identity.subject,
      policyId: identity.policyId,
      credentialVersion: identity.credentialVersion,
      transactionHash,
      publicResult,
    });
    clearPendingDecision(localStorage, key);
    clearRecoveryFragment();
    setPendingDecision(undefined);
    setNotice({ kind: "success", text: publicResult
      ? "Nox returned the policy's public decision without exposing the credential."
      : "Nox returned the decision only to this approved verifier."
    });
  }

  async function completePendingDecision(pending: PendingDecision, operationId: number, signal: AbortSignal) {
    if (!clients || !contractAddress) throw new Error("Connect the verifier wallet to recover this decision.");
    const connected = clients;
    const selectedPolicy = await readPolicy(pending.policyId, operationId);
    const [globallyAllowed, policyAllowed] = await Promise.all([
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "verifiers",
        args: [connected.account],
      }) as Promise<boolean>,
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "policyVerifiers",
        args: [BigInt(pending.policyId), connected.account],
      }) as Promise<boolean>,
    ]);
    await assertCurrentSession(operationId, connected);
    if (!globallyAllowed || !policyAllowed) throw new Error(`This verifier is no longer authorized for policy ${pending.policyId}.`);

    const [receipt, transaction] = await Promise.all([
      connected.publicClient.waitForTransactionReceipt({ hash: pending.transactionHash }),
      connected.publicClient.getTransaction({ hash: pending.transactionHash }),
    ]);
    const decodedCall = decodeFunctionData({ abi, data: transaction.input });
    const event = decisionHandleFromReceipt(receipt, pending);
    if (!event) throw new Error("The transaction mined without a matching eligibility event.");
    const [currentCredentialVersion, decisionRecord] = await Promise.all([
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "credentialVersion",
        args: [pending.subject],
      }) as Promise<bigint>,
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "decisionFor",
        args: [pending.subject, event.credentialVersion, BigInt(pending.policyId)],
      }) as Promise<readonly [Hash, boolean]>,
    ]);
    const identity = validateDecisionEvidence({
      transaction: {
        to: transaction.to,
        from: transaction.from,
        functionName: decodedCall.functionName,
        args: decodedCall.args,
      },
      receipt,
      event,
      currentCredentialVersion,
      decisionRecord,
    }, {
      contract: contractAddress,
      verifier: connected.account,
      subject: pending.subject,
      policyId: BigInt(pending.policyId),
    }) as { subject: Address; policyId: bigint; credentialVersion: bigint; decisionHandle: Hash };
    await assertCurrentSession(operationId, connected);
    setTxHash(pending.transactionHash);
    setDecisionHandle(identity.decisionHandle);
    setNotice({ kind: "working", text: "Transaction confirmed. Waiting for the Nox computation…" });
    await resolveDecision(identity, pending.transactionHash, selectedPolicy.publicResult, operationId, signal, connected);
  }

  async function resumeDecision() {
    if (!pendingDecision || busyRef.current) return;
    busyRef.current = true;
    const operationId = ++operationRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setNotice({ kind: "working", text: "Recovering the submitted transaction and Nox decision…" });
    try {
      await completePendingDecision(pendingDecision, operationId, controller.signal);
    } catch (error) {
      if (operationRef.current === operationId) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "The decision is still unavailable." });
      }
    } finally {
      if (operationRef.current === operationId) busyRef.current = false;
    }
  }

  function discardPendingDecision() {
    if (!pendingDecision || !clients || !contractAddress || busyRef.current) return;
    clearPendingDecision(localStorage, pendingDecisionKey(contractAddress, clients.account, sepolia.id));
    clearRecoveryFragment();
    setPendingDecision(undefined);
    setDecisionHandle(undefined);
    setTxHash(undefined);
    setNotice({ kind: "idle", text: "Pending recovery discarded. No on-chain transaction was reversed." });
  }

  async function completePendingIssuance(pending: PendingIssuance, operationId: number) {
    if (!clients || !contractAddress) throw new Error("Connect the issuer wallet to recover this issuance.");
    const connected = clients;
    const [receipt, transaction] = await Promise.all([
      connected.publicClient.waitForTransactionReceipt({ hash: pending.transactionHash }),
      connected.publicClient.getTransaction({ hash: pending.transactionHash }),
    ]);
    if (receipt.status !== "success") throw new Error("The credential transaction reverted.");
    if (
      receipt.to?.toLowerCase() !== contractAddress.toLowerCase() ||
      transaction.to?.toLowerCase() !== contractAddress.toLowerCase()
    ) throw new Error("Recovered issuance was not sent to the Threshold contract.");
    if (
      receipt.from.toLowerCase() !== connected.account.toLowerCase() ||
      transaction.from.toLowerCase() !== connected.account.toLowerCase()
    ) throw new Error("Recovered issuance was submitted by a different wallet.");
    const decodedCall = decodeFunctionData({ abi, data: transaction.input });
    if (
      decodedCall.functionName !== "registerCredential" ||
      (decodedCall.args?.[0] as Address | undefined)?.toLowerCase() !== pending.subject.toLowerCase()
    ) throw new Error("Recovered issuance calldata does not match the pending subject.");

    let registered: { subject: Address; easUID: Hash; version: bigint } | undefined;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== contractAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true });
        if (decoded.eventName === "CredentialRegistered") {
          registered = decoded.args as typeof registered;
          break;
        }
      } catch {
        // Ignore unrelated application logs.
      }
    }
    if (!registered || registered.subject.toLowerCase() !== pending.subject.toLowerCase()) {
      throw new Error("The transaction mined without a matching credential registration event.");
    }
    const [uid, version] = await Promise.all([
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "credentialAttestation",
        args: [pending.subject],
      }) as Promise<Hash>,
      connected.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "credentialVersion",
        args: [pending.subject],
      }) as Promise<bigint>,
    ]);
    if (uid.toLowerCase() !== registered.easUID.toLowerCase() || version !== registered.version) {
      throw new Error("Credential readback did not match the mined event.");
    }
    await assertCurrentSession(operationId, connected);
    clearPendingDecision(localStorage, pendingIssuanceKey(contractAddress, connected.account, sepolia.id));
    clearRecoveryFragment();
    setPendingIssuance(undefined);
    setTxHash(pending.transactionHash);
    setEasUID(uid);
    setNotice({ kind: "success", text: "Credential encrypted and attested on Ethereum Sepolia." });
  }

  async function resumeIssuance() {
    if (!pendingIssuance || busyRef.current) return;
    busyRef.current = true;
    const operationId = ++operationRef.current;
    setNotice({ kind: "working", text: "Recovering the submitted credential transaction…" });
    try {
      await completePendingIssuance(pendingIssuance, operationId);
    } catch (error) {
      if (operationRef.current === operationId) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Credential issuance recovery failed." });
      }
    } finally {
      if (operationRef.current === operationId) busyRef.current = false;
    }
  }

  function discardPendingIssuance() {
    if (!pendingIssuance || !clients || !contractAddress || busyRef.current) return;
    clearPendingDecision(localStorage, pendingIssuanceKey(contractAddress, clients.account, sepolia.id));
    clearRecoveryFragment();
    setPendingIssuance(undefined);
    setTxHash(undefined);
    setNotice({ kind: "idle", text: "Pending issuance recovery discarded. No on-chain transaction was reversed." });
  }

  async function issueCredential(event: React.FormEvent) {
    event.preventDefault();
    if (!clients || !contractAddress || !isAddress(subject) || busyRef.current) return;
    if (pendingIssuance || pendingDecision) return;
    const connected = clients;
    const submittedSubject = subject as Address;
    busyRef.current = true;
    const operationId = ++operationRef.current;
    clearEvidence();
    try {
      await withSubmissionLock(connected, async () => {
        await assertNoStoredSubmission(operationId, connected);
        const currentIssuer = await connected.publicClient.readContract({
          address: contractAddress,
          abi,
          functionName: "issuer",
        }) as Address;
        await assertCurrentSession(operationId, connected);
        if (currentIssuer.toLowerCase() !== connected.account.toLowerCase()) {
          throw new Error("This wallet is no longer the credential issuer.");
        }
        setNotice({ kind: "working", text: "Encrypting three attributes inside the Nox gateway…" });
        const encrypted = await encryptCredential(connected.handleClient, contractAddress, {
          jurisdiction: BigInt(jurisdiction),
          riskScore: BigInt(riskScore),
          accredited,
        });
        await assertCurrentSession(operationId, connected);
        setNotice({ kind: "working", text: "Writing the Nox handles into an EAS attestation…" });
        const issuanceKey = pendingIssuanceKey(contractAddress, connected.account, sepolia.id);
        reserveSubmission(issuanceKey, "issuance", submittedSubject);
        setUnresolvedWriteKey(issuanceKey);
        const hash = await connected.walletClient.writeContract({
          account: connected.account,
          address: contractAddress,
          abi,
          functionName: "registerCredential",
          args: buildRegisterArgs(submittedSubject, encrypted),
        });
        const submitted: PendingIssuance = {
          transactionHash: hash,
          subject: submittedSubject,
        };
        try {
          const persisted = savePendingIssuance(
            localStorage,
            issuanceKey,
            submitted,
          );
          if (!persisted) throw new Error("Transaction submitted, but durable issuance recovery could not replace the write lock.");
        } finally {
          installRecoveryFragment("issuance", submitted, connected);
        }
        setUnresolvedWriteKey(undefined);
        await assertCurrentSession(operationId, connected);
        setTxHash(hash);
        setPendingIssuance(submitted);
        setNotice({ kind: "working", text: "Credential transaction submitted. Waiting for Sepolia confirmation…" });
        await completePendingIssuance(submitted, operationId);
      });
    } catch (error) {
      if (operationRef.current === operationId) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Credential issuance failed." });
      }
    } finally {
      if (operationRef.current === operationId) busyRef.current = false;
    }
  }

  async function consentToPublicResult() {
    if (!clients || !contractAddress || !isAddress(subject) || busyRef.current) return;
    if (clients.account.toLowerCase() !== subject.toLowerCase()) {
      setNotice({ kind: "error", text: "The subject wallet must connect and approve public disclosure itself." });
      return;
    }
    const connected = clients;
    const selectedPolicyId = policyId;
    busyRef.current = true;
    const operationId = ++operationRef.current;
    try {
      await withSubmissionLock(connected, async () => {
        await assertNoStoredSubmission(operationId, connected);
        const selectedPolicy = await readPolicy(selectedPolicyId, operationId);
        if (!selectedPolicy.publicResult) throw new Error(`Policy ${selectedPolicyId} is verifier-only and does not require public consent.`);
        await assertCurrentSession(operationId, connected);
        setNotice({ kind: "working", text: `Recording subject consent for irreversible public disclosure under policy ${selectedPolicyId}…` });
        const hash = await connected.walletClient.writeContract({
          account: connected.account,
          address: contractAddress,
          abi,
          functionName: "setPublicResultConsent",
          args: [BigInt(selectedPolicyId), true],
        });
        await assertCurrentSession(operationId, connected);
        setTxHash(hash);
        const receipt = await connected.publicClient.waitForTransactionReceipt({ hash });
        await assertCurrentSession(operationId, connected);
        if (receipt.status !== "success") throw new Error("The consent transaction reverted.");
        const consented = await connected.publicClient.readContract({
          address: contractAddress,
          abi,
          functionName: "publicResultConsent",
          args: [connected.account, BigInt(selectedPolicyId)],
        }) as boolean;
        await assertCurrentSession(operationId, connected);
        if (!consented) throw new Error("Public consent readback did not match the transaction.");
        setNotice({ kind: "success", text: `Public-result consent recorded for policy ${selectedPolicyId}. Publication cannot be undone after evaluation.` });
      });
    } catch (error) {
      if (operationRef.current === operationId) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Public-result consent failed." });
      }
    } finally {
      if (operationRef.current === operationId) busyRef.current = false;
    }
  }

  async function verifyCredential(event: React.FormEvent) {
    event.preventDefault();
    if (!clients || !contractAddress || !isAddress(subject) || busyRef.current) return;
    if (pendingDecision || pendingIssuance) return;
    const connected = clients;
    const submittedSubject = subject as Address;
    const selectedPolicyId = policyId;
    busyRef.current = true;
    const operationId = ++operationRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    clearEvidence();
    try {
      await withSubmissionLock(connected, async () => {
        await assertNoStoredSubmission(operationId, connected);
        await readPolicy(selectedPolicyId, operationId);
        const [globallyAllowed, policyAllowed] = await Promise.all([
          connected.publicClient.readContract({
            address: contractAddress,
            abi,
            functionName: "verifiers",
            args: [connected.account],
          }) as Promise<boolean>,
          connected.publicClient.readContract({
            address: contractAddress,
            abi,
            functionName: "policyVerifiers",
            args: [BigInt(selectedPolicyId), connected.account],
          }) as Promise<boolean>,
        ]);
        await assertCurrentSession(operationId, connected);
        if (!globallyAllowed || !policyAllowed) throw new Error(`This verifier is not authorized for policy ${selectedPolicyId}.`);
        setNotice({ kind: "working", text: `Requesting immutable policy ${selectedPolicyId} from Nox…` });
        const decisionKey = pendingDecisionKey(contractAddress, connected.account, sepolia.id);
        reserveSubmission(decisionKey, "decision", submittedSubject, selectedPolicyId);
        setUnresolvedWriteKey(decisionKey);
        const hash = await connected.walletClient.writeContract({
          account: connected.account,
          address: contractAddress,
          abi,
          functionName: "evaluate",
          args: [submittedSubject, BigInt(selectedPolicyId)],
        });
        const submitted: PendingDecision = {
          transactionHash: hash,
          subject: submittedSubject,
          policyId: selectedPolicyId,
        };
        try {
          const persisted = savePendingDecision(
            localStorage,
            decisionKey,
            submitted,
          );
          if (!persisted) throw new Error("Transaction submitted, but durable decision recovery could not replace the write lock.");
        } finally {
          installRecoveryFragment("decision", submitted, connected);
        }
        setUnresolvedWriteKey(undefined);
        await assertCurrentSession(operationId, connected);
        setTxHash(hash);
        setPendingDecision(submitted);
        setNotice({ kind: "working", text: "Transaction submitted. Waiting for Sepolia confirmation…" });
        await completePendingDecision(submitted, operationId, controller.signal);
      });
    } catch (error) {
      if (operationRef.current === operationId) {
        setNotice({ kind: "error", text: error instanceof Error ? error.message : "Eligibility verification failed." });
      }
    } finally {
      if (operationRef.current === operationId) busyRef.current = false;
    }
  }

  return (
    <Shell connected={clients?.account} onConnect={connect}>
      <main className="instrument-page">
        <header className="instrument-intro">
          <div className="intro-index"><span>Threshold / 01</span><span>Ethereum Sepolia</span></div>
          <h1>Ask the record<br /><em>one thing.</em></h1>
          <div className="intro-copy">
            <p>Issue an encrypted credential, or ask whether one clears a policy. The attributes stay behind the aperture.</p>
            {contractAddress && <a href={`https://sepolia.etherscan.io/address/${contractAddress}`} target="_blank" rel="noreferrer">Live contract · {short(contractAddress)}</a>}
          </div>
        </header>

        {!ready && <div className="configuration-note">No contract address is configured. Set <code>VITE_THRESHOLD_CONTRACT_ADDRESS</code>.</div>}

        <section className={`instrument ${notice.kind} ${decision !== undefined ? "has-decision" : ""}`}>
          <div className="operation-panel">
            <div className="mode-words" role="tablist" aria-label="Credential action">
              <button className={mode === "issue" ? "active" : ""} onClick={() => setMode("issue")}><span>Issue</span><small>Seal a private record</small></button>
              <button className={mode === "verify" ? "active" : ""} onClick={() => setMode("verify")}><span>Verify</span><small>Ask one policy</small></button>
            </div>

            <form className="query-form" onSubmit={mode === "issue" ? issueCredential : verifyCredential}>
              <label className="wide-field">
                <span>Subject wallet</span>
                <input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="0x0000…" spellCheck={false} />
              </label>
              {mode === "issue" ? (
                <div className="query-pair">
                  <label>
                    <span>Jurisdiction</span>
                    <input type="number" min="0" value={jurisdiction} onChange={(event) => setJurisdiction(event.target.value)} />
                  </label>
                  <label>
                    <span>Risk score</span>
                    <input type="number" min="0" max="100" value={riskScore} onChange={(event) => setRiskScore(event.target.value)} />
                  </label>
                </div>
              ) : (
                <>
                  <label className="wide-field">
                    <span>Policy ID</span>
                    <input
                      type="number"
                      min="1"
                      value={policyId}
                      onChange={(event) => { setPolicyId(event.target.value); setPolicy(undefined); }}
                      onBlur={() => {
                        if (clients && /^[1-9][0-9]*$/.test(policyId)) {
                          const policyReadOperation = operationRef.current;
                          readPolicy(policyId, policyReadOperation).catch((error) => {
                            if (operationRef.current === policyReadOperation) {
                              setNotice({ kind: "error", text: error instanceof Error ? error.message : "Policy read failed." });
                            }
                          });
                        }
                      }}
                    />
                  </label>
                  <div className="policy-summary">
                    <span>Issuer-defined · immutable</span>
                    <p>{policy
                      ? `Jurisdiction ${policy.expectedJurisdiction} · score ≥ ${policy.minimumRiskScore} · ${policy.requiresAccreditation ? "accreditation required" : "no accreditation requirement"} · ${policy.publicResult ? "public result" : "verifier-only result"}`
                      : "Policy requirements are read from Sepolia before the request. The verifier cannot change them."
                    }</p>
                  </div>
                  {policy?.publicResult && clients?.account.toLowerCase() === subject.toLowerCase() && (
                    <div className="recovery-actions">
                      <button type="button" className="recovery-button" onClick={consentToPublicResult}>Consent to public result</button>
                      <span className="form-hint">Durable across credential reissues for this policy. A published result cannot be made private later.</span>
                    </div>
                  )}
                </>
              )}
              {mode === "issue" && (
                <label className="accredit-switch">
                  <input type="checkbox" checked={accredited} onChange={(event) => setAccredited(event.target.checked)} />
                  <span>Accredited</span>
                  <small>Confirmed by issuer</small>
                </label>
              )}
              <button className="threshold-trigger" disabled={!canRun || notice.kind === "working" || Boolean(pendingDecision) || Boolean(pendingIssuance) || Boolean(unresolvedWriteKey)}>
                <span>{notice.kind === "working" ? "Crossing…" : mode === "issue" ? "Encrypt + attest" : "Ask fixed policy"}</span>
                <b aria-hidden="true">→</b>
              </button>
              {mode === "issue" && pendingIssuance && notice.kind !== "working" && (
                <div className="recovery-actions">
                  <button type="button" className="recovery-button" onClick={resumeIssuance}>Check issuance again</button>
                  <button type="button" className="discard-button" onClick={discardPendingIssuance}>Discard recovery</button>
                </div>
              )}
              {mode === "verify" && pendingDecision && notice.kind !== "working" && (
                <div className="recovery-actions">
                  <button type="button" className="recovery-button" onClick={resumeDecision}>Check result again</button>
                  <button type="button" className="discard-button" onClick={discardPendingDecision}>Discard recovery</button>
                </div>
              )}
              {unresolvedWriteKey && notice.kind !== "working" && (
                <div className="recovery-actions">
                  <button type="button" className="discard-button" onClick={clearUnresolvedWrite}>Clear unresolved write lock</button>
                  <span className="form-hint">Only clear after confirming that no prior wallet transaction is pending or mined.</span>
                </div>
              )}
              {!clients && <p className="form-hint">Connect a wallet to activate the threshold.</p>}
              {clients && mode === "issue" && !role.issuer && <p className="form-hint">Connected wallet is not the credential issuer.</p>}
              {clients && mode === "verify" && !role.verifier && <p className="form-hint">Connected wallet is not an approved verifier.</p>}
            </form>
          </div>

          <aside className="iris-panel" aria-live="polite">
            <div className="iris-orbit orbit-one" aria-hidden="true" />
            <div className="iris-orbit orbit-two" aria-hidden="true" />
            <div className="iris-core">
              {decision !== undefined ? (
                <><span>Policy {decision.policyId.toString()} · credential v{decision.credentialVersion.toString()}</span><strong className={decision.eligible ? "pass" : "fail"}>{decisionLabel(decision.eligible)}</strong><small>{short(decision.subject)} · {decision.publicResult ? "public result" : "verifier-only result"} · bound to Sepolia readback</small></>
              ) : notice.text ? (
                <><span>{notice.kind}</span><strong>{notice.kind === "working" ? "Computing" : notice.kind === "error" ? "Stopped" : "Recorded"}</strong><small>{notice.text}</small></>
              ) : (
                <><span>Inside the aperture</span><strong>Private</strong><small>Jurisdiction · risk · accreditation</small></>
              )}
            </div>
            <div className="iris-caption"><span>Nox encrypted state</span><span>EAS public record</span></div>
          </aside>
        </section>

        {(txHash || easUID || decisionHandle || decision !== undefined) && (
          <section className="evidence-ribbon" aria-label="Execution evidence">
            <div><span>Execution evidence</span><strong>{easUID || decisionHandle || decision ? "Authoritative Sepolia readback" : "Unverified submitted transaction"}</strong></div>
            {txHash && <a href={explorerLink} target="_blank" rel="noreferrer"><span>Transaction</span><strong>{short(txHash)} ↗</strong></a>}
            {easUID && <div><span>EAS UID</span><strong>{short(easUID)}</strong></div>}
            {decisionHandle && <div><span>Nox handle</span><strong>{short(decisionHandle)}</strong></div>}
          </section>
        )}

        <footer className="privacy-statement">
          <span>What never crosses</span>
          <p>Jurisdiction, risk score, and accreditation status remain encrypted Nox values. EAS records their handles, not their contents.</p>
        </footer>
      </main>
    </Shell>
  );
}

export default function App() {
  return window.location.pathname.startsWith("/app") ? <ProductApp /> : <Landing />;
}
