/// <reference types="vite/client" />

declare global {
  interface Window {
    ethereum?: {
      request(args: { method: string; params?: unknown[] }): Promise<unknown>;
      on?(event: "accountsChanged" | "chainChanged", listener: (...args: unknown[]) => void): void;
      removeListener?(event: "accountsChanged" | "chainChanged", listener: (...args: unknown[]) => void): void;
    };
  }
}

export {};
