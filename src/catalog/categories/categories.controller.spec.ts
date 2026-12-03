import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CategoriesController } from './categories.controller.js';
import type { CategoriesService } from './categories.service.js';

describe('CategoriesController', () => {
  let controller: CategoriesController;
  let categoriesService: {
    create: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    categoriesService = {
      create: vi.fn(),
      findAll: vi.fn(),
      findOne: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    };
    controller = new CategoriesController(
      categoriesService as unknown as CategoriesService,
    );
  });

  it('delegates create to the service', async () => {
    const dto = {
      name: 'Home Decor',
      slug: 'home-decor',
      isActive: true,
    };
    categoriesService.create.mockResolvedValue({ id: '1', ...dto });

    await expect(controller.create(dto)).resolves.toMatchObject(dto);
    expect(categoriesService.create).toHaveBeenCalledWith(dto);
  });

  it('requests only active categories and wraps the results', async () => {
    categoriesService.findAll.mockResolvedValue([]);

    await expect(controller.findAll()).resolves.toEqual({ data: [] });
    expect(categoriesService.findAll).toHaveBeenCalledWith(true);
  });
});
