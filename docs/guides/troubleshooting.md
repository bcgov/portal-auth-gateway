# Troubleshooting

Common integration issues and how to resolve them. For production incidents involving the gateway itself (not your app's integration), see [Incident Response](../operations/incident-response.md).

---

## 401 on Introspection

**Symptom:** The sidecar returns `401 Unauthorized` or the sidecar logs show `introspect returned 401`.

**Possible causes:**

### Wrong client credentials

The `client_id` or `client_secret` in the Kubernetes Secret are incorrect.

1. Verify the secret exists: `oc get secret yourapp-auth-gateway-credentials -n your-namespace`
2. Inspect the values (base64 decoded): `oc get secret yourapp-auth-gateway-credentials -o jsonpath='{.data.client_id}' | base64 -d`
3. Confirm the `client_id` matches your `app_id` in `config/apps.yaml`.
4. Contact the gateway team to verify the `client_secret` hash stored in Vault matches your actual secret.

### Expired opaque token

The `auth_token` cookie has expired (opaque token TTL in Redis reached). The introspection endpoint correctly returns `{ "active": false }`, which the sidecar treats as a `401`. This is normal behaviour — the user should be redirected to login.

Check the sidecar logs for `active: false` in the introspect response. If users are being redirected to login unexpectedly often, verify that `jwt_lifetime_seconds` in `config/apps.yaml` matches the app's session timeout expectation.

### App not registered

The `app_id` in your sidecar values file does not match any entry in `config/apps.yaml`, or the app is marked `enabled: false`.

Confirm: `grep -A5 'app_id: your-app-id' config/apps.yaml`

---

## 400 on Login (Invalid redirect_uri)

**Symptom:** After clicking "Sign in," the browser lands on a gateway error page: `400 Bad Request — invalid redirect_uri`.

**Cause:** The `redirect_uri` in the login URL does not exactly match any URI registered in `config/apps.yaml` for your `app_id`.

The gateway performs **exact string matching** — no wildcards, no trailing-slash tolerance, no case normalization.

**Fix:** Compare the `redirect_uri` your app is sending (check the browser's URL bar when the error occurs) with the `redirect_uris` list in `config/apps.yaml`. They must be identical. If the URI needs to be added, submit a PR.

Common mismatches:
- Missing or extra trailing slash: `https://your-app.gov.bc.ca/callback` vs `https://your-app.gov.bc.ca/callback/`
- HTTP vs HTTPS: `http://` vs `https://`
- Wrong environment URL in the registered list (dev URI used in test environment)

---

## 400 on Login (Unknown app_id)

**Symptom:** Gateway error page: `400 Bad Request — unknown app_id`.

**Cause:** The `app_id` query parameter in the login URL does not match any registered app, or the app is disabled.

**Fix:** Confirm `app_id` in `config/apps.yaml` matches exactly what your app is sending. Check for typos, extra whitespace, or case differences.

---

## 429 Rate Limited

**Symptom:** Requests return `429 Too Many Requests` with a `Retry-After: N` header.

**Cause:** Your app has exceeded one of the rate limits:
- Per-IP: 60 requests/minute to auth endpoints (login, token)
- Per-app: configurable requests/minute to the introspection endpoint (default 1000)
- Global: 5000 requests/minute across all endpoints

**What to do:**
1. Check which endpoint is being rate limited. The response body includes a `limit` field indicating which limit was hit.
2. If it is the introspection endpoint: verify the sidecar cache is working. Each user should produce at most one introspection call per 30 seconds — not one per request. If the cache is not working, see the [Sidecar Integration troubleshooting section](sidecar-integration.md#introspection-cache-not-working).
3. If your app legitimately needs a higher introspection limit, submit a PR updating `rate_limits.introspect_per_minute` in `config/apps.yaml` with justification.
4. **Do not retry immediately.** Implement exponential backoff — wait at least `Retry-After` seconds before retrying.

---

## Session Timeout (JWT Expired / Cookie Missing)

**Symptom:** User is redirected to login mid-session, or receives a "session expired" page.

**Possible causes:**

### JWT expired (JWT direct mode)

Your app is not refreshing the JWT before it expires. The default JWT lifetime is 900 seconds (15 minutes). Implement proactive refresh: when the JWT has fewer than 60 seconds remaining, call `/auth/token/refresh` before the next request.

See [JWT Direct Integration — Token Refresh Flow](jwt-direct-integration.md#6-token-refresh-flow).

### Cookie missing (sidecar mode)

The `auth_token` cookie was not set correctly, or was cleared by the browser.

Possible causes:
- The `/_auth/callback` path was forwarded to your backend app instead of being handled by the sidecar. The sidecar must intercept this path to set the cookie.
- The cookie domain is wrong. The `auth_token` cookie is set on the domain of your callback URL. If your app operates on a different domain or subdomain, the cookie will not be sent.
- The user's browser blocks `SameSite=Lax` cookies in certain contexts (rare).

### Redis session expired

If the gateway's Redis session expires (due to the refresh token lifetime being reached, or a Redis failure), all tokens are invalid. The user must re-login. This is expected behaviour.

---

## SAML Assertion Errors

**Symptom:** Login fails after BCeID authentication. Browser shows a gateway error page. Gateway logs show a SAML validation error.

### Signature validation failed

`error: SAML response signature invalid`

- The BCeID IdP certificate configured in the gateway has expired or does not match the current IdP certificate.
- Check the configured `SAML_IDP_CERT` environment variable and compare with the current BCeID IdP metadata.
- The gateway team must update the IdP certificate in Vault and redeploy.

### Assertion conditions failed

`error: SAML NotOnOrAfter condition expired`

- The gateway server's clock is significantly out of sync with the BCeID IdP's clock.
- OpenShift nodes use NTP synchronization. If this error appears consistently, check node time sync status with the platform team.
- A small window (a few seconds) of clock skew is tolerable; the SAML library's default tolerance is 60 seconds.

### Audience restriction failed

`error: SAML AudienceRestriction mismatch`

- The `SAML_SP_ENTITY_ID` environment variable does not match what is configured in the BCeID IdP metadata for the gateway's SP registration.
- Contact the BCeID team to verify the SP entity ID in their IdP configuration.

### Replay attack detected

`error: SAML assertion ID already seen`

- A SAML response was submitted twice. This is expected behaviour — the assertion ID is stored in PostgreSQL after the first use.
- If a user legitimately sees this error, they may have clicked "back" and resubmitted a POST, or a browser extension is replaying requests. Instruct them to navigate directly to the app URL.

---

## OIDC Callback Errors

**Symptom:** Login fails after BCSC authentication. Browser shows an error after redirecting back from Keycloak.

### State mismatch

`error: OIDC state parameter mismatch`

- The `state` parameter in the Keycloak callback does not match the value stored in the gateway's Redis session.
- This can happen if the user has multiple browser tabs attempting login simultaneously, or if the gateway's Redis session expired during the login flow (unlikely given the 60-second code TTL).
- The user should retry login from a single browser tab.

### PKCE verification failed

`error: OIDC code challenge verification failed`

- The `code_verifier` stored in the session does not match the `code_challenge` sent to Keycloak.
- This should not occur in normal operation — it indicates a bug in the gateway's session management. File a bug report with the correlation ID from the error response.

---

## Sidecar Not Injecting Headers

**Symptom:** Your backend app receives no `HTTP_SMGOV_USERGUID` or similar headers, even for authenticated requests.

**Checklist:**

1. **Confirm the sidecar is handling the request.** Check the OpenShift route: `oc get route your-app-route -n your-namespace`. The target port should be the sidecar port (8443), not the app's port.

2. **Check the introspection result.** Add a log line to your backend app to print all received headers. If no `HTTP_SMGOV_*` headers are present, the sidecar received `active: false` from introspection.

3. **Verify the header profile.** Confirm `headerProfile: siteminder-compat` in your values file (not `minimal`).

4. **Check the nginx config generated by Helm.** Exec into the sidecar container and read the nginx config:
   ```bash
   oc exec -it <pod-name> -c auth-sidecar -- cat /etc/nginx/nginx.conf
   ```
   Verify the header injection directives are present for `proxy_set_header HTTP_SMGOV_USERGUID`.

5. **Confirm the path is protected.** If the request path is not in `protectedPaths`, the sidecar forwards it without authentication. Headers are only injected for protected paths with valid sessions.

---

## Checking Correlation IDs

Every auth gateway log entry includes a `correlation_id` field. The gateway also sets an `X-Correlation-ID` response header.

When reporting an issue to the gateway team, include:
1. The `X-Correlation-ID` from the response headers of the failing request.
2. The approximate time of the failure (UTC).
3. The `app_id` involved.

This allows the gateway team to find the exact log entry in the EFK stack.

---

## Useful curl Commands

### Test login URL manually

```bash
# Open this in a browser (curl will not follow SAML redirects correctly)
echo "https://auth-gateway-dev.apps.gold.devops.gov.bc.ca/auth/saml/login?app_id=your-app-id&redirect_uri=https%3A%2F%2Fyour-app-dev.gov.bc.ca%2FAuth%2FLogin%2F"
```

### Test introspection directly

```bash
curl -X POST https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/introspect \
  -H "Authorization: Basic $(echo -n 'your-app-id:your-client-secret' | base64)" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "token=your-opaque-token"
```

Expected: `{"active":true,...}` or `{"active":false}`

### Check JWKS

```bash
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/.well-known/jwks.json | python3 -m json.tool
```

### Health check

```bash
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/health/ready
```

Expected: `{"status":"ok","..."}` — includes Redis and PostgreSQL connectivity status.
