import { ApiResponse, Customer, CustomerListResponse, Product, ProductListResponse, Asset, AssetListResponse, Invoice, InvoiceListResponse, InvoiceRevision, PaymentAccount, PaymentProof, PaymentRecord, PaymentMethod } from './types';
import type {
  CalculateGstPreviewPayload,
  CalculateGstPreviewResponse,
  CreateGstInvoicePayload,
  FinalizeGstInvoicePayload,
  GstAnalyticsOverviewResponse,
  GstAnalyticsQueryParams,
  GstAnalyticsScope,
  GstCustomerReportResponse,
  GstExportReportType,
  GstHsnSacReportResponse,
  GstInvoice,
  GstInvoiceListParams,
  GstInvoiceListResponse,
  GstInvoiceRegisterResponse,
  GstInvoiceRevision,
  GstNextNumberResponse,
  GstOutstandingReportResponse,
  GstPaymentAccountsResponse,
  GstPaymentModesResponse,
  GstPaymentRecord,
  GstPaymentStatus,
  GstPaymentTrendResponse,
  GstPreviewDto,
  GstProductReportResponse,
  GstRateBreakdownResponse,
  GstReconciliationSummaryResponse,
  GstRetryPdfResponse,
  GstSalesTrendResponse,
  GstShareLinkResponse,
  GstTaxBreakdownResponse,
  GstWorkspaceContextResponse,
  RecordGstPaymentPayload,
  UpdateGstInvoicePayload,
  UpdateGstSeriesPayload,
  UpdateGstSeriesResponse,
} from './gst-invoice.types';

export function extractFilenameFromDisposition(
  contentDisposition: string | null,
  fallbackFilename: string
): string {
  if (!contentDisposition) return fallbackFilename;
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return utf8Match[1].trim().replace(/^"|"$/g, '');
    }
  }
  const quotedMatch = contentDisposition.match(/filename="([^"]+)"/i);
  if (quotedMatch && quotedMatch[1]) {
    return quotedMatch[1].trim();
  }
  const plainMatch = contentDisposition.match(/filename=([^;]+)/i);
  if (plainMatch && plainMatch[1]) {
    return plainMatch[1].trim();
  }
  return fallbackFilename;
}

export interface GstRequestOptions {
  signal?: AbortSignal;
  businessId?: string;
  idempotencyKey?: string;
}

export function createOperationIdempotencyKey(operation: string, targetId?: string): string {
  const randomSuffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return targetId ? `${operation}:${targetId}:${randomSuffix}` : `${operation}:${randomSuffix}`;
}

export function resolveApiBaseUrl(options?: {
  configuredUrl?: string | null;
  hostname?: string | null;
  nodeEnv?: string | null;
}): string {
  const configured = String(options?.configuredUrl ?? process.env.NEXT_PUBLIC_API_URL ?? '').trim();
  const nodeEnv = String(options?.nodeEnv ?? process.env.NODE_ENV ?? 'development');
  const hostname = String(
    options?.hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')
  )
    .trim()
    .toLowerCase();

  if (configured) {
    if (
      nodeEnv === 'production' &&
      configured.startsWith('http://') &&
      !configured.startsWith('http://localhost') &&
      !configured.startsWith('http://127.0.0.1')
    ) {
      throw new Error('NEXT_PUBLIC_API_URL must use https:// in production deployments.');
    }
    return configured.replace(/\/+$/, '');
  }

  if (
    hostname === 'jayramjienterprise.in' ||
    hostname.endsWith('.jayramjienterprise.in') ||
    hostname.endsWith('.vercel.app')
  ) {
    return 'https://backend.invoice.jayramjienterprise.in/api';
  }

  if (nodeEnv === 'production') {
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://localhost:5000/api';
    }
    return 'https://backend.invoice.jayramjienterprise.in/api';
  }

  return 'http://localhost:5000/api';
}

const BASE_URL = resolveApiBaseUrl();

export class ApiError extends Error {
  public code: string;
  public status: number;
  public details: Record<string, any>;

