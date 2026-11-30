import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { Category } from './entities/category.entity.js';

@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);

  constructor(
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
  ) {}

  /**
   * Creates a product category. Slug must be unique.
   */
  async create(dto: CreateCategoryDto): Promise<Category> {
    await this.ensureSlugAvailable(dto.slug);

    const category = this.categoryRepository.create({
      name: dto.name.trim(),
      slug: dto.slug,
      isActive: dto.isActive ?? true,
      updatedAt: new Date(),
    });

    const saved = await this.categoryRepository.save(category);
    this.logger.log(`Created category: ${saved.id}`);
    return saved;
  }

  /**
   * Lists categories ordered by name.
   */
  async findAll(activeOnly = false): Promise<Category[]> {
    return this.categoryRepository.find({
      where: activeOnly ? { isActive: true } : undefined,
      order: { name: 'ASC' },
    });
  }

  /**
   * Loads a category by id or throws NotFoundException.
   */
  async findOne(id: string): Promise<Category> {
    const category = await this.categoryRepository.findOne({ where: { id } });
    if (!category) {
      throw new NotFoundException('Category not found');
    }
    return category;
  }

  /**
   * Updates a category and refreshes updatedAt.
   */
  async update(id: string, dto: UpdateCategoryDto): Promise<Category> {
    const category = await this.findOne(id);

    if (dto.slug && dto.slug !== category.slug) {
      await this.ensureSlugAvailable(dto.slug);
      category.slug = dto.slug;
    }

    if (dto.name !== undefined) {
      category.name = dto.name.trim();
    }

    if (dto.isActive !== undefined) {
      category.isActive = dto.isActive;
    }

    category.updatedAt = new Date();
    return this.categoryRepository.save(category);
  }

  /**
   * Deletes a category. Products keep category_id null via FK ON DELETE SET NULL.
   */
  async remove(id: string): Promise<void> {
    const category = await this.findOne(id);
    await this.categoryRepository.remove(category);
    this.logger.log(`Deleted category: ${id}`);
  }

  private async ensureSlugAvailable(slug: string): Promise<void> {
    const existing = await this.categoryRepository.findOne({
      where: { slug },
    });
    if (existing) {
      throw new ConflictException('Category slug is already in use');
    }
  }
}
