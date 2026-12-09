import mongoose, { ClientSession } from 'mongoose';

export interface MongoTopologyInfo {
  topology: 'replica_set' | 'mongos' | 'standalone' | 'unknown';
  supportsTransactions: boolean;
  setName: string | null;
}

let cachedTopology: {
  key: string;
  info: MongoTopologyInfo;
  expiresAt: number;
} | null = null;

export async function inspectMongoTopology(forceRefresh = false): Promise<MongoTopologyInfo> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    cachedTopology = null;
    return { topology: 'unknown', supportsTransactions: false, setName: null };
  }

  const key = `${mongoose.connection.host || ''}:${mongoose.connection.port || ''}/${mongoose.connection.name || ''}`;
  if (!forceRefresh && cachedTopology && cachedTopology.key === key && cachedTopology.expiresAt > Date.now()) {
    return cachedTopology.info;
  }

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    const info: MongoTopologyInfo = hello?.setName
      ? { topology: 'replica_set', supportsTransactions: true, setName: String(hello.setName) }
      : hello?.msg === 'isdbgrid'
        ? { topology: 'mongos', supportsTransactions: true, setName: null }
        : { topology: 'standalone', supportsTransactions: false, setName: null };
    cachedTopology = { key, info, expiresAt: Date.now() + 15000 };
    return info;
  } catch {
    cachedTopology = null;
    return { topology: 'unknown', supportsTransactions: false, setName: null };
  }
}

function isTransactionUnsupportedError(err: any): boolean {
  if (!err) return false;
  const errmsg = String(err.errmsg || err.message || '');
  return (
    err.code === 20 ||
    err.code === 263 ||
    err.code === 251 ||
    err.codeName === 'IllegalOperation' ||
    errmsg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    errmsg.includes('does not support transactions') ||
    errmsg.includes('transactions are not supported')
  );
}

/**
 * Executes a financial unit of work inside a real MongoDB ACID multi-document transaction
 * whenever connected to a replica set or sharded cluster (`mongos`).
 * Cleanly falls back to `callback(null)` only when MongoDB topology is standalone / non-transactional.
 * Never swallows business or validation errors (400/404/409).
 */
export async function executeWithOptionalTransaction<T>(
  callback: (session: ClientSession | null) => Promise<T>
): Promise<{ result: T; transactional: boolean }> {
  const topology = await inspectMongoTopology();
  if (!topology.supportsTransactions) {
    const result = await callback(null);
    return { result, transactional: false };
  }

  const session = await mongoose.startSession();
  try {
    let txResult!: T;
    await session.withTransaction(
      async () => {
        txResult = await callback(session);
      },
      {
        readConcern: { level: 'majority' },
        writeConcern: { w: 'majority' },
      }
    );
    return { result: txResult, transactional: true };
  } catch (err: any) {
    if (isTransactionUnsupportedError(err)) {
      cachedTopology = null;
      const result = await callback(null);
      return { result, transactional: false };
    }
    throw err;
  } finally {
    await session.endSession().catch(() => {});
  }
}
