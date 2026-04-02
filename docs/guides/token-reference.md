# Token Reference

This document describes the JWT claims schema, all token types and lifetimes, the introspection response format, and the JWKS structure.

---

## JWT Claims Schema

All JWTs issued by the gateway use RS256 and contain the following claims:

```json
{
  "sub": "CDF6DB71B06547ED8D0314794E45172F",
  "iss": "https://auth-gateway.gov.bc.ca",
  "aud": "myss-legacy",
  "iat": 1711500000,
  "exp": 1711500900,
  "auth_method": "bceid-saml",
  "identity": {
    "guid": "CDF6DB71B06547ED8D0314794E45172F",
    "username": "jsmith",
    "user_type": "Individual",
    "display_name": "John Smith",
    "email": "jsmith@example.com"
  },
  "bceid": {
    "type": "Basic",
    "businessGuid": null
  },
  "session_id": "a7f3b91c-4e2d-4a1b-9c8d-123456789abc",
  "app_id": "myss-legacy"
}
```

### Standard Claims

| Claim | Type | Description |
|-------|------|-------------|
| `sub` | string | Subject — the identity GUID. Same value as `identity.guid`. Used as the primary identity key. |
| `iss` | string | Issuer — `https://auth-gateway.gov.bc.ca` (all environments use the same logical issuer). |
| `aud` | string | Audience — the `app_id` the token was issued for. Validates the token is intended for your app. |
| `iat` | integer | Issued at — Unix timestamp (seconds). |
| `exp` | integer | Expiry — Unix timestamp (seconds). JWT is invalid after this time. |

### Gateway Claims

| Claim | Type | Description |
|-------|------|-------------|
| `auth_method` | string | How the user authenticated: `bceid-saml` or `bcsc-oidc`. |
| `identity` | object | Normalized identity block — consistent regardless of IdP. |
| `identity.guid` | string | Unique user identifier (32-character hex). For BCeID: the BCeID GUID. For BCSC: the CSS Keycloak `sub`. |
| `identity.username` | string | Username. For BCeID: the BCeID username. For BCSC: the Keycloak preferred_username. |
| `identity.user_type` | string | `Individual` (Basic BCeID or BCSC), `Business` (Business BCeID), or `Internal` (IDIR — future). |
| `identity.display_name` | string | Human-readable display name. May be empty string if IdP did not provide one. |
| `identity.email` | string or null | Email address. May be null if IdP did not provide one. |
| `session_id` | string | Gateway session ID (UUID). Useful for correlating audit log entries with a user's session. |
| `app_id` | string | The `app_id` from `config/apps.yaml`. Same as `aud`. |

### IdP-Specific Claims

These claims are present only when the relevant IdP was used. Your app can check `auth_method` to know which block to expect.

**BCeID claims** (present when `auth_method == "bceid-saml"`):

| Claim | Type | Description |
|-------|------|-------------|
| `bceid.type` | string | `Basic` or `Business`. |
| `bceid.businessGuid` | string or null | Business BCeID GUID. Present only for Business accounts; null for Basic. |

**BCSC claims** (present when `auth_method == "bcsc-oidc"`):

| Claim | Type | Description |
|-------|------|-------------|
| `bcsc.sub` | string | The raw `sub` claim from the CSS Keycloak id_token. Use for Keycloak-specific integrations only; prefer `identity.guid` for identity. |

---

## SiteMinder Header Mapping (Sidecar Mode)

When the sidecar uses the `siteminder-compat` header profile, JWT claims are mapped to these HTTP server variables:

| JWT Claim | HTTP Header (Server Variable) | Notes |
|-----------|------------------------------|-------|
| `identity.guid` | `HTTP_SMGOV_USERGUID` | Replaces `SMGOV_USERGUID` from SiteMinder |
| `identity.username` | `HTTP_SM_UNIVERSALID` | Replaces `SM_UNIVERSALID` from SiteMinder |
| `identity.user_type` | `HTTP_SMGOV_USERTYPE` | Replaces `SMGOV_USERTYPE` from SiteMinder |
| `bceid.businessGuid` | `HTTP_SMGOV_BUSINESSGUID` | Replaces `SMGOV_BUSINESSGUID`; omitted if null |
| `auth_method` | `HTTP_X_AUTH_METHOD` | New — not present in SiteMinder |
| `session_id` | `HTTP_X_AUTH_SESSION` | New — not present in SiteMinder |

The sidecar strips all inbound `HTTP_SMGOV_*` and `HTTP_SM_*` headers before forwarding.

---

## Token Lifetimes

