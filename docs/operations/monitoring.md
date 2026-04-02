# Monitoring Guide

This document covers Prometheus metrics, Grafana dashboards, alert definitions, log format, and correlation ID tracing for the auth gateway.

---

## Prometheus Metrics

The gateway exposes Prometheus metrics at `GET /metrics`. All custom metrics are defined in `src/metrics/metrics.service.ts`.

### Custom Metrics

| Metric Name | Type | Labels | Description |
|-------------|------|--------|-------------|
| `auth_requests_total` | Counter | `method`, `app_id` | Total authentication requests initiated. Incremented at the start of each login flow. |
| `auth_successes_total` | Counter | `method`, `app_id` | Total successful authentications. Incremented after session creation. |
| `auth_failures_total` | Counter | `method`, `app_id`, `reason` | Total failed authentications. `reason` values: `saml_signature_invalid`, `saml_replay`, `oidc_state_mismatch`, `invalid_redirect_uri`, `unknown_app`, `rate_limited`. |
| `introspection_duration_seconds` | Histogram | `app_id` | Duration of token introspection operations in seconds. Buckets: 5ms, 10ms, 25ms, 50ms, 100ms, 250ms, 500ms, 1s. |
| `token_issuance_total` | Counter | `type`, `app_id` | Total tokens issued. `type` values: `jwt`, `opaque`, `refresh`. |

### Label Values

**`method` label** — the authentication method:
- `bceid-saml` — BCeID SAML flow
- `bcsc-oidc` — BC Services Card OIDC flow

**`app_id` label** — the `app_id` from `config/apps.yaml` (e.g., `myss-legacy`, `test-app`)

### Default Metrics

The gateway also collects Node.js default process metrics via `prom-client`'s `collectDefaultMetrics()`:
- `process_cpu_seconds_total`
- `process_resident_memory_bytes`
- `nodejs_heap_size_used_bytes`
- `nodejs_eventloop_lag_seconds`
- `http_request_duration_seconds` (if http instrumentation is enabled)

### Querying Examples

```promql
# Authentication success rate over the last 5 minutes (all apps)
rate(auth_successes_total[5m]) / rate(auth_requests_total[5m])

# Auth failure rate per app (last 5 minutes)
rate(auth_failures_total[5m]) by (app_id)

# p99 introspection latency per app
histogram_quantile(0.99, rate(introspection_duration_seconds_bucket[5m])) by (app_id)

# Token issuance rate by type
rate(token_issuance_total[5m]) by (type, app_id)

# Auth failure breakdown by reason
rate(auth_failures_total[5m]) by (reason)
```

---

## Grafana Dashboard Suggestions

### Dashboard 1: Auth Gateway — Overview

Panels:
1. **Auth success rate (%)** — `rate(auth_successes_total[5m]) / rate(auth_requests_total[5m]) * 100`
2. **Auth requests per second** — `rate(auth_requests_total[5m])` stacked by `method`
3. **Auth failures per second** — `rate(auth_failures_total[5m])` stacked by `reason`
4. **Token issuance per second** — `rate(token_issuance_total[5m])` stacked by `type`
5. **Active sessions (Redis keys)** — query Redis info via a Redis exporter
6. **Service health** — `up{job="auth-gateway"}` — 1 = healthy, 0 = down

### Dashboard 2: Introspection Performance

Panels:
1. **Introspection p50/p95/p99 latency** — histogram quantiles per `app_id`
2. **Introspection requests per second per app** — `rate(introspection_duration_seconds_count[5m])` by `app_id`
3. **Introspection latency heatmap** — over time, color by latency bucket

The p99 SLO for introspection is < 500ms. Alert at p99 > 200ms as an early warning.

### Dashboard 3: Per-App Health

Use a variable selector for `app_id`. Panels:
1. Auth requests by this app (requests/sec)
2. Auth success rate for this app
3. Failure reasons for this app
4. Introspection latency for this app

### Dashboard 4: System Health

Panels:
1. CPU usage per pod
2. Memory usage per pod
3. Node.js event loop lag
4. Redis connection pool status
5. PostgreSQL connection pool status

---

## Alert Definitions

Deploy these as OpenShift `PrometheusRule` objects in the `auth-gateway-prod` namespace.

### Auth Failure Rate High

```yaml
- alert: AuthGatewayHighFailureRate
  expr: |
    rate(auth_failures_total[5m]) /
    (rate(auth_requests_total[5m]) + 0.001) > 0.10
  for: 5m
  labels:
    severity: critical
    team: auth-gateway
  annotations:
    summary: "Auth gateway failure rate above 10% for 5 minutes"
    description: |
      The authentication failure rate is {{ $value | humanizePercentage }}.
      This may indicate an IdP outage, certificate expiry, or a configuration problem.
    runbook: https://github.com/bcgov/auth-gateway/blob/main/docs/operations/incident-response.md#auth-failure-spike
```

