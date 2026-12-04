import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Mock DocumentGenerationService to bypass Puppeteer ESM loading issues in Jest
jest.mock('../services/DocumentGenerationService', () => ({
  DocumentGenerationService: {
    generateDocuments: jest.fn().mockResolvedValue({
      snapshot: {
        publicId: 'businesses/test/invoices/test/original',
        secureUrl: 'https://res.cloudinary.com/test-cloud/image/upload/v1/original.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        secureUrl: 'https://res.cloudinary.com/test-cloud/raw/upload/v1/invoice.pdf',
      },
    }),
    generateBuffers: jest.fn().mockResolvedValue({
      pngBuffer: Buffer.from('mock-png'),
      pdfBuffer: Buffer.from('mock-pdf'),
    }),
  },
}));

import app from '../app';
import { DocumentGenerationService } from '../services/DocumentGenerationService';
import { env } from '../config/env';
import { User } from '../database/models/User';
import { Business } from '../database/models/Business';
import { BusinessMember } from '../database/models/BusinessMember';
import { Customer } from '../database/models/Customer';
import { Product } from '../database/models/Product';
import { Invoice } from '../database/models/Invoice';
import { InvoiceSequence } from '../database/models/InvoiceSequence';
import { InvoiceRevision } from '../database/models/InvoiceRevision';
import { AuditLog } from '../database/models/AuditLog';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/jayramji_bill_customer_edit_test';

