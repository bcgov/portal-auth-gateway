import { NormalizedIdentity } from '../../common/interfaces/normalized-identity.interface';

export interface SessionData {
  sessionId: string;
  appId: string;
  identity: NormalizedIdentity;
  opaqueToken?: string;
  createdAt: number;
  expiresAt: number;
}
