import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUserFavoriteProducts1795824004000 implements MigrationInterface {
  name = 'CreateUserFavoriteProducts1795824004000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE user_favorite_products (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, product_id)
      );
      CREATE INDEX user_favorite_products_product_idx ON user_favorite_products (product_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE user_favorite_products;');
  }
}
