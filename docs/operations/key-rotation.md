# Key Rotation Procedures

This document describes rotation procedures for all cryptographic keys and secrets used by the auth gateway.

**Do not improvise during rotation.** Follow these procedures exactly. Key rotation errors can invalidate all active user sessions or break SAML federation with BCeID.

---

## Overview of Keys and Certificates

| Secret | Location | Algorithm | Rotation Frequency |
|--------|----------|----------|-------------------|
| JWT signing key | Vault `secret/auth-gateway/jwt` | RS256 (4096-bit RSA) | Quarterly or on compromise |
| SAML SP private key | Vault `secret/auth-gateway/saml` | RS256 (4096-bit RSA) | Annually or before expiry (3-year cert) |
| SAML SP certificate | Vault `secret/auth-gateway/saml` | X.509 self-signed | Annually or before expiry |
| CSS Keycloak client secret | Vault `secret/auth-gateway/oidc` | Random 256-bit | Annually or on compromise |
| Per-app client secrets | Vault `secret/auth-gateway/apps/{id}` | Random 256-bit | On request or annually |

---

## JWT Signing Key Rotation

The JWT signing key rotation uses a **dual-key JWKS** approach: during the rotation window, the gateway publishes both the old and new public keys. JWTs signed by either key validate successfully. This allows cached JWTs to remain valid through the rotation without forcing immediate re-login.

### Rotation Window

- Publish new key in JWKS: **T**
- Remove old key from JWKS: **T + 24 hours** (after all old JWTs have expired, given 15-minute JWT lifetime)

### Step-by-Step Procedure

**Step 1: Generate the new key pair**

```bash
# Generate a new 4096-bit RSA key
openssl genrsa -out jwt-new.key 4096

# Convert to JWK format
node -e "
const jose = require('jose');
const fs = require('fs');
async function main() {
  const pem = fs.readFileSync('jwt-new.key', 'utf8');
  const key = await jose.importPKCS8(pem, 'RS256');
  const jwk = await jose.exportJWK(key);
  jwk.use = 'sig';
  jwk.alg = 'RS256';
  jwk.kid = '$(date +%Y-q%q)';  // e.g., 2026-q2
  console.log(JSON.stringify(jwk));
}
main();
" > jwt-new.jwk.json
```

**Step 2: Store the new key in Vault alongside the old key**

```bash
# Read the current key (keep it — needed for the transition period)
CURRENT_KEY=$(vault kv get -field=private_key secret/auth-gateway/jwt)
NEW_KEY=$(cat jwt-new.jwk.json)

# Update Vault with both keys
vault kv put secret/auth-gateway/jwt \
  private_key="$NEW_KEY" \
  previous_private_key="$CURRENT_KEY"
```

**Step 3: Update the TokenService to publish both keys in JWKS**

The `TokenService.getJwks()` method must be updated to return both the new and previous public keys. The gateway reads both from Vault:

```typescript
// Returns both current and previous keys during rotation window
getJwks(): { keys: jose.JWK[] } {
  const keys = [this.publicJwk];
  if (this.previousPublicJwk) {
    keys.push(this.previousPublicJwk);
  }
  return { keys };
}
```

**Step 4: Deploy the updated gateway**

```bash
oc rollout restart deployment/auth-gateway -n auth-gateway-prod
```

Verify the JWKS endpoint returns two keys:

```bash
curl https://auth-gateway.apps.gold.devops.gov.bc.ca/.well-known/jwks.json | python3 -m json.tool
# Expect: { "keys": [ {...kid: "2026-q2"...}, {...kid: "2026-q1"...} ] }
```

**Step 5: Wait 24 hours**

All JWTs issued with the old key will expire within 15 minutes of the rotation. Wait 24 hours as a conservative safety margin.

**Step 6: Remove the old key**

```bash
vault kv put secret/auth-gateway/jwt \
  private_key="$NEW_KEY"
  # previous_private_key is no longer stored
```

Deploy again to pick up the updated Vault secret:

```bash
oc rollout restart deployment/auth-gateway -n auth-gateway-prod
```

Verify the JWKS endpoint now returns only one key.

**Step 7: Clean up**

```bash
rm jwt-new.key jwt-new.jwk.json
```

---

## SAML SP Certificate Rotation

The SAML SP certificate is registered with the BCeID IdP. Rotation requires coordination with the BCeID team and must be planned well in advance of the certificate expiry date. Start this process **at least 60 days** before the current certificate expires.

### Rotation Timeline

- T-60 days: Begin process, generate new certificate
- T-45 days: Submit new SP metadata to BCeID team
- T-30 days: BCeID team confirms new certificate is active in their IdP
- T-7 days: Deploy gateway with new certificate, keep old certificate active for dual-SP period
- T+0 (expiry): Old certificate removed

### Step-by-Step Procedure

