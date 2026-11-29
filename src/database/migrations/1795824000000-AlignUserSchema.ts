import type { MigrationInterface, QueryRunner } from 'typeorm';

const userColumnRenames = [
  ['fullName', 'full_name'],
  ['passwordHash', 'password_hash'],
  ['isVerified', 'is_verified'],
  ['createdAt', 'created_at'],
  ['otp', 'otp_hash'],
  ['otpExpiresAt', 'otp_expires_at'],
] as const;

export class AlignUserSchema1795824000000 implements MigrationInterface {
  name = 'AlignUserSchema1795824000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.lockUsers(queryRunner);

    const [preflight] = await queryRunner.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM "users" GROUP BY lower(btrim("email")) HAVING count(*) > 1
        ) AS email_collision,
        EXISTS (
          SELECT 1 FROM "users"
          WHERE char_length("fullName") > 150
             OR char_length("email") > 255
             OR char_length("phone") > 30
        ) AS overlength,
        EXISTS (
          SELECT 1 FROM "users" WHERE "role" NOT IN ('CUSTOMER', 'ADMIN')
        ) AS invalid_role
    `);
    if (preflight.email_collision) {
      throw new Error(
        'Cannot align users: email addresses collide after trimming and lowercasing.',
      );
    }
    if (preflight.overlength) {
      throw new Error(
        'Cannot align users: a full name, email, or phone exceeds the target length (150, 255, or 30).',
      );
    }
    if (preflight.invalid_role) {
      throw new Error(
        'Cannot align users: a role is outside CUSTOMER and ADMIN.',
      );
    }

    for (const [from, to] of userColumnRenames) {
      await queryRunner.query(
        `ALTER TABLE "users" RENAME COLUMN "${from}" TO "${to}"`,
      );
    }

    await queryRunner.query(`
      ALTER TABLE "users"
        ALTER COLUMN "full_name" TYPE varchar(150),
        ALTER COLUMN "full_name" DROP DEFAULT,
        ALTER COLUMN "email" TYPE varchar(255),
        ALTER COLUMN "phone" TYPE varchar(30),
        ALTER COLUMN "password_hash" TYPE text,
        ALTER COLUMN "role" TYPE varchar(16),
        ADD CONSTRAINT "users_role_check" CHECK ("role" IN ('CUSTOMER', 'ADMIN')),
        ADD COLUMN "updated_at" timestamptz
    `);
    await queryRunner.query('UPDATE "users" SET "updated_at" = "created_at"');
    await queryRunner.query(`
      ALTER TABLE "users"
        ALTER COLUMN "updated_at" SET DEFAULT now(),
        ALTER COLUMN "updated_at" SET NOT NULL
    `);

    await queryRunner.query(
      'CREATE UNIQUE INDEX "users_email_ci_uq" ON "users" (lower(btrim("email")))',
    );
    await queryRunner.query(
      'ALTER TABLE "users" DROP CONSTRAINT "UQ_users_email"',
    );
    // Keep UQ_users_phone while registration still requires unique phone numbers.
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.lockUsers(queryRunner);

    // The old schema cannot represent a distinct update timestamp. Refuse to
    // discard one so the operator can account for it before rolling back.
    const [rollback] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM "users" WHERE "updated_at" IS DISTINCT FROM "created_at"
      ) AS distinct_timestamps
    `);
    if (rollback.distinct_timestamps) {
      throw new Error(
        'Cannot revert users: updated_at contains values distinct from created_at. Preserve them before rollback.',
      );
    }

    await queryRunner.query(
      'ALTER TABLE "users" ADD CONSTRAINT "UQ_users_email" UNIQUE ("email")',
    );
    await queryRunner.query('DROP INDEX "users_email_ci_uq"');
    await queryRunner.query(`
      ALTER TABLE "users"
        DROP CONSTRAINT "users_role_check",
        DROP COLUMN "updated_at",
        ALTER COLUMN "full_name" TYPE varchar,
        ALTER COLUMN "full_name" SET DEFAULT '',
        ALTER COLUMN "email" TYPE varchar,
        ALTER COLUMN "phone" TYPE varchar,
        ALTER COLUMN "password_hash" TYPE varchar,
        ALTER COLUMN "role" TYPE varchar
    `);

    for (const [from, to] of userColumnRenames) {
      await queryRunner.query(
        `ALTER TABLE "users" RENAME COLUMN "${to}" TO "${from}"`,
      );
    }
  }

  private async lockUsers(queryRunner: QueryRunner): Promise<void> {
    if (!queryRunner.isTransactionActive) {
      throw new Error(
        'User schema alignment requires a TypeORM migration transaction.',
      );
    }
    await queryRunner.query('LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE');
  }
}
