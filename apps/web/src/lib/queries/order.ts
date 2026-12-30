import type { Prisma } from '@/generated/prisma/client';

/** Only constructed by the confirmation service. The HTTP routes never accept this argument. */
export interface ApprovedOrder {
  principalId: string;
  userId: string | null;
  body: Record<string, unknown>;
  verify(tx: Prisma.TransactionClient, affectedIds: string[]): Promise<void>;
}
