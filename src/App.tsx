import { useMemo, useState } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeEventLog,
  isAddress,
  type Address,
  type Hash,
} from "viem";
import { sepolia } from "viem/chains";
import type { Handle } from "@iexec-nox/handle";
import artifact from "../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json";
import {
  buildRegisterArgs,
  decisionLabel,
  encryptCredential,
  waitForPublicDecision,
} from "./lib/credential.mjs";

const configuredAddress = import.meta.env.VITE_THRESHOLD_CONTRACT_ADDRESS
  ?? "0xe7896e613ae64b88ac93d66d7deadc20f342ce8d";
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
      <main className="landing">
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">Nox × Ethereum Attestation Service</p>
            <h1>Prove the threshold.<br /><span>Keep the record private.</span></h1>
            <p className="lede">
              Encrypted eligibility credentials for DeFi and RWA access. Public protocols receive one narrow decision, never the underlying attributes.
            </p>
            <div className="hero-actions">
              <a className="primary" href="/app">Open the app</a>
              <a className="secondary" href="https://github.com/ethereum-attestation-service/eas-sdk/issues/33" target="_blank" rel="noreferrer">See the documented gap</a>
            </div>
          </div>
          <div className="threshold-visual" aria-label="Private credential becomes a narrow eligibility result">
            <div className="visual-head">
              <span>What crosses the chain</span>
              <span className="live-dot">Sepolia</span>
            </div>
            <div className="record locked-record">
              <div>
                <span className="record-label">Credential attributes</span>
                <strong>Jurisdiction · risk · status</strong>
              </div>
              <span className="lock">Encrypted</span>
            </div>
            <div className="rail" aria-hidden="true"><span /></div>
            <div className="record handle-record">
              <div>
                <span className="record-label">EAS attestation</span>
                <strong>Issuer + Nox handles</strong>
              </div>
              <code>0x••••7f2a</code>
            </div>
            <div className="rail active" aria-hidden="true"><span /></div>
            <div className="decision-row">
              <span>Policy result</span>
              <strong>Eligible</strong>
            </div>
            <p className="visual-note">Illustrative flow. The app reports live transaction and handle evidence after execution.</p>
          </div>
        </section>
        <section className="proof-strip" aria-label="Product boundaries">
          <div><span>Private</span><strong>Raw attributes</strong></div>
          <div><span>Public</span><strong>EAS UID + predicate result</strong></div>
          <div><span>Unmodified</span><strong>EAS and downstream protocol</strong></div>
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
  const [minimumRisk, setMinimumRisk] = useState("70");
  const [notice, setNotice] = useState<Notice>({ kind: "idle", text: "" });
  const [txHash, setTxHash] = useState<Hash>();
  const [easUID, setEasUID] = useState<Hash>();
  const [decisionHandle, setDecisionHandle] = useState<Hash>();
  const [decision, setDecision] = useState<boolean>();

  const ready = Boolean(contractAddress);
  const canRun = Boolean(clients && contractAddress && isAddress(subject));
  const explorerLink = useMemo(
    () => txHash ? `https://sepolia.etherscan.io/tx/${txHash}` : undefined,
    [txHash],
  );

  async function connect() {
    try {
      if (!window.ethereum) throw new Error("Install a browser wallet to continue.");
      setNotice({ kind: "working", text: "Connecting to Ethereum Sepolia…" });
      const transport = custom(window.ethereum);
      const walletClient = createWalletClient({ chain: sepolia, transport });
      const [account] = await walletClient.requestAddresses();
      await walletClient.switchChain({ id: sepolia.id });
      const connectedWallet = createWalletClient({ account, chain: sepolia, transport });
      const publicClient = createPublicClient({ chain: sepolia, transport });
      const { createViemHandleClient } = await import("@iexec-nox/handle");
      const handleClient = await createViemHandleClient(connectedWallet);
      setClients({ account, walletClient: connectedWallet, publicClient, handleClient });
      setNotice({ kind: "success", text: "Wallet connected to Ethereum Sepolia." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Wallet connection failed." });
    }
  }

  function clearEvidence() {
    setTxHash(undefined);
    setEasUID(undefined);
    setDecisionHandle(undefined);
    setDecision(undefined);
  }

  async function issueCredential(event: React.FormEvent) {
    event.preventDefault();
    if (!clients || !contractAddress || !isAddress(subject)) return;
    clearEvidence();
    try {
      setNotice({ kind: "working", text: "Encrypting three attributes inside the Nox gateway…" });
      const encrypted = await encryptCredential(clients.handleClient, contractAddress, {
        jurisdiction: BigInt(jurisdiction),
        riskScore: BigInt(riskScore),
        accredited,
      });
      setNotice({ kind: "working", text: "Writing the Nox handles into an EAS attestation…" });
      const hash = await clients.walletClient.writeContract({
        account: clients.account,
        address: contractAddress,
        abi,
        functionName: "registerCredential",
        args: buildRegisterArgs(subject, encrypted),
      });
      setTxHash(hash);
      await clients.publicClient.waitForTransactionReceipt({ hash });
      const uid = await clients.publicClient.readContract({
        address: contractAddress,
        abi,
        functionName: "credentialAttestation",
        args: [subject],
      }) as Hash;
      setEasUID(uid);
      setNotice({ kind: "success", text: "Credential encrypted and attested on Ethereum Sepolia." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Credential issuance failed." });
    }
  }

  async function verifyCredential(event: React.FormEvent) {
    event.preventDefault();
    if (!clients || !contractAddress || !isAddress(subject)) return;
    clearEvidence();
    try {
      setNotice({ kind: "working", text: "Requesting a confidential predicate from Nox…" });
      const hash = await clients.walletClient.writeContract({
        account: clients.account,
        address: contractAddress,
        abi,
        functionName: "evaluate",
        args: [subject, BigInt(jurisdiction), BigInt(minimumRisk)],
      });
      setTxHash(hash);
      const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
      let handle: Hash | undefined;
      for (const log of receipt.logs) {
        try {
          const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: false });
          if (decoded.eventName === "EligibilityRequested") {
            handle = (decoded.args as { decisionHandle?: Hash }).decisionHandle;
            break;
          }
        } catch {
          // Ignore Nox and EAS logs that are outside this contract ABI.
        }
      }
      if (!handle) throw new Error("The transaction mined without an eligibility handle.");
      setDecisionHandle(handle);
      setNotice({ kind: "working", text: "Transaction mined. Waiting for the Nox computation…" });
      const result = await waitForPublicDecision(
        (value: Handle<"bool">) => clients.handleClient.publicDecrypt(value),
        handle as Handle<"bool">,
      );
      const eligible = result.value === true;
      setDecision(eligible);
      setNotice({ kind: "success", text: "Nox returned a public decision without exposing the credential." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Eligibility verification failed." });
    }
  }

  return (
    <Shell connected={clients?.account} onConnect={connect}>
      <main className="app-shell">
        <header className="app-header">
          <div>
            <p className="eyebrow">Confidential eligibility desk</p>
            <h1>One decision. Nothing else.</h1>
            <p>Issue encrypted EAS credentials or test a verifier policy on Ethereum Sepolia.</p>
          </div>
          <div className="health">
            <span><i className={ready ? "ok" : "warn"} />Contract {ready ? "configured" : "not deployed"}</span>
            <span><i className="ok" />Nox Sepolia</span>
          </div>
        </header>

        {!ready && (
          <div className="configuration-note" role="status">
            The local app is verified, but no live contract address is configured. Deploy the contract, then set <code>VITE_THRESHOLD_CONTRACT_ADDRESS</code>.
          </div>
        )}

        <div className="workbench">
          <section className="form-panel">
            <div className="segmented" role="tablist" aria-label="Credential action">
              <button className={mode === "issue" ? "active" : ""} onClick={() => setMode("issue")}>Issue</button>
              <button className={mode === "verify" ? "active" : ""} onClick={() => setMode("verify")}>Verify</button>
            </div>

            <form onSubmit={mode === "issue" ? issueCredential : verifyCredential}>
              <label>
                Subject wallet
                <input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="0x…" spellCheck={false} />
              </label>
              <div className="field-grid">
                <label>
                  Jurisdiction code
                  <input type="number" min="0" value={jurisdiction} onChange={(event) => setJurisdiction(event.target.value)} />
                </label>
                {mode === "issue" ? (
                  <label>
                    Risk score
                    <input type="number" min="0" max="100" value={riskScore} onChange={(event) => setRiskScore(event.target.value)} />
                  </label>
                ) : (
                  <label>
                    Minimum risk score
                    <input type="number" min="0" max="100" value={minimumRisk} onChange={(event) => setMinimumRisk(event.target.value)} />
                  </label>
                )}
              </div>
              {mode === "issue" && (
                <label className="check-row">
                  <input type="checkbox" checked={accredited} onChange={(event) => setAccredited(event.target.checked)} />
                  Accredited status confirmed by issuer
                </label>
              )}
              <button className="run-button" disabled={!canRun || notice.kind === "working"}>
                {notice.kind === "working" ? "Working…" : mode === "issue" ? "Encrypt and attest" : "Run private check"}
              </button>
              {!clients && <p className="form-hint">Connect a wallet before running a transaction.</p>}
            </form>
          </section>

          <section className="evidence-panel" aria-live="polite">
            <div className="panel-heading">
              <span>{notice.text ? "Execution evidence" : "Disclosure boundary"}</span>
              {notice.text && <span className={`state ${notice.kind}`}>{notice.kind}</span>}
            </div>
            {notice.text ? <p className={`notice ${notice.kind}`}>{notice.text}</p> : (
              <div className="boundary-preview">
                <div><span className="boundary-label private">Encrypted</span><strong>Jurisdiction · risk · accreditation</strong><p>Nox handles are attested. Attribute values never enter EAS data.</p></div>
                <div><span className="boundary-label public">Public</span><strong>EAS UID · Nox handles</strong><p>The credential stays discoverable and composable on Sepolia.</p></div>
                <div><span className="boundary-label reveal">On request</span><strong>One eligibility decision</strong><p>An approved verifier reveals only the policy result.</p></div>
              </div>
            )}
            {(txHash || easUID || decisionHandle || decision !== undefined) && (
              <dl className="evidence-list">
                {txHash && <><dt>Sepolia transaction</dt><dd>{explorerLink ? <a href={explorerLink} target="_blank" rel="noreferrer">{short(txHash)}</a> : short(txHash)}</dd></>}
                {easUID && <><dt>EAS attestation UID</dt><dd><code>{short(easUID)}</code></dd></>}
                {decisionHandle && <><dt>Nox decision handle</dt><dd><code>{short(decisionHandle)}</code></dd></>}
                {decision !== undefined && <><dt>Policy result</dt><dd><strong className={decision ? "pass" : "fail"}>{decisionLabel(decision)}</strong></dd></>}
              </dl>
            )}
            <div className="privacy-boundary">
              <span>Never published</span>
              <p>Jurisdiction, risk score, and accreditation status remain encrypted Nox values.</p>
            </div>
          </section>
        </div>
      </main>
    </Shell>
  );
}

export default function App() {
  return window.location.pathname.startsWith("/app") ? <ProductApp /> : <Landing />;
}
