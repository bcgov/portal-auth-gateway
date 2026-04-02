# Deployment Guide

This guide covers deploying and maintaining the auth gateway on BC Gov OpenShift Gold.

---

## Infrastructure Overview

| Component | Location | Notes |
|-----------|----------|-------|
| Auth Service | `auth-gateway-{env}` namespace | NestJS, 3 replicas in prod |
| PostgreSQL | Same namespace | Audit logs, assertion cache |
| Redis | Same namespace | Sessions, rate limiting, opaque tokens |
| Vault | BC Gov Gold cluster | All secrets |
| Container registry | `artifacts.developer.gov.bc.ca` | Artifactory |
| Routes | OpenShift Gold | Edge TLS termination |

---

## Namespace Setup

Create one namespace per environment:

```bash
# Production
oc new-project auth-gateway-prod

# Test
oc new-project auth-gateway-test

# Dev
oc new-project auth-gateway-dev
```

Apply standard BC Gov namespace labels:

```bash
oc label namespace auth-gateway-prod \
  environment=production \
  app.kubernetes.io/part-of=bc-gov-auth-platform
```

### Service Account

Create the service account used by the gateway and Vault Agent:

```bash
oc create serviceaccount auth-gateway -n auth-gateway-prod
```

Configure Vault to allow this service account to access secrets:

```hcl
# In Vault — create a role for the gateway
vault write auth/kubernetes/role/auth-gateway \
  bound_service_account_names=auth-gateway \
  bound_service_account_namespaces=auth-gateway-prod \
  policies=auth-gateway-policy \
  ttl=1h
```

---

## Vault Secrets Configuration

All secrets are stored in Vault and injected by the Vault Agent sidecar at pod startup. Never put secrets in ConfigMaps or environment variables directly.

### Secret Paths

| Vault Path | Keys | Description |
|-----------|------|-------------|
| `secret/auth-gateway/db` | `host`, `port`, `name`, `username`, `password` | PostgreSQL credentials |
| `secret/auth-gateway/jwt` | `private_key` (JWK JSON), `public_key` | RS256 JWT signing key |
| `secret/auth-gateway/saml` | `private_key` (PEM), `certificate` (PEM) | SAML SP key pair |
| `secret/auth-gateway/oidc` | `client_secret` | CSS Keycloak client secret |
| `secret/auth-gateway/redis` | `password` | Redis auth password (if configured) |
| `secret/auth-gateway/apps/{app_id}` | `client_id`, `client_secret` | Per-app credentials |

### Provisioning the JWT Signing Key

Generate a 4096-bit RSA key pair and store as JWK JSON:

```bash
# Generate key pair
openssl genrsa -out jwt-signing.key 4096
openssl rsa -in jwt-signing.key -pubout -out jwt-signing.pub

# Convert to JWK format using node-jose or similar tool
node -e "
const jose = require('jose');
const fs = require('fs');
async function main() {
  const pem = fs.readFileSync('jwt-signing.key', 'utf8');
  const key = await jose.importPKCS8(pem, 'RS256');
  const jwk = await jose.exportJWK(key);
  jwk.use = 'sig'; jwk.alg = 'RS256'; jwk.kid = '$(date +%Y-q%q)';
  console.log(JSON.stringify(jwk));
}
main();
"

# Store in Vault
vault kv put secret/auth-gateway/jwt \
  private_key='<jwk-json-output>'
```

### Provisioning the SAML SP Certificate

```bash
# Generate a 4096-bit RSA key and self-signed certificate (3-year validity)
openssl req -x509 -newkey rsa:4096 -keyout saml-sp.key -out saml-sp.crt \
  -days 1095 -nodes \
  -subj "/CN=auth-gateway.gov.bc.ca/O=Province of British Columbia"

# Store in Vault
vault kv put secret/auth-gateway/saml \
  private_key="$(cat saml-sp.key)" \
  certificate="$(cat saml-sp.crt)"
```

Provide `saml-sp.crt` to the BCeID team for SP metadata registration.

### Provisioning Per-App Client Secrets

```bash
# Generate a random secret for each app
SECRET=$(openssl rand -hex 32)

vault kv put secret/auth-gateway/apps/myss-legacy \
  client_id=myss-legacy \
  client_secret="$SECRET"

# Provide the secret value to the app team via secure channel
# They store it in their app's Vault path or Kubernetes Secret
```

---

## Deploying the Auth Service

### Build and Push the Image

```bash
# Build the Docker image
docker build -t artifacts.developer.gov.bc.ca/auth-gateway/auth-gateway:latest .

# Log in to Artifactory
docker login artifacts.developer.gov.bc.ca

# Push
docker push artifacts.developer.gov.bc.ca/auth-gateway/auth-gateway:latest
```

In CI/CD (GitHub Actions or OpenShift Pipelines), tag images with the Git SHA:

```bash
docker push artifacts.developer.gov.bc.ca/auth-gateway/auth-gateway:${GIT_SHA}
```

