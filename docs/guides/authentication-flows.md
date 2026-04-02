# Authentication Flows

This document provides detailed flow diagrams for every authentication scenario the gateway supports.

---

## 1. BCeID SAML SP-Initiated Flow

Used when a user selects "Sign in with BCeID."

```
Browser                    Auth Gateway               BCeID IdP (SAML)
   │                            │                            │
   │  GET /auth/saml/login      │                            │
   │  ?app_id=myss-legacy       │                            │
   │  &redirect_uri=...         │                            │
   ├──────────────────────────► │                            │
   │                            │ Build SAML AuthnRequest    │
   │                            │ (signed with SP private key│
   │                            │  from Vault)               │
   │                            │                            │
   │  302 → BCeID SSO URL       │                            │
   │  ?SAMLRequest=<encoded>    │                            │
   │◄───────────────────────────┤                            │
   │                            │                            │
   │  GET /sso?SAMLRequest=...  │                            │
   ├────────────────────────────┼──────────────────────────► │
   │                            │                            │ User enters
   │                            │                            │ BCeID credentials
   │                            │                            │
   │  POST /auth/saml/callback  │                            │
   │  (SAML Response POST bind) │                            │
   ├────────────────────────────┼◄──────────────────────────┤
   │                            │                            │
   │                            │ Validate assertion:        │
   │                            │  - Signature (IdP cert)    │
   │                            │  - Conditions (NotBefore,  │
   │                            │    NotOnOrAfter, Audience) │
   │                            │  - Replay prevention       │
   │                            │    (assertion ID in PG)    │
   │                            │                            │
   │                            │ Extract identity:          │
   │                            │  guid, username, user_type │
   │                            │  business_guid             │
   │                            │                            │
   │                            │ Create session in Redis    │
   │                            │ Issue authz code (60s TTL) │
   │                            │                            │
   │  302 → redirect_uri        │                            │
   │  ?code=<authz_code>        │                            │
   │◄───────────────────────────┤                            │
   │                            │                            │
   │  POST /auth/token          │                            │
   │  Authorization: Basic ...  │                            │
   │  grant_type=authz_code     │                            │
   ├──────────────────────────► │                            │
   │                            │ Sign JWT (RS256)           │
   │                            │ Generate opaque token      │
   │                            │ Log audit event            │
   │                            │                            │
   │  200 { access_token,       │                            │
   │    refresh_token }         │                            │
   │◄───────────────────────────┤                            │
```

**Key security steps:**
- The SAML AuthnRequest is signed with the SP private key stored in Vault.
- The SAML Response signature is verified using the BCeID IdP certificate.
- Assertion conditions (`NotBefore`, `NotOnOrAfter`, `AudienceRestriction`) are enforced strictly.
- Assertion IDs are stored in PostgreSQL for 24 hours to prevent replay attacks.

---

## 2. BC Services Card OIDC Flow (with PKCE)

Used when a user selects "Sign in with BC Services Card."

```
Browser                    Auth Gateway               CSS Keycloak (OIDC)
   │                            │                            │
   │  GET /auth/oidc/login      │                            │
   │  ?app_id=myss-legacy       │                            │
   │  &redirect_uri=...         │                            │
   ├──────────────────────────► │                            │
   │                            │ Generate PKCE:             │
   │                            │  code_verifier (random)    │
   │                            │  code_challenge =          │
   │                            │    SHA256(code_verifier)   │
   │                            │ Generate state (CSRF)      │
   │                            │ Store in Redis session      │
   │                            │                            │
   │  302 → Keycloak /authorize │                            │
   │  ?response_type=code       │                            │
   │  &client_id=...            │                            │
   │  &code_challenge=...       │                            │
   │  &code_challenge_method=S256                            │
   │  &state=...                │                            │
   │◄───────────────────────────┤                            │
   │                            │                            │
   │  GET /authorize?...        │                            │
   ├────────────────────────────┼──────────────────────────► │
   │                            │                            │ User authenticates
   │                            │                            │ via BC Services Card
   │                            │                            │ (credential, device,
   │                            │                            │  or mobile app)
   │  GET /auth/oidc/callback   │                            │
   │  ?code=<kc_code>&state=... │                            │
   ├────────────────────────────┼◄──────────────────────────┤
   │                            │                            │
   │                            │ Validate state param       │
   │                            │ Exchange code + verifier   │
   │                            │  at Keycloak /token        │
   │                            │ Receive Keycloak id_token  │
   │                            │ Extract BCSC identity      │
   │                            │ Map to NormalizedIdentity  │
   │                            │                            │
   │                            │ Create session in Redis    │
   │                            │ Issue authz code (60s TTL) │
   │                            │ Log audit event            │
   │                            │                            │
   │  302 → redirect_uri        │                            │
   │  ?code=<authz_code>        │                            │
   │◄───────────────────────────┤                            │
   │                            │                            │
   │  POST /auth/token          │                            │
   │  (same as SAML flow above) │                            │
   ├──────────────────────────► │                            │
```

**Key security steps:**
- PKCE (`S256` method) prevents authorization code interception attacks.
- State parameter prevents CSRF on the callback.
- The gateway exchanges the PKCE verifier with Keycloak — the browser never handles the verifier.
- The Keycloak `id_token` is validated against Keycloak's JWKS before extracting claims.

---

## 3. Legacy App Request via Sidecar (Cookie Flow)

This flow applies to applications using the nginx sidecar (e.g., MySelfServe).

