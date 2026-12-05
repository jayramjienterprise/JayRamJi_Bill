# GST Invoice Module — Production Index Deployment Runbook

**Phase:** 1 (Schema, Numbering & Isolation)  
**Target Database:** Production MongoDB (`autoIndex` is **disabled** in `backend/src/database/db.ts` when `NODE_ENV === 'production'`).

> **CRITICAL SAFETY RULES**
> - **DO NOT** run `syncIndexes()` in production — it can drop existing indexes not declared on schemas.
> - **DO NOT** automatically rename, merge, or delete duplicate invoices or `InvoiceSequence` documents.
> - **DO NOT** expose connection strings or credentials in logs or reports.

---

## 1. Backup Recommendation
Before creating any production indexes:
1. Take an on-demand Atlas snapshot (or `mongodump --archive=... --gzip`) covering at minimum the `invoices` and `invoicesequences` collections.
2. Verify the backup completed and record the snapshot ID/timestamp.

---

## 2. Read-Only Pre-Flight Diagnostics

Run the read-only diagnostic script (or execute the `mongosh` queries below) against the target cluster during a low-traffic window:

```bash
# Uses MONGODB_URI from backend/.env (read-only queries only; performs zero writes)
npx ts-node backend/src/scripts/diagnose_invoice_indexes.ts
```

### Equivalent Read-Only `mongosh` Checks

#### A. Detect Duplicate Assigned Invoice Numbers Within a Business
```javascript
db.invoices.aggregate([
  { $match: { invoiceNumber: { $type: "string", $ne: "" } } },
  {
    $group: {
      _id: { businessId: "$businessId", invoiceNumber: "$invoiceNumber" },
      count: { $sum: 1 },
      invoiceIds: { $push: "$_id" },
      statuses: { $push: "$status" }
    }
  },
  { $match: { count: { $gt: 1 } } }
]);
```

#### B. Detect Empty-String or Invalid `invoiceNumber` Values
```javascript
db.invoices.find(
  {
    $or: [
      { invoiceNumber: "" },
      { invoiceNumber: /^\s*$/ }
    ]
  },
  { _id: 1, businessId: 1, invoiceNumber: 1, status: 1, invoiceType: 1 }
);
```
*(Note: Empty strings `""` match `{ $type: "string" }` in a partial unique index! Any `""` rows must be reviewed and normalized to `null` manually by an operator before building the unique index.)*

#### C. Inspect Existing Indexes
```javascript
db.invoices.getIndexes();
db.invoicesequences.getIndexes();
```

#### D. Detect Duplicate `InvoiceSequence` Counter Records
```javascript
db.invoicesequences.aggregate([
  {
    $group: {
      _id: { businessId: "$businessId", key: "$key" },
      count: { $sum: 1 },
      docs: { $push: { id: "$_id", prefix: "$prefix", nextNumber: "$nextNumber" } }
    }
  },
  { $match: { count: { $gt: 1 } } }
]);
```

---

## 3. Targeted Index Creation Procedure

Only proceed after Section 2 confirms **zero duplicate `(businessId, invoiceNumber)` pairs**, **zero empty-string `invoiceNumber` values**, and **zero duplicate `(businessId, key)` sequences**.

Create **only** the targeted Phase 1 indexes explicitly using `createIndex`:

```javascript
// 1. Type-scoped listing & analytics index on invoices
db.invoices.createIndex(
  { businessId: 1, invoiceType: 1, invoiceDate: -1, createdAt: -1 },
  { name: "businessId_1_invoiceType_1_invoiceDate_-1_createdAt_-1", background: true }
);

// 2. Business-scoped unique partial index for assigned invoice numbers
//    Allows multiple DRAFT invoices with invoiceNumber: null
db.invoices.createIndex(
  { businessId: 1, invoiceNumber: 1 },
  {
    name: "businessId_1_invoiceNumber_1",
    unique: true,
    partialFilterExpression: { invoiceNumber: { $type: "string" } },
    background: true
  }
);

// 3. Verify/ensure unique counter index on invoicesequences
db.invoicesequences.createIndex(
  { businessId: 1, key: 1 },
  { name: "businessId_1_key_1", unique: true, background: true }
);
```

---

## 4. Post-Creation Verification

```javascript
db.invoices.getIndexes();
db.invoicesequences.getIndexes();
```
Verify:
- `businessId_1_invoiceType_1_invoiceDate_-1_createdAt_-1` is present.
- `businessId_1_invoiceNumber_1` is present with `unique: true` and `partialFilterExpression: { invoiceNumber: { $type: "string" } }`.
- `businessId_1_key_1` is present on `invoicesequences` with `unique: true`.

---

## 5. Handling Build Failures & Staged Fallback
- **If `E11000` occurs during `createIndex` on `invoices`**:
  1. Do **not** drop or overwrite invoices automatically.
  2. Re-run Check 2A and 2B to identify the exact conflicting `_id`s and present them to the business owner for manual resolution (e.g., cancelling/renumbering an erroneous duplicate draft or normalizing `""` to `null`).
  3. If legacy normal invoices have unavoidable historical duplicates that cannot be immediately resolved by the business owner, stage uniqueness for GST first by temporarily scoping the partial filter:
     `partialFilterExpression: { invoiceType: "GST", invoiceNumber: { $type: "string" } }`
     while resolving normal duplicates before widening to all assigned invoices.

---

## 6. Rollback Considerations
Because these indexes are strictly additive, rollback (if an index interferes unexpectedly) requires only dropping the newly added index by its exact name without touching any document data:
```javascript
db.invoices.dropIndex("businessId_1_invoiceNumber_1");
db.invoices.dropIndex("businessId_1_invoiceType_1_invoiceDate_-1_createdAt_-1");
```

---

## 7. Production Activation Prerequisites (Before Enabling GST Module)
1. Confirm the status of `JRE-GST-000001` and `JRE-GST-000002` with Jay Ramji Enterprise.
2. Verify Jay Ramji Enterprise's `Business.invoiceSettings.gstPrefix` is set to `"JRE-GST"` (and `tagline`, `address.stateCode`, `taxProfile.gstin` are verified).
3. Explicitly initialize the Jay Ramji Enterprise `GST_INVOICE` counter with `nextNumber: 3` (only via explicit admin/maintenance procedure after confirming #1 and #2).
4. Verify `businessId_1_invoiceNumber_1` and `businessId_1_key_1` unique indexes exist in production.
