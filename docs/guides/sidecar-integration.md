# Sidecar Integration Guide

This guide is for teams integrating a legacy application (typically .NET Framework or another app that previously relied on SiteMinder) using the nginx sidecar pattern.

**If your app is modern and can validate JWTs directly, see [JWT Direct Integration](jwt-direct-integration.md) instead.**

---

## What the Sidecar Does

The nginx sidecar is a second container deployed in your existing OpenShift pod. The OpenShift route is updated to send traffic to the sidecar port instead of directly to your app. The sidecar:

1. **Protects configured paths** — checks for a valid `auth_token` cookie on every request to protected routes.
2. **Redirects unauthenticated users** — sends them to the auth gateway login URL.
3. **Validates tokens via introspection** — calls the auth gateway's `/auth/introspect` endpoint on the first request (and every 30 seconds thereafter). Results are cached to avoid per-request introspection overhead.
4. **Injects SiteMinder-compatible headers** — maps JWT claims to the same HTTP server variables SiteMinder used to inject (`HTTP_SMGOV_USERGUID`, `HTTP_SM_UNIVERSALID`, etc.). Your .NET app reads these headers exactly as before.
5. **Strips inbound spoofed headers** — unconditionally removes all `HTTP_SMGOV_*` and `HTTP_SM_*` headers from inbound requests before forwarding, preventing header injection attacks.
6. **Forwards to your app** — proxies the authenticated, header-enriched request to your backend on `127.0.0.1:{backendPort}`.
7. **Handles logout** — intercepts `/_auth/logout`, revokes the session at the gateway, clears the cookie, and redirects to your registered logout URI.

---

## Header Mapping: `siteminder-compat` Profile

The `siteminder-compat` profile is the default for legacy .NET apps. It injects headers that exactly match what SiteMinder used to inject:

| JWT Claim | Injected Header | SiteMinder Equivalent | Notes |
|-----------|----------------|----------------------|-------|
| `identity.guid` | `HTTP_SMGOV_USERGUID` | `SMGOV_USERGUID` | BCeID GUID (32-char hex) |
| `identity.username` | `HTTP_SM_UNIVERSALID` | `SM_UNIVERSALID` | BCeID username |
| `identity.user_type` | `HTTP_SMGOV_USERTYPE` | `SMGOV_USERTYPE` | `Individual`, `Business`, or `Internal` |
| `bceid.business_guid` | `HTTP_SMGOV_BUSINESSGUID` | `SMGOV_BUSINESSGUID` | Business BCeID GUID; omitted if null |
| `auth_method` | `HTTP_X_AUTH_METHOD` | *(new)* | `bceid-saml` or `bcsc-oidc` |
| `session_id` | `HTTP_X_AUTH_SESSION` | *(new)* | Gateway session reference |

**Stripped inbound headers:** `HTTP_SMGOV_*`, `HTTP_SM_*`

The two new headers (`HTTP_X_AUTH_METHOD` and `HTTP_X_AUTH_SESSION`) are additional. Existing .NET code that ignores unknown headers will not be affected.

### Alternative: `minimal` Profile

For apps that only need basic identity and do not need SiteMinder compatibility:

| JWT Claim | Injected Header |
|-----------|----------------|
| `identity.guid` | `HTTP_X_AUTH_USER_GUID` |
| `identity.username` | `HTTP_X_AUTH_USERNAME` |
| `auth_method` | `HTTP_X_AUTH_METHOD` |

**Stripped inbound headers:** `HTTP_X_AUTH_*`

To use this profile, set `headerProfile: minimal` in your Helm values file.

---

## Cookie Flow

The sidecar uses a first-party cookie on your app's domain to avoid cross-domain issues. Here is the full flow:

```
1. User visits protected page (no cookie)
   Sidecar detects missing auth_token cookie
   → Redirect to:
     https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/saml/login
       ?app_id=your-app-id
       &redirect_uri=https://your-app.gov.bc.ca/_auth/callback
         ?return_to=<original_url_base64>

2. Auth gateway completes SAML/OIDC flow with IdP
   → Issues short-lived authorization code (60-second TTL)
   → Redirects browser to: https://your-app.gov.bc.ca/_auth/callback?code=<authz_code>

3. Sidecar intercepts /_auth/callback (never forwarded to backend app)
   → POST https://auth-gateway...../auth/token
       Authorization: Basic <base64(client_id:client_secret)>
       Body: grant_type=authorization_code&code=<authz_code>
   → Receives opaque token
   → Sets cookie: auth_token=<opaque_token>; Secure; HttpOnly; SameSite=Lax; Path=/
   → Redirects browser to original URL

4. Subsequent requests carry auth_token cookie
   → Sidecar calls /auth/introspect (or uses cached result)
   → Injects identity headers
   → Forwards to backend app on 127.0.0.1:{backendPort}
```

The `/_auth/callback` and `/_auth/logout` paths are reserved by the sidecar. They are never forwarded to your backend app.

---

## Adding the Sidecar to Your OpenShift Deployment

### Step 1 — Reference the Helm chart

The `helm/auth-sidecar/` chart is in the auth-gateway repository. Reference it from your app's deployment pipeline:

```bash
# Install or upgrade the sidecar resources in your namespace
helm upgrade --install your-app-auth-sidecar \
  /path/to/auth-gateway/helm/auth-sidecar \
  -f values-yourapp.yaml \
  -n your-namespace
```

### Step 2 — Create your values file

Copy the template below and fill in your values:

