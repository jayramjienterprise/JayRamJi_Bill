'use client';

export function downloadBlobAsFile(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename || 'gst-invoice.pdf';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 15000);
}

export async function printPdfBlob(blob: Blob): Promise<void> {
  const blobUrl = URL.createObjectURL(blob);
  await new Promise<void>((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.setAttribute('aria-hidden', 'true');

    let settled = false;
    const cleanup = () => {
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
        URL.revokeObjectURL(blobUrl);
      }, 60000);
    };

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Timed out loading printable GST PDF document.'));
      }
    }, 15000);

    iframe.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        const frameWindow = iframe.contentWindow;
        if (!frameWindow) {
          cleanup();
          reject(new Error('Unable to access printable PDF frame.'));
          return;
        }
        frameWindow.focus();
        frameWindow.print();
        cleanup();
        resolve();
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Failed to trigger print dialog.'));
      }
    };

    iframe.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      cleanup();
      reject(new Error('Failed to load printable GST PDF document.'));
    };

    iframe.src = blobUrl;
    document.body.appendChild(iframe);
  });
}

export function buildWhatsappInvoiceShareUrl(params: {
  businessName: string;
  invoiceNumber: string;
  grandTotalText: string;
  shareUrl: string;
  expiryText?: string | null;
}): string {
  const lines = [
    `Hello,`,
    `Please find your GST Tax Invoice *${params.invoiceNumber}* from *${params.businessName}* for *${params.grandTotalText}*.`,
    `View & Download Official PDF: ${params.shareUrl}`,
  ];
  if (params.expiryText) {
    lines.push(`Link valid until: ${params.expiryText}`);
  }
  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}
