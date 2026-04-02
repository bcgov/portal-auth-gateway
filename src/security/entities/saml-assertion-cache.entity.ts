import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('saml_assertion_cache')
export class SamlAssertionCache {
  @PrimaryColumn({ name: 'assertion_id', type: 'varchar', length: 500 })
  assertionId!: string;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt!: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;
}
