import { readFile } from 'node:fs/promises';
import type { EntityManager } from 'typeorm';
import { isLoopback, SeedRefusal, type SeedConfig } from './config.js';
import { tables } from './write-batch.js';

export async function assertConnectedTarget(
  manager: EntityManager,
  config: SeedConfig,
) {
  const [
    { database, login, server, client, server_port, client_port, pid, replica },
  ] = await manager.query<
    {
      database: string;
      login: string;
      server: string | null;
      client: string | null;
      server_port: number | null;
      client_port: number | null;
      pid: number;
      replica: boolean;
    }[]
  >(`SELECT current_database() AS database, session_user AS login,
    host(inet_server_addr()) AS server, host(inet_client_addr()) AS client,
    inet_server_port() AS server_port, inet_client_port() AS client_port,
    pg_backend_pid() AS pid, pg_is_in_recovery() AS replica`);
  const socket = config.postgres.host!.startsWith('/');
  const peer = socket ? '[local]' : `${client}(${client_port})`;
  if (
    database !== config.database ||
    login !== config.postgres.username ||
    replica ||
    (socket
      ? server !== null || client !== null
      : !isLoopback(server) ||
        !isLoopback(client) ||
        server_port !== config.postgres.port)
  ) {
    throw new SeedRefusal(
      'The connected database is not the selected local PostgreSQL primary.',
    );
  }
  // Loopback alone can be an SSH tunnel or proxy. Check the actual backend process in this PID namespace.
  const cmdline = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(
    () => '',
  );
  if (
    !cmdline.startsWith('postgres: ') ||
    !cmdline.includes(` ${login} ${database} ${peer} `)
  ) {
    throw new SeedRefusal(
      'Cannot verify a native local PostgreSQL backend. Use a same-host, same-PID-namespace cluster with process titles enabled.',
    );
  }
}

export async function assertSeedSchema(manager: EntityManager, apply: boolean) {
  await manager.query('SET LOCAL search_path TO public');
  await manager.query("SET LOCAL lock_timeout = '5s'");
  if (apply) {
    // Row snapshots and natural keys remain stable even if a local application is still running.
    await manager.query(
      `LOCK TABLE ${tables.map((table) => `public.${table}`).join(', ')} IN SHARE ROW EXCLUSIVE MODE`,
    );
  }
  const [{ ready }] = await manager.query<{ ready: boolean }[]>(
    `
    SELECT count(*) = $2 AND coalesce(bool_and(
      c.relkind = 'r' AND NOT c.relrowsecurity AND NOT c.relhasrules
      AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal)
    ), false) AS ready
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
  `,
    [tables, tables.length],
  );
  if (!ready)
    throw new SeedRefusal(
      'The local database must have the migrated application tables without custom write triggers or rules.',
    );
}
