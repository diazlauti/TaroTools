// Arma un HTML por herramienta (/comprimir-pdf → comprimir-pdf.html) con su
// propio <title>, description, og:* y canonical ya escritos en el <head>.
//
// Por qué: el sitio es una sola página (index.html) y el título de cada
// herramienta lo cambia js/app.js recién cuando carga. WhatsApp, Twitter y
// muchos buscadores no corren JS, así que al compartir /comprimir-pdf veían
// siempre "Taro's Tools" genérico. Con esto el HTML ya llega con el título
// correcto; el resto de la página es idéntico a index.html.
//
// Corre como comando de build de Netlify (netlify.toml). Los .html que genera
// NO se commitean (.gitignore): salen siempre del index.html y app.js actuales,
// así nunca quedan viejos. Para probar local: node scripts/paginas-herramientas.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const raiz = new URL('..', import.meta.url);
const leer = p => readFileSync(new URL(p, raiz), 'utf8');
const SITIO = 'https://tarotools.is-a.dev';

// saca el módulo I18n de app.js y lo evalúa solo (no toca el DOM al definirse)
const app = leer('js/app.js');
const ini = app.indexOf('const I18n = (() => {');
const fin = app.indexOf('})();', ini);
if (ini < 0 || fin < 0) throw new Error('no encontré el módulo I18n en js/app.js');
const ctx = {};
vm.runInNewContext(app.slice(ini, fin + 5) + '\nthis.I18n = I18n;', ctx);
const herramientas = ctx.I18n.getTools().filter(t => t.slug && t.name);

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const base = leer('index.html');

function reemplazar(html, re, nuevo, que) {
  if (!re.test(html)) throw new Error(`no encontré ${que} en index.html`);
  return html.replace(re, nuevo);
}

for (const t of herramientas) {
  // mismo formato que setToolMeta() en js/app.js, para que no cambie al cargar
  const titulo = esc(`${t.name} — Taro's Tools`);
  const desc = esc(t.desc || '');
  const url = `${SITIO}/${t.slug}`;
  // data-inicio guarda el valor de la portada: js/app.js lo usa para volver a
  // "Taro's Tools" al cerrar la herramienta, aunque hayas entrado por /slug
  const ini = (re, que) => { const m = base.match(re); if (!m) throw new Error(`no encontré ${que} en index.html`); return m[1]; };
  const tituloIni = ini(/<title>([^<]*)<\/title>/, '<title>');
  const descIni = ini(/<meta name="description" content="([^"]*)">/, 'description');
  const canonIni = ini(/<link rel="canonical" id="canonical-link" href="([^"]*)">/, 'canonical');
  const ogtIni = ini(/<meta property="og:title" content="([^"]*)">/, 'og:title');
  const ogdIni = ini(/<meta property="og:description" content="([^"]*)">/, 'og:description');
  let h = base;
  h = reemplazar(h, /<title>[^<]*<\/title>/, `<title data-inicio="${tituloIni}">${titulo}</title>`, '<title>');
  h = reemplazar(h, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${desc}" data-inicio="${descIni}">`, 'description');
  h = reemplazar(h, /<link rel="canonical" id="canonical-link" href="[^"]*">/, `<link rel="canonical" id="canonical-link" href="${url}" data-inicio="${canonIni}">`, 'canonical');
  h = reemplazar(h, /<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${titulo}" data-inicio="${ogtIni}">\n<meta property="og:url" content="${url}">`, 'og:title');
  h = reemplazar(h, /<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${desc}" data-inicio="${ogdIni}">`, 'og:description');
  writeFileSync(new URL(`${t.slug}.html`, raiz), h);
}
console.log(`páginas por herramienta: ${herramientas.length}`);
