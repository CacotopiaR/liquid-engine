/**
 * 平台无关 SQLite 驱动抽象（`@liquid/state` 内部契约）。
 *
 * 设计目的：
 *   - `@liquid/state` 保持纯 TypeScript，不直接导入 `expo-sqlite` 或任何原生模块；
 *   - Android / iOS 由 `apps/mobile/src/storage/expoSqliteDriver.ts` 桥接 `expo-sqlite`；
 *   - Node 单元测试与性能基准由 `node:sqlite` 直接驱动真实 SQLite + FTS5 引擎。
 */

export type SqlBindValue = string | number | null | Uint8Array;

export interface SqlRunResult {
  readonly changes: number;
}

/** 单条或事务内可执行句柄 */
export interface SqliteExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlBindValue[]): Promise<SqlRunResult>;
  getFirst<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlBindValue[],
  ): Promise<T | null>;
  getAll<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlBindValue[],
  ): Promise<T[]>;
}

/** 完整 SQLite 驱动句柄（含独占事务与关闭连接） */
export interface SqliteDriver extends SqliteExecutor {
  /** 是否为真实磁盘持久化数据库（内存库测试为 false，真机 SQLite 为 true） */
  readonly persistent: boolean;
  /**
   * 独占写事务：回调返回则 COMMIT，抛出任何异常则 ROLLBACK 并原样重抛。
   * 回调内所有查询与写入必须通过入参 `tx` 执行。
   */
  withTransaction<T>(task: (tx: SqliteExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
