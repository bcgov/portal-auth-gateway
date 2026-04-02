export default () => ({
  port: parseInt(process.env['PORT'] ?? '3000', 10) || 3000,
  environment: process.env['NODE_ENV'] || 'development',
  database: {
    host: process.env['DB_HOST'] || 'localhost',
    port: parseInt(process.env['DB_PORT'] ?? '5432', 10) || 5432,
    username: process.env['DB_USERNAME'] || 'authgateway',
    password: process.env['DB_PASSWORD'] || 'authgateway',
    database: process.env['DB_DATABASE'] || 'authgateway',
  },
  redis: {
    host: process.env['REDIS_HOST'] || 'localhost',
    port: parseInt(process.env['REDIS_PORT'] ?? '6379', 10) || 6379,
    password: process.env['REDIS_PASSWORD'] || undefined,
  },
  jwt: {
    privateKeyPath: process.env['JWT_PRIVATE_KEY_PATH'] || '',
    privateKey: process.env['JWT_PRIVATE_KEY'] || '',
    issuer: process.env['JWT_ISSUER'] || 'https://auth-gateway.gov.bc.ca',
    defaultLifetimeSeconds:
      parseInt(process.env['JWT_DEFAULT_LIFETIME'] ?? '900', 10) || 900,
  },
  saml: {
    spEntityId:
      process.env['SAML_SP_ENTITY_ID'] ||
      'https://auth-gateway.gov.bc.ca/saml/metadata',
    spAcsUrl:
      process.env['SAML_SP_ACS_URL'] ||
      'https://auth-gateway.gov.bc.ca/auth/saml/callback',
    idpEntityId: process.env['SAML_IDP_ENTITY_ID'] || '',
    idpSsoUrl: process.env['SAML_IDP_SSO_URL'] || '',
    idpCert: process.env['SAML_IDP_CERT'] || '',
    spPrivateKey: process.env['SAML_SP_PRIVATE_KEY'] || '',
    spCert: process.env['SAML_SP_CERT'] || '',
  },
  oidc: {
    issuer: process.env['OIDC_ISSUER'] || '',
    clientId: process.env['OIDC_CLIENT_ID'] || '',
    clientSecret: process.env['OIDC_CLIENT_SECRET'] || '',
    callbackUrl:
      process.env['OIDC_CALLBACK_URL'] ||
      'https://auth-gateway.gov.bc.ca/auth/oidc/callback',
    scope: process.env['OIDC_SCOPE'] || 'openid profile email',
  },
  appRegistry: {
    configPath: process.env['APP_REGISTRY_PATH'] || 'config/apps.yaml',
  },
  rateLimit: {
    authPerIpPerMinute:
      parseInt(process.env['RATE_LIMIT_AUTH_PER_IP'] ?? '60', 10) || 60,
    introspectPerAppPerMinute:
      parseInt(process.env['RATE_LIMIT_INTROSPECT_PER_APP'] ?? '1000', 10) ||
      1000,
    globalPerMinute:
      parseInt(process.env['RATE_LIMIT_GLOBAL'] ?? '5000', 10) || 5000,
  },
  baseUrl: process.env['BASE_URL'] || 'https://auth-gateway.gov.bc.ca',
});
