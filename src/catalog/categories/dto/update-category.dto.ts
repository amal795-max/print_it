import { PartialType } from '@nestjs/mapped-types';
import {
  AdminCreateCategoryDto,
  CreateCategoryDto,
} from './create-category.dto.js';

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

export class AdminUpdateCategoryDto extends PartialType(
  AdminCreateCategoryDto,
  {
    skipNullProperties: false,
  },
) {}