```yaml
# values-yourapp.yaml

appId: your-app-id               # Must match your config/apps.yaml entry
appName: yourapp                 # Short name for resource naming

authGatewayUrl: https://auth-gateway.apps.gold.devops.gov.bc.ca

backendPort: 8080                # Port your backend app listens on
sidecarPort: 8443                # Port the sidecar listens on (route target)

sidecarImage: "artifacts.developer.gov.bc.ca/auth-gateway/auth-sidecar:1.0.0"

# Paths that require authentication
protectedPaths:
  - /Auth/                       # Adjust to your protected route prefixes

# Paths that bypass authentication (informational — falls through to public catch-all)
publicPaths:
  - /Home
  - /Registration
  - /Error

headerProfile: siteminder-compat

introspectCacheTTL: 30           # Seconds to cache a valid introspection result

# Name of the Kubernetes Secret with client_id and client_secret keys
clientCredentialsSecret: yourapp-auth-gateway-credentials

resources:
  requests:
    cpu: 50m
    memory: 64Mi
  limits:
    cpu: 100m
    memory: 128Mi
```

### Step 3 — Create the client credentials secret

```bash
oc create secret generic yourapp-auth-gateway-credentials \
  --from-literal=client_id=your-app-id \
  --from-literal=client_secret=<value-from-vault> \
  -n your-namespace
```

### Step 4 — Update your OpenShift route

Change the route to target the sidecar service port instead of your app's service directly:

```yaml
# In your route spec:
spec:
  to:
    kind: Service
    name: yourapp-sidecar        # Created by the Helm chart
  port:
    targetPort: 8443
  tls:
    termination: edge
```

The Helm chart creates a separate `yourapp-sidecar` Service targeting the sidecar container's port. Your original Service (targeting the app container's port) is unchanged and still reachable within the cluster by other pods.

---

## Verifying Header Injection

After deployment, confirm headers are being injected correctly:

### Using a debug endpoint

If your backend app has an endpoint that echoes request headers (common in dev environments):

```bash
curl https://your-app-dev.gov.bc.ca/debug/headers \
  --cookie "auth_token=<valid-opaque-token>"
```

Expected output should include:
```
HTTP_SMGOV_USERGUID: CDF6DB71B06547ED8D0314794E45172F
HTTP_SM_UNIVERSALID: jsmith
HTTP_SMGOV_USERTYPE: Individual
HTTP_X_AUTH_METHOD: bceid-saml
HTTP_X_AUTH_SESSION: abc123def456
```

### Confirming header stripping

Send a request with a forged identity header:

```bash
curl https://your-app-dev.gov.bc.ca/some-protected-path \
  --cookie "auth_token=<valid-opaque-token>" \
  -H "SMGOV_USERGUID: ATTACKER_GUID"
```

Your backend app must receive the gateway-injected `HTTP_SMGOV_USERGUID`, not the value you sent. If the app receives the forged value, the sidecar stripping configuration is incorrect.

---

## MySelfServe Example

MySelfServe uses these values (see `helm/auth-sidecar/values-myss.yaml`):

```yaml
appId: myss-legacy
appName: myss
protectedPaths:
  - /Auth/
publicPaths:
  - /Home
  - /Registration
  - /GetStarted
  - /Offline
  - /BusPass
  - /AOLogin
  - /Apply
  - /AODynamicForm
  - /Error
  - /AOSessionTimeout
  - /AOSignout
  - /Terms
  - /EligibilityEstimator
  - /PIN
  - /HowToApply
  - /PageNotFound
headerProfile: siteminder-compat
introspectCacheTTL: 30
clientCredentialsSecret: myss-auth-gateway-credentials
```

Only `/Auth/` is protected. All other paths are public. The sitecar protects `/Auth/Login`, `/Auth/Dashboard`, `/Auth/Messages`, and all other controller actions under the `/Auth/` prefix.

---

## Troubleshooting Sidecar Issues

### Redirect loop on login

**Symptom:** Browser loops between the app and the gateway login URL continuously.

**Causes:**
- `_auth/callback` path is being forwarded to your backend app. The sidecar intercepts this path to exchange the code for a token. If your nginx config does not have a `location /_auth/callback` block, the callback never completes and the cookie is never set.
- `redirect_uri` in `config/apps.yaml` does not exactly match the URI the sidecar is using for the callback. Check for trailing slashes and URL encoding.

### 401 on introspection

**Symptom:** Sidecar returns `401 Unauthorized` to the browser on all requests, even after completing login.

**Causes:**
- `client_id` or `client_secret` in the Kubernetes Secret are incorrect.
- The Kubernetes Secret name does not match `clientCredentialsSecret` in your values file.
- The `auth_token` cookie was set for the wrong domain.

See [Troubleshooting](troubleshooting.md#401-on-introspection) for more detail.

### Headers not injected

**Symptom:** Backend app receives no `HTTP_SMGOV_*` headers.

**Causes:**
- `headerProfile` in your values file is set to `minimal` instead of `siteminder-compat`.
- Introspection returned `{ "active": false }` — the token expired or was revoked.
- The route is not pointing at the sidecar port. Confirm `oc get route` shows the sidecar service as the backend.

### Introspection cache not working (high load on auth service)

**Symptom:** Auth service metrics show one introspection call per request from your app.

**Cause:** nginx proxy cache is not configured correctly. Confirm `introspectCacheTTL` is set to a non-zero value in your values file and that the nginx config was regenerated by the Helm chart after the change.

---

## Next Steps

- [Token Reference](token-reference.md) — full JWT claims schema
- [Authentication Flows](authentication-flows.md) — detailed flow diagrams
- [Troubleshooting](troubleshooting.md) — full troubleshooting reference
