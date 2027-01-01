import { getDb, withTransaction } from '../db/index.ts';
import { seedDatabase } from '../db/seed.ts';
import { seedDemoData } from '../db/seedDemo.ts';
import { usersRepo } from '../repositories/users.repo.ts';
import { hashPassword, verifyPassword } from '../utils/password.ts';
import { generateSessionToken, hashSessionToken, sessionExpiryIso } from '../utils/session.ts';
import { AppError } from '../utils/errors.ts';
import { logAudit } from './audit.service.ts';
import { eventSyncService } from './eventSync.service.ts';
import { settingsRepo } from '../repositories/settings.repo.ts';
import { DEFAULT_FEATURES, normalizeFeaturePatch, type FeatureFlags } from '../../shared/features.ts';
import type { AuthUser, UserRole } from '../../shared/types.ts';

export const authService = {
  needsSetup(): boolean {
    return usersRepo.count() === 0;
  },

  async setupFirstAdmin(input: {
    username: string;
    fullName: string;
    password: string;
    shopName?: string;
    seedSampleData?: boolean;
    features?: Partial<FeatureFlags>;
    ipAddress: string;
    userAgent: string;
  }): Promise<{ user: AuthUser; token: string }> {
    if (usersRepo.count() > 0) {
      throw new AppError('راه‌اندازی اولیه قبلاً انجام شده است.', 409, 'ALREADY_SETUP');
    }

    const passwordHash = await hashPassword(input.password);

    const result = withTransaction((db) => {
      // Re-check atomically inside IMMEDIATE transaction
      if (usersRepo.count(db) > 0) {
        throw new AppError('راه‌اندازی اولیه قبلاً انجام شده است.', 409, 'ALREADY_SETUP');
      }

      const user = usersRepo.create(
        {
          username: input.username,
          fullName: input.fullName,
          passwordHash,
          role: 'admin',
          isActive: true,
        },
        db
      );

      const initialFeatures = input.features
        ? normalizeFeaturePatch(DEFAULT_FEATURES, input.features)
        : DEFAULT_FEATURES;

      const settingsPatch: Record<string, string> = {
        features: JSON.stringify(initialFeatures),
      };
      if (input.shopName) {
        settingsPatch.shopName = input.shopName;
      }
      settingsRepo.setMany(settingsPatch, db);

      if (input.seedSampleData) {
        seedDatabase(db, user.id);
      }

      // Queue initial warehouses, categories, products, and opening movements once
      // BEFORE seedDemoData runs (demo invoices emit their own live events automatically).
      eventSyncService.enqueueInitialSnapshot(db);

      const token = generateSessionToken();
      usersRepo.createSession(
        {
          tokenHash: hashSessionToken(token),
          userId: user.id,
          expiresAt: sessionExpiryIso(),
          ipAddress: input.ipAddress,
          userAgent: input.userAgent,
        },
        db
      );

      logAudit(
        {
          actor: user,
          action: 'create',
          entityType: 'user',
          entityId: user.id,
          after: { ...user, firstRunAdmin: true, seeded: Boolean(input.seedSampleData) },
          ipAddress: input.ipAddress,
        },
        db
      );

      return { user, token };
    });

    if (input.seedSampleData) {
      seedDemoData(result.user, input.ipAddress);
    }

    // Trigger an immediate initial push/pull cycle when connected to the central server
    eventSyncService.scheduleKick();

    return result;
  },

  async login(input: {
    username: string;
    password: string;
    ipAddress: string;
    userAgent: string;
  }): Promise<{ user: AuthUser; token: string }> {
    const db = getDb();
    usersRepo.pruneExpiredSessions(db);
    const row = usersRepo.findByUsername(input.username, db);
    if (!row || !row.is_active) {
      throw new AppError('نام کاربری یا رمز عبور اشتباه است.', 401, 'INVALID_CREDENTIALS');
    }

    const ok = await verifyPassword(input.password, row.password_hash);
    if (!ok) {
      throw new AppError('نام کاربری یا رمز عبور اشتباه است.', 401, 'INVALID_CREDENTIALS');
    }

    const token = generateSessionToken();
    usersRepo.createSession(
      {
        tokenHash: hashSessionToken(token),
        userId: row.id,
        expiresAt: sessionExpiryIso(),
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      },
      db
    );

    const user: AuthUser = {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
    };

    logAudit(
      {
        actor: user,
        action: 'login',
        entityType: 'session',
        entityId: user.id,
        ipAddress: input.ipAddress,
      },
      db
    );

    return { user, token };
  },

  logout(tokenHash: string | undefined, actor: AuthUser | undefined, ipAddress: string): void {
    if (!tokenHash) return;
    usersRepo.deleteSession(tokenHash);
    if (actor) {
      logAudit({ actor, action: 'logout', entityType: 'session', entityId: actor.id, ipAddress });
    }
  },

  listUsers(): AuthUser[] {
    return usersRepo.list();
  },

  async createUser(
    input: { username: string; fullName: string; password: string; role: UserRole; isActive: boolean },
    actor: AuthUser,
    ipAddress: string
  ): Promise<AuthUser> {
    if (usersRepo.findByUsername(input.username)) {
      throw new AppError('این نام کاربری قبلاً ثبت شده است.', 409, 'DUPLICATE_USERNAME');
    }
    const passwordHash = await hashPassword(input.password);
    const created = usersRepo.create({
      username: input.username,
      fullName: input.fullName,
      passwordHash,
      role: input.role,
      isActive: input.isActive,
    });
    logAudit({
      actor,
      action: 'create',
      entityType: 'user',
      entityId: created.id,
      after: created,
      ipAddress,
    });
    return created;
  },

  async updateUser(
    id: number,
    input: { fullName?: string; password?: string; role?: UserRole; isActive?: boolean },
    actor: AuthUser,
    ipAddress: string
  ): Promise<AuthUser> {
    const before = usersRepo.findById(id);
    if (!before) {
      throw new AppError('کاربر مورد نظر یافت نشد.', 404);
    }
    if (id === actor.id && input.isActive === false) {
      throw new AppError('نمی‌توانید حساب کاربری خودتان را غیرفعال کنید.', 400);
    }
    if (id === actor.id && input.role && input.role !== 'admin') {
      throw new AppError('نمی‌توانید نقش مدیر سیستم را از حساب خودتان بردارید.', 400);
    }

    const passwordHash =
      input.password && input.password.length >= 4 ? await hashPassword(input.password) : undefined;

    const updated = usersRepo.update(id, {
      fullName: input.fullName,
      passwordHash,
      role: input.role,
      isActive: input.isActive,
    });
    if (!updated) throw new AppError('به‌روزرسانی کاربر ناموفق بود.', 500);

    if (input.isActive === false) {
      usersRepo.deleteUserSessions(id);
    }

    logAudit({
      actor,
      action: 'update',
      entityType: 'user',
      entityId: id,
      before,
      after: updated,
      ipAddress,
    });
    return updated;
  },
};
