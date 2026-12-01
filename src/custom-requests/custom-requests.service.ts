import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type FindManyOptions, type Repository } from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { AttachmentStorage } from './attachment-storage.js';
import { CustomRequest } from './custom-request.entity.js';
import {
  parseMeasurements,
  type CreateCustomRequestDto,
  type CustomRequestsPageDto,
} from './dto/custom-request.dto.js';
import { RequestAttachment } from './request-attachment.entity.js';
import {
  MAX_PHOTOS,
  validatePhoto,
  type UploadedPhoto,
} from './request-photo.js';

const requestResponseOptions = {
  relations: { attachments: true, quote: true },
  select: {
    id: true,
    customerId: true,
    type: true,
    title: true,
    description: true,
    quantity: true,
    preferredMaterial: true,
    preferredColor: true,
    measurementsMm: true,
    status: true,
    reviewNote: true,
    rejectionReason: true,
    sourceRequestId: true,
    createdAt: true,
    updatedAt: true,
    attachments: {
      id: true,
      originalFilename: true,
      mimeType: true,
      sizeBytes: true,
    },
    quote: { id: true },
  },
} satisfies FindManyOptions<CustomRequest>;

@Injectable()
export class CustomRequestsService {
  private readonly logger = new Logger(CustomRequestsService.name);

  constructor(
    @InjectRepository(CustomRequest)
    private readonly requests: Repository<CustomRequest>,
    @InjectRepository(RequestAttachment)
    private readonly attachments: Repository<RequestAttachment>,
    private readonly dataSource: DataSource,
    private readonly storage: AttachmentStorage,
  ) {}

  async create(
    customerId: string,
    input: CreateCustomRequestDto,
    files: UploadedPhoto[],
  ) {
    if (files.length < 1 || files.length > MAX_PHOTOS) {
      throw new BadRequestException('Supply 1 to 5 photos in the photos field');
    }
    const { type, title, description, quantity, measurementsJson } = input;
    const measurementsMm = parseMeasurements(measurementsJson);
    const photos = [];
    for (const file of files) {
      photos.push(await validatePhoto(file));
    }

    const storedPhotos: Pick<
      RequestAttachment,
      'storageKey' | 'mimeType' | 'originalFilename' | 'sizeBytes'
    >[] = [];
    let awaitingCommit = false;
    let saved: CustomRequest;
    try {
      for (const { data, ...metadata } of photos) {
        const storageKey = await this.storage.write(data);
        storedPhotos.push({ ...metadata, storageKey });
      }

      saved = await this.dataSource.transaction(async (manager) => {
        const request = manager.create(CustomRequest, {
          customerId,
          type,
          title,
          description,
          quantity,
          preferredMaterial: input.preferredMaterial ?? null,
          preferredColor: input.preferredColor ?? null,
          measurementsMm,
          status: 'SUBMITTED',
          reviewNote: null,
          rejectionReason: null,
          sourceRequestId: null,
        });
        await manager.save(request);
        request.attachments = await manager.save(
          storedPhotos.map((photo) =>
            manager.create(RequestAttachment, {
              ...photo,
              requestId: request.id,
            }),
          ),
        );
        request.quote = null;
        awaitingCommit = true;
        return request;
      });
    } catch (error) {
      // A lost connection during commit can leave the rows committed.
      if (awaitingCommit) {
        this.logger.warn(
          'Kept attachment files because the commit outcome is unknown',
        );
        throw error;
      }
      const cleanup = await Promise.allSettled(
        storedPhotos.map(({ storageKey }) => this.storage.remove(storageKey)),
      );
      if (cleanup.some(({ status }) => status === 'rejected')) {
        this.logger.warn(
          'Could not clean up all attachments after creation failed',
        );
      }
      throw error;
    }
    return toCustomRequestResponse(saved);
  }

  async list(customerId: string, { page, limit }: CustomRequestsPageDto) {
    const where = { customerId };
    // Count request rows independently of the one-to-many attachment join.
    const [requests, total] = await Promise.all([
      this.requests.find({
        ...requestResponseOptions,
        where,
        order: { createdAt: 'DESC', id: 'DESC' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.requests.countBy(where),
    ]);
    return {
      data: requests.map(toCustomRequestResponse),
      pagination: { page, limit, total },
    };
  }

  async get(customerId: string, id: string) {
    const request = await this.requests.findOne({
      ...requestResponseOptions,
      where: { customerId, id },
    });
    if (!request) throw new NotFoundException('Custom request not found');
    return toCustomRequestResponse(request);
  }

  async openAttachment(user: SessionUser, requestId: string, id: string) {
    const attachment = await this.attachments.findOne({
      where: {
        requestId,
        id,
        ...(user.role === UserRole.ADMIN
          ? {}
          : { request: { customerId: user.id } }),
      },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    // The database limits this bigint to 10 MiB, within the safe integer range.
    const sizeBytes = Number(attachment.sizeBytes);
    return {
      mimeType: attachment.mimeType,
      sizeBytes,
      stream: await this.storage.open(attachment.storageKey, sizeBytes),
    };
  }
}

function toCustomRequestResponse(request: CustomRequest) {
  return {
    id: request.id,
    customerId: request.customerId,
    type: request.type,
    title: request.title,
    description: request.description,
    quantity: request.quantity,
    preferredMaterial: request.preferredMaterial,
    preferredColor: request.preferredColor,
    measurements: request.measurementsMm,
    status: request.status,
    reviewNote: request.reviewNote,
    rejectionReason: request.rejectionReason,
    quoteId: request.quote?.id ?? null,
    sourceRequestId: request.sourceRequestId,
    attachments: request.attachments.map((attachment) => ({
      id: attachment.id,
      fileName: attachment.originalFilename ?? 'photo',
      mimeType: attachment.mimeType,
      sizeBytes: Number(attachment.sizeBytes),
      contentUrl: `/api/v1/custom-requests/${request.id}/attachments/${attachment.id}/content`,
    })),
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
  };
}
