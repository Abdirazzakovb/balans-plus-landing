import { saqlaAriza } from "../db.js";

const MAX_BODY_BYTES = 16 * 1024;
const LIMITS = {
  fullNameMin: 2,
  fullNameMax: 80,
  phoneMinDigits: 7,
  phoneMaxDigits: 15,
  phoneMaxLength: 30,
  serviceMax: 80,
  noteMax: 500,
};

function sendJson(res, statusCode, payload) {
  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(statusCode).json(payload);
  }
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function parseJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  if (typeof req.body === "string") {
    return JSON.parse(req.body || "{}");
  }

  return new Promise((resolve, reject) => {
    let raw = "";
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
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

function validatePayload(data) {
  const fullName = typeof data.fullName === "string" ? data.fullName.trim() : "";
  const phone = typeof data.phone === "string" ? data.phone.trim() : "";
  const serviceType = typeof data.serviceType === "string" ? data.serviceType.trim() : "";
  const note = typeof data.note === "string" ? data.note.trim() : "";
  const honeypot = typeof data.website === "string" ? data.website.trim() : "";

  if (honeypot.length > 0) {
    return { isBot: true };
  }

  if (fullName.length < LIMITS.fullNameMin || fullName.length > LIMITS.fullNameMax) {
    return {
      error: `Ism ${LIMITS.fullNameMin} dan ${LIMITS.fullNameMax} ta belgigacha bo‘lishi kerak.`,
    };
  }

  const digits = phone.replace(/\D/g, "");
  if (
    phone.length > LIMITS.phoneMaxLength ||
    !/^[+\d\s()-]+$/.test(phone) ||
    digits.length < LIMITS.phoneMinDigits ||
    digits.length > LIMITS.phoneMaxDigits
  ) {
    return { error: "Iltimos, to‘g‘ri telefon raqamini kiriting." };
  }

  if (!serviceType || serviceType.length > LIMITS.serviceMax) {
    return { error: "Iltimos, xizmat turini tanlang." };
  }

  if (note.length > LIMITS.noteMax) {
    return { error: `Izoh ${LIMITS.noteMax} ta belgidan oshmasligi kerak.` };
  }

  return {
    isBot: false,
    values: { fullName, phone, serviceType, note },
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { ok: false, error: "Faqat POST so‘rovi qabul qilinadi." });
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch (err) {
    if (err.message === "BODY_TOO_LARGE") {
      return sendJson(res, 413, { ok: false, error: "So‘rov hajmi juda katta." });
    }
    return sendJson(res, 400, { ok: false, error: "Noto‘g‘ri JSON ma’lumot." });
  }

  const check = validatePayload(body);
  if (check.isBot) {
    return sendJson(res, 200, { ok: true });
  }
  if (check.error) {
    return sendJson(res, 400, { ok: false, error: check.error });
  }

  const { fullName, phone, serviceType, note } = check.values;

  let arizaId;
  try {
    const saved = saqlaAriza({
      ism: fullName,
      telefon: phone,
      xizmat: serviceType,
      izoh: note,
    });
    arizaId = saved.id;
  } catch (err) {
    console.error("SQLite saqlash xatoligi:", err);
    return sendJson(res, 500, {
      ok: false,
      error: "Arizani bazaga saqlashda xatolik yuz berdi.",
    });
  }

  const botToken = process.env.BOT_TOKEN;
  const chatId = process.env.CHAT_ID;

  if (!botToken || !chatId) {
    console.warn("BOT_TOKEN yoki CHAT_ID topilmadi; ariza faqat bazaga saqlandi:", arizaId);
    return sendJson(res, 200, { ok: true, id: arizaId, telegramSent: false });
  }

  const text = [
    `Yangi ariza #${arizaId}`,
    "",
    `Ism: ${fullName}`,
    `Telefon: ${phone}`,
    `Xizmat: ${serviceType}`,
    `Izoh: ${note || "Ko‘rsatilmagan"}`,
  ].join("\n");

  let telegramSent = false;
  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    });

    const tgData = await tgRes.json().catch(() => null);
    if (tgRes.ok && tgData?.ok) {
      telegramSent = true;
    } else {
      console.error("Telegramga xabar yuborishda xatolik:", tgData || tgRes.status);
    }
  } catch (err) {
    console.error("Telegram serveri bilan bog‘lanib bo‘lmadi:", err);
  }

  return sendJson(res, 200, { ok: true, id: arizaId, telegramSent });
}
