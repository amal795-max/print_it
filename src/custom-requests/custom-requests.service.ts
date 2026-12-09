import { NotificationWriter } from '../notifications/notification-writer.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  In,
  type EntityManager,
  type FindManyOptions,
  type FindOptionsWhere,
  type Repository,
} from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import {
  loadCustomerSummaries,
  loadCustomerSummary,
  type CustomerSummary,
} from '../users/customer-summary.js';
import { AttachmentStorage } from './attachment-storage.js';
import {
  CustomRequest,
  type CustomRequestStatus,
} from './custom-request.entity.js';
import type {
  AdminCustomRequestsPageDto,
  AdminReviewCustomRequestDto,
} from './dto/admin-custom-request.dto.js';
import {
  parseMeasurements,
  type CreateCustomRequestDto,
  type CustomRequestsPageDto,
  type ResubmitCustomRequestDto,
} from './dto/custom-request.dto.js';
import { RequestAttachment } from './request-attachment.entity.js';
import {
  MAX_PHOTOS,
  validatePhoto,
  type UploadedPhoto,
} from './request-photo.js';

type StoredPhoto = Pick<
  RequestAttachment,
  'storageKey' | 'mimeType' | 'originalFilename' | 'sizeBytes'
>;

const reviewSourceStatus = {
  UNDER_REVIEW: 'SUBMITTED',
  NEEDS_INFO: 'UNDER_REVIEW',
  REJECTED: 'UNDER_REVIEW',
} satisfies Record<AdminReviewCustomRequestDto['status'], CustomRequestStatus>;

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
    private readonly notificationWriter: NotificationWriter,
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

    const storedPhotos: StoredPhoto[] = [];
    let awaitingCommit = false;
    let saved: CustomRequest;
    try {
      await this.storePhotos(files, storedPhotos);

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
        request.attachments = await this.savePhotos(
          manager,
          request.id,
          storedPhotos,
        );
        await this.notificationWriter.write(manager, {
          type: 'REQUEST_SUBMITTED',
          recipientId: request.customerId,
          customRequestId: request.id,
          reviewCycle: 0,
        });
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
      await this.removeFiles(storedPhotos);
      throw error;
    }
    return toCustomRequestResponse(saved);
  }

  async list(customerId: string, query: CustomRequestsPageDto) {
    const { data, pagination } = await this.listMatching({ customerId }, query);
    return { data: data.map(toCustomRequestResponse), pagination };
  }

  async listForAdmin({ status, ...query }: AdminCustomRequestsPageDto) {
    const { data, pagination } = await this.listMatching(
      status === undefined ? {} : { status },
      query,
    );
    const customers = await loadCustomerSummaries(
      this.dataSource.manager,
      data,
    );
    return {
      data: data.map((request) =>
        toAdminCustomRequestResponse(
          request,
          customers.get(request.customerId) ?? null,
        ),
      ),
      pagination,
    };
  }

  private async listMatching(
    where: FindOptionsWhere<CustomRequest>,
    { page, limit }: CustomRequestsPageDto,
  ) {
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
      data: requests,
      pagination: { page, limit, total },
    };
  }

  async get(customerId: string, id: string) {
    return toCustomRequestResponse(await this.findRequest({ customerId, id }));
  }

  async getForAdmin(id: string) {
    const request = await this.findRequest({ id });
    const customer = await loadCustomerSummary(
      this.dataSource.manager,
      request.customerId,
    );
    return toAdminCustomRequestResponse(request, customer);
  }

  private async findRequest(
    where: FindOptionsWhere<CustomRequest>,
    requests = this.requests,
  ) {
    const request = await requests.findOne({
      ...requestResponseOptions,
      where,
    });
    if (!request) throw new NotFoundException('Custom request not found');
    return request;
  }

  async review(id: string, input: AdminReviewCustomRequestDto) {
    const { status, reviewNote, rejectionReason } = input;
    if (
      (status !== 'NEEDS_INFO' && reviewNote !== undefined) ||
      (status !== 'REJECTED' && rejectionReason !== undefined)
    ) {
      throw new BadRequestException('Unexpected review field for this status');
    }

    return this.dataSource.transaction(async (manager) => {
      const request = await this.lockRequest(manager, { id });
      const resumed =
        status === 'UNDER_REVIEW' && request.status === 'NEEDS_INFO';
      if (!resumed && request.status !== reviewSourceStatus[status])
        throw invalidTransition();
      const customer = await loadCustomerSummary(manager, request.customerId);
      const reviewCycle = resumed
        ? request.reviewCycle + 1
        : request.reviewCycle;

      await manager.update(CustomRequest, id, {
        status,
        reviewCycle,
        reviewNote: status === 'UNDER_REVIEW' ? null : reviewNote,
        rejectionReason,
        updatedAt: new Date(),
      });
      await this.notificationWriter.write(manager, {
        type: `REQUEST_${status}`,
        recipientId: request.customerId,
        customRequestId: request.id,
        reviewCycle,
      });
      const updated = await this.findRequest(
        { id },
        manager.getRepository(CustomRequest),
      );
      return toAdminCustomRequestResponse(updated, customer);
    });
  }

  async resubmit(
    customerId: string,
    id: string,
    input: ResubmitCustomRequestDto,
    files: UploadedPhoto[],
  ) {
    const {
      title,
      description,
      quantity,
      measurementsJson,
      removeAttachmentIds = [],
    } = input;
    const where = { id, customerId };
    const storedPhotos: StoredPhoto[] = [];
    let removed: RequestAttachment[] = [];
    let awaitingCommit = false;
    let response: ReturnType<typeof toCustomRequestResponse>;
    try {
      response = await this.dataSource.transaction(async (manager) => {
        const request = await this.lockRequest(manager, where);
        if (request.status !== 'NEEDS_INFO') throw invalidTransition();

        const existing = await manager.findBy(RequestAttachment, {
          requestId: id,
        });
        const removalIds = new Set(removeAttachmentIds);
        removed = existing.filter((attachment) =>
          removalIds.has(attachment.id),
        );
        if (removed.length !== removalIds.size) {
          throw new BadRequestException(
            'Every removed attachment must belong to this request',
          );
        }
        const finalCount = existing.length - removed.length + files.length;
        if (finalCount < 1 || finalCount > MAX_PHOTOS) {
          throw new BadRequestException(
            'The request must retain 1 to 5 photos',
          );
        }
        const measurementsMm = measurementsJson?.trim()
          ? parseMeasurements(measurementsJson)
          : undefined;

        await this.storePhotos(files, storedPhotos);
        if (storedPhotos.length)
          await this.savePhotos(manager, id, storedPhotos);
        if (removed.length) {
          await manager.delete(RequestAttachment, {
            requestId: id,
            id: In(removeAttachmentIds),
          });
        }
        const reviewCycle = request.reviewCycle + 1;
        await manager.update(CustomRequest, id, {
          reviewCycle,
          title,
          description,
          quantity,
          measurementsMm,
          status: 'SUBMITTED',
          updatedAt: new Date(),
        });
        await this.notificationWriter.write(manager, {
          type: 'REQUEST_RESUBMITTED',
          recipientId: request.customerId,
          customRequestId: request.id,
          reviewCycle,
        });
        const updated = await this.findRequest(
          where,
          manager.getRepository(CustomRequest),
        );
        const result = toCustomRequestResponse(updated);
        awaitingCommit = true;
        return result;
      });
    } catch (error) {
      if (awaitingCommit && (storedPhotos.length || removed.length)) {
        // Either set of files may still have committed references.
        this.logger.warn(
          'Kept attachment files because the commit outcome is unknown',
        );
      } else {
        await this.removeFiles(storedPhotos);
      }
      throw error;
    }

    await this.removeFiles(removed);
    return response;
  }

  private async lockRequest(
    manager: EntityManager,
    where: FindOptionsWhere<CustomRequest>,
  ) {
    // Both write paths lock the parent before reading the current state or attachments.
    const request = await manager.findOne(CustomRequest, {
      where,
      lock: { mode: 'pessimistic_write' },
    });
    if (!request) throw new NotFoundException('Custom request not found');
    return request;
  }

  private async storePhotos(
    files: UploadedPhoto[],
    storedPhotos: StoredPhoto[],
  ) {
    const photos = [];
    for (const file of files) photos.push(await validatePhoto(file));
    for (const { data, ...metadata } of photos) {
      const storageKey = await this.storage.write(data, metadata.mimeType);
      storedPhotos.push({ ...metadata, storageKey });
    }
  }

  private savePhotos(
    manager: EntityManager,
    requestId: string,
    photos: StoredPhoto[],
  ) {
    return manager.save(
      photos.map((photo) =>
        manager.create(RequestAttachment, { ...photo, requestId }),
      ),
    );
  }

  private async removeFiles(files: Pick<RequestAttachment, 'storageKey'>[]) {
    const cleanup = await Promise.allSettled(
      files.map(({ storageKey }) => this.storage.remove(storageKey)),
    );
    if (cleanup.some(({ status }) => status === 'rejected')) {
      this.logger.warn('Could not clean up all unreferenced attachment files');
    }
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

function invalidTransition() {
  return new ConflictException({
    code: 'INVALID_STATE',
    message: 'Cannot update the custom request from its current status',
  });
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

function toAdminCustomRequestResponse(
  request: CustomRequest,
  customer: CustomerSummary | null,
) {
  return { ...toCustomRequestResponse(request), customer };
}