| Token Type | Default Lifetime | Configurable Per App | Notes |
|-----------|-----------------|---------------------|-------|
| JWT (access token) | 900 seconds (15 min) | Yes (`jwt_lifetime_seconds`) | Matches MySelfServe session timeout |
| Refresh token | 28800 seconds (8 hours) | Yes (`refresh_token_lifetime_seconds`) | Business day duration |
| Opaque token | Matches JWT lifetime | No (follows JWT TTL in Redis) | For sidecar introspection |
| Authorization code | 60 seconds | No | Short-lived; exchange immediately |

### Per-App Configuration

Token lifetimes are set per app in `config/apps.yaml`:

```yaml
tokens:
  jwt_lifetime_seconds: 900
  refresh_token_lifetime_seconds: 28800
  issue_opaque_token: true        # Set true for sidecar mode
```

---

## Token Types Comparison

| | JWT (access token) | Opaque token | Refresh token |
|--|---|---|---|
| **Format** | `header.payload.signature` (base64url) | 64-char hex string | Opaque string |
| **Validation** | Local — verify RS256 signature from JWKS | Server-side — introspection call to gateway | Server-side — exchange at `/auth/token/refresh` |
| **Who uses it** | JWT direct integrations | Sidecar (introspection) | All apps (token refresh) |
| **Contains claims** | Yes (visible to app) | No (claims returned via introspection) | No |
| **Revocable** | No (until expiry) | Yes (delete from Redis) | Yes (delete from Redis) |
| **Storage in Redis** | No | Yes (as bcrypt hash) | Yes (as bcrypt hash) |

**Recommendation:** If your app needs real-time token revocation (e.g., immediate logout enforcement), use opaque tokens via introspection. If your app tolerates a 15-minute window for revocation (JWT lifetime), use JWT direct.

---

## Introspection Response Format

The `/auth/introspect` endpoint follows [RFC 7662](https://datatracker.ietf.org/doc/html/rfc7662).

**Authentication:** HTTP Basic — `Authorization: Basic <base64(client_id:client_secret)>`

**Request:**

```
POST /auth/introspect
Content-Type: application/x-www-form-urlencoded
Authorization: Basic bXlzcy1sZWdhY3k6...

token=<opaque-token>
```

**Active token response:**

```json
{
  "active": true,
  "sub": "CDF6DB71B06547ED8D0314794E45172F",
  "client_id": "myss-legacy",
  "token_type": "Bearer",
  "exp": 1711500900,
  "iat": 1711500000,
  "iss": "https://auth-gateway.gov.bc.ca",
  "aud": "myss-legacy",
  "auth_method": "bceid-saml",
  "identity": {
    "guid": "CDF6DB71B06547ED8D0314794E45172F",
    "username": "jsmith",
    "user_type": "Individual",
    "display_name": "John Smith",
    "email": "jsmith@example.com"
  },
  "bceid": {
    "type": "Basic",
    "businessGuid": null
  },
  "session_id": "a7f3b91c-4e2d-4a1b-9c8d-123456789abc",
  "app_id": "myss-legacy"
}
```

**Inactive token response:**

```json
{
  "active": false
}
```

An `active: false` response is returned for tokens that are expired, revoked, or not found. The sidecar treats this as unauthenticated and redirects the browser to the login URL.

---

## JWKS Format

```
GET /.well-known/jwks.json
```

Response:

```json
{
  "keys": [
    {
      "kty": "RSA",
      "use": "sig",
      "alg": "RS256",
      "kid": "2026-q2",
      "n": "...base64url-encoded-modulus...",
      "e": "AQAB"
    },
    {
      "kty": "RSA",
      "use": "sig",
      "alg": "RS256",
      "kid": "2026-q1",
      "n": "...previous-key-modulus...",
      "e": "AQAB"
    }
  ]
}
```

During key rotation, both the current and previous key are published for 24 hours. See [Key Rotation](../operations/key-rotation.md).

When validating a JWT, use the `kid` from the JWT header to select the correct key from the JWKS. If the `kid` is not found in your cached JWKS, re-fetch the JWKS once before treating the token as invalid.

---

## OpenID Connect Discovery Document

```
GET /.well-known/openid-configuration
```

This endpoint returns the standard OIDC discovery document. Key fields:

```json
{
  "issuer": "https://auth-gateway.gov.bc.ca",
  "token_endpoint": "https://auth-gateway.gov.bc.ca/auth/token",
  "introspection_endpoint": "https://auth-gateway.gov.bc.ca/auth/introspect",
  "jwks_uri": "https://auth-gateway.gov.bc.ca/.well-known/jwks.json",
  "response_types_supported": ["code"],
  "id_token_signing_alg_values_supported": ["RS256"],
  "token_endpoint_auth_methods_supported": ["client_secret_basic"],
  "claims_supported": ["sub", "iss", "aud", "iat", "exp", "auth_method", "identity", "session_id", "app_id"]
}
```

For the full specification, see the [OpenAPI spec](../api/openapi.yaml).
