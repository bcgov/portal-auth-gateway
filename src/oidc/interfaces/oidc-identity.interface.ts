export interface OidcClaims {
  sub: string;
  given_name?: string;
  family_name?: string;
  display_name?: string;
  email?: string;
  email_verified?: boolean;
}
