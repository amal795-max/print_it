import { HttpStatus, Logger, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { Readable } from 'node:stream';

const logger = new Logger('StoredFileResponse');

export function storedFileResponse(
  stream: Readable,
  mimeType: string,
  sizeBytes: number,
) {
  return new StreamableFile(stream, { type: mimeType, length: sizeBytes })
    .setErrorLogger(() => logger.warn('File response stream failed'))
    .setErrorHandler((_error, response) => {
      logger.warn('Stored file stream failed');
      if (response.destroyed) return;
      if (response.headersSent) {
        response.destroy?.();
        return;
      }
      const res = response as Response;
      res.removeHeader('Content-Length');
      res
        .status(HttpStatus.SERVICE_UNAVAILABLE)
        .type('application/json')
        .json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'File storage unavailable',
            details: {},
          },
        });
    });
}
