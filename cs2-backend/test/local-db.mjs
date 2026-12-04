import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_cs2.sql', import.meta.url), 'utf8'));
  const prepare = sql => ({
    bind: (...values) => {
      const query = sqlite.prepare(sql);
      return {
        first: async () => query.get(...values) ?? null,
        run: async () => query.run(...values),
        all: async () => ({ results: query.all(...values) }),
      };
    },
  });
  return {
    sqlite,
    binding: {
      prepare,
      async batch(statements) {
        sqlite.exec('BEGIN');
        try {
          const result = [];
          for (const statement of statements) result.push(await statement.run());
          sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}
