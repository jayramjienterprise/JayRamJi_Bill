import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { SecurityEvent } from '../../database/models/SecurityEvent';
import { BusinessMember } from '../../database/models/BusinessMember';
import { User } from '../../database/models/User';
import { DocumentGenerationService } from '../../services/DocumentGenerationService';
import { parsePaginationParams } from '../../utils/querySecurity';

const eventsQuerySchema = z.object({
  category: z.enum(['AUTH', 'TWO_FACTOR', 'TENANCY', 'RATE_LIMIT', 'UPLOAD', 'FINANCIAL', 'PDF', 'SYSTEM']).optional(),
  severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  alertsOnly: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Lists business-scoped security events for OWNER/ADMIN review.
 * GET /api/security/events
 */
export async function listBusinessSecurityEvents(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const query = eventsQuerySchema.parse(req.query);
    const { page, limit, skip } = parsePaginationParams({ page: query.page, limit: query.limit }, { defaultLimit: 25, maxLimit: 100 });

    const filter: Record<string, any> = {
      businessId: req.businessId,
    };
    if (query.category) filter.category = query.category;
    if (query.severity) filter.severity = query.severity;
    if (query.alertsOnly === 'true') filter.isAlertTriggered = true;

    const [events, total] = await Promise.all([
      SecurityEvent.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select('category eventType severity actorId actorRole path method statusCode summary isAlertTriggered createdAt correlationId')
        .lean(),
      SecurityEvent.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        events,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Returns aggregated business-scoped security telemetry & privileged 2FA adoption summary.
 * GET /api/security/summary
 */
export async function getBusinessSecuritySummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [grouped24h, activeAlerts7d, privMembers] = await Promise.all([
      SecurityEvent.aggregate([
        {
          $match: {
            businessId: req.businessId ? new (require('mongoose').Types.ObjectId)(req.businessId) : null,
            createdAt: { $gte: since24h },
          },
        },
        {
          $group: {
            _id: '$eventType',
            count: { $sum: 1 },
          },
        },
      ]),
      SecurityEvent.countDocuments({
        businessId: req.businessId,
        isAlertTriggered: true,
        createdAt: { $gte: since7d },
      }),
      BusinessMember.find({
        businessId: req.businessId,
        status: 'ACTIVE',
        role: { $in: ['OWNER', 'ADMIN'] },
      })
        .select('userId role')
        .lean(),
    ]);

    const privUserIds = privMembers.map((m: any) => m.userId);
    const privUsersWith2fa = privUserIds.length
      ? await User.countDocuments({
          _id: { $in: privUserIds },
          status: 'ACTIVE',
          twoFactorEnabled: true,
        })
      : 0;

    const counts: Record<string, number> = {};
    for (const row of grouped24h) {
      counts[row._id] = row.count;
    }

    res.status(200).json({
      success: true,
      data: {
        windowHours: 24,
        counts,
        activeAlerts7d,
        privilegedAccounts: {
          totalOwnersAndAdmins: privUserIds.length,
          twoFactorEnabledCount: privUsersWith2fa,
        },
        pdfQueue: DocumentGenerationService.getPdfQueueStats(),
      },
    });
  } catch (error) {
    next(error);
  }
}
