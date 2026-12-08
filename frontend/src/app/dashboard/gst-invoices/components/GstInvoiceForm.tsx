'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Edit3,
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
  GstBankAccountSnapshot,
  GstBusinessSnapshot,
  GstCustomerSnapshot,
  GstDraftPaymentInput,
  GstInvoice,
  GstInvoiceItem,
  GstInvoiceItemInput,
  GstWorkspaceContextResponse,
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
import GstItemsEditor, { applyCatalogueQuickAdd, createNewGstItemRow } from './GstItemsEditor';

export const DEFAULT_GST_PAYMENT_TERMS = 'WITHIN 15 DAYS CLEAR PAYMENT';
export const DEFAULT_GST_TERMS_AND_CONDITIONS = [
  'GOODS ONCE SOLD WILL NOT BE TAKEN BACK.',
  'INTEREST @ 18% P.A. WILL BE CHARGED IF THE BILL IS NOT PAID WITHIN THE DUE DATE.',
] as const;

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
  bankDetails?: {
    bankName?: string | null;
    accountHolderName?: string | null;
    accountNumber?: string | null;
    ifsc?: string | null;
    branch?: string | null;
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
  const [workspaceContext, setWorkspaceContext] = useState<GstWorkspaceContextResponse | null>(null);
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
  const [paymentTerms, setPaymentTerms] = useState<string>(() =>
    initialInvoice ? initialInvoice.paymentTerms || '' : DEFAULT_GST_PAYMENT_TERMS
  );
  const [customInvoiceNumber, setCustomInvoiceNumber] = useState<string>(
    () =>
      initialInvoice?.invoiceNumber ||
      initialInvoice?.gstMetadata?.preferredInvoiceNumber ||
      ''
  );
  const hasEditedInvoiceNumberRef = useRef<boolean>(
    Boolean(
      initialInvoice?.invoiceNumber ||
        initialInvoice?.gstMetadata?.preferredInvoiceNumber
    )
  );
  const [checkingNumber, setCheckingNumber] = useState(false);
  const [numberAvailability, setNumberAvailability] = useState<boolean | null>(null);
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
  const [createCustomerModalOpen, setCreateCustomerModalOpen] = useState(false);

  // Line items
  const [itemRows, setItemRows] = useState<GstEditableItemRow[]>(() =>
    initialInvoice ? mapInvoiceItemsToRows(initialInvoice) : [createNewGstItemRow()]
  );

  // Bank account
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string>(
    initialInvoice?.selectedBankAccountId || ''
  );

  // Terms & Notes
  const [termsAndConditions, setTermsAndConditions] = useState<string[]>(() =>
    initialInvoice
      ? Array.isArray(initialInvoice.termsAndConditions)
        ? initialInvoice.termsAndConditions
        : []
      : [...DEFAULT_GST_TERMS_AND_CONDITIONS]
  );
  const [newTermText, setNewTermText] = useState('');
  const [editingTermIdx, setEditingTermIdx] = useState<number | null>(null);
  const [editingTermText, setEditingTermText] = useState('');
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
      setPaymentTerms(DEFAULT_GST_PAYMENT_TERMS);
      setTermsAndConditions([...DEFAULT_GST_TERMS_AND_CONDITIONS]);
      hasEditedInvoiceNumberRef.current = false;
      setCustomInvoiceNumber('');
      setNumberAvailability(null);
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
        const [bizRes, custRes, prodRes, accsRes, assetsRes, condRes, wsCtxRes] =
          await Promise.allSettled([
            apiClient.get<{ business: BusinessData }>('/business', {
              signal: controller.signal,
              headers: { 'x-business-id': activeBusinessId! },
            }),
            apiClient.listCustomers(
              { active: true, limit: 100 },
              { businessId: activeBusinessId!, signal: controller.signal }
            ),
            apiClient.listProducts(
              { active: true, limit: 100 },
              { businessId: activeBusinessId!, signal: controller.signal }
            ),
            apiClient.listPaymentAccounts(
              { active: true },
              { businessId: activeBusinessId!, signal: controller.signal }
            ),
            apiClient.listAssets(undefined, {
              businessId: activeBusinessId!,
              signal: controller.signal,
            }),
            apiClient.get<{ conditions?: ConditionPreset[] }>('/conditions', {
              signal: controller.signal,
              headers: { 'x-business-id': activeBusinessId! },
            }),
            apiClient.getGstWorkspaceContext({
              businessId: activeBusinessId!,
              signal: controller.signal,
            }),
          ]);

        if (cancelled || controller.signal.aborted) return;

        if (bizRes.status === 'fulfilled' && bizRes.value?.business) {
          const b = bizRes.value.business;
          setBusiness(b);
          if (mode === 'create' && !initialInvoice) {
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
          setPaymentAccounts(accsRes.value || []);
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
        if (wsCtxRes.status === 'fulfilled' && wsCtxRes.value) {
          const ctx = wsCtxRes.value;
          setWorkspaceContext(ctx);
          setNextNumberPreview(ctx.nextNumber || null);
          setNextNumberError(ctx.error || null);
          if (
            invoiceStatus === 'DRAFT' &&
            !hasEditedInvoiceNumberRef.current &&
            ctx.nextNumber
          ) {
            setCustomInvoiceNumber(ctx.nextNumber);
          }
        } else if (wsCtxRes.status === 'rejected') {
          const err = wsCtxRes.reason;
          setWorkspaceContext(null);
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

  // Refresh active branding assets, bank details, and next number when window regains focus
  useEffect(() => {
    if (!activeBusinessId) return;
    function refreshWorkspaceOnFocus() {
      apiClient
        .getGstWorkspaceContext({ businessId: activeBusinessId! })
        .then((ctx) => {
          setWorkspaceContext(ctx);
          setNextNumberPreview(ctx.nextNumber || null);
          setNextNumberError(ctx.error || null);
        })
        .catch(() => {});
      apiClient
        .listAssets(undefined, { businessId: activeBusinessId! })
        .then((list) => {
          setAssets({
            logo: list.find((a) => a.type === 'LOGO' && a.active) || null,
            stamp: list.find((a) => a.type === 'STAMP' && a.active) || null,
            signature: list.find((a) => a.type === 'SIGNATURE' && a.active) || null,
          });
        })
        .catch(() => {});
    }
    window.addEventListener('focus', refreshWorkspaceOnFocus);
    return () => window.removeEventListener('focus', refreshWorkspaceOnFocus);
  }, [activeBusinessId]);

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

  // Debounced live availability check for editable draft invoice number
  const hasNumberCandidate =
    invoiceStatus === 'DRAFT' && Boolean(activeBusinessId) && Boolean(customInvoiceNumber.trim());

  useEffect(() => {
    const candidate = customInvoiceNumber.trim();
    if (invoiceStatus !== 'DRAFT' || !activeBusinessId || !candidate) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setCheckingNumber(true);
      try {
        const res = await apiClient.checkGstInvoiceNumberAvailability(
          candidate,
          persistedId || undefined,
          { businessId: activeBusinessId, signal: controller.signal }
        );
        if (!controller.signal.aborted) {
          setNumberAvailability(res.available);
        }
      } catch {
        if (!controller.signal.aborted) {
          setNumberAvailability(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setCheckingNumber(false);
        }
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeBusinessId, customInvoiceNumber, invoiceStatus, persistedId]);

  const effectiveCheckingNumber = hasNumberCandidate ? checkingNumber : false;
  const effectiveNumberAvailability = hasNumberCandidate ? numberAvailability : null;

  const handleQuickAddProduct = useCallback(
    (product: Product) => {
      setItemRows((prev) => applyCatalogueQuickAdd(prev, product));
      setIsDirty(true);
    },
    []
  );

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

    const hasSignatoryAsset = Boolean(
      workspaceContext?.assets?.authorizedSignatureReady ??
        (assets.signature?.secureUrl || assets.stamp?.secureUrl)
    );

    const hasCompleteBusinessBank = Boolean(
      workspaceContext
        ? workspaceContext.bankDetailsComplete
        : business?.bankDetails?.bankName &&
            business?.bankDetails?.accountHolderName &&
            business?.bankDetails?.accountNumber &&
            business?.bankDetails?.ifsc
    );

    if (requireFinalizeChecks) {
      if (!selectedCustomerId) {
        return { ok: false, error: 'Please select a customer before finalizing this GST invoice.' };
      }
      if (invoiceStatus === 'DRAFT' && !customInvoiceNumber.trim()) {
        return { ok: false, error: 'Invoice number is required before finalizing this GST invoice.' };
      }
      if (invoiceStatus === 'DRAFT' && effectiveNumberAvailability === false) {
        return {
          ok: false,
          error: `GST invoice number ${customInvoiceNumber.trim()} is already in use. Choose another number.`,
        };
      }
      if (!hasCompleteBusinessBank && !selectedBankAccountId) {
        return {
          ok: false,
          error:
            'Business bank details must be configured under Settings → Business Profile before finalizing.',
        };
      }
      if (!hasSignatoryAsset) {
        return {
          ok: false,
          error:
            'An active signature or stamp asset is required in Branding settings before finalization.',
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
      ...(invoiceStatus === 'FINALIZED' && selectedBankAccountId
        ? { selectedBankAccountId }
        : {}),
      ...(invoiceStatus === 'DRAFT'
        ? { customInvoiceNumber: customInvoiceNumber.trim() || null }
        : {}),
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
        ...(customInvoiceNumber.trim()
          ? { customInvoiceNumber: customInvoiceNumber.trim() }
          : {}),
        ...(selectedBankAccountId ? { selectedBankAccountId } : {}),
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

  const hasEnteredLineContent = useMemo(
    () =>
      itemRows.some(
        (r) =>
          Boolean(r.description.trim()) ||
          Boolean(r.enteredPriceInput.trim()) ||
          Boolean(r.hsnSac.trim())
      ),
    [itemRows]
  );

  // Construct structured preview data keeping entered items rendered during debounce/recalc
  const previewData = useMemo<GstStructuredPreviewData>(() => {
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

    let previewItems: GstInvoiceItem[];
    if (isCalculationSynced && calcState.result) {
      previewItems = calcState.result.items;
    } else if (invoiceStatus === 'FINALIZED' && !isDirty && initialInvoice?.items) {
      previewItems = initialInvoice.items;
    } else {
      previewItems = itemRows
        .filter(
          (r) =>
            Boolean(r.description.trim()) ||
            Boolean(r.enteredPriceInput.trim()) ||
            Boolean(r.hsnSac.trim())
        )
        .map((r, idx) => {
          const fallbackCalc = calcState.result?.items?.[idx];
          const { paise } = parseRupeesToPaiseStrict(r.enteredPriceInput);
          const { bps } = parseGstPercentToBps(r.gstPercentInput);
          const qty = Number(r.quantityInput);
          const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
          const rateMinor =
            paise !== null
              ? r.priceIncludesGst && bps !== null && bps > 0
                ? Math.round((paise * 10000) / (10000 + bps))
                : paise
              : fallbackCalc?.unitPriceMinor ?? 0;
          const estTaxable = Math.round(rateMinor * safeQty);
          return {
            productId: r.productId || null,
            type: r.type,
            description: r.description.trim() || '—',
            hsnSac: r.hsnSac.trim() || null,
            uom: r.uom.trim() || 'Nos',
            quantity: safeQty,
            enteredUnitPriceMinor: paise ?? fallbackCalc?.enteredUnitPriceMinor ?? 0,
            unitPriceMinor: rateMinor,
            gstRateBps: bps ?? fallbackCalc?.gstRateBps ?? 1800,
            priceIncludesGst: r.priceIncludesGst,
            taxableAmountMinor:
              fallbackCalc && paise === null ? fallbackCalc.taxableAmountMinor : estTaxable,
            taxes: fallbackCalc?.taxes || [],
            taxAmountMinor: fallbackCalc?.taxAmountMinor || 0,
            lineTotalMinor: fallbackCalc?.lineTotalMinor || estTaxable,
          };
        });
    }

    const previewTotals =
      isCalculationSynced && calcState.result
        ? calcState.result.totals
        : invoiceStatus === 'FINALIZED' && !isDirty && initialInvoice?.totals
        ? initialInvoice.totals
        : calcState.result?.totals || null;

    const previewWords =
      isCalculationSynced && calcState.result
        ? calcState.result.amountInWords
        : calcState.result?.amountInWords || initialInvoice?.amountInWords || '';

    const previewTaxWords =
      isCalculationSynced && calcState.result
        ? calcState.result.gstMetadata?.totalTaxInWords || null
        : calcState.result?.gstMetadata?.totalTaxInWords ||
          initialInvoice?.gstMetadata?.totalTaxInWords ||
          null;

    const resolvedBizBankSnap: GstBankAccountSnapshot | null = workspaceContext?.bankDetails
      ? workspaceContext.bankDetails
      : business?.bankDetails
      ? {
          paymentAccountId: null,
          bankName: business.bankDetails.bankName || null,
          accountHolderName: business.bankDetails.accountHolderName || null,
          accountNumber: business.bankDetails.accountNumber || null,
          ifsc: business.bankDetails.ifsc || null,
          branch: business.bankDetails.branch || null,
        }
      : null;

    const bankDetailsSnap =
      invoiceStatus === 'FINALIZED'
        ? initialInvoice?.bankAccountSnapshot || resolvedBizBankSnap
        : resolvedBizBankSnap || initialInvoice?.bankAccountSnapshot || null;

    const assetSnap =
      invoiceStatus === 'FINALIZED' && initialInvoice?.assetSnapshot
        ? initialInvoice.assetSnapshot
        : workspaceContext?.assets
        ? {
            logo: workspaceContext.assets.logo,
            stamp: workspaceContext.assets.stamp,
            signature: workspaceContext.assets.signature,
          }
        : {
            logo: assets.logo ? { secureUrl: assets.logo.secureUrl } : null,
            stamp: assets.stamp ? { secureUrl: assets.stamp.secureUrl } : null,
            signature: assets.signature ? { secureUrl: assets.signature.secureUrl } : null,
          };

    return {
      status: invoiceStatus,
      invoiceNumber:
        initialInvoice?.invoiceNumber ||
        (customInvoiceNumber.trim() ? customInvoiceNumber.trim().toUpperCase() : null) ||
        workspaceContext?.nextNumber ||
        nextNumberPreview ||
        null,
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
      cancellationReason: initialInvoice?.cancellationReason || null,
    };
  }, [
    assets,
    business,
    calcState.result,
    customInvoiceNumber,
    customerSnapshot,
    dueDate,
    initialInvoice,
    invoiceDate,
    invoiceStatus,
    isCalculationSynced,
    isDirty,
    itemRows,
    nextNumberPreview,
    notes,
    paymentTerms,
    placeOfSupplyStateCode,
    termsAndConditions,
    workspaceContext,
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
            customInvoiceNumber={customInvoiceNumber}
            invoiceSeriesPrefix={workspaceContext?.prefix || null}
            nextNumberPreview={nextNumberPreview}
            nextNumberError={nextNumberError}
            checkingNumber={effectiveCheckingNumber}
            numberAvailability={effectiveNumberAvailability}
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
            customers={customers}
            selectedCustomerId={selectedCustomerId}
            onSelectCustomer={handleSelectCustomer}
            onOpenNewCustomer={() => setCreateCustomerModalOpen(true)}
            onCustomInvoiceNumberChange={(v) => {
              hasEditedInvoiceNumberRef.current = true;
              setCustomInvoiceNumber(v.toUpperCase());
              markDirty();
            }}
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
            selectedCustomerId={selectedCustomerId}
            customerSnapshot={customerSnapshot}
            isIssuedOrReported={isIssuedOrReported}
            createModalOpen={createCustomerModalOpen}
            onCloseCreateModal={() => setCreateCustomerModalOpen(false)}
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
            onQuickAddProduct={handleQuickAddProduct}
            onUpdateRow={handleUpdateRow}
            onRemoveRow={handleRemoveRow}
          />

          <GstBankAccountSection
            businessBankDetails={
              workspaceContext?.bankDetails ||
              (business?.bankDetails
                ? {
                    paymentAccountId: null,
                    bankName: business.bankDetails.bankName || null,
                    accountHolderName: business.bankDetails.accountHolderName || null,
                    accountNumber: business.bankDetails.accountNumber || null,
                    ifsc: business.bankDetails.ifsc || null,
                    branch: business.bankDetails.branch || null,
                  }
                : null)
            }
            bankDetailsComplete={Boolean(
              workspaceContext
                ? workspaceContext.bankDetailsComplete
                : business?.bankDetails?.bankName &&
                    business?.bankDetails?.accountHolderName &&
                    business?.bankDetails?.accountNumber &&
                    business?.bankDetails?.ifsc
            )}
            missingBankFields={workspaceContext?.missingBankFields || []}
            frozenBankSnapshot={initialInvoice?.bankAccountSnapshot || null}
            isFinalized={invoiceStatus === 'FINALIZED'}
            hasSignatoryAsset={Boolean(
              workspaceContext?.assets?.authorizedSignatureReady ??
                (assets.signature?.secureUrl || assets.stamp?.secureUrl)
            )}
            frozenSignatureUrl={initialInvoice?.assetSnapshot?.signature?.secureUrl || null}
            frozenStampUrl={initialInvoice?.assetSnapshot?.stamp?.secureUrl || null}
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
                    {editingTermIdx === idx ? (
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={editingTermText}
                          onChange={(e) => setEditingTermText(e.target.value)}
                          aria-label={`Edit term ${idx + 1}`}
                          className="flex-1 px-2.5 py-1 bg-surface-app border border-border-focus rounded text-xs text-text-primary focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const updated = editingTermText.trim();
                            if (updated) {
                              setTermsAndConditions((prev) =>
                                prev.map((item, i) => (i === idx ? updated : item))
                              );
                              markDirty();
                            }
                            setEditingTermIdx(null);
                            setEditingTermText('');
                          }}
                          aria-label="Save term"
                          className="text-success-app hover:opacity-80 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <span>{term}</span>
                    )}
                    <div className="flex items-center gap-2 shrink-0">
                      {editingTermIdx !== idx && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTermIdx(idx);
                            setEditingTermText(term);
                          }}
                          aria-label="Edit term"
                          className="text-text-muted hover:text-primary-700 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (editingTermIdx === idx) {
                            setEditingTermIdx(null);
                            setEditingTermText('');
                          }
                          setTermsAndConditions((prev) => prev.filter((_, i) => i !== idx));
                          markDirty();
                        }}
                        aria-label="Remove term"
                        className="text-text-muted hover:text-danger-app cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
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

        {/* Right Column: Live Structured A4 Preview */}
        <div
          className={`xl:col-span-5 xl:sticky xl:top-4 ${
            mobilePreviewOpen ? 'block' : 'hidden xl:block'
          }`}
        >
          <GstInvoicePreview
            data={previewData}
            title="Live Bill Preview"
            isCalculating={calcState.calculating}
            isTotalsPending={
              hasEnteredLineContent &&
              !isCalculationSynced &&
              !(invoiceStatus === 'FINALIZED' && !isDirty)
            }
            numberUnavailableReason={nextNumberError}
          />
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
