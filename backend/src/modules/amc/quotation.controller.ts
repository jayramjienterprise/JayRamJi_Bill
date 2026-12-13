import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AmcQuotation } from '../../database/models/AmcQuotation';
import { Customer } from '../../database/models/Customer';
import { Business } from '../../database/models/Business';
import { Asset } from '../../database/models/Asset';
import { Invoice } from '../../database/models/Invoice';
import { InvoiceSequence } from '../../database/models/InvoiceSequence';
import { DocumentGenerationService } from '../../services/DocumentGenerationService';
import { InvoiceCalculationService } from '../../services/InvoiceCalculationService';
import { AmcQuotationRenderData } from '../../services/AmcRenderService';
import { AppError } from '../../middleware/errorHandler';
import {
  assertValidObjectId,
  buildLiteralSearchRegex,
  parsePaginationParams,
  parseStringQueryParam,
} from '../../utils/querySecurity';

const quotationItemSchema = z.object({
  serialNumber: z.number().default(1),
  description: z.string().min(1, 'Description is required'),
  period: z.string().nullable().optional(),
  quantity: z.number().min(0).default(1),
  unitPrice: z.number().min(0, 'Price must be non-negative'),
  amount: z.number().min(0, 'Amount must be non-negative'),
});

const createQuotationSchema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  quotationNumber: z.string().optional(),
  quotationDate: z.string().optional(),
  validUntil: z.string().optional(),
  paymentTerms: z.string().default('10 Days from the Invoice date'),
  quotationType: z.enum(['COMPREHENSIVE', 'NON_COMPREHENSIVE', 'RATE_CARD', 'PERIODIC_CONTRACT', 'STANDARD', 'GENERAL']).default('NON_COMPREHENSIVE'),
  items: z.array(quotationItemSchema).min(1, 'At least one line item is required'),
  discount: z.number().min(0).default(0),
  taxRateBps: z.number().min(0).default(0),
  termsAndConditions: z.array(z.string()).optional(),
  notes: z.string().nullable().optional(),
  status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED']).optional(),
});

const updateQuotationSchema = createQuotationSchema.partial();

export async function listQuotations(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { customerId, status, quotationType, search } = req.query;
    const pagination = parsePaginationParams(req.query as Record<string, unknown>, {
      defaultLimit: 200,
      maxLimit: 200,
    });

    const query: any = { businessId, active: true };

    if (customerId !== undefined && customerId !== '') {
      query.customerId = assertValidObjectId(customerId, 'customerId');
    }

    const parsedStatus = parseStringQueryParam(status, 'status', [
      'ALL',
      'DRAFT',
      'SENT',
      'ACCEPTED',
      'REJECTED',
      'CONVERTED_TO_CONTRACT',
      'CONVERTED_TO_INVOICE',
    ]);
    if (parsedStatus && parsedStatus !== 'ALL') {
      query.status = parsedStatus;
    }

    const parsedType = parseStringQueryParam(quotationType, 'quotationType', [
      'ALL',
      'COMPREHENSIVE',
      'NON_COMPREHENSIVE',
      'RATE_CARD',
      'PERIODIC_CONTRACT',
      'STANDARD',
      'GENERAL',
    ]);
    if (parsedType && parsedType !== 'ALL') {
      query.quotationType = parsedType;
    }

    const searchRegex = buildLiteralSearchRegex(search);
    if (searchRegex) {
      query.$or = [{ quotationNumber: searchRegex }, { notes: searchRegex }];
    }

    const quotations = await AmcQuotation.find(query)
      .populate('customerId', 'name contact address taxProfile')
      .populate('convertedContractId', 'contractNumber status')
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit);

    res.status(200).json({
      success: true,
      data: quotations,
    });
  } catch (error) {
    next(error);
  }
}

export async function getQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const id = assertValidObjectId(req.params.id, 'quotationId');

    const quotation = await AmcQuotation.findOne({ _id: id, businessId, active: true })
      .populate('customerId', 'name contact address taxProfile')
      .populate('convertedContractId', 'contractNumber status');

    if (!quotation) {
      return next(new AppError('Quotation not found', 404, 'QUOTATION_NOT_FOUND'));
    }

    res.status(200).json({
      success: true,
      data: quotation,
    });
  } catch (error) {
    next(error);
  }
}

