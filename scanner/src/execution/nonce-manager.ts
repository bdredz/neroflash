import type { Address, PublicClient } from "viem";

export class NonceManager {
  private currentNonce?: number;
  private sendsSinceSync = 0;

  constructor(
    private readonly publicClient: PublicClient,
    private readonly account: Address
  ) {}

  async next(): Promise<number> {
    if (this.currentNonce === undefined || this.sendsSinceSync >= 100) {
      await this.sync();
    }

    const nonce = this.currentNonce as number;
    this.currentNonce = nonce + 1;
    this.sendsSinceSync += 1;
    return nonce;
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
}
