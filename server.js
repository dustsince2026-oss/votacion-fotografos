// Votación de fotógrafos · Mejor técnica (Ensenada)
// Segunda encuesta, separada de la pública: solo votan los 21
// fotógrafos nominados, cada uno con su código personal corto de
// 6 caracteres (fácil de dictar por WhatsApp). La página pide el
// código para entrar; el enlace personal lo puede llevar puesto
// (/?c=<código>) para no teclearlo. El código solo identifica a
// quién vota. Sin cuentas ni contraseñas.
// Cada fotógrafo elige su top 3 (valen igual, un solo envío) y NO
// puede votarse a sí mismo. Si vuelve a abrir su enlace ve que ya
// votó y por quién; el voto no se puede cambiar.
// Servidor único estilo OnlyClick: entrypoint server.js, sin dependencias.
// En Vercel: preset Node. Datos en el mismo proyecto Supabase gratuito
// de la votación pública, en tablas separadas:
//   votacion_fotografos_codigos (fotografo, codigo_hash)
//   votacion_fotografos_votos   (fotografo único, nominee_ids de 3)
// Los códigos nunca se guardan en texto plano: en la base va solo
// su SHA-256. Alfabeto sin caracteres que se confunden al dictar
// (sin 0/O, 1/I/L): 31^6 ≈ 887 millones de combinaciones para 21
// códigos, más límite de intentos fallidos por IP en el servidor.
// Sin variables de Supabase usa archivo local + códigos de la variable
// PHOTOGRAPHER_CODES (JSON clave->código), solo para pruebas locales.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Misma lista y logos que la votación pública (21 nominados).
const NOMINEES = [
  { key: "raudales-photo-sport", name: "Raudales Photo Sport", initials: "RP", color: "#a855f7", logo: "/logos/raudales-photo-sport.jpg" },
  { key: "only-dust", name: "Only Dust", initials: "OD", color: "#f97316", logo: "/logos/only-dust-original.jpg" },
  { key: "fotoflash", name: "Fotoflash", initials: "FF", color: "#38bdf8", logo: "/logos/fotoflash.jpg" },
  { key: "runwithsanchez", name: "Runwithsanchez", initials: "RW", color: "#2dd4bf", logo: "/logos/runwithsanchez.jpg" },
  { key: "brand-onrun", name: "Brand.onrun", initials: "BO", color: "#f43f5e", logo: "/logos/brand-onrun.jpg" },
  { key: "cam-panthermx", name: "Cam Panther MX", initials: "CP", color: "#84cc16", logo: "/logos/cam-panthermx.jpg" },
  { key: "west-run-photo", name: "West Run Photo", initials: "WR", color: "#e2e8f0", logo: "/logos/west-run-photo.jpg" },
  { key: "running-miguel", name: "Running Miguel", initials: "RM", color: "#60a5fa", logo: "/logos/running-miguel.jpg" },
  { key: "click-and-run", name: "Click & Run", initials: "CR", color: "#ef4444", logo: "/logos/click-and-run.jpg" },
  { key: "dark-matter-studios", name: "Dark Matter Studios", initials: "DM", color: "#8b5cf6", logo: "/logos/dark-matter-studios.jpg" },
  { key: "ensenada-run", name: "Ensenada.run", initials: "ER", color: "#22c55e", logo: "/logos/ensenada-run.jpg" },
  { key: "boltz-sports", name: "Boltz Sports", initials: "BS", color: "#facc15", logo: "/logos/boltz-sports.jpg" },
  { key: "rstudios", name: "RStudios", initials: "RS", color: "#d4a017", logo: "/logos/rstudios.jpg" },
  { key: "foto646", name: "Foto646", initials: "646", color: "#818cf8", logo: "/logos/foto646.jpg" },
  { key: "ev-foto-y-video", name: "EV Foto y Video", initials: "EV", color: "#fb7185", logo: "/logos/ev-foto-y-video.jpg" },
  { key: "metalens", name: "Metalens", initials: "ML", color: "#fb923c", logo: "/logos/metalens.jpg" },
  { key: "agp", name: "Agp", initials: "AGP", color: "#ea580c", logo: "/logos/agp.jpg" },
  { key: "podio-media-mx", name: "Podio media mx", initials: "PM", color: "#f59e0b", logo: "/logos/podio-media-mx.jpg" },
  { key: "trote-ligero", name: "Trote ligero", initials: "TL", color: "#14b8a6", logo: "/logos/trote-ligero.jpg" },
  { key: "atzin-photghappy", name: "Atzin photghappy", initials: "AP", color: "#0284c7", logo: "/logos/atzin-photghappy.jpg" },
  { key: "siguiendo-la-huella", name: "Siguiendo la Huella", initials: "SH", color: "#5b21b6", logo: "/logos/siguiendo-la-huella.jpg" },
];
const NOMINEE_IDS = new Set(NOMINEES.map((n) => n.key));
const NOMINEE_BY_KEY = new Map(NOMINEES.map((n) => [n.key, n]));
// Running Addiction: organizador, vota pero no está nominado.
const VOTERS_ONLY = { 'running-addiction': { key: 'running-addiction', name: 'Running Addiction' } };
const VOTER_IDS = new Set([...NOMINEE_IDS, ...Object.keys(VOTERS_ONLY)]);

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);
const LOCAL_FILE = process.env.VOTES_FILE || path.join(__dirname, 'data-votes.json');

