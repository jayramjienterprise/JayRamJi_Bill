import fs from 'fs';
import crypto from 'crypto';
import { InvoiceRenderService, InvoiceRenderData } from './InvoiceRenderService';
import { AmcRenderService, AmcQuotationRenderData, AmcContractRenderData } from './AmcRenderService';
import { uploadBufferToCloudinary } from './cloudinary';
import { hardenPuppeteerPage, resolveRenderAssetsToDataUris } from './PdfSecurityHelper';
import { AppError } from '../middleware/errorHandler';
import { recordSecurityEvent } from './securityMonitor';

const GST_PDF_RENDER_TIMEOUT_MS = 25000;
const PDF_QUEUE_WAIT_TIMEOUT_MS = 12000;
const MAX_CONCURRENT_PDF_RENDERS = 1;
const MAX_PDF_QUEUE_SIZE = 15;

let activePdfRenderCount = 0;
const pendingPdfQueue: Array<{
  fn: () => Promise<any>;
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  enqueuedAt: number;
}> = [];

function drainPdfQueue() {
  while (activePdfRenderCount < MAX_CONCURRENT_PDF_RENDERS && pendingPdfQueue.length > 0) {
    const nextTask = pendingPdfQueue.shift()!;
    const waitedMs = Date.now() - nextTask.enqueuedAt;
    if (waitedMs > PDF_QUEUE_WAIT_TIMEOUT_MS) {
      nextTask.reject(
        new AppError('PDF rendering queue wait timeout exceeded. Please try again shortly.', 503, 'PDF_RENDERER_BUSY')
      );
      continue;
    }

    activePdfRenderCount += 1;
    Promise.resolve()
      .then(() => nextTask.fn())
      .then((res) => nextTask.resolve(res))
      .catch((err) => nextTask.reject(err))
      .finally(() => {
        activePdfRenderCount = Math.max(0, activePdfRenderCount - 1);
        drainPdfQueue();
      });
  }
}

function enqueueGstPdfTask<T>(fn: () => Promise<T>): Promise<T> {
  if (activePdfRenderCount >= MAX_CONCURRENT_PDF_RENDERS && pendingPdfQueue.length >= MAX_PDF_QUEUE_SIZE) {
    recordSecurityEvent({
      category: 'PDF',
      eventType: 'PDF_QUEUE_SATURATED',
      severity: 'HIGH',
      statusCode: 503,
      summary: `PDF queue saturated (${pendingPdfQueue.length}/${MAX_PDF_QUEUE_SIZE} queued)`,
    }).catch(() => {});
    return Promise.reject(
      new AppError(
        'PDF generation service is currently at capacity. Please retry shortly.',
        503,
        'PDF_RENDERER_BUSY'
      )
    );
  }

  return new Promise<T>((resolve, reject) => {
    pendingPdfQueue.push({ fn, resolve, reject, enqueuedAt: Date.now() });
    drainPdfQueue();
  });
}

let cachedPuppeteerModule: any = null;

async function launchChromiumBrowser() {
  let puppeteerModule: any = cachedPuppeteerModule;
  if (!puppeteerModule) {
    try {
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (
        specifier: string
      ) => Promise<typeof import('puppeteer')>;
      puppeteerModule = await dynamicImport('puppeteer');
    } catch (importErr: any) {
      const builtinModule =
        typeof (process as any).getBuiltinModule === 'function'
          ? (process as any).getBuiltinModule('module')
          : // eslint-disable-next-line @typescript-eslint/no-var-requires
            require('module');
      const nativeRequire = builtinModule.createRequire(__filename);
      try {
        puppeteerModule = nativeRequire('puppeteer');
      } catch (reqErr: any) {
        throw new Error(
          `Failed to load Puppeteer (import err: ${importErr?.message || importErr}; require err: ${reqErr?.message || reqErr})`
        );
      }
    }
    cachedPuppeteerModule = puppeteerModule;
  }
  const puppeteer = puppeteerModule.default || puppeteerModule;
  return puppeteer.launch(getBrowserLaunchOptions());
}

