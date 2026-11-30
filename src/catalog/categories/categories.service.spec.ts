import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CategoriesService } from './categories.service.js';
import type { Category } from './entities/category.entity.js';

describe('CategoriesService', () => {
  let service: CategoriesService;
  let categoryRepository: {
    findOne: ReturnType<typeof vi.fn>;
    find: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  const sampleCategory = {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'Home Decor',
    slug: 'home-decor',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  } as Category;

  beforeEach(() => {
    categoryRepository = {
      findOne: vi.fn(),
      find: vi.fn(),
      create: vi.fn(),
      save: vi.fn(),
      remove: vi.fn(),
    };
    service = new CategoriesService(categoryRepository as never);
  });

  it('creates a category when the slug is free', async () => {
    categoryRepository.findOne.mockResolvedValue(null);
    categoryRepository.create.mockImplementation((value) => value);
    categoryRepository.save.mockResolvedValue(sampleCategory);

    const result = await service.create({
      name: 'Home Decor',
      slug: 'home-decor',
      isActive: true,
    });

    expect(categoryRepository.create).toHaveBeenCalled();
    expect(result.slug).toBe('home-decor');
  });

  it('rejects duplicate slugs', async () => {
    categoryRepository.findOne.mockResolvedValue(sampleCategory);

    await expect(
      service.create({
        name: 'Home Decor',
        slug: 'home-decor',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('throws when category is missing', async () => {
    categoryRepository.findOne.mockResolvedValue(null);

    await expect(service.findOne(sampleCategory.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists categories', async () => {
    categoryRepository.find.mockResolvedValue([sampleCategory]);

    await expect(service.findAll()).resolves.toEqual([sampleCategory]);
    expect(categoryRepository.find).toHaveBeenCalledWith({
      where: undefined,
      order: { name: 'ASC' },
    });
  });
});