```
Browser                  nginx Sidecar             Auth Gateway         Backend (.NET App)
   │                          │                         │                      │
   │  GET /Auth/Dashboard     │                         │                      │
   │  (no auth_token cookie)  │                         │                      │
   ├────────────────────────► │                         │                      │
   │                          │ No cookie               │                      │
   │  302 → /auth/saml/login  │                         │                      │
   │  ?app_id=myss-legacy     │                         │                      │
   │  &redirect_uri=...       │                         │                      │
   │◄─────────────────────────┤                         │                      │
   │                          │                         │                      │
   │  [BCeID SAML flow — see Flow 1 above]              │                      │
   │                          │                         │                      │
   │  GET /_auth/callback     │                         │                      │
   │  ?code=<authz_code>      │                         │                      │
   ├────────────────────────► │                         │                      │
   │                          │ POST /auth/token        │                      │
   │                          │ grant_type=authz_code   │                      │
   │                          ├───────────────────────► │                      │
   │                          │ { opaque_token }        │                      │
   │                          │◄────────────────────────┤                      │
   │                          │                         │                      │
   │  Set-Cookie: auth_token  │                         │                      │
   │  302 → /Auth/Dashboard   │                         │                      │
   │◄─────────────────────────┤                         │                      │
   │                          │                         │                      │
   │  GET /Auth/Dashboard     │                         │                      │
   │  Cookie: auth_token=...  │                         │                      │
   ├────────────────────────► │                         │                      │
   │                          │ POST /auth/introspect   │                      │
   │                          │ token=<opaque_token>    │                      │
   │                          ├───────────────────────► │                      │
   │                          │ { active: true,         │                      │
   │                          │   identity: {...} }     │                      │
   │                          │◄────────────────────────┤                      │
   │                          │ Cache result (30s)      │                      │
   │                          │ Inject headers:         │                      │
   │                          │  HTTP_SMGOV_USERGUID    │                      │
   │                          │  HTTP_SM_UNIVERSALID    │                      │
   │                          │  HTTP_SMGOV_USERTYPE    │                      │
   │                          │ Strip inbound SMGOV_*   │                      │
   │                          │ Forward to backend      │                      │
   │                          ├──────────────────────────────────────────────► │
   │                          │                         │                      │ Process request
   │                          │                         │                      │ (reads SMGOV headers
   │                          │                         │                      │  from server vars)
   │  200 OK (response)       │                         │                      │
   │◄─────────────────────────┼─────────────────────────┼──────────────────────┤
   │                          │                         │                      │
   │  [Subsequent requests within 30s — sidecar uses cached introspection]     │
```

**Note:** After the first introspection, subsequent requests within the 30-second cache window go directly from sidecar to backend without calling the auth gateway. This is the primary mechanism that keeps the auth gateway from becoming a request-path bottleneck.

---

## 4. Token Refresh Flow

```
App (server-side)                Auth Gateway
        │                              │
        │  (JWT nearing expiry)        │
        │                              │
        │  POST /auth/token/refresh    │
        │  Authorization: Basic ...    │
        │  refresh_token=<rt>          │
        ├────────────────────────────► │
        │                              │ Validate refresh token
        │                              │ (Redis lookup by hash)
        │                              │ Check session still active
        │                              │
        │                              │ Issue new JWT
        │                              │ Issue new refresh token
        │                              │ Extend Redis session TTL
        │                              │
        │  200 { access_token,         │
        │    refresh_token,            │
        │    expires_in }              │
        │◄─────────────────────────────┤
        │                              │
        │ Store new JWT and            │
        │ refresh token in session     │
```

The old refresh token is invalidated after use (rotation). Store the new refresh token immediately.

---

## 5. Logout Flow (Including SLO)

```
Browser                  Auth Gateway              BCeID IdP (SLO)
   │                          │                          │
   │  POST /auth/logout       │                          │
   │  Cookie: auth_token=...  │                          │
   ├────────────────────────► │                          │
   │                          │ Revoke opaque token      │
   │                          │  (delete from Redis)     │
   │                          │ Delete session from Redis│
   │                          │ Log audit event          │
   │                          │                          │
   │                          │ [If BCeID session and SLO supported]
   │                          │ Initiate SLO:            │
   │                          │  Build SAML LogoutRequest│
   │                          ├─────────────────────────►│
   │                          │                          │
   │  302 → BCeID SLO URL     │                          │ Terminate BCeID
   │◄─────────────────────────┤                          │ IdP session
   │                          │                          │
   │  GET /auth/logout/callback│                         │
   ├────────────────────────► │                          │
   │                          │◄─────────────────────────┤
   │                          │                          │
   │  Clear auth_token cookie │                          │
   │  302 → registered        │                          │
   │  logout_uri              │                          │
   │◄─────────────────────────┤                          │
   │                          │                          │
   │  GET /Logoff.html        │                          │
```

**Sidecar logout:** The `/_auth/logout` path is intercepted by the sidecar. The sidecar calls `POST /auth/logout` on the gateway, clears the `auth_token` cookie from the browser, and redirects to the app's registered `logout_uri`. The backend app never receives the logout request directly.

**Note:** BCSC (CSS Keycloak) SLO behavior follows the Keycloak configuration for the BC Gov CSS realm. Check with the CSS team for current SLO support status.

---

## Related Documents

- [Token Reference](token-reference.md) — JWT claims issued at the end of these flows
- [Sidecar Integration](sidecar-integration.md) — sidecar setup details
- [JWT Direct Integration](jwt-direct-integration.md) — code exchange and token handling
- [Troubleshooting](troubleshooting.md) — SAML assertion errors, OIDC callback errors