### Apply Kubernetes Manifests

```bash
# Apply all manifests in order
oc apply -f deploy/openshift/ -n auth-gateway-prod
```

This applies the Deployment (3 replicas, Vault Agent annotations), Service, ConfigMap, Route, and PodDisruptionBudget.

The Deployment spec in `deploy/openshift/deployment.yaml` configures:
- 3 replicas with `maxUnavailable: 0` rolling update
- Resource requests: 100m CPU, 256Mi memory
- Resource limits: 500m CPU, 512Mi memory
- Liveness probe: `GET /health/live` (15s initial delay, 20s period)
- Readiness probe: `GET /health/ready` (10s initial delay, 10s period)
- Pod anti-affinity to spread replicas across nodes
- Read-only root filesystem with `/tmp` writable volume

### ConfigMap

The non-secret configuration is in a ConfigMap. Update `deploy/openshift/configmap.yaml` for each environment:

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: auth-gateway-config
  namespace: auth-gateway-prod
data:
  NODE_ENV: "production"
  PORT: "3000"
  JWT_ISSUER: "https://auth-gateway.gov.bc.ca"
  SAML_SP_ENTITY_ID: "https://auth-gateway.gov.bc.ca/saml/metadata"
  SAML_SP_ACS_URL: "https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/saml/callback"
  OIDC_ISSUER: "https://loginproxy.gov.bc.ca/auth/realms/standard"
  OIDC_CLIENT_ID: "auth-gateway-prod"
  OIDC_CALLBACK_URL: "https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/oidc/callback"
  APP_REGISTRY_PATH: "/app/config/apps.yaml"
  BASE_URL: "https://auth-gateway.apps.gold.devops.gov.bc.ca"
```

---

## Environment Promotion

```
auth-gateway-dev  →  auth-gateway-test  →  auth-gateway-prod
     (Dev1)               (Test1)               (Prod)
```

Each environment has its own:
- PostgreSQL instance and schema
- Redis instance
- Vault secrets path (`secret/auth-gateway-dev/`, `secret/auth-gateway-test/`, `secret/auth-gateway-prod/`)
- BCeID IdP metadata (dev BCeID IdP for dev/test, production BCeID IdP for prod)
- CSS Keycloak client registration (dev realm for dev/test, production realm for prod)

Promotion steps:
1. Deploy new image tag to dev namespace: `oc set image deployment/auth-gateway auth-gateway=...:new-tag -n auth-gateway-dev`
2. Run smoke tests against dev environment.
3. Tag the same image for test and deploy: repeat.
4. Obtain approval for production promotion.
5. Deploy to prod with a maintenance window if the migration is a schema change.

---

## Scaling Considerations

### Auth Service

The auth service is stateless (sessions are in Redis). Scale horizontally:

```bash
# Scale up for a high-traffic event
oc scale deployment/auth-gateway --replicas=5 -n auth-gateway-prod
```

Default: 3 replicas. Resource budget: 500m CPU, 512Mi memory per replica.

At 3 replicas, the service handles approximately 1,500 concurrent authentication flows per minute based on the 5-second average auth flow latency.

### Redis

Redis is the primary state store. Use Redis Sentinel for HA (one primary, two replicas). The auth service uses `ioredis` which supports automatic failover via Sentinel.

Configure in ConfigMap:

```yaml
REDIS_SENTINEL_HOSTS: "sentinel-0:26379,sentinel-1:26379,sentinel-2:26379"
REDIS_SENTINEL_MASTER_NAME: "auth-gateway-master"
```

### PostgreSQL

PostgreSQL holds audit logs and assertion replay prevention records. It is write-heavy but read-light. A single primary with one read replica is sufficient for production.

The audit log table grows at approximately 1KB per auth event. At 10,000 auth events per day, expect ~3.6GB per year. Plan for this in storage allocation and configure the retention policy:

```sql
-- Purge audit logs older than 2 years (run as scheduled job)
DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL '2 years';
```

---

## Database Migrations

TypeORM `synchronize: true` is disabled in production. Migrations are managed manually:

```bash
# Run pending migrations
npm run typeorm:migration:run -- -d src/data-source.ts

# Generate a new migration after entity changes
npm run typeorm:migration:generate -- -d src/data-source.ts -n AddNewField
```

Run migrations before deploying a new version that depends on schema changes.

---

## Rollback

If a deployment causes issues, roll back to the previous image:

```bash
# Roll back to the previous deployment revision
oc rollout undo deployment/auth-gateway -n auth-gateway-prod

# Or specify an image tag explicitly
oc set image deployment/auth-gateway \
  auth-gateway=artifacts.developer.gov.bc.ca/auth-gateway/auth-gateway:previous-tag \
  -n auth-gateway-prod
```

Active Redis sessions from the rolled-back period remain valid. JWT signing key changes may cause JWTs issued by the newer version to fail validation with the older version (if the JWKS endpoint no longer publishes the new key).
