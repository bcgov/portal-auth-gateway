import { Injectable } from '@nestjs/common';
import {
  Registry,
  collectDefaultMetrics,
  Counter,
  Histogram,
} from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry: Registry;

  readonly authRequestsTotal: Counter<'method' | 'app_id'>;
  readonly authSuccessesTotal: Counter<'method' | 'app_id'>;
  readonly authFailuresTotal: Counter<'method' | 'app_id' | 'reason'>;
  readonly introspectionDurationSeconds: Histogram<'app_id'>;
  readonly tokenIssuanceTotal: Counter<'type' | 'app_id'>;

  constructor() {
    this.registry = new Registry();

    collectDefaultMetrics({ register: this.registry });

    this.authRequestsTotal = new Counter({
      name: 'auth_requests_total',
      help: 'Total number of authentication requests',
      labelNames: ['method', 'app_id'],
      registers: [this.registry],
    });

    this.authSuccessesTotal = new Counter({
      name: 'auth_successes_total',
      help: 'Total number of successful authentications',
      labelNames: ['method', 'app_id'],
      registers: [this.registry],
    });

    this.authFailuresTotal = new Counter({
      name: 'auth_failures_total',
      help: 'Total number of failed authentications',
      labelNames: ['method', 'app_id', 'reason'],
      registers: [this.registry],
    });

    this.introspectionDurationSeconds = new Histogram({
      name: 'introspection_duration_seconds',
      help: 'Duration of token introspection operations in seconds',
      labelNames: ['app_id'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
      registers: [this.registry],
    });

    this.tokenIssuanceTotal = new Counter({
      name: 'token_issuance_total',
      help: 'Total number of tokens issued',
      labelNames: ['type', 'app_id'],
      registers: [this.registry],
    });
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }
}
