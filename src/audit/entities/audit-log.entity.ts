import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

@Entity('audit_logs')
export class AuditLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  timestamp!: Date;

  @Index()
  @Column({ name: 'app_id', length: 100 })
  appId!: string;

  @Index()
  @Column({ name: 'identity_guid', length: 100, nullable: true })
  identityGuid!: string | null;

  @Column({ name: 'auth_method', length: 50 })
  authMethod!: string;

  @Column({ length: 50 })
  action!: string;

  @Index()
  @Column({ length: 20 })
  outcome!: string;

  @Column({ name: 'failure_reason', length: 500, nullable: true })
  failureReason!: string | null;

  @Column({ name: 'ip_address', length: 45 })
  ipAddress!: string;

  @Column({ name: 'user_agent', length: 500, nullable: true })
  userAgent!: string | null;

  @Column({ name: 'correlation_id', length: 100, nullable: true })
  correlationId!: string | null;
}
