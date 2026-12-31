import type { MigrationV2 } from './002_phase2_sales_pos.ts';

export const migration008: MigrationV2 = {
  version: 8,
  name: 'registration_store_slug',
  sql: `
ALTER TABLE app_registration ADD COLUMN store_slug TEXT NOT NULL DEFAULT '';
`,
};
