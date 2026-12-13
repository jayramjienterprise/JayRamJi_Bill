import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { AmcServiceVisit } from '../../database/models/AmcServiceVisit';
import { AmcContract } from '../../database/models/AmcContract';
import { Product } from '../../database/models/Product';
import { AmcTechnician } from '../../database/models/AmcTechnician';
import { Business } from '../../database/models/Business';
import { InventoryTransaction } from '../../database/models/InventoryTransaction';
import { AmcQuotation } from '../../database/models/AmcQuotation';
import { InvoiceSequence } from '../../database/models/InvoiceSequence';
import { AmcCoverageEngine } from '../../services/AmcCoverageEngine';
import { BusinessMember } from '../../database/models/BusinessMember';
import { emailService } from '../../services/EmailService';
import { env } from '../../config/env';
import { AppError } from '../../middleware/errorHandler';
import { recordAuditLogSafely } from '../../utils/audit-logger';
import {
  assertValidObjectId,
  buildLiteralSearchRegex,
  parsePaginationParams,
  parseStringQueryParam,
} from '../../utils/querySecurity';

const checklistSchema = z.object({
  filterCleaned: z.boolean().default(false),
  indoorCoilCleaned: z.boolean().default(false),
  outdoorCondenserWashed: z.boolean().default(false),
  electricalTightened: z.boolean().default(false),
  blowerMotorChecked: z.boolean().default(false),
  drainPipeChecked: z.boolean().default(false),
  operatingCurrentAmps: z.number().nullable().optional(),
  suctionPressurePsi: z.number().nullable().optional(),
  dischargePressurePsi: z.number().nullable().optional(),
});

const spareUsedInputSchema = z.object({
  productId: z.string().min(1, 'Product ID is required'),
  quantity: z.number().min(1).default(1),
  unitPrice: z.number().min(0).optional(),
  notes: z.string().nullable().optional(),
});

const completeJobCardSchema = z.object({
  actualServiceDate: z.string().optional(),
  checklist: checklistSchema.optional(),
  workPerformed: z.string().min(1, 'Work performed summary is required'),
  technicianNotes: z.string().nullable().optional(),
  customerRemarks: z.string().nullable().optional(),
  sparesUsed: z.array(spareUsedInputSchema).default([]),
  gasRefilledKg: z.number().min(0).nullable().optional(),
  refrigerantType: z.string().nullable().optional(),
  isPipingDamageLeak: z.boolean().default(false),
});

async function hydrateVisitTechnicians(businessId: any, visitOrVisits: any): Promise<any> {
  if (!visitOrVisits) return visitOrVisits;
  const isArray = Array.isArray(visitOrVisits);
  const docs = (isArray ? visitOrVisits : [visitOrVisits]).map((doc) =>
    doc && typeof doc.toObject === 'function' ? doc.toObject() : { ...doc }
  );

  const techIds = Array.from(
    new Set(
      docs
        .map((d) => {
          const raw = d?.technicianId;
          if (!raw) return null;
          return typeof raw === 'object' && raw._id ? String(raw._id) : String(raw);
        })
        .filter((id): id is string => Boolean(id && Types.ObjectId.isValid(id)))
    )
  );

  if (techIds.length > 0) {
    const [profiles, members] = await Promise.all([
      AmcTechnician.find({ _id: { $in: techIds }, businessId }).lean(),
      BusinessMember.find({ businessId, userId: { $in: techIds } })
        .populate('userId', 'name email phone')
        .lean(),
    ]);

    const techMap = new Map<string, any>();
    for (const m of members as any[]) {
      if (!m.userId?._id) continue;
      const meta = m.technicianProfile || {};
      techMap.set(String(m.userId._id), {
        _id: m.userId._id,
        name: meta.displayName || m.userId.name,
        email: meta.email !== undefined && meta.email !== null ? meta.email : m.userId.email,
        phone: meta.phone !== undefined && meta.phone !== null ? meta.phone : m.userId.phone,
        specialization: meta.specialization || null,
        source: 'BUSINESS_MEMBER',
      });
    }
    for (const p of profiles as any[]) {
      techMap.set(String(p._id), {
        _id: p._id,
        name: p.name,
        email: p.email,
        phone: p.phone,
        specialization: p.specialization || null,
        source: 'TECHNICIAN_PROFILE',
      });
    }

    for (const d of docs) {
      if (!d.technicianId) continue;
      const rawId =
        typeof d.technicianId === 'object' && d.technicianId._id
          ? String(d.technicianId._id)
          : String(d.technicianId);
      d.technicianId = techMap.get(rawId) || null;
    }
  }

  return isArray ? docs : docs[0];
}

async function resolveBusinessTechnician(
  businessId: any,
  technicianId: string
): Promise<{ id: Types.ObjectId; source: 'TECHNICIAN_PROFILE' | 'BUSINESS_MEMBER' }> {
  if (!Types.ObjectId.isValid(technicianId)) {
    throw new AppError('Invalid technician identifier', 400, 'INVALID_TECHNICIAN_ID');
  }

  const profile = await AmcTechnician.findOne({ _id: technicianId, businessId, active: true });
  if (profile) {
    return { id: profile._id as Types.ObjectId, source: 'TECHNICIAN_PROFILE' };
  }

  const member = await BusinessMember.findOne({ businessId, userId: technicianId, status: 'ACTIVE' });
  if (member) {
    return { id: new Types.ObjectId(String(member.userId)), source: 'BUSINESS_MEMBER' };
  }

  throw new AppError('Technician not found in this business', 404, 'TECHNICIAN_NOT_FOUND');
}