export async function createQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const validated = createQuotationSchema.parse(req.body);

    const customer = await Customer.findOne({ _id: validated.customerId, businessId, active: true });
    if (!customer) {
      return next(new AppError('Customer not found', 404, 'CUSTOMER_NOT_FOUND'));
    }

    // Auto-generate quotation number if not supplied
    let quotationNumber = validated.quotationNumber?.trim();
    if (!quotationNumber) {
      const seq = await InvoiceSequence.findOneAndUpdate(
        { businessId, key: 'AMC_QUOTATION' },
        { $inc: { nextNumber: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
      // Generate standard sequence e.g. 252611
      const prefix = seq.prefix || '2526';
      quotationNumber = `${prefix}${seq.nextNumber}`;
    }

    // Calculate totals
    const calculatedItems = validated.items.map((it, idx) => ({
      ...it,
      serialNumber: it.serialNumber || idx + 1,
      amount: it.amount !== undefined ? it.amount : it.quantity * it.unitPrice,
    }));

    const subtotal = calculatedItems.reduce((acc, it) => acc + it.amount, 0);
    const discount = validated.discount || 0;
    const taxable = Math.max(0, subtotal - discount);
    const taxAmount = (taxable * (validated.taxRateBps || 0)) / 10000;
    const grandTotal = Math.round((taxable + taxAmount) * 100) / 100;

    const formattedTerms = Array.isArray(validated.termsAndConditions)
      ? validated.termsAndConditions.map((t: string) => (t || '').toUpperCase().trim()).filter(Boolean)
      : undefined;
    const formattedPaymentTerms = validated.paymentTerms ? validated.paymentTerms.toUpperCase().trim() : undefined;

    const quotation = await AmcQuotation.create({
      ...validated,
      items: calculatedItems,
      quotationNumber,
      subtotal,
      discount,
      taxAmount,
      grandTotal,
      businessId,
      termsAndConditions: formattedTerms || validated.termsAndConditions,
      paymentTerms: formattedPaymentTerms || validated.paymentTerms,
      quotationDate: validated.quotationDate ? new Date(validated.quotationDate) : new Date(),
      validUntil: validated.validUntil
        ? new Date(validated.validUntil)
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      status: validated.status || 'DRAFT',
      active: true,
    });

    const populated = await AmcQuotation.findById(quotation._id)
      .populate('customerId', 'name contact address taxProfile');

    res.status(201).json({
      success: true,
      data: populated,
      message: 'AMC Quotation created successfully',
    });
  } catch (error) {
    next(error);
  }
}

export async function updateQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;
    const validated = updateQuotationSchema.parse(req.body);

    const quotation = await AmcQuotation.findOne({ _id: id, businessId, active: true });
    if (!quotation) {
      return next(new AppError('Quotation not found', 404, 'QUOTATION_NOT_FOUND'));
    }

    if (quotation.status !== 'DRAFT') {
      return next(
        new AppError(
          'Only draft quotations can be edited. Finalized or active contract quotations are locked.',
          400,
          'ONLY_DRAFTS_CAN_BE_EDITED'
        )
      );
    }

    let items = quotation.items;
    if (validated.items) {
      items = validated.items.map((it, idx) => ({
        ...it,
        serialNumber: it.serialNumber || idx + 1,
        amount: it.amount !== undefined ? it.amount : it.quantity * it.unitPrice,
      }));
    }

    const subtotal = items.reduce((acc, it) => acc + it.amount, 0);
    const discount = validated.discount !== undefined ? validated.discount : quotation.discount;
    const taxRateBps = validated.taxRateBps !== undefined ? validated.taxRateBps : quotation.taxRateBps;
    const taxable = Math.max(0, subtotal - discount);
    const taxAmount = (taxable * taxRateBps) / 10000;
    const grandTotal = Math.round((taxable + taxAmount) * 100) / 100;

    const updatePayload: any = {
      ...validated,
      items,
      subtotal,
      discount,
      taxAmount,
      grandTotal,
    };

    if (Array.isArray(validated.termsAndConditions)) {
      updatePayload.termsAndConditions = validated.termsAndConditions.map((t: string) => (t || '').toUpperCase().trim()).filter(Boolean);
    }
    if (validated.paymentTerms) {
      updatePayload.paymentTerms = validated.paymentTerms.toUpperCase().trim();
    }

    if (validated.quotationDate) {
      updatePayload.quotationDate = new Date(validated.quotationDate);
    }
    if (validated.validUntil) {
      updatePayload.validUntil = new Date(validated.validUntil);
    }

    const updated = await AmcQuotation.findOneAndUpdate(
      { _id: id, businessId, active: true },
      updatePayload,
      { new: true }
    ).populate('customerId', 'name contact address taxProfile');

    res.status(200).json({
      success: true,
      data: updated,
      message: 'AMC Quotation updated successfully',
    });
  } catch (error) {
    next(error);
  }
}

