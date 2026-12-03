import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '../../authentication/guards/auth.guard.js';
import { Roles } from '../../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../../authentication/roles/roles.guard.js';
import { UserRole } from '../../authentication/roles/user-role.enum.js';
import { CategoriesService } from './categories.service.js';
import {
  AdminCreateCategoryDto,
  CreateCategoryDto,
} from './dto/create-category.dto.js';
import {
  AdminUpdateCategoryDto,
  UpdateCategoryDto,
} from './dto/update-category.dto.js';
import type { Category } from './entities/category.entity.js';

function toCategoryResponse({ id, name, slug, isActive }: Category) {
  return { id, name, slug, isActive };
}

@ApiTags('Catalog')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Post()
  @ApiCookieAuth('SessionCookie')
  @ApiSecurity('CsrfToken')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a product category (ADMIN)' })
  create(@Body() createCategoryDto: CreateCategoryDto) {
    return this.categoriesService.create(createCategoryDto);
  }

  @Get()
  @ApiOperation({ summary: 'List active categories' })
  async findAll() {
    const categories = await this.categoriesService.findAll(true);
    return { data: categories.map(toCategoryResponse) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a category by id' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.categoriesService.findOne(id);
  }

  @Patch(':id')
  @ApiCookieAuth('SessionCookie')
  @ApiSecurity('CsrfToken')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update a category (ADMIN)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateCategoryDto: UpdateCategoryDto,
  ) {
    return this.categoriesService.update(id, updateCategoryDto);
  }

  @Delete(':id')
  @ApiCookieAuth('SessionCookie')
  @ApiSecurity('CsrfToken')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a category (ADMIN)' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.categoriesService.remove(id);
  }
}

@ApiTags('Admin - Catalog')
@ApiCookieAuth('SessionCookie')
@Controller('admin/categories')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminCategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'List all categories including inactive' })
  async findAll() {
    const categories = await this.categoriesService.findAll();
    return { data: categories.map(toCategoryResponse) };
  }

  @Post()
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'Create category' })
  async create(@Body() dto: AdminCreateCategoryDto) {
    return toCategoryResponse(await this.categoriesService.create(dto));
  }

  @Patch(':id')
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'Update or disable category' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminUpdateCategoryDto,
  ) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException('At least one field is required');
    }

    return toCategoryResponse(await this.categoriesService.update(id, dto));
  }
}
