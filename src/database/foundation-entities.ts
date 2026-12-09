import { NotificationEmailOutbox } from '../notifications/notification-email-outbox.entity.js';
import { Category } from '../catalog/categories/entities/category.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { ProductImage } from '../product-images/product-image.entity.js';
import { ProductVariant } from '../product-variants/product-variant.entity.js';
import { UserFavoriteProduct } from '../catalog/user-favorite-product.entity.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { CustomRequestMessage } from '../custom-requests/custom-request-message.entity.js';
import { RequestAttachment } from '../custom-requests/request-attachment.entity.js';
import { Notification } from '../notifications/notification.entity.js';
import { OrderItemReview } from '../orders/order-item-review.entity.js';
import { OrderItem } from '../orders/order-item.entity.js';
import { Order } from '../orders/order.entity.js';
import { PaymentAttempt } from '../payments/payment-attempt.entity.js';
import { Quote } from '../quotes/quote.entity.js';

export const foundationEntities = [
  Category,
  Product,
  ProductVariant,
  ProductImage,
  UserFavoriteProduct,
  CustomRequest,
  CustomRequestMessage,
  RequestAttachment,
  Quote,
  Order,
  OrderItem,
  PaymentAttempt,
  OrderItemReview,
  Notification,
  NotificationEmailOutbox,
  PasswordResetChallenge,
  AccountRateLimit,
];
import { AccountRateLimit } from '../authentication/account-rate-limit.entity.js';
import { PasswordResetChallenge } from '../authentication/password-reset-challenge.entity.js';
