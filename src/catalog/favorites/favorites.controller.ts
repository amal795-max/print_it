import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../../authentication/guards/auth.guard.js';
import { Roles } from '../../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../../authentication/roles/roles.guard.js';
import { UserRole } from '../../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { FavoritesService } from './favorites.service.js';

function invalidInput(field: string, code: string, message: string) {
  return new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Validation failed',
    details: { fields: [{ field, code, message }] },
  });
}

const productIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    invalidInput('productId', 'INVALID_FORMAT', 'productId must be a UUID'),
});

function queryInteger(
  query: Request['query'],
  field: 'page' | 'limit',
  defaultValue: number,
  maximum: number,
) {
  const value = query[field];
  if (value === undefined) return defaultValue;

  const number =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw invalidInput(
      field,
      'INVALID_VALUE',
      `${field} must be a single integer between 1 and ${maximum}`,
    );
  }
  return number;
}

function rejectWriteInput(request: Request) {
  const [field] = Object.keys(request.query);
  if (field !== undefined) {
    throw invalidInput(field, 'UNEXPECTED_FIELD', 'Unexpected query parameter');
  }
  if (
    Number(request.headers['content-length']) > 0 ||
    request.headers['transfer-encoding'] !== undefined
  ) {
    throw invalidInput('body', 'UNEXPECTED_FIELD', 'Unexpected request body');
  }
}

@Controller('favorites')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER, UserRole.ADMIN)
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser('id') userId: string, @Req() request: Request) {
    const { query } = request;
    const unexpected = Object.keys(query).find(
      (field) => field !== 'page' && field !== 'limit',
    );
    if (unexpected !== undefined) {
      throw invalidInput(
        unexpected,
        'UNEXPECTED_FIELD',
        'Unexpected query parameter',
      );
    }

    return this.favorites.list(
      userId,
      queryInteger(query, 'page', 1, Number.MAX_SAFE_INTEGER),
      queryInteger(query, 'limit', 20, 100),
    );
  }

  @Put('products/:productId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async add(
    @CurrentUser('id') userId: string,
    @Param('productId', productIdPipe) productId: string,
    @Req() request: Request,
  ): Promise<void> {
    rejectWriteInput(request);
    await this.favorites.add(userId, productId);
  }

  @Delete('products/:productId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser('id') userId: string,
    @Param('productId', productIdPipe) productId: string,
    @Req() request: Request,
  ): Promise<void> {
    rejectWriteInput(request);
    await this.favorites.remove(userId, productId);
  }
}
