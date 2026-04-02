# BC Gov Authentication Gateway

Authentication gateway service supporting SAML (BCeID) and OIDC (BC Services Card) for BC Government applications.

## Quick Start

```bash
# Start dependencies
docker-compose up -d

# Install and run
npm install
cp .env.example .env
npm run start:dev
```

- API docs: http://localhost:3000/api-docs
- Health: http://localhost:3000/health
- JWKS: http://localhost:3000/.well-known/jwks.json

## Testing

```bash
npm run test          # Unit tests
npm run test:e2e      # E2E tests (requires PostgreSQL + Redis)
npm run test:cov      # Coverage
```

## Configuration

See `.env.example` for all configuration options. In production, secrets are injected via Vault.

## Architecture

See `docs/superpowers/specs/2026-03-27-auth-gateway-design.md` for the full design specification.
