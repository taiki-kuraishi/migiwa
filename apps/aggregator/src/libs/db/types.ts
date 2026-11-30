import type * as schema from "@migiwa/db";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

// Native と web の client で同じ repository を使えるよう、client の種類を型に含めない。
export type Db = LibSQLDatabase<typeof schema>;

// LibSQLTransaction を直接書くと、db.transaction が渡す tx（基底 class の型）と食い違い
// no-unsafe-class-instance-assignment に触れるので、callback の引数の型をそのまま使う。
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
