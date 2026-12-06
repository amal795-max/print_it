import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';
import { accountResponsePath } from '../authentication/account-response.js';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();

    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const accountResponse = accountResponsePath.test(request.path);
    if (accountResponse) response.setHeader('Cache-Control', 'no-store');

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let code = HttpStatus[status] ?? 'HTTP_ERROR';
    let message = STATUS_CODES[status] ?? 'Request failed';
    let details: object = {};

    if (exception instanceof HttpException) {
      const exceptionResponse = exception.getResponse();

      if (status === HttpStatus.TOO_MANY_REQUESTS) {
        code = 'RATE_LIMIT_EXCEEDED';
      } else if (
        status === HttpStatus.BAD_REQUEST &&
        (exception.cause instanceof SyntaxError ||
          exception.cause instanceof URIError)
      ) {
        if (
          accountResponse &&
          request.method !== 'GET' &&
          request.method !== 'HEAD'
        ) {
          code = 'VALIDATION_ERROR';
        }
        message = 'Malformed request';
      } else if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const body = exceptionResponse as {
          code?: unknown;
          message?: unknown;
          details?: unknown;
        };

        if (typeof body.code === 'string') code = body.code;
        if (typeof body.message === 'string') message = body.message;
        if (
          body.details &&
          typeof body.details === 'object' &&
          !Array.isArray(body.details)
        )
          details = body.details;
      }
    }

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR && !accountResponse) {
      this.logger.error(
        `[${request.method}] ${request.path} - ${status} - ${code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.error(
        `[${request.method}] ${request.path} - ${status} - ${code}`,
      );
    }

    response.status(status).json({
      error: {
        code,
        message,
        details,
      },
    });
  }
}