function getBrowserLaunchOptions() {
  const args = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-first-run',
    '--no-zygote',
  ];
  
  let executablePath: string | undefined = undefined;
  if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    if (fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
      executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    } else {
      console.warn(`⚠️ PUPPETEER_EXECUTABLE_PATH was set to '${process.env.PUPPETEER_EXECUTABLE_PATH}' but file does not exist. Falling back to default browser.`);
    }
  }

  return {
    headless: true,
    args,
    ...(executablePath ? { executablePath } : {}),
  };
}

export class DocumentGenerationService {
  public static getPdfQueueStats() {
    return {
      activeRenders: activePdfRenderCount,
      queuedRenders: pendingPdfQueue.length,
      maxConcurrent: MAX_CONCURRENT_PDF_RENDERS,
      maxQueued: MAX_PDF_QUEUE_SIZE,
    };
  }

  public static async acquireDistributedRenderLock(params: {
    lockKey: string;
    businessId: string;
    entityId: string;
    revisionNumber?: number;
    leaseMs?: number;
  }): Promise<{ acquired: boolean; ownerToken: string | null }> {
    const { acquireDistributedRenderLock } = await import('./pdfDistributedLock');
    return acquireDistributedRenderLock(params);
  }

  public static async verifyDistributedRenderLockOwnership(
    lockKey: string,
    ownerToken: string | null
  ): Promise<boolean> {
    const { verifyDistributedRenderLockOwnership } = await import('./pdfDistributedLock');
    return verifyDistributedRenderLockOwnership(lockKey, ownerToken);
  }

  public static async releaseDistributedRenderLock(
    lockKey: string,
    ownerToken: string | null
  ): Promise<void> {
    const { releaseDistributedRenderLock } = await import('./pdfDistributedLock');
    return releaseDistributedRenderLock(lockKey, ownerToken);
  }

