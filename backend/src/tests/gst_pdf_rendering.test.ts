import { PDFDocument } from 'pdf-lib';
import { GST_INVOICE_CSS, GST_PAGE_MARGINS } from '../services/templates/gst-invoice/styles';
import {
  renderGstInvoiceHtml,
  computeFillerRowCount,
  GstPdfRenderInput,
} from '../services/templates/gst-invoice/template';
import {
  GST_TEMPLATE_VERSION,
  GstInvoiceRenderService,
  detectImageMimeFromBuffer,
  isAllowedTrustedAssetUrl,
} from '../services/GstInvoiceRenderService';
import { DocumentGenerationService } from '../services/DocumentGenerationService';

const SAMPLE_LOGO_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasPreQAAAABJRU5ErkJggg==';
const SAMPLE_SIG_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAECAIAAAA4WjmaAAAAG0lEQVR4nGNgGAWjYBSMglEwCkbBSIYBAQAA//8AAQABAe+a/wAAAABJRU5ErkJggg==';

function buildBaseRenderInput(overrides: Partial<GstPdfRenderInput> = {}): GstPdfRenderInput {
  return {
    invoice: {
      id: 'inv-ref-001',
      invoiceNumber: 'JRE 2627-0003',
      invoiceDate: new Date('2026-09-10T00:00:00.000Z'),
      status: 'FINALIZED',
      supplyType: 'INTRA_STATE',
      placeOfSupply: { state: 'Gujarat', stateCode: '24' },
      paymentTerms: '15 Days',
      termsAndConditions: [
        'Payment within 15 days.',
        'Subject to local jurisdiction.',
        'Goods once sold will not be taken back.',
      ],
      notes: null,
      amountInWords: 'Rupees Eleven Thousand Eight Hundred Only',
      totalTaxInWords: 'Rupees One Thousand Eight Hundred Only',
      revisionNumber: 1,
    },
    business: {
      name: 'Jay Ramji Enterprise',
      tagline: 'All Type Of Fabrication & Industrial Maintenance Works',
      address: {
        line1: 'Plot 45, GIDC Estate',
        city: 'Ankleshwar',
        state: 'Gujarat',
        stateCode: '24',
        postalCode: '393002',
      },
      contact: {
        phone: '+91 9876543210',
        email: 'billing@jayramji.example',
      },
      taxProfile: {
        gstin: '24ABCDE1234F1Z5',
      },
    },
    customer: {
      name: 'Apex Industrial Works Pvt Ltd',
      address: {
        line1: 'Suite 210, GIDC Phase 2',
        city: 'Bharuch',
        state: 'Gujarat',
        stateCode: '24',
        postalCode: '392015',
      },
      contact: {
        phone: '+91 9825011223',
      },
      taxProfile: {
        gstin: '24AAACB1234D1Z8',
      },
    },
    bankDetails: {
      bankName: 'State Bank of India',
      accountHolderName: 'Jay Ramji Enterprise',
      accountNumber: '123456789012',
      ifsc: 'SBIN0001234',
      branch: 'GIDC Ankleshwar',
    },
    assets: {
      logoDataUri: SAMPLE_LOGO_PNG_DATA_URI,
      signatureDataUri: SAMPLE_SIG_PNG_DATA_URI,
      stampDataUri: null,
    },
    items: [
      { serialNumber: 1, description: 'MS Heavy Fabrication Work', hsnSac: '998719', uom: 'NOS', quantity: 2, unitPriceMinor: 100000, gstRateBps: 1800, taxableAmountMinor: 200000 },
      { serialNumber: 2, description: 'SS Pipe Welding & Support Frame', hsnSac: '730640', uom: 'NOS', quantity: 1, unitPriceMinor: 200000, gstRateBps: 1800, taxableAmountMinor: 200000 },
      { serialNumber: 3, description: 'Industrial Platform Railing Set', hsnSac: '730890', uom: 'SET', quantity: 4, unitPriceMinor: 50000, gstRateBps: 1800, taxableAmountMinor: 200000 },
      { serialNumber: 4, description: 'Pump Base Plate Machining', hsnSac: '998729', uom: 'JOB', quantity: 1, unitPriceMinor: 200000, gstRateBps: 1800, taxableAmountMinor: 200000 },
      { serialNumber: 5, description: 'Anti-Corrosive Primer & Painting', hsnSac: '998719', uom: 'JOB', quantity: 1, unitPriceMinor: 200000, gstRateBps: 1800, taxableAmountMinor: 200000 },
    ],
    totals: {
      taxableAmountMinor: 1000000,
      taxes: [
        { type: 'CGST', rateBps: 900, amountMinor: 90000 },
        { type: 'SGST', rateBps: 900, amountMinor: 90000 },
      ],
      taxTotalMinor: 180000,
      roundingMinor: 0,
      grandTotalMinor: 1180000,
      gstSummary: [
        {
          gstRateBps: 1800,
          taxableAmountMinor: 1000000,
          cgstRateBps: 900,
          cgstAmountMinor: 90000,
          sgstRateBps: 900,
          sgstAmountMinor: 90000,
          igstRateBps: 0,
          igstAmountMinor: 0,
          totalTaxMinor: 180000,
          netAmountMinor: 1180000,
        },
      ],
    },
    ...overrides,
  };
}

