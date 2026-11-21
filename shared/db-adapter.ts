export interface DbResult<T = Record<string, unknown>> {
  results: T[];
  meta?: {
    changes?: number;
  };
}

export interface DbClient {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  execRaw(sql: string): Promise<void>;
}

// Native Cloudflare D1 binding interface (Workers & Pages Functions)
export interface CloudflareD1Binding {
  prepare(query: string): {
    bind(...values: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<DbResult<T>>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<{ meta?: { changes?: number } }>;
    };
    all<T = Record<string, unknown>>(): Promise<DbResult<T>>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
    run(): Promise<{ meta?: { changes?: number } }>;
  };
  exec(query: string): Promise<unknown>;
}

export function createWorkerD1Client(db: CloudflareD1Binding): DbClient {
  return {
    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      const res = params.length > 0 ? await stmt.bind(...params).all<T>() : await stmt.all<T>();
      return res.results ?? [];
    },
    async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = db.prepare(sql);
      return params.length > 0 ? await stmt.bind(...params).first<T>() : await stmt.first<T>();
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const stmt = db.prepare(sql);
      const res = params.length > 0 ? await stmt.bind(...params).run() : await stmt.run();
      return { changes: res.meta?.changes ?? 0 };
    },
    async execRaw(sql: string): Promise<void> {
      const cleaned = sql.replace(/--[^\n]*/g, '');
      const statements = cleaned
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const stmt of statements) {
        await db.prepare(stmt).run();
      }
    },
  };
}

// Cloudflare D1 REST API client for Node.js local preview server
export function createRestD1Client(config: {
  accountId: string;
  databaseId: string;
  apiToken: string;
}): DbClient {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/query`;

  async function query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<DbResult<T>> {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql, params }),
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json()) as {
      success: boolean;
      errors?: Array<{ message: string }>;
      result?: Array<{ results?: T[]; meta?: { changes?: number }; success?: boolean }>;
    };
    if (!res.ok || !json.success) {
      const errMsg = json.errors?.map((e) => e.message).join('; ') || `Cloudflare D1 HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    const firstResult = json.result?.[0];
    return {
      results: firstResult?.results ?? [],
      meta: firstResult?.meta,
    };
  }

  return {
    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await query<T>(sql, params);
      return res.results;
    },
    async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const res = await query<T>(sql, params);
      return res.results[0] ?? null;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const res = await query(sql, params);
      return { changes: res.meta?.changes ?? 0 };
    },
    async execRaw(sql: string): Promise<void> {
      const cleaned = sql.replace(/--[^\n]*/g, '');
      const statements = cleaned
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const stmt of statements) {
        await query(stmt);
      }
    },
  };
}
