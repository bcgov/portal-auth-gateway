# Local Development Guide

This guide covers running the auth gateway locally for integration development and testing, without needing access to the real BCeID or BCSC identity providers.

---

## Prerequisites

- Node.js 20+ (check: `node --version`)
- Docker and Docker Compose (check: `docker --version`)
- npm 10+ (check: `npm --version`)
- `curl` or a REST client for testing

---

## 1. Start Infrastructure Services

The auth gateway requires PostgreSQL and Redis. A `docker-compose.yaml` is provided:

```bash
cd auth-gateway/

# Start PostgreSQL and Redis in the background
docker compose up -d

# Verify both are healthy
docker compose ps
```

Expected output: both `auth-gateway-postgres` and `auth-gateway-redis` showing `(healthy)`.

PostgreSQL is available at `localhost:5432` (user: `authgateway`, password: `authgateway`, database: `authgateway`).
Redis is available at `localhost:6379`.

---

## 2. Configure the Local Environment

Copy the sample environment file (if present) or create a `.env` file:

```bash
# .env — local development only, do not commit
PORT=3000
NODE_ENV=development

# PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=authgateway
DB_PASSWORD=authgateway
DB_DATABASE=authgateway

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379

# JWT — dev mode generates an ephemeral key if not set
# For repeatable local testing, generate a key pair:
#   openssl genrsa -out jwt.key 2048
#   openssl rsa -in jwt.key -pubout -out jwt.crt
# Then set:
# JWT_PRIVATE_KEY_PATH=./jwt.key
JWT_ISSUER=https://auth-gateway.gov.bc.ca

# SAML — leave blank to use mock SAML (see Section 4)
SAML_SP_ENTITY_ID=https://auth-gateway.gov.bc.ca/saml/metadata
SAML_SP_ACS_URL=http://localhost:3000/auth/saml/callback
SAML_IDP_ENTITY_ID=
SAML_IDP_SSO_URL=
SAML_IDP_CERT=

# OIDC — leave blank to skip OIDC (see Section 5)
OIDC_ISSUER=
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
OIDC_CALLBACK_URL=http://localhost:3000/auth/oidc/callback

# App registry
APP_REGISTRY_PATH=config/apps.yaml

# Rate limits (relaxed for local dev)
RATE_LIMIT_AUTH_PER_IP=1000
RATE_LIMIT_INTROSPECT_PER_APP=10000
RATE_LIMIT_GLOBAL=50000

BASE_URL=http://localhost:3000
```

---

## 3. Start the Auth Gateway

```bash
# Install dependencies (first time only)
npm install

# Start in watch mode (auto-restarts on file changes)
npm run start:dev
```

The gateway starts on `http://localhost:3000`. You should see:

```
[NestApplication] Nest application successfully started +Xms
[TokenService] No RSA key configured — generating ephemeral key pair (dev mode only)
[AppRegistryService] Loading app registry from: /path/to/config/apps.yaml
[AppRegistryService] Registered app: myss-legacy (MySelfServe)
[AppRegistryService] Registered app: test-app (Test Application)
[AppRegistryService] App registry loaded: 2 app(s)
```

The `ephemeral key pair` warning is expected in dev mode — a new key pair is generated at startup. JWTs from the previous run will not validate after restart. Use `JWT_PRIVATE_KEY_PATH` to configure a persistent key for development.

### Verify the gateway is running

```bash
curl http://localhost:3000/health
curl http://localhost:3000/health/ready
curl http://localhost:3000/.well-known/jwks.json
```

---

## 4. Simulating BCeID (Mock SAML Callback)

When `SAML_IDP_SSO_URL` and `SAML_IDP_CERT` are not configured, the gateway cannot initiate a real SAML flow. To test the post-authentication path (token issuance, introspection, header injection), you can simulate the SAML callback directly.

The SAML ACS endpoint (`POST /auth/saml/callback`) expects a `SAMLResponse` form parameter containing a Base64-encoded SAML response. For local testing, you can bypass the SAML IdP entirely by posting a mock SAML response.

### Generating a mock SAML response

The `test/` directory contains test utilities for creating SAML assertions. You can use them from the REPL:

```bash
# Run a test that exercises the SAML callback
npm test -- --testPathPattern saml

# Or run a specific test that calls the SAML callback:
npm test -- saml.service.spec
```

Alternatively, to test via curl with a pre-built mock response, use the dev-only test endpoint. **This endpoint is only active when `NODE_ENV=development`:**

```bash
# Simulate a successful BCeID Basic login for app "test-app"
curl -X POST http://localhost:3000/auth/dev/mock-login \
  -H "Content-Type: application/json" \
  -d '{
    "app_id": "test-app",
    "redirect_uri": "http://localhost:4200/callback",
    "identity": {
      "guid": "AABBCCDD11223344AABBCCDD11223344",
      "username": "testuser",
      "user_type": "Individual",
      "display_name": "Test User",
      "email": "testuser@example.com"
    },
    "auth_method": "bceid-saml"
  }'
```

