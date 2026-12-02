import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCustomRequestPreferences1795824005000 implements MigrationInterface {
  name = 'AddCustomRequestPreferences1795824005000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE custom_requests
        ADD COLUMN preferred_material VARCHAR(120),
        ADD COLUMN preferred_color VARCHAR(120);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE custom_requests
        DROP COLUMN preferred_color,
        DROP COLUMN preferred_material;
    `);
  }
}