export async function updateQuotationStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;
    const { status } = req.body;

    if (!['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED'].includes(status)) {
      return next(new AppError('Invalid status transition', 400, 'INVALID_STATUS'));
    }

    const quotation = await AmcQuotation.findOne({ _id: id, businessId, active: true });
    if (!quotation) {
      return next(new AppError('Quotation not found', 404, 'QUOTATION_NOT_FOUND'));
    }

    quotation.status = status;
    await quotation.save();

    res.status(200).json({
      success: true,
      data: quotation,
      message: `Quotation status updated to ${status}`,
    });
  } catch (error) {
    next(error);
  }
}

export async function generateQuotationPdf(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;

    const quotation = await AmcQuotation.findOne({ _id: id, businessId, active: true })
      .populate('customerId');

    if (!quotation) {
      return next(new AppError('Quotation not found', 404, 'QUOTATION_NOT_FOUND'));
    }

    const business = await Business.findById(businessId);
    if (!business) {
      return next(new AppError('Business profile not found', 404, 'BUSINESS_NOT_FOUND'));
    }

    const activeAssets = await Asset.find({ businessId, active: true });
    const logo = activeAssets.find((a) => a.type === 'LOGO');
    const stamp = activeAssets.find((a) => a.type === 'STAMP');
    const signature = activeAssets.find((a) => a.type === 'SIGNATURE');

    const customer: any = quotation.customerId;

    const isGeneral = quotation.quotationType === 'GENERAL' || quotation.quotationType === 'STANDARD';
    const isComp = quotation.quotationType === 'COMPREHENSIVE';
    const isNonComp = quotation.quotationType === 'NON_COMPREHENSIVE';

    const quotationTitle = isGeneral
      ? 'QUOTATION INQUIRY'
      : isComp
        ? 'AMC QUOTATION (COMPREHENSIVE)'
        : isNonComp
          ? 'AMC QUOTATION (NON-COMPREHENSIVE)'
          : 'QUOTATION INQUIRY';

    const renderData: AmcQuotationRenderData = {
      quotation: {
        id: quotation._id.toString(),
        quotationNumber: quotation.quotationNumber,
        quotationDate: quotation.quotationDate,
        validUntil: quotation.validUntil,
        paymentTerms: quotation.paymentTerms,
        quotationType: quotation.quotationType,
        title: quotationTitle,
        termsAndConditions: quotation.termsAndConditions,
      },
      business: {
        name: business.name,
        displayName: business.displayName || business.name,
        legalName: business.legalName,
        address: business.address as any,
        contact: business.contact,
        taxProfile: business.taxProfile,
      },
      customer: {
        name: customer?.name || 'Valued Customer',
        address: customer?.address,
        contact: customer?.contact,
        taxProfile: customer?.taxProfile,
      },
      items: quotation.items.map((it) => ({
        serialNumber: it.serialNumber,
        description: it.description,
        period: it.period,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        amount: it.amount,
      })),
      totals: {
        subtotal: quotation.subtotal,
        discount: quotation.discount,
        taxTotal: quotation.taxAmount,
        grandTotal: quotation.grandTotal,
      },
      assets: {
        logo: logo ? { secureUrl: logo.secureUrl } : null,
        stamp: stamp ? { secureUrl: stamp.secureUrl } : null,
        signature: signature ? { secureUrl: signature.secureUrl } : null,
      },
    };

    const { pdfBuffer } = await DocumentGenerationService.generateAmcQuotationBuffers(renderData);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="Quotation-${quotation.quotationNumber}.pdf"`
    );
    res.send(pdfBuffer);
  } catch (error) {
    next(error);
  }
}

/**
 * Delete Quotation (e.g. Draft or Rejected)
 */
export async function deleteQuotation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;

    const quotation = await AmcQuotation.findOne({ _id: id, businessId });
    if (!quotation) {
      return next(new AppError('Quotation not found', 404, 'QUOTATION_NOT_FOUND'));
    }

    if (quotation.status === 'CONVERTED_TO_CONTRACT' && quotation.convertedContractId) {
      return next(
        new AppError(
          'Cannot delete a quotation that has already been converted into an active AMC contract. Delete or cancel the contract instead.',
          400,
          'CANNOT_DELETE_CONVERTED_QUOTATION'
        )
      );
    }

    await AmcQuotation.deleteOne({ _id: id, businessId });

    res.status(200).json({
      success: true,
      message: `Quotation #${quotation.quotationNumber} deleted successfully.`,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Convert Simple / General (or any) Quotation to an official Invoice Draft
 */
export async function convertQuotationToInvoice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const businessId = req.businessId;
    const { id } = req.params;

    const quotation = await AmcQuotation.findOne({ _id: id, businessId, active: true });
    if (!quotation) {
      return next(new AppError('Quotation not found', 404, 'QUOTATION_NOT_FOUND'));
    }

    if (quotation.status === 'CONVERTED_TO_INVOICE' && quotation.convertedInvoiceId) {
      return next(new AppError('This quotation has already been converted to an invoice', 400, 'ALREADY_CONVERTED'));
    }

    // 1. Fetch Customer details
    const customer = await Customer.findOne({ _id: quotation.customerId, businessId, active: true });
    if (!customer) {
      return next(new AppError('Customer associated with this quotation not found or inactive', 404, 'CUSTOMER_NOT_FOUND'));
    }

    // 2. Fetch Business details
    const business = await Business.findById(businessId);
    if (!business) {
      return next(new AppError('Business context not found', 404, 'BUSINESS_NOT_FOUND'));
    }

    // 3. Prepare items for InvoiceCalculationService
    const taxMode = quotation.taxRateBps && quotation.taxRateBps > 0 ? 'EXCLUSIVE' : 'NONE';
    const defaultTaxRateBps = quotation.taxRateBps || 0;

    const inputItems = quotation.items.map((it) => ({
      productId: null,
      type: 'SERVICE' as const,
      description: it.description,
      uom: 'PCS',
      quantity: Number(it.quantity || 1),
      unitPriceMinor: Math.round(Number(it.unitPrice || 0) * 100),
      section: 'ITEM' as const,
    }));

    const calcResult = InvoiceCalculationService.calculate({
      items: inputItems,
      taxMode,
      defaultTaxRateBps,
      discount: {
        type: quotation.discount > 0 ? 'FIXED' : 'NONE',
        value: Math.round(Number(quotation.discount || 0) * 100),
      },
    });

    // 4. Freeze snapshots
    const customerSnapshot = {
      name: customer.name,
      phone: customer.contact?.phone || (customer as any).phone || null,
      email: customer.contact?.email || (customer as any).email || null,
      address: customer.address || null,
      taxProfile: customer.taxProfile || null,
    };

    const businessSnapshot = {
      name: business.name,
      displayName: business.displayName || business.name,
      address: business.address,
      phone: business.contact?.phone,
      email: business.contact?.email,
      gstin: business.taxProfile?.gstin,
      pan: business.taxProfile?.pan,
    };

    // 5. Create Draft Invoice
    const userId = req.user?._id || (req.user as any)?.id || (quotation as any).createdBy;
    const invoice = await Invoice.create({
      businessId,
      customerId: customer._id,
      invoiceNumber: null,
      invoiceDate: new Date(),
      status: 'DRAFT',
      currency: 'INR',
      customerSnapshot,
      businessSnapshot,
      assetSnapshot: {},
      taxMode,
      defaultTaxRateBps,
      discount: {
        type: quotation.discount > 0 ? 'FIXED' : 'NONE',
        value: Math.round(Number(quotation.discount || 0) * 100),
      },
      items: calcResult.items,
      totals: calcResult.totals,
      amountInWords: calcResult.amountInWords,
      paymentTerms: quotation.paymentTerms || '10 Days from the Invoice date',
      termsAndConditions: Array.isArray(quotation.termsAndConditions) ? quotation.termsAndConditions : [],
      notes: quotation.notes || `Generated from Quotation #${quotation.quotationNumber}`,
      paymentSummary: {
        paidAmountMinor: 0,
        dueAmountMinor: calcResult.totals.grandTotalMinor,
        status: 'UNPAID',
      },
      createdBy: userId,
    });

    // 6. Update Quotation status
    quotation.status = 'CONVERTED_TO_INVOICE';
    quotation.convertedInvoiceId = invoice._id as any;
    await quotation.save();

    res.status(201).json({
      success: true,
      data: invoice,
      message: `Quotation #${quotation.quotationNumber} successfully converted to Invoice Draft`,
    });
  } catch (error) {
    next(error);
  }
}