describe('Finalized Invoice Customer Snapshot Sync on Edit', () => {
  let token: string;
  let user: any;
  let business: any;
  let customer: any;
  let product: any;

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_MONGO_URI;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await mongoose.connect(TEST_MONGO_URI);
  });

  afterAll(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } catch (_) {}
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    (DocumentGenerationService.generateDocuments as jest.Mock).mockResolvedValue({
      snapshot: {
        publicId: 'businesses/test/invoices/test/original',
        secureUrl: 'https://res.cloudinary.com/test-cloud/image/upload/v1/original.png',
        width: 794,
        height: 1123,
      },
      pdf: {
        secureUrl: 'https://res.cloudinary.com/test-cloud/raw/upload/v1/invoice.pdf',
      },
    });
    (DocumentGenerationService.generateBuffers as jest.Mock).mockResolvedValue({
      pngBuffer: Buffer.from('mock-png'),
      pdfBuffer: Buffer.from('mock-pdf'),
    });
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      BusinessMember.deleteMany({}),
      Customer.deleteMany({}),
      Product.deleteMany({}),
      Invoice.deleteMany({}),
      InvoiceSequence.deleteMany({}),
      InvoiceRevision.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);

    user = await User.create({
      name: 'Test Owner',
      email: 'owner@jayramji.test',
      passwordHash: 'hashedpassword',
      status: 'ACTIVE',
    });

    business = await Business.create({
      name: 'Jay Ramji Enterprise',
      legalName: 'Jay Ramji Enterprise',
      displayName: 'Jay Ramji Enterprise',
      address: { line1: 'Plot 12', city: 'Mundra', state: 'Gujarat', postalCode: '370421', country: 'India' },
      contact: { phone: '9876543210', email: 'biz@jayramji.test' },
      timezone: 'Asia/Kolkata',
      invoiceSettings: {
        invoiceTitle: 'TAX INVOICE',
        prefix: 'JRE',
        defaultCurrency: 'INR',
        defaultTaxMode: 'NONE',
        defaultTaxRateBps: 0,
        numberingMode: 'SEQUENTIAL',
      },
      status: 'ACTIVE',
    });

    await BusinessMember.create({
      businessId: business._id,
      userId: user._id,
      role: 'OWNER',
      status: 'ACTIVE',
    });

    token = jwt.sign({ userId: user._id, email: user.email }, env.JWT_SECRET);

    customer = await Customer.create({
      businessId: business._id,
      name: 'LCC ENGINEERING PVT LTD',
      active: true,
    });

    product = await Product.create({
      businessId: business._id,
      type: 'SERVICE',
      name: 'AC SERVICE',
      uom: 'JOB',
      defaultPriceMinor: 160000,
      taxable: true,
      active: true,
    });
  });

  it('updates customerSnapshot and downloaded PDF data when editing a finalized invoice with the same customerId after customer details were updated', async () => {
    // 1. Create and finalize invoice with initial minimal customer snapshot
    const createRes = await request(app)
      .post('/api/invoices')
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        invoiceDate: '2026-12-04',
        customerId: customer._id.toString(),
        items: [
          {
            productId: product._id.toString(),
            type: 'SERVICE',
            description: 'AC SERVICE',
            uom: 'JOB',
            quantity: 1,
            unitPriceMinor: 160000,
          },
        ],
        taxMode: 'EXCLUSIVE',
        defaultTaxRateBps: 1800,
      });

    expect(createRes.status).toBe(201);
    const invoiceId = createRes.body.data.invoice._id;

    const finalizeRes = await request(app)
      .post(`/api/invoices/${invoiceId}/finalize`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({});

    expect(finalizeRes.status).toBe(200);

    // 2. Update the customer record with full SOLD TO details
    const customerUpdateRes = await request(app)
      .patch(`/api/customers/${customer._id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        name: 'LCC ENGINEERING PVT LTD (ADANI POWER MUNDRA SITE)',
        contact: { phone: '9998169000', email: 'lcc@example.com' },
        address: {
          line1: '2ND FLOOR LCC CORPORATE HOUSE',
          city: 'AHMEDABAD',
          state: 'GUJARAT',
          postalCode: '380054',
          country: 'India',
        },
        taxProfile: { gstin: '24AAFCL1234C1Z4', pan: 'AAFCL1234C' },
      });

    expect(customerUpdateRes.status).toBe(200);

    // Historical finalized invoice remains unchanged until edited
    const preEditRes = await request(app)
      .get(`/api/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(preEditRes.body.data.invoice.customerSnapshot.name).toBe('LCC ENGINEERING PVT LTD');
    expect(preEditRes.body.data.invoice.customerSnapshot.address?.line1).toBeNull();

    // 3. Edit the finalized invoice (keeping the same customerId) and Save Changes
    const patchRes = await request(app)
      .patch(`/api/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString())
      .send({
        customerId: customer._id.toString(),
        invoiceDate: '2026-12-04',
        items: [
          {
            productId: product._id.toString(),
            type: 'SERVICE',
            description: 'AC SERVICE',
            uom: 'JOB',
            quantity: 1,
            unitPriceMinor: 160000,
          },
        ],
        taxMode: 'EXCLUSIVE',
        defaultTaxRateBps: 1800,
      });

    expect(patchRes.status).toBe(200);
    const updatedInvoice = patchRes.body.data.invoice;
    expect(updatedInvoice.status).toBe('FINALIZED');
    expect(updatedInvoice.revisionNumber).toBe(2);
    expect(updatedInvoice.customerSnapshot.name).toBe('LCC ENGINEERING PVT LTD (ADANI POWER MUNDRA SITE)');
    expect(updatedInvoice.customerSnapshot.address.line1).toBe('2ND FLOOR LCC CORPORATE HOUSE');
    expect(updatedInvoice.customerSnapshot.address.city).toBe('AHMEDABAD');
    expect(updatedInvoice.customerSnapshot.address.postalCode).toBe('380054');
    expect(updatedInvoice.customerSnapshot.contact.phone).toBe('9998169000');
    expect(updatedInvoice.customerSnapshot.taxProfile.gstin).toBe('24AAFCL1234C1Z4');

    // Revision log records customer update
    const revRes = await request(app)
      .get(`/api/invoices/${invoiceId}/revisions`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.revisions[0].changes).toContain('Customer details updated');

    // 4. Download PDF and verify renderData receives complete updated customer details + no-store header
    const downloadRes = await request(app)
      .get(`/api/invoices/${invoiceId}/download?format=pdf`)
      .set('Authorization', `Bearer ${token}`)
      .set('x-business-id', business._id.toString());

    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['cache-control']).toContain('no-store');
    const generateBuffersMock = DocumentGenerationService.generateBuffers as jest.Mock;
    expect(generateBuffersMock).toHaveBeenCalled();
    const renderArg = generateBuffersMock.mock.calls[0][0];
    expect(renderArg.customer.name).toBe('LCC ENGINEERING PVT LTD (ADANI POWER MUNDRA SITE)');
    expect(renderArg.customer.address.line1).toBe('2ND FLOOR LCC CORPORATE HOUSE');
    expect(renderArg.customer.contact.phone).toBe('9998169000');
    expect(renderArg.customer.taxProfile.gstin).toBe('24AAFCL1234C1Z4');
  });
});
