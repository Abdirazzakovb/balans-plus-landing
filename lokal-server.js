import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import arizaHandler from "./api/ariza.js";
import { olArizalar, yangilaHolat, ochirAriza } from "./db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(__dirname, ".env"));

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function safeEqualText(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function checkAdminAuth(req, res) {
  const adminParol = process.env.ADMIN_PAROL;
  if (!adminParol) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Serverda ADMIN_PAROL sozlanmagan.");
    return false;
  }

  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Basic ")) {
    const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
    const colonIdx = decoded.indexOf(":");
    if (colonIdx !== -1) {
      const user = decoded.slice(0, colonIdx);
      const pass = decoded.slice(colonIdx + 1);
      if (safeEqualText(user, "admin") && safeEqualText(pass, adminParol)) {
        return true;
      }
    }
  }

  res.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="Balans Plus Admin", charset="UTF-8"',
    "Content-Type": "text/plain; charset=utf-8",
  });
  res.end("Kirish taqiqlangan. Login va parol talab qilinadi.");
  return false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 16 * 1024) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://localhost:${PORT}`);
  const urlPath = reqUrl.pathname;

  if (urlPath === "/api/ariza") {
    return arizaHandler(req, res);
  }

  if (urlPath === "/admin" || urlPath === "/admin.html" || urlPath.startsWith("/api/admin")) {
    if (!checkAdminAuth(req, res)) return;

    if (req.method === "GET" && (urlPath === "/admin" || urlPath === "/admin.html")) {
      try {
        const html = await fsp.readFile(path.join(__dirname, "admin.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("admin.html faylini o‘qishda xatolik.");
      }
      return;
    }

    if (req.method === "GET" && urlPath === "/api/admin/arizalar") {
      const q = reqUrl.searchParams.get("q") || "";
      const holat = reqUrl.searchParams.get("holat") || "";
      const data = olArizalar({ q, holat });
      return sendJson(res, 200, { ok: true, ...data });
    }

    if (req.method === "GET" && urlPath === "/api/admin/csv") {
      const q = reqUrl.searchParams.get("q") || "";
      const holat = reqUrl.searchParams.get("holat") || "";
      const { rows } = olArizalar({ q, holat });
      const header = ["ID", "Ism", "Telefon", "Xizmat", "Izoh", "Holat", "Yaratilgan"];
      const lines = [
        header.map(escapeCsvCell).join(","),
        ...rows.map((r) =>
          [r.id, r.ism, r.telefon, r.xizmat, r.izoh, r.holat, r.yaratilgan]
            .map(escapeCsvCell)
            .join(",")
        ),
      ];
      const csvContent = "\uFEFF" + lines.join("\r\n");
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="arizalar.csv"',
      });
      res.end(csvContent);
      return;
    }

    const idMatch = urlPath.match(/^\/api\/admin\/arizalar\/(\d+)$/);
    if (idMatch) {
      const id = idMatch[1];

      if (req.method === "PATCH") {
        let body;
        try {
          body = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { ok: false, error: "Noto‘g‘ri JSON ma’lumot." });
        }
        const result = yangilaHolat(id, body.holat);
        if (!result.ok) {
          return sendJson(res, result.notFound ? 404 : 400, { ok: false, error: result.error });
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === "DELETE") {
        const result = ochirAriza(id);
        if (!result.ok) {
          return sendJson(res, result.notFound ? 404 : 400, { ok: false, error: result.error });
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    return sendJson(res, 404, { ok: false, error: "Admin API yo‘li topilmadi." });
  }

  if (req.method === "GET" && (urlPath === "/" || urlPath === "/index.html")) {
    try {
      const html = await fsp.readFile(path.join(__dirname, "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } catch {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("index.html faylini o‘qishda xatolik.");
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Sahifa topilmadi");
});

server.listen(PORT, "localhost", () => {
  console.log(`Server ishga tushdi: http://localhost:${PORT}`);
});
