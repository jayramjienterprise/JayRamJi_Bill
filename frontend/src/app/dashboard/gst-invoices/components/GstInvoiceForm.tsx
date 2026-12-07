'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useDashboard } from '../../layout';
import { apiClient, ApiError, createOperationIdempotencyKey } from '../../../../lib/api/client';
import type {
  Asset,
  ConditionPreset,
  Customer,
  PaymentAccount,
  PaymentMethod,
  PaymentProof,
  Product,
} from '../../../../lib/api/types';
import type {
  GstBusinessSnapshot,
  GstCustomerSnapshot,
  GstDraftPaymentInput,
  GstInvoice,
  GstInvoiceItemInput,
} from '../../../../lib/api/gst-invoice.types';

interface DraftPaymentSnapshot extends GstDraftPaymentInput {
  paymentStatus?: 'UNPAID' | 'PAID' | 'PARTIAL';
}
import {
  bpsToGstPercentInput,
  formatInrFromMinor,
  getCurrentIndianFinancialYear,
  getTodayIstDateString,
  isValidRupeeDraftInput,
  paiseToRupeeInput,
  parseGstPercentToBps,
  parseRupeesToPaiseStrict,
  toIstDateInputValue,
} from '../../../../lib/utils/gstFormat';
import { getStateNameByCode, inferStateCode } from '../../../../lib/utils/indianStates';
import PaymentProofUploader from '../../invoices/components/PaymentProofUploader';
import { useGstCalculation } from '../hooks/useGstCalculation';
import GstBankAccountSection from './GstBankAccountSection';
import GstCalculationSummary from './GstCalculationSummary';
import GstCustomerSection from './GstCustomerSection';
import GstInvoiceHeaderFields from './GstInvoiceHeaderFields';
import GstInvoicePreview, { type GstStructuredPreviewData } from './GstInvoicePreview';
import { validateEditableGstRow, type GstEditableItemRow } from './GstItemRow';
import GstItemsEditor, { createNewGstItemRow } from './GstItemsEditor';

interface BusinessData {
  _id?: string;
  id?: string;
  name: string;
  legalName?: string | null;
  displayName?: string | null;
  tagline?: string | null;
  address?: {
    line1?: string | null;
    line2?: string | null;
    displayAddress?: string | null;
    city?: string | null;
    state?: string | null;
    stateCode?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  contact?: {
    phone?: string | null;
    email?: string | null;
    website?: string | null;
  };
  taxProfile?: {
    gstin?: string | null;
    pan?: string | null;
  };
  invoiceSettings?: {
    invoiceTitle?: string;
    gstPrefix?: string | null;
    defaultPaymentTerms?: string | null;
  };
}

interface GstInvoiceFormProps {
  mode: 'create' | 'edit';
  initialInvoice?: GstInvoice | null;
  onReloadRequested?: () => Promise<void> | void;
}

function computeValidCalculationItems(itemRows: GstEditableItemRow[]): GstInvoiceItemInput[] {
  const out: GstInvoiceItemInput[] = [];
  for (const row of itemRows) {
    const check = validateEditableGstRow(row);
    if (!check.isValid) return [];
    const { paise } = parseRupeesToPaiseStrict(row.enteredPriceInput);
    const { bps } = parseGstPercentToBps(row.gstPercentInput);
    if (paise === null || bps === null) return [];
    out.push({
      productId: row.productId || null,
      type: row.type,
      description: row.description.trim(),
      hsnSac: row.hsnSac.trim() || null,
      uom: row.uom.trim() || 'Nos',
      quantity: Number(row.quantityInput),
      enteredUnitPriceMinor: paise,
      gstRateBps: bps,
      priceIncludesGst: row.priceIncludesGst,
    });
  }
  return out;
}

function mapInvoiceItemsToRows(invoice: GstInvoice): GstEditableItemRow[] {
  if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
    return [createNewGstItemRow()];
  }
  return invoice.items.map((it) => {
    const rawEnteredMinor =
      it.enteredUnitPriceMinor !== undefined && it.enteredUnitPriceMinor !== null
        ? it.enteredUnitPriceMinor
        : it.unitPriceMinor;
    return createNewGstItemRow({
      productId: it.productId || null,
      type: it.type || 'PRODUCT',
      description: it.description || '',
      hsnSac: it.hsnSac || '',
      uom: it.uom || 'Nos',
      quantityInput: String(it.quantity ?? 1),
      enteredPriceInput: paiseToRupeeInput(rawEnteredMinor),
      gstPercentInput: bpsToGstPercentInput(it.gstRateBps),
      priceIncludesGst: Boolean(it.priceIncludesGst),
    });
  });
}

function buildSnapshotFromCustomer(c: Customer): GstCustomerSnapshot {
  const inferredCode = inferStateCode({
    stateCode: c.address?.stateCode,
    gstin: c.taxProfile?.gstin,
    stateName: c.address?.state,
  });
  return {
    name: c.name,
    contact: {
      phone: c.contact?.phone || null,
      email: c.contact?.email || null,
    },
    address: {
      line1: c.address?.line1 || null,
      line2: c.address?.line2 || null,
      city: c.address?.city || null,
      state: c.address?.state || (inferredCode ? getStateNameByCode(inferredCode) : null),
      stateCode: inferredCode,
      postalCode: c.address?.postalCode || null,
      country: c.address?.country || 'India',
    },
    taxProfile: {
      gstin: c.taxProfile?.gstin ? c.taxProfile.gstin.toUpperCase() : null,
      pan: c.taxProfile?.pan ? c.taxProfile.pan.toUpperCase() : null,
    },
  };
}