### Introspection Latency High

```yaml
- alert: AuthGatewayIntrospectionSlow
  expr: |
    histogram_quantile(0.99,
      rate(introspection_duration_seconds_bucket[5m])
    ) > 0.5
  for: 5m
  labels:
    severity: warning
    team: auth-gateway
  annotations:
    summary: "Auth gateway introspection p99 latency above 500ms"
    description: |
      Introspection p99 is {{ $value | humanizeDuration }}.
      Check Redis health and network latency between sidecars and the auth service.
```

### Auth Gateway Pod Down

```yaml
- alert: AuthGatewayPodDown
  expr: |
    count(up{job="auth-gateway"} == 1) < 2
  for: 1m
  labels:
    severity: critical
    team: auth-gateway
  annotations:
    summary: "Fewer than 2 auth gateway pods are healthy"
    description: |
      Only {{ $value }} pod(s) are responding to health checks.
      Production requires at least 2 healthy pods.
```

### Redis Connectivity Lost

```yaml
- alert: AuthGatewayRedisDown
  expr: |
    auth_gateway_redis_connected == 0
  for: 2m
  labels:
    severity: critical
    team: auth-gateway
  annotations:
    summary: "Auth gateway cannot connect to Redis"
    description: |
      Redis connectivity has been lost for 2 minutes.
      All new logins will fail. Active sessions cannot be validated.
    runbook: https://github.com/bcgov/auth-gateway/blob/main/docs/operations/incident-response.md#redis-failure
```

### Certificate Expiry

```yaml
- alert: AuthGatewayCertExpiringSoon
  expr: |
    (saml_sp_cert_expiry_timestamp - time()) / 86400 < 30
  for: 1h
  labels:
    severity: warning
    team: auth-gateway
  annotations:
    summary: "SAML SP certificate expires in less than 30 days"
    description: |
      The SAML SP certificate expires in {{ $value | humanizeDuration }}.
      Begin the key rotation procedure.
    runbook: https://github.com/bcgov/auth-gateway/blob/main/docs/operations/key-rotation.md#saml-sp-certificate-rotation
```

---

## Log Format and Fields

All logs are structured JSON written to stdout, collected by Fluentd/EFK.

### Log Entry Schema

```json
{
  "timestamp": "2026-03-28T15:30:00.123Z",
  "level": "info",
  "context": "SamlService",
  "message": "SAML authentication successful",
  "correlation_id": "a7f3b91c-4e2d-4a1b-9c8d-123456789abc",
  "app_id": "myss-legacy",
  "auth_method": "bceid-saml",
  "outcome": "success",
  "identity_guid": "CDF6DB71B06547ED8D0314794E45172F",
  "latency_ms": 245,
  "ip": "142.34.x.x",
  "user_agent": "Mozilla/5.0 ..."
}
```

### Key Fields

| Field | Description |
|-------|-------------|
| `timestamp` | ISO 8601 UTC |
| `level` | `debug`, `info`, `warn`, `error` |
| `context` | NestJS module name (e.g., `SamlService`, `TokenService`, `IntrospectController`) |
| `message` | Human-readable description |
| `correlation_id` | UUID — ties together all log entries for a single request. Also returned in the `X-Correlation-ID` response header. |
| `app_id` | Registered app identifier |
| `auth_method` | `bceid-saml` or `bcsc-oidc` |
| `outcome` | `success`, `failure`, `error` |
| `identity_guid` | User's GUID (only present after successful authentication) |
| `latency_ms` | Request duration in milliseconds |
| `ip` | Client IP address (from `X-Forwarded-For` or `req.ip`) |
| `failure_reason` | Present on `outcome: failure` — reason code (e.g., `saml_signature_invalid`) |

### Useful Kibana/EFK Queries

```
# All auth failures in the last hour
level:error AND outcome:failure AND app_id:myss-legacy

# Trace a specific request
correlation_id:"a7f3b91c-4e2d-4a1b-9c8d-123456789abc"

# All SAML signature failures today
failure_reason:saml_signature_invalid AND timestamp:[now-24h TO now]
```

---

## Correlation ID Tracing

Every request to the auth gateway is assigned a `correlation_id` (UUID v4) at the request ingress point. This ID is:

1. Set as the `X-Correlation-ID` response header.
2. Included in every log entry for the request lifecycle.
3. Included in the audit log entry for the auth event.
4. Propagated to Vault Agent and PostgreSQL log correlation where possible.

If an app team or user reports an auth error, ask for:
- The `X-Correlation-ID` header from the failed response (most browser devtools show response headers)
- The approximate time of the failure

With those two values, the gateway team can find the exact log entry in EFK within seconds.

### Viewing in EFK

In Kibana, search:
```
correlation_id:"<id-from-user>"
```

Sort by `timestamp` ascending to see the complete request lifecycle from first log entry to last.
