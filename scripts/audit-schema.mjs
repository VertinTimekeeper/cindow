#!/usr/bin/env node
/**
 * audit-schema.mjs —— 只读比对 prisma/schema.prisma 与数据库实际结构。
 *
 * 比对三类差异（有任意一项就非零退出）：
 * 1. 字段：模型/列是否存在、列类型是否匹配
 * 2. 可空性：schema 的 `?` 与 information_schema.is_nullable 是否一致
 * 3. 索引：主键、@unique/@@unique、@@index 的列与顺序是否一致
 *
 * 刻意不做的事：
 * - 不执行 migrate / db push / 任何 DDL，避免把并行开发中的 schema 冲突写进库
 * - 不比对默认值与索引名（不同 Prisma 版本生成的默认值表达式、索引命名会漂移）
 * - 标量数组（String[]）在 PostgreSQL 里由 Prisma 建成可空列，可空性不作为差异
 *
 * 退出码：0 一致；1 有差异；2 无法执行（缺 DATABASE_URL / 连不上库）
 *
 * 用法：npm run audit:schema
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_PATH = path.join(repoRoot, "prisma", "schema.prisma");

const SCALAR_TYPES = {
  String: { sql: ["text", "character varying", "varchar"], udt: ["text", "varchar"] },
  Int: { sql: ["integer", "int4"], udt: ["int4"] },
  BigInt: { sql: ["bigint", "int8"], udt: ["int8"] },
  Float: { sql: ["double precision", "float8"], udt: ["float8"] },
  Decimal: { sql: ["numeric"], udt: ["numeric"] },
  Boolean: { sql: ["boolean", "bool"], udt: ["bool"] },
  Json: { sql: ["jsonb", "json"], udt: ["jsonb", "json"] },
  Bytes: { sql: ["bytea"], udt: ["bytea"] },
};

function dateTimeTypes(attrs) {
  return /@db\.Timestamptz/.test(attrs)
    ? { sql: ["timestamp with time zone", "timestamptz"], udt: ["timestamptz"] }
    : { sql: ["timestamp without time zone", "timestamp"], udt: ["timestamp"] };
}

function stripComments(line) {
  const index = line.indexOf("//");
  return (index >= 0 ? line.slice(0, index) : line).trim();
}

function parseSchema(source) {
  const models = [];
  const enums = new Set();
  let current = null;

  for (const raw of source.split(/\r?\n/)) {
    const line = stripComments(raw);
    if (!line) continue;

    if (/^enum\s+\w+\s*\{/.test(line)) {
      const name = /^enum\s+(\w+)\s*\{/.exec(line)[1];
      enums.add(name);
      current = null;
      continue;
    }

    const modelMatch = /^model\s+(\w+)\s*\{/.exec(line);
    if (modelMatch) {
      current = { name: modelMatch[1], table: modelMatch[1], fields: [], attrs: [] };
      models.push(current);
      continue;
    }

    if (!current) continue;
    if (line.startsWith("}")) {
      current = null;
      continue;
    }
    if (line.startsWith("@@")) {
      current.attrs.push(line);
      continue;
    }

    const fieldMatch = /^(\w+)\s+([A-Za-z_][\w.]*)(\[\])?(\?)?\s*(.*)$/.exec(line);
    if (!fieldMatch) continue;
    current.fields.push({
      name: fieldMatch[1],
      type: fieldMatch[2],
      isList: Boolean(fieldMatch[3]),
      optional: Boolean(fieldMatch[4]),
      attrs: fieldMatch[5] ?? "",
    });
  }

  for (const model of models) {
    const mapped = /@@map\(\s*"([^"]+)"\s*\)/.exec(model.attrs.join(" "));
    if (mapped) model.table = mapped[1];
  }

  return { models, enums };
}

function columnName(field) {
  const mapped = /@map\(\s*"([^"]+)"\s*\)/.exec(field.attrs);
  return mapped ? mapped[1] : field.name;
}

function isRelationField(field, modelNames) {
  return modelNames.has(field.type) || field.attrs.includes("@relation(");
}

function typeCandidates(field, enums) {
  const base = SCALAR_TYPES[field.type] ?? (enums.has(field.type)
    ? { sql: [field.type], udt: [field.type] }
    : { sql: [field.type.toLowerCase()], udt: [field.type.toLowerCase()] });
  if (field.type === "DateTime") return dateTimeTypes(field.attrs);
  return base;
}

function normalizeDbColumn(row) {
  if (row.data_type === "ARRAY") {
    return { array: true, type: row.udt_name.replace(/^_/, "") };
  }
  if (row.data_type === "USER-DEFINED") {
    return { array: false, type: row.udt_name };
  }
  return { array: false, type: row.data_type.toLowerCase() };
}

function expectedColumns(model, modelNames, enums) {
  return model.fields
    .filter((field) => !isRelationField(field, modelNames))
    .map((field) => ({
      field,
      name: columnName(field),
      candidates: typeCandidates(field, enums),
    }));
}

function parseIndexColumns(attr, fieldByPrismaName) {
  const bracket = /\[([^\]]*)\]/.exec(attr);
  if (!bracket) return null;
  return bracket[1]
    .split(",")
    .map((part) => part.trim().replace(/\(.*\)$/, ""))
    .filter(Boolean)
    .map((name) => fieldByPrismaName.get(name) ?? name);
}

function expectedIndexes(model, modelNames) {
  const scalar = model.fields.filter((field) => !isRelationField(field, modelNames));
  const fieldByPrismaName = new Map(scalar.map((field) => [field.name, columnName(field)]));
  const indexes = [];

  const idField = scalar.find((field) => /@id\b/.test(field.attrs));
  if (idField) {
    indexes.push({
      columns: [columnName(idField)],
      unique: true,
      primary: true,
      source: `@id(${idField.name})`,
    });
  }

  for (const field of scalar) {
    if (/@unique\b/.test(field.attrs)) {
      indexes.push({
        columns: [columnName(field)],
        unique: true,
        primary: false,
        source: `@unique(${field.name})`,
      });
    }
  }

  for (const attr of model.attrs) {
    if (attr.startsWith("@@id(")) {
      const columns = parseIndexColumns(attr, fieldByPrismaName);
      if (columns) indexes.push({ columns, unique: true, primary: true, source: attr });
    } else if (attr.startsWith("@@unique(")) {
      const columns = parseIndexColumns(attr, fieldByPrismaName);
      if (columns) indexes.push({ columns, unique: true, primary: false, source: attr });
    } else if (attr.startsWith("@@index(")) {
      const columns = parseIndexColumns(attr, fieldByPrismaName);
      if (columns) indexes.push({ columns, unique: false, primary: false, source: attr });
    }
  }

  return indexes;
}

function loadDotEnv() {
  if (process.env.DATABASE_URL) return;
  try {
    const content = readFileSync(path.join(repoRoot, ".env"), "utf8");
    for (const line of content.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(match[1] in process.env)) process.env[match[1]] = value;
    }
  } catch {
    // 没有 .env 就交给下面的缺参分支
  }
}

function connectionString(raw) {
  try {
    const url = new URL(raw);
    // connection_limit 是 Prisma 的连接池参数，node-postgres 不认
    url.searchParams.delete("connection_limit");
    return url.toString();
  } catch {
    return raw;
  }
}

function describeTarget(raw) {
  try {
    const url = new URL(raw);
    return `${url.hostname}:${url.port || 5432}${url.pathname}`;
  } catch {
    return "(无法解析 DATABASE_URL)";
  }
}

function formatColumns(columns) {
  return `[${columns.join(", ")}]`;
}

async function main() {
  const source = readFileSync(SCHEMA_PATH, "utf8");
  const { models, enums } = parseSchema(source);
  const modelNames = new Set(models.map((model) => model.name));

  loadDotEnv();
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) {
    console.error("✗ 缺少 DATABASE_URL：请在仓库根 .env 或环境变量里配置");
    process.exit(2);
  }

  const client = new Client({ connectionString: connectionString(rawUrl) });
  try {
    await client.connect();
  } catch (error) {
    console.error(`✗ 连接数据库失败：${error.message}`);
    process.exit(2);
  }

  try {
    // 单条连接上串行查询：pg 8.23 起不再支持在同一个 client 上并发 query
    const tableRows = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    const columnRows = await client.query(
      `SELECT table_name, column_name, data_type, udt_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
       ORDER BY table_name, ordinal_position`,
    );
    const indexRows = await client.query(
      `SELECT t.relname AS table_name, i.relname AS index_name,
              ix.indisunique AS is_unique, ix.indisprimary AS is_primary,
              a.attname AS column_name, k.ord
       FROM pg_index ix
       JOIN pg_class t ON t.oid = ix.indrelid
       JOIN pg_class i ON i.oid = ix.indexrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
       WHERE n.nspname = 'public' AND t.relkind = 'r'
       ORDER BY t.relname, i.relname, k.ord`,
    );

    const dbTables = new Set(
      tableRows.rows.map((row) => row.table_name).filter((name) => name !== "_prisma_migrations"),
    );

    const columnsByTable = new Map();
    for (const row of columnRows.rows) {
      if (row.table_name === "_prisma_migrations") continue;
      if (!columnsByTable.has(row.table_name)) columnsByTable.set(row.table_name, new Map());
      columnsByTable.get(row.table_name).set(row.column_name, row);
    }

    const indexesByTable = new Map();
    for (const row of indexRows.rows) {
      if (row.table_name === "_prisma_migrations") continue;
      if (!indexesByTable.has(row.table_name)) indexesByTable.set(row.table_name, new Map());
      const tableIndexes = indexesByTable.get(row.table_name);
      if (!tableIndexes.has(row.index_name)) {
        tableIndexes.set(row.index_name, {
          name: row.index_name,
          unique: row.is_unique,
          primary: row.is_primary,
          columns: [],
        });
      }
      tableIndexes.get(row.index_name).columns.push(row.column_name);
    }

    const diffs = [];
    const add = (message) => diffs.push(message);

    for (const model of models) {
      if (!dbTables.has(model.table)) {
        add(`表缺失：${model.name}（期望表名 ${model.table}）`);
        continue;
      }

      const dbColumns = columnsByTable.get(model.table) ?? new Map();
      const expected = expectedColumns(model, modelNames, enums);
      const expectedNames = new Set();

      for (const item of expected) {
        expectedNames.add(item.name);
        const dbColumn = dbColumns.get(item.name);
        if (!dbColumn) {
          add(`列缺失：${model.name}.${item.field.name}（DB 列 ${item.name} 不存在）`);
          continue;
        }

        const dbType = normalizeDbColumn(dbColumn);
        const typeOk = item.field.isList
          ? dbType.array && item.candidates.udt.some((candidate) => `_${candidate}` === dbColumn.udt_name)
          : !dbType.array && item.candidates.sql.includes(dbType.type);
        if (!typeOk) {
          const schemaType = `${item.field.type}${item.field.isList ? "[]" : ""}`;
          const actualType =
            dbColumn.data_type === "ARRAY" ? `${dbColumn.udt_name.replace(/^_/, "")}[]` : dbColumn.data_type;
          add(`类型不符：${model.name}.${item.field.name} schema=${schemaType} db=${actualType}`);
        }

        // 标量数组由 Prisma 建成可空列，不参与可空性比对
        if (!item.field.isList) {
          const expectedNullable = item.field.optional ? "YES" : "NO";
          if (dbColumn.is_nullable !== expectedNullable) {
            add(
              `可空性不符：${model.name}.${item.field.name} schema=${item.field.optional ? "NULL" : "NOT NULL"} db=${dbColumn.is_nullable === "YES" ? "NULL" : "NOT NULL"}`,
            );
          }
        }
      }

      for (const name of dbColumns.keys()) {
        if (!expectedNames.has(name)) {
          add(`列多余：${model.name}.${name}（schema 中没有对应字段）`);
        }
      }

      const dbModelIndexes = [...(indexesByTable.get(model.table) ?? new Map()).values()];
      compareIndexes(model, expectedIndexes(model, modelNames), dbModelIndexes, add);
    }

    for (const table of dbTables) {
      if (!models.some((model) => model.table === table)) {
        add(`表多余：${table}（schema 中没有对应模型）`);
      }
    }

    console.log(`schema:   ${path.relative(repoRoot, SCHEMA_PATH)}`);
    console.log(`database: ${describeTarget(rawUrl)}`);
    console.log(`模型 ${models.length} 个，数据库业务表 ${dbTables.size} 个`);
    console.log("");

    if (diffs.length === 0) {
      console.log("✓ 未发现字段 / 可空性 / 索引差异");
      return;
    }

    console.error(`✗ 发现 ${diffs.length} 处差异：`);
    for (const diff of diffs) console.error(`  - ${diff}`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

function compareIndexes(model, expected, dbIndexes, add) {
  const expectedPk = expected.find((index) => index.primary);
  const dbPk = dbIndexes.find((index) => index.primary);

  if (expectedPk || dbPk) {
    if (!expectedPk) {
      add(`主键多余：${model.name} DB 有 ${formatColumns(dbPk.columns)}，schema 未声明 @id/@@id`);
    } else if (!dbPk) {
      add(`主键缺失：${model.name} schema 声明 ${formatColumns(expectedPk.columns)}`);
    } else if (expectedPk.columns.join(",") !== dbPk.columns.join(",")) {
      add(
        `主键不符：${model.name} schema=${formatColumns(expectedPk.columns)} db=${formatColumns(dbPk.columns)}`,
      );
    }
  }

  const keyOf = (index) => `${index.unique ? "unique" : "index"}:${index.columns.join(",")}`;
  const expectedItems = expected.filter((index) => !index.primary);
  const dbItems = dbIndexes.filter((index) => !index.primary);

  const expectedCount = countBy(expectedItems.map(keyOf));
  const dbCount = countBy(dbItems.map(keyOf));

  for (const [key, count] of expectedCount) {
    const missing = count - (dbCount.get(key) ?? 0);
    for (let i = 0; i < missing; i += 1) {
      const source = expectedItems.find((index) => keyOf(index) === key)?.source ?? key;
      add(`索引缺失：${model.name} ${describeIndexKey(key)}（来源 ${source}）`);
    }
  }
  for (const [key, count] of dbCount) {
    const extra = count - (expectedCount.get(key) ?? 0);
    for (let i = 0; i < extra; i += 1) {
      add(`索引多余：${model.name} ${describeIndexKey(key)}`);
    }
  }
}

function describeIndexKey(key) {
  const [kind, columns] = key.split(":");
  return `${kind === "unique" ? "唯一索引" : "普通索引"} [${columns}]`;
}

function countBy(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

main().catch((error) => {
  console.error(`✗ audit-schema 执行失败：${error.stack ?? error.message}`);
  process.exit(2);
});
