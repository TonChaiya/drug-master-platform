import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import mysql from "mysql2/promise";
import { bootstrapEmptyDatabase, isLocalBootstrapDatabase } from "./db-baseline.mjs";

try {
  const { values } = parseArgs({
    options: { "env-file": { type: "string" }, "confirm-db": { type: "string" } },
  });
  const envPath = values["env-file"];
  const database = values["confirm-db"];
  if (!envPath || !isAbsolute(envPath) || !isLocalBootstrapDatabase(database)) {
    throw new Error("BOOTSTRAP_ARGUMENTS_REQUIRED");
  }

  const repo = await realpath(fileURLToPath(new URL("../", import.meta.url)));
  const resolvedEnv = await realpath(envPath);
  const fromRepo = relative(repo, resolvedEnv);
  if (!isAbsolute(fromRepo) && !/^\.\.(?:[\\/]|$)/.test(fromRepo)) {
    throw new Error("BOOTSTRAP_EXTERNAL_ENV_REQUIRED");
  }
  const env = parseEnv(await readFile(resolvedEnv, "utf8"));
  if (env.DB_HOST !== "127.0.0.1" || env.DB_PORT !== "3306" ||
      env.DB_DATABASE !== database || !env.DB_USERNAME || !env.DB_PASSWORD ||
      !["true", "false"].includes(env.DB_SSL)) {
    throw new Error("BOOTSTRAP_TARGET_REJECTED");
  }

  const connection = await mysql.createConnection({
    host: "127.0.0.1",
    port: 3306,
    database,
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    ssl: env.DB_SSL === "true" ? { rejectUnauthorized: true, minVersion: "TLSv1.2" } : undefined,
    multipleStatements: true,
    connectTimeout: 5000,
  });
  try {
    const count = await bootstrapEmptyDatabase(connection, database);
    console.log(`Installed MySQL baseline 0022 on ${database} (${count} historical journal entries).`);
  } finally {
    await connection.end();
  }
} catch (error) {
  const identifier = [error?.code, error?.message]
    .find((value) => typeof value === "string" && /^(?:BOOTSTRAP_|ERR_|ER_)[A-Z0-9_]+$/.test(value));
  console.error(`Local bootstrap failed (${identifier ?? "UNEXPECTED_ERROR"}). If DDL started, inspect the isolated schema before retrying.`);
  process.exitCode = 1;
}