export default function GstInvoiceForm({
  mode,
  initialInvoice = null,
  onReloadRequested,
}: GstInvoiceFormProps) {
  const router = useRouter();
  const { activeBusinessId } = useDashboard();
  const initialBusinessIdRef = useRef<string | null>(
    initialInvoice?.businessId || activeBusinessId
  );

  // Persisted draft / invoice tracking
  const [persistedId, setPersistedId] = useState<string | null>(
    initialInvoice?._id || initialInvoice?.id || null
  );
  const [invoiceStatus, setInvoiceStatus] = useState<'DRAFT' | 'FINALIZED' | 'CANCELLED'>(
    initialInvoice?.status || 'DRAFT'
  );
  const [revisionNumber, setRevisionNumber] = useState<number>(
    initialInvoice?.revisionNumber || 1
  );
  const [revisionReason, setRevisionReason] = useState<string>('');
  const [isIssuedOrReported] = useState<boolean>(
    Boolean(initialInvoice?.issuance?.isIssued || initialInvoice?.issuance?.isReported)
  );
  const existingConfirmedPaidMinor =
    initialInvoice?.status === 'FINALIZED'
      ? initialInvoice.paymentSummary?.paidAmountMinor || 0
      : 0;

  // Master data scoped to activeBusinessId
  const [loadingMaster, setLoadingMaster] = useState(true);
  const [business, setBusiness] = useState<BusinessData | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([]);
  const [assets, setAssets] = useState<{
    logo: Asset | null;
    stamp: Asset | null;
    signature: Asset | null;
  }>({ logo: null, stamp: null, signature: null });
  const [conditionPresets, setConditionPresets] = useState<ConditionPreset[]>([]);
  const [nextNumberPreview, setNextNumberPreview] = useState<string | null>(null);
  const [nextNumberError, setNextNumberError] = useState<string | null>(null);

  // Header fields
  const [invoiceDate, setInvoiceDate] = useState<string>(() =>
    initialInvoice?.invoiceDate
      ? toIstDateInputValue(initialInvoice.invoiceDate)
      : getTodayIstDateString()
  );
  const [dueDate, setDueDate] = useState<string>(() =>
    initialInvoice?.dueDate ? toIstDateInputValue(initialInvoice.dueDate) : ''
  );
  const [paymentTerms, setPaymentTerms] = useState<string>(
    initialInvoice?.paymentTerms || ''
  );
  const [placeOfSupplyStateCode, setPlaceOfSupplyStateCode] = useState<string>(
    initialInvoice?.placeOfSupply?.stateCode || ''
  );

  // Customer selection & invoice-only snapshot
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    initialInvoice?.customerId || ''
  );
  const [customerSnapshot, setCustomerSnapshot] = useState<GstCustomerSnapshot>(
    initialInvoice?.customerSnapshot || {}
  );

  // Line items
  const [itemRows, setItemRows] = useState<GstEditableItemRow[]>(() =>
    initialInvoice ? mapInvoiceItemsToRows(initialInvoice) : [createNewGstItemRow()]
  );

  // Bank account
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string>(
    initialInvoice?.selectedBankAccountId || ''
  );

  // Terms & Notes
  const [termsAndConditions, setTermsAndConditions] = useState<string[]>(
    Array.isArray(initialInvoice?.termsAndConditions) ? initialInvoice.termsAndConditions : []
  );
  const [newTermText, setNewTermText] = useState('');
  const [notes, setNotes] = useState<string>(initialInvoice?.notes || '');

  // Draft initial payment intentions (applicable to DRAFT invoices only)
  const [draftPaymentStatus, setDraftPaymentStatus] = useState<'UNPAID' | 'PAID' | 'PARTIAL'>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    if (dp?.paymentStatus === 'PAID' || dp?.paymentStatus === 'PARTIAL') {
      return dp.paymentStatus;
    }
    return 'UNPAID';
  });
  const [draftPaymentAmount, setDraftPaymentAmount] = useState<string>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return typeof dp?.amountMinor === 'number' ? paiseToRupeeInput(dp.amountMinor) : '';
  });
  const [draftPaymentMethod, setDraftPaymentMethod] = useState<PaymentMethod>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return (dp?.method as PaymentMethod) || 'CASH';
  });
  const [draftPaymentAccountId, setDraftPaymentAccountId] = useState<string>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return dp?.paymentAccountId || '';
  });
  const [draftPaymentRef, setDraftPaymentRef] = useState<string>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return dp?.referenceNumber || '';
  });
  const [draftPaymentDate, setDraftPaymentDate] = useState<string>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return dp?.paidAt ? toIstDateInputValue(dp.paidAt) : getTodayIstDateString();
  });
  const [draftPaymentNotes, setDraftPaymentNotes] = useState<string>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return dp?.notes || '';
  });
  const [draftPaymentProof, setDraftPaymentProof] = useState<PaymentProof | null>(() => {
    const dp = initialInvoice?.draftPaymentDetails as DraftPaymentSnapshot | null;
    return dp?.proof || null;
  });

  // UI & lifecycle states
  const [isDirty, setIsDirty] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<
    null | 'draft' | 'finalize' | 'update_finalized'
  >(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [revisionConflictMsg, setRevisionConflictMsg] = useState<string | null>(null);
  const [finalizeModalOpen, setFinalizeModalOpen] = useState(false);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  // Operation-scoped stable idempotency keys (reused on identical retry, refreshed on payload change)
  const createKeyRef = useRef<{ sig: string; key: string } | null>(null);
  const updateKeyRef = useRef<{ sig: string; key: string } | null>(null);
  const finalizeKeyRef = useRef<{ sig: string; key: string } | null>(null);

  const bankAccounts = useMemo(
    () => paymentAccounts.filter((a) => a.type === 'BANK'),
    [paymentAccounts]
  );

  const matchingDraftPaymentAccounts = useMemo(
    () =>
      paymentAccounts.filter((a) => {
        if (draftPaymentMethod === 'CASH') return a.type === 'CASH';
        if (draftPaymentMethod === 'UPI' || draftPaymentMethod === 'QR_CODE') return a.type === 'UPI';
        if (draftPaymentMethod === 'BANK_TRANSFER' || draftPaymentMethod === 'CHEQUE') {
          return a.type === 'BANK';
        }
        return false;
      }),
    [paymentAccounts, draftPaymentMethod]
  );

  // Protect against workspace switching during create/edit
  useEffect(() => {
    if (!activeBusinessId) return;
    if (
      mode === 'edit' &&
      initialBusinessIdRef.current &&
      activeBusinessId !== initialBusinessIdRef.current
    ) {
      setFormError(null);
      setIsDirty(false);
      router.replace('/dashboard/gst-invoices');
      return;
    }
    if (mode === 'create' && initialBusinessIdRef.current && activeBusinessId !== initialBusinessIdRef.current) {
      // Clear create state cleanly on workspace change
      initialBusinessIdRef.current = activeBusinessId;
      setPersistedId(null);
      setInvoiceStatus('DRAFT');
      setSelectedCustomerId('');
      setCustomerSnapshot({});
      setSelectedBankAccountId('');
      setPlaceOfSupplyStateCode('');
      setItemRows([createNewGstItemRow()]);
      setIsDirty(false);
      setFormError(null);
      setFormSuccess(null);
      createKeyRef.current = null;
      finalizeKeyRef.current = null;
    }
  }, [activeBusinessId, mode, router]);

  // Warn before accidental browser tab close/reload when unsaved changes exist
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (isDirty && !submittingAction) {
        e.preventDefault();
        e.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, submittingAction]);

  // Load business settings, customers, products, payment accounts, assets, conditions, and next number preview
  useEffect(() => {
    if (!activeBusinessId) return;
    const controller = new AbortController();
    let cancelled = false;

    async function loadMasterDependencies() {
      setLoadingMaster(true);
      try {
        const [bizRes, custRes, prodRes, accsRes, assetsRes, condRes, nextNumRes] =
          await Promise.allSettled([
            apiClient.get<{ business: BusinessData }>('/business', {
              signal: controller.signal,
              headers: { 'x-business-id': activeBusinessId! },
            }),
            apiClient.listCustomers({ active: true, limit: 100 }),
            apiClient.listProducts({ active: true, limit: 100 }),
            apiClient.listPaymentAccounts({ active: true }),
            apiClient.listAssets(),
            apiClient.get<{ conditions?: ConditionPreset[] }>('/conditions', {
              signal: controller.signal,
            }),
            invoiceStatus === 'DRAFT'
              ? apiClient.getNextGstInvoiceNumber({
                  businessId: activeBusinessId!,
                  signal: controller.signal,
                })
              : Promise.resolve(null),
          ]);

        if (cancelled || controller.signal.aborted) return;

        if (bizRes.status === 'fulfilled' && bizRes.value?.business) {
          const b = bizRes.value.business;
          setBusiness(b);
          if (mode === 'create' && !initialInvoice) {
            if (!paymentTerms && b.invoiceSettings?.defaultPaymentTerms) {
              setPaymentTerms(b.invoiceSettings.defaultPaymentTerms);
            }
            const supplierCode = inferStateCode({
              stateCode: b.address?.stateCode,
              gstin: b.taxProfile?.gstin,
              stateName: b.address?.state,
            });
            if (!placeOfSupplyStateCode && supplierCode) {
              setPlaceOfSupplyStateCode(supplierCode);
            }
          }
        }

        if (custRes.status === 'fulfilled') {
          setCustomers(custRes.value.customers || []);
        }
        if (prodRes.status === 'fulfilled') {
          setProducts(prodRes.value.products || []);
        }
        if (accsRes.status === 'fulfilled') {
          const accs = accsRes.value || [];
          setPaymentAccounts(accs);
          if (mode === 'create' && !selectedBankAccountId) {
            const bankOnly = accs.filter((a) => a.type === 'BANK');
            const defaultBank = bankOnly.find((a) => a.isDefault);
            if (defaultBank) {
              setSelectedBankAccountId(defaultBank.id || (defaultBank as { _id?: string })._id || '');
            }
          }
        }
        if (assetsRes.status === 'fulfilled') {
          const list = assetsRes.value || [];
          setAssets({
            logo: list.find((a) => a.type === 'LOGO' && a.active) || null,
            stamp: list.find((a) => a.type === 'STAMP' && a.active) || null,
            signature: list.find((a) => a.type === 'SIGNATURE' && a.active) || null,
          });
        }
        if (condRes.status === 'fulfilled') {
          const rawCond = condRes.value;
          const list = Array.isArray(rawCond)
            ? rawCond
            : rawCond?.conditions || [];
          setConditionPresets(list);
        }
        if (nextNumRes.status === 'fulfilled' && nextNumRes.value) {
          setNextNumberPreview(nextNumRes.value.nextNumber);
          setNextNumberError(null);
        } else if (nextNumRes.status === 'rejected') {
          const err = nextNumRes.reason;
          setNextNumberPreview(null);
          setNextNumberError(err?.message || 'GST numbering preview unavailable');
        }
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setLoadingMaster(false);
        }
      }
    }

    void loadMasterDependencies();
    return () => {
      cancelled = true;
      controller.abort();
    };
    // Intentionally depend on workspace & invoiceStatus transitions only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusinessId, invoiceStatus, mode]);

  // Convert valid UI rows into backend GstInvoiceItemInput[]
  const validCalculationItems = useMemo<GstInvoiceItemInput[]>(
    () => computeValidCalculationItems(itemRows),
    [itemRows]
  );

  const calculationEnabled = Boolean(
    activeBusinessId && validCalculationItems.length > 0 && placeOfSupplyStateCode
  );

  const calcState = useGstCalculation({
    businessId: activeBusinessId,
    customerId: selectedCustomerId || null,
    placeOfSupply: placeOfSupplyStateCode
      ? {
          state: getStateNameByCode(placeOfSupplyStateCode),
          stateCode: placeOfSupplyStateCode,
        }
      : null,
    items: validCalculationItems,
    enabled: calculationEnabled,
  });

  const isCalculationSynced =
    calculationEnabled &&
    calcState.result !== null &&
    !calcState.calculating &&
    !calcState.error &&
    calcState.calculatedSignature === calcState.currentSignature;

  const markDirty = useCallback(() => setIsDirty(true), []);

  function handleSelectCustomer(c: Customer) {
    const cid = c.id || (c as { _id?: string })._id || '';
    setSelectedCustomerId(cid);
    const snap = buildSnapshotFromCustomer(c);
    setCustomerSnapshot(snap);
    // Suggest Place of Supply from customer state/GSTIN; user remains free to override afterwards
    const suggestedCode = inferStateCode({
      stateCode: c.address?.stateCode,
      gstin: c.taxProfile?.gstin,
      stateName: c.address?.state,
    });
    if (suggestedCode) {
      setPlaceOfSupplyStateCode(suggestedCode);
    }
    markDirty();
  }

  function handleAddRow(row: GstEditableItemRow) {
    setItemRows((prev) => [...prev, row]);
    markDirty();
  }

  function handleUpdateRow(rowId: string, patch: Partial<GstEditableItemRow>) {
    setItemRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
    markDirty();
  }

  function handleRemoveRow(rowId: string) {
    setItemRows((prev) => prev.filter((r) => r.rowId !== rowId));
    markDirty();
  }

  function buildValidatedPayload(requireFinalizeChecks: boolean): {
    ok: boolean;
    error?: string;
    items?: GstInvoiceItemInput[];
    draftPayment?: {
      paymentStatus: 'UNPAID' | 'PAID' | 'PARTIAL';
      payment: GstDraftPaymentInput | null;
    };
  } {
    if (!invoiceDate) {
      return { ok: false, error: 'Invoice date is required.' };
    }
    if (dueDate && dueDate < invoiceDate) {
      return { ok: false, error: 'Due date cannot be earlier than invoice date.' };
    }
    if (!placeOfSupplyStateCode) {
      return { ok: false, error: 'Please select a Place of Supply state.' };
    }
    if (itemRows.length === 0) {
      return { ok: false, error: 'Add at least one product or service item.' };
    }

    for (let i = 0; i < itemRows.length; i++) {
      const row = itemRows[i];
      const check = validateEditableGstRow(row);
      if (!row.description.trim()) {
        return { ok: false, error: `Item ${i + 1}: Description is required.` };
      }
      if (check.hsnError) {
        return { ok: false, error: `Item ${i + 1}: ${check.hsnError}.` };
      }
      if (check.qtyError) {
        return { ok: false, error: `Item ${i + 1}: Valid positive quantity (max 3 decimals) is required.` };
      }
      if (check.priceError) {
        return { ok: false, error: `Item ${i + 1}: Valid non-negative rupee price (max 2 decimals) is required.` };
      }
      if (check.gstError) {
        return { ok: false, error: `Item ${i + 1}: ${check.gstError}.` };
      }
    }

    if (requireFinalizeChecks) {
      if (!selectedCustomerId) {
        return { ok: false, error: 'Please select a customer before finalizing this GST invoice.' };
      }
      if (!selectedBankAccountId) {
        return { ok: false, error: 'Please select a printed bank account before finalizing.' };
      }
      if (!assets.signature?.secureUrl) {
        return {
          ok: false,
          error: 'An active signature asset is required in Branding settings before finalization.',
        };
      }
      if (!isCalculationSynced || !calcState.result) {
        return {
          ok: false,
          error: calcState.error || 'Wait for backend GST calculations to finish before finalizing.',
        };
      }
    }

    let draftPaymentObj: GstDraftPaymentInput | null = null;
    if (invoiceStatus === 'DRAFT' && (draftPaymentStatus === 'PAID' || draftPaymentStatus === 'PARTIAL')) {
      const grandTotalMinor = calcState.result?.totals.grandTotalMinor ?? 0;
      let amountMinor = grandTotalMinor;
      if (draftPaymentStatus === 'PARTIAL') {
        const parsed = parseRupeesToPaiseStrict(draftPaymentAmount);
        if (parsed.error || parsed.paise === null || parsed.paise <= 0) {
          return { ok: false, error: parsed.error || 'Enter a valid partial payment amount.' };
        }
        if (grandTotalMinor > 0 && parsed.paise >= grandTotalMinor) {
          return {
            ok: false,
            error: 'Partial payment amount must be strictly less than the Grand Total.',
          };
        }
        amountMinor = parsed.paise;
      }

      if (draftPaymentMethod !== 'CASH' && !draftPaymentAccountId) {
        return {
          ok: false,
          error: `Please select a receiving account for ${draftPaymentMethod}.`,
        };
      }

      draftPaymentObj = {
        amountMinor,
        method: draftPaymentMethod,
        paymentAccountId: draftPaymentAccountId || null,
        referenceNumber: draftPaymentRef.trim() || null,
        paidAt: draftPaymentDate || invoiceDate,
        notes: draftPaymentNotes.trim() || null,
        proof: draftPaymentProof || null,
      };
    }

    return {
      ok: true,
      items: validCalculationItems,
      draftPayment: {
        paymentStatus: draftPaymentStatus,
        payment: draftPaymentObj,
      },
    };
  }

  function getStableKey(
    ref: React.MutableRefObject<{ sig: string; key: string } | null>,
    operation: string,
    targetId: string | undefined,
    payloadObj: unknown
  ): string {
    const sig = JSON.stringify(payloadObj);
    if (ref.current && ref.current.sig === sig) {
      return ref.current.key;
    }
    const nextKey = createOperationIdempotencyKey(operation, targetId);
    ref.current = { sig, key: nextKey };
    return nextKey;
  }

  async function persistDraftOrUpdate(): Promise<GstInvoice> {
    const check = buildValidatedPayload(false);
    if (!check.ok || !check.items) {
      throw new Error(check.error || 'Please fix validation errors');
    }

    const commonPayload = {
      invoiceDate,
      dueDate: dueDate || null,
      customerId: selectedCustomerId || null,
      customerSnapshot: customerSnapshot.name ? customerSnapshot : null,
      placeOfSupply: {
        state: getStateNameByCode(placeOfSupplyStateCode),
        stateCode: placeOfSupplyStateCode,
      },
      selectedBankAccountId: selectedBankAccountId || null,
      items: check.items,
      paymentTerms: paymentTerms.trim() || null,
      termsAndConditions,
      notes: notes.trim() || null,
      paymentStatus: check.draftPayment?.paymentStatus || 'UNPAID',
      payment: check.draftPayment?.payment || null,
    };

    if (!persistedId) {
      const idemKey = getStableKey(createKeyRef, 'gst-create', activeBusinessId || undefined, commonPayload);
      const created = await apiClient.createGstInvoice(commonPayload, {
        businessId: activeBusinessId || undefined,
        idempotencyKey: idemKey,
      });
      createKeyRef.current = null;
      const newId = created._id || created.id || null;
      setPersistedId(newId);
      setInvoiceStatus(created.status);
      setRevisionNumber(created.revisionNumber || 1);
      setIsDirty(false);
      return created;
    }

    const updatePayload = {
      ...commonPayload,
      ...(invoiceStatus === 'FINALIZED'
        ? {
            expectedRevisionNumber: revisionNumber,
            revisionReason: revisionReason.trim() || undefined,
          }
        : {}),
    };

    const idemKey = getStableKey(updateKeyRef, 'gst-update', persistedId, updatePayload);
    const updatedRes = await apiClient.updateGstInvoice(persistedId, updatePayload, {
      businessId: activeBusinessId || undefined,
      idempotencyKey: idemKey,
    });
    updateKeyRef.current = null;
    setInvoiceStatus(updatedRes.invoice.status);
    setRevisionNumber(updatedRes.revisionNumber || updatedRes.invoice.revisionNumber || 1);
    setRevisionReason('');
    setIsDirty(false);

    if (updatedRes.warning) {
      setFormSuccess(`Invoice saved. Note: ${updatedRes.warning}`);
    }
    return updatedRes.invoice;
  }

  async function handleSaveDraftOrFinalized() {
    if (submittingAction) return;
    setFormError(null);
    setFormSuccess(null);
    setRevisionConflictMsg(null);

    const isFinalizedSave = invoiceStatus === 'FINALIZED';
    setSubmittingAction(isFinalizedSave ? 'update_finalized' : 'draft');
    try {
      const saved = await persistDraftOrUpdate();
      const savedId = saved._id || saved.id || persistedId;
      if (isFinalizedSave) {
        setFormSuccess(`Finalized GST invoice updated (Revision #${saved.revisionNumber || revisionNumber + 1}).`);
        if (savedId) {
          router.push(`/dashboard/gst-invoices/detail/${savedId}`);
        }
      } else {
        setFormSuccess('GST draft saved safely without allocating an invoice number.');
        if (mode === 'create' && savedId) {
          router.replace(`/dashboard/gst-invoices/edit/${savedId}`);
        }
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'REVISION_CONFLICT') {
        setRevisionConflictMsg(
          err.message || 'This invoice was modified elsewhere since you opened it.'
        );
      } else {
        setFormError(err instanceof Error ? err.message : 'Failed saving GST invoice');
      }
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleConfirmFinalize() {
    if (submittingAction) return;
    setFormError(null);
    setFormSuccess(null);

    const preCheck = buildValidatedPayload(true);
    if (!preCheck.ok) {
      setFinalizeModalOpen(false);
      setFormError(preCheck.error || 'Please complete required fields before finalization.');
      return;
    }

    setSubmittingAction('finalize');
    let targetDraftId = persistedId;
    try {
      // Always persist current form inputs first so we never finalize stale draft data
      const savedDraft = await persistDraftOrUpdate();
      targetDraftId = savedDraft._id || savedDraft.id || targetDraftId;
      if (!targetDraftId) {
        throw new Error('Failed to resolve saved GST draft ID before finalization.');
      }

      const finalizePayload = {
        selectedBankAccountId: selectedBankAccountId || null,
        paymentStatus: preCheck.draftPayment?.paymentStatus || 'UNPAID',
        payment: preCheck.draftPayment?.payment || null,
      };
      const idemKey = getStableKey(finalizeKeyRef, 'gst-finalize', targetDraftId, finalizePayload);

      const result = await apiClient.finalizeGstInvoice(targetDraftId, finalizePayload, {
        businessId: activeBusinessId || undefined,
        idempotencyKey: idemKey,
      });

      finalizeKeyRef.current = null;
      setFinalizeModalOpen(false);
      setIsDirty(false);
      router.push(`/dashboard/gst-invoices/detail/${result.invoice._id || result.invoice.id || targetDraftId}`);
    } catch (err: unknown) {
      setFinalizeModalOpen(false);
      // Network uncertainty recovery: check if backend already finalized the draft
      if (targetDraftId && err instanceof ApiError && (err.code === 'NETWORK_FAILURE' || err.status >= 500)) {
        try {
          const latest = await apiClient.getGstInvoice(targetDraftId, {
            businessId: activeBusinessId || undefined,
          });
          if (latest.status === 'FINALIZED') {
            finalizeKeyRef.current = null;
            setIsDirty(false);
            router.push(`/dashboard/gst-invoices/detail/${targetDraftId}`);
            return;
          }
        } catch {
          // Ignore recovery probe error and display original error cleanly
        }
      }
      setFormError(err instanceof Error ? err.message : 'Failed to finalize GST invoice');
    } finally {
      setSubmittingAction(null);
    }
  }

  // Construct structured preview data
  const previewData = useMemo<GstStructuredPreviewData>(() => {
    const selectedBank = bankAccounts.find(
      (a) => (a.id || (a as { _id?: string })._id) === selectedBankAccountId
    );
    const bizSnap: GstBusinessSnapshot =
      invoiceStatus === 'FINALIZED' && initialInvoice?.businessSnapshot
        ? initialInvoice.businessSnapshot
        : {
            name: business?.name || null,
            legalName: business?.legalName || null,
            displayName: business?.displayName || null,
            tagline: business?.tagline || null,
            address: business?.address,
            contact: business?.contact,
            taxProfile: business?.taxProfile,
            invoiceTitle: business?.invoiceSettings?.invoiceTitle || 'TAX INVOICE',
          };

    const previewItems =
      isCalculationSynced && calcState.result
        ? calcState.result.items
        : invoiceStatus === 'FINALIZED' && !isDirty && initialInvoice?.items
        ? initialInvoice.items
        : [];

    const previewTotals =
      isCalculationSynced && calcState.result
        ? calcState.result.totals
        : invoiceStatus === 'FINALIZED' && !isDirty && initialInvoice?.totals
        ? initialInvoice.totals
        : null;

    const previewWords =
      isCalculationSynced && calcState.result
        ? calcState.result.amountInWords
        : initialInvoice?.amountInWords || '';

    const previewTaxWords =
      isCalculationSynced && calcState.result
        ? calcState.result.gstMetadata?.totalTaxInWords || null
        : initialInvoice?.gstMetadata?.totalTaxInWords || null;

    const bankDetailsSnap = selectedBank
      ? {
          paymentAccountId: selectedBank.id || (selectedBank as { _id?: string })._id || null,
          bankName: selectedBank.bankName || selectedBank.name,
          accountHolderName: selectedBank.accountHolderName || null,
          accountNumber: selectedBank.accountNumber || selectedBank.maskedAccountNumber || null,
          ifsc: selectedBank.ifsc || null,
          branch: selectedBank.branch || null,
        }
      : initialInvoice?.bankAccountSnapshot || null;

    const assetSnap =
      invoiceStatus === 'FINALIZED' && initialInvoice?.assetSnapshot
        ? initialInvoice.assetSnapshot
        : {
            logo: assets.logo ? { secureUrl: assets.logo.secureUrl } : null,
            stamp: assets.stamp ? { secureUrl: assets.stamp.secureUrl } : null,
            signature: assets.signature ? { secureUrl: assets.signature.secureUrl } : null,
          };

    return {
      status: invoiceStatus,
      invoiceNumber: initialInvoice?.invoiceNumber || null,
      invoiceDate,
      dueDate: dueDate || null,
      paymentTerms: paymentTerms || null,
      placeOfSupply: placeOfSupplyStateCode
        ? {
            state: getStateNameByCode(placeOfSupplyStateCode),
            stateCode: placeOfSupplyStateCode,
          }
        : initialInvoice?.placeOfSupply || null,
      supplyType:
        calcState.result?.supplyType || initialInvoice?.supplyType || null,
      business: bizSnap,
      customer: customerSnapshot,
      bankDetails: bankDetailsSnap,
      assets: assetSnap,
      items: previewItems,
      totals: previewTotals,
      amountInWords: previewWords,
      totalTaxInWords: previewTaxWords,
      termsAndConditions,
      notes: notes || null,
    };
  }, [
    assets,
    bankAccounts,
    business,
    calcState.result,
    customerSnapshot,
    dueDate,
    initialInvoice,
    invoiceDate,
    invoiceStatus,
    isCalculationSynced,
    isDirty,
    notes,
    paymentTerms,
    placeOfSupplyStateCode,
    selectedBankAccountId,
    termsAndConditions,
  ]);

  const initialFinancialYear = initialInvoice?.financialYear ?? null;
  const currentFyDisplay = useMemo(() => {
    if (initialFinancialYear) return initialFinancialYear;
    if (!invoiceDate) return null;
    const d = new Date(`${invoiceDate}T05:30:00.000Z`);
    return isNaN(d.getTime()) ? null : getCurrentIndianFinancialYear(d);
  }, [initialFinancialYear, invoiceDate]);

  const grandTotalMinorForPayment =
    calcState.result?.totals.grandTotalMinor ?? initialInvoice?.totals?.grandTotalMinor ?? 0;

  const isDownwardOverpaidEdit =
    invoiceStatus === 'FINALIZED' &&
    existingConfirmedPaidMinor > 0 &&
    grandTotalMinorForPayment > 0 &&
    grandTotalMinorForPayment < existingConfirmedPaidMinor;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Link
            href={
              persistedId && invoiceStatus !== 'DRAFT'
                ? `/dashboard/gst-invoices/detail/${persistedId}`
                : '/dashboard/gst-invoices'
            }
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to {persistedId && invoiceStatus !== 'DRAFT' ? 'Invoice Detail' : 'GST Invoices'}</span>
          </Link>
          <h1 className="text-2xl font-bold text-text-primary">
            {mode === 'create'
              ? 'Create GST Tax Invoice'
              : invoiceStatus === 'FINALIZED'
              ? `Edit GST Invoice ${initialInvoice?.invoiceNumber || ''}`
              : 'Edit GST Draft Invoice'}
          </h1>
          <p className="text-xs text-text-secondary">
            Backend computes GST-exclusive rates, CGST/SGST or IGST splits, GST summary, and nearest-rupee round-off authoritatively.
          </p>
        </div>

        {/* Mobile Live Preview Toggle */}
        <button
          type="button"
          onClick={() => setMobilePreviewOpen((p) => !p)}
          className="xl:hidden px-3.5 py-2 bg-surface-app border border-border-app rounded-lg text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 self-start cursor-pointer"
        >
          {mobilePreviewOpen ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{mobilePreviewOpen ? 'Hide Preview' : 'Show Live Preview'}</span>
        </button>
      </div>

      {/* Issued / Reported Restriction Banner */}
      {isIssuedOrReported && (
        <div className="p-4 bg-warning-soft border border-warning-app/30 text-warning-app rounded-xl text-xs flex items-start gap-2.5 font-medium">
          <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-bold">Issued / Reported GST Invoice Restrictions Active</p>
            <p className="mt-0.5">
              This invoice has already been marked issued or reported. Customer, date, place of supply, items, and bank details are locked; only notes, due date, payment terms, and terms can be updated.
            </p>
          </div>
        </div>
      )}

      {/* Optimistic Revision Conflict Banner */}
      {revisionConflictMsg && (
        <div
          role="alert"
          className="p-4 bg-danger-soft border border-danger-app/30 text-danger-app rounded-xl text-xs flex flex-wrap items-center justify-between gap-3 font-medium"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Revision Conflict Detected</p>
              <p className="mt-0.5">{revisionConflictMsg}</p>
            </div>
          </div>
          {onReloadRequested && (
            <button
              type="button"
              onClick={() => {
                setRevisionConflictMsg(null);
                onReloadRequested();
              }}
              className="px-3 py-1.5 bg-surface-app border border-border-app rounded-lg font-bold text-text-primary inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reload Latest Invoice</span>
            </button>
          )}
        </div>
      )}

      {formError && (
        <div
          role="alert"
          className="p-4 bg-danger-soft border border-danger-app/20 text-danger-app text-sm rounded-xl font-medium flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      {formSuccess && (
        <div className="p-4 bg-success-soft border border-success-app/20 text-success-app text-sm rounded-xl font-medium flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formSuccess}</span>
        </div>
      )}

      {isDownwardOverpaidEdit && (
        <div className="p-4 bg-warning-soft border border-warning-app/30 text-warning-app text-xs rounded-xl font-medium flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            New Grand Total ({formatInrFromMinor(grandTotalMinorForPayment)}) is less than confirmed payments (
            {formatInrFromMinor(existingConfirmedPaidMinor)}). Existing payment records will remain intact and an overpayment balance of{' '}
            {formatInrFromMinor(existingConfirmedPaidMinor - grandTotalMinorForPayment)} will be recorded.
          </span>
        </div>
      )}

      {/* Responsive Split-Screen Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Form Inputs */}
        <div className="xl:col-span-7 space-y-6">
          <GstInvoiceHeaderFields
            mode={mode}
            invoiceStatus={invoiceStatus}
            invoiceNumber={initialInvoice?.invoiceNumber || null}
            nextNumberPreview={nextNumberPreview}
            nextNumberError={nextNumberError}
            invoiceDate={invoiceDate}
            dueDate={dueDate}
            paymentTerms={paymentTerms}
            placeOfSupplyStateCode={placeOfSupplyStateCode}
            resolvedSupplyType={
              calcState.result?.supplyType || initialInvoice?.supplyType || null
            }
            financialYear={currentFyDisplay}
            isIssuedOrReported={isIssuedOrReported}
            revisionNumber={revisionNumber}
            onInvoiceDateChange={(v) => {
              setInvoiceDate(v);
              markDirty();
            }}
            onDueDateChange={(v) => {
              setDueDate(v);
              markDirty();
            }}
            onPaymentTermsChange={(v) => {
              setPaymentTerms(v);
              markDirty();
            }}
            onPlaceOfSupplyChange={(code) => {
              setPlaceOfSupplyStateCode(code);
              markDirty();
            }}
          />

          <GstCustomerSection
            customers={customers}
            selectedCustomerId={selectedCustomerId}
            customerSnapshot={customerSnapshot}
            isIssuedOrReported={isIssuedOrReported}
            onSelectCustomer={handleSelectCustomer}
            onCustomerCreated={(created) => {
              setCustomers((prev) => [created, ...prev]);
              handleSelectCustomer(created);
            }}
            onCustomerUpdatedMaster={(updated) => {
              const uid = updated.id || (updated as { _id?: string })._id;
              setCustomers((prev) =>
                prev.map((c) => ((c.id || (c as { _id?: string })._id) === uid ? updated : c))
              );
            }}
            onSnapshotChange={(snap) => {
              setCustomerSnapshot(snap);
              markDirty();
            }}
          />

          <GstItemsEditor
            rows={itemRows}
            calculatedItems={isCalculationSynced && calcState.result ? calcState.result.items : []}
            products={products}
            disabled={isIssuedOrReported}
            onAddRow={handleAddRow}
            onUpdateRow={handleUpdateRow}
            onRemoveRow={handleRemoveRow}
          />

          <GstBankAccountSection
            bankAccounts={bankAccounts}
            selectedBankAccountId={selectedBankAccountId}
            onSelectBankAccount={(id) => {
              setSelectedBankAccountId(id);
              markDirty();
            }}
            frozenBankSnapshot={initialInvoice?.bankAccountSnapshot || null}
            isFinalized={invoiceStatus === 'FINALIZED'}
            isIssuedOrReported={isIssuedOrReported}
            activeSignatureAsset={assets.signature}
            frozenSignatureUrl={initialInvoice?.assetSnapshot?.signature?.secureUrl || null}
          />

          {/* Section 5: Terms & Conditions + Notes */}
          <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
            <div className="border-b border-border-light pb-3">
              <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
                5. Terms &amp; Conditions and Notes
              </h2>
              <p className="text-xs text-text-secondary mt-0.5">
                Pick from business condition presets or add invoice-specific terms and notes.
              </p>
            </div>

            {conditionPresets.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                  Condition Presets
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {conditionPresets.map((preset) => {
                    const pid = preset.id || preset._id || preset.title;
                    const alreadyAdded = termsAndConditions.includes(preset.text);
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => {
                          if (!alreadyAdded) {
                            setTermsAndConditions((prev) => [...prev, preset.text]);
                            markDirty();
                          }
                        }}
                        disabled={alreadyAdded}
                        className="px-2.5 py-1 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg text-[11px] font-medium text-text-primary disabled:opacity-45 cursor-pointer"
                      >
                        + {preset.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={newTermText}
                onChange={(e) => setNewTermText(e.target.value)}
                placeholder="Add invoice-specific term or condition..."
                className="flex-1 px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-border-focus"
              />
              <button
                type="button"
                onClick={() => {
                  const t = newTermText.trim();
                  if (t) {
                    setTermsAndConditions((prev) => [...prev, t]);
                    setNewTermText('');
                    markDirty();
                  }
                }}
                className="px-3 py-1.5 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg text-xs font-bold text-text-primary inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Term
              </button>
            </div>

            {termsAndConditions.length > 0 && (
              <ul className="space-y-1.5">
                {termsAndConditions.map((term, idx) => (
                  <li
                    key={`${idx}-${term}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 bg-surface-2-app/50 border border-border-light rounded-lg text-xs text-text-primary"
                  >
                    <span>{term}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setTermsAndConditions((prev) => prev.filter((_, i) => i !== idx));
                        markDirty();
                      }}
                      aria-label="Remove term"
                      className="text-text-muted hover:text-danger-app cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div>
              <label
                htmlFor="gst-notes"
                className="block text-[10px] font-bold uppercase tracking-wider text-text-muted mb-1"
              >
                Invoice Notes
              </label>
              <textarea
                id="gst-notes"
                rows={2}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  markDirty();
                }}
                placeholder="Optional customer-visible remarks or PO reference..."
                className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-border-focus"
              />
            </div>

            {invoiceStatus === 'FINALIZED' && (
              <div>
                <label
                  htmlFor="gst-revision-reason"
                  className="block text-[10px] font-bold uppercase tracking-wider text-text-muted mb-1"
                >
                  Revision Reason (Audit Log)
                </label>
                <input
                  id="gst-revision-reason"
                  type="text"
                  maxLength={500}
                  value={revisionReason}
                  onChange={(e) => setRevisionReason(e.target.value)}
                  placeholder="Optional reason for editing this finalized GST invoice..."
                  className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none focus:border-border-focus"
                />
              </div>
            )}
          </div>

          {/* Section 6: Draft Initial Payment (Only when DRAFT) */}
          {invoiceStatus === 'DRAFT' && (
            <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
              <div className="border-b border-border-light pb-3">
                <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
                  6. Initial Payment on Finalization
                </h2>
                <p className="text-xs text-text-secondary mt-0.5">
                  Confirmed payments are recorded only when this GST invoice is finalized. Draft saves preserve payment intentions only.
                </p>
              </div>

              <div className="flex flex-wrap gap-4 text-sm">
                {(['UNPAID', 'PAID', 'PARTIAL'] as const).map((statusOpt) => (
                  <label key={statusOpt} className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="gstDraftPaymentStatus"
                      checked={draftPaymentStatus === statusOpt}
                      onChange={() => {
                        setDraftPaymentStatus(statusOpt);
                        markDirty();
                      }}
                      className="h-4 w-4 text-primary-700 cursor-pointer"
                    />
                    <span className="font-semibold text-text-primary">
                      {statusOpt === 'UNPAID'
                        ? 'Unpaid'
                        : statusOpt === 'PAID'
                        ? 'Paid in Full'
                        : 'Partially Paid'}
                    </span>
                  </label>
                ))}
              </div>

              {(draftPaymentStatus === 'PAID' || draftPaymentStatus === 'PARTIAL') && (
                <div className="space-y-4 pt-3 border-t border-border-light text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-text-secondary uppercase mb-1">
                        Payment Amount (₹)
                      </label>
                      {draftPaymentStatus === 'PAID' ? (
                        <div className="px-3 py-2 bg-surface-2-app border border-border-app rounded-lg font-bold text-text-primary">
                          {formatInrFromMinor(grandTotalMinorForPayment)} (Rounded Grand Total)
                        </div>
                      ) : (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={draftPaymentAmount}
                          onChange={(e) => {
                            if (isValidRupeeDraftInput(e.target.value)) {
                              setDraftPaymentAmount(e.target.value);
                              markDirty();
                            }
                          }}
                          placeholder="Enter partial amount"
                          className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm font-bold text-text-primary"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block font-bold text-text-secondary uppercase mb-1">
                        Payment Method
                      </label>
                      <select
                        value={draftPaymentMethod}
                        onChange={(e) => {
                          const nextMethod = e.target.value as PaymentMethod;
                          setDraftPaymentMethod(nextMethod);
                          const match = paymentAccounts.filter((a) => {
                            if (nextMethod === 'CASH') return a.type === 'CASH';
                            if (nextMethod === 'UPI' || nextMethod === 'QR_CODE') return a.type === 'UPI';
                            return a.type === 'BANK';
                          });
                          setDraftPaymentAccountId(
                            match[0] ? match[0].id || (match[0] as { _id?: string })._id || '' : ''
                          );
                          markDirty();
                        }}
                        className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-xs font-bold text-text-primary cursor-pointer"
                      >
                        <option value="CASH">Cash</option>
                        <option value="UPI">UPI</option>
                        <option value="QR_CODE">QR Code</option>
                        <option value="BANK_TRANSFER">Bank Transfer (NEFT/RTGS/IMPS)</option>
                        <option value="CHEQUE">Cheque</option>
                      </select>
                    </div>
                  </div>

                  {draftPaymentMethod !== 'CASH' && (
                    <div>
                      <label className="block font-bold text-text-secondary uppercase mb-1">
                        Receiving Account <span className="text-danger-app">*</span>
                      </label>
                      <select
                        value={draftPaymentAccountId}
                        onChange={(e) => {
                          setDraftPaymentAccountId(e.target.value);
                          markDirty();
                        }}
                        className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-xs font-bold text-text-primary cursor-pointer"
                      >
                        <option value="">-- Select Receiving Account --</option>
                        {matchingDraftPaymentAccounts.map((acc) => {
                          const aid = acc.id || (acc as { _id?: string })._id || '';
                          return (
                            <option key={aid} value={aid}>
                              {acc.displayName || acc.name}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-text-secondary uppercase mb-1">
                        Payment Date
                      </label>
                      <input
                        type="date"
                        value={draftPaymentDate}
                        onChange={(e) => {
                          setDraftPaymentDate(e.target.value);
                          markDirty();
                        }}
                        className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-semibold text-text-primary"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-text-secondary uppercase mb-1">
                        Reference / UTR / Cheque No.
                      </label>
                      <input
                        type="text"
                        value={draftPaymentRef}
                        onChange={(e) => {
                          setDraftPaymentRef(e.target.value);
                          markDirty();
                        }}
                        className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-mono text-text-primary"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-text-secondary uppercase mb-1">
                      Payment Notes
                    </label>
                    <input
                      type="text"
                      value={draftPaymentNotes}
                      onChange={(e) => {
                        setDraftPaymentNotes(e.target.value);
                        markDirty();
                      }}
                      className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                    />
                  </div>

                  <PaymentProofUploader
                    proof={draftPaymentProof}
                    onProofChange={(p) => {
                      setDraftPaymentProof(p);
                      markDirty();
                    }}
                    invoiceId={persistedId || undefined}
                    onDirectUpload={
                      persistedId
                        ? (file) =>
                            apiClient.uploadGstPaymentProof(persistedId, file, {
                              businessId: activeBusinessId || undefined,
                            })
                        : undefined
                    }
                    metadata={{
                      invoiceNumber: nextNumberPreview || 'DRAFT',
                      amountMinor:
                        draftPaymentStatus === 'PAID'
                          ? grandTotalMinorForPayment
                          : parseRupeesToPaiseStrict(draftPaymentAmount).paise,
                      method: draftPaymentMethod,
                      customerName: customerSnapshot.name || null,
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Authoritative Calculation Summary */}
          <GstCalculationSummary
            calculation={calcState.result}
            calculating={calcState.calculating}
            error={calcState.error}
            isStale={!isCalculationSynced}
          />

          {/* Primary Action Bar */}
          <div className="bg-surface-app border border-border-app p-4 sm:p-5 rounded-xl shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-text-secondary">
              {loadingMaster
                ? 'Loading workspace settings…'
                : isDirty
                ? 'You have unsaved GST invoice changes.'
                : 'All changes saved.'}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={Boolean(submittingAction) || loadingMaster}
                onClick={handleSaveDraftOrFinalized}
                className={`px-4 py-2.5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 transition ${
                  invoiceStatus === 'FINALIZED'
                    ? 'bg-primary-700 hover:bg-primary-800 text-white shadow-sm'
                    : 'bg-surface-2-app hover:bg-surface-app border border-border-app text-text-primary'
                }`}
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>
                  {submittingAction === 'draft'
                    ? 'Saving Draft…'
                    : submittingAction === 'update_finalized'
                    ? 'Saving Revision…'
                    : invoiceStatus === 'FINALIZED'
                    ? `Save Finalized Changes (Rev #${revisionNumber + 1})`
                    : 'Save Draft'}
                </span>
              </button>

              {invoiceStatus === 'DRAFT' && (
                <button
                  type="button"
                  disabled={Boolean(submittingAction) || loadingMaster || !isCalculationSynced}
                  onClick={() => {
                    const check = buildValidatedPayload(true);
                    if (!check.ok) {
                      setFormError(check.error || 'Complete required fields before finalization.');
                      return;
                    }
                    setFormError(null);
                    setFinalizeModalOpen(true);
                  }}
                  className="px-5 py-2.5 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-semibold shadow-sm inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 transition"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>{submittingAction === 'finalize' ? 'Finalizing…' : 'Finalize GST Invoice'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Live Structured Preview */}
        <div
          className={`xl:col-span-5 xl:sticky xl:top-4 ${
            mobilePreviewOpen ? 'block' : 'hidden xl:block'
          }`}
        >
          <GstInvoicePreview data={previewData} />
        </div>
      </div>

      {/* Finalize Confirmation Modal */}
      {finalizeModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-surface-app border border-border-app rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border-light pb-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-700" />
                <h3 className="text-base font-bold text-text-primary">Confirm GST Finalization</h3>
              </div>
              <button
                type="button"
                disabled={submittingAction === 'finalize'}
                onClick={() => setFinalizeModalOpen(false)}
                className="text-text-muted hover:text-text-primary cursor-pointer"
                aria-label="Close confirmation dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-text-secondary">
              <p>
                Finalizing this invoice will atomically allocate a permanent GST invoice number (preview:{' '}
                <strong className="font-mono text-text-primary">
                  {nextNumberPreview || 'Next GST Number'}
                </strong>
                ), freeze business, bank, customer, and asset snapshots, and create Revision #1.
              </p>
              <div className="p-3 bg-surface-2-app rounded-xl border border-border-app space-y-1">
                <div className="flex justify-between">
                  <span>Customer:</span>
                  <strong className="text-text-primary">{customerSnapshot.name}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Grand Total (Rounded):</span>
                  <strong className="text-text-primary">{formatInrFromMinor(grandTotalMinorForPayment)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Initial Payment Status:</span>
                  <strong className="text-text-primary">{draftPaymentStatus}</strong>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submittingAction === 'finalize'}
                onClick={() => setFinalizeModalOpen(false)}
                className="px-4 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingAction === 'finalize'}
                onClick={handleConfirmFinalize}
                className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingAction === 'finalize' ? 'Allocating Number…' : 'Confirm & Finalize'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