**Step 1: Generate the new SP key and certificate**

```bash
openssl req -x509 -newkey rsa:4096 \
  -keyout saml-sp-new.key \
  -out saml-sp-new.crt \
  -days 1095 \
  -nodes \
  -subj "/CN=auth-gateway.gov.bc.ca/O=Province of British Columbia"
```

**Step 2: Generate new SP metadata**

The SP metadata XML includes the new certificate. Generate it from the gateway:

```bash
curl https://auth-gateway-dev.apps.gold.devops.gov.bc.ca/auth/saml/metadata
```

With the new certificate configured in a test environment, the metadata will include the new certificate fingerprint.

**Step 3: Submit new SP metadata to BCeID team**

Email the BCeID team at `bceid@gov.bc.ca` with:
- The new SP metadata XML
- The planned rotation date
- Request confirmation when the new certificate is registered in their IdP

**Step 4: After BCeID confirmation — store the new certificate in Vault**

```bash
vault kv put secret/auth-gateway/saml \
  private_key="$(cat saml-sp-new.key)" \
  certificate="$(cat saml-sp-new.crt)"
```

**Step 5: Deploy the updated gateway**

```bash
oc rollout restart deployment/auth-gateway -n auth-gateway-prod
```

Test a BCeID login flow to confirm the new certificate is accepted by the BCeID IdP.

**Step 6: Clean up**

```bash
rm saml-sp-new.key saml-sp-new.crt
```

---

## CSS Keycloak (OIDC) Client Secret Rotation

**Step 1: Generate a new client secret in the CSS Keycloak admin console**

1. Log in to the [BC Gov CSS Keycloak admin](https://bcgov.github.io/sso-requests) portal.
2. Navigate to your auth gateway client in the production realm.
3. Under Credentials, regenerate the client secret.
4. Copy the new secret value immediately (it is only shown once).

**Step 2: Store in Vault**

```bash
vault kv put secret/auth-gateway/oidc \
  client_secret="<new-secret>"
```

**Step 3: Deploy to pick up the new secret**

```bash
oc rollout restart deployment/auth-gateway -n auth-gateway-prod
```

**Step 4: Test BCSC login**

Verify a BCSC login flow succeeds. The old secret is now invalid — if the deployment fails to pick up the new secret, BCSC logins will fail.

---

## Per-App Client Secret Rotation

App teams may request a client secret rotation at any time (e.g., if a secret is suspected to be compromised).

**Step 1: Generate a new secret**

```bash
NEW_SECRET=$(openssl rand -hex 32)
```

**Step 2: Store in Vault**

```bash
vault kv put secret/auth-gateway/apps/{app_id} \
  client_id="{app_id}" \
  client_secret="$NEW_SECRET"
```

**Step 3: Provide the new secret to the app team via secure channel**

The app team must:
- Update their Kubernetes Secret or Vault path with the new secret
- Redeploy their application to pick up the new value

**Step 4: Coordinate the cutover**

The old secret is invalidated when Vault is updated and the gateway restarts. Coordinate the timing so the app team's deployment with the new secret is ready before the gateway restart.

If the app team cannot update immediately, the gateway can temporarily maintain both old and new secrets during a transition window. Contact the gateway team to arrange this.

**Step 5: Verify**

After both the gateway and app are redeployed, test an introspection call from the app with the new credentials:

```bash
curl -X POST https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/introspect \
  -H "Authorization: Basic $(echo -n '{app_id}:new-secret' | base64)" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "token=test-token"
# Expect: {"active":false} — not a 401
```

---

## Vault Secret Rotation

All secrets are stored at versioned paths in Vault. When updating secrets:

1. `vault kv put` creates a new version while keeping the old version accessible.
2. The gateway reads the latest version at startup via Vault Agent.
3. To roll back to a previous version: `vault kv rollback -version=N secret/auth-gateway/{path}`

Vault audit logs record all secret reads and writes. Review them if a compromise is suspected:

```bash
vault audit list
# Then review the audit log for the secret path and time range
```

---

## JWKS Key Rollover for Downstream Apps

Downstream apps that cache the JWKS (JWT direct integrations) need to handle the rollover gracefully:

1. **Key ID (`kid`) miss handling:** If a JWT's `kid` is not found in the cached JWKS, the app must re-fetch the JWKS once before treating the token as invalid. This is standard practice and handled automatically by libraries like `jose`'s `createRemoteJWKSet`.

2. **Cache TTL:** Recommend a 5-minute JWKS cache. This means JWTs signed with the new key will be validated correctly within 5 minutes of key rotation.

3. **No action required by app teams** for a standard rotation following this procedure. The dual-key JWKS window covers the transition.

If an emergency rotation is required (key compromise), old JWTs may be invalidated immediately. This will require all users to re-authenticate. Notify all registered app teams before performing an emergency rotation.
