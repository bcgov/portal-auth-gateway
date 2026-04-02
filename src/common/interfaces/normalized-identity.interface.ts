export interface NormalizedIdentity {
  guid: string;
  username: string;
  userType: 'Individual' | 'Business' | 'Internal';
  displayName: string;
  email: string | null;
  authMethod: 'bceid-saml' | 'bcsc-oidc';
  bceid?: {
    type: 'Basic' | 'Business';
    businessGuid: string | null;
  };
  bcsc?: {
    sub: string;
  };
}
