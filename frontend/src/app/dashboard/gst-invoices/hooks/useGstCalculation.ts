'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../../lib/api/client';
import type {
  CalculateGstPreviewResponse,
  GstInvoiceItemInput,
  GstPlaceOfSupply,
} from '../../../../lib/api/gst-invoice.types';

interface UseGstCalculationParams {
  businessId: string | null;
  customerId?: string | null;
  placeOfSupply?: GstPlaceOfSupply | null;
  items: GstInvoiceItemInput[];
  enabled: boolean;
}

export interface GstCalculationState {
  result: CalculateGstPreviewResponse | null;
  calculating: boolean;
  error: string | null;
  /** Stable signature matching the inputs that produced `result` */
  calculatedSignature: string | null;
  currentSignature: string;
}

export function buildCalculationSignature(params: {
  businessId: string | null;
  customerId?: string | null;
  placeOfSupply?: GstPlaceOfSupply | null;
  items: GstInvoiceItemInput[];
}): string {
  return JSON.stringify({
    businessId: params.businessId || null,
    customerId: params.customerId || null,
    pos: {
      state: params.placeOfSupply?.state || null,
      stateCode: params.placeOfSupply?.stateCode || null,
    },
    items: params.items.map((it) => ({
      productId: it.productId || null,
      type: it.type || 'PRODUCT',
      description: it.description,
      uom: it.uom || 'Nos',
      quantity: it.quantity,
      enteredUnitPriceMinor: it.enteredUnitPriceMinor,
      gstRateBps: it.gstRateBps,
      priceIncludesGst: Boolean(it.priceIncludesGst),
    })),
  });
}

export function useGstCalculation({
  businessId,
  customerId,
  placeOfSupply,
  items,
  enabled,
}: UseGstCalculationParams): GstCalculationState & { recalculateNow: () => void } {
  const [result, setResult] = useState<CalculateGstPreviewResponse | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calculatedSignature, setCalculatedSignature] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const latestPayloadRef = useRef({ customerId, placeOfSupply, items });

  useEffect(() => {
    latestPayloadRef.current = { customerId, placeOfSupply, items };
  });

  const currentSignature = buildCalculationSignature({
    businessId,
    customerId,
    placeOfSupply,
    items,
  });

  const recalculateNow = useCallback(() => {
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!businessId || !enabled || items.length === 0) {
      if (abortRef.current) abortRef.current.abort();
      return;
    }

    const targetSignature = currentSignature;
    const {
      customerId: snapCustomerId,
      placeOfSupply: snapPos,
      items: snapItems,
    } = latestPayloadRef.current;

    const timer = setTimeout(async () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      const seqId = ++seqRef.current;

      setCalculating(true);
      setError(null);

      try {
        const res = await apiClient.calculateGstInvoice(
          {
            customerId: snapCustomerId || null,
            placeOfSupply: snapPos?.stateCode
              ? {
                  state: snapPos.state || null,
                  stateCode: snapPos.stateCode,
                }
              : null,
            items: snapItems,
          },
          {
            businessId,
            signal: controller.signal,
          }
        );

        if (controller.signal.aborted || seqId !== seqRef.current) {
          return;
        }

        setResult(res);
        setCalculatedSignature(targetSignature);
        setError(null);
      } catch (err: unknown) {
        if (
          (err instanceof Error && err.name === 'AbortError') ||
          controller.signal.aborted ||
          seqId !== seqRef.current
        ) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to calculate GST preview');
        setCalculatedSignature(null);
      } finally {
        if (!controller.signal.aborted && seqId === seqRef.current) {
          setCalculating(false);
        }
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
    // Depend on serialized currentSignature instead of unstable object/array identities
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, enabled, currentSignature, tick]);

  const isActive = Boolean(businessId && enabled && items.length > 0);
  return {
    result: isActive ? result : null,
    calculating: isActive ? calculating : false,
    error: isActive ? error : null,
    calculatedSignature: isActive ? calculatedSignature : null,
    currentSignature,
    recalculateNow,
  };
}