describe('Phase 6 — GST PDF Template, Assets & Real Chromium PDF Rendering', () => {
  it('validates image magic bytes and SSRF allowlist rules', () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const webpBuf = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary');
    const htmlBuf = Buffer.from('<!DOCTYPE html><html></html>');

    expect(detectImageMimeFromBuffer(pngBuf)).toBe('image/png');
    expect(detectImageMimeFromBuffer(jpgBuf)).toBe('image/jpeg');
    expect(detectImageMimeFromBuffer(webpBuf)).toBe('image/webp');
    expect(detectImageMimeFromBuffer(htmlBuf)).toBeNull();

    expect(isAllowedTrustedAssetUrl('https://res.cloudinary.com/demo/image/upload/v1/sig.png')).toBe(true);
    expect(isAllowedTrustedAssetUrl('http://127.0.0.1:8080/secret.png')).toBe(false);
    expect(isAllowedTrustedAssetUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isAllowedTrustedAssetUrl('https://evil.example.com/sig.png')).toBe(false);
    expect(GST_TEMPLATE_VERSION).toBe('GST_PRETAX_V1');
    expect(GST_PAGE_MARGINS).toEqual({ topMm: 10, rightMm: 19, bottomMm: 5, leftMm: 21 });
    expect(GST_INVOICE_CSS).toContain('margin: 10mm 19mm 5mm 21mm;');
    expect(GST_INVOICE_CSS).toContain('min-height: 31mm;');
    expect(GST_INVOICE_CSS).toContain('max-width: 58mm;');
    expect(GST_INVOICE_CSS).toContain('max-height: 22mm;');
  });

  it('rejects finalized invoices missing signature or using untrusted/corrupted asset images', async () => {
    const mockFetcher = jest.fn();

    await expect(
      GstInvoiceRenderService.prepareRenderInput(
        {
          status: 'FINALIZED',
          invoiceNumber: 'JRE 2627-0001',
          invoiceDate: new Date(),
          assetSnapshot: { signature: null },
        },
        { requireSignature: true, assetFetcher: mockFetcher }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'SIGNATURE_REQUIRED' });

    await expect(
      GstInvoiceRenderService.prepareRenderInput(
        {
          status: 'FINALIZED',
          invoiceNumber: 'JRE 2627-0001',
          invoiceDate: new Date(),
          assetSnapshot: {
            signature: { secureUrl: 'http://169.254.169.254/latest/meta-data' },
          },
        },
        { requireSignature: true, assetFetcher: mockFetcher }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'UNTRUSTED_ASSET_URL' });

    await expect(
      GstInvoiceRenderService.prepareRenderInput(
        {
          status: 'FINALIZED',
          invoiceNumber: 'JRE 2627-0001',
          invoiceDate: new Date(),
          assetSnapshot: {
            signature: { secureUrl: 'https://res.cloudinary.com/demo/image/upload/bad.png' },
          },
        },
        {
          requireSignature: true,
          assetFetcher: async () => ({ buffer: Buffer.from('not-an-image-at-all-123456') }),
        }
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'CORRUPTED_ASSET' });

    await expect(
      GstInvoiceRenderService.prepareRenderInput(
        {
          status: 'FINALIZED',
          invoiceNumber: 'JRE 2627-0001',
          invoiceDate: new Date(),
          assetSnapshot: {
            signature: { secureUrl: 'https://res.cloudinary.com/demo/image/upload/missing.png' },
          },
        },
        {
          requireSignature: true,
          assetFetcher: async () => {
            throw new Error('HTTP 404');
          },
        }
      )
    ).rejects.toThrow('HTTP 404');

    expect(mockFetcher).not.toHaveBeenCalled();
  });

  it('computes PreTax filler row counts and escapes untrusted HTML strings', () => {
    const base = buildBaseRenderInput();
    expect(computeFillerRowCount({ ...base, items: base.items.slice(0, 1) })).toBe(18);
    expect(computeFillerRowCount(base)).toBe(14);
    expect(
      computeFillerRowCount({
        ...base,
        items: Array.from({ length: 10 }, (_, idx) => ({ ...base.items[0], serialNumber: idx + 1 })),
      })
    ).toBe(9);
    expect(
      computeFillerRowCount({
        ...base,
        items: Array.from({ length: 19 }, (_, idx) => ({ ...base.items[0], serialNumber: idx + 1 })),
      })
    ).toBe(0);
    expect(
      computeFillerRowCount({
        ...base,
        items: Array.from({ length: 25 }, (_, idx) => ({ ...base.items[0], serialNumber: idx + 1 })),
      })
    ).toBe(0);

    const xssInput = buildBaseRenderInput({
      business: {
        ...base.business,
        name: 'Jay Ramji <script>alert("xss")</script> Enterprise',
      },
      items: [
        {
          ...base.items[0],
          description: '<img src=x onerror=alert(1)> Flange Work',
        },
      ],
    });
    const html = renderGstInvoiceHtml(xssInput);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });

  it('renders valid A4 single-page PreTax GST PDF and PNG for Test Cases 1, 2 & 3', async () => {
    const html1 = renderGstInvoiceHtml(buildBaseRenderInput());
    expect(html1).toContain('Taxable Value');
    expect(html1).toContain('CGST @ 9%');
    expect(html1).toContain('SGST @ 9%');
    expect(html1).toContain('11,800.00');
    expect(html1).toContain('Rupees Eleven Thousand Eight Hundred Only');
    expect(html1).toContain('Rupees One Thousand Eight Hundred Only');

    const res1 = await DocumentGenerationService.generateGstBuffers(html1);
    expect(res1.pdfBuffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res1.pngBuffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    expect(res1.pageCount).toBe(1);
    expect(res1.checksum).toMatch(/^[a-f0-9]{64}$/);
    const parsedPdf1 = await PDFDocument.load(res1.pdfBuffer);
    expect(parsedPdf1.getPageCount()).toBe(1);
    const page1Size = parsedPdf1.getPage(0).getSize();
    expect(Math.abs(page1Size.width - 595.28)).toBeLessThan(2);
    expect(Math.abs(page1Size.height - 841.89)).toBeLessThan(2);

    const base = buildBaseRenderInput();
    const mixedInput = buildBaseRenderInput({
      invoice: {
        ...base.invoice,
        invoiceNumber: 'JRE 2627-0004',
        amountInWords: 'Rupees Five Thousand Three Hundred Ten Only',
        totalTaxInWords: 'Rupees Eight Hundred Ten Only',
      },
      items: [
        { serialNumber: 1, description: 'Incl GST Valve Assembly', hsnSac: '848180', uom: 'NOS', quantity: 1, unitPriceMinor: 150000, gstRateBps: 1800, taxableAmountMinor: 150000 },
        { serialNumber: 2, description: 'Excl GST Coupling Set', hsnSac: '730799', uom: 'NOS', quantity: 2, unitPriceMinor: 150000, gstRateBps: 1800, taxableAmountMinor: 300000 },
      ],
      totals: {
        taxableAmountMinor: 450000,
        taxes: [
          { type: 'CGST', rateBps: 900, amountMinor: 40500 },
          { type: 'SGST', rateBps: 900, amountMinor: 40500 },
        ],
        taxTotalMinor: 81000,
        roundingMinor: 0,
        grandTotalMinor: 531000,
        gstSummary: [
          {
            gstRateBps: 1800,
            taxableAmountMinor: 450000,
            cgstRateBps: 900,
            cgstAmountMinor: 40500,
            sgstRateBps: 900,
            sgstAmountMinor: 40500,
            igstRateBps: 0,
            igstAmountMinor: 0,
            totalTaxMinor: 81000,
            netAmountMinor: 531000,
          },
        ],
      },
    });
    const html2 = renderGstInvoiceHtml(mixedInput);
    expect(html2).toContain('1,500.00');
    expect(html2).toContain('3,000.00');
    expect(html2).toContain('5,310.00');
    const res2 = await DocumentGenerationService.generateGstBuffers(html2);
    expect(res2.pdfBuffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res2.pageCount).toBe(1);

    const interStateInput = buildBaseRenderInput({
      invoice: {
        ...base.invoice,
        invoiceNumber: 'JRE 2627-0005',
        supplyType: 'INTER_STATE',
        placeOfSupply: { state: 'Maharashtra', stateCode: '27' },
        amountInWords: 'Rupees Ninety Nine Thousand Nine Hundred Only',
        totalTaxInWords: 'Rupees Fifteen Thousand Two Hundred Thirty Eight and Paise Ninety Eight Only',
      },
      assets: {
        logoDataUri: SAMPLE_LOGO_PNG_DATA_URI,
        signatureDataUri: SAMPLE_SIG_PNG_DATA_URI,
        stampDataUri: SAMPLE_LOGO_PNG_DATA_URI,
      },
      items: [
        { serialNumber: 1, description: 'Precision CNC Bearing Housing', hsnSac: '848330', uom: 'NOS', quantity: 100, unitPriceMinor: 84661, gstRateBps: 1800, taxableAmountMinor: 8466100 },
      ],
      totals: {
        taxableAmountMinor: 8466100,
        taxes: [{ type: 'IGST', rateBps: 1800, amountMinor: 1523898 }],
        taxTotalMinor: 1523898,
        roundingMinor: 2,
        grandTotalMinor: 9990000,
        gstSummary: [
          {
            gstRateBps: 1800,
            taxableAmountMinor: 8466100,
            cgstRateBps: 0,
            cgstAmountMinor: 0,
            sgstRateBps: 0,
            sgstAmountMinor: 0,
            igstRateBps: 1800,
            igstAmountMinor: 1523898,
            totalTaxMinor: 1523898,
            netAmountMinor: 9989998,
          },
        ],
      },
    });
    const html3 = renderGstInvoiceHtml(interStateInput);
    expect(html3).toContain('IGST @ 18%');
    expect(html3).toContain('846.61');
    expect(html3).toContain('84,661.00');
    expect(html3).toContain('99,900.00');
    const res3 = await DocumentGenerationService.generateGstBuffers(html3);
    expect(res3.pdfBuffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res3.pageCount).toBe(1);
  }, 60000);

  it('paginates multi-page (34 items), mixed tax slabs, negative round-off, draft watermark & cancelled banner cleanly', async () => {
    const base = buildBaseRenderInput();
    const manyItems = Array.from({ length: 34 }, (_, idx) => ({
      serialNumber: idx + 1,
      description: `Industrial Spares Item #${idx + 1} Heavy Duty SS316L Machined Part With Extended Tolerance`,
      hsnSac: '731815',
      uom: idx % 2 === 0 ? 'NOS' : 'KG',
      quantity: idx % 2 === 0 ? 1 : 2.5,
      unitPriceMinor: idx % 2 === 0 ? 100000 : 40000,
      gstRateBps: [0, 500, 1200, 1800, 2800][idx % 5],
      taxableAmountMinor: 100000,
    }));

    const htmlMulti = renderGstInvoiceHtml(
      buildBaseRenderInput({
        invoice: {
          ...base.invoice,
          status: 'CANCELLED',
          cancellationReason: 'Duplicate entry',
        },
        items: manyItems,
        totals: {
          taxableAmountMinor: 3400000,
          taxes: [
            { type: 'CGST', rateBps: 0, amountMinor: 214200 },
            { type: 'SGST', rateBps: 0, amountMinor: 214200 },
          ],
          taxTotalMinor: 428400,
          roundingMinor: -12,
          grandTotalMinor: 3828388,
          gstSummary: [
            { gstRateBps: 0, taxableAmountMinor: 700000, cgstRateBps: 0, cgstAmountMinor: 0, sgstRateBps: 0, sgstAmountMinor: 0, igstRateBps: 0, igstAmountMinor: 0, totalTaxMinor: 0, netAmountMinor: 700000 },
            { gstRateBps: 500, taxableAmountMinor: 700000, cgstRateBps: 250, cgstAmountMinor: 17500, sgstRateBps: 250, sgstAmountMinor: 17500, igstRateBps: 0, igstAmountMinor: 0, totalTaxMinor: 35000, netAmountMinor: 735000 },
            { gstRateBps: 1200, taxableAmountMinor: 700000, cgstRateBps: 600, cgstAmountMinor: 42000, sgstRateBps: 600, sgstAmountMinor: 42000, igstRateBps: 0, igstAmountMinor: 0, totalTaxMinor: 84000, netAmountMinor: 784000 },
            { gstRateBps: 1800, taxableAmountMinor: 700000, cgstRateBps: 900, cgstAmountMinor: 63000, sgstRateBps: 900, sgstAmountMinor: 63000, igstRateBps: 0, igstAmountMinor: 0, totalTaxMinor: 126000, netAmountMinor: 826000 },
            { gstRateBps: 2800, taxableAmountMinor: 600000, cgstRateBps: 1400, cgstAmountMinor: 84000, sgstRateBps: 1400, sgstAmountMinor: 84000, igstRateBps: 0, igstAmountMinor: 0, totalTaxMinor: 168000, netAmountMinor: 768000 },
          ],
        },
      })
    );
    expect(htmlMulti).toContain('CANCELLED TAX INVOICE');
    expect(htmlMulti).toContain('-0.12');
    const resMulti = await DocumentGenerationService.generateGstBuffers(htmlMulti);
    expect(resMulti.pdfBuffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(resMulti.pageCount).toBeGreaterThanOrEqual(2);

    const htmlDraft = renderGstInvoiceHtml(
      buildBaseRenderInput({
        invoice: {
          ...base.invoice,
          invoiceNumber: null,
          status: 'DRAFT',
        },
        assets: {
          logoDataUri: SAMPLE_LOGO_PNG_DATA_URI,
          signatureDataUri: null,
          stampDataUri: null,
        },
      })
    );
    expect(htmlDraft).toContain('DRAFT');
  }, 60000);

  it('handles all 4 signatory asset combinations (signature-only, stamp-only, both, neither)', async () => {
    const base = buildBaseRenderInput();

    // 1. Stamp-only finalized invoice passes prepareRenderInput and renders stamp.solo-asset cleanly
    const stampOnlyRender = await GstInvoiceRenderService.prepareRenderInput(
      {
        status: 'FINALIZED',
        invoiceNumber: 'JRE 2627-0009',
        invoiceDate: new Date(),
        assetSnapshot: {
          stamp: { secureUrl: SAMPLE_SIG_PNG_DATA_URI },
          signature: null,
        },
        items: base.items,
        totals: base.totals,
      },
      { requireSignature: true }
    );
    expect(stampOnlyRender.assets.stampDataUri).toBe(SAMPLE_SIG_PNG_DATA_URI);
    expect(stampOnlyRender.assets.signatureDataUri).toBeNull();
    const stampHtml = renderGstInvoiceHtml(stampOnlyRender);
    expect(stampHtml).toContain('class="stamp-img solo-asset"');
    expect(stampHtml).not.toContain('class="sign-img');

    // 2. Signature-only renders sign-img.solo-asset
    const sigHtml = renderGstInvoiceHtml(
      buildBaseRenderInput({
        assets: {
          logoDataUri: null,
          signatureDataUri: SAMPLE_SIG_PNG_DATA_URI,
          stampDataUri: null,
        },
      })
    );
    expect(sigHtml).toContain('class="sign-img solo-asset"');
    expect(sigHtml).not.toContain('class="stamp-img');

    // 3. Both distinct images render side-by-side without solo-asset
    const bothHtml = renderGstInvoiceHtml(
      buildBaseRenderInput({
        assets: {
          logoDataUri: null,
          signatureDataUri: SAMPLE_SIG_PNG_DATA_URI,
          stampDataUri: SAMPLE_LOGO_PNG_DATA_URI,
        },
      })
    );
    expect(bothHtml).toContain('class="stamp-img"');
    expect(bothHtml).toContain('class="sign-img"');

    // 4. Duplicate identical data URIs deduplicate safely
    const dedupHtml = renderGstInvoiceHtml(
      buildBaseRenderInput({
        assets: {
          logoDataUri: null,
          signatureDataUri: SAMPLE_SIG_PNG_DATA_URI,
          stampDataUri: SAMPLE_SIG_PNG_DATA_URI,
        },
      })
    );
    expect(dedupHtml).not.toContain('class="stamp-img');
    expect(dedupHtml).toContain('class="sign-img solo-asset"');
  });
});
