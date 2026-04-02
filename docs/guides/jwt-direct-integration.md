# JWT Direct Integration Guide

This guide is for modern applications that validate gateway-issued JWTs directly, without using the nginx sidecar. This approach is recommended for Node.js, .NET 6+, Go, and other apps with modern HTTP middleware pipelines.

**If your app is a legacy SiteMinder application, see [Sidecar Integration](sidecar-integration.md) instead.**

---

## Overview

In JWT direct mode:
1. Your app redirects unauthenticated users to the auth gateway login URL.
2. After login, the gateway redirects back to your callback with an authorization code.
3. Your app exchanges the code for a signed JWT (plus optional refresh token) at `/auth/token`.
4. Your app validates the JWT on every request using the gateway's JWKS endpoint.
5. Your app extracts identity claims directly from the JWT — no server-side introspection required.

---

## 1. Fetch the JWKS

The gateway publishes its public signing keys at:

```
GET /.well-known/jwks.json
```

Example response:

```json
{
  "keys": [
    {
      "kty": "RSA",
      "use": "sig",
      "alg": "RS256",
      "kid": "default",
      "n": "...base64url-encoded-modulus...",
      "e": "AQAB"
    }
  ]
}
```

**Caching:** Cache the JWKS response for 5 minutes. Re-fetch on key ID (`kid`) miss. Do not fetch on every request — the JWKS endpoint has rate limiting.

During key rotation, the gateway publishes both the current and previous key simultaneously for a 24-hour overlap period, so cached JWTs signed with the old key remain valid. See [Key Rotation](../operations/key-rotation.md).

---

## 2. JWT Validation

All JWTs issued by the gateway use `RS256` (RSA + SHA-256). Validate:

1. **Signature** — verify using the public key from JWKS matching the `kid` in the JWT header.
2. **Algorithm** — must be `RS256`. Reject `none` or any symmetric algorithm.
3. **Issuer (`iss`)** — must be `https://auth-gateway.gov.bc.ca` (or the environment-specific issuer).
4. **Audience (`aud`)** — must be your `app_id`.
5. **Expiry (`exp`)** — must be in the future (allow a small clock skew tolerance: 30 seconds).
6. **Issued at (`iat`)** — must be in the past.

### Node.js (using `jose`)

```typescript
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS = createRemoteJWKSet(
  new URL('https://auth-gateway.apps.gold.devops.gov.bc.ca/.well-known/jwks.json')
);

async function verifyToken(jwt: string) {
  const { payload } = await jwtVerify(jwt, JWKS, {
    issuer: 'https://auth-gateway.gov.bc.ca',
    audience: 'your-app-id',
    algorithms: ['RS256'],
    clockTolerance: 30,  // seconds
  });
  return payload;
}
```

`createRemoteJWKSet` from `jose` handles JWKS caching and key rotation automatically.

### .NET Core (using `Microsoft.IdentityModel.Tokens`)

```csharp
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;

public async Task<ClaimsPrincipal> ValidateToken(string jwt)
{
    // Fetch JWKS (cache this — do not fetch per-request)
    var jwksJson = await _httpClient.GetStringAsync(
        "https://auth-gateway.apps.gold.devops.gov.bc.ca/.well-known/jwks.json"
    );
    var jwks = new JsonWebKeySet(jwksJson);

    var validationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidIssuer = "https://auth-gateway.gov.bc.ca",
        ValidateAudience = true,
        ValidAudience = "your-app-id",
        ValidateLifetime = true,
        ClockSkew = TimeSpan.FromSeconds(30),
        ValidAlgorithms = new[] { "RS256" },
        IssuerSigningKeys = jwks.GetSigningKeys(),
    };

    var handler = new JwtSecurityTokenHandler();
    return handler.ValidateToken(jwt, validationParameters, out _);
}
```

---

## 3. Extracting Claims

After validation, extract identity from the JWT payload. See [Token Reference](token-reference.md) for the full claims schema.

### Node.js

```typescript
interface GatewayJwt {
  sub: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
  auth_method: 'bceid-saml' | 'bcsc-oidc';
  identity: {
    guid: string;
    username: string;
    user_type: 'Individual' | 'Business' | 'Internal';
    display_name: string;
    email: string | null;
  };
  bceid?: { type: 'Basic' | 'Business'; businessGuid: string | null };
  bcsc?: { sub: string };
  session_id: string;
  app_id: string;
}

const claims = payload as GatewayJwt;
const userGuid = claims.identity.guid;
const username = claims.identity.username;
const userType = claims.identity.user_type;
```