// Código de 6 caracteres; se acepta con guion o espacios (XXX-XXX)
// y en minúsculas, para que teclearlo no sea problema.
function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
const CODE_PATTERN = /^[A-Z0-9]{6}$/;

function hashCode(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

// Códigos locales (solo pruebas sin Supabase): JSON {"clave":"código"}.
function localCodes() {
  try {
    const parsed = JSON.parse(process.env.PHOTOGRAPHER_CODES || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// ---------- Almacenamiento ----------
async function sbFetch(pathname, options = {}) {
  const res = await fetch(SUPABASE_URL + '/rest/v1/' + pathname, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  return res;
}

function localRead() {
  try {
    return JSON.parse(fs.readFileSync(LOCAL_FILE, 'utf8'));
  } catch {
    return [];
  }
}
function localWrite(votes) {
  fs.writeFileSync(LOCAL_FILE, JSON.stringify(votes, null, 2));
}

// El código solo identifica al fotógrafo: se busca su hash en la
// tabla de códigos y de ahí sale quién vota. Devuelve la clave del
// fotógrafo o null si el código no existe.
async function authenticate(codigo) {
  const normalized = normalizeCode(codigo);
  if (!CODE_PATTERN.test(normalized)) return null;
  const codigoHash = hashCode(normalized);
  if (USE_SUPABASE) {
    const res = await sbFetch(
      'votacion_fotografos_codigos?select=fotografo' +
      '&codigo_hash=eq.' + codigoHash + '&limit=1'
    );
    if (!res.ok) throw new Error('Supabase auth ' + res.status + ' ' + (await res.text()));
    const rows = await res.json();
    const fotografo = rows[0] && rows[0].fotografo;
    return VOTER_IDS.has(fotografo) ? fotografo : null;
  }
  for (const [fotografo, expected] of Object.entries(localCodes())) {
    if (!VOTER_IDS.has(fotografo) || typeof expected !== 'string') continue;
    const a = Buffer.from(hashCode(normalizeCode(expected)));
    const b = Buffer.from(codigoHash);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return fotografo;
  }
  return null;
}

// Límite de intentos fallidos por IP (mejor esfuerzo en serverless:
// cada instancia lleva su cuenta). Con 887M de combinaciones y 21
// códigos válidos, adivinar uno a fuerza bruta no es viable.
const failedAttempts = new Map();
const MAX_FAILED = 30;
const FAILED_WINDOW_MS = 10 * 60 * 1000;
function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}
function tooManyFailures(ip) {
  const entry = failedAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) { failedAttempts.delete(ip); return false; }
  return entry.count >= MAX_FAILED;
}
function recordFailure(ip) {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    failedAttempts.set(ip, { count: 1, resetAt: now + FAILED_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

// Devuelve [{ fotografo, nominee_ids }]: una fila por fotógrafo.
async function listVotes() {
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_fotografos_votos?select=fotografo,nominee_ids');
    if (!res.ok) throw new Error('Supabase list ' + res.status + ' ' + (await res.text()));
    return res.json();
  }
  return localRead();
}

async function findVote(fotografo) {
  if (USE_SUPABASE) {
    const res = await sbFetch(
      'votacion_fotografos_votos?select=nominee_ids' +
      '&fotografo=eq.' + encodeURIComponent(fotografo) + '&limit=1'
    );
    if (!res.ok) throw new Error('Supabase find ' + res.status + ' ' + (await res.text()));
    const rows = await res.json();
    return rows[0] || null;
  }
  return localRead().find((v) => v.fotografo === fotografo) || null;
}

// Inserta el voto. La llave primaria fotografo en la base garantiza un
// solo envío por fotógrafo también ante envíos simultáneos.
async function insertVote(fotografo, nomineeIds) {
  const existing = await findVote(fotografo);
  if (existing) return { duplicate: true, nominee_ids: existing.nominee_ids || [] };
  if (USE_SUPABASE) {
    const res = await sbFetch('votacion_fotografos_votos', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ fotografo, nominee_ids: nomineeIds }),
    });
    if (res.status === 409) {
      const raced = await findVote(fotografo);
      return { duplicate: true, nominee_ids: raced ? raced.nominee_ids || [] : [] };
    }
    if (!res.ok) throw new Error('Supabase insert ' + res.status + ' ' + (await res.text()));
    return { duplicate: false, nominee_ids: nomineeIds };
  }
  const votes = localRead();
  votes.push({
    fotografo,
    nominee_ids: nomineeIds,
    created_at: new Date().toISOString(),
  });
  localWrite(votes);
  return { duplicate: false, nominee_ids: nomineeIds };
}

async function resultsPayload(fotografo) {
  const submissions = await listVotes();
  const counts = {};
  for (const n of NOMINEES) counts[n.key] = 0;
  let totalVotes = 0;
  for (const row of submissions) {
    for (const id of row.nominee_ids || []) {
      if (counts[id] !== undefined) {
        counts[id] += 1;
        totalVotes += 1;
      }
    }
  }

  // Igual que la pública: solo los lugares 1 al 5 llevan
  // votos/porcentaje (1-3 verde, 4-5 rojo). El ocultamiento se hace
  // aquí: los conteos del 6to en adelante nunca llegan a la página.
  // Empates en un lugar visible se muestran todos.
  const ranked = NOMINEES.map((n, index) => {
    const votes = counts[n.key];
    const rank = votes > 0 ? 1 + NOMINEES.filter((other) => counts[other.key] > votes).length : null;
    const visible = rank !== null && rank <= 5;
    return {
      ...n,
      votes: visible ? votes : null,
      percent: visible && totalVotes > 0 ? Math.round((votes / totalVotes) * 1000) / 10 : null,
      rank: visible ? rank : null,
      _index: index,
      _visible: visible,
    };
  });
  const top = ranked.filter((n) => n._visible).sort((a, b) => a.rank - b.rank || a._index - b._index);
  const rest = ranked.filter((n) => !n._visible).sort((a, b) => a._index - b._index);
  const nominees = [...top, ...rest].map(({ _index, _visible, ...n }) => n);

  const mine = await findVote(fotografo);
  const voter = NOMINEE_BY_KEY.get(fotografo) || VOTERS_ONLY[fotografo];
  return {
    voter: { key: voter.key, name: voter.name },
    nominees,
    totalVotes,
    totalVoters: submissions.length,
    myVotes: mine ? (mine.nominee_ids || []).filter((id) => NOMINEE_IDS.has(id)) : [],
  };
}

// ---------- HTTP ----------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 16384) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

const INVALID_CODE = 'Ese código no es válido. Revisa tu código personal e inténtalo otra vez.';

async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  try {
    if (pathname === '/actions' && req.method === 'POST') {
      const body = await readBody(req);
      const args = body.args || {};
      const codigo = typeof args.codigo === 'string' ? args.codigo : '';
      const ip = clientIp(req);
      if (tooManyFailures(ip)) {
        return sendJson(res, 429, { error: 'Demasiados intentos. Espera unos minutos e inténtalo otra vez.' });
      }
      // Sin código válido no se ve ni se vota nada: ni siquiera los
      // resultados, que son solo para los fotógrafos nominados.
      const fotografo = await authenticate(codigo);
      if (!fotografo) {
        recordFailure(ip);
        await new Promise((r) => setTimeout(r, 250));
        return sendJson(res, 403, { error: INVALID_CODE });
      }
      if (body.action === 'getState') {
        return sendJson(res, 200, { data: await resultsPayload(fotografo) });
      }
      if (body.action === 'castVote') {
        const nomineeKeys = Array.isArray(args.nomineeKeys) ? args.nomineeKeys.map(String) : [];
        if (nomineeKeys.length !== 3) {
          return sendJson(res, 400, { error: 'Elige exactamente 3 nominados para votar.' });
        }
        if (new Set(nomineeKeys).size !== 3) {
          return sendJson(res, 400, { error: 'No puedes repetir nominado: elige 3 distintos.' });
        }
        if (nomineeKeys.some((key) => !NOMINEE_IDS.has(key))) {
          return sendJson(res, 400, { error: 'Ese nominado no existe.' });
        }
        if (nomineeKeys.includes(fotografo)) {
          return sendJson(res, 400, { error: 'No puedes votarte a ti mismo: elige a otros 3 fotógrafos.' });
        }
        const result = await insertVote(fotografo, nomineeKeys);
        return sendJson(res, 200, {
          data: { counted: !result.duplicate, state: await resultsPayload(fotografo) },
        });
      }
      return sendJson(res, 400, { error: 'Acción no válida.' });
    }
    if (pathname.startsWith('/logos/') && req.method === 'GET') {
      const name = path.basename(pathname);
      const full = path.join(__dirname, 'public', 'logos', name);
      if (name.endsWith('.jpg') && fs.existsSync(full)) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
        return res.end(fs.readFileSync(full));
      }
    }
    if (pathname.startsWith('/assets/') && req.method === 'GET') {
      const name = path.basename(pathname);
      const full = path.join(__dirname, 'public', 'assets', name);
      if (fs.existsSync(full)) {
        const type = name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' });
        return res.end(fs.readFileSync(full));
      }
    }
    if ((pathname === '/' || pathname === '/index.html') && req.method === 'GET') {
      const full = path.join(__dirname, 'public', 'index.html');
      // El enlace puede llevar el código puesto: no cachear ni filtrar el
      // referer a terceros, y fuera de buscadores.
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      return res.end(fs.readFileSync(full));
    }
    return sendJson(res, 404, { ok: false, error: 'No encontrado.' });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { ok: false, error: 'Algo falló. Intenta de nuevo.' });
  }
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  http.createServer(handleRequest).listen(port, () => {
    console.log('Votación de fotógrafos en http://localhost:' + port + (USE_SUPABASE ? ' (Supabase)' : ' (archivo local)'));
  });
}

module.exports = handleRequest;
module.exports.NOMINEES = NOMINEES;
module.exports.hashCode = hashCode;
module.exports.normalizeCode = normalizeCode;