  public static async generateDocuments(
    businessId: string,
    invoiceId: string,
    renderData: InvoiceRenderData
  ): Promise<{
    snapshot: { publicId: string; secureUrl: string; width: number; height: number };
    pdf: { secureUrl: string };
  }> {
    const safeAssets = await resolveRenderAssetsToDataUris(renderData.assets);
    const html = InvoiceRenderService.render({ ...renderData, assets: safeAssets });

    const { pngBuffer, pdfBuffer } = await enqueueGstPdfTask(async () => {
      let browser: any;
      try {
        browser = await launchChromiumBrowser();
        const page = await browser.newPage();
        page.setDefaultTimeout(GST_PDF_RENDER_TIMEOUT_MS);
        await hardenPuppeteerPage(page);
        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load', timeout: GST_PDF_RENDER_TIMEOUT_MS });

        // 1. Generate PNG snapshot
        const pngRawBuffer = await page.screenshot({
          type: 'png',
          fullPage: true,
        });

        // 2. Generate PDF
        const pdfRawBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' },
        });

        return {
          pngBuffer: Buffer.from(pngRawBuffer),
          pdfBuffer: Buffer.from(pdfRawBuffer),
        };
      } finally {
        if (browser) {
          try {
            await browser.close();
          } catch (_) {}
        }
      }
    });

    try {
      // 3. Upload to Cloudinary
      const folderPath = `businesses/${businessId}/invoices/${invoiceId}`;

      const pngUpload = await uploadBufferToCloudinary(pngBuffer, {
        folder: folderPath,
        public_id: 'original',
        resource_type: 'image',
        deliveryType: 'authenticated',
      });

      const pdfUpload = await uploadBufferToCloudinary(pdfBuffer, {
        folder: folderPath,
        public_id: 'invoice.pdf',
        resource_type: 'raw',
        deliveryType: 'authenticated',
      });

      return {
        snapshot: {
          publicId: pngUpload.public_id,
          secureUrl: pngUpload.secure_url,
          width: 794,
          height: 1123,
        },
        pdf: {
          secureUrl: pdfUpload.secure_url,
        },
      };
    } catch (error: any) {
      console.error('⚠️ Document generation error:', error.message);
      throw error;
    }
  }
  public static async generateBuffers(
    renderData: InvoiceRenderData
  ): Promise<{ pngBuffer: Buffer; pdfBuffer: Buffer }> {
    const safeAssets = await resolveRenderAssetsToDataUris(renderData.assets);
    const html = InvoiceRenderService.render({ ...renderData, assets: safeAssets });

    return enqueueGstPdfTask(async () => {
      let browser: any;
      try {
        browser = await launchChromiumBrowser();
        const page = await browser.newPage();
        page.setDefaultTimeout(GST_PDF_RENDER_TIMEOUT_MS);
        await hardenPuppeteerPage(page);
        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load', timeout: GST_PDF_RENDER_TIMEOUT_MS });

        const pngRawBuffer = await page.screenshot({
          type: 'png',
          fullPage: true,
        });
        const pngBuffer = Buffer.from(pngRawBuffer);

        const pdfRawBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' },
        });
        const pdfBuffer = Buffer.from(pdfRawBuffer);

        return { pngBuffer, pdfBuffer };
      } finally {
        if (browser) {
          try {
            await browser.close();
          } catch (_) {}
        }
      }
    });
  }

  public static async generateAmcQuotationBuffers(
    renderData: AmcQuotationRenderData
  ): Promise<{ pngBuffer: Buffer; pdfBuffer: Buffer }> {
    const safeAssets = await resolveRenderAssetsToDataUris(renderData.assets);
    const html = AmcRenderService.render({ ...renderData, assets: safeAssets });

    return enqueueGstPdfTask(async () => {
      let browser: any;
      try {
        browser = await launchChromiumBrowser();
        const page = await browser.newPage();
        page.setDefaultTimeout(GST_PDF_RENDER_TIMEOUT_MS);
        await hardenPuppeteerPage(page);
        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load', timeout: GST_PDF_RENDER_TIMEOUT_MS });

        const pngRawBuffer = await page.screenshot({
          type: 'png',
          fullPage: true,
        });
        const pngBuffer = Buffer.from(pngRawBuffer);

        const pdfRawBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' },
        });
        const pdfBuffer = Buffer.from(pdfRawBuffer);

        return { pngBuffer, pdfBuffer };
      } finally {
        if (browser) {
          try {
            await browser.close();
          } catch (_) {}
        }
      }
    });
  }

  public static async generateAmcContractBuffers(
    renderData: AmcContractRenderData
  ): Promise<{ pngBuffer: Buffer; pdfBuffer: Buffer }> {
    const safeAssets = await resolveRenderAssetsToDataUris(renderData.assets);
    const html = AmcRenderService.renderContract({ ...renderData, assets: safeAssets });

    return enqueueGstPdfTask(async () => {
      let browser: any;
      try {
        browser = await launchChromiumBrowser();
        const page = await browser.newPage();
        page.setDefaultTimeout(GST_PDF_RENDER_TIMEOUT_MS);
        await hardenPuppeteerPage(page);
        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load', timeout: GST_PDF_RENDER_TIMEOUT_MS });

        const pngRawBuffer = await page.screenshot({
          type: 'png',
          fullPage: true,
        });
        const pngBuffer = Buffer.from(pngRawBuffer);

        const pdfRawBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' },
        });
        const pdfBuffer = Buffer.from(pdfRawBuffer);

        return { pngBuffer, pdfBuffer };
      } finally {
        if (browser) {
          try {
            await browser.close();
          } catch (_) {}
        }
      }
    });
  }

  public static async generateAmcQuotationDocuments(
    businessId: string,
    quotationId: string,
    renderData: AmcQuotationRenderData
  ): Promise<{
    snapshot: { publicId: string; secureUrl: string; width: number; height: number };
    pdf: { secureUrl: string };
  }> {
    const { pngBuffer, pdfBuffer } = await this.generateAmcQuotationBuffers(renderData);

    const folderPath = `businesses/${businessId}/amc_quotations/${quotationId}`;

    const pngUpload = await uploadBufferToCloudinary(pngBuffer, {
      folder: folderPath,
      public_id: 'original',
      resource_type: 'image',
      deliveryType: 'authenticated',
    });

    const pdfUpload = await uploadBufferToCloudinary(pdfBuffer, {
      folder: folderPath,
      public_id: 'quotation.pdf',
      resource_type: 'raw',
      deliveryType: 'authenticated',
    });

    return {
      snapshot: {
        publicId: pngUpload.public_id,
        secureUrl: pngUpload.secure_url,
        width: 794,
        height: 1123,
      },
      pdf: {
        secureUrl: pdfUpload.secure_url,
      },
    };
  }

  /**
   * Generates deterministic A4 Portrait GST invoice PDF and Page-1 PNG preview via Chromium.
   * Waits for fonts and validates that all embedded images decoded cleanly before exporting.
   */
  public static async generateGstBuffers(html: string): Promise<{
    pdfBuffer: Buffer;
    pngBuffer: Buffer;
    checksum: string;
    pageCount: number;
  }> {
    return enqueueGstPdfTask(async () => {
      let browser: any;
      try {
        browser = await launchChromiumBrowser();
        const page = await browser.newPage();
        page.setDefaultTimeout(GST_PDF_RENDER_TIMEOUT_MS);
        await hardenPuppeteerPage(page);

        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load', timeout: GST_PDF_RENDER_TIMEOUT_MS });
        await page.emulateMediaType('print');

        await page.evaluate(async () => {
          if (document.fonts && document.fonts.ready) {
            await document.fonts.ready;
          }
          const imgs = Array.from(document.querySelectorAll('img'));
          for (const img of imgs) {
            if (!img.complete) {
              await new Promise<void>((resolve, reject) => {
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => reject(new Error(`Image failed to load: ${img.alt || 'asset'}`)), { once: true });
              });
            }
            if (img.naturalWidth === 0) {
              throw new Error(`Embedded image decoded with zero width: ${img.alt || 'asset'}`);
            }
          }
        });

        const pdfRawBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          preferCSSPageSize: true,
        });
        const pdfBuffer = Buffer.from(pdfRawBuffer);

        await page.emulateMediaType('screen');
        const pngRawBuffer = await page.screenshot({
          type: 'png',
          fullPage: true,
        });
        const pngBuffer = Buffer.from(pngRawBuffer);

        // Estimate PDF page count from /Type /Page object markers reliably
        const pageMatches = pdfBuffer.toString('latin1').match(/\/Type\s*\/Page\b/g);
        const pageCount = pageMatches ? Math.max(1, pageMatches.length) : 1;
        const checksum = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

        return { pdfBuffer, pngBuffer, checksum, pageCount };
      } finally {
        if (browser) {
          try {
            await browser.close();
          } catch (_) {}
        }
      }
    });
  }

  /**
   * Generates GST PDF/PNG buffers and uploads revision-scoped artifacts to storage.
   * Uses revisionNumber in public_id so historical revisions are preserved without overwriting.
   */
  public static async generateGstDocuments(
    businessId: string,
    invoiceId: string,
    revisionNumber: number,
    html: string
  ): Promise<{
    pdfBuffer: Buffer;
    pngBuffer: Buffer;
    checksum: string;
    pageCount: number;
    snapshot: { publicId: string; secureUrl: string; width: number; height: number };
    pdf: { storageKey: string; secureUrl: string };
  }> {
    const { pdfBuffer, pngBuffer, checksum, pageCount } = await this.generateGstBuffers(html);
    const folderPath = `businesses/${businessId}/gst_invoices/${invoiceId}`;

    const [pngUpload, pdfUpload] = await Promise.all([
      uploadBufferToCloudinary(pngBuffer, {
        folder: folderPath,
        public_id: `rev_${revisionNumber}_preview`,
        resource_type: 'image',
        deliveryType: 'authenticated',
      }),
      uploadBufferToCloudinary(pdfBuffer, {
        folder: folderPath,
        public_id: `rev_${revisionNumber}.pdf`,
        resource_type: 'raw',
        deliveryType: 'authenticated',
      }),
    ]);

    return {
      pdfBuffer,
      pngBuffer,
      checksum,
      pageCount,
      snapshot: {
        publicId: pngUpload.public_id,
        secureUrl: pngUpload.secure_url,
        width: 794,
        height: 1123,
      },
      pdf: {
        storageKey: pdfUpload.public_id,
        secureUrl: pdfUpload.secure_url,
      },
    };
  }
}
