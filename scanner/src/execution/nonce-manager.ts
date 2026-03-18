import type { Address, PublicClient } from "viem";

export class NonceManager {
  private currentNonce?: number;
  private sendsSinceSync = 0;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly publicClient: PublicClient,
    private readonly account: Address
  ) {}

  async next(): Promise<number> {
    const release = await this.acquire();
    try {
      if (this.currentNonce === undefined || this.sendsSinceSync >= 100) {
        await this.sync();
      }

      const nonce = this.currentNonce as number;
      this.currentNonce = nonce + 1;
      this.sendsSinceSync += 1;
      return nonce;
    } finally {
      release();
    }
  }

  async sync(): Promise<void> {
    this.currentNonce = Number(
      await this.publicClient.getTransactionCount({
        address: this.account,
        blockTag: "pending"
      })
    );
    this.sendsSinceSync = 0;
  }

  private acquire(): Promise<() => void> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.pending;
    this.pending = next;
    return previous.then(() => release);
  }
}
