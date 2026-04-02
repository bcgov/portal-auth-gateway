# Incident Response

This document describes runbooks for common auth gateway failures. For monitoring dashboards and alert definitions, see [Monitoring](monitoring.md).

---

## Escalation Contacts

Replace the placeholders below with your team's actual contacts before going to production.

| Role | Contact | Availability |
|------|---------|-------------|
| Auth Gateway On-Call | [gateway-team-pagerduty-rotation] | 24/7 |
| BC Gov Platform Services | [platform-services-oncall] | Business hours primary, 24/7 for P1 |
| BCeID Operations | bceid-ops@gov.bc.ca | Business hours |
| CSS Keycloak Support | [css-support-channel] | Business hours |
| App Team Lead | [per-app contact list] | Per-app SLA |

For P1 incidents (authentication completely down for production apps), escalate to Platform Services immediately after the first failed remediation step.

---

## Severity Classification

| Severity | Definition | Response Time | Example |
|----------|-----------|--------------|---------|
| P1 | All authentication failing for one or more production apps | 15 minutes | Redis down, gateway pods all crashed |
| P2 | Degraded authentication (partial failure or one app affected) | 1 hour | One pod down, elevated failure rate |
| P3 | Performance degradation (slow but functional) | 4 hours | High introspection latency |
| P4 | Non-critical issue or question | Next business day | Warning alerts, documentation question |

---

## Runbook: Auth Failure Spike

**Trigger:** Alert `AuthGatewayHighFailureRate` — failure rate > 10% for 5 minutes.

### Step 1: Triage — what is failing?

```bash
# Check failure reasons in the last 5 minutes
# In Kibana: level:error AND outcome:failure AND timestamp:[now-5m TO now]

# Or via Prometheus:
# rate(auth_failures_total[5m]) by (reason, app_id)
```

Identify which `reason` and `app_id` are driving the failures.

### Step 2: Check gateway health

```bash
# Are all pods responding?
oc get pods -n auth-gateway-prod -l app=auth-gateway

# Check readiness
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/health/ready

# Check error logs (last 50 lines)
oc logs -n auth-gateway-prod deployment/auth-gateway --tail=50 | grep '"level":"error"'
```

### Step 3: Identify the failure type

| Failure Reason | Likely Cause | Action |
|---------------|-------------|--------|
| `saml_signature_invalid` | BCeID IdP certificate changed | Contact BCeID operations; update IdP cert in Vault |
| `saml_replay` | Replay prevention false positive (clock skew) | Check node clock sync; contact Platform Services |
| `oidc_state_mismatch` | Redis session loss during login | Check Redis health (see Redis runbook below) |
| `invalid_redirect_uri` | App configuration change | Check if app recently updated their redirect URIs; update `config/apps.yaml` |
| `unknown_app` | App config removed or corrupted | Check `config/apps.yaml`; verify deployment used correct config |
| `rate_limited` | App sending too many requests | Check app's introspection rate; verify sidecar cache is working |

### Step 4: Resolve and verify

After applying the fix, verify the failure rate drops:

```promql
rate(auth_failures_total[1m]) / rate(auth_requests_total[1m])
```

The rate should return below 1% within 2 minutes of the fix.

### Step 5: Communicate

- Notify affected app teams of the outage duration and root cause.
- File a post-incident report within 24 hours for P1 and P2 incidents.

---

## Runbook: Redis Failure

**Trigger:** Alert `AuthGatewayRedisDown` — Redis connectivity lost for 2 minutes.

### Impact

- All new logins fail (sessions cannot be created)
- All introspection calls fail (sessions cannot be validated)
- Active users with a cached introspection result in the sidecar (within the 30-second window) may continue to work until the cache expires
- Rate limiting stops functioning (permissive fallback — requests are allowed through)

### Step 1: Diagnose Redis

```bash
# Check Redis pods (if using Redis in the same namespace)
oc get pods -n auth-gateway-prod -l app=redis

# Check Redis Sentinel status
oc exec -it redis-0 -n auth-gateway-prod -- redis-cli -p 26379 sentinel masters

# Try connecting directly
oc exec -it redis-0 -n auth-gateway-prod -- redis-cli ping
```

### Step 2: Check Sentinel failover

If the Redis primary is down but Sentinel has not yet promoted a replica:

```bash
# Force a manual failover (Sentinel mode)
oc exec -it redis-sentinel-0 -n auth-gateway-prod -- \
  redis-cli -p 26379 sentinel failover auth-gateway-master
```

Wait 10-30 seconds for Sentinel to complete the failover, then check gateway health:

```bash
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/health/ready
```

### Step 3: If Redis is unrecoverable

If Redis cannot be recovered within 15 minutes and all users are locked out:

