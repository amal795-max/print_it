import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { CustomRequestStatus } from '../custom-requests/custom-request.entity.js';
import type { OrderStatus } from '../orders/order.entity.js';
import { adminAnalyticsOverviewSql } from './admin-analytics-overview.sql.js';
import type { AdminAnalyticsQuery } from './admin-analytics-query.js';

const timeZone = 'Asia/Damascus';
const lowStockDetailsLimit = 20;

interface OverviewRow {
  startUtc: Date;
  endUtcExclusive: Date;
  generatedAt: Date;
  overview: {
    productCount: number;
    orderCount: number;
    customRequestCount: number;
    requestsAwaitingReview: number;
  };
  orders: {
    createdCount: number;
    nonCancelledOrderValue: string;
    byStatus: Record<OrderStatus, number>;
  };
  payments: {
    paidOrderCount: number;
    successfulMockAttempts: number;
    failedMockAttempts: number;
    successfulPaymentAmount: string;
    averagePaidOrderValue: string | null;
  };
  sales: {
    merchandiseSubtotal: string;
    shippingFees: string;
    catalogMerchandiseSales: string;
    customMerchandiseSales: string;
  };
  costs: {
    knownEstimatedCosts: string;
    paidLineCount: number;
    missingCostLineCount: number;
    costCoveragePercent: number;
    estimatedGrossProfit: string | null;
  };
  customRequests: {
    createdCount: number;
    byStatus: Record<CustomRequestStatus, number>;
  };
  timeSeries: {
    date: string;
    orderCount: number;
    nonCancelledOrderValue: string;
    paidOrderCount: number;
    merchandiseSales: string;
    successfulMockAttempts: number;
    successfulMockPaymentAmount: string;
  }[];
  topProducts: {
    productId: string;
    title: string;
    unitsSold: number;
    merchandiseSales: string;
  }[];
  inventory: {
    inStockVariantCount: number;
    totalStock: number;
    lowStockCount: number;
    outOfStockCount: number;
    missingCostCount: number;
    lowStockDetails: {
      variantId: string;
      productId: string;
      productTitle: string;
      sku: string;
      stockQuantity: number;
      missingCost: boolean;
    }[];
  };
}

@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly dataSource: DataSource) {}

  async overview(query: AdminAnalyticsQuery) {
    const [row] = await this.dataSource.query<OverviewRow[]>(
      adminAnalyticsOverviewSql,
      [
        query.from,
        query.to,
        query.groupBy,
        query.lowStockThreshold,
        timeZone,
        lowStockDetailsLimit,
      ],
    );
    const { startUtc, endUtcExclusive, ...overview } = row;
    return {
      range: { ...query, timeZone, startUtc, endUtcExclusive },
      currency: 'SYP' as const,
      ...overview,
    };
  }
}
