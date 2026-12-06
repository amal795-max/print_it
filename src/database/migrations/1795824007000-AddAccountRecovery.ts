import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAccountRecovery1795824007000 implements MigrationInterface {
  name = 'AddAccountRecovery1795824007000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN credential_version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT users_credential_version_check CHECK (credential_version > 0);

      CREATE TABLE password_reset_challenges (
        user_id UUID CONSTRAINT password_reset_challenges_pkey PRIMARY KEY
          CONSTRAINT password_reset_challenges_user_id_fkey REFERENCES users(id) ON DELETE CASCADE,
        challenge_id UUID NOT NULL,
        code_digest BYTEA CONSTRAINT password_reset_challenges_digest_check CHECK (octet_length(code_digest) = 32),
        issued_at TIMESTAMPTZ NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL CONSTRAINT password_reset_challenges_expiry_check CHECK (expires_at > issued_at),
        attempts SMALLINT NOT NULL DEFAULT 0 CONSTRAINT password_reset_challenges_attempts_check CHECK (attempts BETWEEN 0 AND 5),
        delivered BOOLEAN NOT NULL DEFAULT false,
        CONSTRAINT password_reset_challenges_delivery_check CHECK (NOT delivered OR code_digest IS NOT NULL)
      );

      CREATE TABLE account_rate_limits (
        bucket_key BYTEA CONSTRAINT account_rate_limits_pkey PRIMARY KEY,
        request_count INTEGER NOT NULL CONSTRAINT account_rate_limits_count_check CHECK (request_count > 0),
        expires_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX account_rate_limits_expiry_idx ON account_rate_limits(expires_at);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE account_rate_limits;
      DROP TABLE password_reset_challenges;
      ALTER TABLE users DROP COLUMN credential_version;
    `);
  }
}
