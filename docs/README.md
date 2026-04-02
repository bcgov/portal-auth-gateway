# BC Gov Authentication Gateway — Developer Documentation

The Authentication Gateway is a standalone NestJS service that replaces CA SiteMinder as the authentication layer for BC Government applications. It handles BCeID (SAML 2.0) and BC Services Card (OIDC via CSS Keycloak) authentication, issues signed JWTs, and provides a SiteMinder-compatible header injection layer so legacy .NET applications require no code changes in Phase 1.

## Quick Start

New to the gateway? Start here:

1. Read [Getting Started](guides/getting-started.md) — prerequisites, integration mode decision, and registration process
2. Follow the [Onboarding Checklist](guides/onboarding-checklist.md) to track your progress
3. Choose your integration path:
   - **Legacy .NET / SiteMinder replacement:** [Sidecar Integration](guides/sidecar-integration.md)
   - **Modern app / direct JWT validation:** [JWT Direct Integration](guides/jwt-direct-integration.md)

---

## Technology Stack

| Component | Technology | Version |
|-----------|-----------|---------|
| Auth Service runtime | NestJS | Latest LTS |
| Language | TypeScript | 5.x |
| SAML library | `@node-saml/passport-saml` | 5.x |
| OIDC library | `openid-client` | 6.x |
| JWT library | `jose` | 6.x |
| Database | PostgreSQL | 15+ |
| Cache | Redis | 7+ |
| Secrets | HashiCorp Vault | BC Gov Gold cluster |
| Sidecar | nginx | 1.25+ |
| Container runtime | OpenShift Gold | 4.x |
| Container registry | Artifactory (`artifacts.developer.gov.bc.ca`) | BC Gov instance |
| Helm | Helm 3 | 3.x |
| Monitoring | Prometheus + Grafana | BC Gov stack |
| Logging | Structured JSON to Fluentd/EFK | BC Gov stack |

---

## Documentation Index

### Guides (App Teams)

| Document | Description |
|----------|-------------|
| [Getting Started](guides/getting-started.md) | Prerequisites, integration mode choice, registration, go-live |
| [Onboarding Checklist](guides/onboarding-checklist.md) | Step-by-step checklist for new integrations |
| [Sidecar Integration](guides/sidecar-integration.md) | nginx sidecar for legacy apps needing SiteMinder header injection |
| [JWT Direct Integration](guides/jwt-direct-integration.md) | JWKS-based JWT validation for modern apps |
| [Authentication Flows](guides/authentication-flows.md) | Detailed flow diagrams for BCeID SAML, BCSC OIDC, sidecar, logout |
| [Token Reference](guides/token-reference.md) | JWT claims schema, token lifetimes, introspection response format |
| [Troubleshooting](guides/troubleshooting.md) | Common errors and how to resolve them |
| [Local Development](guides/local-development.md) | Running the gateway locally with mock IdPs |

### Operations (Gateway Team)

| Document | Description |
|----------|-------------|
| [Deployment](operations/deployment.md) | OpenShift Gold deployment, namespace setup, Vault secrets |
| [Monitoring](operations/monitoring.md) | Prometheus metrics, Grafana dashboards, alert definitions |
| [Key Rotation](operations/key-rotation.md) | JWT signing key, SAML certificate, and OIDC secret rotation |
| [Incident Response](operations/incident-response.md) | Auth failure runbooks, Redis/PostgreSQL failure procedures |

### Architecture

| Document | Description |
|----------|-------------|
| [ADR-001: Gateway Architecture](adr/001-auth-gateway-architecture.md) | Why Auth Service + Sidecar was selected over alternatives |

### Roadmap

| Document | Description |
|----------|-------------|
| [Self-Service Portal (v2)](roadmap/self-service-portal.md) | Plan to replace YAML-driven onboarding with a web UI |

### API

| Document | Description |
|----------|-------------|
| [OpenAPI Specification](api/openapi.yaml) | Full OpenAPI 3.1 spec for all gateway endpoints |

---

## Repository Structure

```
auth-gateway/
├── config/
│   ├── apps.yaml               # App registry (add your app here)
│   └── header-profiles.yaml    # SiteMinder header mapping profiles
├── deploy/
│   └── openshift/              # Kubernetes/OpenShift manifests
├── docs/                       # This directory
├── helm/
│   └── auth-sidecar/           # Helm chart for the nginx sidecar
└── src/                        # NestJS application source
    ├── app-registry/           # YAML-driven app registration service
    ├── audit/                  # PostgreSQL audit logging
    ├── health/                 # Liveness and readiness probes
    ├── metrics/                # Prometheus metrics service
    ├── oidc/                   # BC Services Card OIDC flow
    ├── rate-limit/             # Redis sliding-window rate limiting
    ├── saml/                   # BCeID SAML SP flow
    ├── security/               # Client auth guard, replay prevention
    ├── session/                # Redis session management
    └── token/                  # JWT signing, JWKS, introspection
```

---

## Getting Help

Contact the Authentication Gateway team:

- Submit issues via the gateway GitHub repository
- For production incidents, see [Incident Response](operations/incident-response.md)
- For onboarding questions, open a PR against `config/apps.yaml` — the gateway team reviews all app registration PRs
