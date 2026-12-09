import { Injectable, Logger, Module } from '@nestjs/common';
import type {
  EntitySubscriberInterface,
  QueryRunner,
  TransactionCommitEvent,
  TransactionRollbackEvent,
  TransactionStartEvent,
} from 'typeorm';

export type RealtimeChange =
  | { event: 'notifications.changed'; recipientId: string }
  | { event: 'chat.changed'; customRequestId: string };

@Injectable()
export class RealtimeEvents implements EntitySubscriberInterface {
  private readonly logger = new Logger(RealtimeEvents.name);
  private readonly pending = new WeakMap<QueryRunner, RealtimeChange[][]>();
  private deliver?: (change: RealtimeChange) => Promise<void>;

  enable(deliver: (change: RealtimeChange) => Promise<void>) {
    this.deliver = deliver;
  }

  disable() {
    this.deliver = undefined;
  }

  publish(change: RealtimeChange, runner?: QueryRunner) {
    if (!this.deliver) return;
    if (runner?.isTransactionActive) {
      this.pending.get(runner)?.at(-1)?.push(change);
      return;
    }

    // Delivery happens independently of the committed write and its response.
    const deliver = this.deliver;
    void Promise.resolve()
      .then(() => deliver(change))
      .catch(() => this.logger.warn('Could not deliver a realtime update'));
  }

  afterTransactionStart({ queryRunner }: TransactionStartEvent) {
    const frames = this.pending.get(queryRunner) ?? [];
    frames.push([]);
    this.pending.set(queryRunner, frames);
  }

  afterTransactionCommit({ queryRunner }: TransactionCommitEvent) {
    this.finish(queryRunner, true);
  }

  afterTransactionRollback({ queryRunner }: TransactionRollbackEvent) {
    this.finish(queryRunner, false);
  }

  private finish(runner: QueryRunner, committed: boolean) {
    const frames = this.pending.get(runner);
    if (!frames) return;
    const changes = frames.pop() ?? [];
    const parent = frames.at(-1);
    if (parent) {
      if (committed) {
        for (const change of changes) parent.push(change);
      }
      return;
    }

    this.pending.delete(runner);
    if (!committed || changes.length === 0) return;
    const unique = new Map(
      changes.map((change) => [
        change.event === 'notifications.changed'
          ? `${change.event}:${change.recipientId}`
          : `${change.event}:${change.customRequestId}`,
        change,
      ]),
    );
    for (const change of unique.values()) this.publish(change);
  }
}

@Module({ providers: [RealtimeEvents], exports: [RealtimeEvents] })
export class RealtimeEventsModule {}
