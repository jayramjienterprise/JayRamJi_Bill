'use client';

import React, { useMemo, useState } from 'react';
import { Edit3, Plus, Search, UserCheck, X, Check } from 'lucide-react';
import { apiClient } from '../../../../lib/api/client';
import type { Customer } from '../../../../lib/api/types';
import type { GstCustomerSnapshot } from '../../../../lib/api/gst-invoice.types';
import { INDIAN_GST_STATES, getStateNameByCode, inferStateCode } from '../../../../lib/utils/indianStates';

interface GstCustomerSectionProps {
  customers: Customer[];
  selectedCustomerId: string;
  customerSnapshot: GstCustomerSnapshot;
  isIssuedOrReported: boolean;
  onSelectCustomer: (customer: Customer) => void;
  onCustomerCreated: (customer: Customer) => void;
  onCustomerUpdatedMaster: (customer: Customer) => void;
  onSnapshotChange: (snapshot: GstCustomerSnapshot) => void;
}

const EMPTY_NEW_CUSTOMER = {
  name: '',
  phone: '',
  email: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  stateCode: '',
  postalCode: '',
  country: 'India',
  gstin: '',
  pan: '',
};

export default function GstCustomerSection({
  customers,
  selectedCustomerId,
  customerSnapshot,
  isIssuedOrReported,
  onSelectCustomer,
  onCustomerCreated,
  onCustomerUpdatedMaster,
  onSnapshotChange,
}: GstCustomerSectionProps) {
  const [customerSearch, setCustomerSearch] = useState('');
  const [editingBillTo, setEditingBillTo] = useState(false);

  // Create New Customer Modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newCustomer, setNewCustomer] = useState(EMPTY_NEW_CUSTOMER);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Explicit Save to Master Feedback
  const [savingMaster, setSavingMaster] = useState(false);
  const [masterFeedback, setMasterFeedback] = useState<string | null>(null);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const name = (c.name || '').toLowerCase();
      const phone = (c.contact?.phone || '').toLowerCase();
      const gstin = (c.taxProfile?.gstin || '').toLowerCase();
      return name.includes(q) || phone.includes(q) || gstin.includes(q);
    });
  }, [customers, customerSearch]);

  async function handleCreateCustomerSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    const trimmedName = newCustomer.name.trim();
    if (!trimmedName) {
      setCreateError('Customer name is required');
      return;
    }

    const gstinClean = newCustomer.gstin.trim().toUpperCase() || null;
    const derivedStateCode =
      newCustomer.stateCode ||
      inferStateCode({ gstin: gstinClean, stateName: newCustomer.state }) ||
      null;
    const derivedStateName =
      newCustomer.state.trim() || (derivedStateCode ? getStateNameByCode(derivedStateCode) : null);

    setCreatingCustomer(true);
    try {
      const created = await apiClient.createCustomer({
        name: trimmedName,
        contact: {
          phone: newCustomer.phone.trim() || null,
          email: newCustomer.email.trim() || null,
        },
        address: {
          line1: newCustomer.line1.trim() || null,
          line2: newCustomer.line2.trim() || null,
          city: newCustomer.city.trim() || null,
          state: derivedStateName,
          stateCode: derivedStateCode,
          postalCode: newCustomer.postalCode.trim() || null,
          country: newCustomer.country.trim() || 'India',
        },
        taxProfile: {
          gstin: gstinClean,
          pan: newCustomer.pan.trim().toUpperCase() || null,
        },
      });
      setCreateModalOpen(false);
      setNewCustomer(EMPTY_NEW_CUSTOMER);
      onCustomerCreated(created);
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create customer');
    } finally {
      setCreatingCustomer(false);
    }
  }

  async function handleSaveExplicitMasterProfile() {
    if (!selectedCustomerId) return;
    setSavingMaster(true);
    setMasterFeedback(null);
    try {
      const updated = await apiClient.updateCustomer(selectedCustomerId, {
        name: customerSnapshot.name || undefined,
        contact: {
          phone: customerSnapshot.contact?.phone || null,
          email: customerSnapshot.contact?.email || null,
        },
        address: {
          line1: customerSnapshot.address?.line1 || null,
          line2: customerSnapshot.address?.line2 || null,
          city: customerSnapshot.address?.city || null,
          state: customerSnapshot.address?.state || null,
          stateCode: customerSnapshot.address?.stateCode || null,
          postalCode: customerSnapshot.address?.postalCode || null,
          country: customerSnapshot.address?.country || 'India',
        },
        taxProfile: {
          gstin: customerSnapshot.taxProfile?.gstin?.trim().toUpperCase() || null,
          pan: customerSnapshot.taxProfile?.pan?.trim().toUpperCase() || null,
        },
      });
      onCustomerUpdatedMaster(updated);
      setMasterFeedback('Master customer record updated.');
    } catch (err: unknown) {
      setMasterFeedback(err instanceof Error ? err.message : 'Failed updating customer master');
    } finally {
      setSavingMaster(false);
    }
  }

  const hasCustomerInfo = Boolean(selectedCustomerId || customerSnapshot.name);

  return (
    <div className="bg-surface-app border border-border-app p-5 sm:p-6 rounded-xl shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-light pb-3">
        <div>
          <h2 className="text-sm font-bold text-text-primary uppercase tracking-wide">
            2. Customer &amp; Bill-To Details
          </h2>
          <p className="text-xs text-text-secondary mt-0.5">
            Select an existing customer, add a new customer, or customize Bill-To details for this invoice only.
          </p>
        </div>

        <button
          type="button"
          disabled={isIssuedOrReported}
          onClick={() => {
            setCreateError(null);
            setCreateModalOpen(true);
          }}
          className="px-3 py-1.5 bg-surface-2-app hover:bg-surface-app border border-border-app text-primary-700 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>New Customer</span>
        </button>
      </div>

      {/* Customer Search + Picker */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="gst-customer-search"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Filter Customers
          </label>
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="gst-customer-search"
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Search name, phone, or GSTIN..."
              className="w-full pl-8 pr-7 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs font-medium text-text-primary focus:outline-none focus:border-border-focus"
            />
            {customerSearch && (
              <button
                type="button"
                onClick={() => setCustomerSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary cursor-pointer"
                aria-label="Clear customer search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div>
          <label
            htmlFor="gst-customer-select"
            className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-1"
          >
            Select Customer <span className="text-danger-app">*</span>
          </label>
          <select
            id="gst-customer-select"
            disabled={isIssuedOrReported}
            value={selectedCustomerId}
            onChange={(e) => {
              const cid = e.target.value;
              const match = customers.find((c) => (c.id || (c as { _id?: string })._id) === cid);
              if (match) {
                setMasterFeedback(null);
                onSelectCustomer(match);
              }
            }}
            className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm font-semibold text-text-primary focus:outline-none focus:border-border-focus cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <option value="">-- Choose Customer --</option>
            {filteredCustomers.map((c) => {
              const cid = c.id || (c as { _id?: string })._id || '';
              const extra = c.taxProfile?.gstin || c.contact?.phone;
              return (
                <option key={cid} value={cid}>
                  {c.name} {extra ? `(${extra})` : ''}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {/* Selected Bill-To Card & Invoice-Specific Edit Toggle */}
      {hasCustomerInfo && (
        <div className="bg-surface-2-app/50 border border-border-app rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-text-primary text-sm">
                <UserCheck className="w-4 h-4 text-primary-700 shrink-0" aria-hidden="true" />
                <span>{customerSnapshot.name || 'Customer'}</span>
              </div>
              <p className="text-text-secondary">
                {[
                  customerSnapshot.address?.line1,
                  customerSnapshot.address?.line2,
                  customerSnapshot.address?.city,
                  customerSnapshot.address?.state,
                  customerSnapshot.address?.stateCode ? `(${customerSnapshot.address.stateCode})` : null,
                  customerSnapshot.address?.postalCode,
                ]
                  .filter(Boolean)
                  .join(', ') || 'No billing address set'}
              </p>
              <p className="text-text-secondary font-mono text-[11px]">
                GSTIN: {customerSnapshot.taxProfile?.gstin || 'Unregistered / Not Set'}
                {customerSnapshot.contact?.phone ? ` · Ph: ${customerSnapshot.contact.phone}` : ''}
                {customerSnapshot.contact?.email ? ` · ${customerSnapshot.contact.email}` : ''}
              </p>
            </div>

            {!isIssuedOrReported && (
              <button
                type="button"
                onClick={() => setEditingBillTo((prev) => !prev)}
                className="px-3 py-1.5 bg-surface-app hover:bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{editingBillTo ? 'Done Editing Bill-To' : 'Edit Bill-To Snapshot'}</span>
              </button>
            )}
          </div>

          {editingBillTo && !isIssuedOrReported && (
            <div className="pt-3 border-t border-border-light space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-info-soft border border-info-app/20 px-3 py-2 rounded-lg text-info-app">
                <span className="font-medium">
                  Edits here apply to <strong>this GST invoice only</strong> and leave the master customer profile unchanged.
                </span>
                {selectedCustomerId && (
                  <button
                    type="button"
                    disabled={savingMaster}
                    onClick={handleSaveExplicitMasterProfile}
                    className="px-2.5 py-1 bg-surface-app border border-info-app/30 rounded font-semibold hover:bg-surface-2-app cursor-pointer disabled:opacity-50"
                  >
                    {savingMaster ? 'Saving Master…' : 'Also Update Master Customer'}
                  </button>
                )}
              </div>

              {masterFeedback && (
                <p className="text-xs font-semibold text-primary-700">{masterFeedback}</p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Billing Name</label>
                  <input
                    type="text"
                    value={customerSnapshot.name || ''}
                    onChange={(e) =>
                      onSnapshotChange({ ...customerSnapshot, name: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Phone</label>
                  <input
                    type="text"
                    value={customerSnapshot.contact?.phone || ''}
                    onChange={(e) =>
                      onSnapshotChange({
                        ...customerSnapshot,
                        contact: { ...customerSnapshot.contact, phone: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Email</label>
                  <input
                    type="email"
                    value={customerSnapshot.contact?.email || ''}
                    onChange={(e) =>
                      onSnapshotChange({
                        ...customerSnapshot,
                        contact: { ...customerSnapshot.contact, email: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">GSTIN</label>
                  <input
                    type="text"
                    maxLength={15}
                    value={customerSnapshot.taxProfile?.gstin || ''}
                    onChange={(e) => {
                      const gstin = e.target.value.toUpperCase();
                      const inferred = inferStateCode({ gstin });
                      onSnapshotChange({
                        ...customerSnapshot,
                        taxProfile: { ...customerSnapshot.taxProfile, gstin },
                        address: inferred
                          ? {
                              ...customerSnapshot.address,
                              stateCode: inferred,
                              state: getStateNameByCode(inferred) || customerSnapshot.address?.state,
                            }
                          : customerSnapshot.address,
                      });
                    }}
                    placeholder="15-digit GSTIN"
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-mono text-text-primary uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Address Line 1</label>
                  <input
                    type="text"
                    value={customerSnapshot.address?.line1 || ''}
                    onChange={(e) =>
                      onSnapshotChange({
                        ...customerSnapshot,
                        address: { ...customerSnapshot.address, line1: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">City</label>
                  <input
                    type="text"
                    value={customerSnapshot.address?.city || ''}
                    onChange={(e) =>
                      onSnapshotChange({
                        ...customerSnapshot,
                        address: { ...customerSnapshot.address, city: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Billing State &amp; Code</label>
                  <select
                    value={customerSnapshot.address?.stateCode || ''}
                    onChange={(e) => {
                      const code = e.target.value;
                      onSnapshotChange({
                        ...customerSnapshot,
                        address: {
                          ...customerSnapshot.address,
                          stateCode: code || null,
                          state: (code ? getStateNameByCode(code) : null) || customerSnapshot.address?.state,
                        },
                      });
                    }}
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary cursor-pointer"
                  >
                    <option value="">-- State Code --</option>
                    {INDIAN_GST_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Postal Code</label>
                  <input
                    type="text"
                    value={customerSnapshot.address?.postalCode || ''}
                    onChange={(e) =>
                      onSnapshotChange({
                        ...customerSnapshot,
                        address: { ...customerSnapshot.address, postalCode: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">PAN</label>
                  <input
                    type="text"
                    maxLength={10}
                    value={customerSnapshot.taxProfile?.pan || ''}
                    onChange={(e) =>
                      onSnapshotChange({
                        ...customerSnapshot,
                        taxProfile: {
                          ...customerSnapshot.taxProfile,
                          pan: e.target.value.toUpperCase(),
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-mono text-text-primary uppercase"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create New Customer Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-surface-app border border-border-app rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border-light pb-2">
              <h3 className="text-base font-bold text-text-primary">Add New Customer</h3>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="text-text-muted hover:text-text-primary cursor-pointer"
                aria-label="Close customer modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {createError && (
              <div className="p-3 bg-danger-soft border border-danger-app/20 text-danger-app text-xs rounded-lg font-medium">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateCustomerSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-text-secondary mb-1">
                  Customer / Company Name <span className="text-danger-app">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newCustomer.name}
                  onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })}
                  className="w-full px-3 py-2 bg-surface-app border border-border-app rounded-lg text-sm text-text-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Phone</label>
                  <input
                    type="text"
                    value={newCustomer.phone}
                    onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Email</label>
                  <input
                    type="email"
                    value={newCustomer.email}
                    onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">GSTIN</label>
                  <input
                    type="text"
                    maxLength={15}
                    placeholder="e.g. 24AAACA1234C1Z1"
                    value={newCustomer.gstin}
                    onChange={(e) => {
                      const gstin = e.target.value.toUpperCase();
                      const inferred = inferStateCode({ gstin });
                      setNewCustomer((prev) => ({
                        ...prev,
                        gstin,
                        stateCode: inferred || prev.stateCode,
                        state: (inferred ? getStateNameByCode(inferred) : null) || prev.state,
                      }));
                    }}
                    className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs font-mono text-text-primary uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">State &amp; Code</label>
                  <select
                    value={newCustomer.stateCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      setNewCustomer((prev) => ({
                        ...prev,
                        stateCode: code,
                        state: getStateNameByCode(code) || prev.state,
                      }));
                    }}
                    className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary cursor-pointer"
                  >
                    <option value="">-- Select State --</option>
                    {INDIAN_GST_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">Address Line 1</label>
                  <input
                    type="text"
                    value={newCustomer.line1}
                    onChange={(e) => setNewCustomer({ ...newCustomer, line1: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-text-secondary mb-1">City</label>
                  <input
                    type="text"
                    value={newCustomer.city}
                    onChange={(e) => setNewCustomer({ ...newCustomer, city: e.target.value })}
                    className="w-full px-3 py-1.5 bg-surface-app border border-border-app rounded-lg text-xs text-text-primary"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-border-light">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2 bg-surface-2-app border border-border-app rounded-lg text-xs font-semibold text-text-primary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCustomer}
                  className="px-4 py-2 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{creatingCustomer ? 'Saving…' : 'Create & Select'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