async function getNextVisitNumber(businessId: any): Promise<string> {
  let visitNumber = '';
  let isUnique = false;
  while (!isUnique) {
    const seq = await InvoiceSequence.findOneAndUpdate(
      { businessId, key: 'AMC_VISIT' },
      { $inc: { nextNumber: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const prefix = seq.prefix || 'SV-2526';
    visitNumber = `${prefix}-${String(seq.nextNumber).padStart(4, '0')}`;
    const exists = await AmcServiceVisit.findOne({ businessId, visitNumber });
    if (!exists) {
      isUnique = true;
    }
  }
  return visitNumber;
}

export async function listVisits(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { contractId, acEquipmentId, technicianId, status, serviceType, search } = req.query;
    const pagination = parsePaginationParams(req.query as Record<string, unknown>, {
      defaultLimit: 200,
      maxLimit: 200,
    });

    const query: any = { businessId, active: true };

    if (contractId !== undefined && contractId !== '') {
      query.contractId = assertValidObjectId(contractId, 'contractId');
    }
    if (acEquipmentId !== undefined && acEquipmentId !== '') {
      query.acEquipmentId = assertValidObjectId(acEquipmentId, 'acEquipmentId');
    }
    if (technicianId !== undefined && technicianId !== '') {
      query.technicianId = assertValidObjectId(technicianId, 'technicianId');
    }
    const parsedStatus = parseStringQueryParam(status, 'status', [
      'ALL',
      'SCHEDULED',
      'ASSIGNED',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
      'RESCHEDULED',
    ]);
    if (parsedStatus && parsedStatus !== 'ALL') {
      query.status = parsedStatus;
    }
    const parsedServiceType = parseStringQueryParam(serviceType, 'serviceType', [
      'ALL',
      'DRY_SERVICE',
      'WATER_SERVICE',
      'PREVENTIVE_HEALTH_CHECK',
      'BREAKDOWN_REPAIR',
      'GAS_CHARGING',
      'INSTALLATION_DISMANTLING',
    ]);
    if (parsedServiceType && parsedServiceType !== 'ALL') {
      query.serviceType = parsedServiceType;
    }

    const searchRegex = buildLiteralSearchRegex(search);
    if (searchRegex) {
      query.$or = [{ visitNumber: searchRegex }, { workPerformed: searchRegex }, { technicianNotes: searchRegex }];
    }

    const visits = await AmcServiceVisit.find(query)
      .populate('acEquipmentId', 'brand tonnage modelNumber serialNumber installationLocation')
      .populate({
        path: 'contractId',
        select: 'contractNumber contractType customerId',
        populate: { path: 'customerId', select: 'name companyName phone contact' },
      })
      .populate('sparesUsed.productId', 'name uom defaultPriceMinor')
      .sort({ scheduledDate: 1 })
      .skip(pagination.skip)
      .limit(pagination.limit);

    const hydratedVisits = await hydrateVisitTechnicians(businessId, visits);

    res.status(200).json({
      success: true,
      data: hydratedVisits,
    });
  } catch (error) {
    next(error);
  }
}

export async function getVisit(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const id = assertValidObjectId(req.params.id, 'visitId');

    const visit = await AmcServiceVisit.findOne({ _id: id, businessId, active: true })
      .populate('acEquipmentId')
      .populate({
        path: 'contractId',
        populate: { path: 'customerId', select: 'name companyName phone contact' },
      })
      .populate('sparesUsed.productId')
      .populate('additionalWorkRequest.quotationId');

    if (!visit) {
      return next(new AppError('Service visit ticket not found', 404, 'VISIT_NOT_FOUND'));
    }

    const hydratedVisit = await hydrateVisitTechnicians(businessId, visit);

    res.status(200).json({
      success: true,
      data: hydratedVisit,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Automatically generates periodic scheduled visit slots for all covered units under an AMC contract
 */
export async function generateContractVisits(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { contractId } = req.params;

    const contract = await AmcContract.findOne({ _id: contractId, businessId, active: true });
    if (!contract) {
      return next(new AppError('Contract not found', 404, 'CONTRACT_NOT_FOUND'));
    }

    // Guard: Check if visits have already been generated for this contract
    const existingVisitsCount = await AmcServiceVisit.countDocuments({
      contractId: contract._id,
      businessId,
      active: true,
    });
    if (existingVisitsCount > 0 || contract.visitsGenerated) {
      return next(
        new AppError(
          `Service visits have already been generated for Contract #${contract.contractNumber} (${existingVisitsCount} visits exist). You can log breakdown or additional visits on demand.`,
          400,
          'VISITS_ALREADY_GENERATED'
        )
      );
    }

    const entitlements = contract.planSnapshot.entitlements || [];
    const coveredUnits = contract.coveredUnits || [];

    if (coveredUnits.length === 0) {
      return next(new AppError('Contract has no covered AC units', 400, 'NO_COVERED_UNITS'));
    }

    const createdVisits: any[] = [];
    const start = new Date(contract.startDate);
    const end = new Date(contract.endDate);
    const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));

    for (const ent of entitlements) {
      // Breakdown repairs and on-demand calls are NOT pre-scheduled! They are logged on-demand.
      if (ent.serviceType === 'BREAKDOWN_REPAIR' || (ent as any).scheduling === 'ON_DEMAND') {
        continue;
      }

      // Calculate scheduling intervals for routine maintenance visits
      const count = ent.quantity;
      if (!count || count <= 0) continue;
      const intervalDays = Math.floor(totalDays / (count + 1));

      if (ent.entitlementScope === 'PER_EQUIPMENT') {
        for (const unit of coveredUnits) {
          for (let i = 1; i <= count; i++) {
            const scheduledDate = new Date(start.getTime() + i * intervalDays * 24 * 60 * 60 * 1000);
            const visitNumber = await getNextVisitNumber(businessId);

            const visit = await AmcServiceVisit.create({
              businessId,
              visitNumber,
              contractId: contract._id,
              acEquipmentId: unit.acEquipmentId,
              serviceType: ent.serviceType,
              scheduledDate,
              status: 'SCHEDULED',
              active: true,
            });

            createdVisits.push(visit);
          }
        }
      } else {
        // PER_CONTRACT scope (e.g. general inspection)
        for (let i = 1; i <= count; i++) {
          const scheduledDate = new Date(start.getTime() + i * intervalDays * 24 * 60 * 60 * 1000);
          const visitNumber = await getNextVisitNumber(businessId);

          const visit = await AmcServiceVisit.create({
            businessId,
            visitNumber,
            contractId: contract._id,
            acEquipmentId: coveredUnits[0].acEquipmentId,
            serviceType: ent.serviceType,
            scheduledDate,
            status: 'SCHEDULED',
            active: true,
          });

          createdVisits.push(visit);
        }
      }
    }

    contract.visitsGenerated = true;
    await contract.save();

    res.status(201).json({
      success: true,
      data: createdVisits,
      message: `Generated ${createdVisits.length} scheduled routine service visits based on plan entitlements`,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Creates an ad-hoc or emergency breakdown service visit ticket for an active AMC contract
 */
export async function createServiceVisit(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const {
      contractId,
      acEquipmentId,
      serviceType = 'BREAKDOWN_REPAIR',
      scheduledDate = new Date(),
      technicianId,
      complaintDescription,
      priority = 'NORMAL',
    } = req.body;

    if (!contractId) {
      return next(new AppError('Contract ID is required', 400, 'CONTRACT_ID_REQUIRED'));
    }

    const contract = await AmcContract.findOne({ _id: contractId, businessId, active: true })
      .populate('customerId')
      .populate('coveredUnits.acEquipmentId');
    if (!contract) {
      return next(new AppError('Contract not found', 404, 'CONTRACT_NOT_FOUND'));
    }

    if (contract.status !== 'ACTIVE') {
      return next(
        new AppError(
          `Contract #${contract.contractNumber} is currently ${contract.status}. Only ACTIVE contracts can receive service visits.`,
          400,
          'CONTRACT_NOT_ACTIVE'
        )
      );
    }

    // Determine equipment: use provided acEquipmentId or fallback to first covered unit
    let targetEquipmentId = acEquipmentId;
    if (!targetEquipmentId && contract.coveredUnits.length > 0) {
      targetEquipmentId = contract.coveredUnits[0].acEquipmentId;
    }
    if (!targetEquipmentId) {
      return next(new AppError('Please select a covered AC unit for this visit', 400, 'EQUIPMENT_REQUIRED'));
    }

    // Validate technician belongs to active business
    let techObjectId: Types.ObjectId | null = null;
    let initialStatus: 'ASSIGNED' | 'SCHEDULED' = 'SCHEDULED';
    if (technicianId) {
      const resolvedTech = await resolveBusinessTechnician(businessId, String(technicianId));
      techObjectId = resolvedTech.id;
      initialStatus = 'ASSIGNED';
    }

    // Check breakdown entitlement quota if this is a breakdown visit
    let isBillableExtra = false;
    if (serviceType === 'BREAKDOWN_REPAIR') {
      const breakdownEntitlement = contract.planSnapshot.entitlements.find(
        (e: any) => e.serviceType === 'BREAKDOWN_REPAIR'
      );
      const allowedBreakdowns = breakdownEntitlement?.quantity || 0;
      const usedBreakdowns = await AmcServiceVisit.countDocuments({
        contractId: contract._id,
        serviceType: 'BREAKDOWN_REPAIR',
        status: { $in: ['COMPLETED', 'IN_PROGRESS', 'ASSIGNED', 'SCHEDULED'] },
        active: true,
      });

      if (usedBreakdowns >= allowedBreakdowns) {
        isBillableExtra = true;
      }
    }

    const visitNumber = await getNextVisitNumber(businessId);
    const visit = await AmcServiceVisit.create({
      businessId,
      visitNumber,
      contractId: contract._id,
      acEquipmentId: targetEquipmentId,
      serviceType,
      scheduledDate: new Date(scheduledDate),
      technicianId: techObjectId,
      status: initialStatus,
      isBillableExtra,
      complaintDescription: complaintDescription ? complaintDescription.trim() : null,
      priority: priority || 'NORMAL',
      active: true,
    });

    const populatedVisit = await AmcServiceVisit.findById(visit._id)
      .populate({
        path: 'contractId',
        select: 'contractNumber contractType startDate endDate customerId',
        populate: { path: 'customerId', select: 'name contact address' },
      })
      .populate('acEquipmentId', 'brand tonnage modelNumber serialNumber installationLocation');

    const hydratedVisit = await hydrateVisitTechnicians(businessId, populatedVisit);

    res.status(201).json({
      success: true,
      data: hydratedVisit,
      message: `Service visit #${visitNumber} created successfully`,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Updates status of a service visit (e.g. CANCELLED, RESCHEDULED)
 */
export async function updateVisitStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;
    const { status, scheduledDate, notes } = req.body;

    const visit = await AmcServiceVisit.findOne({ _id: id, businessId, active: true });
    if (!visit) {
      return next(new AppError('Service visit ticket not found', 404, 'VISIT_NOT_FOUND'));
    }

    if (status) {
      if (!['SCHEDULED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'RESCHEDULED'].includes(status)) {
        return next(new AppError('Invalid visit status', 400, 'INVALID_STATUS'));
      }
      visit.status = status;
    }

    if (scheduledDate) {
      visit.scheduledDate = new Date(scheduledDate);
    }

    if (notes) {
      visit.customerRemarks = notes;
    }

    await visit.save();

    const populated = await AmcServiceVisit.findById(visit._id)
      .populate('acEquipmentId', 'brand tonnage modelNumber serialNumber installationLocation')
      .populate({
        path: 'contractId',
        select: 'contractNumber contractType customerId',
        populate: { path: 'customerId', select: 'name companyName phone contact' },
      });

    const hydratedVisit = await hydrateVisitTechnicians(businessId, populated || visit);

    res.status(200).json({
      success: true,
      data: hydratedVisit,
      message: `Visit #${visit.visitNumber} status updated to ${visit.status}`,
    });
  } catch (error) {
    next(error);
  }
}

export async function assignTechnician(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;
    const { technicianId, scheduledDate } = req.body;

    const visit = await AmcServiceVisit.findOne({ _id: id, businessId, active: true });
    if (!visit) {
      return next(new AppError('Service visit ticket not found', 404, 'VISIT_NOT_FOUND'));
    }

    if (technicianId) {
      const resolvedTech = await resolveBusinessTechnician(businessId, String(technicianId));
      visit.technicianId = resolvedTech.id;
      visit.status = 'ASSIGNED';
    }

    if (scheduledDate) {
      visit.scheduledDate = new Date(scheduledDate);
    }

    await visit.save();

    const populated = await AmcServiceVisit.findById(visit._id)
      .populate('acEquipmentId');

    const hydratedVisit = await hydrateVisitTechnicians(businessId, populated);

    res.status(200).json({
      success: true,
      data: hydratedVisit,
      message: 'Technician assigned successfully',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Job-Card Completion: Admin enters technician findings, pressures, checklist, and spares used.
 * Runs AmcCoverageEngine to calculate charges, and creates InventoryTransactions for stock deduction.
 */
export async function completeVisitJobCard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;
    const validated = completeJobCardSchema.parse(req.body);

    const visit = await AmcServiceVisit.findOne({ _id: id, businessId, active: true });
    if (!visit) {
      return next(new AppError('Service visit ticket not found', 404, 'VISIT_NOT_FOUND'));
    }

    const contract = await AmcContract.findOne({ _id: visit.contractId, businessId });
    if (!contract) {
      return next(new AppError('Associated AMC contract not found', 404, 'CONTRACT_NOT_FOUND'));
    }

    let hasUncoveredWork = false;
    let totalUncoveredCharge = 0;
    const processedSpares: any[] = [];

    // 1. Process Spares Used
    for (const spareInput of validated.sparesUsed) {
      const product = await Product.findOne({ _id: spareInput.productId, businessId, active: true });
      if (!product) {
        return next(new AppError(`Product ${spareInput.productId} not found in inventory`, 404, 'PRODUCT_NOT_FOUND'));
      }

      const unitSellingPrice = spareInput.unitPrice !== undefined ? spareInput.unitPrice : product.defaultPriceMinor / 100;

      // Evaluate coverage via coverage engine
      const coverage = await AmcCoverageEngine.evaluatePartCoverage(
        contract,
        spareInput.productId,
        spareInput.quantity,
        unitSellingPrice
      );

      // Create Inventory Transaction to deduct stock
      const inventoryTx = await InventoryTransaction.create({
        businessId,
        productId: product._id,
        quantity: -Math.abs(spareInput.quantity), // Negative for consumption
        transactionType: 'AMC_SERVICE_USAGE',
        referenceType: 'AMC_SERVICE_VISIT',
        referenceId: visit._id,
        contractId: contract._id,
        unitCostPrice: null,
        unitSellingPrice: coverage.customerCharge > 0 ? unitSellingPrice : 0,
        notes: `Consumed in Visit #${visit.visitNumber} (${coverage.reason})`,
      });

      if (!coverage.isCovered || coverage.customerCharge > 0) {
        hasUncoveredWork = true;
        totalUncoveredCharge += coverage.customerCharge;
      }

      processedSpares.push({
        productId: product._id,
        quantity: spareInput.quantity,
        isCoveredByAmc: coverage.isCovered,
        unitPrice: unitSellingPrice,
        customerCharge: coverage.customerCharge,
        inventoryTransactionId: inventoryTx._id,
        notes: coverage.reason,
      });
    }

    // 2. Process Gas Refilling if applicable
    let gasCovered = false;
    let gasCustomerCharge = 0;

    if (validated.gasRefilledKg && validated.gasRefilledKg > 0) {
      const refrigerant = validated.refrigerantType || 'R32';
      const defaultGasPricePerKg = 1200; // standard market rate per kg

      const gasCoverage = await AmcCoverageEngine.evaluateGasCoverage(
        contract,
        refrigerant,
        validated.gasRefilledKg,
        validated.isPipingDamageLeak,
        defaultGasPricePerKg
      );

      gasCovered = gasCoverage.isCovered;
      gasCustomerCharge = gasCoverage.customerCharge;

      if (!gasCovered || gasCustomerCharge > 0) {
        hasUncoveredWork = true;
        totalUncoveredCharge += gasCustomerCharge;
      }

      // Log gas consumption transaction
      // (If a gas product exists in product table, can link it; otherwise transaction logged with notes)
      await InventoryTransaction.create({
        businessId,
        productId: processedSpares[0]?.productId || contract._id as any, // Link to primary product or general ref
        quantity: -Math.abs(validated.gasRefilledKg),
        transactionType: 'AMC_GAS_CONSUMPTION',
        referenceType: 'AMC_SERVICE_VISIT',
        referenceId: visit._id,
        contractId: contract._id,
        unitSellingPrice: gasCustomerCharge,
        notes: `Gas top-up ${validated.gasRefilledKg}kg (${gasCoverage.reason})`,
      });
    }

    // 3. Update Visit Record
    visit.status = 'COMPLETED';
    visit.actualServiceDate = validated.actualServiceDate ? new Date(validated.actualServiceDate) : new Date();
    visit.workPerformed = validated.workPerformed;
    visit.technicianNotes = validated.technicianNotes || null;
    visit.customerRemarks = validated.customerRemarks || null;
    if (validated.checklist) {
      visit.checklist = {
        ...visit.checklist,
        ...validated.checklist,
      };
    }
    visit.sparesUsed = processedSpares;
    visit.gasRefilledKg = validated.gasRefilledKg || null;
    visit.refrigerantType = validated.refrigerantType || null;
    visit.gasCoveredByAmc = gasCovered;
    visit.gasCustomerCharge = gasCustomerCharge;

    visit.additionalWorkRequest = {
      hasUncoveredWork,
      description: hasUncoveredWork
        ? `Extra chargeable parts / gas consumed totaling ₹${totalUncoveredCharge}`
        : null,
      estimatedAmount: totalUncoveredCharge,
      customerApproved: null,
      quotationId: null,
      invoiceId: null,
    };

    await visit.save();

    const populated = await AmcServiceVisit.findById(visit._id)
      .populate('acEquipmentId')
      .populate('sparesUsed.productId', 'name uom');

    const hydratedVisit = await hydrateVisitTechnicians(businessId, populated);

    res.status(200).json({
      success: true,
      data: hydratedVisit,
      message: 'Job-card completed and stock usage recorded successfully',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Generates a Supplementary Quotation / Estimate for non-covered parts/repairs identified during a visit (Issue 7)
 */
export async function createSupplementaryQuotationFromVisit(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;

    const visit = await AmcServiceVisit.findOne({ _id: id, businessId, active: true })
      .populate('contractId')
      .populate('sparesUsed.productId');

    if (!visit) {
      return next(new AppError('Service visit ticket not found', 404, 'VISIT_NOT_FOUND'));
    }

    const contract: any = visit.contractId;
    const customerId = contract.customerId;

    // Collect all chargeable items from visit
    const quotationItems: any[] = [];

    visit.sparesUsed.forEach((spare: any) => {
      if (!spare.isCoveredByAmc && spare.customerCharge > 0) {
        quotationItems.push({
          serialNumber: quotationItems.length + 1,
          description: `Replacement: ${spare.productId?.name || 'Spare Part'} (Visit #${visit.visitNumber})`,
          quantity: spare.quantity,
          unitPrice: spare.unitPrice,
          amount: spare.customerCharge,
        });
      }
    });

    if (!visit.gasCoveredByAmc && visit.gasCustomerCharge > 0) {
      quotationItems.push({
        serialNumber: quotationItems.length + 1,
        description: `Refrigerant Gas Top-Up (${visit.refrigerantType || 'R32'}) - ${visit.gasRefilledKg} kg`,
        quantity: visit.gasRefilledKg || 1,
        unitPrice: Math.round(visit.gasCustomerCharge / (visit.gasRefilledKg || 1)),
        amount: visit.gasCustomerCharge,
      });
    }

    if (quotationItems.length === 0) {
      return next(new AppError('No chargeable items exist on this service visit', 400, 'NO_CHARGEABLE_ITEMS'));
    }

    // Auto sequence next quotation number
    const seq = await InvoiceSequence.findOneAndUpdate(
      { businessId, key: 'AMC_QUOTATION' },
      { $inc: { nextNumber: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const prefix = seq.prefix || '2526';
    const quotationNumber = `${prefix}${seq.nextNumber}`;

    const subtotal = quotationItems.reduce((acc, it) => acc + it.amount, 0);

    const quotation = await AmcQuotation.create({
      businessId,
      customerId,
      quotationNumber,
      quotationType: 'STANDARD',
      quotationDate: new Date(),
      validUntil: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
      paymentTerms: 'Immediate on completion',
      items: quotationItems,
      subtotal,
      discount: 0,
      taxAmount: 0,
      grandTotal: subtotal,
      status: 'SENT',
      notes: `Supplementary estimate for non-covered repair work identified in Visit #${visit.visitNumber}`,
      active: true,
    });

    // Link quotation to visit
    visit.additionalWorkRequest.quotationId = quotation._id;
    await visit.save();

    res.status(201).json({
      success: true,
      data: quotation,
      message: `Supplementary estimate #${quotationNumber} created for customer approval`,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Authoritative visit entitlement breakdown query for a contract (Issue 4 & Issue 10)
 */
export async function getVisitEntitlementSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { contractId } = req.params;

    const contract = await AmcContract.findOne({ _id: contractId, businessId, active: true });
    if (!contract) {
      return next(new AppError('Contract not found', 404, 'CONTRACT_NOT_FOUND'));
    }

    const completedVisits = await AmcServiceVisit.find({
      contractId,
      businessId,
      status: 'COMPLETED',
      active: true,
    });

    const entitlements = contract.planSnapshot.entitlements || [];
    const numUnits = contract.coveredUnits?.length || 1;

    const summary = entitlements.map((ent) => {
      const targetQuota = ent.entitlementScope === 'PER_EQUIPMENT' ? ent.quantity * numUnits : ent.quantity;
      const completedCount = completedVisits.filter((v) => v.serviceType === ent.serviceType).length;
      const remainingCount = Math.max(0, targetQuota - completedCount);

      return {
        serviceType: ent.serviceType,
        scheduling: ent.scheduling,
        entitlementScope: ent.entitlementScope,
        targetQuota,
        completedCount,
        remainingCount,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        contractNumber: contract.contractNumber,
        totalCoveredUnits: numUnits,
        entitlements: summary,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function listTechnicians(req: Request, res: Response, next: NextFunction) {
  try {
    const businessId = (req as any).businessId;
    const [profiles, members] = await Promise.all([
      AmcTechnician.find({ businessId }).sort({ name: 1 }).lean(),
      BusinessMember.find({ businessId })
        .populate('userId', 'name email phone')
        .lean(),
    ]);

    const linkedUserIds = new Set(
      (profiles as any[])
        .map((p) => (p.userId ? String(p.userId) : null))
        .filter((id): id is string => Boolean(id))
    );

    const technicians: any[] = [];

    for (const p of profiles as any[]) {
      technicians.push({
        _id: p._id,
        name: p.name,
        email: p.email,
        phone: p.phone,
        specialization: p.specialization || null,
        active: p.active !== false,
        role: 'STAFF',
        hasLoginAccess: Boolean(p.userId),
        inviteStatus: p.inviteStatus || 'NONE',
        source: 'TECHNICIAN_PROFILE',
      });
    }

    for (const m of members as any[]) {
      if (!m.userId?._id) continue;
      if (linkedUserIds.has(String(m.userId._id))) continue;
      const meta = m.technicianProfile || {};
      technicians.push({
        _id: m.userId._id,
        name: meta.displayName || m.userId.name,
        email: meta.email !== undefined && meta.email !== null ? meta.email : m.userId.email,
        phone: meta.phone !== undefined && meta.phone !== null ? meta.phone : m.userId.phone,
        specialization: meta.specialization || null,
        active: m.status === 'ACTIVE',
        role: m.role,
        hasLoginAccess: true,
        inviteStatus: 'ACCEPTED',
        source: 'BUSINESS_MEMBER',
      });
    }

    if (technicians.length === 0 && (req as any).user) {
      technicians.push({
        _id: (req as any).user._id,
        name: (req as any).user.name,
        email: (req as any).user.email,
        phone: (req as any).user.phone,
        specialization: null,
        active: true,
        role: 'OWNER',
        hasLoginAccess: true,
        inviteStatus: 'ACCEPTED',
        source: 'BUSINESS_MEMBER',
      });
    }

    res.status(200).json({
      success: true,
      data: technicians,
    });
  } catch (error) {
    next(error);
  }
}

export async function createTechnician(req: Request, res: Response, next: NextFunction) {
  try {
    const businessId = (req as any).businessId;
    const { name, email, phone, specialization, role } = req.body;

    if (role !== undefined && String(role).toUpperCase() !== 'STAFF') {
      return next(
        new AppError(
          'Privileged role assignment via technician endpoints is forbidden.',
          403,
          'ROLE_ESCALATION_FORBIDDEN'
        )
      );
    }

    if (!name || typeof name !== 'string' || !name.trim()) {
      return next(new AppError('Technician name is required', 400, 'INVALID_NAME'));
    }

    // Store strictly as a business-owned operational technician profile.
    // Never create global User credentials, never assign default passwords, and never auto-grant BusinessMember access.
    const cleanEmail =
      typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
    const cleanPhone =
      typeof phone === 'string' && phone.trim() ? phone.trim() : null;
    const cleanSpec =
      typeof specialization === 'string' && specialization.trim() ? specialization.trim() : null;

    const technician = await AmcTechnician.create({
      businessId,
      name: name.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      specialization: cleanSpec,
      active: true,
      userId: null,
      inviteStatus: 'NONE',
    });

    if ((req as any).user?._id) {
      await recordAuditLogSafely({
        businessId: String(businessId),
        actorId: String((req as any).user._id),
        action: 'AMC_TECHNICIAN_CREATED',
        entity: 'AMC',
        entityId: technician._id,
        previousState: null,
        newState: { name: technician.name, active: true },
      });
    }

    res.status(201).json({
      success: true,
      data: {
        _id: technician._id,
        name: technician.name,
        email: technician.email,
        phone: technician.phone,
        specialization: technician.specialization,
        active: technician.active,
        role: 'STAFF',
        hasLoginAccess: false,
        inviteStatus: technician.inviteStatus,
        source: 'TECHNICIAN_PROFILE',
      },
      message: 'Technician added to business directory successfully',
    });
  } catch (error) {
    next(error);
  }
}

export async function updateTechnician(req: Request, res: Response, next: NextFunction) {
  try {
    const businessId = (req as any).businessId;
    const { id } = req.params;
    const { name, email, phone, specialization, active, role } = req.body;

    if (role !== undefined) {
      return next(
        new AppError(
          'Role changes are forbidden on technician endpoints.',
          403,
          'ROLE_ESCALATION_FORBIDDEN'
        )
      );
    }

    if (!Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid technician identifier', 400, 'INVALID_TECHNICIAN_ID'));
    }

    const techProfile = await AmcTechnician.findOne({ _id: id, businessId });
    if (techProfile) {
      if (typeof name === 'string' && name.trim()) techProfile.name = name.trim();
      if (phone !== undefined) techProfile.phone = phone && String(phone).trim() ? String(phone).trim() : null;
      if (email !== undefined) techProfile.email = email && String(email).trim() ? String(email).trim().toLowerCase() : null;
      if (specialization !== undefined) {
        techProfile.specialization = specialization && String(specialization).trim() ? String(specialization).trim() : null;
      }
      if (active !== undefined) techProfile.active = Boolean(active);
      await techProfile.save();

      if ((req as any).user?._id) {
        await recordAuditLogSafely({
          businessId: String(businessId),
          actorId: String((req as any).user._id),
          action: 'AMC_TECHNICIAN_UPDATED',
          entity: 'AMC',
          entityId: techProfile._id,
          previousState: null,
          newState: { name: techProfile.name, active: techProfile.active },
        });
      }

      res.status(200).json({
        success: true,
        data: {
          _id: techProfile._id,
          name: techProfile.name,
          email: techProfile.email,
          phone: techProfile.phone,
          specialization: techProfile.specialization,
          role: 'STAFF',
          active: techProfile.active,
          hasLoginAccess: Boolean(techProfile.userId),
          inviteStatus: techProfile.inviteStatus,
          source: 'TECHNICIAN_PROFILE',
        },
        message: 'Technician details updated successfully',
      });
      return;
    }

    // Legacy BusinessMember technician: update ONLY business-scoped metadata on BusinessMember.
    // Never mutate global User name, email, or phone records.
    const member = await BusinessMember.findOne({ businessId, userId: id }).populate(
      'userId',
      'name email phone'
    );
    if (!member || !member.userId) {
      return next(new AppError('Technician not found in this business', 404, 'MEMBER_NOT_FOUND'));
    }

    const existingMeta = (member as any).technicianProfile || {};
    (member as any).technicianProfile = {
      displayName: typeof name === 'string' && name.trim() ? name.trim() : existingMeta.displayName ?? null,
      phone: phone !== undefined ? (phone && String(phone).trim() ? String(phone).trim() : null) : existingMeta.phone ?? null,
      email: email !== undefined ? (email && String(email).trim() ? String(email).trim().toLowerCase() : null) : existingMeta.email ?? null,
      specialization:
        specialization !== undefined
          ? (specialization && String(specialization).trim() ? String(specialization).trim() : null)
          : existingMeta.specialization ?? null,
    };

    if (active !== undefined) {
      if (member.role === 'OWNER' && !active) {
        return next(new AppError('Cannot deactivate the business owner profile.', 400, 'CANNOT_DEACTIVATE_OWNER'));
      }
      member.status = active ? 'ACTIVE' : 'SUSPENDED';
    }
    await member.save();

    const userObj: any = member.userId;
    const meta = (member as any).technicianProfile || {};

    res.status(200).json({
      success: true,
      data: {
        _id: userObj._id,
        name: meta.displayName || userObj.name,
        email: meta.email !== undefined && meta.email !== null ? meta.email : userObj.email,
        phone: meta.phone !== undefined && meta.phone !== null ? meta.phone : userObj.phone,
        specialization: meta.specialization || null,
        role: member.role,
        active: member.status === 'ACTIVE',
        hasLoginAccess: true,
        inviteStatus: 'ACCEPTED',
        source: 'BUSINESS_MEMBER',
      },
      message: 'Technician business profile updated successfully',
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteTechnician(req: Request, res: Response, next: NextFunction) {
  try {
    const businessId = (req as any).businessId;
    const { id } = req.params;

    if (!Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid technician identifier', 400, 'INVALID_TECHNICIAN_ID'));
    }

    const techProfile = await AmcTechnician.findOne({ _id: id, businessId });
    const member = techProfile ? null : await BusinessMember.findOne({ businessId, userId: id });

    if (!techProfile && !member) {
      return next(new AppError('Technician not found in this business', 404, 'MEMBER_NOT_FOUND'));
    }

    if (member && member.role === 'OWNER') {
      return next(new AppError('Cannot remove the business owner profile.', 400, 'CANNOT_REMOVE_OWNER'));
    }

    // Check if technician has active visits
    const pendingVisits = await AmcServiceVisit.countDocuments({
      businessId,
      technicianId: id,
      status: { $in: ['SCHEDULED', 'ASSIGNED', 'IN_PROGRESS'] },
      active: true,
    });

    if (pendingVisits > 0) {
      return next(
        new AppError(
          `Cannot delete technician because they have ${pendingVisits} active/scheduled visit(s) assigned. Please reassign those visits first.`,
          400,
          'TECHNICIAN_HAS_PENDING_VISITS'
        )
      );
    }

    if (techProfile) {
      techProfile.active = false;
      techProfile.inviteTokenHash = null;
      techProfile.inviteExpiresAt = null;
      await techProfile.save();
    } else if (member) {
      member.status = 'SUSPENDED';
      await member.save();
    }

    if ((req as any).user?._id) {
      await recordAuditLogSafely({
        businessId: String(businessId),
        actorId: String((req as any).user._id),
        action: 'AMC_TECHNICIAN_REMOVED',
        entity: 'AMC',
        entityId: techProfile?._id || id,
        previousState: { active: true },
        newState: { active: false },
      });
    }

    res.status(200).json({
      success: true,
      message: 'Technician removed from business staff',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Explicitly invites an operational technician to create or link their own login account (OWNER/ADMIN only).
 */
export async function inviteTechnicianAccess(req: Request, res: Response, next: NextFunction) {
  try {
    const businessId = (req as any).businessId;
    const { id } = req.params;
    const { email } = req.body || {};

    if (!Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid technician identifier', 400, 'INVALID_TECHNICIAN_ID'));
    }

    const technician = await AmcTechnician.findOne({ _id: id, businessId, active: true });
    if (!technician) {
      return next(new AppError('Technician profile not found in this business', 404, 'TECHNICIAN_NOT_FOUND'));
    }

    if (technician.userId) {
      return next(new AppError('This technician already has linked login access', 409, 'ALREADY_HAS_LOGIN_ACCESS'));
    }

    const inviteEmail =
      typeof email === 'string' && email.trim()
        ? email.trim().toLowerCase()
        : technician.email;

    if (!inviteEmail || !z.string().email().safeParse(inviteEmail).success) {
      return next(new AppError('A valid email address is required to send an invitation', 400, 'VALID_EMAIL_REQUIRED'));
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours

    technician.email = inviteEmail;
    technician.inviteStatus = 'INVITED';
    technician.inviteTokenHash = tokenHash;
    technician.inviteExpiresAt = expiresAt;
    technician.invitedBy = (req as any).user?._id || null;
    await technician.save();

    const business = await Business.findById(businessId).select('displayName name').lean();
    const businessName = (business as any)?.displayName || (business as any)?.name || 'Jay Ramji Enterprise';
    const inviteUrl = `${env.FRONTEND_URL.replace(/\/$/, '')}/accept-invitation?token=${rawToken}`;

    emailService
      .sendTechnicianInviteEmail(inviteEmail, inviteUrl, technician.name, businessName)
      .catch((err) => {
        console.warn('⚠️ [AMC] Background technician invitation email failed:', err?.message);
      });

    res.status(200).json({
      success: true,
      data: {
        technicianId: technician._id,
        email: inviteEmail,
        inviteStatus: technician.inviteStatus,
        expiresAt,
      },
      message: 'Secure login invitation sent to technician email',
    });
  } catch (error) {
    next(error);
  }
}