1. **Communicate** to affected app teams that authentication is unavailable.
2. **Scale up** new Redis pods: `oc scale statefulset/redis --replicas=3 -n auth-gateway-prod`
3. **Flush and restart**: After Redis recovers, all existing sessions are gone. Users must re-authenticate. This is expected and unavoidable — sessions are ephemeral by design.

### Step 4: Verify recovery

After Redis is healthy, confirm the gateway can create sessions:

```bash
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/health/ready
# Expect: {"status":"ok","details":{"redis":{"status":"up"},...}}
```

Monitor auth success rate for 5 minutes to confirm normal operation:

```promql
rate(auth_successes_total[1m])
```

---

## Runbook: PostgreSQL Failure

**Trigger:** Readiness probe returns `{"details":{"database":{"status":"down"}}}`.

### Impact

- Audit logging is disabled (auth events are not recorded)
- SAML replay prevention is disabled (theoretical replay attack window)
- Authentication and token operations continue to function (they do not require synchronous PostgreSQL writes)
- Introspection continues to function (Redis-based)

**Authentication does not stop when PostgreSQL fails.** Users can still log in. The operational risk is the temporary gap in audit logs and replay prevention.

### Step 1: Diagnose PostgreSQL

```bash
# Check PostgreSQL pods
oc get pods -n auth-gateway-prod -l app=postgresql

# Check connection
oc exec -it postgresql-0 -n auth-gateway-prod -- \
  psql -U authgateway -c "SELECT 1;"
```

### Step 2: Recover or failover

If the primary is down:
```bash
# Promote a replica to primary (PostgreSQL Patroni or manual failover)
oc exec -it postgresql-1 -n auth-gateway-prod -- \
  pg_ctl promote -D /var/lib/postgresql/data
```

### Step 3: Verify recovery

```bash
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/health/ready
# Expect: {"details":{"database":{"status":"up"},...}}
```

After recovery, audit logging resumes automatically. The gap in audit records should be documented in the incident report.

---

## Runbook: Complete Service Outage

**Trigger:** All auth gateway pods are down or the OpenShift route is unreachable.

### Step 1: Check pod status

```bash
oc get pods -n auth-gateway-prod -l app=auth-gateway
oc describe deployment/auth-gateway -n auth-gateway-prod
```

Look for crash loops, OOMKilled, or ImagePullBackOff.

### Step 2: Check recent deployments

```bash
oc rollout history deployment/auth-gateway -n auth-gateway-prod
```

If a recent deployment caused the outage, roll back:

```bash
oc rollout undo deployment/auth-gateway -n auth-gateway-prod
oc rollout status deployment/auth-gateway -n auth-gateway-prod
```

### Step 3: Check Vault Agent

If pods are in `Init:CrashLoopBackOff`, the Vault Agent sidecar may be failing to inject secrets:

```bash
oc logs -n auth-gateway-prod <pod-name> -c vault-agent-init
```

Common Vault Agent failures:
- Vault is unreachable from the pod — check network policies
- Service account token is expired — `oc delete secret <sa-token-secret>` to force regeneration
- Vault role does not have read access to the secret path — review Vault policy

### Step 4: Emergency procedure — SiteMinder parallel operation

If the auth gateway is completely unavailable and an affected application was in parallel-operation mode (SiteMinder still active), revert all traffic to SiteMinder via OpenShift route weight:

```bash
# Route 100% of traffic back to SiteMinder path
# (Assumes the app's route has been configured with alternateBackends)
oc patch route myss-app -n myss -p '{"spec":{"to":{"weight":0},"alternateBackends":[{"kind":"Service","name":"myss-siteminder","weight":100}]}}'
```

This is only possible if SiteMinder is still operational and the app is in Phase 1 (parallel operation). Apps that have fully migrated away from SiteMinder do not have this fallback.

### Step 5: Communication

Immediately notify all registered app teams. Provide:
- Time outage started
- Services affected
- Expected resolution time
- Workaround (if any — SiteMinder fallback for parallel-mode apps)

### Step 6: Verify full recovery

After recovery:
1. All pods pass readiness probes: `oc get pods -n auth-gateway-prod`
2. Health check returns OK: `curl https://auth-gateway.apps.gold.devops.gov.bc.ca/health/ready`
3. Test a BCeID login flow end-to-end
4. Confirm auth success rate in Prometheus returns to baseline

---

## Post-Incident Process

For P1 and P2 incidents, complete a post-incident report within 24 hours:

1. **Timeline** — what happened, when, who was affected
2. **Root cause** — why it happened
3. **Resolution** — what fixed it
4. **Action items** — what changes prevent recurrence (add to backlog)
5. **Communication log** — who was notified and when

Store post-incident reports in the gateway team's incident archive.
