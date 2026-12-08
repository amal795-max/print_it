import { Controller, Get } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticationService } from './authentication.service.js';
import { Roles } from './roles/roles.decorator.js';
import { UserRole } from './roles/user-role.enum.js';

@ApiTags('Users & Roles')
@ApiCookieAuth('SessionCookie')
@Controller('admin')
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(private readonly authenticationService: AuthenticationService) {}

  @Get('users')
  @ApiOperation({ summary: 'List users as an administrator' })
  findAllUsers() {
    return this.authenticationService.findAllUsers();
  }
}
