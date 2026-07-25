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
              <a className="proof-link" href="https://sepolia.easscan.org/attestation/view/0xf371ba0ef4008602fd5baa9603ca80333a747f2f4fb478ac09f31e5805bfbe99" target="_blank" rel="noreferrer">Inspect the live attestation</a>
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
            <a href="https://sepolia.etherscan.io/tx/0x8992d0edfa116ac854a44b423a352abbcf0c211949193cb49616a02969cf71ac" target="_blank" rel="noreferrer"><span>Encrypted credential</span><strong>0x8992…71ac</strong></a>
            <a href="https://sepolia.easscan.org/attestation/view/0xf371ba0ef4008602fd5baa9603ca80333a747f2f4fb478ac09f31e5805bfbe99" target="_blank" rel="noreferrer"><span>EAS attestation</span><strong>0xf371…be99</strong></a>
            <a href="https://sepolia.etherscan.io/tx/0x4b6130ed7d10e224a49b4b8ecae4add622f5c7ffae24943b720e8368ea8f5c46" target="_blank" rel="noreferrer"><span>Private evaluation</span><strong>Eligible ↗</strong></a>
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
      <main className="instrument-page">
        <header className="instrument-intro">
          <div className="intro-index"><span>Threshold / 01</span><span>Ethereum Sepolia</span></div>
          <h1>Ask the record<br /><em>one thing.</em></h1>
          <div className="intro-copy">
            <p>Issue an encrypted credential, or ask whether one clears a policy. The attributes stay behind the aperture.</p>
            <a href="https://sepolia.etherscan.io/address/0xe7896e613ae64b88ac93d66d7deadc20f342ce8d" target="_blank" rel="noreferrer">Live contract · {short(contractAddress)}</a>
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
              <div className="query-pair">
                <label>
                  <span>Jurisdiction</span>
                  <input type="number" min="0" value={jurisdiction} onChange={(event) => setJurisdiction(event.target.value)} />
                </label>
                {mode === "issue" ? (
                  <label>
                    <span>Risk score</span>
                    <input type="number" min="0" max="100" value={riskScore} onChange={(event) => setRiskScore(event.target.value)} />
                  </label>
                ) : (
                  <label>
                    <span>Minimum score</span>
                    <input type="number" min="0" max="100" value={minimumRisk} onChange={(event) => setMinimumRisk(event.target.value)} />
                  </label>
                )}
              </div>
              {mode === "issue" && (
                <label className="accredit-switch">
                  <input type="checkbox" checked={accredited} onChange={(event) => setAccredited(event.target.checked)} />
                  <span>Accredited</span>
                  <small>Confirmed by issuer</small>
                </label>
              )}
              <button className="threshold-trigger" disabled={!canRun || notice.kind === "working"}>
                <span>{notice.kind === "working" ? "Crossing…" : mode === "issue" ? "Encrypt + attest" : "Ask privately"}</span>
                <b aria-hidden="true">→</b>
              </button>
              {!clients && <p className="form-hint">Connect a wallet to activate the threshold.</p>}
            </form>
          </div>

          <aside className="iris-panel" aria-live="polite">
            <div className="iris-orbit orbit-one" aria-hidden="true" />
            <div className="iris-orbit orbit-two" aria-hidden="true" />
            <div className="iris-core">
              {decision !== undefined ? (
                <><span>Policy returned</span><strong className={decision ? "pass" : "fail"}>{decisionLabel(decision)}</strong><small>Only this result crossed</small></>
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
            <div><span>Execution evidence</span><strong>Authoritative Sepolia readback</strong></div>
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
