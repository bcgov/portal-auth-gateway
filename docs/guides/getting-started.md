# Getting Started — Integrating with the Auth Gateway

This guide walks a new application team through every step from prerequisites to production go-live.

---

## 1. Prerequisites

Before you begin, confirm you have the following:

**OpenShift Gold namespace**
- Your app is deployed in OpenShift Gold (not Silver or Emerald).
- You have `edit` or `admin` access to your namespace.

**Vault access**
- Your team has access to the BC Gov Vault instance on the Gold cluster.
- Your namespace has a Vault role and can use Vault Agent sidecar injection.
- If not set up, follow the [BC Gov Vault onboarding guide](https://developer.gov.bc.ca/docs/default/component/vault-secrets-mgmt-doc) before proceeding.

**Contact the gateway team**
- Open a PR against `config/apps.yaml` in this repository to begin registration (Step 3 below).
- For questions before your PR, open a GitHub issue tagged `onboarding`.

---

## 2. Choose Your Integration Mode

How your app integrates depends on its technology stack and how it consumes identity.

```
Does your app currently rely on SiteMinder headers
(SMGOV_USERGUID, SM_UNIVERSALID, etc.)?
    │
    ├── Yes ──> Use SIDECAR integration
    │           (nginx sidecar injects identical headers,
    │            zero code changes required in Phase 1)
    │           See: guides/sidecar-integration.md
    │
    └── No  ──> Does your app have a modern HTTP middleware
                pipeline (Node.js, .NET 6+, Go, etc.)?
                    │
                    ├── Yes ──> Use JWT DIRECT integration
                    │           (validate RS256 JWT from JWKS endpoint)
                    │           See: guides/jwt-direct-integration.md
                    │
                    └── Not sure ──> Start with SIDECAR.
                                     You can migrate to JWT direct later.
```

Both modes use the same login flows, token issuance, and session model. The difference is only in how your app receives identity.

---

## 3. Register Your Application

App registrations are managed via `config/apps.yaml` in this repository.

### Step 3.1 — Add your app entry

Open a PR adding an entry to `config/apps.yaml`:

```yaml
apps:
  - app_id: "your-app-id"          # Unique, lowercase, hyphenated
    name: "Your Application Name"
    description: "Brief description of what the app does"
    integration_mode: "sidecar"     # sidecar | jwt-direct
    enabled: true
    auth_methods:
      - bceid-saml                  # Include methods your app needs
      # - bcsc-oidc
    redirect_uris:
      - "https://your-app.gov.bc.ca/Auth/Login/"
      - "https://your-app-dev.gov.bc.ca/Auth/Login/"
    logout_uris:
      - "https://your-app.gov.bc.ca/logout"
    tokens:
      jwt_lifetime_seconds: 900     # 15 min — match your session timeout
      refresh_token_lifetime_seconds: 28800  # 8 hours
      issue_opaque_token: true      # Required for sidecar mode
    rate_limits:
      introspect_per_minute: 1000   # Tune to your expected traffic
    sidecar:                        # Only needed for sidecar mode
      header_profile: "siteminder-compat"
      cache_introspect_seconds: 30
```

**Important constraints:**
- `app_id` must be globally unique across all registered apps.
- `redirect_uris` are matched exactly (no wildcards, no path prefix matching). List every environment's callback URL.
- `auth_methods` must include at least one of `bceid-saml` or `bcsc-oidc`.

### Step 3.2 — Gateway team review

The gateway team will review your PR for:
- Valid `redirect_uris` (no `localhost` in non-dev entries)
- Appropriate rate limits for your expected traffic
- Auth methods that match your app's actual needs

### Step 3.3 — Client credentials

After your PR merges, the gateway team will:
1. Provision a `client_id` (same as your `app_id`) and `client_secret` in Vault at:
   `secret/auth-gateway/apps/{app_id}/client_secret`
2. Notify you that the credentials are available.

Your app reads these credentials from Vault via the Vault Agent sidecar.

---

## 4. Configure Secrets

Once credentials are provisioned, configure your app to read them from Vault.

### Vault Agent sidecar annotation (OpenShift)

Add these annotations to your pod spec. Adjust the Vault path for your app:

```yaml
annotations:
  vault.hashicorp.com/agent-inject: "true"
  vault.hashicorp.com/role: "your-app-name"
  vault.hashicorp.com/agent-inject-secret-auth: "secret/auth-gateway/apps/your-app-id"
  vault.hashicorp.com/agent-inject-template-auth: |
    {{- with secret "secret/auth-gateway/apps/your-app-id" -}}
    export AUTH_GATEWAY_CLIENT_ID="{{ .Data.data.client_id }}"
    export AUTH_GATEWAY_CLIENT_SECRET="{{ .Data.data.client_secret }}"
    {{- end }}
```

Your startup script sources this file before launching the application process.

---

## 5. Integrate

### Sidecar mode

See [Sidecar Integration](sidecar-integration.md) for full instructions. Summary:

1. Add the `helm/auth-sidecar/` Helm chart to your deployment
2. Create `values-{yourapp}.yaml` with your app-specific paths and settings
3. Update your OpenShift route to point at the sidecar port (8443)

### JWT Direct mode

See [JWT Direct Integration](jwt-direct-integration.md) for full instructions. Summary:

1. Fetch the JWKS from `https://auth-gateway.apps.gold.devops.gov.bc.ca/.well-known/jwks.json`
2. Implement RS256 JWT verification using a JWKS client with caching
3. Redirect unauthenticated users to `https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/oidc/login?app_id=your-app-id&redirect_uri=...`
4. Exchange the authorization code for a JWT at `/auth/token`

---

## 6. Test in the Dev Environment

The gateway's dev environment (`auth-gateway-dev` namespace) is available for integration testing. It connects to the BCeID **dev** IdP and BCSC **dev** CSS Keycloak realm.

### Verify the login flow

```bash
# 1. Open this URL in a browser to start BCeID login
https://auth-gateway-dev.apps.gold.devops.gov.bc.ca/auth/saml/login?app_id=your-app-id&redirect_uri=https://your-app-dev.gov.bc.ca/Auth/Login/

# 2. Complete BCeID authentication (use a dev/test BCeID account)
# 3. Confirm your app receives the authorization code callback
# 4. Exchange the code for tokens at /auth/token
```

### Verify header injection (sidecar mode)

After login, make a request through the sidecar and confirm the headers are present:

```bash
curl -v https://your-app-dev.gov.bc.ca/some-protected-path \
  --cookie "auth_token=<your-opaque-token>"
# Response headers from your app should NOT include SMGOV_* headers.
# The .NET app's response body should reflect the authenticated identity,
# meaning the sidecar successfully injected headers upstream.
```

### Verify JWT validation (JWT direct mode)

```bash
# Fetch the JWKS
curl https://auth-gateway-dev.apps.gold.devops.gov.bc.ca/.well-known/jwks.json

# Decode your JWT (header + payload only, not verifying yet)
echo "<your-jwt>" | cut -d. -f2 | base64 -d 2>/dev/null | python3 -m json.tool
```

See [Local Development](local-development.md) for running the gateway locally without OpenShift.

---

## 7. Go Live

Before promoting to production:

- [ ] Integration tested end-to-end in dev environment
- [ ] Token refresh flow tested (let the JWT expire, confirm silent refresh)
- [ ] Logout tested (session cleared in both app and gateway)
- [ ] Monitoring dashboard shows your `app_id` in auth metrics
- [ ] Rate limits verified (`429` response returned correctly, not `500`)
- [ ] Spoofing test passed (inject `SMGOV_USERGUID` header manually; confirm sidecar strips it)

Promote to test, run QA, then production. Each environment uses the same `app_id` but separate client secrets and separate IdP registrations.

---

## Next Steps

- [Onboarding Checklist](onboarding-checklist.md) — use this to track every step
- [Sidecar Integration](sidecar-integration.md) — detailed sidecar setup
- [JWT Direct Integration](jwt-direct-integration.md) — detailed JWT setup
- [Troubleshooting](troubleshooting.md) — common integration errors
