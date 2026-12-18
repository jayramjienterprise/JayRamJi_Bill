import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';

import app from '../app';
import { env } from '../config/env';
import { Asset } from '../database/models/Asset';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Invoice } from '../database/models/Invoice';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { Product } from '../database/models/Product';
import { User } from '../database/models/User';
import { DocumentGenerationService } from '../services/DocumentGenerationService';
import { GstInvoiceRenderService } from '../services/GstInvoiceRenderService';
import { GstNumberingService } from '../services/GstNumberingService';
import { InvoiceRenderService } from '../services/InvoiceRenderService';
import { renderGstInvoiceHtml } from '../services/templates/gst-invoice/template';
import { formatQuantityValue, formatQuantityWithUnit } from '../utils/quantityFormat';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_qty_unit_test';

const SAMPLE_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAECAIAAAA4WjmaAAAAG0lEQVR4nGNgGAWjYBSMglEwCkbBSIYBAQAA//8AAQABAe+a/wAAAABJRU5ErkJggg==';

describe('Invoice Enhancement — Display Quantity with Unit (Normal & GST)', () => {
  let ownerUser: any;
  let ownerToken: string;
  let business: any;
  let customer: any;
  let productMtr: any;

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
    await Promise.all([
      Invoice.syncIndexes(),
      InvoiceRevision.syncIndexes(),
      InvoiceSequence.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } catch (_) {}
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      BusinessMember.deleteMany({}),
      Customer.deleteMany({}),
      Product.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
      InvoiceRevision.deleteMany({}),
      Asset.deleteMany({}),
    ]);

    ownerUser = await User.create({
      email: 'qtyunit-owner@jayramji.test',
      passwordHash: 'hashed',
      name: 'Qty Unit Owner',
      status: 'ACTIVE',
    });

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      address: { line1: 'Shop 4, Mundra', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24GMKPM3060C1ZB' },
      bankDetails: {
        bankName: 'SBI',
        accountHolderName: 'JAY RAMJI ENTERPRISE',
        accountNumber: '1122334455',
        ifsc: 'SBIN0001234',
        branch: 'MUNDRA',
      },
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        gstPrefix: 'JRE-2627',
        gstNumberPadding: 4,
        defaultCurrency: 'INR',
        defaultPaymentTerms: 'WITHIN 15 DAYS CLEAR PAYMENT',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
        numberingMode: 'SEQUENTIAL',
      },
      status: 'ACTIVE',
    });

    await BusinessMember.create({
      businessId: business._id,
      userId: ownerUser._id,
      role: 'OWNER',
      status: 'ACTIVE',
    });

    await Asset.create({
      businessId: business._id,
      type: 'STAMP',
      cloudinaryPublicId: 'businesses/test/stamp',
      secureUrl: SAMPLE_PNG_DATA_URI,
      active: true,
    });

    ownerToken = jwt.sign({ userId: ownerUser._id, email: ownerUser.email }, env.JWT_SECRET);

    await GstNumberingService.initializeSequence({
      businessId: business._id,
      prefix: 'JRE-2627',
      initialNextNumber: 1,
      padLength: 4,
    });

    customer = await Customer.create({
      businessId: business._id,
      name: 'Mundra Customer Pvt Ltd',
      address: { line1: 'Sector 2, Mundra', state: 'Gujarat', stateCode: '24', country: 'India' },
      taxProfile: { gstin: '24AAFCL9594C1ZB' },
      active: true,
    });

    productMtr = await Product.create({
      businessId: business._id,
      name: 'Copper Pipe 1/2 inch',
      type: 'PRODUCT',
      uom: 'Mtr',
      defaultPriceMinor: 15000,
      currency: 'INR',
      active: true,
    });
  });

  const authHeaders = () => ({
    Authorization: `Bearer ${ownerToken}`,
    'x-business-id': business._id.toString(),
  });

  it('formats quantities and units properly while stripping trailing decimal zeros and never inventing missing units', () => {
    expect(formatQuantityValue(20)).toBe('20');
    expect(formatQuantityValue(20.0)).toBe('20');
    expect(formatQuantityValue(2.5)).toBe('2.5');
    expect(formatQuantityValue(0.75)).toBe('0.75');

    expect(formatQuantityWithUnit(20, 'Mtr')).toBe('20 Mtr');
    expect(formatQuantityWithUnit(20.0, 'Mtr')).toBe('20 Mtr');
    expect(formatQuantityWithUnit(5, 'Nos')).toBe('5 Nos');
    expect(formatQuantityWithUnit(2, 'Pcs')).toBe('2 Pcs');
    expect(formatQuantityWithUnit(10, 'Kg')).toBe('10 Kg');
    expect(formatQuantityWithUnit(2.5, 'Kg')).toBe('2.5 Kg');
    expect(formatQuantityWithUnit(0.75, 'Mtr')).toBe('0.75 Mtr');
    expect(formatQuantityWithUnit(1, 'Set')).toBe('1 Set');
    expect(formatQuantityWithUnit(3, 'Hours')).toBe('3 Hours');
    expect(formatQuantityWithUnit(4, '  Sq.Ft  ')).toBe('4 Sq.Ft');

    expect(formatQuantityWithUnit(5, undefined)).toBe('5');
    expect(formatQuantityWithUnit(5, null)).toBe('5');
    expect(formatQuantityWithUnit(5, '')).toBe('5');
    expect(formatQuantityWithUnit(5, '   ')).toBe('5');
  });

  it('renders multiple units, fractional quantities, custom units, and historical items without unit in both Normal and GST HTML templates', async () => {
    const normalHtml = InvoiceRenderService.render({
      invoice: {
        id: 'n1',
        invoiceNumber: 'JRE-101',
        invoiceDate: new Date('2026-12-18'),
        amountInWords: 'Rupees Five Thousand Nine Hundred Only',
        paymentTerms: 'Within 15 days clear payment',
        notes: null,
      },
      business: {
        name: 'JAY RAMJI ENTERPRISE',
        legalName: null,
        address: { line1: 'Mundra', country: 'India' },
        contact: {},
        invoiceTitle: 'TAX INVOICE',
      },
      customer: { name: 'Customer A' },
      items: [
        { serialNumber: 1, description: 'Copper Pipe', uom: 'Mtr', quantity: 20.0, unitPrice: 150, amount: 3000, type: 'PRODUCT' },
        { serialNumber: 2, description: 'Refrigerant', uom: 'Kg', quantity: 2.5, unitPrice: 800, amount: 2000, type: 'PRODUCT' },
        { serialNumber: 3, description: 'Service Visit', uom: 'Hours', quantity: 3, unitPrice: 300, amount: 900, type: 'SERVICE' },
        { serialNumber: 4, description: 'Custom Banner', uom: 'Sq.Ft', quantity: 0.75, unitPrice: 0, amount: 0, type: 'PRODUCT' },
        { serialNumber: 5, description: 'Legacy Item No Unit', uom: null, quantity: 7, unitPrice: 0, amount: 0, type: 'PRODUCT' },
      ],
      totals: {
        subtotal: 5900,
        discount: 0,
        taxableAmount: 5900,
        taxes: [],
        taxTotal: 0,
        rounding: 0,
        grandTotal: 5900,
        currency: 'INR',
      },
      assets: {},
    });

    expect(normalHtml).toContain('>20 Mtr<');
    expect(normalHtml).toContain('>2.5 Kg<');
    expect(normalHtml).toContain('>3 Hours<');
    expect(normalHtml).toContain('>0.75 Sq.Ft<');
    expect(normalHtml).toContain('>7<');
    expect(normalHtml).not.toContain('7 undefined');
    expect(normalHtml).not.toContain('7 null');
    expect(normalHtml).not.toContain('7 Unit');
    expect(normalHtml).not.toContain('20.00 Mtr');

    const preparedHistoricalGst = await GstInvoiceRenderService.prepareRenderInput(
      {
        _id: new mongoose.Types.ObjectId(),
        invoiceNumber: 'JRE-2627-0001',
        invoiceDate: new Date('2026-12-18'),
        status: 'FINALIZED',
        supplyType: 'INTRA_STATE',
        amountInWords: 'Rupees Five Thousand Nine Hundred Only',
        businessSnapshot: { name: 'JAY RAMJI ENTERPRISE' },
        customerSnapshot: { name: 'Customer A' },
        assetSnapshot: { stamp: { secureUrl: SAMPLE_PNG_DATA_URI } },
        items: [
          { description: 'Copper Pipe', hsnSac: '7411', quantity: 20, uom: 'Mtr', unitPriceMinor: 15000, gstRateBps: 1800, taxableAmountMinor: 300000 },
          { description: 'Gas Cylinder', hsnSac: '2903', quantity: 2.5, uom: 'Kg', unitPriceMinor: 80000, gstRateBps: 1800, taxableAmountMinor: 200000 },
          { description: 'Custom Fabric', hsnSac: '5407', quantity: 0.75, uom: 'Roll', unitPriceMinor: 40000, gstRateBps: 1800, taxableAmountMinor: 30000 },
          { description: 'Historical Unset Unit Item', hsnSac: '8415', quantity: 5, unitPriceMinor: 0, gstRateBps: 1800, taxableAmountMinor: 0 },
        ],
        totals: {
          taxableAmountMinor: 530000,
          taxes: [],
          taxTotalMinor: 0,
          roundingMinor: 0,
          grandTotalMinor: 530000,
          gstSummary: [],
        },
      },
      { requireSignature: true }
    );

    expect(preparedHistoricalGst.items[3].uom).toBeNull();
    const gstHtml = renderGstInvoiceHtml(preparedHistoricalGst);
    expect(gstHtml).toContain('<th class="col-qty">Qty</th>');
    expect(gstHtml).toContain('<td class="col-qty">20 Mtr</td>');
    expect(gstHtml).toContain('<td class="col-qty">2.5 Kg</td>');
    expect(gstHtml).toContain('<td class="col-qty">0.75 Roll</td>');
    expect(gstHtml).toContain('<td class="col-qty">5</td>');
    expect(gstHtml).not.toContain('5 NOS');
    expect(gstHtml).not.toContain('5 undefined');
    expect(gstHtml).not.toContain('5 null');
  });

  it('preserves saved line-item unit against catalogue changes and updates Normal Invoice preview, PDF, edit, and public share consistently', async () => {
    jest.spyOn(DocumentGenerationService, 'generateDocuments').mockResolvedValue({
      snapshot: { publicId: 'mock/snap', secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/snap.png', width: 794, height: 1123 },
      pdf: { storageKey: 'mock/pdf', secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/inv.pdf' },
    } as any);
    let capturedPdfRenderData: any = null;
    jest.spyOn(DocumentGenerationService, 'generateBuffers').mockImplementation(async (renderData) => {
      capturedPdfRenderData = renderData;
      return {
        pngBuffer: Buffer.from('mock-normal-png'),
        pdfBuffer: Buffer.from('%PDF-1.4 mock normal'),
      };
    });

    const createRes = await request(app)
      .post('/api/invoices')
      .set(authHeaders())
      .send({
        customerId: customer._id.toString(),
        invoiceDate: '2026-12-18',
        customInvoiceNumber: 'JRE-QTY-001',
        taxMode: 'NONE',
        defaultTaxRateBps: 0,
        items: [
          { productId: productMtr._id.toString(), type: 'PRODUCT', description: 'Copper Pipe 1/2 inch', uom: 'Mtr', quantity: 20, unitPriceMinor: 15000, section: 'ITEM' },
          { productId: null, type: 'PRODUCT', description: 'Copper Coil', uom: 'Kg', quantity: 2.5, unitPriceMinor: 40000, section: 'PART' },
          { productId: null, type: 'SERVICE', description: 'Site Visit', uom: 'Hours', quantity: 3, unitPriceMinor: 50000, section: 'LABOUR' },
        ],
      });
    expect(createRes.status).toBe(201);
    const invoiceId = createRes.body.data.invoice._id || createRes.body.data.invoice.id;

    // Calculations must remain exact: 20*150 + 2.5*400 + 3*500 = 3000 + 1000 + 1500 = 5500 (550000 minor)
    expect(createRes.body.data.invoice.totals.grandTotalMinor).toBe(550000);

    // Edit draft quantity & unit: 20 Mtr -> 12.5 Roll
    const updateRes = await request(app)
      .patch(`/api/invoices/${invoiceId}`)
      .set(authHeaders())
      .send({
        items: [
          { productId: productMtr._id.toString(), type: 'PRODUCT', description: 'Copper Pipe 1/2 inch', uom: 'Roll', quantity: 12.5, unitPriceMinor: 15000, section: 'ITEM' },
          { productId: null, type: 'PRODUCT', description: 'Copper Coil', uom: 'Kg', quantity: 2.5, unitPriceMinor: 40000, section: 'PART' },
        ],
      });
    expect(updateRes.status).toBe(200);
    // Exact calculation: 12.5*150 + 2.5*400 = 1875 + 1000 = 2875 (287500 minor)
    expect(updateRes.body.data.invoice.totals.grandTotalMinor).toBe(287500);

    // Update catalogue product's UOM later — saved invoice must keep its saved "Roll" unit!
    await Product.updateOne({ _id: productMtr._id }, { $set: { uom: 'Box' } });

    const finalizeRes = await request(app)
      .post(`/api/invoices/${invoiceId}/finalize`)
      .set(authHeaders())
      .send({ customInvoiceNumber: 'JRE-QTY-001' });
    expect(finalizeRes.status).toBe(200);

    const previewRes = await request(app)
      .get(`/api/invoices/${invoiceId}/preview`)
      .set(authHeaders());
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.items[0].uom).toBe('Roll');
    expect(previewRes.body.data.items[1].uom).toBe('Kg');

    // Trigger PDF generation directly via download endpoint so capturedPdfRenderData populates
    const dlRes = await request(app)
      .get(`/api/invoices/${invoiceId}/download?format=pdf`)
      .set(authHeaders());
    expect(dlRes.status).toBe(200);
    expect(capturedPdfRenderData).not.toBeNull();
    const normalPdfHtml = InvoiceRenderService.render(capturedPdfRenderData);
    expect(normalPdfHtml).toContain('>12.5 Roll<');
    expect(normalPdfHtml).toContain('>2.5 Kg<');

    // Public share link returns saved units
    const shareRes = await request(app)
      .post(`/api/invoices/${invoiceId}/share`)
      .set(authHeaders())
      .send({});
    expect(shareRes.status).toBe(200);
    const token = shareRes.body.data.shareToken || shareRes.body.data.shareUrl.split('/share/')[1];
    const publicRes = await request(app).get(`/api/public/invoices/${token}`);
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.data.invoice.items[0].uom).toBe('Roll');
    expect(publicRes.body.data.invoice.items[1].uom).toBe('Kg');

    // Historical invoice missing uom on DB doc must NOT return invented 'Unit' on public endpoint
    await Invoice.updateOne(
      { _id: invoiceId },
      { $unset: { 'items.0.uom': '' } }
    );
    const historicalPublicRes = await request(app).get(`/api/public/invoices/${token}`);
    expect(historicalPublicRes.status).toBe(200);
    expect(historicalPublicRes.body.data.invoice.items[0].uom).toBeUndefined();
  });

  it('displays Qty + Unit consistently across GST Invoice draft/edit/finalized preview, revision edit, PDF HTML, and public sharing without changing GST math', async () => {
    let capturedGstHtml = '';
    jest.spyOn(DocumentGenerationService, 'generateGstBuffers').mockImplementation(async (html) => {
      capturedGstHtml = html;
      return {
        pngBuffer: Buffer.from('mock-gst-png'),
        pdfBuffer: Buffer.from('%PDF-1.4 mock gst'),
        checksum: 'mock-checksum-1',
        pageCount: 1,
      };
    });
    jest
      .spyOn(DocumentGenerationService, 'generateGstDocuments')
      .mockImplementation(async (_businessId, _invoiceId, _revisionNumber, html) => {
        capturedGstHtml = html;
      return {
        snapshot: {
          publicId: 'businesses/test/gst/snap',
          secureUrl: 'https://res.cloudinary.com/test/image/upload/v1/gst.png',
          width: 794,
          height: 1123,
        },
        pdf: {
          storageKey: 'businesses/test/gst/inv.pdf',
          secureUrl: 'https://res.cloudinary.com/test/raw/upload/v1/gst.pdf',
        },
        pdfBuffer: Buffer.from('%PDF-1.4 mock gst doc'),
        pngBuffer: Buffer.from('mock-gst-png'),
        checksum: 'mock-checksum-2',
        pageCount: 1,
      };
    });

    const draftRes = await request(app)
      .post('/api/gst-invoices')
      .set(authHeaders())
      .send({
        customerId: customer._id.toString(),
        invoiceDate: '2026-12-18',
        placeOfSupply: { state: 'Gujarat', stateCode: '24' },
        items: [
          {
            productId: productMtr._id.toString(),
            type: 'PRODUCT',
            description: 'Copper Pipe 1/2 inch',
            hsnSac: '7411',
            uom: 'Mtr',
            quantity: 20,
            enteredUnitPriceMinor: 15000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
          {
            type: 'PRODUCT',
            description: 'Gas Refill',
            hsnSac: '2903',
            uom: 'Kg',
            quantity: 2.5,
            enteredUnitPriceMinor: 80000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(draftRes.status).toBe(201);
    const gstId = draftRes.body.data.invoice.id || draftRes.body.data.invoice._id;
    // Taxable = 20*150 + 2.5*800 = 5000.00 (500000 minor), GST 18% = 900.00 (90000), Grand = 5900.00 (590000)
    expect(draftRes.body.data.invoice.totals.taxableAmountMinor).toBe(500000);
    expect(draftRes.body.data.invoice.totals.taxTotalMinor).toBe(90000);
    expect(draftRes.body.data.invoice.totals.grandTotalMinor).toBe(590000);

    // Finalize GST invoice
    const finRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/finalize`)
      .set(authHeaders())
      .send({});
    expect(finRes.status).toBe(200);

    // Change catalogue product UOM afterwards — finalized invoice must keep 'Mtr'
    await Product.updateOne({ _id: productMtr._id }, { $set: { uom: 'Nos' } });

    const previewRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/preview`)
      .set(authHeaders());
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.preview.items[0].uom).toBe('Mtr');
    expect(previewRes.body.data.preview.items[1].uom).toBe('Kg');

    // Request PDF download -> captures exact rendered HTML
    const pdfRes = await request(app)
      .get(`/api/gst-invoices/${gstId}/download?format=pdf`)
      .set(authHeaders());
    expect(pdfRes.status).toBe(200);
    expect(capturedGstHtml).toContain('<td class="col-qty">20 Mtr</td>');
    expect(capturedGstHtml).toContain('<td class="col-qty">2.5 Kg</td>');

    // Edit finalized invoice quantity & unit: 20 Mtr -> 10 Box
    const editFinRes = await request(app)
      .patch(`/api/gst-invoices/${gstId}`)
      .set(authHeaders())
      .send({
        revisionReason: 'Updated unit and qty',
        items: [
          {
            productId: productMtr._id.toString(),
            type: 'PRODUCT',
            description: 'Copper Pipe 1/2 inch',
            hsnSac: '7411',
            uom: 'Box',
            quantity: 10,
            enteredUnitPriceMinor: 15000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
          {
            type: 'PRODUCT',
            description: 'Gas Refill',
            hsnSac: '2903',
            uom: 'Kg',
            quantity: 2.5,
            enteredUnitPriceMinor: 80000,
            gstRateBps: 1800,
            priceIncludesGst: false,
          },
        ],
      });
    expect(editFinRes.status).toBe(200);
    // Recalculated totals: 10*150 + 2.5*800 = 3500.00 (350000), GST 18% = 630.00 (63000), Grand = 4130.00 (413000)
    expect(editFinRes.body.data.invoice.totals.grandTotalMinor).toBe(413000);

    // Public link reflects updated revision unit cleanly
    const shareRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/share`)
      .set(authHeaders())
      .send({});
    expect(shareRes.status).toBe(200);
    const token = shareRes.body.data.token || shareRes.body.data.shareToken || shareRes.body.data.shareUrl.split('/share/')[1];
    const publicRes = await request(app).get(`/api/public/invoices/${token}`);
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.data.invoice.preview.items[0].uom).toBe('Box');
    expect(publicRes.body.data.invoice.preview.items[0].quantity).toBe(10);

    capturedGstHtml = '';
    const updatedPdfRes = await request(app)
      .post(`/api/gst-invoices/${gstId}/documents/pdf/retry`)
      .set(authHeaders());
    expect(updatedPdfRes.status).toBe(200);
    expect(capturedGstHtml).toContain('<td class="col-qty">10 Box</td>');
    expect(capturedGstHtml).toContain('<td class="col-qty">2.5 Kg</td>');
  });
});
