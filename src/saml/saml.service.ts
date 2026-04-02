import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SAML } from '@node-saml/passport-saml';
import { NormalizedIdentity } from '../common/interfaces/normalized-identity.interface';
import { ReplayPreventionService } from '../security/replay-prevention.service';
import { SamlIdentity } from './interfaces/saml-identity.interface';

@Injectable()
export class SamlService {
  constructor(
    private readonly configService: ConfigService,
    private readonly replayPreventionService: ReplayPreventionService,
  ) {}

  getLoginUrl(stateId: string): string {
    const idpSsoUrl = this.configService.get<string>('saml.idpSsoUrl') ?? '';
    const url = new URL(idpSsoUrl);
    url.searchParams.set('RelayState', stateId);
    return url.toString();
  }

  async validateAssertion(samlResponse: string): Promise<SamlIdentity> {
    const saml = new SAML({
      entryPoint: this.configService.get<string>('saml.idpSsoUrl'),
      issuer: this.configService.get<string>('saml.spEntityId') ?? '',
      callbackUrl: this.configService.get<string>('saml.spAcsUrl') ?? '',
      idpCert: this.configService.get<string>('saml.idpCert') ?? '',
      wantAssertionsSigned: true,
      signatureAlgorithm: 'sha256',
    });

    const { profile } = await saml.validatePostResponseAsync({
      SAMLResponse: samlResponse,
    });

    if (!profile) {
      throw new Error('SAML assertion validation returned no profile');
    }

    return {
      nameId: profile.nameID ?? '',
      nameIdFormat:
        profile.nameIDFormat ??
        'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
      attributes: {
        guid: (profile['guid'] as string | undefined) ?? undefined,
        username: (profile['username'] as string | undefined) ?? undefined,
        userType: (profile['userType'] as string | undefined) ?? undefined,
        displayName:
          (profile['displayName'] as string | undefined) ?? undefined,
        email: profile['email'] ?? undefined,
        businessGuid:
          (profile['businessGuid'] as string | undefined) ?? undefined,
      },
    };
  }

  normalizeIdentity(samlIdentity: SamlIdentity): NormalizedIdentity {
    const attrs = samlIdentity.attributes;
    const isBusinessType = attrs.userType === 'Business';

    const identity: NormalizedIdentity = {
      guid: attrs.guid ?? samlIdentity.nameId,
      username: attrs.username ?? samlIdentity.nameId,
      userType: isBusinessType ? 'Business' : 'Individual',
      displayName: attrs.displayName ?? attrs.username ?? samlIdentity.nameId,
      email: attrs.email ?? null,
      authMethod: 'bceid-saml',
      bceid: {
        type: isBusinessType ? 'Business' : 'Basic',
        businessGuid: isBusinessType ? (attrs.businessGuid ?? null) : null,
      },
    };

    return identity;
  }

  async checkReplay(assertionId: string, expiresAt: Date): Promise<boolean> {
    const isReplay = await this.replayPreventionService.isReplay(assertionId);
    if (!isReplay) {
      await this.replayPreventionService.recordAssertion(
        assertionId,
        expiresAt,
      );
    }
    return isReplay;
  }
}
