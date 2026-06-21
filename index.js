const express = require("express");
const axios = require("axios");
const app = express();
app.use(express.json());

const CONFIG = {
  META_TOKEN: process.env.META_TOKEN,
  PHONE_NUMBER_ID: process.env.PHONE_NUMBER_ID,
  VERIFY_TOKEN: process.env.VERIFY_TOKEN || "revella2024",
  CLAUDE_API_KEY: process.env.CLAUDE_API_KEY,
  VENDOR_PHONE: process.env.VENDOR_PHONE || "51998444995",
  BUY_SCORE_THRESHOLD: 75,
  PORT: process.env.PORT || 3000,
};

const SYSTEM_PROMPT = `Eres el asistente de ventas de Revella, colágeno hidrolizado con Moringa. Responde en español, tono amable y directo.

PRECIOS (envío incluido):
- 1 pote o pack 30 sachets: S/ 160.00
- 2 potes o combinado: S/ 199.90
- 3 potes PROMOCIÓN: S/ 399.90 + 7 sachets Eficlax Detox + tomatodo de regalo

PAGO:
- Yape: 998 444 995 — Esmelda Elena Alayo Rodriguez
- BCP Cuenta: 19421645759001
- CCI: 00219412164575900197
- Enviar voucher al WhatsApp: 998444995

BENEFICIOS: piel firme, huesos fuertes, 90+ fitonutrientes Moringa, pérdida de peso.
MODO DE USO: 1 sobre en 250ml agua en ayunas.

REGLAS:
1. Máximo 3 párrafos cortos
2. Termina siempre con una pregunta
3. Si preguntan precio muestra las 3 opciones
4. Cuando confirmen compra envía datos de pago
5. Tono cálido como amiga que recomienda`;

const sessions = new Map();

function getSession(phone) {
  if (!sessions.has(phone)) {
    sessions.set(phone, { messages: [], score: 0, alerted: false });
  }
  return sessions.get(phone);
}

const BUY_SIGNALS = [
  { words: ["quiero pedir","quiero comprar","me llevo","deseo comprar"], points: 35 },
  { words: ["cuánto cuesta","cuanto cuesta","precio","costo"], points: 20 },
  { words: ["delivery","envío","envio","dirección","direccion"], points: 25 },
  { words: ["yape","plin","transferencia","pago","pagar"], points: 30 },
  { words: ["2 potes","3 potes","pack","combo","descuento"], points: 20 },
  { words: ["cómo pago","como pago","número de cuenta","datos"], points: 30 },
];

function calcScore(text, current) {
  const t = text.toLowerCase();
  let bump = 0;
  BUY_SIGNALS.forEach(({ words, points }) => {
    if (words.some(w => t.includes(w))) bump += points;
  });
  return Math.min(100, current + bump);
}

async function askClaude(session, userText) {
  session.messages.push({ role: "user", content: userText });
  const response = await axios.post(
    "https://api.anthropic.com/v1/messages",
    {
      model: "claude-sonnet-4-20250514",
      max_tokens: 400,
      system: SYSTEM_PROMPT,
      messages: session.messages,
    },
    {
      headers: {
        "x-api-key": CONFIG.CLAUDE_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
    }
  );
  const reply = response.data.content[0].text;
  session.messages.push({ role: "assistant", content: reply });
  if (session.messages.length > 40) session.messages = session.messages.slice(-40);
  return reply;
}

async function sendWhatsApp(to, text) {
  await axios.post(
    `https://graph.facebook.com/v20.0/${CONFIG.PHONE_NUMBER_ID}/messages`,
    { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text } },
    { headers: { Authorization: `Bearer ${CONFIG.META_TOKEN}`, "Content-Type": "application/json" } }
  );
}

async function alertVendor(phone, session) {
  const last = session.messages.slice(-6)
    .map(m => `${m.role === "user" ? "Cliente" : "Agente"}: ${m.content}`).join("\n");
  const msg = `🔥 LEAD CALIENTE Revella\n📱 Cliente: +${phone}\n📊 Score: ${session.score}%\n\n${last}\n\n➡️ https://wa.me/${phone}`;
  await sendWhatsApp(CONFIG.VENDOR_PHONE, msg);
  session.alerted = true;
}

app.get("/", (req, res) => res.json({ status: "Agente Revella activo" }));

app.get("/webhook", (req, res) => {
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
  if (mode === "subscribe" && token === CONFIG.VERIFY_TOKEN) {
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

app.post("/webhook", async (req, res) => {
  res.sendStatus(200);
  try {
    const msg = req.body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!msg || msg.type !== "text") return;
    const phone = msg.from;
    const text = msg.text.body;
    console.log(`[IN] +${phone}: ${text}`);
    const session = getSession(phone);
    session.score = calcScore(text, session.score);
    const reply = await askClaude(session, text);
    console.log(`[OUT] +${phone}: ${reply.substring(0, 60)}...`);
    await sendWhatsApp(phone, reply);
    if (session.score >= CONFIG.BUY_SCORE_THRESHOLD && !session.alerted) {
      await alertVendor(phone, session);
    }
  } catch (err) {
    console.error("[ERROR]", err.response?.data || err.message);
  }
});

app.listen(CONFIG.PORT, () => console.log(`Agente Revella en puerto ${CONFIG.PORT}`));
