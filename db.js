import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, "arizalar.db");

const db = new DatabaseSync(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS arizalar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ism TEXT NOT NULL,
    telefon TEXT NOT NULL,
    xizmat TEXT NOT NULL,
    izoh TEXT NOT NULL DEFAULT '',
    holat TEXT NOT NULL DEFAULT 'yangi',
    yaratilgan TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  )
`);

const insertArizaStmt = db.prepare(
  "INSERT INTO arizalar (ism, telefon, xizmat, izoh) VALUES (?, ?, ?, ?)"
);

const ALLOWED_HOLATLAR = new Set(["yangi", "jarayonda", "mijoz", "rad"]);

const countByHolatStmt = db.prepare(
  "SELECT holat, COUNT(*) AS soni FROM arizalar GROUP BY holat"
);

const updateHolatStmt = db.prepare(
  "UPDATE arizalar SET holat = ? WHERE id = ?"
);

const deleteArizaStmt = db.prepare(
  "DELETE FROM arizalar WHERE id = ?"
);

/**
 * Yangi arizani SQLite bazasiga saqlaydi va uning ID raqamini qaytaradi.
 */
export function saqlaAriza({ ism, telefon, xizmat, izoh = "" }) {
  const result = insertArizaStmt.run(ism, telefon, xizmat, izoh);
  return { id: Number(result.lastInsertRowid) };
}

/**
 * Arizalar ro'yxatini qidiruv va holat filtri bilan qaytaradi (yangilari tepada).
 */
export function olArizalar({ q = "", holat = "" } = {}) {
  const conditions = [];
  const params = [];

  const cleanHolat = typeof holat === "string" ? holat.trim() : "";
  if (cleanHolat && ALLOWED_HOLATLAR.has(cleanHolat)) {
    conditions.push("holat = ?");
    params.push(cleanHolat);
  }

  const cleanQ = typeof q === "string" ? q.trim() : "";
  if (cleanQ) {
    const pattern = `%${cleanQ}%`;
    conditions.push("(ism LIKE ? OR telefon LIKE ? OR xizmat LIKE ? OR izoh LIKE ?)");
    params.push(pattern, pattern, pattern, pattern);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT id, ism, telefon, xizmat, izoh, holat, yaratilgan FROM arizalar ${whereClause} ORDER BY id DESC`;
  const rows = db.prepare(sql).all(...params);

  const counts = { jami: 0, yangi: 0, jarayonda: 0, mijoz: 0, rad: 0 };
  for (const row of countByHolatStmt.all()) {
    const count = Number(row.soni) || 0;
    counts.jami += count;
    if (Object.hasOwn(counts, row.holat)) {
      counts[row.holat] = count;
    }
  }

  return { rows, counts };
}

/**
 * Ariza holatini yangilaydi.
 */
export function yangilaHolat(id, holat) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) {
    return { ok: false, error: "Noto‘g‘ri ariza ID." };
  }
  if (!ALLOWED_HOLATLAR.has(holat)) {
    return { ok: false, error: "Noto‘g‘ri holat qiymati." };
  }
  const result = updateHolatStmt.run(holat, numId);
  if (result.changes === 0) {
    return { ok: false, notFound: true, error: "Ariza topilmadi." };
  }
  return { ok: true };
}

/**
 * Arizani bazadan o'chiradi.
 */
export function ochirAriza(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) {
    return { ok: false, error: "Noto‘g‘ri ariza ID." };
  }
  const result = deleteArizaStmt.run(numId);
  if (result.changes === 0) {
    return { ok: false, notFound: true, error: "Ariza topilmadi." };
  }
  return { ok: true };
}

export default db;
