import { defineConfig } from "hardhat/config";

export default defineConfig({
  solidity: {
    version: "0.8.35",
    settings: {
      viaIR: true,
      optimizer: { enabled: true, runs: 200 },
    },
  },
});
