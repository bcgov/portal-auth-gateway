# ADR-001: Authentication Gateway Architecture

**Status:** Accepted
**Date:** 2026-03-27
**Deciders:** Auth Gateway Team, BC Gov Platform Services

---

## Context

MySelfServe and approximately 12 other BC Government applications authenticate users via CA SiteMinder, an IIS-level ISAPI filter that handles BCeID authentication and injects HTTP server variables (`SMGOV_USERGUID`, `SM_UNIVERSALID`, `SMGOV_USERTYPE`) into requests. Applications read these headers passively and store identity in server-side sessions.

The government is migrating to BC Services Card (BCSC) as an additional identity provider, delivered via the BC Gov Common Hosted Single Sign-On (CSS) Keycloak service using OIDC. SiteMinder is being retired. A new authentication solution is needed that:

1. Supports BCeID (Basic + Business) via SAML 2.0
2. Supports BC Services Card via OIDC (CSS Keycloak)
3. Serves 12+ applications across .NET and JavaScript stacks
4. Abstracts authentication protocols from downstream applications
5. Allows new identity providers without modifying downstream apps
6. Enables parallel operation with SiteMinder during transition
7. Deploys on OpenShift Gold cluster

---

## Decision Drivers

- **Minimize code changes to legacy applications.** Several apps are .NET Framework 4.7.2 with IIS hosting and no modern middleware pipeline. Any solution requiring code changes to each app multiplies the integration cost.
- **Support gradual migration.** A big-bang cutover is not acceptable. The solution must allow parallel operation — SiteMinder and the gateway active simultaneously — so traffic can be shifted incrementally (10% → 50% → 100%).
- **Protocol-agnostic interface for downstream consumers.** Apps must not need to understand SAML or OIDC. Authentication complexity belongs in one place.
- **Not a traffic bottleneck.** The gateway must scale independently of application traffic. Putting all request traffic through a single service creates unacceptable operational risk.
- **Align with BC Gov infrastructure.** Solution must deploy on OpenShift Gold, use Vault for secrets, and integrate with CSS Keycloak for BCSC.

---

## Options Considered

### Option A: Thin Protocol Translator

A lightweight NestJS service that speaks SAML/OIDC upstream and issues JWTs downstream. Legacy apps receive SiteMinder-compatible headers via a separate reverse proxy operated independently.

**Pros:**
- Simple, small surface area for the NestJS service
- Protocol translation logic is isolated

**Cons:**
- Header injection requires a separate proxy component not owned or deployed by the gateway team. The operational boundary is unclear.
- Two independently managed components (translator + proxy) with no coordinated deployment model.
- App teams must configure and maintain the external proxy themselves.

---

### Option B: Full Reverse Proxy Gateway

The gateway acts as a reverse proxy for all downstream app traffic. Every request passes through it for authentication, header injection, and forwarding.

**Pros:**
- Complete control over all requests
- Header injection and session management are trivially co-located with authentication
- Single codebase manages everything

**Cons:**
- Single point of failure for all 12+ applications. If the gateway has an outage, every application is down.
- Horizontal scaling of the gateway must match the aggregate traffic of all 12+ apps — a disproportionate constraint.
- Latency cost of proxying all traffic through an additional hop, including large file uploads, static asset requests, and API traffic unrelated to authentication.
- Operational complexity far exceeds the authentication concern it is solving.

---

### Option C: Auth Service + Lightweight Sidecar

A standalone NestJS auth service handles login flows (SAML SP, OIDC RP), token issuance (JWT + opaque), introspection (RFC 7662), and session management. A lightweight nginx sidecar deployed per legacy app validates tokens and injects SiteMinder-compatible headers. Modern apps validate JWTs directly from the JWKS endpoint without using the sidecar.

**Pros:**
- Auth service is not in the request path for authenticated requests — the sidecar validates tokens independently using a 30-second introspection cache.
- Sidecar pattern is native to OpenShift pod architecture. No changes to network topology.
- Clean separation: the auth service owns identity and token management; each sidecar owns integration with its app.
- Legacy apps get SiteMinder-compatible headers with zero code changes in Phase 1.
- New identity providers require changes only to the auth service. All apps benefit automatically.
- Parallel operation with SiteMinder: OpenShift route weighting directs a percentage of traffic to the sidecar-fronted stack, with no change to the SiteMinder path.
- Reusable Helm chart for sidecar deployment. Each app team adds one values file.

**Cons:**
- Each legacy app's deployment gains a sidecar container (~50MB memory overhead, ~50m CPU at rest).
- Introspection adds a network hop on the first request or after cache expiry (5-10ms in-cluster, mitigated by 30-second cache thereafter).
- App teams must add the Helm chart to their deployments (one-time effort with guided onboarding).

---

## Decision

**Option C: Auth Service + Lightweight Sidecar.**

The auth service owns identity and token management. The sidecar owns integration with legacy apps. Modern apps bypass the sidecar entirely. This separation means the auth service never becomes a traffic bottleneck, each app controls its own sidecar lifecycle, and the pattern aligns with OpenShift's pod-based architecture.

The 30-second introspection cache means that for sustained authenticated traffic, the auth service receives at most one introspection call per 30 seconds per user per app — not one per request. This makes the auth service horizontally scalable at a small fraction of application traffic volume.

---

## Consequences

### Positive

- Legacy apps get SiteMinder-compatible headers (`HTTP_SMGOV_USERGUID`, `HTTP_SM_UNIVERSALID`, `HTTP_SMGOV_USERTYPE`, `HTTP_SMGOV_BUSINESSGUID`) with zero code changes in Phase 1.
- Auth service scales independently of application traffic. 3 replicas in production handle all 12+ apps' auth flows.
- New identity providers (IDIR, future) require changes only in the auth service and app configuration. Sidecar and app code are untouched.
- Sidecar Helm chart (`helm/auth-sidecar/`) is reusable across all legacy apps. Each team provides a values file.
- Parallel operation with SiteMinder is straightforward: update the OpenShift route to split traffic by weight between the sidecar port (8443) and the direct app port.
- Per-app rate limiting, per-app token lifetimes, and per-app header profiles are configurable in `config/apps.yaml` without code changes.

### Negative

- Each legacy app's pod gains a sidecar container. Typical overhead: 50-100MB memory, 50m CPU at rest.
- Introspection adds ~5-10ms latency on the first request per 30-second window. Cached hits add negligible overhead.
- App teams must add the sidecar Helm chart to their deployment pipeline. This is a one-time effort.

### Risks

| Risk | Likelihood | Mitigation |
|------|-----------|-----------|
| BCeID SAML metadata changes require gateway redeployment | Low | Configurable IdP metadata per environment; health check alerts on metadata expiry |
| Redis failure invalidates all active sessions | Medium | Redis Sentinel HA configuration; graceful degradation to re-login flow |
| Vault unavailability prevents secret access at startup | Low | Vault Agent caches secrets locally; pods continue running with cached values |
| Introspection cache hides token revocation for up to 30 seconds | Low | Cache TTL configurable per app; default 30s matches operational trade-off |
| Header spoofing if sidecar is misconfigured | Low | Sidecar unconditionally strips all inbound `HTTP_SMGOV_*` and `HTTP_SM_*` headers before forwarding |

---

## Related Documents

- [Sidecar Integration Guide](../guides/sidecar-integration.md)
- [JWT Direct Integration Guide](../guides/jwt-direct-integration.md)
- [Authentication Flows](../guides/authentication-flows.md)
- [Deployment Guide](../operations/deployment.md)