### .NET Core

```csharp
var handler = new JwtSecurityTokenHandler();
var token = handler.ReadJwtToken(jwt);

var userGuid = token.Claims.FirstOrDefault(c => c.Type == "identity")
    // For nested claims, deserialize the identity object:
    ?? throw new InvalidOperationException("Missing identity claim");

// Or use the validated ClaimsPrincipal:
var identityJson = principal.FindFirstValue("identity");
var identity = JsonSerializer.Deserialize<IdentityPayload>(identityJson);
```

---

## 4. Initiating Login

Redirect unauthenticated users to the appropriate login endpoint:

### BCeID login

```
GET https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/saml/login
    ?app_id=your-app-id
    &redirect_uri=https%3A%2F%2Fyour-app.gov.bc.ca%2Fcallback
```

### BCSC login

```
GET https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/oidc/login
    ?app_id=your-app-id
    &redirect_uri=https%3A%2F%2Fyour-app.gov.bc.ca%2Fcallback
```

The `redirect_uri` must exactly match a URI registered in `config/apps.yaml` for your app.

---

## 5. Exchanging the Authorization Code for Tokens

After the user authenticates, the gateway redirects to your `redirect_uri` with an authorization code:

```
GET https://your-app.gov.bc.ca/callback?code=<authz_code>
```

Exchange the code for tokens at `/auth/token`. The code is valid for **60 seconds**.

```bash
curl -X POST https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/token \
  -H "Authorization: Basic $(echo -n 'your-app-id:your-client-secret' | base64)" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=authorization_code&code=<authz_code>"
```

Response:

```json
{
  "access_token": "<signed-jwt>",
  "token_type": "Bearer",
  "expires_in": 900,
  "refresh_token": "<refresh-token>",
  "refresh_expires_in": 28800
}
```

Store the `access_token` (JWT) and `refresh_token` in your session or secure storage. Do not store them in browser localStorage.

---

## 6. Token Refresh Flow

JWTs expire after `jwt_lifetime_seconds` (default: 900 seconds / 15 minutes). Use the refresh token to obtain a new JWT without requiring re-login:

```bash
curl -X POST https://auth-gateway.apps.gold.devops.gov.bc.ca/auth/token/refresh \
  -H "Authorization: Basic $(echo -n 'your-app-id:your-client-secret' | base64)" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=refresh_token&refresh_token=<refresh-token>"
```

Response is identical to the token exchange response — a new JWT and a new refresh token.

**Best practice:** Proactively refresh the JWT when it is within 60 seconds of expiry rather than waiting for a request to fail with `401`.

### Refresh token lifetime

Refresh tokens expire after `refresh_token_lifetime_seconds` (default: 28800 seconds / 8 hours). After expiry, the user must re-authenticate. This matches a standard business day session.

---

## 7. Handling Expired Tokens

If your app receives a request with an expired JWT (clock skew tolerance exceeded):

1. Attempt a silent refresh using the stored refresh token.
2. If the refresh token is also expired, redirect the user to the login URL.
3. If the refresh token call fails for another reason (gateway error, network issue), return a user-friendly error rather than an infinite redirect loop.

### Node.js middleware example

```typescript
app.use(async (req, res, next) => {
  const jwt = getJwtFromSession(req);

  if (!jwt) {
    return res.redirect(buildLoginUrl(req.url));
  }

  try {
    req.claims = await verifyToken(jwt);
    return next();
  } catch (err) {
    if (err.code === 'ERR_JWT_EXPIRED') {
      // Attempt refresh
      const refreshToken = getRefreshTokenFromSession(req);
      if (!refreshToken) {
        return res.redirect(buildLoginUrl(req.url));
      }
      try {
        const newTokens = await refreshJwt(refreshToken);
        setJwtInSession(req, newTokens.access_token);
        setRefreshTokenInSession(req, newTokens.refresh_token);
        req.claims = await verifyToken(newTokens.access_token);
        return next();
      } catch {
        return res.redirect(buildLoginUrl(req.url));
      }
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
});
```

---

## Next Steps

- [Token Reference](token-reference.md) — full JWT claims schema and all token lifetimes
- [Authentication Flows](authentication-flows.md) — sequence diagrams for SAML and OIDC flows
- [Troubleshooting](troubleshooting.md) — 401 errors, token issues, rate limiting
