'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, ZoomIn, ZoomOut, RotateCcw, X, RefreshCw } from 'lucide-react';
import GstInvoicePaper, {
  computeGstPreviewPageCount,
  type GstStructuredPreviewData,
} from './GstInvoicePaper';

const CANONICAL_A4_WIDTH_PX = 794;
const CANONICAL_A4_HEIGHT_PX = 1123;
const PAGE_GAP_PX = 16;

export interface GstLiveA4PreviewPanelProps {
  data: GstStructuredPreviewData;
  title?: string;
  isCalculating?: boolean;
  isTotalsPending?: boolean;
  showToolbar?: boolean;
  className?: string;
  numberUnavailableReason?: string | null;
}

export default function GstLiveA4PreviewPanel({
  data,
  title = 'Live Bill Preview',
  isCalculating = false,
  isTotalsPending = false,
  showToolbar = true,
  className = '',
  numberUnavailableReason = null,
}: GstLiveA4PreviewPanelProps) {
  const inlineContainerRef = useRef<HTMLDivElement>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);

  const [inlineScale, setInlineScale] = useState<number>(0.68);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [modalAutoScale, setModalAutoScale] = useState<number>(1);
  const [manualZoom, setManualZoom] = useState<number | null>(null);

  const pageCount = computeGstPreviewPageCount(data);
  const totalCanvasHeight =
    pageCount * CANONICAL_A4_HEIGHT_PX + Math.max(0, pageCount - 1) * PAGE_GAP_PX;

  const updateInlineScale = useCallback(() => {
    const el = inlineContainerRef.current;
    if (!el) return;
    // Account for container inner horizontal padding (p-3 / p-4 => ~24px)
    const availableWidth = Math.max(240, el.clientWidth - 24);
    const nextScale = Math.min(1, availableWidth / CANONICAL_A4_WIDTH_PX);
    setInlineScale(nextScale);
  }, []);

  useEffect(() => {
    updateInlineScale();
    const el = inlineContainerRef.current;
    if (!el) return;

    const observer = new ResizeObserver(() => {
      updateInlineScale();
    });
    observer.observe(el);
    window.addEventListener('resize', updateInlineScale);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateInlineScale);
    };
  }, [updateInlineScale]);

  const updateModalScale = useCallback(() => {
    const el = modalBodyRef.current;
    if (!el) return;
    const availableWidth = Math.max(280, el.clientWidth - 40);
    setModalAutoScale(Math.min(1.2, availableWidth / CANONICAL_A4_WIDTH_PX));
  }, []);

  useEffect(() => {
    if (!expanded) return;
    updateModalScale();
    const el = modalBodyRef.current;
    const observer = el ? new ResizeObserver(() => updateModalScale()) : null;
    if (el && observer) observer.observe(el);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updateModalScale);
    return () => {
      observer?.disconnect();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updateModalScale);
    };
  }, [expanded, updateModalScale]);

  const effectiveModalScale = manualZoom !== null ? manualZoom : modalAutoScale;

  const handleOpenExpanded = () => {
    setManualZoom(null);
    setExpanded(true);
  };

  return (
    <div className={`space-y-2.5 ${className}`}>
      {showToolbar && (
        <div className="bg-surface-app border border-border-app px-4 py-3 rounded-xl shadow-sm flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <h3 className="text-xs font-bold text-text-primary uppercase tracking-wide">
              {title}
            </h3>
            <span className="text-[11px] font-medium text-text-muted tabular-nums">
              ({Math.round(inlineScale * 100)}% A4)
            </span>
            {data.status === 'DRAFT' && (
              <span
                data-testid="draft-preview-badge"
                className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200"
              >
                Draft Preview
              </span>
            )}
            {(isCalculating || isTotalsPending) && (
              <span
                data-testid="preview-calculating-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
              >
                <RefreshCw className="w-3 h-3 animate-spin" />
                {isCalculating ? 'Recalculating…' : 'Updating totals…'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleOpenExpanded}
            data-testid="expand-a4-button"
            className="inline-flex items-center gap-1.5 text-xs text-primary-700 hover:underline font-bold cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Expand A4
          </button>
        </div>
      )}

      {showToolbar && numberUnavailableReason && data.status === 'DRAFT' && !data.invoiceNumber && (
        <div
          role="status"
          className="px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium"
        >
          Provisional GST number unavailable: {numberUnavailableReason}
        </div>
      )}

      {/* Inline Proportionally-Scaled A4 Viewport */}
      <div
        ref={inlineContainerRef}
        data-testid="gst-inline-a4-container"
        className="w-full relative overflow-hidden flex justify-center items-start bg-slate-100/80 dark:bg-slate-900/40 p-3 border border-border-app rounded-2xl shadow-inner"
      >
        <div
          style={{
            transform: `scale(${inlineScale})`,
            transformOrigin: 'top center',
            width: `${CANONICAL_A4_WIDTH_PX}px`,
            minWidth: `${CANONICAL_A4_WIDTH_PX}px`,
            marginBottom: `${(inlineScale - 1) * totalCanvasHeight}px`,
          }}
          className="transition-transform duration-150 ease-out"
        >
          <GstInvoicePaper
            data={data}
            isCalculating={isCalculating}
            isTotalsPending={isTotalsPending}
          />
        </div>
      </div>

      {/* Expand A4 Interactive Fullscreen Modal (Portaled above sticky headers & sidebars) */}
      {expanded &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Expanded A4 GST Invoice Preview"
            data-testid="expand-a4-modal"
            className="fixed inset-0 z-[9999] flex flex-col bg-slate-950/80 backdrop-blur-sm"
            onClick={() => setExpanded(false)}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-surface-app border-b border-border-app shadow-sm shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-bold uppercase tracking-wider text-text-primary">
                  A4 Print &amp; PDF Visual Preview
                </span>
                <span className="text-xs text-text-muted tabular-nums">
                  {data.invoiceNumber || 'Provisional'} · {pageCount} page{pageCount > 1 ? 's' : ''}
                </span>
                {data.status === 'DRAFT' && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    Draft Preview
                  </span>
                )}
                {(isCalculating || isTotalsPending) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    Syncing calculations…
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setManualZoom((prev) =>
                      Math.max(0.4, Number(((prev ?? effectiveModalScale) - 0.15).toFixed(2)))
                    )
                  }
                  aria-label="Zoom out A4"
                  className="p-1.5 rounded-lg border border-border-app bg-surface-2-app hover:bg-surface-app text-text-primary cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-semibold text-text-secondary w-12 text-center tabular-nums">
                  {Math.round(effectiveModalScale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setManualZoom((prev) =>
                      Math.min(1.6, Number(((prev ?? effectiveModalScale) + 0.15).toFixed(2)))
                    )
                  }
                  aria-label="Zoom in A4"
                  className="p-1.5 rounded-lg border border-border-app bg-surface-2-app hover:bg-surface-app text-text-primary cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setManualZoom(1)}
                  className="px-2.5 py-1.5 rounded-lg border border-border-app bg-surface-2-app hover:bg-surface-app text-xs font-semibold text-text-primary cursor-pointer"
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setManualZoom(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border-app bg-surface-2-app hover:bg-surface-app text-xs font-semibold text-text-primary cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  data-testid="collapse-a4-button"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-bold hover:bg-primary-700 cursor-pointer ml-1"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  Collapse
                  <X className="w-3.5 h-3.5 ml-0.5" />
                </button>
              </div>
            </div>

            <div
              ref={modalBodyRef}
              className="flex-1 overflow-auto p-4 sm:p-6 flex justify-center items-start"
              onClick={() => setExpanded(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  transform: `scale(${effectiveModalScale})`,
                  transformOrigin: 'top center',
                  width: `${CANONICAL_A4_WIDTH_PX}px`,
                  minWidth: `${CANONICAL_A4_WIDTH_PX}px`,
                  marginBottom: `${(effectiveModalScale - 1) * totalCanvasHeight}px`,
                }}
              >
                <GstInvoicePaper
                  data={data}
                  isCalculating={isCalculating}
                  isTotalsPending={isTotalsPending}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
