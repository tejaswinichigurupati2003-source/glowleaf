import type { Facts, NegotiationState } from "./domain/engine";

/** Failure classes drive retry policy. */
export type FailureKind = "transient" | "auth" | "validation" | "permanent" | "uncertain";
export class AdapterError extends Error {
  constructor(public kind: FailureKind, message: string) { super(message); }
}

export interface SendRequest {
  to: string; subject: string; body: string; threadId?: string | null; key: string;
  /** "creator" mail carries an unsubscribe header; internal mail (escalations, reports) does not. */
  kind?: "creator" | "internal";
  /** Set by the mailbox adapter when replying inside a thread, so every client threads the message. */
  inReplyTo?: string; references?: string;
}
export interface SendResult { messageId: string; threadId: string }
export interface MailMessage {
  id: string; threadId: string; from: string; subject: string; body: string; receivedAt: Date;
  autoSubmitted: boolean; deliveryFailure: boolean;
}

export interface Mailbox {
  send(req: SendRequest): Promise<SendResult>;
  /** Look up a prior send (recipient + subject), to reconcile uncertain delivery before resending. */
  findSent(req: SendRequest): Promise<SendResult | null>;
  listThread(threadId: string): Promise<MailMessage[]>;
  /** Recipient addresses that recently bounced. Delivery-failure notices arrive as separate threads, not in the original one. */
  bounces?(since: Date): Promise<string[]>;
}

export interface InterpretContext {
  state: NegotiationState; deliverables: string; postDeadline: string;
}
export interface Interpreter {
  /** Email text is untrusted data. Implementations must return validated Facts or throw AdapterError. */
  interpret(emailText: string, ctx: InterpretContext): Promise<Facts>;
}

export interface Clock { now(): Date }
export const systemClock: Clock = { now: () => new Date() };
