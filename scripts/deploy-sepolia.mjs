import { readFile } from "node:fs/promises";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const EAS_SEPOLIA = "0xC2679fBD37d54388Ce493F1DB75320D236e1815e";
const rpcUrl = process.env.SEPOLIA_RPC_URL;
const privateKey = process.env.SEPOLIA_DEPLOYER_PRIVATE_KEY;

if (!rpcUrl || !privateKey) {
  throw new Error("Set SEPOLIA_RPC_URL and SEPOLIA_DEPLOYER_PRIVATE_KEY. Never commit either value.");
}
if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
  throw new Error("SEPOLIA_DEPLOYER_PRIVATE_KEY must be a 32-byte 0x-prefixed key.");
}

const artifactPath = new URL("../artifacts/contracts/ThresholdEligibility.sol/ThresholdEligibility.json", import.meta.url);
const artifact = JSON.parse(await readFile(artifactPath, "utf8"));
const account = privateKeyToAccount(privateKey);
const transport = http(rpcUrl);
const wallet = createWalletClient({ account, chain: sepolia, transport });
const publicClient = createPublicClient({ chain: sepolia, transport });

console.log(`deployer=${account.address}`);
console.log(`eas=${EAS_SEPOLIA}`);
const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode, args: [EAS_SEPOLIA] });
console.log(`transaction=${hash}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (receipt.status !== "success" || !receipt.contractAddress) {
  throw new Error(`deployment failed: ${hash}`);
}
const schemaUID = await publicClient.readContract({ address: receipt.contractAddress, abi: artifact.abi, functionName: "schemaUID" });
console.log(`contract=${receipt.contractAddress}`);
console.log(`schemaUID=${schemaUID}`);
console.log(`explorer=https://sepolia.etherscan.io/address/${receipt.contractAddress}`);
