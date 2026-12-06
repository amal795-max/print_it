import type { AdminAdvanceOrderStatus } from '../orders/dto/admin-advance-order.dto.js';

export const orderStatusNotificationText = {
  IN_PROGRESS: {
    title: 'بدأ العمل على طلبك',
    message: 'بدأ فريقنا العمل على تجهيز طلبك.',
  },
  READY_FOR_DELIVERY: {
    title: 'طلبك جاهز للتسليم',
    message: 'أصبح طلبك جاهزاً للتسليم.',
  },
  SHIPPED: {
    title: 'تم شحن طلبك',
    message: 'تم شحن طلبك وهو في طريقه إليك.',
  },
  DELIVERED: {
    title: 'تم تسليم طلبك',
    message: 'تم تسليم طلبك بنجاح.',
  },
} satisfies Record<AdminAdvanceOrderStatus, { title: string; message: string }>;
