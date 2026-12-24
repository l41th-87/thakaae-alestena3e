import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GROQ_API_KEY;
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const ASSISTANT_NAME = process.env.ASSISTANT_NAME || "نبض";
const APP_PIN = process.env.APP_PIN || ""; // اختياري: حط رمز دخول في الاستضافة


function buildSystemPrompt(name = ASSISTANT_NAME) {
  return `اسمك ${name}. أنت مساعدي الشخصي. إذا سُئلت عن اسمك فقل إن اسمك ${name}. أجب بوضوح ودقة وبالعربية.`;
}


const sessions = new Map();
const MAX_MESSAGES = 16;


function getSession(sessionId = "default", assistantName = ASSISTANT_NAME) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, [{ role: "system", content: buildSystemPrompt(assistantName) }]);
  }
  return sessions.get(sessionId);
}


function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, x-app-pin",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS"
  });
  res.end(JSON.stringify(payload));
}


function isAuthorized(req) {
  if (!APP_PIN) return true;
  const pin = req.headers["x-app-pin"];
  return pin === APP_PIN;
}


function serveStatic(res, fileName, contentType) {
  const fullPath = path.join(__dirname, fileName);
  if (!fs.existsSync(fullPath)) {
    res.writeHead(404);
    return res.end("Not found");
  }
  const content = fs.readFileSync(fullPath, "utf8");
  res.writeHead(200, { "Content-Type": `${contentType}; charset=utf-8` });
  res.end(content);
}


const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return sendJson(res, 204, {});


  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    return serveStatic(res, "index.html", "text/html");
  }
  if (req.method === "GET" && req.url === "/manifest.json") {
    return serveStatic(res, "manifest.json", "application/manifest+json");
  }
  if (req.method === "GET" && req.url === "/sw.js") {
    return serveStatic(res, "sw.js", "application/javascript");
  }


  if (req.method === "POST" && (req.url === "/reset" || req.url === "/export" || req.url === "/chat")) {
    if (!isAuthorized(req)) {
      return sendJson(res, 401, { error: "رمز الدخول غير صحيح." });
    }
  }


  if (req.method === "POST" && req.url === "/reset") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const { sessionId = "default", assistantName = ASSISTANT_NAME } = JSON.parse(body || "{}");
        sessions.set(sessionId, [{ role: "system", content: buildSystemPrompt(assistantName) }]);
        return sendJson(res, 200, { ok: true });
      } catch {
        return sendJson(res, 400, { error: "طلب غير صالح." });
      }
    });
    return;
  }


  if (req.method === "POST" && req.url === "/export") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const { sessionId = "default", title = "chat", messages = [] } = JSON.parse(body || "{}");
        const safeName = `chat-${String(sessionId).replace(/[^a-zA-Z0-9_-]/g, "") || "export"}.txt`;
        const lines = (messages.length ? messages : getSession(sessionId).filter((m) => m.role !== "system"))
          .map((m) => `${m.role === "user" ? "أنت" : ASSISTANT_NAME}: ${m.content}`)
          .join("\n\n");
        fs.writeFileSync(path.join(__dirname, safeName), `العنوان: ${title}\n\n${lines || "لا توجد رسائل."}`, "utf8");
        return sendJson(res, 200, { ok: true, file: safeName });
      } catch {
        return sendJson(res, 500, { error: "فشل تصدير الملف." });
      }
    });
    return;
  }


  if (req.method === "POST" && req.url === "/chat") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const { message, sessionId = "default", assistantName = ASSISTANT_NAME } = JSON.parse(body || "{}");
        if (!message || !message.trim()) return sendJson(res, 400, { error: "اكتب رسالة أولاً." });
        if (!API_KEY) return sendJson(res, 500, { error: "GROQ_API_KEY غير مضبوط." });


        const history = getSession(sessionId, assistantName);
        history[0] = { role: "system", content: buildSystemPrompt(assistantName) };
        history.push({ role: "user", content: message.trim() });
        while (history.length > MAX_MESSAGES + 1) history.splice(1, 2);


        const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${API_KEY}`
          },
          body: JSON.stringify({
            model: MODEL,
            messages: history,
            temperature: 0.7
          })
        });


        const data = await r.json();
        if (!r.ok) {
          history.pop();
          return sendJson(res, r.status, { error: data?.error?.message || "فشل الطلب من Groq." });
        }


        const reply = data?.choices?.[0]?.message?.content || "تعذر توليد رد.";
        history.push({ role: "assistant", content: reply });
        return sendJson(res, 200, { reply, model: MODEL });
      } catch {
        return sendJson(res, 500, { error: "خطأ داخلي في السيرفر." });
      }
    });
    return;
  }


  res.writeHead(404);
  res.end();
});


server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT} (${MODEL}) as ${ASSISTANT_NAME}`);
});

