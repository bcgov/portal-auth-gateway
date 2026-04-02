export interface SamlIdentity {
  nameId: string;
  nameIdFormat: string;
  attributes: {
    guid?: string;
    username?: string;
    userType?: string;
    displayName?: string;
    email?: string;
    businessGuid?: string;
  };
}
