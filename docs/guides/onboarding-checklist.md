# Auth Gateway Onboarding Checklist

Use this checklist to track your integration progress. Complete each section before moving to the next.

For detailed instructions on any step, see [Getting Started](getting-started.md).

---

## Setup

- [ ] Determine integration mode (`sidecar` for legacy/SiteMinder replacement, `jwt-direct` for modern apps)
- [ ] Identify auth methods needed (`bceid-saml`, `bcsc-oidc`, or both)
- [ ] List all redirect URIs for each environment (dev, test, prod) — exact URLs, no wildcards
- [ ] List all logout URIs for each environment
- [ ] Decide on JWT lifetime (default: 900s / 15 min — match your app's session timeout)
- [ ] Estimate peak introspection requests per minute for rate limit configuration
- [ ] Submit app registration PR to `config/apps.yaml`
- [ ] PR reviewed and merged by gateway team

---

## Secrets and Configuration

- [ ] Receive `client_id` confirmation from gateway team (same as your `app_id`)
- [ ] Confirm `client_secret` provisioned in Vault at `secret/auth-gateway/apps/{app_id}/client_secret`
- [ ] Add Vault Agent sidecar annotations to your pod spec
- [ ] Verify Vault Agent injects `AUTH_GATEWAY_CLIENT_ID` and `AUTH_GATEWAY_CLIENT_SECRET` at pod startup
- [ ] Configure `AUTH_GATEWAY_BASE_URL` in your app's config map (use environment-specific URLs)
  - Dev: `https://auth-gateway-dev.apps.gold.devops.gov.bc.ca`
  - Test: `https://auth-gateway-test.apps.gold.devops.gov.bc.ca`
  - Prod: `https://auth-gateway.apps.gold.devops.gov.bc.ca`

---

## Integration: Sidecar Mode

*Complete this section if `integration_mode: "sidecar"`. Skip if using `jwt-direct`.*

- [ ] Copy `helm/auth-sidecar/` chart reference into your deployment pipeline
- [ ] Create `values-{yourapp}.yaml` with your `appId`, `authGatewayUrl`, `protectedPaths`, `publicPaths`
- [ ] Set `clientCredentialsSecret` to the name of the Kubernetes Secret containing your client credentials
- [ ] Create the Kubernetes Secret in your namespace:
  ```bash
  oc create secret generic {yourapp}-auth-gateway-credentials \
    --from-literal=client_id=your-app-id \
    --from-literal=client_secret=<secret-from-vault>
  ```
- [ ] Deploy sidecar via Helm:
  ```bash
  helm upgrade --install {yourapp}-auth-sidecar ./helm/auth-sidecar \
    -f helm/auth-sidecar/values-{yourapp}.yaml \
    -n your-namespace
  ```
- [ ] Update OpenShift route to point at sidecar port (`8443`), not app port directly
- [ ] Confirm `/_auth/callback` path is NOT forwarded to your backend app (handled by sidecar only)
- [ ] Confirm `/_auth/logout` path is NOT forwarded to your backend app

---

## Integration: JWT Direct Mode

*Complete this section if `integration_mode: "jwt-direct"`. Skip if using `sidecar`.*

- [ ] Implement JWKS client with caching (recommended: refresh every 5 minutes, cache keys in memory)
- [ ] Implement JWT signature verification (RS256 against JWKS)
- [ ] Implement claims extraction: `sub`, `identity.guid`, `identity.username`, `identity.user_type`, `auth_method`
- [ ] Implement redirect to gateway login for unauthenticated requests:
  ```
  /auth/saml/login?app_id={app_id}&redirect_uri={encoded_callback_uri}
  ```
- [ ] Implement authorization code exchange at `/auth/token` (HTTP Basic auth with client credentials)
- [ ] Implement token refresh flow using `/auth/token/refresh` before JWT expiry
- [ ] Handle `401` response from expired JWT by redirecting to login
- [ ] Handle `429` rate limit response with exponential backoff

---

## Testing

- [ ] BCeID login flow works end-to-end in dev environment
- [ ] BCSC login flow works end-to-end in dev environment (if applicable)
- [ ] Logout clears session in both app and gateway
- [ ] After logout, attempting to access a protected route redirects to login
- [ ] Session timeout behaves correctly (JWT expiry → re-login or refresh)
- [ ] Token refresh extends the session without requiring re-login
- [ ] `429 Too Many Requests` returned (not `500`) when rate limit exceeded
- [ ] **Security test:** Inject a forged `SMGOV_USERGUID` header in the request; confirm app receives the gateway-injected value, not the forged one (sidecar mode only)
- [ ] **Security test:** Submit a request with an expired `auth_token` cookie; confirm redirect to login (not a 500 error)
- [ ] **Security test:** Submit a request with a tampered JWT (modify the payload, keep original signature); confirm `401` response

---

## Production Readiness

- [ ] Integration promoted to test environment and QA completed
- [ ] Load test run: verify introspection cache is working (auth service not receiving one call per request)
- [ ] Monitoring dashboard confirms your `app_id` appears in `auth_requests_total` and `auth_successes_total` metrics
- [ ] Alert rule configured: notify your team if auth failure rate for your `app_id` exceeds 10% for 5 minutes
- [ ] Incident response contacts provided to gateway team (who to call if your app has an auth outage)
- [ ] Runbook updated: document the login URL format your ops team needs if debugging a production auth issue
- [ ] Production deployment verified with real BCeID or BCSC test accounts
- [ ] Sign-off from security team (if required by your application's risk classification)

---

## Done

Once all boxes are checked, your integration is complete. Notify the gateway team so they can update the app registry status.

For ongoing maintenance, see:
- [Key Rotation](../operations/key-rotation.md) — you do not need to do anything for JWT key rotation; it is handled transparently
- [Troubleshooting](troubleshooting.md) — reference for production issues
- [Token Reference](token-reference.md) — JWT claims schema for when your app code needs to extract identity data
