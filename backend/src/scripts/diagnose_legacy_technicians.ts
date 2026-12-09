import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { env } from '../config/env';
import { BusinessMember } from '../database/models/BusinessMember';
import { User } from '../database/models/User';

export interface LegacyTechnicianDiagnosticFinding {
  memberId: string;
  businessId: string;
  userId: string;
  email: string;
  name: string;
  memberStatus: string;
  userStatus: string;
  reasons: string[];
}

/**
 * Read-only diagnostic inspecting legacy STAFF memberships / user accounts
 * potentially provisioned via the historical default-password workflow.
 * Never prints password hashes and never mutates any records.
 */
export async function findLegacyTechnicianAccounts(): Promise<LegacyTechnicianDiagnosticFinding[]> {
  const staffMembers = await BusinessMember.find({ role: 'STAFF' }).lean();
  const userIds = Array.from(new Set(staffMembers.map((m: any) => String(m.userId))));
  const users = await User.find({ _id: { $in: userIds } })
    .select('+passwordHash')
    .lean();

  const userMap = new Map<string, any>(users.map((u: any) => [String(u._id), u]));
  const findings: LegacyTechnicianDiagnosticFinding[] = [];

  for (const member of staffMembers as any[]) {
    const user = userMap.get(String(member.userId));
    if (!user) continue;

    const reasons: string[] = [];
    if (typeof user.email === 'string' && user.email.toLowerCase().endsWith('@jayramji.local')) {
      reasons.push('SYNTHETIC_LOCAL_EMAIL');
    }

    if (typeof user.passwordHash === 'string' && user.passwordHash.startsWith('$2')) {
      const matchesLegacyDefault = await bcrypt.compare('Tech@123', user.passwordHash);
      if (matchesLegacyDefault) {
        reasons.push('LEGACY_SHARED_DEFAULT_PASSWORD_HASH');
      }
    }

    if (reasons.length > 0) {
      findings.push({
        memberId: String(member._id),
        businessId: String(member.businessId),
        userId: String(user._id),
        email: String(user.email),
        name: String(user.name),
        memberStatus: String(member.status),
        userStatus: String(user.status),
        reasons,
      });
    }
  }

  return findings;
}

async function runCli() {
  try {
    await mongoose.connect(env.MONGODB_URI);
    const findings = await findLegacyTechnicianAccounts();
    console.log(
      JSON.stringify(
        {
          checkedAt: new Date().toISOString(),
          readOnly: true,
          flaggedCount: findings.length,
          findings,
          recommendedOperatorAction:
            findings.length > 0
              ? 'Review each flagged account with the business owner: force password reset + increment User.tokenVersion or suspend unused login access.'
              : 'No legacy default-password technician login accounts found.',
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error('Legacy technician diagnostic failed:', err);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runCli();
}