The response is a redirect to `redirect_uri?code=<authz_code>`. Exchange the code for tokens as you would in a real flow.

**This endpoint does not exist in non-development environments.**

---

## 5. Simulating BC Services Card (Mock OIDC)

When `OIDC_ISSUER` is not configured, the OIDC login flow will fail. For local testing:

Option 1: Use [Keycloak](https://www.keycloak.org/) locally via Docker as a mock OIDC provider.

```bash
# Start a local Keycloak instance
docker run -p 8080:8080 \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=admin \
  -e KC_BOOTSTRAP_ADMIN_PASSWORD=admin \
  quay.io/keycloak/keycloak:latest start-dev

# Access Keycloak admin at http://localhost:8080
# Create a realm, client, and test user
```

Then configure the `.env` with your local Keycloak issuer and client credentials.

Option 2: Use the mock OIDC login endpoint (same as mock SAML, specify `"auth_method": "bcsc-oidc"`):

```bash
curl -X POST http://localhost:3000/auth/dev/mock-login \
  -H "Content-Type: application/json" \
  -d '{
    "app_id": "test-app",
    "redirect_uri": "http://localhost:4200/callback",
    "identity": {
      "guid": "BCSC00001234567890BCSC00001234",
      "username": "bc.services.card.user",
      "user_type": "Individual",
      "display_name": "BC Services Card User",
      "email": "bcsc@example.com"
    },
    "auth_method": "bcsc-oidc"
  }'
```

---

## 6. Testing with curl Examples

### Full token flow

```bash
# Step 1: Get an authorization code (use mock login in dev)
CODE=$(curl -s -X POST http://localhost:3000/auth/dev/mock-login \
  -H "Content-Type: application/json" \
  -d '{"app_id":"test-app","redirect_uri":"http://localhost:4200/callback","identity":{"guid":"AA11BB22CC33DD44AA11BB22CC33DD44","username":"devuser","user_type":"Individual","display_name":"Dev User","email":"dev@example.com"},"auth_method":"bceid-saml"}' \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('code',''))")

echo "Authorization code: $CODE"

# Step 2: Exchange code for tokens
# client_id=test-app, client_secret=test-secret (see config/apps.yaml for test-app)
TOKENS=$(curl -s -X POST http://localhost:3000/auth/token \
  -H "Authorization: Basic $(echo -n 'test-app:test-secret' | base64)" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=authorization_code&code=$CODE")

echo "$TOKENS" | python3 -m json.tool

JWT=$(echo "$TOKENS" | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")
OPAQUE=$(echo "$TOKENS" | python3 -c "import sys,json; print(json.load(sys.stdin).get('opaque_token',''))")

# Step 3: Decode the JWT (header + payload only)
echo "$JWT" | cut -d. -f2 | base64 -d 2>/dev/null | python3 -m json.tool

# Step 4: Introspect the opaque token
curl -s -X POST http://localhost:3000/auth/introspect \
  -H "Authorization: Basic $(echo -n 'test-app:test-secret' | base64)" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "token=$OPAQUE" | python3 -m json.tool
```

### Check session

```bash
curl -s http://localhost:3000/auth/session \
  -H "Authorization: Bearer $JWT" | python3 -m json.tool
```

### Prometheus metrics

```bash
curl http://localhost:3000/metrics | grep auth_
```

---

## 7. Running Tests

```bash
# Unit tests
npm test

# Unit tests in watch mode
npm run test:watch

# Coverage report
npm run test:cov

# End-to-end tests (requires running infrastructure — start docker compose first)
npm run test:e2e
```

Test files are co-located with the source files they test (`*.spec.ts`). End-to-end tests are in the `test/` directory.

### Test coverage targets

| Module | Coverage target |
|--------|----------------|
| `token/` | 90%+ |
| `saml/` | 80%+ |
| `oidc/` | 80%+ |
| `app-registry/` | 90%+ |
| `security/` | 90%+ |

---

## 8. Swagger UI

The Swagger UI is available at `http://localhost:3000/api` when running in development mode. It is disabled in production.

All endpoints that require client authentication (`Authorization: Basic`) can be tested via the "Authorize" button in Swagger UI. Use `test-app` as `client_id` and `test-secret` as `client_secret`.

---

## Stopping the Environment

```bash
# Stop the gateway (Ctrl+C in the terminal running npm run start:dev)

# Stop and remove Docker containers
docker compose down

# Remove volumes (wipes PostgreSQL and Redis data)
docker compose down -v
```