  constructor(message: string, code: string, status: number, details: Record<string, any> = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

class ApiClient {
  public getBaseUrl(): string {
    return BASE_URL;
  }

  public resolveProtectedFileUrl(rawUrl?: string | null, fallbackApiPath?: string | null): string | undefined {
    const trimmed = String(rawUrl || '').trim();
    if (trimmed.startsWith('data:')) {
      return trimmed;
    }
    if (trimmed.startsWith('/api/')) {
      return `${BASE_URL}${trimmed.replace(/^\/api/, '')}`;
    }
    if (trimmed.startsWith('/files/') || trimmed.startsWith('/public/')) {
      return `${BASE_URL}${trimmed}`;
    }
    if (trimmed.includes('/authenticated/') && fallbackApiPath) {
      const normalized = fallbackApiPath.replace(/^\/api/, '');
      return `${BASE_URL}${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
    }
    return trimmed || undefined;
  }
  /**
   * Performs an asynchronous fetch request and returns structured data
   */
  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${BASE_URL}${endpoint}`;
    
    const headers: Record<string, string> = {
      'X-Requested-With': 'JayRamJi-Web',
      ...(options.headers as Record<string, string>),
    };
    if (!(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    if (typeof window !== 'undefined' && !headers['x-business-id']) {
      const storedBusinessId = localStorage.getItem('x-business-id');
      if (storedBusinessId) {
        headers['x-business-id'] = storedBusinessId;
      }
    }

    try {
      const response = await fetch(url, {
        credentials: 'include',
        ...options,
        headers,
      });

      // Parse JSON response. Most of our APIs will return JSON.
      let result: ApiResponse<T>;
      try {
        result = await response.json();
      } catch (jsonErr) {
        throw new ApiError(
          `Unexpected non-JSON response from server (Status: ${response.status})`,
          'NON_JSON_RESPONSE',
          response.status
        );
      }

      // Check if API reported failure or HTTP status is not ok
      if (!response.ok || !result.success) {
        throw new ApiError(
          result.error?.message || 'Request failed',
          result.error?.code || 'API_ERROR',
          response.status,
          result.error?.details || {}
        );
      }

      if (result.data === undefined) {
        // Defensive check: if the server returned payload fields directly at the root (e.g. { success: true, draft: ... })
        const { success: _s, error: _e, correlationId: _c, ...rest } = result as any;
        if (Object.keys(rest).length > 0) {
          return rest as T;
        }
        throw new ApiError(
          'API response did not contain expected data payload',
          'MISSING_DATA_PAYLOAD',
          response.status
        );
      }

      return result.data;
    } catch (error: any) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (error?.name === 'AbortError') {
        throw error;
      }
      // Handle network connection/cors failures
      throw new ApiError(
        error.message || 'Network connection failed',
        'NETWORK_FAILURE',
        500
      );
    }
  }

  public async get<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'GET' });
  }

  public async post<T>(endpoint: string, body: any, options: RequestInit = {}): Promise<T> {
    const isFormData = body instanceof FormData;
    return this.request<T>(endpoint, {
      ...options,
      method: 'POST',
      body: isFormData ? body : JSON.stringify(body),
    });
  }

  public async put<T>(endpoint: string, body: any, options: RequestInit = {}): Promise<T> {
    const isFormData = body instanceof FormData;
    return this.request<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: isFormData ? body : JSON.stringify(body),
    });
  }

  public async patch<T>(endpoint: string, body: any, options: RequestInit = {}): Promise<T> {
    const isFormData = body instanceof FormData;
    return this.request<T>(endpoint, {
      ...options,
      method: 'PATCH',
      body: isFormData ? body : JSON.stringify(body),
    });
  }

  public async delete<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'DELETE' });
  }

  // Customers Module API calls
  public async listCustomers(
    params: {
      page?: number;
      limit?: number;
      search?: string;
      active?: boolean;
    },
    options?: GstRequestOptions
  ): Promise<CustomerListResponse> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', params.page.toString());
    if (params.limit) query.append('limit', params.limit.toString());
    if (params.search) query.append('search', params.search);
    if (params.active !== undefined) query.append('active', params.active.toString());

    return this.get<CustomerListResponse>(
      `/customers?${query.toString()}`,
      this.buildRequestOptions(options)
    );
  }

  public async getCustomer(customerId: string): Promise<Customer> {
    const data = await this.get<{ customer: Customer }>(`/customers/${customerId}`);
    return data.customer;
  }

  public async createCustomer(customerData: Partial<Customer>): Promise<Customer> {
    const data = await this.post<{ customer: Customer }>('/customers', customerData);
    return data.customer;
  }

  public async updateCustomer(customerId: string, customerData: Partial<Customer>): Promise<Customer> {
    const data = await this.patch<{ customer: Customer }>(`/customers/${customerId}`, customerData);
    return data.customer;
  }

  public async deactivateCustomer(customerId: string): Promise<Customer> {
    const data = await this.patch<{ customer: Customer }>(`/customers/${customerId}/deactivate`, {});
    return data.customer;
  }

  // Products/Services Module API calls
  public async listProducts(
    params: {
      page?: number;
      limit?: number;
      search?: string;
      type?: 'SERVICE' | 'PRODUCT';
      active?: boolean;
    },
    options?: GstRequestOptions
  ): Promise<ProductListResponse> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', params.page.toString());
    if (params.limit) query.append('limit', params.limit.toString());
    if (params.search) query.append('search', params.search);
    if (params.type) query.append('type', params.type);
    if (params.active !== undefined) query.append('active', params.active.toString());

    return this.get<ProductListResponse>(
      `/products?${query.toString()}`,
      this.buildRequestOptions(options)
    );
  }

  public async getProduct(productId: string): Promise<Product> {
    const data = await this.get<{ product: Product }>(`/products/${productId}`);
    return data.product;
  }

  public async createProduct(productData: Partial<Product>): Promise<Product> {
    const data = await this.post<{ product: Product }>('/products', productData);
    return data.product;
  }

  public async updateProduct(productId: string, productData: Partial<Product>): Promise<Product> {
    const data = await this.patch<{ product: Product }>(`/products/${productId}`, productData);
    return data.product;
  }

  public async deactivateProduct(productId: string): Promise<Product> {
    const data = await this.patch<{ product: Product }>(`/products/${productId}/deactivate`, {});
    return data.product;
  }

  // Assets Module API calls
  public async listAssets(
    type?: 'LOGO' | 'STAMP' | 'SIGNATURE' | 'OTHER',
    options?: GstRequestOptions
  ): Promise<Asset[]> {
    const query = type ? `?type=${type}` : '';
    const data = await this.get<{ assets: Asset[] }>(
      `/assets${query}`,
      this.buildRequestOptions(options)
    );
    return data.assets;
  }

  public async uploadAsset(file: File, type: 'LOGO' | 'STAMP' | 'SIGNATURE' | 'OTHER'): Promise<Asset> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('type', type);
    const data = await this.post<{ asset: Asset }>('/assets', formData);
    return data.asset;
  }

  public async activateAsset(assetId: string): Promise<Asset> {
    const data = await this.patch<{ asset: Asset }>(`/assets/${assetId}/activate`, {});
    return data.asset;
  }

  public async deactivateAsset(assetId: string): Promise<Asset> {
    const data = await this.patch<{ asset: Asset }>(`/assets/${assetId}/deactivate`, {});
    return data.asset;
  }

  public async updateAssetSignatureMode(
    assetId: string,
    includesSignature: boolean,
    options?: GstRequestOptions
  ): Promise<Asset> {
    const data = await this.patch<{ asset: Asset }>(
      `/assets/${assetId}/signature-mode`,
      { includesSignature },
      this.buildRequestOptions(options)
    );
    return data.asset;
  }

  // Invoices Module API calls
  public async listInvoices(params: {
    page?: number;
    limit?: number;
    status?: string;
    customerId?: string;
    search?: string;
    paymentStatus?: string;
    from?: string;
    to?: string;
    sortBy?: string;
    sortOrder?: string;
  }): Promise<InvoiceListResponse> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', params.page.toString());
    if (params.limit) query.append('limit', params.limit.toString());
    if (params.status) query.append('status', params.status);
    if (params.customerId) query.append('customerId', params.customerId);
    if (params.search) query.append('search', params.search);
    if (params.paymentStatus) query.append('paymentStatus', params.paymentStatus);
    if (params.from) query.append('from', params.from);
    if (params.to) query.append('to', params.to);
    if (params.sortBy) query.append('sortBy', params.sortBy);
    if (params.sortOrder) query.append('sortOrder', params.sortOrder);

    return this.get<InvoiceListResponse>(`/invoices?${query.toString()}`);
  }

  public async getNextInvoiceNumber(): Promise<{ invoiceNumber: string; series: string }> {
    return this.get<{ invoiceNumber: string; series: string }>('/invoices/number/next');
  }

  public async checkInvoiceNumberAvailability(invoiceNumber: string, excludeInvoiceId?: string): Promise<{ available: boolean; invoiceNumber: string; series: string }> {
    const params = new URLSearchParams();
    params.append('invoiceNumber', invoiceNumber);
    if (excludeInvoiceId) params.append('excludeInvoiceId', excludeInvoiceId);
    return this.get<{ available: boolean; invoiceNumber: string; series: string }>(`/invoices/number/check?${params.toString()}`);
  }

  public async getInvoice(invoiceId: string): Promise<Invoice> {
    const data = await this.get<{ invoice: Invoice }>(`/invoices/${invoiceId}`);
    return data.invoice;
  }

  public async createInvoiceDraft(invoiceData: any): Promise<Invoice> {
    const data = await this.post<{ invoice: Invoice }>('/invoices', invoiceData);
    return data.invoice;
  }

  public async updateInvoiceDraft(invoiceId: string, invoiceData: any): Promise<Invoice> {
    const data = await this.patch<{ invoice: Invoice }>(`/invoices/${invoiceId}`, invoiceData);
    return data.invoice;
  }

  public async updateInvoice(invoiceId: string, invoiceData: any): Promise<{ invoice: Invoice; revisionNumber?: number; warning?: string }> {
    const data = await this.patch<{ invoice: Invoice; revisionNumber?: number; warning?: string }>(`/invoices/${invoiceId}`, invoiceData);
    return data;
  }

  public async getInvoiceRevisions(invoiceId: string): Promise<InvoiceRevision[]> {
    const data = await this.get<{ revisions: InvoiceRevision[] }>(`/invoices/${invoiceId}/revisions`);
    return data.revisions;
  }

  public async deleteInvoiceDraft(invoiceId: string): Promise<void> {
    await this.delete<void>(`/invoices/${invoiceId}`);
  }

  public async calculatePreview(invoiceData: any): Promise<{ totals: any, items: any[], amountInWords: string }> {
    return this.post<{ totals: any, items: any[], amountInWords: string }>('/invoices/calculate', invoiceData);
  }

  public async getInvoicePreview(invoiceId: string): Promise<any> {
    return this.get<any>(`/invoices/${invoiceId}/preview`);
  }

  public async finalizeInvoice(invoiceId: string, payload: { payment?: any; customInvoiceNumber?: string; invoiceNumber?: string } = {}): Promise<any> {
    const data = await this.post<{ invoice: any }>(`/invoices/${invoiceId}/finalize`, payload);
    return data.invoice;
  }

  public async cancelInvoice(invoiceId: string, reason: string): Promise<any> {
    const data = await this.post<{ invoice: any }>(`/invoices/${invoiceId}/cancel`, { reason });
    return data.invoice;
  }

  public async retrySnapshot(invoiceId: string): Promise<any> {
    return this.post<any>(`/invoices/${invoiceId}/documents/snapshot/retry`, {});
  }

  public async retryPdf(invoiceId: string): Promise<any> {
    return this.post<any>(`/invoices/${invoiceId}/documents/pdf/retry`, {});
  }

  // Payment Accounts API calls
  public async listPaymentAccounts(
    params?: { active?: boolean; type?: string },
    options?: GstRequestOptions
  ): Promise<PaymentAccount[]> {
    const query = new URLSearchParams();
    if (params?.active !== undefined) query.append('active', String(params.active));
    if (params?.type) query.append('type', params.type);
    const queryString = query.toString();
    const res = await this.get<{ accounts: PaymentAccount[] }>(
      `/payment-accounts${queryString ? `?${queryString}` : ''}`,
      this.buildRequestOptions(options)
    );
    return res.accounts;
  }

  public async getPaymentAccount(id: string): Promise<PaymentAccount> {
    const res = await this.get<{ account: PaymentAccount }>(`/payment-accounts/${id}`);
    return res.account;
  }

  public async createPaymentAccount(accountData: Partial<PaymentAccount>): Promise<PaymentAccount> {
    const res = await this.post<{ account: PaymentAccount }>('/payment-accounts', accountData);
    return res.account;
  }

  public async updatePaymentAccount(id: string, accountData: Partial<PaymentAccount>): Promise<PaymentAccount> {
    const res = await this.patch<{ account: PaymentAccount }>(`/payment-accounts/${id}`, accountData);
    return res.account;
  }

  public async deactivatePaymentAccount(id: string): Promise<PaymentAccount> {
    const res = await this.post<{ account: PaymentAccount }>(`/payment-accounts/${id}/deactivate`, {});
    return res.account;
  }

  public async activatePaymentAccount(id: string): Promise<PaymentAccount> {
    const res = await this.post<{ account: PaymentAccount }>(`/payment-accounts/${id}/activate`, {});
    return res.account;
  }

  // Payment Proof Upload API call
  public async uploadPaymentProof(invoiceId: string, file: File): Promise<{ proof: PaymentProof }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.post<{ proof: PaymentProof }>(`/invoices/${invoiceId}/payments/proof`, formData);
  }

  // Payments Module API calls
  public async recordPayment(invoiceId: string, paymentData: {
    amountMinor: number;
    method: PaymentMethod;
    paymentAccountId?: string | null;
    referenceNumber?: string;
    chequeDetails?: {
      chequeNumber?: string | null;
      chequeDate?: string | null;
      bankName?: string | null;
      status?: 'RECEIVED' | 'DEPOSITED' | 'CLEARED' | 'BOUNCED';
    };
    proof?: PaymentProof | null;
    paidAt?: string;
    notes?: string;
  }): Promise<{ payment: PaymentRecord; paymentSummary: any }> {
    return this.post<{ payment: PaymentRecord; paymentSummary: any }>(`/invoices/${invoiceId}/payments`, paymentData);
  }

  public async listPayments(invoiceId: string): Promise<PaymentRecord[]> {
    const res = await this.get<{ payments: PaymentRecord[] }>(`/invoices/${invoiceId}/payments`);
    return res.payments;
  }

  public async reversePayment(invoiceId: string, paymentId: string, reason?: string): Promise<{ payment: PaymentRecord; paymentSummary: any }> {
    return this.post<{ payment: PaymentRecord; paymentSummary: any }>(`/invoices/${invoiceId}/payments/${paymentId}/reverse`, { reason });
  }

  // Dashboard & Analytics Module API calls
  public async getDashboardOverview(params?: {
    preset?: string;
    from?: string;
    to?: string;
    groupBy?: string;
  }): Promise<import('./types').DashboardOverview> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.groupBy) query.append('groupBy', params.groupBy);
    return this.get<import('./types').DashboardOverview>(`/dashboard/overview?${query.toString()}`);
  }

  public async getRecentInvoices(limit = 5): Promise<any[]> {
    const res = await this.get<{ invoices: any[] }>(`/dashboard/recent-invoices?limit=${limit}`);
    return res.invoices;
  }

  public async getRecentActivity(): Promise<import('./types').RecentActivityItem[]> {
    const res = await this.get<{ activities: import('./types').RecentActivityItem[] }>('/dashboard/recent-activity');
    return res.activities;
  }

  public async getAnalyticsOverview(params?: {
    preset?: string;
    from?: string;
    to?: string;
    groupBy?: string;
    invoiceScope?: GstAnalyticsScope;
  }): Promise<import('./types').AnalyticsOverview> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.groupBy) query.append('groupBy', params.groupBy);
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    return this.get<import('./types').AnalyticsOverview>(`/analytics/overview?${query.toString()}`);
  }

  public async getSalesTrend(params?: {
    preset?: string;
    from?: string;
    to?: string;
    groupBy?: string;
    invoiceScope?: GstAnalyticsScope;
  }): Promise<{ currency: string; groupBy: string; series: import('./types').TimeSeriesPoint[] }> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.groupBy) query.append('groupBy', params.groupBy);
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    return this.get<{ currency: string; groupBy: string; series: import('./types').TimeSeriesPoint[] }>(
      `/analytics/sales-trend?${query.toString()}`
    );
  }

  public async getPaymentMethodAnalytics(params?: {
    preset?: string;
    from?: string;
    to?: string;
    invoiceScope?: GstAnalyticsScope;
  }): Promise<import('./types').AnalyticsPaymentMethods> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    return this.get<import('./types').AnalyticsPaymentMethods>(`/analytics/payment-methods?${query.toString()}`);
  }

  public async getReceivingAccountsAnalytics(params?: {
    preset?: string;
    from?: string;
    to?: string;
    invoiceScope?: GstAnalyticsScope;
  }): Promise<import('./types').AnalyticsReceivingAccounts> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    return this.get<import('./types').AnalyticsReceivingAccounts>(`/analytics/receiving-accounts?${query.toString()}`);
  }

  public async getCustomerAnalytics(params?: {
    preset?: string;
    from?: string;
    to?: string;
    sortBy?: 'sales' | 'orders' | 'outstanding';
    limit?: number;
    invoiceScope?: GstAnalyticsScope;
  }): Promise<import('./types').AnalyticsCustomers> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.sortBy) query.append('sortBy', params.sortBy);
    if (params?.limit) query.append('limit', params.limit.toString());
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    return this.get<import('./types').AnalyticsCustomers>(`/analytics/customers?${query.toString()}`);
  }

  public async getProductAnalytics(params?: {
    preset?: string;
    from?: string;
    to?: string;
    sortBy?: 'revenue' | 'quantity' | 'orders';
    limit?: number;
    invoiceScope?: GstAnalyticsScope;
  }): Promise<import('./types').AnalyticsProducts> {
    const query = new URLSearchParams();
    if (params?.preset) query.append('preset', params.preset);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    if (params?.sortBy) query.append('sortBy', params.sortBy);
    if (params?.limit) query.append('limit', params.limit.toString());
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    return this.get<import('./types').AnalyticsProducts>(`/analytics/products?${query.toString()}`);
  }

  public async getOutstandingAnalytics(params?: {
    invoiceScope?: GstAnalyticsScope;
  }): Promise<import('./types').AnalyticsOutstanding> {
    const query = new URLSearchParams();
    if (params?.invoiceScope) query.append('invoiceScope', params.invoiceScope);
    const qs = query.toString();
    return this.get<import('./types').AnalyticsOutstanding>(
      `/analytics/outstanding${qs ? `?${qs}` : ''}`
    );
  }

  private buildGstAnalyticsQuery(params: GstAnalyticsQueryParams = {}): string {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        query.append(key, String(val));
      }
    });
    const qs = query.toString();
    return qs ? `?${qs}` : '';
  }

  public async getGstAnalyticsOverview(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstAnalyticsOverviewResponse> {
    return this.get<GstAnalyticsOverviewResponse>(
      `/gst-analytics/overview${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstSalesTrend(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstSalesTrendResponse> {
    return this.get<GstSalesTrendResponse>(
      `/gst-analytics/sales-trend${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstTaxBreakdown(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstTaxBreakdownResponse> {
    return this.get<GstTaxBreakdownResponse>(
      `/gst-analytics/tax-breakdown${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstRateBreakdown(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstRateBreakdownResponse> {
    return this.get<GstRateBreakdownResponse>(
      `/gst-analytics/gst-rates${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstHsnSacReport(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstHsnSacReportResponse> {
    return this.get<GstHsnSacReportResponse>(
      `/gst-analytics/hsn-sac${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstPaymentTrend(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstPaymentTrendResponse> {
    return this.get<GstPaymentTrendResponse>(
      `/gst-analytics/payment-trend${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstPaymentModes(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstPaymentModesResponse> {
    return this.get<GstPaymentModesResponse>(
      `/gst-analytics/payment-modes${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstPaymentAccounts(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstPaymentAccountsResponse> {
    return this.get<GstPaymentAccountsResponse>(
      `/gst-analytics/payment-accounts${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstCustomerReport(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstCustomerReportResponse> {
    return this.get<GstCustomerReportResponse>(
      `/gst-analytics/customers${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstProductReport(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstProductReportResponse> {
    return this.get<GstProductReportResponse>(
      `/gst-analytics/products${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstOutstandingReport(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstOutstandingReportResponse> {
    return this.get<GstOutstandingReportResponse>(
      `/gst-analytics/outstanding${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstInvoiceRegister(
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<GstInvoiceRegisterResponse> {
    return this.get<GstInvoiceRegisterResponse>(
      `/gst-analytics/invoice-register${this.buildGstAnalyticsQuery(params)}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstReconciliationSummary(
    options?: GstRequestOptions
  ): Promise<GstReconciliationSummaryResponse> {
    return this.get<GstReconciliationSummaryResponse>(
      '/gst-analytics/reconciliation-summary',
      this.buildRequestOptions(options)
    );
  }

  public async downloadGstAnalyticsCsv(
    reportType: GstExportReportType,
    params: GstAnalyticsQueryParams = {},
    options?: GstRequestOptions
  ): Promise<{ blob: Blob; filename: string; contentType: string }> {
    const qs = this.buildGstAnalyticsQuery({ ...params, reportType } as GstAnalyticsQueryParams);
    return this.fetchBinaryResource(
      `/gst-analytics/export${qs}`,
      `gst-${reportType}.csv`,
      options
    );
  }

  private buildRequestOptions(options?: GstRequestOptions): RequestInit {
    const headers: Record<string, string> = {};
    if (options?.businessId) {
      headers['x-business-id'] = options.businessId;
    }
    if (options?.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }
    return {
      signal: options?.signal,
      headers,
    };
  }

  // GST Invoices Module API calls (strictly using /gst-invoices endpoints)
  public async listGstInvoices(
    params: GstInvoiceListParams = {},
    options?: GstRequestOptions
  ): Promise<GstInvoiceListResponse> {
    const query = new URLSearchParams();
    if (params.page) query.append('page', String(params.page));
    if (params.limit) query.append('limit', String(params.limit));
    if (params.status) query.append('status', params.status);
    if (params.paymentStatus) query.append('paymentStatus', params.paymentStatus);
    if (params.supplyType) query.append('supplyType', params.supplyType);
    if (params.financialYear) query.append('financialYear', params.financialYear);
    if (params.customerId) query.append('customerId', params.customerId);
    if (params.search) query.append('search', params.search);
    if (params.from) query.append('from', params.from);
    if (params.to) query.append('to', params.to);
    if (params.sortBy) query.append('sortBy', params.sortBy);
    if (params.sortOrder) query.append('sortOrder', params.sortOrder);

    const qs = query.toString();
    return this.get<GstInvoiceListResponse>(
      `/gst-invoices${qs ? `?${qs}` : ''}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstInvoice(invoiceId: string, options?: GstRequestOptions): Promise<GstInvoice> {
    const data = await this.get<{ invoice: GstInvoice }>(
      `/gst-invoices/${invoiceId}`,
      this.buildRequestOptions(options)
    );
    return data.invoice;
  }

  public async getNextGstInvoiceNumber(options?: GstRequestOptions): Promise<GstNextNumberResponse> {
    return this.get<GstNextNumberResponse>('/gst-invoices/number/next', this.buildRequestOptions(options));
  }

  public async checkGstInvoiceNumberAvailability(
    invoiceNumber: string,
    excludeInvoiceId?: string,
    options?: GstRequestOptions
  ): Promise<{ invoiceNumber: string; available: boolean }> {
    const query = new URLSearchParams({ invoiceNumber });
    if (excludeInvoiceId) query.append('excludeInvoiceId', excludeInvoiceId);
    return this.get<{ invoiceNumber: string; available: boolean }>(
      `/gst-invoices/number/check?${query.toString()}`,
      this.buildRequestOptions(options)
    );
  }

  public async getGstWorkspaceContext(options?: GstRequestOptions): Promise<GstWorkspaceContextResponse> {
    return this.get<GstWorkspaceContextResponse>(
      '/gst-invoices/workspace-context',
      this.buildRequestOptions(options)
    );
  }

  public async updateGstSeries(
    payload: UpdateGstSeriesPayload,
    options?: GstRequestOptions
  ): Promise<UpdateGstSeriesResponse> {
    const data = await this.patch<{ series: UpdateGstSeriesResponse }>(
      '/business/gst-series',
      payload,
      this.buildRequestOptions(options)
    );
    return data.series;
  }

  public async getGstInvoicePreview(invoiceId: string, options?: GstRequestOptions): Promise<GstPreviewDto> {
    const data = await this.get<{ preview: GstPreviewDto }>(
      `/gst-invoices/${invoiceId}/preview`,
      this.buildRequestOptions(options)
    );
    return data.preview;
  }

  public async getGstInvoiceRevisions(
    invoiceId: string,
    options?: GstRequestOptions
  ): Promise<GstInvoiceRevision[]> {
    const data = await this.get<{ revisions: GstInvoiceRevision[] }>(
      `/gst-invoices/${invoiceId}/revisions`,
      this.buildRequestOptions(options)
    );
    return data.revisions;
  }

  public async getGstInvoicePayments(
    invoiceId: string,
    options?: GstRequestOptions
  ): Promise<{
    payments: GstPaymentRecord[];
    paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: GstPaymentStatus };
  }> {
    return this.get<{
      payments: GstPaymentRecord[];
      paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: GstPaymentStatus };
    }>(`/gst-invoices/${invoiceId}/payments`, this.buildRequestOptions(options));
  }

  public async calculateGstInvoice(
    payload: CalculateGstPreviewPayload,
    options?: GstRequestOptions
  ): Promise<CalculateGstPreviewResponse> {
    return this.post<CalculateGstPreviewResponse>(
      '/gst-invoices/calculate',
      payload,
      this.buildRequestOptions(options)
    );
  }

  public async createGstInvoice(
    payload: CreateGstInvoicePayload,
    options?: GstRequestOptions
  ): Promise<GstInvoice> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey: options?.idempotencyKey || createOperationIdempotencyKey('gst-create'),
    };
    const data = await this.post<{ invoice: GstInvoice }>(
      '/gst-invoices',
      payload,
      this.buildRequestOptions(effectiveOptions)
    );
    return data.invoice;
  }

  public async updateGstInvoice(
    invoiceId: string,
    payload: UpdateGstInvoicePayload,
    options?: GstRequestOptions
  ): Promise<{ invoice: GstInvoice; revisionNumber: number; warning?: string }> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey: options?.idempotencyKey || createOperationIdempotencyKey('gst-update', invoiceId),
    };
    return this.patch<{ invoice: GstInvoice; revisionNumber: number; warning?: string }>(
      `/gst-invoices/${invoiceId}`,
      payload,
      this.buildRequestOptions(effectiveOptions)
    );
  }

  public async finalizeGstInvoice(
    invoiceId: string,
    payload: FinalizeGstInvoicePayload = {},
    options?: GstRequestOptions
  ): Promise<{ invoice: GstInvoice; preview: GstPreviewDto }> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey: options?.idempotencyKey || createOperationIdempotencyKey('gst-finalize', invoiceId),
    };
    return this.post<{ invoice: GstInvoice; preview: GstPreviewDto }>(
      `/gst-invoices/${invoiceId}/finalize`,
      payload,
      this.buildRequestOptions(effectiveOptions)
    );
  }

  public async deleteGstInvoiceDraft(
    invoiceId: string,
    options?: GstRequestOptions
  ): Promise<{ deletedId: string }> {
    return this.delete<{ deletedId: string }>(
      `/gst-invoices/${invoiceId}`,
      this.buildRequestOptions(options)
    );
  }

  public async cancelGstInvoice(
    invoiceId: string,
    reason: string,
    options?: GstRequestOptions
  ): Promise<{
    invoice: {
      id: string;
      invoiceNumber: string | null;
      status: 'CANCELLED';
      cancellationReason: string;
      cancelledAt: string;
    };
  }> {
    return this.post<{
      invoice: {
        id: string;
        invoiceNumber: string | null;
        status: 'CANCELLED';
        cancellationReason: string;
        cancelledAt: string;
      };
    }>(`/gst-invoices/${invoiceId}/cancel`, { reason }, this.buildRequestOptions(options));
  }

  public async recordGstPayment(
    invoiceId: string,
    payload: RecordGstPaymentPayload,
    options?: GstRequestOptions
  ): Promise<{
    payment: GstPaymentRecord;
    paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: GstPaymentStatus };
  }> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey: options?.idempotencyKey || createOperationIdempotencyKey('gst-payment', invoiceId),
    };
    return this.post<{
      payment: GstPaymentRecord;
      paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: GstPaymentStatus };
    }>(`/gst-invoices/${invoiceId}/payments`, payload, this.buildRequestOptions(effectiveOptions));
  }

  public async reverseGstPayment(
    invoiceId: string,
    paymentId: string,
    reason?: string,
    options?: GstRequestOptions
  ): Promise<{
    payment: GstPaymentRecord;
    paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: GstPaymentStatus };
  }> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey:
        options?.idempotencyKey || createOperationIdempotencyKey('gst-reverse-pay', `${invoiceId}-${paymentId}`),
    };
    return this.post<{
      payment: GstPaymentRecord;
      paymentSummary: { paidAmountMinor: number; dueAmountMinor: number; status: GstPaymentStatus };
    }>(
      `/gst-invoices/${invoiceId}/payments/${paymentId}/reverse`,
      reason ? { reason } : {},
      this.buildRequestOptions(effectiveOptions)
    );
  }

  public async attachGstPaymentProof(
    invoiceId: string,
    paymentId: string,
    proof: PaymentProof,
    options?: GstRequestOptions
  ): Promise<{ payment: GstPaymentRecord }> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey:
        options?.idempotencyKey || createOperationIdempotencyKey('gst-attach-proof', `${invoiceId}-${paymentId}`),
    };
    return this.patch<{ payment: GstPaymentRecord }>(
      `/gst-invoices/${invoiceId}/payments/${paymentId}/proof`,
      { proof },
      this.buildRequestOptions(effectiveOptions)
    );
  }

  public async uploadGstPaymentProof(
    invoiceId: string,
    file: File,
    options?: GstRequestOptions
  ): Promise<{ proof: PaymentProof }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.post<{ proof: PaymentProof }>(
      `/gst-invoices/${invoiceId}/payments/proof`,
      formData,
      this.buildRequestOptions(options)
    );
  }

  private async fetchBinaryResource(
    endpoint: string,
    fallbackFilename: string,
    options?: GstRequestOptions
  ): Promise<{ blob: Blob; filename: string; contentType: string }> {
    const url = `${BASE_URL}${endpoint}`;
    const requestInit = this.buildRequestOptions(options);
    const headers: Record<string, string> = {
      ...(requestInit.headers as Record<string, string> | undefined),
    };

    if (typeof window !== 'undefined' && !headers['x-business-id']) {
      const storedBusinessId = localStorage.getItem('x-business-id');
      if (storedBusinessId) {
        headers['x-business-id'] = storedBusinessId;
      }
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        signal: requestInit.signal,
        headers,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiError('Unable to reach server to download GST document', 'NETWORK_ERROR', 0);
    }

    if (!response.ok) {
      let message = `Failed to download GST document (Status: ${response.status})`;
      let code = 'DOWNLOAD_FAILED';
      let details: Record<string, unknown> = {};
      try {
        const parsed = (await response.json()) as {
          error?: { message?: string; code?: string; details?: Record<string, unknown> };
        };
        if (parsed?.error?.message) message = parsed.error.message;
        if (parsed?.error?.code) code = parsed.error.code;
        if (parsed?.error?.details) details = parsed.error.details;
      } catch {
        // Non-JSON error response
      }
      throw new ApiError(message, code, response.status, details);
    }

    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      throw new ApiError('Server returned an empty document file', 'EMPTY_DOCUMENT', 502);
    }

    const filename = extractFilenameFromDisposition(
      response.headers.get('content-disposition'),
      fallbackFilename
    );
    const contentType = response.headers.get('content-type') || blob.type || 'application/pdf';
    return { blob, filename, contentType };
  }

  public async downloadGstPdfBlob(
    invoiceId: string,
    options?: GstRequestOptions & { format?: 'pdf' | 'png'; disposition?: 'attachment' | 'inline' }
  ): Promise<{ blob: Blob; filename: string; contentType: string }> {
    const format = options?.format || 'pdf';
    const disposition = options?.disposition || 'attachment';
    const fallbackName = `gst-invoice-${invoiceId}.${format}`;
    return this.fetchBinaryResource(
      `/gst-invoices/${invoiceId}/download?format=${format}&disposition=${disposition}`,
      fallbackName,
      options
    );
  }

  public async retryGstPdf(
    invoiceId: string,
    options?: GstRequestOptions
  ): Promise<GstRetryPdfResponse> {
    return this.post<GstRetryPdfResponse>(
      `/gst-invoices/${invoiceId}/documents/pdf/retry`,
      {},
      this.buildRequestOptions(options)
    );
  }

  public async createGstShareLink(
    invoiceId: string,
    expiresAt?: string | null,
    options?: GstRequestOptions
  ): Promise<GstShareLinkResponse> {
    const effectiveOptions: GstRequestOptions = {
      ...options,
      idempotencyKey: options?.idempotencyKey || createOperationIdempotencyKey('gst-share', invoiceId),
    };
    return this.post<GstShareLinkResponse>(
      `/gst-invoices/${invoiceId}/share`,
      expiresAt ? { expiresAt } : {},
      this.buildRequestOptions(effectiveOptions)
    );
  }

  public async disableGstShareLink(
    invoiceId: string,
    options?: GstRequestOptions
  ): Promise<{ message: string }> {
    return this.post<{ message: string }>(
      `/gst-invoices/${invoiceId}/share/disable`,
      {},
      this.buildRequestOptions(options)
    );
  }

  public async downloadPublicInvoicePdfBlob(
    token: string,
    disposition: 'inline' | 'attachment' = 'inline'
  ): Promise<{ blob: Blob; filename: string; contentType: string }> {
    return this.fetchBinaryResource(
      `/public/invoices/${encodeURIComponent(token)}/pdf?disposition=${disposition}`,
      'gst-tax-invoice.pdf'
    );
  }

  // Sharing Module API calls
  public async createShareLink(invoiceId: string, expiresAt?: string): Promise<{ shareUrl: string; expiresAt: string | null }> {
    const data = await this.post<{ shareUrl: string; expiresAt: string | null }>(`/invoices/${invoiceId}/share`, { expiresAt });
    return data;
  }

  public async disableShareLink(invoiceId: string): Promise<any> {
    return this.post<any>(`/invoices/${invoiceId}/share/disable`, {});
  }

  public async getPublicInvoice(token: string): Promise<{ invoice: any }> {
    return this.get<{ invoice: any }>(`/public/invoices/${token}`);
  }

  // Upload Sessions API calls
  public async createUploadSession(payload: { invoiceId?: string; metadata?: any }): Promise<any> {
    return this.post<any>('/upload-sessions', payload);
  }

  public async getUploadSessionStatus(sessionId: string): Promise<any> {
    return this.get<any>(`/upload-sessions/${sessionId}/status`);
  }

  public async cancelUploadSession(sessionId: string): Promise<any> {
    return this.post<any>(`/upload-sessions/${sessionId}/cancel`, {});
  }

  public async directUploadProof(file: File): Promise<{ proof: any }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.post<{ proof: any }>('/upload-sessions/direct-upload', formData);
  }

  public async getPublicUploadSession(token: string): Promise<any> {
    return this.get<any>(`/upload-sessions/public/${token}`);
  }

  public async uploadPublicProof(token: string, file: File): Promise<{ proof: any }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.post<{ proof: any }>(`/upload-sessions/public/${token}/upload`, formData);
  }

  // Phase 10.5 — Account Security, 2FA & Workspace Security Monitoring
  public async verifyTwoFactorLogin(payload: {
    challengeToken: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<{ user: any; usedRecoveryCode?: boolean; remainingRecoveryCodes?: number }> {
    return this.post('/auth/2fa/verify-login', payload);
  }

  public async getAccountSecurity(): Promise<{
    twoFactorEnabled: boolean;
    twoFactorEnrolledAt: string | null;
    remainingRecoveryCodes: number;
    passwordChangedAt: string | null;
    lastLoginAt: string | null;
    hasRecentSensitiveAuth: boolean;
    isPrivileged: boolean;
    twoFactorRecommended: boolean;
    recentEvents: Array<any>;
  }> {
    return this.get('/auth/security');
  }

  public async reauthenticate(payload: { currentPassword: string; code?: string }): Promise<{
    reauthenticatedAt: string;
    validForSeconds: number;
  }> {
    return this.post('/auth/reauthenticate', payload);
  }

  public async startTwoFactorEnrollment(payload: { currentPassword?: string }): Promise<{
    otpauthUrl: string;
    qrCodeDataUrl: string;
    manualEntryKey: string;
    expiresAt: string;
  }> {
    return this.post('/auth/2fa/enroll/start', payload);
  }

  public async confirmTwoFactorEnrollment(code: string): Promise<{
    enabled: boolean;
    enrolledAt: string;
    recoveryCodes: string[];
  }> {
    return this.post('/auth/2fa/enroll/confirm', { code });
  }

  public async disableTwoFactor(payload: {
    currentPassword: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<{ enabled: boolean; message: string }> {
    return this.post('/auth/2fa/disable', payload);
  }

  public async regenerateRecoveryCodes(payload: {
    currentPassword: string;
    code: string;
  }): Promise<{ recoveryCodes: string[] }> {
    return this.post('/auth/2fa/recovery-codes/regenerate', payload);
  }

  public async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
    code?: string;
  }): Promise<{ message: string }> {
    return this.post('/auth/change-password', payload);
  }

  public async revokeOtherSessions(payload: { currentPassword?: string }): Promise<{ message: string }> {
    return this.post('/auth/sessions/revoke-others', payload);
  }

  public async getSecuritySummary(): Promise<any> {
    return this.get('/security/summary');
  }

  public async getSecurityEvents(params?: { page?: number; limit?: number; category?: string; alertsOnly?: boolean }): Promise<any> {
    const sp = new URLSearchParams();
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.category) sp.set('category', params.category);
    if (params?.alertsOnly) sp.set('alertsOnly', 'true');
    const qs = sp.toString();
    return this.get(`/security/events${qs ? `?${qs}` : ''}`);
  }
}

export const apiClient = new ApiClient();
export default apiClient;

