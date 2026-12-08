// netlify/functions/cobalt.js
// Proxy para la API de Cobalt v2.
// La request sale del servidor Netlify, no del browser,
// así evita el bloqueo de autenticación.
//
// La instancia pública oficial (api.cobalt.tools) desde fines de 2025 exige
// un token de sesión (JWT) que sale de resolver un challenge de Cloudflare
// Turnstile — algo que solo se puede hacer desde un navegador real, no desde
// una función serverless. Por eso devuelve "error.api.auth.jwt.missing" acá.
// No hay forma de "arreglar" eso sin un navegador en el medio.
//
// Mitigación sin costo: si la instancia configurada (o la oficial) devuelve
// ese error de auth, o no responde, se reintenta automáticamente con una
// lista de instancias públicas comunitarias (ver https://instances.cobalt.best)
// que no todas exigen Turnstile. Como son instancias de terceros, pueden
// estar caídas o pedir su propia API key en cualquier momento — no hay SLA.
// Si se quiere fijar una instancia propia (self-hosteada o con API key),
// seguís pudiendo hacerlo con las variables de entorno COBALT_INSTANCE /
// COBALT_API_KEY en Netlify: esa va primero en la lista, antes que el resto.
//
// La URL de esta función también está en el JS público: sin límite propio,
// cualquiera puede pegarle directo (sin pasar por el sitio) y usarla como
// proxy gratis de descarga a escala, agotando los minutos de ejecución de
// Netlify Functions o haciendo que la instancia de Cobalt banee esta IP
// por abuso. Mismo rate-limit simple por IP que ya usa guestbook.js.

const { connectLambda, getStore } = require('@netlify/blobs');

const DEFAULT_INSTANCE = 'https://api.cobalt.tools';
const RATE_LIMIT_MS = 10 * 1000; // 1 descarga por IP cada 10s

// Instancias comunitarias públicas conocidas (vía instances.cobalt.best),
// usadas como fallback solo si la configurada falla por auth o no responde.
// Comprobado a mano (2026-12-08): la mayoría de las instancias modernas
// (v10+) también exigen el mismo JWT/Turnstile que la oficial — no es algo
// exclusivo de cobalt.tools, es el comportamiento default del software
// desde esa versión. Las únicas que respondieron sin pedir auth fueron
// builds viejos (v7.x) que usan el endpoint legado /api/json en vez de la
// raíz. Por eso cada entrada acá lleva su URL completa.
// Sin API key propia: pueden rechazar igual, en ese caso se sigue a la
// próxima. Se intenta con un timeout corto por instancia para no colgar
// la función entera si una no contesta.
// Netlify corta las functions sync a los 10s en el plan free, así que la
// lista se mantiene corta y el timeout por intento bajo: en el peor caso
// (todas cuelgan) 2 intentos * 3s quedan debajo del límite.
const FALLBACK_INSTANCES = [
  'https://downloadapi.stuff.solutions/api/json',
];
const PER_ATTEMPT_TIMEOUT_MS = 3000;

// Códigos de error que indican "esta instancia no sirve, probá la próxima"
// (auth/key faltante o requerida) — no tiene sentido reintentar con el
// mismo body si es por esto.
const AUTH_ERROR_CODES = new Set([
  'error.api.auth.jwt.missing',
  'error.api.auth.jwt.invalid',
  'error.api.auth.key.missing',
  'error.api.auth.key.invalid',
  'error.api.auth.turnstile.missing',
  'error.api.auth.turnstile.invalid',
]);

// Instancias viejas (API legada, pre-v10) devuelven otra forma de
// respuesta: "stream" en vez de "tunnel", y errores como {status:"error",
// text:"..."} sin el objeto error.code. El frontend solo entiende el
// formato nuevo, así que se normaliza acá antes de devolver.
function normalizeResponse(data) {
  if (data.status === 'stream') {
    return { status: 'tunnel', url: data.url, filename: data.filename };
  }
  if (data.status === 'error' && !data.error) {
    return { status: 'error', error: { code: 'error.api.fetch.fail' }, text: data.text };
  }
  return data;
}

async function tryInstance(instance, apiKey, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PER_ATTEMPT_TIMEOUT_MS);
  try {
    const response = await fetch(instance, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'tarostools/1.0 (+https://tarostools.netlify.app)',
        ...(apiKey ? { 'Authorization': `Api-Key ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = normalizeResponse(await response.json());
    const retryable = data.status === 'error' && AUTH_ERROR_CODES.has(data?.error?.code);
    return { ok: !retryable, statusCode: response.status, data };
  } catch (error) {
    return { ok: false, statusCode: 502, data: { status: 'error', error: { code: 'error.proxy.fetch_failed' } } };
  } finally {
    clearTimeout(timer);
  }
}

function clientIp(event) {
  const h = event.headers || {};
  return h['x-nf-client-connection-ip'] || (h['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
}

async function checkRate(ip) {
  if (ip === 'unknown') return true; // no bloqueamos si no pudimos identificar IP
  const store = getStore('cobalt-rate');
  const last = await store.get(ip);
  if (last && Date.now() - Number(last) < RATE_LIMIT_MS) return false;
  await store.set(ip, String(Date.now()));
  return true;
}

exports.handler = async (event) => {
  const cors = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: cors, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: cors, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  let body;
  try { body = JSON.parse(event.body); }
  catch { return { statusCode: 400, headers: cors, body: JSON.stringify({ error: 'Body inválido' }) }; }

  if (!body.url) {
    return { statusCode: 400, headers: cors, body: JSON.stringify({ error: 'Falta la URL' }) };
  }

  connectLambda(event);
  const allowed = await checkRate(clientIp(event));
  if (!allowed) {
    return { statusCode: 429, headers: cors, body: JSON.stringify({ status: 'error', error: { code: 'error.api.rate_exceeded' } }) };
  }

  const configuredInstance = (process.env.COBALT_INSTANCE || DEFAULT_INSTANCE).replace(/\/$/, '');
  const apiKey = process.env.COBALT_API_KEY;

  // La configurada (o la oficial) va primero, con su API key si hay una.
  // Las de fallback no tienen key propia configurada acá.
  const attempts = [{ instance: configuredInstance, apiKey }];
  for (const instance of FALLBACK_INSTANCES) {
    if (instance !== configuredInstance) attempts.push({ instance, apiKey: undefined });
  }

  let last = null;
  for (const { instance, apiKey: key } of attempts) {
    last = await tryInstance(instance, key, body);
    if (last.ok) break;
  }

  return { statusCode: last.statusCode, headers: cors, body: JSON.stringify(last.data) };
};
