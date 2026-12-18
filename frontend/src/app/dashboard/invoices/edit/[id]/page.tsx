'use client';

import { useEffect, useState, useRef, use } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useDashboard } from '../../../layout';
import { apiClient } from '../../../../../lib/api/client';
import { Customer, Product, PaymentAccount, PaymentMethod, PaymentProof, ConditionPreset } from '../../../../../lib/api/types';
import InvoicePaper from '../../components/InvoicePaper';
import PaymentProofUploader from '../../components/PaymentProofUploader';
import { FileCheck, Sparkles, Plus, Check, Search } from 'lucide-react';

interface ItemInput {
  productId: string | null;
  type: 'SERVICE' | 'PRODUCT';
  description: string;
  uom: string;
  quantity: number;
  quantityInput?: string;
  unitPriceMinor: number;
  priceFloat: string;
  section: 'ITEM' | 'LABOUR' | 'PART';
}

export default function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { id } = use(params);
  const { activeBusinessId } = useDashboard();

  // Master Data lists
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([]);
  const [productSearch, setProductSearch] = useState('');

  // UI state
  const [loading, setLoading] = useState(true);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editable, setEditable] = useState(true);
  const [invoiceStatus, setInvoiceStatus] = useState<'DRAFT' | 'FINALIZED' | 'CANCELLED'>('DRAFT');
  const [existingPaidAmountMinor, setExistingPaidAmountMinor] = useState(0);
  const [expandPreview, setExpandPreview] = useState(false);
  const [scale, setScale] = useState(1);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  // Form Inputs
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [invoiceDate, setInvoiceDate] = useState('');
  const [invoicePaymentTerms, setInvoicePaymentTerms] = useState<string | null>(null);
  const [items, setItems] = useState<ItemInput[]>([]);
  const [taxOption, setTaxOption] = useState<'NONE' | 'EXCLUSIVE_18' | 'INCLUSIVE_18'>('NONE');
  const [termsAndConditions, setTermsAndConditions] = useState<string[]>([]);
  const [newTermInput, setNewTermInput] = useState('');
  const [availableConditions, setAvailableConditions] = useState<ConditionPreset[]>([]);
  const [conditionSearch, setConditionSearch] = useState('');
  const [conditionCategory, setConditionCategory] = useState<'ALL' | 'INVOICE' | 'GENERAL' | 'AMC'>('ALL');

  // Payment Details states
  const [paymentStatus, setPaymentStatus] = useState<'UNPAID' | 'PAID' | 'PARTIAL'>('UNPAID');
  const [paymentAmount, setPaymentAmount] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [referenceNumber, setReferenceNumber] = useState<string>('');
  const [chequeNumber, setChequeNumber] = useState<string>('');
  const [chequeDate, setChequeDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [chequeBankName, setChequeBankName] = useState<string>('');
  const [paymentProof, setPaymentProof] = useState<PaymentProof | null>(null);
  const [paymentNotes, setPaymentNotes] = useState<string>('');

  // Finalize Confirmation Modal
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);

  // Calculated Totals from Server Preview API
  const [previewTotals, setPreviewTotals] = useState<any>(null);
  const [previewItems, setPreviewItems] = useState<any[]>([]);
  const [amountInWords, setAmountInWords] = useState('');

  // Business & Assets metadata for Live Preview
  const [business, setBusiness] = useState<any>(null);
  const [activeAssets, setActiveAssets] = useState<{ logo: any; stamp: any; signature: any }>({
    logo: null,
    stamp: null,
    signature: null,
  });

  // Custom Invoice Number states
  const [customInvoiceNumber, setCustomInvoiceNumber] = useState('');
  const [invoiceSeries, setInvoiceSeries] = useState('JRE');
  const [isCheckingNumber, setIsCheckingNumber] = useState(false);
  const [numberAvailability, setNumberAvailability] = useState<boolean | null>(null);
  const [numberError, setNumberError] = useState<string | null>(null);

  // Inline Customer Modal state
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [customerSubmitLoading, setCustomerSubmitLoading] = useState(false);
  const [customerErrorMsg, setCustomerErrorMsg] = useState<string | null>(null);
  const [customerForm, setCustomerForm] = useState({
    name: '',
    phone: '',
    email: '',
    line1: '',
    line2: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'India',
    gstin: '',
    pan: '',
  });

  // Fetch invoice details on load
  async function loadInvoiceData() {
    if (!id || !activeBusinessId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const inv = await apiClient.getInvoice(id);
      setInvoiceStatus(inv.status);
      setExistingPaidAmountMinor(inv.paymentSummary?.paidAmountMinor || 0);
      setEditable(true);

      setSelectedCustomerId(inv.customerId || '');
      if (inv.customerId) {
        try {
          const cust = await apiClient.getCustomer(inv.customerId);
          setSelectedCustomer(cust);
        } catch (custErr) {
          console.error('Failed to load selected customer details:', custErr);
          if (inv.customerSnapshot && (inv.customerSnapshot as any).name) {
            setSelectedCustomer(inv.customerSnapshot as any);
          }
        }
      } else if (inv.customerSnapshot && (inv.customerSnapshot as any).name) {
        setSelectedCustomer(inv.customerSnapshot as any);
      }
      setInvoiceDate(new Date(inv.invoiceDate).toISOString().split('T')[0]);
      setInvoicePaymentTerms(inv.paymentTerms || null);

      let initialTaxOption: 'NONE' | 'EXCLUSIVE_18' | 'INCLUSIVE_18' = 'NONE';
      if (inv.taxMode === 'EXCLUSIVE' && inv.defaultTaxRateBps === 1800) {
        initialTaxOption = 'EXCLUSIVE_18';
      } else if (inv.taxMode === 'INCLUSIVE' && inv.defaultTaxRateBps === 1800) {
        initialTaxOption = 'INCLUSIVE_18';
      }
      setTaxOption(initialTaxOption);

      // Load draft payment details
      const draftPayment = (inv as any).draftPaymentDetails;
      if (draftPayment) {
        setPaymentStatus(draftPayment.status || (inv.paymentSummary?.status === 'PAID' ? 'PAID' : (inv.paymentSummary?.status === 'PARTIALLY_PAID' ? 'PARTIAL' : 'UNPAID')));
        setPaymentAmount(draftPayment.amount ? String(draftPayment.amount) : (draftPayment.amountMinor ? (draftPayment.amountMinor / 100).toFixed(2) : ''));
        setPaymentMethod(draftPayment.method || 'CASH');
        setSelectedAccountId(draftPayment.paymentAccountId || '');
        if (draftPayment.paymentDate) setPaymentDate(new Date(draftPayment.paymentDate).toISOString().split('T')[0]);
        if (draftPayment.referenceNumber) setReferenceNumber(draftPayment.referenceNumber);
        if (draftPayment.chequeDetails?.chequeNumber) setChequeNumber(draftPayment.chequeDetails.chequeNumber);
        if (draftPayment.chequeDetails?.chequeDate) setChequeDate(new Date(draftPayment.chequeDetails.chequeDate).toISOString().split('T')[0]);
        if (draftPayment.chequeDetails?.bankName) setChequeBankName(draftPayment.chequeDetails.bankName);
        if (draftPayment.proof) setPaymentProof(draftPayment.proof);
        if (draftPayment.notes) setPaymentNotes(draftPayment.notes);
      } else {
        setPaymentStatus(inv.paymentSummary?.status === 'PAID' ? 'PAID' : (inv.paymentSummary?.status === 'PARTIALLY_PAID' ? 'PARTIAL' : 'UNPAID'));
        if (inv.paymentSummary?.paidAmountMinor && inv.paymentSummary.paidAmountMinor > 0) {
          setPaymentAmount((inv.paymentSummary.paidAmountMinor / 100).toFixed(2));
        }
      }

      setCustomInvoiceNumber(inv.invoiceNumber || '');
      if (!inv.invoiceNumber) {
        try {
          const nextData = await apiClient.getNextInvoiceNumber();
          setCustomInvoiceNumber(nextData.invoiceNumber);
          setInvoiceSeries(nextData.series);
          setNumberAvailability(true);
        } catch (err) {}
      }

      // Load items mapping sections
      const loadedItems: ItemInput[] = inv.items.map((it) => ({
        productId: it.productId,
        type: it.type,
        description: it.description,
        uom: it.uom || '',
        quantity: it.quantity,
        quantityInput: String(it.quantity),
        unitPriceMinor: it.unitPriceMinor,
        priceFloat: (it.unitPriceMinor / 100).toFixed(2),
        section: it.section || (it.type === 'SERVICE' ? 'LABOUR' : 'ITEM'),
      }));
      setItems(loadedItems);
      if (Array.isArray((inv as any).termsAndConditions) && (inv as any).termsAndConditions.length > 0) {
        setTermsAndConditions((inv as any).termsAndConditions);
      }

    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to load invoice draft');
    } finally {
      setLoading(false);
    }
  }

  // Debounced live availability check for draft invoice number edits
  useEffect(() => {
    if (!editable || !customInvoiceNumber.trim()) {
      setNumberAvailability(null);
      setNumberError(null);
      return;
    }

    setIsCheckingNumber(true);
    setNumberError(null);

    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.checkInvoiceNumberAvailability(customInvoiceNumber, id as string);
        setNumberAvailability(res.available);
        if (!res.available) {
          setNumberError(`Invoice number ${res.invoiceNumber} is already in use`);
        } else {
          setNumberError(null);
        }
      } catch (err) {
        console.error('Error checking invoice number availability:', err);
      } finally {
        setIsCheckingNumber(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [customInvoiceNumber, editable, id]);

  // Load customer lists
  async function loadCustomers(search = '') {
    if (!activeBusinessId) return;
    try {
      const data = await apiClient.listCustomers({ active: true, search, limit: 100 });
      setCustomers(data.customers);
    } catch (err) {
      console.error(err);
    }
  }

  // Load services catalogue
  async function loadProducts(search = '') {
    if (!activeBusinessId) return;
    try {
      const data = await apiClient.listProducts({ active: true, search });
      setProducts(data.products);
    } catch (err) {
      console.error(err);
    }
  }

  // Load active payment accounts
  async function loadPaymentAccounts() {
    if (!activeBusinessId) return;
    try {
      const accs = await apiClient.listPaymentAccounts({ active: true });
      setPaymentAccounts(accs || []);
    } catch (err) {
      console.error('Failed to load payment accounts:', err);
    }
  }

  // Load business branding for preview
  async function loadBusinessAndAssets() {
    if (!activeBusinessId) return;
    try {
      const bizRes: any = await apiClient.get('/business');
      setBusiness(bizRes.business);

      const assetsList = await apiClient.listAssets();
      const logo = assetsList.find((a) => a.type === 'LOGO' && a.active);
      const stamp = assetsList.find((a) => a.type === 'STAMP' && a.active);
      const signature = assetsList.find((a) => a.type === 'SIGNATURE' && a.active);
      setActiveAssets({ logo, stamp, signature });
    } catch (err) {
      console.error(err);
    }
  }

  // Load condition presets from Condition Menu
  async function loadConditions() {
    if (!activeBusinessId) return;
    try {
      const res: any = await apiClient.get('/conditions');
      const list = res?.conditions || res?.data?.conditions || (Array.isArray(res) ? res : []);
      setAvailableConditions(list);
    } catch (err) {
      console.error('Failed to load conditions:', err);
    }
  }

  useEffect(() => {
    loadInvoiceData();
    loadCustomers();
    loadProducts();
    loadPaymentAccounts();
    loadBusinessAndAssets();
    loadConditions();
  }, [id, activeBusinessId]);

  // Sync grand total with payment amount when in PAID mode
  const currentGrandTotal = previewTotals ? (previewTotals.grandTotalMinor / 100) : 0;
  useEffect(() => {
    if (paymentStatus === 'PAID') {
      setPaymentAmount(currentGrandTotal > 0 ? currentGrandTotal.toFixed(2) : '');
    } else if (paymentStatus === 'UNPAID') {
      setPaymentAmount('');
    }
  }, [paymentStatus, currentGrandTotal]);

  // Auto-fit A4 Paper scaling
  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    const resizeObserver = new ResizeObserver((entries) => {
      for (let entry of entries) {
        const containerWidth = entry.contentRect.width;
        const canonicalWidth = 794;
        const newScale = Math.min(1, containerWidth / canonicalWidth);
        setScale(newScale);
      }
    });
    resizeObserver.observe(el);
    return () => resizeObserver.disconnect();
  }, [loading]);

  function handleAddItemFromProduct(product: Product, section: 'ITEM' | 'LABOUR' | 'PART' = 'ITEM') {
    const prodId = product.id || (product as any)._id;
    setItems((prev) => {
      const existingIdx = prev.findIndex(
        (it) =>
          (it.productId && prodId && it.productId === prodId && it.section === section) ||
          (it.description === product.name && it.section === section)
      );

      if (existingIdx !== -1) {
        const next = [...prev];
        const currentQty = Number(next[existingIdx].quantity) || 1;
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: currentQty + 1,
          quantityInput: String(currentQty + 1),
        };
        return next;
      }

      const priceFloat = (product.defaultPriceMinor / 100).toFixed(2);
      return [
        ...prev,
        {
          productId: prodId,
          type: product.type || (section === 'LABOUR' ? 'SERVICE' : 'PRODUCT'),
          description: product.name,
          uom: product.uom || 'JOB',
          quantity: 1,
          quantityInput: '1',
          unitPriceMinor: product.defaultPriceMinor,
          priceFloat,
          section,
        },
      ];
    });
  }

  function handleAddCustomItem(section: 'ITEM' | 'LABOUR' | 'PART' = 'ITEM') {
    setItems((prev) => [
      ...prev,
      {
        productId: null,
        type: section === 'LABOUR' ? 'SERVICE' : 'PRODUCT',
        description: '',
        uom: 'JOB',
        quantity: 1,
        quantityInput: '1',
        unitPriceMinor: 0,
        priceFloat: '',
        section,
      },
    ]);
  }

  function handleUpdateItem(index: number, fields: Partial<ItemInput>) {
    setItems((prev) => {
      const next = [...prev];
      const current = { ...next[index], ...fields };

      if (fields.quantityInput !== undefined) {
        const val = parseFloat(fields.quantityInput);
        current.quantityInput = fields.quantityInput;
        current.quantity = isNaN(val) || val <= 0 ? 0 : val;
      } else if (fields.quantity !== undefined) {
        const val = typeof fields.quantity === 'number' ? fields.quantity : parseFloat(String(fields.quantity));
        current.quantity = isNaN(val) || val <= 0 ? 0 : val;
        current.quantityInput = current.quantity > 0 ? String(current.quantity) : '';
      }

      if (fields.priceFloat !== undefined) {
        const parsed = parseFloat(fields.priceFloat);
        current.unitPriceMinor = isNaN(parsed) ? 0 : Math.round(parsed * 100);
      }

      next[index] = current;
      return next;
    });
  }

  function handleRemoveItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }

  // Real-time calculation preview
  useEffect(() => {
    if (items.length === 0) {
      setPreviewTotals(null);
      setPreviewItems([]);
      setAmountInWords('');
      return;
    }

    let mappedTaxMode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE' = 'NONE';
    let mappedTaxRateBps = 0;
    if (taxOption === 'EXCLUSIVE_18') {
      mappedTaxMode = 'EXCLUSIVE';
      mappedTaxRateBps = 1800;
    } else if (taxOption === 'INCLUSIVE_18') {
      mappedTaxMode = 'INCLUSIVE';
      mappedTaxRateBps = 1800;
    }

    const payload = {
      customerId: selectedCustomerId || null,
      invoiceDate,
      items: items.map((it) => ({
        productId: it.productId || null,
        type: it.type || 'PRODUCT',
        description: (it.description || '').trim() || 'Item',
        uom: (it.uom || 'JOB').trim(),
        quantity: Number(it.quantity) || 0,
        unitPriceMinor: Number(it.unitPriceMinor) || 0,
        section: it.section,
      })),
      taxMode: mappedTaxMode,
      defaultTaxRateBps: mappedTaxRateBps,
      discount: { type: 'NONE', value: 0 },
    };

    const timer = setTimeout(async () => {
      try {
        const calc = await apiClient.calculatePreview(payload);
        setPreviewTotals(calc.totals);
        setPreviewItems(calc.items);
        setAmountInWords(calc.amountInWords);
      } catch (err) {
        console.error('Real-time calculation error', err);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [items, taxOption, selectedCustomerId, invoiceDate]);

  function handleCustomerChange(customerId: string) {
    setSelectedCustomerId(customerId);
    const c = customers.find((cust) => cust.id === customerId || (cust as any)._id === customerId);
    setSelectedCustomer(c || null);
  }

  function openAddCustomerModal() {
    setEditingCustomerId(null);
    setCustomerForm({
      name: '',
      phone: '',
      email: '',
      line1: '',
      line2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'India',
      gstin: '',
      pan: '',
    });
    setCustomerErrorMsg(null);
    setAddCustomerOpen(true);
  }

  function openEditCustomerModal() {
    if (!selectedCustomer || !selectedCustomerId) return;
    setEditingCustomerId(selectedCustomerId);
    setCustomerForm({
      name: selectedCustomer.name || '',
      phone: selectedCustomer.contact?.phone || '',
      email: selectedCustomer.contact?.email || '',
      line1: selectedCustomer.address?.line1 || '',
      line2: selectedCustomer.address?.line2 || '',
      city: selectedCustomer.address?.city || '',
      state: selectedCustomer.address?.state || '',
      postalCode: selectedCustomer.address?.postalCode || '',
      country: selectedCustomer.address?.country || 'India',
      gstin: selectedCustomer.taxProfile?.gstin || '',
      pan: selectedCustomer.taxProfile?.pan || '',
    });
    setCustomerErrorMsg(null);
    setAddCustomerOpen(true);
  }

  async function handleSaveCustomerModal(e: React.FormEvent) {
    e.preventDefault();
    if (!activeBusinessId) return;
    setCustomerSubmitLoading(true);
    setCustomerErrorMsg(null);

    const payload = {
      name: customerForm.name.trim(),
      contact: {
        phone: customerForm.phone.trim() || null,
        email: customerForm.email.trim() || null,
      },
      address: {
        line1: customerForm.line1.trim() || null,
        line2: customerForm.line2.trim() || null,
        city: customerForm.city.trim() || null,
        state: customerForm.state.trim() || null,
        postalCode: customerForm.postalCode.trim() || null,
        country: customerForm.country,
      },
      taxProfile: {
        gstin: customerForm.gstin.trim() || null,
        pan: customerForm.pan.trim() || null,
      },
    };

    try {
      if (editingCustomerId) {
        const updated = await apiClient.updateCustomer(editingCustomerId, payload);
        await loadCustomers();
        setSelectedCustomer(updated);
      } else {
        const created = await apiClient.createCustomer({ ...payload, notes: null });
        await loadCustomers();
        setSelectedCustomerId(created.id || (created as any)._id);
        setSelectedCustomer(created);
      }
      setAddCustomerOpen(false);
      setEditingCustomerId(null);
    } catch (err: any) {
      setCustomerErrorMsg(err.message || (editingCustomerId ? 'Failed updating customer' : 'Failed creating customer'));
    } finally {
      setCustomerSubmitLoading(false);
    }
  }

  // Filter accounts for selected payment method
  const matchingAccounts = paymentAccounts.filter((a) => {
    if (paymentMethod === 'UPI' || paymentMethod === 'QR_CODE') return a.type === 'UPI';
    if (paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE') return a.type === 'BANK';
    if (paymentMethod === 'CASH') return a.type === 'CASH';
    return false;
  });

  const selectedAccount = paymentAccounts.find((a) => a.id === selectedAccountId || (a as any)._id === selectedAccountId);

  // Compute live Payment Summary
  const invoiceTotalRupees = currentGrandTotal;
  const paymentNowRupees = paymentStatus === 'PAID'
    ? invoiceTotalRupees
    : paymentStatus === 'PARTIAL'
      ? (parseFloat(paymentAmount) || 0)
      : 0;
  const outstandingRupees = Math.max(0, invoiceTotalRupees - paymentNowRupees);

  // Submit Draft Update or Finalize
  async function handleSubmit(e?: React.FormEvent, shouldFinalize: boolean = false) {
    if (e) e.preventDefault();
    if (!editable) return;
    if (!selectedCustomerId) {
      setErrorMsg('Please select a customer for this invoice');
      return;
    }
    if (items.length === 0) {
      setErrorMsg('Please add at least one item, labour, or part to the invoice');
      return;
    }
    for (let idx = 0; idx < items.length; idx++) {
      if (!items[idx].quantity || Number(items[idx].quantity) <= 0) {
        setErrorMsg(`Item ${idx + 1}: Quantity must be greater than zero`);
        return;
      }
    }

    if (paymentStatus === 'PARTIAL') {
      const pAmount = parseFloat(paymentAmount);
      if (isNaN(pAmount) || pAmount <= 0) {
        setErrorMsg('Please enter a valid partial payment amount greater than ₹0');
        return;
      }
      if (pAmount >= invoiceTotalRupees) {
        setErrorMsg(`Partial payment amount ₹${pAmount.toFixed(2)} must be less than invoice total ₹${invoiceTotalRupees.toFixed(2)}`);
        return;
      }
    }

    if (paymentStatus === 'PAID' || paymentStatus === 'PARTIAL') {
      if ((paymentMethod === 'UPI' || paymentMethod === 'QR_CODE') && !selectedAccountId) {
        setErrorMsg('Please select a receiving UPI account');
        return;
      }
      if ((paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE') && !selectedAccountId) {
        setErrorMsg('Please select a receiving / deposit bank account');
        return;
      }
      if (paymentMethod === 'CHEQUE' && !chequeNumber.trim()) {
        setErrorMsg('Please enter the cheque number');
        return;
      }
    }

    if (editable) {
      if (!customInvoiceNumber.trim()) {
        setErrorMsg('Invoice number cannot be empty.');
        setSubmitLoading(false);
        setConfirmFinalizeOpen(false);
        return;
      }
      if (numberAvailability === false) {
        setErrorMsg(`Invoice number ${customInvoiceNumber} is already in use. Please choose another number.`);
        setSubmitLoading(false);
        setConfirmFinalizeOpen(false);
        return;
      }
    }

    setSubmitLoading(true);
    setErrorMsg(null);

    let mappedTaxMode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE' = 'NONE';
    let mappedTaxRateBps = 0;
    if (taxOption === 'EXCLUSIVE_18') {
      mappedTaxMode = 'EXCLUSIVE';
      mappedTaxRateBps = 1800;
    } else if (taxOption === 'INCLUSIVE_18') {
      mappedTaxMode = 'INCLUSIVE';
      mappedTaxRateBps = 1800;
    }

    let paymentPayload: any = null;
    if (paymentStatus === 'PAID' || paymentStatus === 'PARTIAL') {
      paymentPayload = {
        status: paymentStatus,
        amount: paymentNowRupees,
        amountMinor: Math.round(paymentNowRupees * 100),
        method: paymentMethod,
        paymentAccountId: selectedAccountId || null,
        paymentDate,
        paidAt: paymentDate ? new Date(paymentDate).toISOString() : undefined,
        referenceNumber: referenceNumber.trim() || undefined,
        chequeDetails: paymentMethod === 'CHEQUE' ? {
          chequeNumber: chequeNumber.trim(),
          chequeDate: chequeDate ? new Date(chequeDate).toISOString() : undefined,
          bankName: chequeBankName.trim() || undefined,
        } : undefined,
        proof: paymentProof || undefined,
        notes: paymentNotes.trim() || undefined,
      };
    }

    const payload = {
      customerId: selectedCustomerId,
      invoiceDate,
      items: items.map((it) => ({
        productId: it.productId || null,
        type: it.type || 'PRODUCT',
        description: (it.description || '').trim(),
        uom: (it.uom || 'JOB').trim(),
        quantity: Number(it.quantity) || 0,
        unitPriceMinor: Number(it.unitPriceMinor) || 0,
        section: it.section,
      })),
      taxMode: mappedTaxMode,
      defaultTaxRateBps: mappedTaxRateBps,
      discount: { type: 'NONE', value: 0 },
      paymentTerms: invoicePaymentTerms ?? undefined,
      notes: undefined,
      termsAndConditions: termsAndConditions.map((t) => (t || '').toUpperCase().trim()).filter(Boolean),
      paymentStatus,
      payment: paymentPayload,
      customInvoiceNumber: customInvoiceNumber.trim(),
    };

    try {
      await apiClient.updateInvoice(id, payload);

      if (shouldFinalize && invoiceStatus === 'DRAFT') {
        await apiClient.finalizeInvoice(id, { payment: paymentPayload, customInvoiceNumber: customInvoiceNumber.trim() });
        router.push(`/dashboard/invoices/detail/${id}`);
      } else {
        router.push(`/dashboard/invoices/detail/${id}`);
      }
    } catch (err: any) {
      const serverMsg = err.details?.message || err.message || 'Failed updating invoice';
      setErrorMsg(serverMsg);
      setSubmitLoading(false);
      setConfirmFinalizeOpen(false);
    }
  }

  function renderInvoicePaper() {
    const sourceItems =
      previewItems.length === items.length && previewItems.length > 0
        ? previewItems.map((it: any, idx: number) => ({
            ...it,
            uom: items[idx]?.uom ?? it.uom,
          }))
        : items;

    const formattedPreviewItems = sourceItems.map((it: any) => ({
      description: it.description,
      uom: it.uom,
      quantity: it.quantity,
      unitPrice: (it.unitPriceMinor || 0) / 100,
      amount: ((it.quantity || 0) * (it.unitPriceMinor || 0)) / 100,
      type: it.type,
    }));

    const partsTotal = formattedPreviewItems.filter((it: any) => it.type === 'PRODUCT').reduce((sum: number, it: any) => sum + it.amount, 0);
    const laborTotal = formattedPreviewItems.filter((it: any) => it.type === 'SERVICE').reduce((sum: number, it: any) => sum + it.amount, 0);
    const taxTotal = (previewTotals ? previewTotals.taxTotalMinor / 100 : 0);
    const grandTotal = (previewTotals ? previewTotals.grandTotalMinor / 100 : (partsTotal + laborTotal + taxTotal));
    const rounding = grandTotal - (partsTotal + laborTotal + taxTotal);

    return (
      <InvoicePaper
        invoice={{
          invoiceNumber: customInvoiceNumber.trim() || 'DRAFT',
          invoiceDate: invoiceDate || new Date(),
          paymentTerms: ((invoicePaymentTerms || business?.invoiceSettings?.defaultPaymentTerms || 'WITHIN 15 DAYS CLEAR PAYMENT') as string).toUpperCase(),
          amountInWords: amountInWords || 'Zero Rupees Only',
          termsAndConditions: termsAndConditions.map((t) => (t || '').toUpperCase()),
        }}
        business={business as any}
        customer={selectedCustomer || { name: 'Customer Name', address: { line1: 'Customer Address' } }}
        items={formattedPreviewItems}
        totals={{
          partsTotal,
          laborTotal,
          discount: 0,
          taxTotal,
          rounding,
          grandTotal,
          subtotal: partsTotal + laborTotal,
        }}
        assets={activeAssets}
        isDraft={invoiceStatus === 'DRAFT'}
      />
    );
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-700"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">
            {invoiceStatus === 'DRAFT' ? 'Edit Draft Bill' : `Edit Bill — ${customInvoiceNumber || 'Invoice'}`}
          </h1>
          <p className="text-xs text-text-secondary mt-1">
            {invoiceStatus === 'DRAFT'
              ? 'Modify entries and payment details for this unfinalized invoice.'
              : 'Modify entries, items, rates, and customer info. An updated revision and official document will be saved.'}
          </p>
        </div>
        <Link
          href={`/dashboard/invoices/detail/${id}`}
          className="px-4 py-2 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-xl text-xs font-bold text-text-secondary cursor-pointer"
        >
          View Bill Detail →
        </Link>
      </div>

      {errorMsg && (
        <div className="p-4 bg-danger-soft border border-danger-app/20 text-danger-app text-sm rounded-lg font-medium">
          {errorMsg}
        </div>
      )}

      {/* Main Container */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Editor Controls */}
        <div className="xl:col-span-7 space-y-6">
          <div className="space-y-6">

            {/* Customer, Date & Custom Invoice Number */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-text-secondary uppercase">
                      Customer *
                    </label>
                    <div className="flex items-center space-x-2">
                      {selectedCustomerId && selectedCustomer && (
                        <button
                          type="button"
                          disabled={!editable}
                          onClick={openEditCustomerModal}
                          className="text-indigo-600 hover:text-indigo-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Edit Customer
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!editable}
                        onClick={openAddCustomerModal}
                        className="text-primary-700 hover:text-primary-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        + Add Customer
                      </button>
                    </div>
                  </div>
                  <div className="relative">
                    <select
                      value={selectedCustomerId}
                      onChange={(e) => handleCustomerChange(e.target.value)}
                      disabled={!editable}
                      required
                      className="w-full pl-3 pr-8 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none appearance-none cursor-pointer font-semibold disabled:opacity-50"
                    >
                      <option value="">-- Choose Customer --</option>
                      {selectedCustomerId && selectedCustomer && !customers.some((c) => (c.id || (c as any)._id) === selectedCustomerId) && (
                        <option value={selectedCustomerId}>
                          {selectedCustomer.name} {selectedCustomer.contact?.phone ? `(${selectedCustomer.contact.phone})` : ''}
                        </option>
                      )}
                      {customers.map((c) => (
                        <option key={c.id || (c as any)._id} value={c.id || (c as any)._id}>
                          {c.name} {c.contact?.phone ? `(${c.contact.phone})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase mb-1">
                    Invoice Date *
                  </label>
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    disabled={!editable}
                    required
                    className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none font-semibold disabled:opacity-50"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-text-secondary uppercase">
                      Invoice Number {!editable && <span className="text-text-muted text-[10px] font-normal lowercase ml-1">(🔒 Locked)</span>}
                    </label>
                    <span className="text-[10px] font-bold text-primary-700 bg-primary-50 px-1.5 py-0.5 rounded border border-primary-200">
                      Series: {invoiceSeries}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={customInvoiceNumber}
                    onChange={(e) => setCustomInvoiceNumber(e.target.value)}
                    disabled={!editable}
                    required
                    className={`w-full px-3 py-2 bg-surface-app border rounded-lg text-sm text-text-primary focus:outline-none font-bold tracking-wide disabled:opacity-75 disabled:bg-surface-2-app ${
                      numberAvailability === false ? 'border-danger-app focus:ring-1 focus:ring-danger-app' : 'border-border-app'
                    }`}
                    placeholder="e.g. JRE-356"
                  />
                  <div className="mt-1 flex items-center justify-between text-[11px]">
                    <span className="text-text-muted">
                      {editable ? 'Auto-generated. Editable.' : '🔒 Locked after finalization.'}
                    </span>
                    {editable && (
                      isCheckingNumber ? (
                        <span className="text-text-muted italic">Checking...</span>
                      ) : numberAvailability === true ? (
                        <span className="text-emerald-600 font-bold">✓ Available</span>
                      ) : numberAvailability === false ? (
                        <span className="text-danger-app font-bold">✕ Already used</span>
                      ) : null
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Product Search / Catalogue Selector */}
            {editable && (
              <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
                <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide border-b border-border-light pb-2">
                  Add Items from Catalogue
                </h3>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search catalogue items or service jobs..."
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 divide-y divide-border-light">
                  {products
                    .filter((p) => p.name.toLowerCase().includes(productSearch.toLowerCase()))
                    .map((p) => (
                      <div key={p.id || (p as any)._id} className="pt-1.5 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold text-text-primary">{p.name}</span>
                          <span className="text-text-secondary ml-2">₹{(p.defaultPriceMinor / 100).toFixed(2)}</span>
                        </div>
                        <div className="flex space-x-1">
                          <button
                            type="button"
                            onClick={() => handleAddItemFromProduct(p, 'ITEM')}
                            className="px-2 py-1 bg-surface-2-app hover:bg-surface-app border border-border-app rounded text-[10px] font-bold text-text-primary cursor-pointer"
                          >
                            + Item
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAddItemFromProduct(p, 'LABOUR')}
                            className="px-2 py-1 bg-surface-2-app hover:bg-surface-app border border-border-app rounded text-[10px] font-bold text-text-primary cursor-pointer"
                          >
                            + Labour
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAddItemFromProduct(p, 'PART')}
                            className="px-2 py-1 bg-surface-2-app hover:bg-surface-app border border-border-app rounded text-[10px] font-bold text-text-primary cursor-pointer"
                          >
                            + Part
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Section 1: Main Items */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-border-light pb-2">
                <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide">
                  Items / Products
                </h3>
                {editable && (
                  <button
                    type="button"
                    onClick={() => handleAddCustomItem('ITEM')}
                    className="text-primary-700 hover:text-primary-800 text-xs font-bold cursor-pointer"
                  >
                    + Add Custom Item
                  </button>
                )}
              </div>

              {items.filter(it => it.section === 'ITEM').length === 0 ? (
                <p className="text-xs text-text-muted italic py-2">No main items added.</p>
              ) : (
                <div className="space-y-3">
                  {items.map((it, idx) => {
                    if (it.section !== 'ITEM') return null;
                    return (
                      <div key={idx} className="flex flex-col sm:grid sm:grid-cols-12 gap-2.5 items-center bg-surface-2-app/20 p-3 rounded-lg border border-border-app">
                        <div className="w-full sm:col-span-5">
                          <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Item Description</label>
                          <input
                            type="text"
                            placeholder="Description"
                            value={it.description}
                            disabled={!editable}
                            onChange={(e) => handleUpdateItem(idx, { description: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm font-semibold disabled:opacity-50"
                            required
                          />
                        </div>
                        <div className="w-full flex items-center gap-2 sm:contents">
                          <div className="flex-1 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Qty &amp; Unit</label>
                            <div className="flex gap-1">
                              <input
                                type="number"
                                step="0.001"
                                min="0.001"
                                placeholder="Qty"
                                aria-label={`Item ${idx + 1} quantity`}
                                value={it.quantityInput ?? (it.quantity || '')}
                                disabled={!editable}
                                onChange={(e) => handleUpdateItem(idx, { quantityInput: e.target.value })}
                                className="w-1/2 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-center font-semibold disabled:opacity-50"
                                required
                              />
                              <input
                                type="text"
                                maxLength={16}
                                placeholder="Unit"
                                aria-label={`Item ${idx + 1} unit`}
                                value={it.uom || ''}
                                disabled={!editable}
                                onChange={(e) => handleUpdateItem(idx, { uom: e.target.value })}
                                className="w-1/2 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-center font-medium text-text-secondary disabled:opacity-50"
                                required
                              />
                            </div>
                          </div>
                          <div className="flex-1 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Price (₹)</label>
                            <input
                              type="number"
                              placeholder="Price"
                              value={it.priceFloat || ''}
                              disabled={!editable}
                              onChange={(e) => handleUpdateItem(idx, { priceFloat: e.target.value })}
                              className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-right font-semibold disabled:opacity-50"
                              required
                            />
                          </div>
                          {editable && (
                            <div className="sm:col-span-1 text-center shrink-0 pt-3 sm:pt-0">
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(idx)}
                                className="p-1 text-danger-app hover:text-danger-app/80 font-bold text-base cursor-pointer"
                                title="Remove item"
                              >
                                &times;
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section 2: LABOUR */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-border-light pb-2">
                <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide">
                  Labour / Service
                </h3>
                {editable && (
                  <button
                    type="button"
                    onClick={() => handleAddCustomItem('LABOUR')}
                    className="text-primary-700 hover:text-primary-800 text-xs font-bold cursor-pointer"
                  >
                    + Add Labour
                  </button>
                )}
              </div>

              {items.filter(it => it.section === 'LABOUR').length > 0 && (
                <div className="space-y-3">
                  {items.map((it, idx) => {
                    if (it.section !== 'LABOUR') return null;
                    return (
                      <div key={idx} className="flex flex-col sm:grid sm:grid-cols-12 gap-2.5 items-center bg-surface-2-app/20 p-3 rounded-lg border border-border-app">
                        <div className="w-full sm:col-span-5">
                          <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Labour Description</label>
                          <input
                            type="text"
                            placeholder="Labour description"
                            value={it.description}
                            disabled={!editable}
                            onChange={(e) => handleUpdateItem(idx, { description: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm font-semibold disabled:opacity-50"
                            required
                          />
                        </div>
                        <div className="w-full flex items-center gap-2 sm:contents">
                          <div className="flex-1 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Qty &amp; Unit</label>
                            <div className="flex gap-1">
                              <input
                                type="number"
                                step="0.001"
                                min="0.001"
                                placeholder="Qty"
                                aria-label={`Labour ${idx + 1} quantity`}
                                value={it.quantityInput ?? (it.quantity || '')}
                                disabled={!editable}
                                onChange={(e) => handleUpdateItem(idx, { quantityInput: e.target.value })}
                                className="w-1/2 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-center font-semibold disabled:opacity-50"
                                required
                              />
                              <input
                                type="text"
                                maxLength={16}
                                placeholder="Unit"
                                aria-label={`Labour ${idx + 1} unit`}
                                value={it.uom || ''}
                                disabled={!editable}
                                onChange={(e) => handleUpdateItem(idx, { uom: e.target.value })}
                                className="w-1/2 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-center font-medium text-text-secondary disabled:opacity-50"
                                required
                              />
                            </div>
                          </div>
                          <div className="flex-1 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Amount (₹)</label>
                            <input
                              type="number"
                              placeholder="Amount"
                              value={it.priceFloat || ''}
                              disabled={!editable}
                              onChange={(e) => handleUpdateItem(idx, { priceFloat: e.target.value })}
                              className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-right font-semibold disabled:opacity-50"
                              required
                            />
                          </div>
                          {editable && (
                            <div className="sm:col-span-1 text-center shrink-0 pt-3 sm:pt-0">
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(idx)}
                                className="p-1 text-danger-app hover:text-danger-app/80 font-bold text-base cursor-pointer"
                                title="Remove labour"
                              >
                                &times;
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section 3: PARTS */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-border-light pb-2">
                <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide">
                  Parts
                </h3>
                {editable && (
                  <button
                    type="button"
                    onClick={() => handleAddCustomItem('PART')}
                    className="text-primary-700 hover:text-primary-800 text-xs font-bold cursor-pointer"
                  >
                    + Add Part
                  </button>
                )}
              </div>

              {items.filter(it => it.section === 'PART').length > 0 && (
                <div className="space-y-3">
                  {items.map((it, idx) => {
                    if (it.section !== 'PART') return null;
                    return (
                      <div key={idx} className="flex flex-col sm:grid sm:grid-cols-12 gap-2.5 items-center bg-surface-2-app/20 p-3 rounded-lg border border-border-app">
                        <div className="w-full sm:col-span-5">
                          <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Part Description</label>
                          <input
                            type="text"
                            placeholder="Part description"
                            value={it.description}
                            disabled={!editable}
                            onChange={(e) => handleUpdateItem(idx, { description: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm font-semibold disabled:opacity-50"
                            required
                          />
                        </div>
                        <div className="w-full flex items-center gap-2 sm:contents">
                          <div className="flex-1 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Qty &amp; Unit</label>
                            <div className="flex gap-1">
                              <input
                                type="number"
                                step="0.001"
                                min="0.001"
                                placeholder="Qty"
                                aria-label={`Part ${idx + 1} quantity`}
                                value={it.quantityInput ?? (it.quantity || '')}
                                disabled={!editable}
                                onChange={(e) => handleUpdateItem(idx, { quantityInput: e.target.value })}
                                className="w-1/2 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-center font-semibold disabled:opacity-50"
                                required
                              />
                              <input
                                type="text"
                                maxLength={16}
                                placeholder="Unit"
                                aria-label={`Part ${idx + 1} unit`}
                                value={it.uom || ''}
                                disabled={!editable}
                                onChange={(e) => handleUpdateItem(idx, { uom: e.target.value })}
                                className="w-1/2 px-2 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-center font-medium text-text-secondary disabled:opacity-50"
                                required
                              />
                            </div>
                          </div>
                          <div className="flex-1 sm:col-span-3">
                            <label className="block text-[10px] font-bold text-text-muted uppercase sm:hidden mb-1">Price (₹)</label>
                            <input
                              type="number"
                              placeholder="Price"
                              value={it.priceFloat || ''}
                              disabled={!editable}
                              onChange={(e) => handleUpdateItem(idx, { priceFloat: e.target.value })}
                              className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-sm text-right font-semibold disabled:opacity-50"
                              required
                            />
                          </div>
                          {editable && (
                            <div className="sm:col-span-1 text-center shrink-0 pt-3 sm:pt-0">
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(idx)}
                                className="p-1 text-danger-app hover:text-danger-app/80 font-bold text-base cursor-pointer"
                                title="Remove part"
                              >
                                &times;
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section 4: TAX */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide border-b border-border-light pb-2">
                Tax
              </h3>
              <div className="max-w-xs">
                <select
                  value={taxOption}
                  disabled={!editable}
                  onChange={(e) => setTaxOption(e.target.value as any)}
                  className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary focus:outline-none cursor-pointer font-semibold disabled:opacity-50"
                >
                  <option value="NONE">No Tax</option>
                  <option value="EXCLUSIVE_18">GST 18% (Exclusive)</option>
                  <option value="INCLUSIVE_18">GST 18% (Inclusive)</option>
                </select>
              </div>
            </div>

            {/* Section 5: PAYMENT DETAILS */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-5">
              <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide border-b border-border-light pb-2">
                Payment Details
              </h3>

              {/* 1. Payment Status Selector */}
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase mb-2">
                  Payment Status
                </label>
                <div className="flex space-x-6">
                  <label className="inline-flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      name="paymentStatusRadioEdit"
                      disabled={!editable}
                      checked={paymentStatus === 'UNPAID'}
                      onChange={() => setPaymentStatus('UNPAID')}
                      className="h-4 w-4 text-primary-700 focus:ring-primary-600 cursor-pointer"
                    />
                    <span className="text-sm font-bold text-text-primary">○ Unpaid</span>
                  </label>
                  <label className="inline-flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      name="paymentStatusRadioEdit"
                      disabled={!editable}
                      checked={paymentStatus === 'PAID'}
                      onChange={() => setPaymentStatus('PAID')}
                      className="h-4 w-4 text-primary-700 focus:ring-primary-600 cursor-pointer"
                    />
                    <span className="text-sm font-bold text-text-primary">● Paid</span>
                  </label>
                  <label className="inline-flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      name="paymentStatusRadioEdit"
                      disabled={!editable}
                      checked={paymentStatus === 'PARTIAL'}
                      onChange={() => setPaymentStatus('PARTIAL')}
                      className="h-4 w-4 text-primary-700 focus:ring-primary-600 cursor-pointer"
                    />
                    <span className="text-sm font-bold text-text-primary">◐ Partial</span>
                  </label>
                </div>
              </div>

              {/* Conditional Rendering for Paid or Partial */}
              {(paymentStatus === 'PAID' || paymentStatus === 'PARTIAL') && (
                <div className="space-y-4 pt-3 border-t border-border-light text-xs">

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-text-secondary font-bold uppercase tracking-wider mb-1">
                        Payment Amount (₹) <span className="text-danger-app">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={paymentStatus === 'PARTIAL' ? invoiceTotalRupees - 0.01 : invoiceTotalRupees}
                        required
                        disabled={!editable || paymentStatus === 'PAID'}
                        value={paymentAmount}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                        placeholder={paymentStatus === 'PAID' ? `₹${invoiceTotalRupees.toFixed(2)}` : 'Enter amount'}
                        className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-sm font-bold text-text-primary focus:outline-none focus:border-primary-700 disabled:opacity-75"
                      />
                    </div>

                    <div>
                      <label className="block text-text-secondary font-bold uppercase tracking-wider mb-1">
                        Payment Method <span className="text-danger-app">*</span>
                      </label>
                      <select
                        value={paymentMethod}
                        disabled={!editable}
                        onChange={(e) => {
                          const m = e.target.value as PaymentMethod;
                          setPaymentMethod(m);
                          const matching = paymentAccounts.filter((a) => {
                            if (m === 'UPI' || m === 'QR_CODE') return a.type === 'UPI';
                            if (m === 'BANK_TRANSFER' || m === 'CHEQUE') return a.type === 'BANK';
                            if (m === 'CASH') return a.type === 'CASH';
                            return false;
                          });
                          setSelectedAccountId(matching.length > 0 ? (matching[0].id || (matching[0] as any)._id) : '');
                        }}
                        className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-sm font-bold text-text-primary focus:outline-none cursor-pointer disabled:opacity-50"
                      >
                        <option value="CASH">CASH</option>
                        <option value="UPI">UPI</option>
                        <option value="QR_CODE">QR CODE</option>
                        <option value="BANK_TRANSFER">BANK TRANSFER</option>
                        <option value="CHEQUE">CHEQUE</option>
                      </select>
                    </div>
                  </div>

                  {/* Dynamic Receiving Account */}
                  {(paymentMethod === 'UPI' || paymentMethod === 'QR_CODE' || paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE') && (
                    <div className="bg-surface-2-app/40 p-3.5 rounded-xl border border-border-app space-y-2">
                      <div className="flex justify-between items-center">
                        <label className="block text-text-secondary font-bold uppercase text-[10.5px]">
                          {paymentMethod === 'CHEQUE' ? 'Deposit Bank Account' : 'Receiving Account'}{' '}
                          <span className="text-danger-app">*</span>
                        </label>
                        <Link
                          href="/dashboard/settings/payment-accounts"
                          target="_blank"
                          className="text-[10px] text-primary-700 hover:underline font-bold"
                        >
                          + Manage Accounts
                        </Link>
                      </div>

                      {matchingAccounts.length === 0 ? (
                        <div className="p-2.5 bg-warning-soft border border-warning-app/20 text-warning-app text-xs rounded-lg font-medium">
                          No active {paymentMethod === 'UPI' || paymentMethod === 'QR_CODE' ? 'UPI' : 'Bank'} accounts found. Please add one in{' '}
                          <Link href="/dashboard/settings/payment-accounts" target="_blank" className="underline font-bold">
                            Settings → Payment Accounts
                          </Link>.
                        </div>
                      ) : (
                        <select
                          required
                          disabled={!editable}
                          value={selectedAccountId}
                          onChange={(e) => setSelectedAccountId(e.target.value)}
                          className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-xs font-bold text-text-primary focus:outline-none cursor-pointer disabled:opacity-50"
                        >
                          <option value="">-- Select Receiving Account --</option>
                          {matchingAccounts.map((acc) => (
                            <option key={acc.id || (acc as any)._id} value={acc.id || (acc as any)._id}>
                              {acc.displayName || acc.name}
                            </option>
                          ))}
                        </select>
                      )}

                      {/* Small QR preview */}
                      {paymentMethod === 'QR_CODE' && selectedAccount?.qrAssetUrl && (
                        <div className="p-2.5 bg-white rounded-lg border border-border-app flex items-center space-x-3 mt-2">
                          <img src={selectedAccount.qrAssetUrl} alt="UPI QR" className="w-16 h-16 object-contain rounded border border-gray-200 shadow-xs" />
                          <div>
                            <p className="text-[10px] font-bold text-gray-800 uppercase">Customer Scan QR</p>
                            <p className="text-[11px] font-mono font-bold text-gray-700">{selectedAccount.upiId}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cheque Specific Fields */}
                  {paymentMethod === 'CHEQUE' && (
                    <div className="bg-surface-2-app/40 p-3.5 rounded-xl border border-border-app space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-text-secondary font-bold mb-1">
                            Cheque Number <span className="text-danger-app">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            disabled={!editable}
                            placeholder="e.g. 000123"
                            value={chequeNumber}
                            onChange={(e) => setChequeNumber(e.target.value)}
                            className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-mono font-bold text-text-primary focus:outline-none disabled:opacity-50"
                          />
                        </div>
                        <div>
                          <label className="block text-text-secondary font-bold mb-1">Cheque Date</label>
                          <input
                            type="date"
                            disabled={!editable}
                            value={chequeDate}
                            onChange={(e) => setChequeDate(e.target.value)}
                            className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none disabled:opacity-50"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-text-secondary font-bold mb-1">Issuing Bank Name (Optional)</label>
                        <input
                          type="text"
                          disabled={!editable}
                          placeholder="e.g. State Bank of India"
                          value={chequeBankName}
                          onChange={(e) => setChequeBankName(e.target.value)}
                          className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none disabled:opacity-50"
                        />
                      </div>
                    </div>
                  )}

                  {/* Payment Date & Reference */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-text-secondary font-bold mb-1">
                        Payment Date <span className="text-danger-app">*</span>
                      </label>
                      <input
                        type="date"
                        required
                        disabled={!editable}
                        value={paymentDate}
                        onChange={(e) => setPaymentDate(e.target.value)}
                        className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary focus:outline-none disabled:opacity-50"
                      />
                    </div>

                    {(paymentMethod === 'UPI' || paymentMethod === 'QR_CODE' || paymentMethod === 'BANK_TRANSFER') && (
                      <div>
                        <label className="block text-text-secondary font-bold mb-1">
                          {paymentMethod === 'BANK_TRANSFER' ? 'Bank Ref / UTR #' : 'UPI / Transaction Reference'} (Optional)
                        </label>
                        <input
                          type="text"
                          disabled={!editable}
                          placeholder="e.g. 12-digit UTR or Reference ID"
                          value={referenceNumber}
                          onChange={(e) => setReferenceNumber(e.target.value)}
                          className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs font-mono text-text-primary focus:outline-none disabled:opacity-50"
                        />
                      </div>
                    )}
                  </div>

                  {/* Payment Proof Uploader (Device Upload + Phone QR Upload) */}
                  <PaymentProofUploader
                    proof={paymentProof}
                    onProofChange={setPaymentProof}
                    invoiceId={id}
                    disabled={!editable}
                    metadata={{
                      invoiceNumber: 'Draft Bill',
                      amountMinor: Math.round(paymentNowRupees * 100),
                      method: paymentMethod,
                      customerName: selectedCustomer?.name,
                    }}
                  />

                  {/* Notes */}
                  <div>
                    <label className="block text-text-secondary font-bold mb-1">Payment Notes (Optional)</label>
                    <input
                      type="text"
                      disabled={!editable}
                      placeholder="e.g. Counter payment"
                      value={paymentNotes}
                      onChange={(e) => setPaymentNotes(e.target.value)}
                      className="w-full px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary focus:outline-none disabled:opacity-50"
                    />
                  </div>

                  {/* Live Payment Summary Card */}
                  <div className="bg-surface-2-app/60 border border-border-app rounded-xl p-4 space-y-2 mt-3">
                    <h4 className="text-[10px] font-bold text-text-muted uppercase tracking-wider">
                      Payment Summary
                    </h4>
                    <div className="flex justify-between text-xs">
                      <span className="text-text-secondary">Invoice Total:</span>
                      <span className="font-bold text-text-primary">
                        ₹{invoiceTotalRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-text-secondary">Payment Now:</span>
                      <span className="font-bold text-success-app">
                        ₹{paymentNowRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs border-t border-border-light pt-1.5 font-bold">
                      <span className="text-text-primary">Outstanding Due:</span>
                      <span className="text-danger-app font-black">
                        ₹{outstandingRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                </div>
              )}
            </div>

            {/* Terms & Conditions (With Condition Menu Presets Picker) */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-border-light pb-2">
                <div>
                  <div className="flex items-center gap-2">
                    <FileCheck className="w-5 h-5 text-primary-700" />
                    <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide">
                      Terms &amp; Conditions (Condition Menu)
                    </h3>
                  </div>
                  <p className="text-[11px] text-text-muted mt-0.5">
                    Select standard conditions below or add custom terms in CAPITAL LETTERS.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link
                    href="/dashboard/settings/conditions"
                    target="_blank"
                    className="text-[11px] font-bold text-primary-700 hover:text-primary-800 flex items-center gap-1 cursor-pointer"
                    title="Manage condition presets in settings"
                  >
                    <span>Manage Presets ⚙</span>
                  </Link>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-2-app text-text-secondary border border-border-app">
                    {termsAndConditions.length} {termsAndConditions.length === 1 ? 'Term' : 'Terms'}
                  </span>
                </div>
              </div>

              {/* Condition Menu Presets Selector Panel */}
              {editable && (
                <div className="p-3 bg-surface-2-app/70 border border-border-app rounded-xl space-y-2.5">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-primary-700" />
                      <span className="text-[11px] font-bold text-text-primary uppercase">
                        Select Preset Conditions (Click to Add / Remove):
                      </span>
                    </div>
                    <div className="relative w-full sm:w-44">
                      <Search className="w-3 h-3 text-text-secondary absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={conditionSearch}
                        onChange={(e) => setConditionSearch(e.target.value.toUpperCase())}
                        placeholder="FILTER CONDITIONS..."
                        className="w-full bg-surface-app border border-border-app rounded-lg pl-7 pr-2 py-1 text-[10px] font-bold text-text-primary focus:outline-none uppercase"
                      />
                    </div>
                  </div>

                  {/* Category Filter Pills */}
                  <div className="flex flex-wrap items-center gap-1">
                    {(['ALL', 'INVOICE', 'GENERAL', 'AMC'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setConditionCategory(cat)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                          conditionCategory === cat
                            ? 'bg-primary-700 text-white shadow-xs'
                            : 'bg-surface-app text-text-secondary hover:text-text-primary border border-border-app'
                        }`}
                      >
                        {cat === 'ALL'
                          ? 'ALL'
                          : cat === 'INVOICE'
                          ? 'BILL / INVOICE'
                          : cat === 'GENERAL'
                          ? 'QUOTATION'
                          : 'AMC'}
                      </button>
                    ))}
                  </div>

                  {/* Clickable Preset Chips */}
                  <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto pr-1">
                    {availableConditions
                      .filter((c) => {
                        const matchCat =
                          conditionCategory === 'ALL' ||
                          c.category === 'ALL' ||
                          c.category === conditionCategory;
                        const matchSearch =
                          !conditionSearch.trim() ||
                          c.title.toUpperCase().includes(conditionSearch.toUpperCase()) ||
                          c.text.toUpperCase().includes(conditionSearch.toUpperCase());
                        return matchCat && matchSearch;
                      })
                      .map((cond) => {
                        const textUpper = (cond.text || '').toUpperCase().trim();
                        const isSelected = termsAndConditions.some(
                          (t) => (t || '').toUpperCase().trim() === textUpper
                        );

                        return (
                          <button
                            key={cond._id || cond.id || cond.title}
                            type="button"
                            onClick={() => {
                              if (isSelected) {
                                setTermsAndConditions(
                                  termsAndConditions.filter(
                                    (t) => (t || '').toUpperCase().trim() !== textUpper
                                  )
                                );
                              } else {
                                setTermsAndConditions([...termsAndConditions, textUpper]);
                              }
                            }}
                            className={`text-left px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-primary-700 text-white border-primary-800 shadow-xs'
                                : 'bg-surface-app text-text-primary border-border-app hover:border-primary-500/50'
                            }`}
                            title={cond.text}
                          >
                            {isSelected ? (
                              <Check className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Plus className="w-3.5 h-3.5 text-text-secondary shrink-0" />
                            )}
                            <span className="truncate max-w-[240px] uppercase">{cond.title}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Active Terms List on This Bill */}
              <div className="space-y-2">
                {termsAndConditions.map((term, index) => (
                  <div
                    key={index}
                    className="flex items-start justify-between gap-3 p-2.5 bg-surface-2-app/60 border border-border-app rounded-lg text-xs"
                  >
                    <div className="flex items-start gap-2 flex-1 min-w-0">
                      <span className="font-bold text-text-muted text-[11px] shrink-0 mt-0.5">
                        {index + 1}.
                      </span>
                      <span className="text-text-primary break-words font-medium uppercase">{term}</span>
                    </div>
                    {editable && (
                      <button
                        type="button"
                        onClick={() => setTermsAndConditions(termsAndConditions.filter((_, i) => i !== index))}
                        className="text-danger-app hover:text-danger-app/80 text-[11px] font-bold shrink-0 px-1.5 py-0.5 hover:bg-danger-app/10 rounded transition cursor-pointer"
                        title="Remove Term"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}

                {termsAndConditions.length === 0 && (
                  <p className="text-xs text-text-muted italic py-1">
                    No custom terms added. Click on any preset above to add standard conditions.
                  </p>
                )}

                {editable && (
                  <div className="flex gap-2 pt-2">
                    <input
                      type="text"
                      placeholder="ADD A NEW CUSTOM TERM (UPPERCASE)..."
                      value={newTermInput}
                      onChange={(e) => setNewTermInput(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (newTermInput.trim()) {
                            setTermsAndConditions([...termsAndConditions, newTermInput.trim().toUpperCase()]);
                            setNewTermInput('');
                          }
                        }
                      }}
                      className="flex-1 px-3 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs text-text-primary placeholder:text-text-muted uppercase focus:outline-none focus:ring-1 focus:ring-primary-600 font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (newTermInput.trim()) {
                          setTermsAndConditions([...termsAndConditions, newTermInput.trim().toUpperCase()]);
                          setNewTermInput('');
                        }
                      }}
                      className="px-4 py-2 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg text-xs font-bold text-text-primary transition cursor-pointer uppercase"
                    >
                      + Add
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Calculations Summary & Action Buttons */}
            <div className="bg-surface-app border border-border-app p-6 rounded-xl shadow-sm space-y-4">
              <h3 className="text-sm font-bold text-text-primary uppercase tracking-wide border-b border-border-light pb-2">
                Calculations Summary
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between font-semibold">
                  <span className="text-text-secondary">Subtotal:</span>
                  <span className="text-text-primary">
                    ₹{(previewTotals ? previewTotals.subtotalMinor / 100 : 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {previewTotals && previewTotals.taxTotalMinor > 0 && (
                  <div className="flex justify-between font-semibold text-primary-700">
                    <span>Tax Total (GST 18%):</span>
                    <span>₹{(previewTotals.taxTotalMinor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                  </div>
                )}
                {previewTotals && previewTotals.roundingMinor !== 0 && (
                  <div className="flex justify-between text-text-muted">
                    <span>Rounding:</span>
                    <span>₹{(previewTotals.roundingMinor / 100).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-black text-text-primary border-t border-border-light pt-2">
                  <span>Grand Total:</span>
                  <span>₹{invoiceTotalRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>

                {existingPaidAmountMinor > 0 && (
                  <div className="pt-2 border-t border-border-light space-y-1">
                    <div className="flex justify-between text-xs font-bold text-emerald-600">
                      <span>Confirmed Payments Received:</span>
                      <span>₹{(existingPaidAmountMinor / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                    </div>
                    {invoiceTotalRupees < existingPaidAmountMinor / 100 && (
                      <div className="p-2.5 bg-warning-soft border border-warning-app/30 rounded-lg text-[11px] font-bold text-warning-app">
                        ⚠️ Warning: The updated total (₹{invoiceTotalRupees.toFixed(2)}) is less than the amount already paid (₹{(existingPaidAmountMinor / 100).toFixed(2)}).
                      </div>
                    )}
                  </div>
                )}
              </div>

              {editable && (
                <div className="flex space-x-3 pt-4 border-t border-border-light">
                  {invoiceStatus === 'DRAFT' ? (
                    <>
                      <button
                        type="button"
                        disabled={submitLoading}
                        onClick={(e) => handleSubmit(e, false)}
                        className="flex-1 py-2.5 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-xl font-bold text-text-primary text-xs shadow-sm transition disabled:opacity-50 cursor-pointer"
                      >
                        {submitLoading ? 'Saving...' : 'Save Draft Changes'}
                      </button>
                      <button
                        type="button"
                        disabled={submitLoading || items.length === 0 || !selectedCustomerId}
                        onClick={() => setConfirmFinalizeOpen(true)}
                        className="flex-1 py-2.5 bg-[#245A82] hover:bg-[#1b4463] text-white rounded-xl font-bold text-xs shadow-sm transition disabled:opacity-50 cursor-pointer"
                      >
                        Finalize & Issue Bill
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={submitLoading || items.length === 0 || !selectedCustomerId}
                      onClick={(e) => handleSubmit(e, false)}
                      className="w-full py-2.5 bg-[#245A82] hover:bg-[#1b4463] text-white rounded-xl font-bold text-xs shadow-sm transition disabled:opacity-50 cursor-pointer flex items-center justify-center space-x-2"
                    >
                      {submitLoading ? (
                        <>
                          <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                          <span>Saving Changes & Updating Bill...</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Save Changes</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

          </div>
        </div>

        {/* Right Column: Live Visual A4 Preview */}
        <div className="xl:col-span-5 space-y-4">
          <div className="bg-surface-app border border-border-app p-4 rounded-xl shadow-sm flex items-center justify-between">
            <h3 className="text-xs font-bold text-text-primary uppercase tracking-wide">
              Live Bill Preview
            </h3>
            <button
              type="button"
              onClick={() => setExpandPreview(!expandPreview)}
              className="text-xs text-primary-700 hover:underline font-bold cursor-pointer"
            >
              {expandPreview ? 'Collapse' : 'Expand A4'}
            </button>
          </div>

          <div
            ref={previewContainerRef}
            className="w-full relative overflow-hidden flex justify-center items-start bg-surface-2-app/10 p-4 border border-border-app rounded-2xl"
          >
            <div
              style={{
                transform: `scale(${scale})`,
                transformOrigin: 'top center',
                width: '794px',
                height: '1123px',
                minWidth: '794px',
                minHeight: '1123px',
                marginBottom: `${(scale - 1) * 1123}px`
              }}
              className="invoice-paper bg-white text-black border-[1.5px] border-black shadow-2xl w-[210mm] min-h-[297mm] h-[297mm] box-border relative flex flex-col justify-between select-none"
            >
              {renderInvoicePaper()}
            </div>
          </div>
        </div>
      </div>

      {/* Finalize Confirmation Modal */}
      {confirmFinalizeOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-surface-app border border-border-app p-6 rounded-2xl max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border-light pb-2">
              <h3 className="text-base font-bold text-text-primary">Confirm Invoice Finalization</h3>
              <button
                type="button"
                onClick={() => setConfirmFinalizeOpen(false)}
                className="text-text-muted hover:text-text-primary font-bold text-xl cursor-pointer"
              >
                &times;
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-text-primary font-semibold text-sm">
                {paymentStatus === 'PAID' && (
                  <>Record <strong>₹{invoiceTotalRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong> full payment and finalize this invoice?</>
                )}
                {paymentStatus === 'PARTIAL' && (
                  <>Record <strong>₹{paymentNowRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong> partial payment (Remaining: ₹{outstandingRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) and finalize this invoice?</>
                )}
                {paymentStatus === 'UNPAID' && (
                  <>Finalize this invoice as <strong>UNPAID</strong> (Total Due: ₹{invoiceTotalRupees.toLocaleString('en-IN', { minimumFractionDigits: 2 })})?</>
                )}
              </p>
              <p className="text-text-muted text-[11px]">
                Once finalized, the invoice will receive an official consecutive invoice sequence number and become immutable.
              </p>
            </div>

            <div className="flex space-x-3 pt-3 border-t border-border-app">
              <button
                type="button"
                onClick={() => setConfirmFinalizeOpen(false)}
                className="flex-1 py-2 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg font-bold text-text-secondary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitLoading}
                onClick={() => handleSubmit(undefined, true)}
                className="flex-1 py-2 bg-[#245A82] hover:bg-[#1b4463] text-white rounded-lg font-bold shadow-sm transition disabled:opacity-50 cursor-pointer"
              >
                {submitLoading ? 'Finalizing...' : 'Confirm & Finalize'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Add / Edit Customer Modal */}
      {addCustomerOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-surface-app border border-border-app p-6 rounded-2xl max-w-md w-full shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border-light pb-2">
              <h3 className="text-base font-bold text-text-primary">
                {editingCustomerId ? 'Edit Customer Details' : 'Add New Customer'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setAddCustomerOpen(false);
                  setEditingCustomerId(null);
                }}
                className="text-text-muted hover:text-text-primary font-bold text-xl cursor-pointer"
              >
                &times;
              </button>
            </div>

            {customerErrorMsg && (
              <div className="p-3 bg-danger-soft border border-danger-app/20 text-danger-app text-xs rounded-lg font-medium">
                {customerErrorMsg}
              </div>
            )}

            <form onSubmit={handleSaveCustomerModal} className="space-y-3 text-xs">
              <div>
                <label className="block text-text-secondary font-semibold mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={customerForm.name}
                  onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })}
                  className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={customerForm.phone}
                    onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">Email</label>
                  <input
                    type="email"
                    value={customerForm.email}
                    onChange={(e) => setCustomerForm({ ...customerForm, email: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-text-secondary font-semibold mb-1">Address Line 1</label>
                <input
                  type="text"
                  value={customerForm.line1}
                  onChange={(e) => setCustomerForm({ ...customerForm, line1: e.target.value })}
                  className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-text-secondary font-semibold mb-1">Address Line 2</label>
                <input
                  type="text"
                  value={customerForm.line2}
                  onChange={(e) => setCustomerForm({ ...customerForm, line2: e.target.value })}
                  className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">City</label>
                  <input
                    type="text"
                    value={customerForm.city}
                    onChange={(e) => setCustomerForm({ ...customerForm, city: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">State</label>
                  <input
                    type="text"
                    value={customerForm.state}
                    onChange={(e) => setCustomerForm({ ...customerForm, state: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">Postal Code</label>
                  <input
                    type="text"
                    value={customerForm.postalCode}
                    onChange={(e) => setCustomerForm({ ...customerForm, postalCode: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">GSTIN</label>
                  <input
                    type="text"
                    value={customerForm.gstin}
                    onChange={(e) => setCustomerForm({ ...customerForm, gstin: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none uppercase font-mono"
                  />
                </div>
                <div>
                  <label className="block text-text-secondary font-semibold mb-1">PAN</label>
                  <input
                    type="text"
                    value={customerForm.pan}
                    onChange={(e) => setCustomerForm({ ...customerForm, pan: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-1.5 bg-surface-2-app border border-border-app rounded-lg text-text-primary focus:outline-none uppercase font-mono"
                  />
                </div>
              </div>

              <div className="flex space-x-3 pt-3 border-t border-border-app">
                <button
                  type="button"
                  onClick={() => {
                    setAddCustomerOpen(false);
                    setEditingCustomerId(null);
                  }}
                  className="flex-1 py-2 bg-surface-2-app hover:bg-surface-app border border-border-app rounded-lg font-bold text-text-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={customerSubmitLoading}
                  className="flex-1 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg font-bold shadow-sm transition disabled:opacity-50 cursor-pointer"
                >
                  {customerSubmitLoading ? 'Saving...' : (editingCustomerId ? 'Update Customer' : 'Create Customer')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
