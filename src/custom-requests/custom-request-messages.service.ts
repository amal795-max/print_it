import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, type Repository } from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { RealtimeEvents } from '../realtime/realtime-events.js';
import { CustomRequestMessage } from './custom-request-message.entity.js';
import { CustomRequest } from './custom-request.entity.js';
import type {
  CreateCustomRequestMessageDto,
  CustomRequestMessagesPageDto,
} from './dto/custom-request-message.dto.js';

function requestScope(id: string, user: SessionUser) {
  return user.role === UserRole.ADMIN ? { id } : { id, customerId: user.id };
}

function toMessageResponse(message: CustomRequestMessage) {
  const {
    id,
    customRequestId,
    senderId,
    senderRole,
    clientMessageId,
    text,
    createdAt,
  } = message;
  return {
    id,
    customRequestId,
    senderId,
    senderRole,
    clientMessageId,
    text,
    createdAt: createdAt.toISOString(),
  };
}

@Injectable()
export class CustomRequestMessagesService {
  constructor(
    @InjectRepository(CustomRequest)
    private readonly requests: Repository<CustomRequest>,
    @InjectRepository(CustomRequestMessage)
    private readonly messages: Repository<CustomRequestMessage>,
    private readonly dataSource: DataSource,
    private readonly realtime: RealtimeEvents,
  ) {}

  async list(
    customRequestId: string,
    user: SessionUser,
    { page, limit }: CustomRequestMessagesPageDto,
  ) {
    if (!(await this.requests.existsBy(requestScope(customRequestId, user)))) {
      throw new NotFoundException('Custom request not found');
    }

    const [rows, total] = await this.messages.findAndCount({
      where: { customRequestId },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data: rows.map(toMessageResponse),
      pagination: { page, limit, total },
    };
  }

  async create(
    customRequestId: string,
    user: SessionUser,
    { clientMessageId, text }: CreateCustomRequestMessageDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      // Serialize against rejection and competing retries using the request's write lock.
      const request = await manager.findOne(CustomRequest, {
        where: requestScope(customRequestId, user),
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('Custom request not found');

      const key = {
        customRequestId: request.id,
        senderId: user.id,
        clientMessageId: clientMessageId.toLowerCase(),
      };
      const existing = await manager.findOneBy(CustomRequestMessage, key);
      if (existing) {
        if (existing.text !== text) {
          throw new ConflictException({
            code: 'CLIENT_MESSAGE_ID_CONFLICT',
            message: 'clientMessageId already belongs to a different message',
          });
        }
        return toMessageResponse(existing);
      }

      if (request.status === 'REJECTED') {
        throw new ConflictException({
          code: 'INVALID_STATE',
          message: 'Chat is read-only for rejected custom requests',
        });
      }

      const message = manager.create(CustomRequestMessage, {
        ...key,
        senderRole: user.role,
        text,
      });
      await manager.save(message);
      this.realtime.publish(
        { event: 'chat.changed', customRequestId: request.id },
        manager.queryRunner,
      );
      return toMessageResponse(message);
    });
  }
}
