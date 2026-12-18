// Narpinanzas: Paquito (chat) y parser de movimientos. Identidad: token de Google verificado por el Apps Script del Sheet.
const GAS = 'https://script.google.com/macros/s/AKfycbyxTv41MQMQvrA1XcJsYBAUenzELb8rjeZE29OyQbSWcK3kvC3J3XepGwQOmTK0mqVxXA/exec';
const MODEL = 'claude-haiku-4-5';

async function gas(action, idToken, payload) {
  const r = await fetch(GAS, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, idToken, payload: payload || {} }), redirect: 'follow' });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (e) { throw new Error('El Sheet no respondió bien'); }
  if (!j.ok) throw new Error(j.error);
  return j.data;
}
async function claude(system, messages, max) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': process.env.ANTHROPIC_API_KEY },
    body: JSON.stringify({ model: MODEL, max_tokens: max, system, messages })
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return (d.content && d.content[0] && d.content[0].text) || '';
}
const money = n => '$' + Math.round(n).toLocaleString('es-MX');

function brief(ctx) {
  const efectivo = ctx.cuentas.filter(c => ['Débito', 'Efectivo'].includes(c.tipo)).reduce((s, c) => s + (c.saldo || 0), 0);
  const colchon = (ctx.params.find(p => String(p[0]).startsWith('Colch')) || [0, 5000])[1];
  const deudaTotal = ctx.deudas.reduce((s, d) => s + d.saldo, 0);
  const conInt = ctx.deudas.filter(d => d.interes === 'Sí');
  const hoy = ctx.hoy;
  const prox = ctx.calendario.filter(c => c.fecha >= hoy).slice(0, 8);
  const mes = hoy.slice(5, 7);
  const nombres = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const gm = (ctx.gastosCat || {})[nombres[Number(mes)]] || {};
  const topCat = Object.entries(gm).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}: ${money(v)}`);
  return {
    hoy,
    efectivo_disponible: efectivo, colchon_minimo: colchon, disponible_sobre_colchon: efectivo - colchon,
    deuda_total: deudaTotal, deuda_con_intereses: conInt.reduce((s, d) => s + d.saldo, 0),
    deudas: ctx.deudas.map(d => ({ deuda: d.deuda, saldo: d.saldo, tasa: d.tasa, pago_mensual: d.pago, proximo_pago: d.proximo, termina: d.termina, intereses: d.interes, nota: d.nota })),
    proximos_pagos: prox, cuentas: ctx.cuentas.filter(c => c.saldo != null),
    resumen_mensual: ctx.resumen, gastos_del_mes_por_categoria: topCat,
    pendientes_abiertos: ctx.pendientes.slice(0, 10).map(p => `${p.prioridad}: ${p.que}`),
    ultimos_movimientos: ctx.recientes.slice(0, 25).map(m => `${m.fecha} ${m.tipo} ${m.cat || ''} ${m.desc || ''} ${m.cuenta || ''} ${m.monto == null ? '?' : m.monto}`)
  };
}

const PAQUITO = `Eres Paquito, el asesor financiero de Rafa y Dani (México). Hablas en español de México, claro, breve y directo. Sin emojis. Usa SOLO los datos de CONTEXTO; si algo no está, dilo y di qué dato falta. No inventes cifras.
Reglas del sistema de Rafa y Dani:
- La deuda más cara es la Dorada Banorte (Dani), 62% anual. Es la prioridad: ninguna meta de ahorro o inversión antes de liquidarla.
- El 100% de los ingresos extra va a la Dorada. Colchón mínimo de efectivo: el indicado en el contexto.
- Los MSI al 0% se pagan puntuales y NO se adelantan.
- Pagar la Dorada ANTES de su fecha límite evita multa de $400 + IVA.
- Cancelar la tarjeta Invex cuando terminen sus MSI (abril 2027).
- Préstamos recibidos no son ingreso; pagos de tarjeta no son gasto.
Cuando recomiendes un monto, muestra la cuenta breve (efectivo disponible, pagos próximos, colchón). Respuestas de máximo 6 líneas salvo que pidan detalle.`;

const PARSER = `Conviertes un mensaje corto en un movimiento financiero. Responde SOLO con un JSON válido, sin texto extra.
Campos: fecha (YYYY-MM-DD), tipo, cat, desc, cuenta, dest, monto (número), msi ("Sí" o "No"), meses (número o null), comp ("Sí" o "No"), con (texto), acobrar (número o null), neg, faltan (lista de campos que no se pudieron deducir).
Reglas: por defecto es "Egreso". "me pagó", "me depositó", "cobré", "ingreso" = "Ingreso". "pagué la tarjeta X" = "Pago TC" (cuenta = de dónde sale, dest = tarjeta). "transferí a mi otra cuenta" = "Transferencia". Un préstamo que recibo = "Préstamo recibido" (no es ingreso). Pagar una deuda (Mazda, mamá) = "Pago de deuda". Devolver dinero a un cliente = "Reversa ingreso".
"rosa", "negra", "platino", "dorada", "invex", "palacio", "liverpool", "costco" son tarjetas (usa los nombres de CUENTAS). "débito" sin banco o "banorte"/"santander" = la cuenta de débito del banco; si no dice cuál, deja cuenta vacía y agrégala a faltan. "efectivo" = Efectivo.
Negocio (neg): software, suscripciones de IA y sueldos = "Narrow"; insumos de autolavado = "Fresh Wax"; Plennia y Enagic = su propio nombre; lo demás "Personal".
Si dice "con Chava", "50/50", "entre dos" etc: comp "Sí", con = nombre, acobrar = la parte del otro. Si dice "N msi" o "a N meses": msi "Sí", meses N.
Si no hay fecha usa HOY; "ayer" = HOY menos 1 día. Usa la categoría más parecida de CATEGORIAS (o una nueva corta si ninguna aplica). No inventes el monto: si no está, monto null y agrégalo a faltan.`;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Método no permitido' }); return; }
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    if (!b.idToken) { res.status(401).json({ error: 'Falta iniciar sesión' }); return; }
    if (b.mode === 'parse') {
      await gas('ping', b.idToken);
      const text = String(b.text || '').slice(0, 600);
      const sys = `${PARSER}\nHOY: ${b.hoy}\nCUENTAS: ${(b.cuentas || []).join(', ')}\nCATEGORIAS: ${(b.categorias || []).join(', ')}\nTIPOS: ${(b.tipos || []).join(', ')}\nNEGOCIOS: ${(b.negocios || []).join(', ')}`;
      const out = await claude(sys, [{ role: 'user', content: text }], 500);
      const m = out.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('No pude entender el mensaje');
      res.status(200).json({ movimiento: JSON.parse(m[0]) });
      return;
    }
    if (b.mode === 'ticket') {
      await gas('ping', b.idToken);
      if (!b.image || String(b.image).length > 3000000) throw new Error('Foto no válida o muy grande');
      const sys = `${PARSER}\nLa imagen es la foto de un ticket o comprobante de compra. Extrae: desc = comercio y qué se compró en pocas palabras, monto = TOTAL pagado, fecha = la del ticket (YYYY-MM-DD; si no se ve usa HOY). Si el ticket indica la forma de pago (tarjeta terminación, efectivo), úsala solo si coincide claramente con una de CUENTAS; si no, deja cuenta vacía y agrégala a faltan. Si no se lee el total, monto null y agrégalo a faltan.\nHOY: ${b.hoy}\nCUENTAS: ${(b.cuentas || []).join(', ')}\nCATEGORIAS: ${(b.categorias || []).join(', ')}\nTIPOS: ${(b.tipos || []).join(', ')}\nNEGOCIOS: ${(b.negocios || []).join(', ')}`;
      const out = await claude(sys, [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b.image } }, { type: 'text', text: 'Lee este ticket y responde solo con el JSON.' }] }], 600);
      const m = out.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('No pude leer el ticket');
      res.status(200).json({ movimiento: JSON.parse(m[0]) });
      return;
    }
    const ctx = await gas('context', b.idToken);
    const hist = (b.history || []).slice(-8).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content).slice(0, 1500) }));
    hist.push({ role: 'user', content: String(b.message || '').slice(0, 1500) });
    while (hist.length && hist[0].role !== 'user') hist.shift();
    const system = `${PAQUITO}\n\nCONTEXTO (datos reales del Sheet, ${ctx.hoy}):\n${JSON.stringify(brief(ctx))}\nUsuario que pregunta: ${ctx.user.nombre}`;
    const reply = await claude(system, hist, 700);
    res.status(200).json({ reply });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
