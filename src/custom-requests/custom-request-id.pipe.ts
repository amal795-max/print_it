import { NotFoundException, ParseUUIDPipe } from '@nestjs/common';

export const customRequestIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Custom request not found'),
});
