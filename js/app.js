'use strict';

/* ═══════════════════════════════════════════════
   ENTORNO — preparado para que esta misma app.js también pueda correr
   empaquetada dentro de la extensión de Chrome (en chrome-extension://),
   sirviendo la misma lógica ya probada en vez de mantener una copia
   aparte — ver BACKLOG-MEJORAS.md ("Migrar los manejadores de eventos
   inline") para por qué eso todavía no está activo. Mientras tanto esto
   es inerte: IS_EXTENSION da false en el sitio normal, así que nada
   cambia. Cuando corra en una extensión: las llamadas a las funciones
   de Netlify (IA, descargador, visitas, firmas) y los archivos de audio
   tienen que apuntar al sitio real en vez de una ruta relativa, y las
   librerías de CDN se cargan desde una copia local empaquetada (ver
   loadScript()) en vez de cdnjs, porque las extensiones no pueden
   ejecutar código remoto.
═══════════════════════════════════════════════ */
const IS_EXTENSION = typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
const SITE_BASE = IS_EXTENSION ? 'https://tarotools.is-a.dev' : '';

/* ═══════════════════════════════════════════════
   CONFIG
═══════════════════════════════════════════════ */
const CONFIG = {
  GEMINI_PROXY: SITE_BASE + '/.netlify/functions/gemini',
  COBALT_API: SITE_BASE + '/.netlify/functions/cobalt',
  VISITS_API: SITE_BASE + '/.netlify/functions/visits',
  GUESTBOOK_API: SITE_BASE + '/.netlify/functions/guestbook',
  IP_API: 'https://api.ipify.org?format=json',
  ADMIN_PASS_HASH: 'a0f50e4075fa8fc1c8acce4c6ab92f7713913eb7906850bb25cc3a72f88e4550',
};

/* Escapa texto para insertarlo seguro tanto en nodos de texto como
   dentro de atributos HTML (value="...", etc). Se usa en cualquier
   lugar donde se arma HTML con datos que el usuario puede haber escrito
   él mismo — ej. nombre/descripción de una herramienta personalizada
   agregada desde el panel admin, o importada desde un backup — para
   que no puedan quedar guardados como HTML/JS ejecutable. */
function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Solo deja pasar URLs http(s) — una herramienta personalizada con una URL
   tipo "javascript:..." en vez de un link real no debe poder ejecutar código
   cuando alguien hace click en su botón "Abrir". */
function safeUrl(u) {
  try { return ['http:', 'https:'].includes(new URL(u, location.href).protocol) ? u : '#'; }
  catch { return '#'; }
}

/* ═══════════════════════════════════════════════
   AUDIO MODULE
═══════════════════════════════════════════════ */
const Audio = (() => {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  document.addEventListener('click', () => { if (ctx.state === 'suspended') ctx.resume(); }, { once: true });
  let muted = false;
  try { muted = localStorage.getItem('tt_muted') === '1'; } catch (e) {}

  function beep(freq = 440, dur = .08, type = 'square', vol = .1) {
    if (muted) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type = type;
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + dur);
    o.start(); o.stop(ctx.currentTime + dur);
  }

  return {
    click()   { beep(800,.05,'square',.08); setTimeout(()=>beep(1100,.04,'square',.05),40); },
    success() { beep(600,.07,'sine',.1); setTimeout(()=>beep(900,.1,'sine',.09),80); },
    error()   { beep(200,.12,'sawtooth',.1); },
    unlock()  { [500,700,900,1200].forEach((f,i)=>setTimeout(()=>beep(f,.1,'sine',.12),i*70)); },
    delete()  { beep(300,.1,'sawtooth',.1); setTimeout(()=>beep(180,.12,'sawtooth',.08),90); },
    alarm()   { [660,880,660,880,660,880].forEach((f,i)=>setTimeout(()=>beep(f,.16,'square',.14),i*190)); },
    /* ── easter eggs ── */
    blip()    { beep(700 + Math.random()*300, .04, 'square', .06); },
    sparkle() { [1400,1800,2400].forEach((f,i)=>setTimeout(()=>beep(f,.05,'sine',.05),i*45)); },
    glitch()  { [220,180,260,140,320].forEach((f,i)=>setTimeout(()=>beep(f,.05,'sawtooth',.09),i*35)); },
    slot()    { [300,340,380,420,460,520,600,720].forEach((f,i)=>setTimeout(()=>beep(f,.045,'square',.07),i*55)); },
    tada()    { [520,660,780,1040].forEach((f,i)=>setTimeout(()=>beep(f,.12,'sine',.1),i*80)); },
    dialup()  {
      const seq = [1200,2100,1400,2400,1100,2600,1800,900,2200,1600];
      seq.forEach((f,i) => setTimeout(() => beep(f, .09, i % 2 ? 'sawtooth' : 'square', .06), i * 95));
    },
    toggleMute() {
      muted = !muted;
      try { localStorage.setItem('tt_muted', muted ? '1' : '0'); } catch (e) {}
      return muted;
    },
    isMuted() { return muted; },
  };
})();

/* ═══════════════════════════════════════════════
   I18N MODULE
═══════════════════════════════════════════════ */
const I18n = (() => {
  let current = 'es';

  /* Herramientas retiradas (2026-12-23, "calidad antes que cantidad"):
     las que tienen `retired:true` no se muestran en el catálogo ni se abren,
     pero su código (ToolUI.build / ToolFn) queda intacto. Para traer una de
     vuelta alcanza con borrarle `retired:true` (y volver a sumar su URL al
     sitemap.xml). `mergedInto` indica la herramienta que la reemplaza: su URL
     vieja (/slug o #id) abre esa en vez de caer en la portada. */
  const TOOL_DEFS = [
    { id:'b1',  icon:'🖼️', cat:'archivo',    type:'img-compress', slug:'comprimir-imagen' },
    { id:'b2',  icon:'🔄', cat:'conversion', type:'img-convert',  slug:'convertir-imagen'  },
    { id:'b3',  icon:'📋', cat:'conversion', type:'img-pdf', slug:'imagenes-a-pdf' },
    { id:'b4',  icon:'🎬', cat:'media',      type:'vid-compress', slug:'comprimir-video' },
    { id:'b5',  icon:'🎵', cat:'media',      type:'aud-compress', slug:'comprimir-audio' },
    { id:'b6',  icon:'📄', cat:'archivo',    type:'pdf-text', slug:'pdf-a-texto' },
    // b7-b10 (resumir/corregir/traducir/expandir con IA) sacadas del catálogo
    // a pedido del usuario: son muy fáciles de hacer gastar la cuota gratis
    // de OpenRouter o de hacer banear la key, y por ahora el riesgo no vale
    // el beneficio. El código de las 4 queda intacto (ToolUI.build/ToolFn) —
    // para reactivarlas más adelante alcanza con descomentar estas 4 líneas
    // (y volver a habilitar netlify/functions/gemini.js).
    // { id:'b7',  icon:'✂️', cat:'texto',      type:'ai-summarize'  },
    // { id:'b8',  icon:'✏️', cat:'texto',      type:'ai-correct'    },
    // { id:'b9',  icon:'🌐', cat:'texto',      type:'ai-translate'  },
    // { id:'b10', icon:'📝', cat:'texto',      type:'ai-expand'     },
    { id:'b11', icon:'⬇️', cat:'media',      type:'cobalt-dl', slug:'descargar-videos' },
    { id:'b12', icon:'◼️', cat:'util',       type:'qr-gen',       slug:'generador-qr' },
    { id:'b13', icon:'🎨', cat:'util',       type:'color-conv', slug:'conversor-colores', retired:true },
    { id:'b14', icon:'🔡', cat:'texto',      type:'case-conv', slug:'mayusculas-y-minusculas' },
    { id:'b15', icon:'🔢', cat:'texto',      type:'word-count', slug:'contador-de-palabras' },
    { id:'b16', icon:'💾', cat:'util',       type:'base64', slug:'convertir-base64', retired:true },
    { id:'b17', icon:'🔐', cat:'util',       type:'hash-gen', slug:'generador-de-hash', retired:true },
    { id:'b18', icon:'⏱️', cat:'util',       type:'timer-combo', slug:'cronometro-online' },
    { id:'b19', icon:'🆔', cat:'util',       type:'uuid-gen', slug:'generador-de-uuid', retired:true },
    { id:'b20', icon:'🌍', cat:'util',       type:'my-ip', slug:'cual-es-mi-ip', retired:true },
    { id:'b21', icon:'📏', cat:'imagen',     type:'img-resize',   slug:'redimensionar-imagen' },
    { id:'b22', icon:'🚫', cat:'imagen',     type:'meta-remove', slug:'borrar-metadatos-imagen' },
    { id:'b23', icon:'🌐', cat:'imagen',     type:'favicon-gen', slug:'generador-de-favicon', retired:true },
    { id:'b24', icon:'✂️',  cat:'imagen',     type:'bg-remove',    isNew:true, slug:'quitar-fondo-imagen' },
    { id:'c1',  icon:'🔗', cat:'pdf',        type:'pdf-merge',    slug:'unir-pdf'      },
    { id:'c2',  icon:'✂️', cat:'pdf',        type:'pdf-split',    slug:'dividir-pdf'   },
    { id:'c3',  icon:'🗜️', cat:'pdf',        type:'pdf-compress', slug:'comprimir-pdf' },
    { id:'c4',  icon:'🖼️', cat:'pdf',        type:'pdf-to-jpg',   slug:'pdf-a-jpg'     },
    { id:'c5',  icon:'🔓', cat:'pdf',        type:'pdf-unlock',   slug:'desbloquear-pdf', retired:true },
    { id:'c6',  icon:'🔄', cat:'pdf',        type:'pdf-rotate', slug:'rotar-pdf' },
    { id:'c7',  icon:'🗑️', cat:'pdf',        type:'pdf-delete-p', slug:'borrar-paginas-pdf' },
    { id:'c8',  icon:'🔍', cat:'pdf',        type:'pdf-ocr', slug:'ocr-pdf-a-texto', retired:true, mergedInto:'g12' },
    { id:'d1',  icon:'🔑', cat:'util',       type:'pwd-gen',      isNew:true, slug:'generador-de-contrasenas' },
    { id:'d2',  icon:'{ }',cat:'util',       type:'json-fmt',     isNew:true, slug:'formatear-json', retired:true },
    { id:'d3',  icon:'🆚', cat:'texto',      type:'text-diff',    isNew:true, slug:'comparar-textos' },
    { id:'d4',  icon:'🧮', cat:'conversion', type:'unit-conv',    isNew:true, slug:'conversor-de-unidades' },
    { id:'d5',  icon:'🍅', cat:'util',       type:'countdown-timer', isNew:true, slug:'temporizador-pomodoro', retired:true, mergedInto:'b18' },
    { id:'d6',  icon:'🌈', cat:'util',       type:'palette-gen',  isNew:true, slug:'generador-de-paletas', retired:true },
    { id:'e1',  icon:'🎼', cat:'externos',   type:'external-link', isNew:true, url:'https://everynoise.com/engenremap.html', retired:true },
    { id:'e2',  icon:'🧪', cat:'externos',   type:'external-link', isNew:true, url:'https://regex101.com', retired:true },
    { id:'e3',  icon:'🖊️', cat:'externos',   type:'external-link', isNew:true, url:'https://excalidraw.com', retired:true },
    { id:'e4',  icon:'🕰️', cat:'externos',   type:'external-link', isNew:true, url:'https://web.archive.org', retired:true },
    { id:'e5',  icon:'🚦', cat:'externos',   type:'external-link', isNew:true, url:'https://downforeveryoneorjustme.com', retired:true },
    { id:'e6',  icon:'📸', cat:'externos',   type:'external-link', isNew:true, url:'https://carbon.now.sh', retired:true },
    { id:'f1',  icon:'.*', cat:'texto',      type:'regex-test',   isNew:true, slug:'probador-de-regex', retired:true },
    { id:'f2',  icon:'¶',  cat:'texto',      type:'lorem-gen',    isNew:true, slug:'generador-de-lorem-ipsum', retired:true },
    { id:'f3',  icon:'🏷️', cat:'texto',      type:'slugify',      isNew:true, slug:'convertir-texto-a-slug', retired:true },
    { id:'f4',  icon:'🖌️', cat:'imagen',     type:'img-palette',  isNew:true, slug:'paleta-de-una-imagen', retired:true },
    { id:'g1',  icon:'🔲', cat:'imagen',     type:'img-crop',     isNew:true, slug:'recortar-imagen' },
    { id:'g2',  icon:'🔃', cat:'imagen',     type:'img-rotate',   isNew:true, slug:'rotar-imagen' },
    { id:'g3',  icon:'🔢', cat:'pdf',        type:'pdf-pagenum',  isNew:true, slug:'numerar-paginas-pdf' },
    { id:'g4',  icon:'💧', cat:'imagen',     type:'img-watermark',isNew:true, slug:'marca-de-agua-imagen' },
    { id:'g5',  icon:'📱', cat:'conversion', type:'img-heic',     isNew:true, slug:'convertir-heic-a-jpg' },
    { id:'g6',  icon:'🧩', cat:'imagen',     type:'img-collage',  isNew:true, slug:'collage-de-imagenes' },
    { id:'g7',  icon:'📑', cat:'pdf',        type:'pdf-compare',  isNew:true, slug:'comparar-pdf', retired:true },
    { id:'g8',  icon:'📐', cat:'pdf',        type:'pdf-crop',     isNew:true, slug:'recortar-pdf', retired:true },
    { id:'g9',  icon:'⬛', cat:'pdf',        type:'pdf-redact',   isNew:true, slug:'redactar-pdf' },
    { id:'g10', icon:'🩹', cat:'pdf',        type:'pdf-repair',   isNew:true, slug:'reparar-pdf', retired:true },
    { id:'g11', icon:'✍️', cat:'pdf',        type:'pdf-fill-sign',isNew:true, slug:'rellenar-y-firmar-pdf' },
    { id:'g12', icon:'📷', cat:'texto',      type:'img-ocr',      isNew:true, slug:'imagen-a-texto' },
  ];

  const STRINGS = {
    es: {
      tagline:'herramientas útiles · sin virus · sin drama',
      search:'Buscar herramienta...',
      mq:'✦ TARO\'S TOOLS ✦ COMPRESOR ✦ PDF ✦ DESCARGADOR ✦ CONVERTIDOR ✦ VIDEO ✦ AUDIO ✦ QR ✦ FIRMAR PDF ✦ ESCANEAR TEXTO ✦ CONTRASEÑAS ✦ DIFF ✦ POMODORO ✦ UNIDADES ✦',
      // 'Descubrí' (externos) sacada el 2026-12-23 junto con los 6 links externos — para
      // volver a mostrarla, sumar 'Descubrí' a tabs y 'externos' a catKeys.
      tabs:['Todas','Archivos','PDF','Imagen','Texto','Conversión','Media','Utilidades'],
      catKeys:['all','archivo','pdf','imagen','texto','conversion','media','util'],
      catNames:{ archivo:'📁 Archivos', pdf:'📄 PDF', imagen:'🖼️ Imagen', texto:'📝 Texto', conversion:'🔄 Conversión', media:'🎬 Media', util:'⚡ Utilidades', externos:'🔗 Descubrí' },
      donBtn:'donar', donTitle:'♥ Apoyá a Taro',
      donDesc:'Si esta página te fue útil, invitame un café o hacé una donación.',
      adminTitle:'// panel admin', atTools:'herramientas', atAdd:'agregar', atCats:'categorías',
      addBtn:'Agregar', saveBtn:'Guardar', deleteBtn:'Borrar', editBtn:'Editar',
      hideBtn:'Ocultar', showBtn:'Mostrar', upBtn:'↑', downBtn:'↓',
      listEmpty:'No hay herramientas extra aún.',
      adminPassLabel:'Contraseña admin', adminPassPlaceholder:'••••••••', adminPassBtn:'Entrar',
      adminPassError:'Contraseña incorrecta',
      fields:{ name:'Nombre', desc:'Descripción', icon:'Ícono', cat:'Categoría', url:'URL externa' },
      ph:{ name:'Ej: Generador de QR', desc:'Una línea corta', icon:'🔧', url:'https://...' },
      cats:{ archivo:'Archivos', texto:'Texto', conversion:'Conversión', media:'Media', util:'Utilidades' },
      toast:{ added:'✦ agregada', deleted:'✦ eliminada', saved:'✦ guardada', unlocked:'🔓 admin desbloqueado', copied:'✦ copiado', hidden:'✦ oculta', shown:'✦ visible' },
      soon:'Próximamente',
      soonDesc:'Esta función estará disponible pronto.',
      toolNames:{
        b1:'Compresor de imágenes', b2:'Convertidor de imágenes', b3:'Imágenes a PDF',
        b4:'Compresor de video', b5:'Compresor de audio', b6:'PDF a texto',
        b7:'Resumidor IA', b8:'Corrector IA', b9:'Traductor IA', b10:'Expandidor IA',
        b11:'Descargador video/audio', b12:'Generador de QR', b13:'Conversor de colores',
        b14:'Conversor de mayúsculas', b15:'Contador de palabras', b16:'Base64',
        b17:'Generador de hash', b18:'Cronómetro y temporizador', b19:'Generador de UUID', b20:'¿Cuál es mi IP?',
        b21:'Redimensionar imagen', b22:'Borrar metadatos', b23:'Generador de favicon', b24:'Quitar fondo liso',
        c1:'Combinar PDFs', c2:'Dividir PDF', c3:'Comprimir PDF', c4:'PDF a JPG', c5:'Desbloquear PDF', c6:'Rotar PDF', c7:'Borrar páginas', c8:'OCR — imagen a texto',
        d1:'Generador de contraseñas', d2:'Formateador de JSON', d3:'Comparador de texto',
        d4:'Conversor de unidades', d5:'Temporizador Pomodoro', d6:'Paleta de colores',
        e1:'Every Noise at Once', e2:'regex101', e3:'Excalidraw',
        e4:'Wayback Machine', e5:'Down For Everyone Or Just Me', e6:'Carbon',
        f1:'Probador de regex', f2:'Generador de Lorem Ipsum', f3:'Slugify',
        f4:'Paleta de una imagen',
        g1:'Recortar imagen', g2:'Rotar/espejar imagen', g3:'Numerar páginas de PDF', g4:'Marca de agua en imagen',
        g5:'Convertir HEIC a JPG/PNG', g6:'Collage de imágenes', g7:'Comparar dos PDFs',
        g8:'Recortar márgenes de PDF', g9:'Tapar datos en un PDF', g10:'Reparar PDF dañado',
        g11:'Rellenar y firmar PDF',
        g12:'Escanear texto (foto o PDF)',
      },
      toolDescs:{
        b1:'Reducí el tamaño de JPG/PNG con preview y comparación antes/después.',
        b2:'Convertí entre JPG, PNG y WEBP con preview de cada archivo.',
        b3:'Juntá una o varias imágenes en un solo PDF.',
        b4:'Comprimí videos MP4 reduciendo resolución y bitrate.',
        b5:'Achicá audios y canciones (MP3, WAV, OGG, M4A): se guardan como MP3 liviano.',
        b6:'Extraé el texto de cualquier PDF en segundos.',
        b7:'Resumí cualquier texto largo en segundos con IA.',
        b8:'Corregí ortografía y gramática de cualquier texto con IA.',
        b9:'Traducí texto a más de 10 idiomas con IA.',
        b10:'Expandí y desarrollá un texto corto con IA.',
        b11:'Bajá videos y audios de TikTok, Instagram, X, Reddit y SoundCloud.',
        b12:'Generá códigos QR con preview en vivo y colores personalizables.',
        b13:'Convertí entre HEX, RGB y HSL al instante.',
        b14:'Cambiá el case: mayúsculas, minúsculas, título, alternado.',
        b15:'Contá palabras, caracteres y líneas en tiempo real.',
        b16:'Codificá o decodificá cualquier texto en Base64.',
        b17:'Generá SHA-256, SHA-1 o SHA-512 de cualquier texto.',
        b18:'Cronómetro con vueltas y temporizador con presets Pomodoro para estudiar por tandas, en un solo lugar.',
        b19:'Generá IDs únicos universales al instante.',
        b20:'Consultá tu dirección IP pública.',
        b21:'Redimensioná cualquier imagen a píxeles exactos o porcentaje, con preview en vivo y presets.',
        b22:'Eliminá todos los metadatos EXIF de tu foto (GPS, cámara, fecha). 100% local.',
        b23:'Convertí cualquier imagen a favicon .ico listo para usar en tu sitio web.',
        b24:'Quitá un fondo de un solo color (blanco, verde, liso) de una imagen, sin IA: tocá el color del fondo o marcá la figura. Para fotos con fondos complicados no va a quedar perfecto.',
        c1:'Combiná varios PDFs en uno solo, en el orden que quieras.',
        c2:'Dividí un PDF por páginas o rangos.',
        c3:'Reducí el peso de tu PDF sin perder calidad visible.',
        c4:'Exportá cada página de un PDF como imagen JPG.',
        c5:'Eliminá restricciones de copia y edición de un PDF.',
        c6:'Rotá páginas de tu PDF en 90°, 180° o 270°.',
        c7:'Eliminá páginas específicas de un PDF.',
        c8:'Extraé texto de imágenes o PDFs escaneados con OCR.',
        d1:'Generá contraseñas seguras y aleatorias con medidor de fortaleza. 100% local.',
        d2:'Formateá, validá y minificá JSON al instante.',
        d3:'Compará dos textos y visualizá las diferencias palabra por palabra.',
        d4:'Convertí entre unidades de longitud, peso, volumen, velocidad y temperatura.',
        d5:'Temporizador con presets Pomodoro para enfocarte y tomar descansos.',
        d6:'Generá paletas de colores armónicas: complementaria, análoga, triádica y más.',
        e1:'El mapa de géneros musicales más completo de internet, generado algorítmicamente. Un agujero negro de horas.',
        e2:'Probador de expresiones regulares con explicación en vivo de cada parte del patrón.',
        e3:'Pizarra colaborativa gratis para bocetos, diagramas y wireframes a mano alzada.',
        e4:'Archivo histórico de internet — mirá cómo era cualquier sitio web en el pasado.',
        e5:'¿Un sitio está caído para todos o solo para vos? Te lo confirma al toque.',
        e6:'Convertí fragmentos de código en capturas lindas para compartir.',
        f1:'Probá expresiones regulares en vivo con resaltado de coincidencias y grupos capturados.',
        f2:'Generá texto de relleno Lorem Ipsum en palabras, oraciones o párrafos para tus maquetas.',
        f3:'Convertí cualquier texto en un slug apto para URLs, en vivo mientras escribís.',
        f4:'Extraé los colores dominantes de cualquier imagen automáticamente. 100% local.',
        g1:'Recortá tu imagen a la zona que te interesa — arrastrá la caja de recorte en vivo sobre el preview. 100% local.',
        g2:'Rotá en pasos de 90° o espejá horizontal/vertical con un click. Preview en vivo, 100% local.',
        g3:'Agregá número de página a cada hoja de un PDF, con la posición y el formato que elijas.',
        g4:'Superponé tu propio texto como marca de agua, en una esquina o repetido en diagonal sobre toda la imagen. 100% local.',
        g5:'Convertí fotos HEIC/HEIF (el formato de tu iPhone) a JPG o PNG para poder subirlas a cualquier sitio. Varias a la vez, 100% local.',
        g6:'Armá un collage con varias fotos en una grilla (2×2, 3×3 y más), con espaciado y color de fondo a tu gusto. 100% local.',
        g7:'Compará el texto de dos PDFs y mirá exactamente qué cambió, palabra por palabra o página por página. 100% local.',
        g8:'Recortá los márgenes de tu PDF dibujando el área que querés conservar sobre una vista previa. Se aplica a todas las páginas. 100% local.',
        g9:'Tapá texto o datos sensibles (DNI, direcciones) antes de compartir un PDF — dibujá rectángulos negros sobre cada página. El tapado es permanente, no se puede deshacer ni copiar el texto de abajo. 100% local.',
        g10:'Intentá arreglar un PDF que no abre o da error. Mejor esfuerzo: relee el archivo de forma tolerante y lo re-guarda limpio; si está muy dañado, lo reconstruye como imagen. 100% local.',
        g11:'Agregá texto y tu firma dibujada a mano sobre un PDF — arrastralos a donde quieras. 100% local.',
        g12:'Sacá una foto, subí una imagen o un PDF escaneado y convertí el texto en texto editable — ideal para apuntes, carteles o documentos. Con Tesseract.js, 100% en tu navegador, nada se sube a ningún servidor.',
      },
      langs:['Inglés','Español','Portugués','Francés','Alemán','Italiano','Japonés','Chino (simplificado)','Árabe','Ruso','Coreano','Hindi'],
    },
    en: {
      tagline:'useful tools · no viruses · no drama',
      search:'Search tool...',
      mq:'✦ TARO\'S TOOLS ✦ COMPRESSOR ✦ PDF ✦ TRANSLATOR ✦ SUMMARIZER ✦ DOWNLOADER ✦ CONVERTER ✦ CORRECTOR ✦ VIDEO ✦ AUDIO ✦ QR ✦ COLORS ✦',
      tabs:['All','Files','PDF','Image','Text','Conversion','Media','Utilities'],
      catKeys:['all','archivo','pdf','imagen','texto','conversion','media','util'],
      catNames:{ archivo:'📁 Files', pdf:'📄 PDF', imagen:'🖼️ Image', texto:'📝 Text', conversion:'🔄 Conversion', media:'🎬 Media', util:'⚡ Utilities' },
      donBtn:'donate', donTitle:'💜 Support Taro',
      donDesc:'If this page was useful, buy me a coffee or make a donation.',
      adminTitle:'// admin panel', atTools:'tools', atAdd:'add', atCats:'categories',
      addBtn:'Add', saveBtn:'Save', deleteBtn:'Delete', editBtn:'Edit',
      hideBtn:'Hide', showBtn:'Show', upBtn:'↑', downBtn:'↓',
      listEmpty:'No extra tools yet.',
      adminPassLabel:'Admin password', adminPassPlaceholder:'••••••••', adminPassBtn:'Enter',
      adminPassError:'Wrong password',
      fields:{ name:'Name', desc:'Description', icon:'Icon', cat:'Category', url:'External URL' },
      ph:{ name:'E.g. QR Generator', desc:'One short line', icon:'🔧', url:'https://...' },
      cats:{ archivo:'Files', texto:'Text', conversion:'Conversion', media:'Media', util:'Utilities' },
      toast:{ added:'✦ added', deleted:'✦ deleted', saved:'✦ saved', unlocked:'🔓 admin unlocked', copied:'✦ copied', hidden:'✦ hidden', shown:'✦ visible' },
      soon:'Coming Soon',
      soonDesc:'This feature will be available soon.',
      toolNames:{
        b1:'Image Compressor', b2:'Image Converter', b3:'Images to PDF',
        b4:'Video Compressor', b5:'Audio Compressor', b6:'PDF to Text',
        b7:'AI Summarizer', b8:'AI Corrector', b9:'AI Translator', b10:'AI Text Expander',
        b11:'Video/Audio Downloader', b12:'QR Generator', b13:'Color Converter',
        b14:'Case Converter', b15:'Word Counter', b16:'Base64',
        b17:'Hash Generator', b18:'Stopwatch & timer', b19:'UUID Generator', b20:"What's my IP?",
      },
      toolDescs:{
        b1:'Reduce JPG/PNG size with before/after visual comparison.',
        b2:'Convert between JPG, PNG and WEBP with file previews.',
        b3:'Combine one or more images into a single PDF.',
        b4:'Compress MP4 videos by reducing resolution and bitrate.',
        b5:'Compress MP3, WAV or OGG with channel and sample rate control.',
        b6:'Extract text from any PDF in seconds.',
        b7:'AI Summarizer — coming soon.',
        b8:'AI Corrector — coming soon.',
        b9:'AI Translator — coming soon.',
        b10:'AI Expander — coming soon.',
        b11:'Download videos and audio from TikTok, Instagram, X, Reddit and SoundCloud.',
        b12:'Generate QR codes with live preview and custom colors.',
        b13:'Convert between HEX, RGB and HSL instantly.',
        b14:'Change case: uppercase, lowercase, title, alternate.',
        b15:'Count words, characters and lines in real time.',
        b16:'Encode or decode any text in Base64.',
        b17:'Generate SHA-256, SHA-1 or SHA-512 from any text.',
        b18:'Stopwatch with laps and a Pomodoro countdown timer in one place.',
        b19:'Generate universal unique IDs instantly.',
        b20:'Check your public IP address.',
      },
      langs:['English','Spanish','Portuguese','French','German','Italian','Japanese','Chinese (Simplified)','Arabic','Russian','Korean','Hindi'],
    },
    pt: {
      tagline:'ferramentas úteis · sem vírus · sem drama',
      search:'Buscar ferramenta...',
      mq:'✦ TARO\'S TOOLS ✦ COMPRESSOR ✦ PDF ✦ TRADUTOR ✦ RESUMIDOR ✦ BAIXADOR ✦ CONVERSOR ✦ CORRETOR ✦ VÍDEO ✦ ÁUDIO ✦ QR ✦ CORES ✦',
      tabs:['Todas','Arquivos','PDF','Imagem','Texto','Conversão','Mídia','Utilidades'],
      catKeys:['all','archivo','pdf','imagen','texto','conversion','media','util'],
      catNames:{ archivo:'📁 Arquivos', pdf:'📄 PDF', imagen:'🖼️ Imagem', texto:'📝 Texto', conversion:'🔄 Conversão', media:'🎬 Mídia', util:'⚡ Utilidades' },
      donBtn:'doar', donTitle:'💜 Apoie o Taro',
      donDesc:'Se esta página foi útil, me pague um café ou faça uma doação.',
      adminTitle:'// painel admin', atTools:'ferramentas', atAdd:'adicionar', atCats:'categorias',
      addBtn:'Adicionar', saveBtn:'Salvar', deleteBtn:'Excluir', editBtn:'Editar',
      hideBtn:'Ocultar', showBtn:'Mostrar', upBtn:'↑', downBtn:'↓',
      listEmpty:'Nenhuma ferramenta extra ainda.',
      adminPassLabel:'Senha admin', adminPassPlaceholder:'••••••••', adminPassBtn:'Entrar',
      adminPassError:'Senha incorreta',
      fields:{ name:'Nome', desc:'Descrição', icon:'Ícone', cat:'Categoria', url:'URL externa' },
      ph:{ name:'Ex: Gerador de QR', desc:'Uma linha curta', icon:'🔧', url:'https://...' },
      cats:{ archivo:'Arquivos', texto:'Texto', conversion:'Conversão', media:'Mídia', util:'Utilidades' },
      toast:{ added:'✦ adicionada', deleted:'✦ excluída', saved:'✦ salva', unlocked:'🔓 admin desbloqueado', copied:'✦ copiado', hidden:'✦ oculta', shown:'✦ visível' },
      soon:'Em Breve',
      soonDesc:'Esta função estará disponível em breve.',
      toolNames:{
        b1:'Compressor de imagens', b2:'Conversor de imagens', b3:'Imagens para PDF',
        b4:'Compressor de vídeo', b5:'Compressor de áudio', b6:'PDF para texto',
        b7:'Resumidor IA', b8:'Corretor IA', b9:'Tradutor IA', b10:'Expansor IA',
        b11:'Baixador de vídeo/áudio', b12:'Gerador de QR', b13:'Conversor de cores',
        b14:'Conversor de maiúsculas', b15:'Contador de palavras', b16:'Base64',
        b17:'Gerador de hash', b18:'Cronômetro e temporizador', b19:'Gerador de UUID', b20:'Qual é meu IP?',
        b21:'Redimensionar imagem', b22:'Remover metadados', b23:'Gerador de favicon',
      },
      toolDescs:{
        b1:'Reduza JPG/PNG com comparação visual antes/depois.',
        b2:'Converta entre JPG, PNG e WEBP com preview de cada arquivo.',
        b3:'Junte uma ou várias imagens em um único PDF.',
        b4:'Comprima vídeos MP4 reduzindo resolução e bitrate.',
        b5:'Comprima MP3, WAV ou OGG com controle de canais e sample rate.',
        b6:'Extraia o texto de qualquer PDF em segundos.',
        b7:'Resumidor com IA — em breve.',
        b8:'Corretor com IA — em breve.',
        b9:'Tradutor com IA — em breve.',
        b10:'Expansor com IA — em breve.',
        b11:'Baixe vídeos e áudios do TikTok, Instagram, X, Reddit e SoundCloud.',
        b12:'Gere códigos QR com preview ao vivo e cores personalizáveis.',
        b13:'Converta entre HEX, RGB e HSL instantaneamente.',
        b14:'Mude o case: maiúsculas, minúsculas, título, alternado.',
        b15:'Conte palavras, caracteres e linhas em tempo real.',
        b16:'Codifique ou decodifique qualquer texto em Base64.',
        b17:'Gere SHA-256, SHA-1 ou SHA-512 de qualquer texto.',
        b18:'Cronômetro com voltas e temporizador Pomodoro no mesmo lugar.',
        b19:'Gere IDs únicos universais instantaneamente.',
        b20:'Consulte seu endereço IP público.',
      },
      langs:['Inglês','Espanhol','Português','Francês','Alemão','Italiano','Japonês','Chinês (Simplificado)','Árabe','Russo','Coreano','Hindi'],
    },
  };

  function get() { return STRINGS[current]; }
  function getLang() { return current; }

  function getTools() {
    const s = get();
    return TOOL_DEFS.filter(def => !def.retired).map(def => ({
      ...def,
      name: s.toolNames[def.id],
      desc: s.toolDescs[def.id],
    }));
  }

  function set(lang) {
    // idioma fijo en español — botones de idioma removidos
    Audio.click();
    current = 'es';
    const s = get();
    document.getElementById('tagline').textContent = s.tagline;
    document.getElementById('search').placeholder = s.search;
    document.getElementById('don-lbl').textContent = s.donBtn;
    const m = s.mq + '     ';
    document.getElementById('mq').textContent = m + m;
    Tools.renderTabs();
    Tools.renderGrid();
    if (Admin.isUnlocked() && document.getElementById('admin-modal').classList.contains('open')) {
      Admin.renderPanel();
    }
  }

  // herramientas retiradas (ver comentario arriba de TOOL_DEFS): solo se usan
  // para que sus URLs viejas no queden muertas
  function getRetired() { return TOOL_DEFS.filter(def => def.retired); }

  return { get, getLang, getTools, getRetired, set };
})();

/* ═══════════════════════════════════════════════
   UI MODULE
═══════════════════════════════════════════════ */
const UI = (() => {
  // tema: el que eligió la persona (guardado) o, si nunca eligió, el del sistema
  let theme = 'dark';
  try {
    const saved = localStorage.getItem('tt_theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
    else if (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches) theme = 'light';
  } catch (e) {}
  document.body.classList.toggle('light', theme === 'light');
  const _tb = document.getElementById('theme-btn');
  if (_tb) _tb.textContent = theme === 'dark' ? '☀' : '☾';
  // valores de la portada. Si entraste directo por /slug, el HTML ya trae los de
  // la herramienta (scripts/paginas-herramientas.mjs) y los de la portada
  // vienen en data-inicio, para volver a ellos al cerrar la herramienta.
  const _inicio = (el, attr) => el ? (el.dataset.inicio != null ? el.dataset.inicio : el[attr]) : '';
  const _titleEl = document.querySelector('title');
  const _defaultTitle = _inicio(_titleEl, 'textContent') || document.title;
  const _descMeta = document.querySelector('meta[name="description"]');
  const _defaultDesc = _inicio(_descMeta, 'content');
  const _ogTitle = document.querySelector('meta[property="og:title"]');
  const _defaultOgTitle = _inicio(_ogTitle, 'content');
  const _ogDesc = document.querySelector('meta[property="og:description"]');
  const _defaultOgDesc = _inicio(_ogDesc, 'content');
  const _canonical = document.getElementById('canonical-link');
  const _defaultCanonical = _canonical ? (_canonical.dataset.inicio || _canonical.href) : '';
  const _ogUrl = document.querySelector('meta[property="og:url"]');

  // título/descripción/canonical propios por herramienta, para que compartir el
  // link (#id o /slug) muestre una preview real en redes y no siempre la misma
  // genérica, y para que Google indexe cada /slug como su propia página.
  function setToolMeta(tool) {
    const title = `${tool.name} — Taro's Tools`;
    document.title = title;
    if (_descMeta && tool.desc) _descMeta.content = tool.desc;
    if (_ogTitle) _ogTitle.content = title;
    if (_ogDesc && tool.desc) _ogDesc.content = tool.desc;
    if (_canonical && tool.slug) _canonical.href = 'https://tarotools.is-a.dev/' + tool.slug;
    if (_ogUrl && tool.slug) _ogUrl.content = 'https://tarotools.is-a.dev/' + tool.slug;
  }
  function resetDocMeta() {
    document.title = _defaultTitle;
    if (_descMeta) _descMeta.content = _defaultDesc;
    if (_ogTitle) _ogTitle.content = _defaultOgTitle;
    if (_ogDesc) _ogDesc.content = _defaultOgDesc;
    if (_canonical) _canonical.href = _defaultCanonical;
    if (_ogUrl) _ogUrl.content = _defaultCanonical;
  }

  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2200);
  }

  function copyText(txt, btn) {
    navigator.clipboard.writeText(txt).then(() => {
      if (btn) { const o = btn.textContent; btn.textContent = '✓'; setTimeout(() => btn.textContent = o, 1200); }
      showToast(I18n.get().toast.copied);
      Audio.success();
    });
  }

  function toggleTheme() {
    Audio.click();
    theme = theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('tt_theme', theme); } catch (e) {}
    document.body.classList.toggle('light', theme === 'light');
    const btn = document.getElementById('theme-btn');
    btn.textContent = theme === 'dark' ? '☀' : '☾';
    btn.classList.remove('spin-once');
    void btn.offsetWidth; // reinicia la animación si se clickea rápido varias veces
    btn.classList.add('spin-once');
  }

  function openModal(id) {
    document.getElementById(id).classList.add('open');
    if (id === 'don-modal') {
      const s = I18n.get();
      document.getElementById('don-title').textContent = s.donTitle;
      document.getElementById('don-desc').textContent = s.donDesc;
    }
  }

  function closeModal(id) {
    document.getElementById(id).classList.remove('open');
    if (id === 'tool-modal') {
      if (IS_EXTENSION) { if (location.hash) history.replaceState(null, '', ' '); }
      else if (location.hash || location.pathname !== '/') history.replaceState(null, '', '/');
      resetDocMeta();
      if (typeof Tools !== 'undefined') Tools._onToolModalClosed();
    }
    if (id === 'snake-modal' && typeof SnakeGame !== 'undefined') SnakeGame.stop();
  }

  document.querySelectorAll('.modal-bg').forEach(bg => {
    bg.addEventListener('click', e => { if (e.target === bg) closeModal(bg.id); });
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-bg.open').forEach(m => closeModal(m.id));
    }
  });

  return { showToast, copyText, toggleTheme, openModal, closeModal, setToolMeta };
})();

/* ═══════════════════════════════════════════════
   TOOLS MODULE
═══════════════════════════════════════════════ */
const Tools = (() => {
  let currentCat = 'all';
  let currentSearch = '';

  /* "Recordar último resultado": guardamos el HTML del modal + los valores
     de los inputs (que no viajan con innerHTML) por herramienta, en memoria
     (se pierde al recargar la página — los blob: URLs de las previews
     también se invalidarían, así que no tiene sentido usar localStorage acá).
     Solo para herramientas cuyo resultado no depende de un <canvas> (el
     contenido pintado no se serializa en innerHTML) ni de un timer corriendo. */
  const REMEMBER_TYPES = new Set([
    'ai-correct','ai-expand','ai-summarize','ai-translate','aud-compress',
    'base64','case-conv','cobalt-dl','color-conv','hash-gen','img-compress',
    'img-convert','img-heic','img-palette','img-pdf','json-fmt','lorem-gen','meta-remove',
    'my-ip','palette-gen','pdf-compare','pdf-pagenum','pdf-repair','pdf-text','pwd-gen','regex-test','slugify',
    'text-diff','unit-conv','uuid-gen','vid-compress','word-count',
  ]);
  const _memory = new Map(); // toolId -> { html, values }
  let _currentTool = null;

  function _captureValues(root) {
    const values = {};
    root.querySelectorAll('input[id], textarea[id], select[id]').forEach(el => {
      if (el.type === 'file') return; // no se puede restaurar por seguridad del navegador
      values[el.id] = (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value;
    });
    return values;
  }

  function _applyValues(values) {
    Object.keys(values).forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = values[id];
      else el.value = values[id];
    });
  }

  function _saveCurrentState() {
    if (!_currentTool || !REMEMBER_TYPES.has(_currentTool.type)) return;
    const body = document.getElementById('modal-body');
    if (!body) return;
    _memory.set(_currentTool.id, { html: body.innerHTML, values: _captureValues(body) });
  }

  function _onToolModalClosed() {
    _saveCurrentState();
    _currentTool = null;
  }

  function filter() {
    currentSearch = document.getElementById('search').value;
    renderGrid();
  }

  function filterCat(cat, el) {
    Audio.click();
    currentCat = cat;
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    el.classList.add('active');
    renderGrid();
  }

  function allTools() {
    const hidden = Admin.getHidden();
    return [...I18n.getTools(), ...Admin.getExtra()]
      .filter(t => !hidden.includes(t.id));
  }

  function renderTabs() {
    const s = I18n.get();
    document.getElementById('tabs-container').innerHTML = s.catKeys.map((c, i) =>
      `<button class="tab${currentCat === c ? ' active' : ''}" onclick="Tools.filterCat('${c}',this)" role="tab" aria-selected="${currentCat === c}">${s.tabs[i]}</button>`
    ).join('');
  }

  const PIXEL_ICONS = {"pdf": "M0 0h7v1h-7zM0 1h1v1h-1zM6 1h2v1h-2zM0 2h1v1h-1zM6 2h1v1h-1zM8 2h1v1h-1zM0 3h1v1h-1zM6 3h4v1h-4zM0 4h1v1h-1zM9 4h1v1h-1zM0 5h1v1h-1zM2 5h6v1h-6zM9 5h1v1h-1zM0 6h1v1h-1zM9 6h1v1h-1zM0 7h1v1h-1zM2 7h6v1h-6zM9 7h1v1h-1zM0 8h1v1h-1zM9 8h1v1h-1zM0 9h1v1h-1zM2 9h4v1h-4zM9 9h1v1h-1zM0 10h1v1h-1zM9 10h1v1h-1zM0 11h10v1h-10z", "img": "M0 0h12v1h-12zM0 1h1v1h-1zM11 1h1v1h-1zM0 2h1v1h-1zM2 2h2v1h-2zM11 2h1v1h-1zM0 3h1v1h-1zM2 3h2v1h-2zM11 3h1v1h-1zM0 4h1v1h-1zM11 4h1v1h-1zM0 5h1v1h-1zM7 5h1v1h-1zM11 5h1v1h-1zM0 6h1v1h-1zM6 6h3v1h-3zM11 6h1v1h-1zM0 7h1v1h-1zM3 7h1v1h-1zM5 7h5v1h-5zM11 7h1v1h-1zM0 8h1v1h-1zM2 8h10v1h-10zM0 9h12v1h-12z", "scan": "M0 0h3v1h-3zM9 0h3v1h-3zM0 1h1v1h-1zM11 1h1v1h-1zM0 2h1v1h-1zM11 2h1v1h-1zM2 4h8v1h-8zM2 6h6v1h-6zM2 8h7v1h-7zM0 9h1v1h-1zM11 9h1v1h-1zM0 10h1v1h-1zM11 10h1v1h-1zM0 11h3v1h-3zM9 11h3v1h-3z", "merge": "M4 0h4v1h-4zM2 1h2v1h-2zM8 1h2v1h-2zM0 2h2v1h-2zM10 2h2v1h-2zM2 3h2v1h-2zM8 3h2v1h-2zM4 4h4v1h-4zM0 5h2v1h-2zM10 5h2v1h-2zM2 6h2v1h-2zM8 6h2v1h-2zM4 7h4v1h-4zM0 8h2v1h-2zM10 8h2v1h-2zM2 9h2v1h-2zM8 9h2v1h-2zM4 10h4v1h-4z", "split": "M5 0h2v1h-2zM5 1h2v1h-2zM5 2h2v1h-2zM5 3h2v1h-2zM4 4h4v1h-4zM3 5h2v1h-2zM7 5h2v1h-2zM2 6h2v1h-2zM8 6h2v1h-2zM1 7h2v1h-2zM9 7h2v1h-2zM1 8h1v1h-1zM10 8h1v1h-1zM1 9h1v1h-1zM10 9h1v1h-1zM1 10h1v1h-1zM10 10h1v1h-1z", "phone": "M2 0h8v1h-8zM2 1h1v1h-1zM9 1h1v1h-1zM2 2h1v1h-1zM9 2h1v1h-1zM2 3h1v1h-1zM9 3h1v1h-1zM2 4h1v1h-1zM9 4h1v1h-1zM2 5h1v1h-1zM9 5h1v1h-1zM2 6h1v1h-1zM9 6h1v1h-1zM2 7h1v1h-1zM9 7h1v1h-1zM2 8h1v1h-1zM9 8h1v1h-1zM2 9h1v1h-1zM5 9h2v1h-2zM9 9h1v1h-1zM2 10h8v1h-8z", "down": "M5 0h2v1h-2zM5 1h2v1h-2zM5 2h2v1h-2zM5 3h2v1h-2zM2 4h1v1h-1zM5 4h2v1h-2zM9 4h1v1h-1zM2 5h2v1h-2zM5 5h2v1h-2zM8 5h2v1h-2zM3 6h6v1h-6zM4 7h4v1h-4zM5 8h2v1h-2zM1 10h10v1h-10zM1 11h10v1h-10z", "film": "M0 0h12v1h-12zM0 1h1v1h-1zM2 1h1v1h-1zM9 1h1v1h-1zM11 1h1v1h-1zM0 2h3v1h-3zM9 2h3v1h-3zM0 3h1v1h-1zM2 3h1v1h-1zM4 3h2v1h-2zM9 3h1v1h-1zM11 3h1v1h-1zM0 4h3v1h-3zM4 4h3v1h-3zM9 4h3v1h-3zM0 5h1v1h-1zM2 5h1v1h-1zM4 5h4v1h-4zM9 5h1v1h-1zM11 5h1v1h-1zM0 6h3v1h-3zM4 6h3v1h-3zM9 6h3v1h-3zM0 7h1v1h-1zM2 7h1v1h-1zM4 7h2v1h-2zM9 7h1v1h-1zM11 7h1v1h-1zM0 8h3v1h-3zM9 8h3v1h-3zM0 9h1v1h-1zM2 9h1v1h-1zM9 9h1v1h-1zM11 9h1v1h-1zM0 10h12v1h-12z", "music": "M6 0h6v1h-6zM4 1h8v1h-8zM4 2h2v1h-2zM10 2h2v1h-2zM4 3h1v1h-1zM11 3h1v1h-1zM4 4h1v1h-1zM11 4h1v1h-1zM4 5h1v1h-1zM11 5h1v1h-1zM4 6h1v1h-1zM11 6h1v1h-1zM2 7h3v1h-3zM9 7h3v1h-3zM1 8h4v1h-4zM8 8h4v1h-4zM1 9h4v1h-4zM8 9h4v1h-4zM2 10h2v1h-2zM9 10h2v1h-2z", "swap": "M8 0h1v1h-1zM8 1h2v1h-2zM0 2h11v1h-11zM8 3h2v1h-2zM8 4h1v1h-1zM3 6h1v1h-1zM2 7h2v1h-2zM1 8h11v1h-11zM2 9h2v1h-2zM3 10h1v1h-1z", "text": "M0 0h12v1h-12zM0 1h12v1h-12zM0 2h1v1h-1zM5 2h2v1h-2zM11 2h1v1h-1zM5 3h2v1h-2zM5 4h2v1h-2zM5 5h2v1h-2zM5 6h2v1h-2zM5 7h2v1h-2zM5 8h2v1h-2zM4 9h4v1h-4zM3 10h6v1h-6z", "count": "M3 0h1v1h-1zM7 0h1v1h-1zM3 1h1v1h-1zM7 1h1v1h-1zM0 2h11v1h-11zM3 3h1v1h-1zM7 3h1v1h-1zM3 4h1v1h-1zM7 4h1v1h-1zM2 5h1v1h-1zM6 5h1v1h-1zM2 6h1v1h-1zM6 6h1v1h-1zM0 7h11v1h-11zM2 8h1v1h-1zM6 8h1v1h-1zM2 9h1v1h-1zM6 9h1v1h-1zM2 10h1v1h-1zM6 10h1v1h-1z", "diff": "M0 0h5v1h-5zM6 0h5v1h-5zM0 1h1v1h-1zM4 1h1v1h-1zM6 1h1v1h-1zM10 1h1v1h-1zM0 2h1v1h-1zM2 2h1v1h-1zM4 2h1v1h-1zM6 2h1v1h-1zM8 2h1v1h-1zM10 2h1v1h-1zM0 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM10 3h1v1h-1zM0 4h1v1h-1zM2 4h1v1h-1zM4 4h1v1h-1zM6 4h1v1h-1zM8 4h3v1h-3zM0 5h1v1h-1zM4 5h1v1h-1zM6 5h1v1h-1zM10 5h1v1h-1zM0 6h1v1h-1zM2 6h1v1h-1zM4 6h1v1h-1zM6 6h1v1h-1zM8 6h1v1h-1zM10 6h1v1h-1zM0 7h1v1h-1zM4 7h1v1h-1zM6 7h1v1h-1zM10 7h1v1h-1zM0 8h5v1h-5zM6 8h5v1h-5z", "qr": "M0 0h4v1h-4zM6 0h1v1h-1zM8 0h4v1h-4zM0 1h1v1h-1zM3 1h1v1h-1zM5 1h1v1h-1zM8 1h1v1h-1zM11 1h1v1h-1zM0 2h1v1h-1zM3 2h1v1h-1zM6 2h1v1h-1zM8 2h1v1h-1zM11 2h1v1h-1zM0 3h4v1h-4zM5 3h1v1h-1zM8 3h4v1h-4zM5 4h2v1h-2zM0 5h1v1h-1zM2 5h1v1h-1zM4 5h1v1h-1zM7 5h1v1h-1zM9 5h2v1h-2zM1 6h1v1h-1zM4 6h2v1h-2zM7 6h1v1h-1zM10 6h1v1h-1zM5 7h1v1h-1zM7 7h2v1h-2zM10 7h1v1h-1zM0 8h4v1h-4zM6 8h1v1h-1zM9 8h1v1h-1zM0 9h1v1h-1zM3 9h1v1h-1zM5 9h1v1h-1zM7 9h2v1h-2zM10 9h2v1h-2zM0 10h1v1h-1zM3 10h1v1h-1zM6 10h1v1h-1zM9 10h1v1h-1zM0 11h4v1h-4zM5 11h1v1h-1zM7 11h2v1h-2zM10 11h1v1h-1z", "clock": "M4 0h4v1h-4zM2 1h2v1h-2zM8 1h2v1h-2zM1 2h1v1h-1zM5 2h1v1h-1zM10 2h1v1h-1zM1 3h1v1h-1zM5 3h1v1h-1zM10 3h1v1h-1zM0 4h1v1h-1zM5 4h1v1h-1zM11 4h1v1h-1zM0 5h1v1h-1zM5 5h3v1h-3zM11 5h1v1h-1zM0 6h1v1h-1zM11 6h1v1h-1zM1 7h1v1h-1zM10 7h1v1h-1zM1 8h1v1h-1zM10 8h1v1h-1zM2 9h2v1h-2zM8 9h2v1h-2zM4 10h4v1h-4z", "key": "M1 1h4v1h-4zM0 2h1v1h-1zM5 2h1v1h-1zM0 3h1v1h-1zM2 3h2v1h-2zM5 3h1v1h-1zM0 4h1v1h-1zM2 4h2v1h-2zM5 4h7v1h-7zM0 5h1v1h-1zM5 5h1v1h-1zM9 5h1v1h-1zM11 5h1v1h-1zM1 6h4v1h-4zM9 6h1v1h-1zM11 6h1v1h-1z", "ruler": "M0 0h12v1h-12zM0 1h1v1h-1zM11 1h1v1h-1zM0 2h1v1h-1zM2 2h1v1h-1zM4 2h1v1h-1zM6 2h1v1h-1zM8 2h1v1h-1zM10 2h2v1h-2zM0 3h1v1h-1zM2 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM8 3h1v1h-1zM11 3h1v1h-1zM0 4h1v1h-1zM2 4h1v1h-1zM6 4h1v1h-1zM11 4h1v1h-1zM0 5h1v1h-1zM11 5h1v1h-1zM0 6h12v1h-12z", "resize": "M0 0h4v1h-4zM0 1h2v1h-2zM0 2h1v1h-1zM2 2h1v1h-1zM0 3h1v1h-1zM3 3h1v1h-1zM4 4h1v1h-1zM5 5h1v1h-1zM6 6h1v1h-1zM7 7h1v1h-1zM11 7h1v1h-1zM8 8h1v1h-1zM11 8h1v1h-1zM9 9h1v1h-1zM11 9h1v1h-1zM10 10h2v1h-2zM8 11h4v1h-4z", "eraser": "M6 0h2v1h-2zM5 1h4v1h-4zM4 2h6v1h-6zM3 3h1v1h-1zM5 3h6v1h-6zM2 4h1v1h-1zM6 4h4v1h-4zM1 5h1v1h-1zM7 5h2v1h-2zM0 6h1v1h-1zM6 6h1v1h-1zM1 7h1v1h-1zM5 7h1v1h-1zM2 8h3v1h-3zM0 10h12v1h-12z", "crop": "M2 0h1v1h-1zM2 1h1v1h-1zM0 2h10v1h-10zM2 3h1v1h-1zM9 3h1v1h-1zM2 4h1v1h-1zM9 4h1v1h-1zM2 5h1v1h-1zM9 5h1v1h-1zM2 6h1v1h-1zM9 6h1v1h-1zM2 7h1v1h-1zM9 7h1v1h-1zM2 8h10v1h-10zM9 9h1v1h-1zM9 10h1v1h-1z", "rotate": "M4 0h4v1h-4zM10 0h1v1h-1zM2 1h2v1h-2zM8 1h3v1h-3zM1 2h1v1h-1zM8 2h3v1h-3zM1 3h1v1h-1zM0 4h1v1h-1zM0 5h1v1h-1zM0 6h1v1h-1zM11 6h1v1h-1zM1 7h1v1h-1zM10 7h1v1h-1zM1 8h1v1h-1zM10 8h1v1h-1zM2 9h2v1h-2zM8 9h2v1h-2zM4 10h4v1h-4z", "drop": "M5 0h2v1h-2zM5 1h2v1h-2zM4 2h4v1h-4zM4 3h4v1h-4zM3 4h6v1h-6zM2 5h8v1h-8zM2 6h8v1h-8zM1 7h7v1h-7zM9 7h2v1h-2zM1 8h6v1h-6zM9 8h2v1h-2zM2 9h8v1h-8zM3 10h6v1h-6z", "grid": "M0 0h5v1h-5zM6 0h5v1h-5zM0 1h1v1h-1zM4 1h1v1h-1zM6 1h1v1h-1zM10 1h1v1h-1zM0 2h1v1h-1zM4 2h1v1h-1zM6 2h1v1h-1zM10 2h1v1h-1zM0 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM10 3h1v1h-1zM0 4h5v1h-5zM6 4h5v1h-5zM0 6h5v1h-5zM6 6h5v1h-5zM0 7h1v1h-1zM4 7h1v1h-1zM6 7h1v1h-1zM10 7h1v1h-1zM0 8h1v1h-1zM4 8h1v1h-1zM6 8h1v1h-1zM10 8h1v1h-1zM0 9h1v1h-1zM4 9h1v1h-1zM6 9h1v1h-1zM10 9h1v1h-1zM0 10h5v1h-5zM6 10h5v1h-5z", "block": "M0 0h7v1h-7zM0 1h1v1h-1zM6 1h2v1h-2zM0 2h1v1h-1zM6 2h1v1h-1zM8 2h1v1h-1zM0 3h1v1h-1zM6 3h4v1h-4zM0 4h1v1h-1zM9 4h1v1h-1zM0 5h1v1h-1zM2 5h6v1h-6zM9 5h1v1h-1zM0 6h1v1h-1zM2 6h6v1h-6zM9 6h1v1h-1zM0 7h1v1h-1zM2 7h6v1h-6zM9 7h1v1h-1zM0 8h1v1h-1zM9 8h1v1h-1zM0 9h1v1h-1zM2 9h4v1h-4zM9 9h1v1h-1zM0 10h1v1h-1zM9 10h1v1h-1zM0 11h10v1h-10z", "pen": "M9 0h2v1h-2zM8 1h4v1h-4zM7 2h1v1h-1zM9 2h2v1h-2zM6 3h1v1h-1zM8 3h1v1h-1zM5 4h1v1h-1zM7 4h1v1h-1zM4 5h1v1h-1zM6 5h1v1h-1zM3 6h1v1h-1zM5 6h1v1h-1zM2 7h1v1h-1zM4 7h1v1h-1zM1 8h3v1h-3zM1 9h2v1h-2zM0 11h12v1h-12z", "trash": "M4 0h4v1h-4zM0 1h12v1h-12zM1 3h10v1h-10zM1 4h1v1h-1zM3 4h1v1h-1zM5 4h1v1h-1zM7 4h1v1h-1zM9 4h1v1h-1zM1 5h1v1h-1zM3 5h1v1h-1zM5 5h1v1h-1zM7 5h1v1h-1zM9 5h1v1h-1zM1 6h1v1h-1zM3 6h1v1h-1zM5 6h1v1h-1zM7 6h1v1h-1zM9 6h1v1h-1zM1 7h1v1h-1zM3 7h1v1h-1zM5 7h1v1h-1zM7 7h1v1h-1zM9 7h1v1h-1zM1 8h1v1h-1zM3 8h1v1h-1zM5 8h1v1h-1zM7 8h1v1h-1zM9 8h1v1h-1zM1 9h9v1h-9z", "zip": "M0 0h7v1h-7zM0 1h1v1h-1zM3 1h2v1h-2zM6 1h2v1h-2zM0 2h1v1h-1zM4 2h1v1h-1zM6 2h1v1h-1zM8 2h1v1h-1zM0 3h1v1h-1zM3 3h2v1h-2zM6 3h4v1h-4zM0 4h1v1h-1zM4 4h1v1h-1zM9 4h1v1h-1zM0 5h1v1h-1zM3 5h2v1h-2zM9 5h1v1h-1zM0 6h1v1h-1zM4 6h1v1h-1zM9 6h1v1h-1zM0 7h1v1h-1zM3 7h3v1h-3zM9 7h1v1h-1zM0 8h1v1h-1zM3 8h1v1h-1zM5 8h1v1h-1zM9 8h1v1h-1zM0 9h1v1h-1zM3 9h3v1h-3zM9 9h1v1h-1zM0 10h1v1h-1zM9 10h1v1h-1zM0 11h10v1h-10z"};
  // íconos en pixel art (en vez de emojis de colores) — ver brand/tarito/ para la mascota
  const TYPE_ICON = {
    'img-compress':'img','img-convert':'swap','img-pdf':'pdf','vid-compress':'film','aud-compress':'music',
    'pdf-text':'text','cobalt-dl':'down','qr-gen':'qr','case-conv':'text','word-count':'count',
    'timer-combo':'clock','img-resize':'resize','meta-remove':'eraser','bg-remove':'crop',
    'pdf-merge':'merge','pdf-split':'split','pdf-compress':'zip','pdf-to-jpg':'img','pdf-rotate':'rotate',
    'pdf-delete-p':'trash','pwd-gen':'key','text-diff':'diff','unit-conv':'ruler','img-crop':'crop',
    'img-rotate':'rotate','pdf-pagenum':'count','img-watermark':'drop','img-heic':'phone',
    'img-collage':'grid','pdf-redact':'block','pdf-fill-sign':'pen','img-ocr':'scan',
  };
  function iconHtml(tool) {
    const d = PIXEL_ICONS[TYPE_ICON[tool.type]];
    if (!d) return escHtml(tool.icon);
    return `<svg class="px-icon" viewBox="0 0 12 12" width="18" height="18" shape-rendering="crispEdges" fill="currentColor" focusable="false"><path d="${d}"/></svg>`;
  }

  function renderGrid() {
    const q = currentSearch.toLowerCase();
    const container = document.getElementById('tools-container');
    const s = I18n.get();
    const fragment = document.createDocumentFragment();
    const cats = [...new Set(allTools().map(t => t.cat))];
    let _cardStaggerIdx = 0;
    let anyMatch = false;

    cats.forEach(cat => {
      const filtered = allTools().filter(t =>
        (currentCat === 'all' || t.cat === currentCat) &&
        t.cat === cat &&
        (!q || (t.name + t.desc).toLowerCase().includes(q))
      );
      if (!filtered.length) return;
      anyMatch = true;

      const section = document.createElement('div');
      const title = document.createElement('p');
      title.className = 'section-title';
      title.setAttribute('role', 'heading'); title.setAttribute('aria-level', '2');
      title.textContent = String(s.catNames[cat] || cat).replace(/^[^\p{L}\p{N}]+/u, ''); // sin emoji
      section.appendChild(title);

      const grid = document.createElement('div');
      grid.className = 'grid';
      grid.setAttribute('role', 'list');

      filtered.forEach(tool => {
        // las herramientas con URL propia (slug, ver objetivo SEO de PRINCIPIOS.md) se
        // vuelven un <a href="/slug"> real en vez de <article>: así Google puede
        // descubrir y rastrear el link igual que cualquier otra página, no solo un
        // onclick en JS que un crawler no sigue. El click normal sigue abriendo el
        // modal sin recargar (preventDefault); un click con el medio/ctrl, o un bot
        // leyendo el href, llega a la URL directa gracias al _redirects + deep link.
        const card = document.createElement(tool.slug ? 'a' : 'article');
        card.className = 'card' + (tool.soon ? ' card--soon' : '');
        card.style.setProperty('--i', _cardStaggerIdx++);
        card.dataset.cat = tool.cat;
        // el <a> sigue siendo link para lectores de pantalla (antes role=listitem le
        // sacaba eso); el <article> sin URL se anuncia como botón porque abre algo
        if (!tool.slug) { card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0'); }
        card.setAttribute('aria-label', tool.name);
        if (tool.slug) card.href = '/' + tool.slug;
        card.innerHTML =
          // la categoría no se ve, pero la usan las misiones ("usar 3 categorías")
          `<span class="card__cat" hidden>${escHtml(tool.cat)}</span>` +
          `<div class="card__icon" aria-hidden="true">${iconHtml(tool)}</div>` +
          `<div class="card__name">${escHtml(tool.name)}` +
            (tool.soon ? ` <span class="card__badge">${escHtml(s.soon)}</span>` : '') +
            (tool.isNew && !tool.soon ? ` <span class="card__badge">nuevo</span>` : '') +
          `</div>`;
        // la descripción no se muestra en la grilla (se explica adentro de cada
        // herramienta), pero queda como tooltip y el buscador sigue usándola
        if (tool.desc) card.title = tool.desc;
        card.onclick = e => { e.preventDefault(); openTool(tool); };
        // un <a> ya dispara "click" solo con Enter (comportamiento nativo del navegador,
        // que cae en el onclick de arriba) — a mano hace falta manejar Enter solo para
        // el <article> sin href, y Espacio para los dos casos (ninguno lo hace solo).
        card.addEventListener('keydown', e => {
          if (e.key === ' ' || (e.key === 'Enter' && card.tagName !== 'A')) {
            e.preventDefault(); openTool(tool);
          }
        });
        grid.appendChild(card);
      });

      section.appendChild(grid);
      fragment.appendChild(section);
    });

    container.innerHTML = '';
    if (!anyMatch) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML =
        `<img class="empty-state__tarito" src="/brand/tarito/sorprendido.svg" alt="" width="64" height="68">` +
        `<p class="empty-state__title">No encontramos ninguna herramienta con "${escHtml(currentSearch)}"</p>` +
        `<p class="empty-state__sub">Probá con otro término, o volvé a ver todo el catálogo.</p>` +
        `<button type="button" class="btn btn--sec">Limpiar búsqueda</button>`;
      empty.querySelector('button').onclick = () => {
        document.getElementById('search').value = '';
        currentSearch = '';
        currentCat = 'all';
        document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.textContent === s.tabs[0]));
        renderGrid();
      };
      container.appendChild(empty);
      _announceSearch(0);
      return;
    }
    container.appendChild(fragment);
    _announceSearch(container.querySelectorAll('.card').length);
  }

  // un solo aviso corto para lectores de pantalla cuando cambia la búsqueda o la
  // categoría (antes toda la grilla era aria-live y se leía entera en cada tecla).
  // Espera a que dejes de escribir para no anunciar letra por letra.
  let _announceT = null, _lastAnnounced = '';
  function _announceSearch(n) {
    const out = document.getElementById('search-status'); if (!out) return;
    const msg = (!currentSearch.trim() && currentCat === 'all') ? ''
      : n === 0 ? `No encontramos ninguna herramienta con "${currentSearch.trim()}"`
      : `${n} ${n === 1 ? 'herramienta' : 'herramientas'}`;
    clearTimeout(_announceT);
    _announceT = setTimeout(() => {
      if (msg === _lastAnnounced) return;
      _lastAnnounced = msg; out.textContent = msg;
    }, 600);
  }

  function trackRecent(tool) {
    try {
      const KEY = 'tt_recent';
      let ids = JSON.parse(localStorage.getItem(KEY) || '[]');
      ids = [tool.id, ...ids.filter(id => id !== tool.id)].slice(0, 8);
      localStorage.setItem(KEY, JSON.stringify(ids));
    } catch (e) {}
    if (typeof Recent !== 'undefined') Recent.render();
  }

  // herramientas que dependen de un servicio externo (IA gratuita, descarga de
  // video): ya explican su propio procesamiento en el infoBox de su contenido,
  // así que no muestran el sello de "esto se procesa en tu navegador".
  const SERVER_SIDE_TYPES = new Set(['ai-summarize','ai-correct','ai-translate','ai-expand','cobalt-dl']);

  function openTool(tool, params) {
    params = params || new URLSearchParams();
    _saveCurrentState(); // guarda el estado de la herramienta que se está reemplazando, si aplica
    Audio.click();
    (function(){ const mt = document.getElementById('modal-title'); mt.textContent = tool.name; mt.insertAdjacentHTML('afterbegin', iconHtml(tool) + ' '); })();
    UI.setToolMeta(tool);
    const badge = document.getElementById('modal-privacy-badge');
    if (badge) badge.style.display = SERVER_SIDE_TYPES.has(tool.type) ? 'none' : 'flex';
    const mt = document.getElementById('modal-tarito');
    if (mt) mt.src = '/brand/tarito/lentes.svg';
    const remembered = REMEMBER_TYPES.has(tool.type) ? _memory.get(tool.id) : null;
    if (remembered) {
      document.getElementById('modal-body').innerHTML = remembered.html;
      _applyValues(remembered.values);
    } else {
      document.getElementById('modal-body').innerHTML = ToolUI.build(tool);
    }
    _currentTool = tool;
    UI.openModal('tool-modal');
    // las 10 herramientas con URL propia (objetivo SEO de PRINCIPIOS.md) navegan a una
    // ruta real (/slug) en vez de #id, para que sea una URL indexable de verdad y no
    // solo un fragmento que Google trata como la misma página que la home.
    history.replaceState(null, '', tool.slug ? '/' + tool.slug : '#' + tool.id);
    if (!tool.soon) trackRecent(tool);
    if (tool.type === 'word-count') {
      const ta = document.getElementById('wc-input');
      if (ta) ta.addEventListener('input', ToolFn.updateWC);
    }
    if (tool.type === 'color-conv') {
      const inp = document.getElementById('col-input');
      if (inp) inp.addEventListener('input', ToolFn.liveColor);
    }
    if (tool.type === 'qr-gen') {
      const inp = document.getElementById('qr-input');
      if (inp) {
        const preset = params.get('text');
        if (preset) inp.value = preset;
        inp.addEventListener('input', ToolFn.liveQR);
        if (preset) ToolFn.liveQR();
      }
    }
    if (tool.type === 'timer-combo') ToolFn.timerSyncUI();
    if (!remembered) ToolFn.resetToolState(tool.type);
    if (tool.type === 'pwd-gen' && !remembered) ToolFn.pwdGenerate();
    if (tool.type === 'unit-conv' && !remembered) ToolFn.unitCatChange();
    if (tool.type === 'aud-compress' && !remembered) ToolFn.acSetLevel();
  }

  /* URL vieja de una herramienta retirada (/slug o #id): si se fusionó con
     otra, abre esa; si se sacó, vuelve a la portada con la URL limpia en vez
     de dejar una dirección que no hace nada. Devuelve true si la manejó. */
  function _handleRetired(match) {
    const old = I18n.getRetired().find(match);
    if (!old) return false;
    const target = old.mergedInto && allTools().find(t => t.id === old.mergedInto);
    if (target) openTool(target);
    else history.replaceState(null, '', '/');
    return true;
  }

  function openToolById(id) {
    const tool = allTools().find(t => t.id === id);
    if (tool && !tool.soon) openTool(tool);
    else if (!tool) _handleRetired(t => t.id === id);
  }

  function openToolBySlug(slug) {
    const tool = allTools().find(t => t.slug === slug);
    if (tool && !tool.soon) openTool(tool);
    if (tool) return true;
    return _handleRetired(t => t.slug === slug);
  }

  return { iconHtml, filter, filterCat, renderTabs, renderGrid, allTools, openTool, openToolById, openToolBySlug, _onToolModalClosed };
})();

/* ═══════════════════════════════════════════════
   TOOL UI BUILDER
═══════════════════════════════════════════════ */
const ToolUI = (() => {
  // nombre del selector para lectores de pantalla (si no, se anuncia "Choose File"):
  // "Arrastrá un PDF acá" → "Elegí un PDF"
  const _pickLabel = l => String(l || 'Elegí un archivo').replace(/^Arrastrá /, 'Elegí ').replace(/ acá$/, '');
  function dropZone(id, accept, onchange, label, multiple=false) {
    const icons = {'image/jpeg,image/png,image/webp':'🖼️','video/*':'🎬','audio/*':'🎵','application/pdf':'📄','image/*':'🖼️'};
    const icon = icons[accept] || '📁';
    const multAttr = multiple ? 'multiple' : '';
    return `<div class="file-drop" id="${id}-drop">
      <input type="file" id="${id}" accept="${accept}" onchange="${onchange};ToolFn._dropName('${id}')" ${multAttr} aria-label="${escHtml(_pickLabel(label))}">
      <div class="file-drop__icon">${icon}</div>
      <div class="file-drop__title">${label}</div>
      <div class="file-drop__sub">o hacé click para elegir</div>
      <div class="file-drop__name" id="${id}-name"></div>
    </div>`;
  }
  const infoBox = html => `<div class="info-box">${html}</div>`;
  // forId vincula el label a su campo (lectores de pantalla + click en el texto enfoca el campo)
  const label   = (txt, forId = '') => forId ? `<label for="${forId}">${txt}</label>` : `<label>${txt}</label>`;
  const sel     = (id, opts, attrs='') => `<select id="${id}" ${attrs}>${opts.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select>`;
  const ta      = (id, ph, h='') => `<textarea id="${id}" placeholder="${ph}" ${h}></textarea>`;
  // el skeleton tiene la forma de la caja de resultado que va a aparecer (mismo
  // borde, padding y alto: una línea de estado y el botón de descarga), así al
  // terminar no salta el layout. El texto de arriba dice qué está pasando.
  const loader  = (id, txt) => `<div class="loader" id="${id}" role="status" aria-live="polite">
      <span class="loader__txt">${txt}</span>
      <div class="result-area tt-skel-box" aria-hidden="true">
        <div class="tt-skel-line tt-skel-line--lg"></div>
        <div class="tt-skel-line tt-skel-line--sm"></div>
        <div class="tt-skel-btn"></div>
      </div>
    </div>`;
  const result  = id => `<div class="result-area" id="${id}" style="display:none" role="status" aria-live="polite"></div>`;
  const copyRow = id => `<div id="${id}-copy" style="display:none;margin-top:.5rem"></div>`;

  // ── "coming soon" badge style injected once ──
  const SOON_CSS = `
    .card--soon { opacity:.7; }
    .card__soon-badge {
      position:absolute; top:.5rem; left:.6rem;
      font-size:.58rem; font-family:var(--mono); padding:2px 7px;
      border-radius:4px; background:var(--accent2); color:#000; font-weight:700; letter-spacing:.5px;
    }
    body.light .card__soon-badge { color:#fff; }
    .soon-screen {
      text-align:center; padding:2rem 1rem;
    }
    .soon-screen .soon-icon { font-size:3rem; margin-bottom:.8rem; }
    .soon-screen h3 { font-family:var(--mono); font-size:1.1rem; color:var(--accent2); margin-bottom:.5rem; }
    .soon-screen p { font-size:.82rem; color:var(--fg3); line-height:1.6; }
  `;
  if (!document.getElementById('tt-extra-css')) {
    const st = document.createElement('style');
    st.id = 'tt-extra-css';
    st.textContent = SOON_CSS;
    document.head.appendChild(st);
  }

  const BUILDERS = {

    /* ── IMG COMPRESS ── */
    'img-compress': () =>
      infoBox('Soporta <b>JPG, PNG, WEBP</b>. Preview en vivo antes/después. Todo en tu navegador. El resultado es JPG: si tu PNG tiene transparencia, se rellena con fondo blanco. Subí <b>varias a la vez</b> para comprimirlas todas juntas y bajarlas en un .zip.') +
      label('Imagen (o varias)') +
      `${dropZone('ic-file','image/jpeg,image/png,image/webp','ToolFn.previewImg()','Arrastrá una o más imágenes acá',true)}` +
      label('Calidad: <span id="ic-ql">75</span>%') +
      `<input type="range" min="5" max="99" value="75" id="ic-q" oninput="ToolFn.onQualityChange()" style="width:100%;margin:.25rem 0 .1rem" aria-label="Calidad de la imagen comprimida">` +
      `<div id="ic-reduction" style="font-size:.75rem;color:var(--fg3);font-family:var(--mono);min-height:1.2rem;margin:.3rem 0"></div>` +
      label('Tamaño objetivo (opcional, una sola imagen)', 'ic-target-kb') +
      `<div style="display:flex;gap:.5rem;align-items:center">
        <input type="number" id="ic-target-kb" placeholder="ej: 200" min="0" step="1" oninput="ToolFn.icApplyTarget()" style="flex:1">
        <span style="color:var(--fg3);font-family:var(--mono);font-size:.75rem">KB</span>
      </div>` +
      `<p id="ic-target-note" style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);margin:.25rem 0 0">Buscamos automáticamente la calidad que más se acerque a ese tamaño.</p>` +
      `<div class="btn-row"><button class="btn" id="ic-go-btn" onclick="ToolFn.compressImg()">⬇️ Comprimir y descargar</button></div>` +
      loader('ic-batch-loader','⏳ comprimiendo imágenes...') +
      result('ic-result') +
      `<div id="ic-previews" style="display:none;margin:.8rem 0">
        <div style="display:flex;justify-content:space-between;padding:0 .1rem .35rem;font-family:var(--mono);font-size:.68rem;color:var(--fg3)">
          <span id="ic-before-size"></span>
          <span id="ic-reduction-badge" style="color:var(--accent)"></span>
          <span id="ic-after-size"></span>
        </div>
        <div class="compare" id="ic-compare">
          <img id="ic-before" alt="original">
          <div class="compare__after"><img id="ic-after" alt="comprimida"></div>
          <div class="compare__handle"></div>
          <span class="compare__label compare__label--before">antes</span>
          <span class="compare__label compare__label--after">después</span>
        </div>
        <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-align:center;margin-top:.35rem">arrastrá para comparar</p>
      </div>` +
      `<div id="ic-batch-list" style="display:none;grid-template-columns:repeat(auto-fill,minmax(70px,1fr));gap:.5rem;margin:.6rem 0"></div>`,

    /* ── IMG CONVERT ── */
    'img-convert': () =>
      infoBox('Convertí entre <b>JPG, PNG y WEBP</b>. Podés subir varias imágenes a la vez.') +
      label('Imágenes (múltiples)') +
      `${dropZone('cv-file','image/jpeg,image/png,image/webp','ToolFn.previewConvertFiles()','Arrastrá imágenes acá',true)}` +
      `<div id="cv-previews" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(80px,1fr));gap:.5rem;margin:.6rem 0"></div>` +
      label('Convertir a', 'cv-fmt') +
      sel('cv-fmt', [['image/jpeg','JPG'],['image/png','PNG'],['image/webp','WEBP']]) +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.convertImg()">Convertir todo</button></div>` +
      `<div id="cv-result" style="margin-top:.7rem"></div>`,

    /* ── IMG PDF ── */
    'img-pdf': () =>
      infoBox('Subí <b>una o más imágenes</b>. Cada una ocupa una página en el PDF. El orden es el que subiste.') +
      label('Imágenes') +
      `${dropZone('ipdf-file','image/*','ToolFn.previewPdfFiles()','Arrastrá imágenes acá',true)}` +
      `<div id="ipdf-previews" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(80px,1fr));gap:.5rem;margin:.6rem 0"></div>` +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.imgToPdf()">📄 Generar PDF</button></div>` +
      loader('ipdf-loader','⏳ generando PDF...') +
      `<div id="ipdf-result" style="margin-top:.7rem"></div>`,

    /* ── VID COMPRESS ── */
    'vid-compress': () =>
      infoBox('Comprimí tu video a <b>MP4</b> conservando el audio. Se procesa 100% en tu navegador con un motor de compresión real (ffmpeg) compilado a WebAssembly — tu video nunca se sube a ningún servidor. La primera vez descarga el motor (~30&nbsp;MB, una sola vez; el navegador lo cachea después). Mejor con videos de hasta un par de cientos de MB: archivos muy grandes pueden agotar la memoria del navegador y trabar la pestaña.') +
      label('Video') +
      `${dropZone('vc-file','video/*','ToolFn.previewVideo()','Arrastrá un video acá')}` +
      `<div id="vc-video-preview" style="margin:.5rem 0;display:none">
        <video id="vc-orig-video" controls muted style="width:100%;border-radius:8px;border:1.5px solid var(--border);max-height:160px"></video>
        <p id="vc-orig-info" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-top:.3rem"></p>
        <p id="vc-size-warning" style="display:none;font-size:.68rem;color:var(--accent2);font-family:var(--mono);margin-top:.3rem">⚠️ Archivo grande: puede tardar bastante y usar mucha memoria. Si el navegador se traba, probá con un video más corto o una escala menor.</p>
      </div>` +
      `<div style="display:grid;grid-template-columns:1fr 1fr;gap:.6rem">
        <div><label style="margin-top:0" for="vc-scale">Escala</label>${sel('vc-scale',[['1','100% (original)'],['0.75','75%'],['0.5','50%'],['0.25','25%']],'onchange="ToolFn.vcUpdateEstimate()"')}</div>
        <div><label style="margin-top:0" for="vc-quality">Calidad</label>${sel('vc-quality',[['23','Alta calidad'],['28','Media'],['32','Baja'],['36','Muy baja']],'onchange="ToolFn.vcQualityChanged()"')}</div>
      </div>` +
      `<div id="vc-estimate" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.4rem 0;min-height:1.2rem" role="status" aria-live="polite"></div>` +
      label('Tamaño objetivo (opcional)', 'vc-target-mb') +
      `<div style="display:flex;gap:.5rem;align-items:center">
        <input type="number" id="vc-target-mb" placeholder="ej: 10" min="0" step="0.1" oninput="ToolFn.vcApplyTarget()" style="flex:1" aria-describedby="vc-target-note">
        <span style="color:var(--fg3);font-family:var(--mono);font-size:.75rem">MB</span>
      </div>` +
      `<p id="vc-target-note" style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);margin:.25rem 0 0">Si lo completás, calculamos el bitrate necesario para acercarnos a ese tamaño (aproximado: el resultado real depende del contenido del video) y se descarta la calidad elegida arriba.</p>` +
      `<div class="btn-row"><button class="btn" id="vc-btn" onclick="ToolFn.compressVid()" style="flex:1;min-height:44px;font-size:.9rem">🎬 Comprimir a MP4</button></div>` +
      `<div id="vc-progress-wrap" style="display:none;margin-top:.7rem" role="status" aria-live="polite">
        <div style="display:flex;justify-content:space-between;font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.3rem">
          <span id="vc-progress-label">Preparando...</span>
          <span id="vc-progress-pct">0%</span>
        </div>
        <div style="background:var(--bg3);border-radius:30px;height:6px;overflow:hidden">
          <div id="vc-progress-bar" style="height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:30px;transition:width .3s;width:0%"></div>
        </div>
      </div>` +
      loader('vc-loader','⏳ cargando motor de compresión...') +
      `<div id="vc-result" style="margin-top:.7rem" role="status" aria-live="polite"></div>`,

    /* ── AUD COMPRESS ── */
    'aud-compress': () =>
      infoBox('Soporta <b>MP3, WAV, OGG, M4A</b>. Se guarda como <b>MP3</b>, que pesa mucho menos y se escucha en cualquier lado. Todo en tu navegador, nada se sube.') +
      label('Archivo de audio') +
      `${dropZone('ac-file','audio/*','ToolFn.previewAudio()','Arrastrá un archivo de audio acá')}` +
      `<div id="ac-audio-preview" style="margin:.5rem 0;display:none">
        <audio id="ac-orig-audio" controls style="width:100%;margin-bottom:.3rem"></audio>
        <p id="ac-orig-info" class="pc-hint"></p>
      </div>` +
      `<p class="pc-label" id="ac-level-label">Calidad</p>
      <div class="seg-tabs" role="radiogroup" aria-labelledby="ac-level-label">
        <button type="button" class="seg-tab" role="radio" aria-checked="false" id="ac-lvl-voice" onclick="ToolFn.acSetLevel('voice')">Liviano</button>
        <button type="button" class="seg-tab active" role="radio" aria-checked="true" id="ac-lvl-normal" onclick="ToolFn.acSetLevel('normal')">Recomendado</button>
        <button type="button" class="seg-tab" role="radio" aria-checked="false" id="ac-lvl-high" onclick="ToolFn.acSetLevel('high')">Alta</button>
      </div>` +
      `<p id="ac-estimate" class="pc-hint" aria-live="polite"></p>` +
      `<div class="btn-row"><button class="btn btn--touch" id="ac-btn" onclick="ToolFn.compressAudio()">🎵 Comprimir audio</button></div>` +
      loader('ac-loader','⏳ procesando audio...') +
      `<div id="ac-result" style="margin-top:.7rem" role="status" aria-live="polite"></div>`,

    /* ── PDF TEXT ── */
    'pdf-text': () =>
      infoBox('Funciona con PDFs que tienen <b>texto seleccionable</b>. Los PDFs escaneados (imágenes) no son compatibles.') +
      label('Archivo PDF') +
      `${dropZone('pdf-file','application/pdf','','Arrastrá un PDF acá')}` +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.pdfToText()">📄 Extraer texto</button></div>` +
      loader('pdf-loader','⏳ procesando PDF...') +
      `<div class="result-area" id="pdf-result" style="display:none;max-height:260px;overflow-y:auto"></div>` +
      `<p class="sr-only" id="pdf-status" role="status" aria-live="polite"></p>` +
      copyRow('pdf-result'),

    /* ── IMG RESIZE ── */
    'img-resize': () =>
      infoBox('Redimensioná tu imagen. Presets, píxeles o porcentaje. Preview en vivo. 100% local.') +
      `<div class="file-drop" id="ir-drop">
        <input type="file" id="ir-file" accept="image/*" onchange="ToolFn.irLoad()" aria-label="Elegí una imagen para redimensionar">
        <div class="file-drop__icon">📐</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click · JPG, PNG, WEBP, GIF</div>
        <div class="file-drop__name" id="ir-name"></div>
      </div>` +
      `<div id="ir-info" style="display:none">
        <p id="ir-orig-info" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.5rem 0 .3rem"></p>

        <div style="display:flex;gap:.3rem;margin-bottom:.6rem">
          <button class="btn btn--sec ir-mode-btn" id="ir-mode-px" onclick="ToolFn.irSetMode('px')" style="font-size:.72rem;padding:.3rem .7rem;opacity:1">px</button>
          <button class="btn btn--sec ir-mode-btn" id="ir-mode-pct" onclick="ToolFn.irSetMode('pct')" style="font-size:.72rem;padding:.3rem .7rem;opacity:.5">%</button>
        </div>

        <div style="display:grid;grid-template-columns:1fr auto 1fr;gap:.5rem;align-items:end;margin-bottom:.4rem">
          <div><label style="margin-top:0" id="ir-lbl-w" for="ir-w">Ancho (px)</label><input type="number" id="ir-w" oninput="ToolFn.irSyncAR('w')" placeholder="1920" style="text-align:center"></div>
          <div style="padding-bottom:.6rem;color:var(--fg3);font-family:var(--mono);font-size:.9rem">×</div>
          <div><label style="margin-top:0" id="ir-lbl-h" for="ir-h">Alto (px)</label><input type="number" id="ir-h" oninput="ToolFn.irSyncAR('h')" placeholder="1080" style="text-align:center"></div>
        </div>

        <label style="display:flex;align-items:center;gap:.5rem;font-size:.8rem;cursor:pointer;margin-bottom:.5rem">
          <input type="checkbox" id="ir-ar" checked onchange="ToolFn.irPreviewLive()"> Mantener proporción
        </label>

        <label style="display:flex;align-items:center;gap:.5rem;font-size:.8rem;cursor:pointer;margin-bottom:.3rem">
          <input type="checkbox" id="ir-compress" onchange="ToolFn.irToggleCompress()"> Comprimir (JPEG)
        </label>
        <div id="ir-q-row" style="display:none;margin-bottom:.4rem">
          <label style="margin-top:.3rem" for="ir-q">Calidad: <span id="ir-ql">80</span>%</label>
          <input type="range" min="10" max="99" value="80" id="ir-q" oninput="document.getElementById('ir-ql').textContent=this.value;ToolFn.irPreviewLive()" style="width:100%">
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:.3rem;margin-bottom:.6rem">
          <button class="btn btn--sec" onclick="ToolFn.irPreset(1080,1080)" style="font-size:.7rem;padding:.25rem .5rem">📸 Instagram</button>
          <button class="btn btn--sec" onclick="ToolFn.irPreset(1080,1920)" style="font-size:.7rem;padding:.25rem .5rem">📱 TikTok</button>
          <button class="btn btn--sec" onclick="ToolFn.irPreset(1280,720)" style="font-size:.7rem;padding:.25rem .5rem">▶️ YT Thumb</button>
          <button class="btn btn--sec" onclick="ToolFn.irPreset(512,512)" style="font-size:.7rem;padding:.25rem .5rem">💬 Discord</button>
          <button class="btn btn--sec" onclick="ToolFn.irPreset(1920,1080)" style="font-size:.7rem;padding:.25rem .5rem">🖥️ FHD</button>
          <button class="btn btn--sec" onclick="ToolFn.irPreset(3840,2160)" style="font-size:.7rem;padding:.25rem .5rem">🖥️ 4K</button>
        </div>

        <div class="btn-row" style="margin-bottom:.5rem">
          <button class="btn" onclick="ToolFn.irDownload()">⬇️ Descargar</button>
        </div>

        <div style="border-radius:10px;overflow:hidden;border:1.5px solid var(--border);background:var(--bg3)">
          <div style="display:flex;justify-content:space-between;align-items:center;padding:.4rem .7rem;border-bottom:1px solid var(--border)">
            <span style="font-size:.7rem;font-family:var(--mono);color:var(--fg3)">PREVIEW EN VIVO</span>
            <span id="ir-preview-info" style="font-size:.7rem;font-family:var(--mono);color:var(--accent)"></span>
          </div>
          <canvas id="ir-canvas" style="width:100%;display:block;max-height:340px;object-fit:contain"></canvas>
        </div>
      </div>`,

    /* ── META REMOVE ── */
    'meta-remove': () =>
      infoBox('Cada foto que sacás con el celular guarda datos ocultos además de la imagen: en qué <b>ubicación GPS</b> exacta la sacaste, la <b>marca y modelo</b> de tu cámara o teléfono, y la <b>fecha y hora</b> exacta. Si subís esa foto tal cual a redes sociales, Marketplace o un anuncio, cualquiera puede extraer esos datos y saber dónde vivís o dónde estabas. Esta herramienta te la limpia antes de compartirla — 100% local, la imagen nunca sale de tu navegador.') +
      `<div class="file-drop" id="mr-drop">
        <input type="file" id="mr-file" accept="image/jpeg,image/png,image/webp" onchange="ToolFn.mrLoad()" aria-label="Elegí una imagen para quitar manchas">
        <div class="file-drop__icon">🚫</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir · JPG, PNG, WEBP</div>
        <div class="file-drop__name" id="mr-name"></div>
      </div>` +
      `<div id="mr-info" style="display:none">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin:.6rem 0">
          <div style="background:var(--bg3);border-radius:8px;padding:.6rem;font-family:var(--mono);font-size:.72rem">
            <div style="color:var(--fg3);margin-bottom:.3rem">ORIGINAL</div>
            <div id="mr-orig-size" style="color:var(--fg2)"></div>
            <div id="mr-orig-meta" style="color:var(--accent2);margin-top:.2rem"></div>
          </div>
          <div style="background:var(--bg3);border-radius:8px;padding:.6rem;font-family:var(--mono);font-size:.72rem">
            <div style="color:var(--fg3);margin-bottom:.3rem">LIMPIA</div>
            <div id="mr-clean-size" style="color:var(--fg2)">—</div>
            <div id="mr-clean-meta" style="color:var(--accent);margin-top:.2rem">Sin metadatos</div>
          </div>
        </div>
        <div id="mr-preview" style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin:.4rem 0">
          <div>
            <p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.3rem">ORIGINAL</p>
            <img id="mr-before" style="width:100%;border-radius:8px;border:1.5px solid var(--border)" alt="original">
          </div>
          <div>
            <p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.3rem">SIN METADATA</p>
            <img id="mr-after" style="width:100%;border-radius:8px;border:1.5px solid var(--accent);opacity:.5" alt="limpia">
          </div>
        </div>
        <div class="btn-row"><button class="btn" onclick="ToolFn.mrProcess()">🚫 Borrar metadatos y descargar</button></div>
        <div id="mr-result" style="margin-top:.5rem"></div>
      </div>`,

    /* ── FAVICON GEN ── */
    'favicon-gen': () =>
      infoBox('Convertí cualquier imagen a favicon. Se genera un <b>.ico</b> con múltiples tamaños (16, 32, 48px) listo para usar en tu web.') +
      `<div class="file-drop" id="fv-drop">
        <input type="file" id="fv-file" accept="image/*" onchange="ToolFn.fvLoad()" aria-label="Elegí una imagen para generar el favicon">
        <div class="file-drop__icon">🌐</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir · PNG recomendado</div>
        <div class="file-drop__name" id="fv-name"></div>
      </div>` +
      `<div id="fv-info" style="display:none">
        <div class="fv-preview-row">
          <div class="fv-thumb fv-thumb--px">
            <canvas id="fv-p16" width="16" height="16" style="width:32px;height:32px"></canvas>
            <p>16px</p>
          </div>
          <div class="fv-thumb fv-thumb--px">
            <canvas id="fv-p32" width="32" height="32" style="width:48px;height:48px"></canvas>
            <p>32px</p>
          </div>
          <div class="fv-thumb fv-thumb--px">
            <canvas id="fv-p48" width="48" height="48" style="width:64px;height:64px"></canvas>
            <p>48px</p>
          </div>
          <div class="fv-thumb">
            <canvas id="fv-p192" width="192" height="192" style="width:80px;height:80px"></canvas>
            <p>192px</p>
          </div>
        </div>
        <div class="btn-row" style="flex-wrap:wrap;gap:.4rem">
          <button class="btn" onclick="ToolFn.fvDownloadIco()">⬇️ Descargar .ico</button>
          <button class="btn btn--sec" onclick="ToolFn.fvDownloadPng(192)">PNG 192px</button>
          <button class="btn btn--sec" onclick="ToolFn.fvDownloadPng(32)">PNG 32px</button>
          ${'share' in navigator ? `<button class="btn btn--sec" onclick="ToolFn.fvShare(192)">📤 Compartir</button>` : ''}
        </div>
        <div id="fv-tip" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-top:.6rem;line-height:1.5">
          💡 Poné el .ico en la raíz de tu proyecto y agregá en el &lt;head&gt;:<br>
          <code style="font-size:.7rem">&lt;link rel="icon" href="favicon.ico"&gt;</code>
        </div>
      </div>`,

    /* ── PDF MERGE ── */
    'pdf-merge': () =>
      infoBox('Combiná varios PDFs en uno solo. Arrastrá las tarjetas para reordenar. 100% local con <b>PDF-lib</b>.') +
      `<div class="file-drop">
        <input type="file" id="pm-files" accept="application/pdf" multiple onchange="ToolFn.pmLoad()" aria-label="Elegí los PDFs para unir">
        <div class="file-drop__icon">🔗</div>
        <div class="file-drop__title">Arrastrá los PDFs acá</div>
        <div class="file-drop__sub">o hacé click · varios archivos a la vez</div>
      </div>` +
      `<div id="pm-total" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.4rem 0;min-height:1.1rem"></div>` +
      `<div id="pm-list" style="margin:.6rem 0"></div>` +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.pmMerge()">🔗 Combinar PDFs</button></div>` +
      loader('pm-loader','⏳ combinando PDFs...') +
      result('pm-result'),

    /* ── PDF SPLIT ── */
    'pdf-split': () => {
      const loaderHtml = loader('ps-loader','⏳ dividiendo PDF...');
      const resultHtml = result('ps-result');
      return `<div id="ps-upload-screen">` +
        infoBox('Dividí un PDF en páginas individuales o por rango. Hacé click en las miniaturas para seleccionar.') +
        `<div class="file-drop">
          <input type="file" id="ps-file" accept="application/pdf" onchange="ToolFn.psLoad()" aria-label="Elegí un PDF para dividir">
          <div class="file-drop__icon">✂️</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="ps-name"></div>
        </div>
        </div>
        <div id="ps-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="ps-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="ps-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.psReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="ps-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <div id="ps-thumbs"></div>
            </div>
            <div class="pr-panel">
              <label>Modo</label>
              <div class="pr-scope-group">
                <button class="pr-scope-btn active" id="ps-scope-all" onclick="ToolFn.psSetScope('all',this)">Todas</button>
                <button class="pr-scope-btn" id="ps-scope-sel" onclick="ToolFn.psSetScope('sel',this)">Selección</button>
                <button class="pr-scope-btn" id="ps-scope-range" onclick="ToolFn.psSetScope('range',this)">Rango</button>
              </div>
              <div id="ps-range-row" style="display:none;margin-top:.5rem">
                <label for="ps-range">Páginas (ej: 1-3, 5, 7-9)</label>
                <input type="text" id="ps-range" placeholder="1-3, 5, 7-9" oninput="ToolFn.psHighlightRange()">
              </div>
              <div id="ps-sel-hint" style="display:none;font-size:.7rem;color:var(--fg3);font-family:var(--mono);margin-top:.4rem">✦ Hacé click en las miniaturas para seleccionar</div>
              <div style="margin-top:.9rem;padding:.6rem;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
                <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.35rem">Selección</p>
                <div id="ps-sel-info" style="font-size:.75rem;color:var(--accent);font-family:var(--mono)">todas las páginas</div>
              </div>
              <div class="btn-row" style="margin-top:.9rem">
                <button class="btn" onclick="ToolFn.psSplit()">✂️ Dividir PDF</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF COMPRESS ── */
    'pdf-compress': () => {
      const loaderHtml = loader('pc-loader','⏳ comprimiendo PDF...');
      const resultHtml = result('pc-result');
      return `<div id="pc-upload-screen">` +
        infoBox('Achicá el peso de tu PDF: se vuelven a guardar más livianas las fotos e imágenes que tiene adentro, y el texto sigue siendo texto (se puede copiar y buscar). 100% en tu navegador.') +
        `<div class="file-drop">
          <input type="file" id="pc-file" accept="application/pdf" onchange="ToolFn.pcLoad()" aria-label="Elegí un PDF para comprimir">
          <div class="file-drop__icon">🗜️</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pc-name"></div>
        </div>
        </div>
        <div id="pc-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pc-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pc-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.pcReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pc-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <div id="pc-thumbs"></div>
            </div>
            <div class="pr-panel">
              <div class="pc-sizes">
                <span>Tamaño original</span>
                <span id="pc-orig-size" class="pc-sizes__val">—</span>
              </div>
              <p class="pc-label" id="pc-level-label">¿Cuánto querés achicarlo?</p>
              <div class="seg-tabs" role="radiogroup" aria-labelledby="pc-level-label">
                <button type="button" class="seg-tab" role="radio" aria-checked="false" id="pc-lvl-light" onclick="ToolFn.pcSetLevel('light')">Poco</button>
                <button type="button" class="seg-tab active" role="radio" aria-checked="true" id="pc-lvl-medium" onclick="ToolFn.pcSetLevel('medium')">Recomendado</button>
                <button type="button" class="seg-tab" role="radio" aria-checked="false" id="pc-lvl-strong" onclick="ToolFn.pcSetLevel('strong')">Mucho</button>
              </div>
              <p class="pc-hint" id="pc-level-hint" aria-live="polite"></p>
              <label class="pc-check">
                <input type="checkbox" id="pc-aggressive" onchange="ToolFn.pcSetLevel()"> Convertir cada página en imagen
              </label>
              <p class="pc-hint">Solo para PDFs escaneados que casi no bajan: logra más, pero el texto deja de poder copiarse o buscarse.</p>
              <div class="btn-row">
                <button class="btn btn--touch" id="pc-btn" onclick="ToolFn.pcCompress()">🗜️ Comprimir PDF</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF TO JPG ── */
    'pdf-to-jpg': () => {
      const loaderHtml = loader('pj-loader','⏳ convirtiendo páginas...');
      return `<div id="pj-upload-screen">` +
        infoBox('Exportá cada página como JPG. Preview en vivo al cambiar calidad. Descargá individual o todo en ZIP.') +
        `<div class="file-drop">
          <input type="file" id="pj-file" accept="application/pdf" onchange="ToolFn.pjLoad()" aria-label="Elegí un PDF para convertir a imágenes">
          <div class="file-drop__icon">🖼️</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pj-name"></div>
        </div>
        </div>
        <div id="pj-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pj-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pj-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.pjReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pj-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <div id="pj-thumbs"></div>
            </div>
            <div class="pr-panel">
              <label for="pj-scale">Resolución: <span id="pj-scale-lbl" style="color:var(--accent);font-family:var(--mono)">Alta (2x)</span></label>
              <input type="range" min="1" max="3" step="0.5" value="2" id="pj-scale" oninput="ToolFn.pjUpdateScaleLabel()" style="width:100%;margin:.25rem 0 .4rem;accent-color:var(--accent)">
              <label style="margin-top:.5rem" for="pj-quality">Calidad JPG: <span id="pj-ql" style="color:var(--accent);font-family:var(--mono)">92</span>%</label>
              <input type="range" min="50" max="99" value="92" id="pj-quality" oninput="ToolFn.pjUpdateQLLabel()" style="width:100%;margin:.25rem 0 .8rem;accent-color:var(--accent)">
              <div class="btn-row" style="flex-wrap:wrap">
                <button class="btn" onclick="ToolFn.pjConvert(false)">🖼️ Convertir y descargar todo</button>
                <button class="btn btn--sec" onclick="ToolFn.pjConvert(true)" id="pj-zip-btn">📦 Descargar ZIP</button>
              </div>
              ${loaderHtml}
              <div id="pj-progress" style="font-size:.72rem;color:var(--accent);font-family:var(--mono);margin:.3rem 0;min-height:1rem"></div>
              <div id="pj-previews" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:.5rem;margin-top:.6rem"></div>
            </div>
          </div>
        </div>`;
    },

    /* ── PDF UNLOCK ── */
    'pdf-unlock': () => {
      const loaderHtml = loader('pu-loader','⏳ desbloqueando PDF...');
      const resultHtml = result('pu-result');
      return `<div id="pu-upload-screen">` +
        infoBox('Eliminá restricciones de copia, impresión y edición. <b>No funciona con contraseña de apertura.</b>') +
        `<div class="file-drop">
          <input type="file" id="pu-file" accept="application/pdf" onchange="ToolFn.puLoad()" aria-label="Elegí un PDF para desbloquear">
          <div class="file-drop__icon">🔓</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pu-name"></div>
        </div>
        </div>
        <div id="pu-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pu-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pu-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.puReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pu-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <div id="pu-thumbs"></div>
            </div>
            <div class="pr-panel">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Restricciones detectadas</p>
              <div id="pu-restrictions" style="background:var(--bg3);border-radius:8px;padding:.6rem;font-family:var(--mono);font-size:.72rem;margin-bottom:.8rem">
                <div id="pu-r-print" style="display:flex;justify-content:space-between;margin-bottom:.3rem">
                  <span style="color:var(--fg3)">🖨️ Impresión</span><span id="pu-r-print-val" style="color:var(--fg2)">—</span>
                </div>
                <div id="pu-r-copy" style="display:flex;justify-content:space-between;margin-bottom:.3rem">
                  <span style="color:var(--fg3)">📋 Copia de texto</span><span id="pu-r-copy-val" style="color:var(--fg2)">—</span>
                </div>
                <div id="pu-r-edit" style="display:flex;justify-content:space-between">
                  <span style="color:var(--fg3)">✏️ Edición</span><span id="pu-r-edit-val" style="color:var(--fg2)">—</span>
                </div>
              </div>
              <p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.7rem">Tamaño: <span id="pu-orig-size">—</span></p>
              <div class="btn-row">
                <button class="btn" onclick="ToolFn.puUnlock()">🔓 Desbloquear y descargar</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF ROTATE ── */
    'pdf-rotate': () => {
      const loaderHtml = loader('pr-loader','⏳ rotando PDF...');
      const resultHtml = result('pr-result');
      return `<div id="pr-upload-screen">` +
        infoBox('Rotá páginas de tu PDF. Preview en vivo antes de descargar.') +
        `<div class="file-drop">
          <input type="file" id="pr-file" accept="application/pdf" onchange="ToolFn.prLoad()" aria-label="Elegí un PDF para rotar">
          <div class="file-drop__icon">🔄</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pr-name"></div>
        </div>
        </div>
        <div id="pr-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pr-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pr-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.prReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pr-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <div id="pr-thumbs"></div>
            </div>
            <div class="pr-panel">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.7rem">Opciones de rotación</p>

              <label>Modo</label>
              <div class="pr-deg-group" style="margin-bottom:.6rem">
                <button class="pr-mode-btn active" onclick="ToolFn.prSetMode('rotate',this)">🔄 Rotar</button>
                <button class="pr-mode-btn" onclick="ToolFn.prSetMode('mirror-h',this)">↔ Espejo H</button>
                <button class="pr-mode-btn" onclick="ToolFn.prSetMode('mirror-v',this)">↕ Espejo V</button>
              </div>

              <div id="pr-rotate-opts">
                <label for="pr-deg-slider">Ángulo: <span id="pr-deg-label" style="color:var(--accent);font-family:var(--mono)">90°</span></label>
                <input type="range" id="pr-deg-slider" min="0" max="359" value="90" step="1"
                  oninput="ToolFn.prOnSlider(this.value)"
                  style="width:100%;margin:.3rem 0 .2rem;accent-color:var(--accent)">
                <div class="pr-deg-group" style="margin-top:.35rem">
                  <button class="pr-deg-btn active" onclick="ToolFn.prSnapDeg(90)">90°</button>
                  <button class="pr-deg-btn" onclick="ToolFn.prSnapDeg(180)">180°</button>
                  <button class="pr-deg-btn" onclick="ToolFn.prSnapDeg(270)">270°</button>
                </div>
              </div>

              <label style="margin-top:.9rem">Páginas</label>
              <div class="pr-scope-group">
                <button class="pr-scope-btn active" onclick="ToolFn.prSetScope('all',this)">Todas</button>
                <button class="pr-scope-btn" onclick="ToolFn.prSetScope('sel',this)">Selección</button>
                <button class="pr-scope-btn" onclick="ToolFn.prSetScope('range',this)">Rango</button>
              </div>
              <div id="pr-range-row" style="display:none;margin-top:.5rem">
                <input type="text" id="pr-range" placeholder="ej: 1, 3, 5-7" oninput="ToolFn.prUpdatePreview()" aria-label="Páginas a rotar">
              </div>
              <div id="pr-sel-hint" style="display:none;font-size:.7rem;color:var(--fg3);font-family:var(--mono);margin-top:.4rem">✦ Hacé click en las miniaturas para seleccionar</div>
              <div style="margin-top:.9rem;padding:.6rem;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
                <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.35rem">Preview</p>
                <div id="pr-preview-wrap" style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;min-height:60px">
                  <span style="font-size:.72rem;color:var(--fg3);font-family:var(--mono)">seleccioná páginas para previsualizar</span>
                </div>
              </div>
              <div class="btn-row" style="margin-top:.9rem">
                <button class="btn" onclick="ToolFn.prRotate()">🔄 Rotar y descargar</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF DELETE PAGES ── */
    'pdf-delete-p': () => {
      const loaderHtml = loader('pd-loader','⏳ eliminando páginas...');
      const resultHtml = result('pd-result');
      return `<div id="pd-upload-screen">` +
        infoBox('Hacé click en las miniaturas para seleccionar las páginas a eliminar. Preview de lo que queda.') +
        `<div class="file-drop">
          <input type="file" id="pd-file" accept="application/pdf" onchange="ToolFn.pdLoad()" aria-label="Elegí un PDF para borrar páginas">
          <div class="file-drop__icon">🗑️</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pd-name"></div>
        </div>
        </div>
        <div id="pd-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pd-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pd-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.pdReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pd-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <p style="font-size:.65rem;color:var(--accent2);font-family:var(--mono);margin-bottom:.4rem">Click = marcar para borrar</p>
              <div id="pd-thumbs"></div>
            </div>
            <div class="pr-panel">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas marcadas para borrar</p>
              <div id="pd-sel-info" style="font-size:.75rem;color:var(--accent2);font-family:var(--mono);margin-bottom:.6rem;min-height:1.2rem">ninguna</div>
              <div style="margin-bottom:.7rem;padding:.6rem;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
                <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.35rem">Quedará</p>
                <div id="pd-keep-info" style="font-size:.75rem;color:var(--accent);font-family:var(--mono)">—</div>
              </div>
              <div class="btn-row">
                <button class="btn" onclick="ToolFn.pdDelete()">🗑️ Borrar páginas y descargar</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF OCR ── */
    'pdf-ocr': () =>
      infoBox('Extraé texto de imágenes o PDFs escaneados con <b>Tesseract.js</b>. Para PDFs: elegí qué páginas escanear.') +
      `<div class="file-drop">
        <input type="file" id="po-file" accept="image/*,application/pdf" onchange="ToolFn.poLoad()" aria-label="Elegí una imagen o PDF para leer el texto">
        <div class="file-drop__icon">🔍</div>
        <div class="file-drop__title">Arrastrá una imagen o PDF acá</div>
        <div class="file-drop__sub">o hacé click · JPG, PNG, PDF</div>
        <div class="file-drop__name" id="po-name"></div>
      </div>` +
      `<div id="po-info" style="display:none">
        <label>Idioma del texto en la imagen</label>` +
      sel('po-lang',[['spa','Español'],['eng','Inglés'],['por','Portugués'],['fra','Francés'],['deu','Alemán']]) +
      `<div id="po-pdf-opts" style="display:none;margin-top:.5rem">
          <label>Páginas a escanear</label>
          <div class="pr-scope-group">
            <button class="pr-scope-btn active" id="po-scope-all" onclick="ToolFn.poSetScope('all',this)">Todas</button>
            <button class="pr-scope-btn" id="po-scope-sel" onclick="ToolFn.poSetScope('sel',this)">Selección</button>
          </div>
          <p id="po-sel-hint" style="display:none;font-size:.7rem;color:var(--fg3);font-family:var(--mono);margin-top:.3rem">✦ Hacé click en las miniaturas para seleccionar</p>
          <div id="po-thumbs" style="display:flex;flex-wrap:wrap;gap:.4rem;margin-top:.5rem"></div>
        </div>
        <div class="btn-row"><button class="btn" onclick="ToolFn.poOCR()">🔍 Extraer texto</button></div>
      </div>` +
      loader('po-loader','⏳ analizando con OCR...') +
      `<div id="po-progress-wrap" style="margin:.4rem 0;display:none">
        <div style="display:flex;justify-content:space-between;font-size:.7rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.2rem">
          <span id="po-progress-label">Procesando...</span>
          <span id="po-progress-pct">0%</span>
        </div>
        <div style="background:var(--bg3);border-radius:30px;height:5px;overflow:hidden">
          <div id="po-progress-bar" style="height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:30px;transition:width .3s;width:0%"></div>
        </div>
      </div>` +
      `<div id="po-progress" style="font-size:.72rem;color:var(--accent);font-family:var(--mono);margin:.3rem 0;min-height:1rem"></div>` +
      `<div class="result-area" id="po-result" style="display:none;max-height:260px;overflow-y:auto"></div>` +
      copyRow('po-result'),

    /* ── BACKGROUND REMOVE (chroma-key local + selección manual) ── */
    'bg-remove': () =>
      infoBox('Quitá el fondo de una imagen — sin IA, sin subir nada a ningún servidor. <b>Por color</b>: hacé click sobre el fondo para elegirlo (ideal con fondos lisos). <b>Por selección</b>: dibujá un rectángulo alrededor de la figura (o auto-detectala) y se borra todo lo que queda afuera.') +
      `<div class="file-drop" id="bg-drop">
        <input type="file" id="bg-file" accept="image/*" onchange="ToolFn.bgLoad()" aria-label="Elegí una imagen para quitar el fondo">
        <div class="file-drop__icon">✂️</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir · ideal con fondo liso</div>
        <div class="file-drop__name" id="bg-name"></div>
      </div>` +
      `<div id="bg-info" style="display:none">
        <label id="bg-mode-label">Modo</label>
        <div class="pr-scope-group" role="group" aria-labelledby="bg-mode-label">
          <button class="pr-mode-btn active" onclick="ToolFn.bgSetMode('color',this)">🎨 Por color</button>
          <button class="pr-mode-btn" onclick="ToolFn.bgSetMode('select',this)">✂️ Por selección</button>
        </div>
        <div class="bg-canvas-wrap" style="margin-top:.6rem">
          <canvas id="bg-canvas"></canvas>
        </div>
        <div id="bg-color-controls">
          <div style="display:flex;align-items:center;gap:.6rem;margin:.6rem 0">
            <span style="font-size:.72rem;color:var(--fg3);font-family:var(--mono)">Color de fondo</span>
            <span id="bg-color-swatch" style="width:22px;height:22px;border-radius:6px;border:1.5px solid var(--border);display:inline-block"></span>
            <span id="bg-color-hex" style="font-family:var(--mono);font-size:.75rem;color:var(--fg2)"></span>
          </div>
          <label for="bg-tol">Tolerancia: <span id="bg-tol-val">40</span></label>
          <input type="range" min="0" max="120" value="40" id="bg-tol" oninput="document.getElementById('bg-tol-val').textContent=this.value;ToolFn.bgApply()" style="width:100%">
          <div class="btn-row">
            <button class="btn btn--sec" onclick="ToolFn.bgAutoDetect()">🎯 Auto-detectar (esquinas)</button>
          </div>
        </div>
        <div id="bg-select-controls" style="display:none">
          <label id="bg-shape-label">Forma de selección</label>
          <div class="pr-scope-group" role="group" aria-labelledby="bg-shape-label">
            <button id="bg-shape-rect-btn" class="pr-scope-btn bg-shape-btn active" onclick="ToolFn.bgSetShape('rect',this)">▭ Rectángulo</button>
            <button id="bg-shape-lasso-btn" class="pr-scope-btn bg-shape-btn" onclick="ToolFn.bgSetShape('lasso',this)">✏️ Dibujar a mano</button>
          </div>
          <p id="bg-sel-hint" aria-live="polite" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.6rem 0">rectángulo: arrastrá para dibujar, adentro para mover, los círculos cambian el tamaño · a mano: arrastrá el contorno de la figura (se ve en vivo cómo queda sin fondo)</p>
          <div class="btn-row">
            <button class="btn btn--sec" onclick="ToolFn.bgAutoDetectFigure()">🎯 Auto-detectar figura</button>
            <button class="btn btn--sec" onclick="ToolFn.bgSelClear()">✕ Limpiar selección</button>
          </div>
        </div>
        <div class="btn-row" style="margin-top:.6rem">
          <button class="btn" onclick="ToolFn.bgDownload()">⬇️ Descargar PNG</button>
        </div>
      </div>`,

    /* ── AI SUMMARIZE ── */
    'ai-summarize': () =>
      infoBox('Resumí cualquier texto con <b>IA</b>. Pegá el texto, elegí el largo del resumen y listo.') +
      label('Texto a resumir') +
      ta('ai-sum-input','Pegá el texto que querés resumir...','style="min-height:140px"') +
      label('Largo del resumen') +
      sel('ai-sum-len',[['corto','Corto (2-3 líneas)'],['medio','Medio (un párrafo)'],['largo','Largo (detallado)']]) +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.aiSummarize()">✂️ Resumir</button></div>` +
      loader('ai-sum-loader','⏳ pensando...') +
      result('ai-sum-result') +
      copyRow('ai-sum-result'),

    /* ── AI CORRECT ── */
    'ai-correct': () =>
      infoBox('Corregí ortografía, gramática y puntuación de cualquier texto con <b>IA</b>.') +
      label('Texto a corregir') +
      ta('ai-cor-input','Pegá el texto que querés corregir...','style="min-height:140px"') +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.aiCorrect()">✏️ Corregir</button></div>` +
      loader('ai-cor-loader','⏳ corrigiendo...') +
      result('ai-cor-result') +
      copyRow('ai-cor-result'),

    /* ── AI TRANSLATE ── */
    'ai-translate': () =>
      infoBox('Traducí cualquier texto a más de 10 idiomas con <b>IA</b>.') +
      label('Texto a traducir') +
      ta('ai-tr-input','Pegá el texto que querés traducir...','style="min-height:120px"') +
      label('Idioma destino') +
      sel('ai-tr-lang', I18n.get().langs.map(l => [l, l])) +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.aiTranslate()">🌐 Traducir</button></div>` +
      loader('ai-tr-loader','⏳ traduciendo...') +
      result('ai-tr-result') +
      copyRow('ai-tr-result'),

    /* ── AI EXPAND ── */
    'ai-expand': () =>
      infoBox('Expandí un texto corto agregando más detalle y desarrollo con <b>IA</b>.') +
      label('Texto a expandir') +
      ta('ai-exp-input','Pegá el texto que querés expandir...','style="min-height:120px"') +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.aiExpand()">📝 Expandir</button></div>` +
      loader('ai-exp-loader','⏳ escribiendo...') +
      result('ai-exp-result') +
      copyRow('ai-exp-result'),

    /* ── COBALT DL ──
       Solo se listan las plataformas que andan de verdad hoy (ver DL_PLATFORMS en
       ToolFn). YouTube va aparte y dicho con palabras: bloquea las descargas que
       pasan por servidores como el de Netlify, y no hay instancia gratis que lo
       evite sin captcha. Si alguien pega un link de YouTube igual, se le explica
       eso en vez de mandarlo al servidor y mostrar un error genérico. */
    'cobalt-dl': () => {
      const chips = ToolFn.dlPlatforms().map(p =>
        `<li class="dl-chip"><span aria-hidden="true">${p.icon}</span> ${escHtml(p.name)}</li>`
      ).join('');

      return infoBox(`Pegá el link de un video, audio o post y elegí el formato. Lo procesa un servicio externo (<a href="https://cobalt.tools" target="_blank" rel="noopener">cobalt</a>) y no guarda tus archivos.`) +
      `<div class="dl-platforms">
        <p class="dl-platforms__title" id="dl-platforms-title">Anda con:</p>
        <ul class="dl-chips" aria-labelledby="dl-platforms-title">${chips}</ul>
        <p class="dl-platforms__no"><span aria-hidden="true">🚫</span> <b>YouTube:</b> por ahora no se puede.</p>
      </div>` +

      `<label for="dl-url">Link del video, audio o post</label>
      <input type="url" id="dl-url" inputmode="url" placeholder="https://www.tiktok.com/@usuario/video/..." oninput="ToolFn.dlValidateUrl()" autocomplete="off" spellcheck="false" aria-describedby="dl-url-hint">
      <p class="dl-hint" id="dl-url-hint" aria-live="polite"></p>` +

      `<div class="dl-opts">
        <div>
          <label for="dl-mode">Qué querés bajar</label>
          <select id="dl-mode" onchange="ToolFn.dlToggleMode()">
            <option value="auto">🎬 Video con audio</option>
            <option value="audio">🎵 Solo audio</option>
            <option value="mute">🔇 Solo video (sin audio)</option>
          </select>
        </div>
        <div id="dl-quality-col">
          <label for="dl-quality">Calidad de video</label>
          <select id="dl-quality">
            <option value="max">Máxima disponible</option>
            <option value="1080" selected>1080p Full HD</option>
            <option value="720">720p HD</option>
            <option value="480">480p</option>
            <option value="360">360p</option>
          </select>
        </div>
        <div id="dl-audio-col" hidden>
          <label for="dl-audiofmt">Formato de audio</label>
          <select id="dl-audiofmt">
            <option value="mp3">MP3 (anda en todos lados)</option>
            <option value="ogg">OGG</option>
            <option value="opus">Opus (pesa menos)</option>
            <option value="wav">WAV (sin pérdida, pesa mucho)</option>
            <option value="best">El mejor disponible</option>
          </select>
        </div>
        <div id="dl-bitrate-col" hidden>
          <label for="dl-bitrate">Calidad de audio</label>
          <select id="dl-bitrate">
            <option value="320">320 kbps (máxima)</option>
            <option value="256">256 kbps</option>
            <option value="128" selected>128 kbps (normal)</option>
            <option value="96">96 kbps (liviano)</option>
            <option value="64">64 kbps (muy liviano)</option>
          </select>
        </div>
      </div>` +

      `<div class="btn-row">
        <button type="button" class="btn dl-btn" id="dl-btn" onclick="ToolFn.cobaltDl()">⬇️ Obtener enlace de descarga</button>
      </div>` +
      // skeleton con la forma del resultado: línea de estado, botón de descarga y nota
      `<div class="dl-wait" id="dl-loader" role="status" aria-live="polite">
        <div class="result-area dl-skel" aria-hidden="true">
          <div class="tt-skel-line tt-skel-line--sm"></div>
          <div class="dl-skel__btn"></div>
          <div class="tt-skel-line" style="width:70%"></div>
        </div>
        <span class="loader__txt">buscando el archivo</span>
      </div>` +
      `<div class="dl-result" id="dl-result" role="status" aria-live="polite"></div>`;
    },

    /* ── QR GEN ── */
    'qr-gen': () =>
      infoBox('Preview en vivo mientras escribís. Personalizá colores y tamaño. Se genera 100% local, sin conexión a ningún servicio externo.') +
      label('Contenido del QR') +
      `<input type="text" id="qr-input" placeholder="https://... o cualquier texto" oninput="ToolFn.liveQR()" aria-label="Contenido del QR">` +
      `<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:.6rem;margin-top:.5rem">` +
      `<div><label style="margin-top:0" for="qr-size">Tamaño</label>${sel('qr-size',[['150','150px'],['250','250px'],['400','400px']])}</div>` +
      `<div><label style="margin-top:0" for="qr-bg">Fondo</label><input type="color" id="qr-bg" value="#ffffff" oninput="ToolFn.liveQR()" style="width:100%;height:36px;padding:2px;border-radius:var(--radius-sm);cursor:pointer;border:1.5px solid var(--border)"></div>` +
      `<div><label style="margin-top:0" for="qr-fg">Color QR</label><input type="color" id="qr-fg" value="#000000" oninput="ToolFn.liveQR()" style="width:100%;height:36px;padding:2px;border-radius:var(--radius-sm);cursor:pointer;border:1.5px solid var(--border)"></div>` +
      `</div>` +
      `<div id="qr-preview-wrap" style="margin:.9rem 0;text-align:center;display:none">
        <canvas id="qr-live" style="border-radius:10px;border:2px solid var(--border);width:180px;height:180px;image-rendering:pixelated" aria-label="QR preview"></canvas>
      </div>` +
      `<div class="btn-row">
        <button class="btn" onclick="ToolFn.downloadQR()">⬇️ Descargar QR</button>
        ${'share' in navigator ? `<button class="btn btn--sec" onclick="ToolFn.shareQR()">📤 Compartir</button>` : ''}
        <button class="btn btn--sec" onclick="UI.copyText(document.getElementById('qr-input').value,this)">Copiar URL</button>
      </div>`,

    /* ── COLOR CONV ── */
    'color-conv': () =>
      infoBox('Convertí un color entre los formatos que usás para diseño web: <b>HEX</b> (el más común en CSS, ej. #ff6ef7), <b>RGB</b> (para trabajar con transparencia vía rgba) y <b>HSL</b> (más intuitivo para ajustar tono/saturación/brillo a mano). Ingresá en cualquier formato y el selector sincroniza el resto automáticamente.') +
      label('Color') +
      `<div style="display:flex;gap:.5rem;align-items:center">
        <input type="text" id="col-input" placeholder="#ff6ef7  /  rgb(255,110,247)  /  hsl(303,100%,71%)" style="flex:1" aria-label="Color en HEX, RGB o HSL">
        <input type="color" id="col-picker" value="#ff6ef7" oninput="document.getElementById('col-input').value=this.value;ToolFn.liveColor()" style="width:44px;height:38px;padding:2px;border-radius:8px;cursor:pointer;border:1.5px solid var(--border)" aria-label="Elegir color">
        ${'EyeDropper' in window ? `<button class="btn btn--sec" onclick="ToolFn.pickScreenColor()" title="Elegir color de la pantalla" aria-label="Elegir color de la pantalla" style="padding:.5rem .6rem">💧</button>` : ''}
      </div>` +
      `<div class="color-preview" id="col-preview" style="background:#ff6ef7"></div>` +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.convertColor()">Convertir</button></div>` +
      result('col-result'),

    /* ── CASE CONV ── */
    'case-conv': () =>
      infoBox('Cambiá el case de cualquier texto con un click: <b>MAYÚSCULAS</b>/<b>minúsculas</b> para normalizar texto pegado de otro lado, <b>Título</b> para nombres y titulares, y <b>aLtErNaDo</b>/<b>Invertido</b> para memes o mensajes con estilo.') +
      label('Texto', 'cc-input') + ta('cc-input','Pegá el texto...') +
      `<div class="btn-row">
        <button class="btn btn--sec" onclick="ToolFn.convertCase(0)">MAYÚSCULAS</button>
        <button class="btn btn--sec" onclick="ToolFn.convertCase(1)">minúsculas</button>
        <button class="btn btn--sec" onclick="ToolFn.convertCase(2)">Título</button>
        <button class="btn btn--sec" onclick="ToolFn.convertCase(3)">aLtErNaDo</button>
        <button class="btn btn--sec" onclick="ToolFn.convertCase(4)">Invertido</button>
      </div>` +
      result('cc-result') + copyRow('cc-result'),

    /* ── WORD COUNT ── */
    'word-count': () =>
      infoBox('Estadísticas en tiempo real mientras escribís o pegás texto: cantidad de palabras y caracteres (útil para respetar límites de un formulario, tweet o resumen), párrafos, y un estimado de <b>tiempo de lectura</b> para calcular cuánto tarda alguien en leer tu texto.') +
      label('Texto', 'wc-input') +
      `<textarea id="wc-input" placeholder="Pegá o escribí el texto..." style="min-height:120px"></textarea>` +
      `<div class="stats-row">
        <div class="stat-chip">Palabras: <b id="wc-w">0</b></div>
        <div class="stat-chip">Caracteres: <b id="wc-c">0</b></div>
        <div class="stat-chip">Sin espacios: <b id="wc-cs">0</b></div>
        <div class="stat-chip">Líneas: <b id="wc-l">0</b></div>
        <div class="stat-chip">Párrafos: <b id="wc-p">0</b></div>
        <div class="stat-chip">Lectura: <b id="wc-r">0s</b></div>
      </div>`,

    /* ── BASE64 ── */
    'base64': () =>
      infoBox('Base64 convierte texto o un archivo en una cadena de caracteres segura para transportar en lugares que no aceptan binarios: incrustar una imagen directo en HTML/CSS (<code>data:image/png;base64,...</code>), pegar un archivo en un JSON, o mandarlo por sistemas que solo aceptan texto plano. Codificá o decodificá texto, o subí un archivo entero.') +
      `<div class="pr-scope-group">
        <button class="pr-scope-btn active" id="b64-mode-text" onclick="ToolFn.b64SetMode('text')">Texto</button>
        <button class="pr-scope-btn" id="b64-mode-file" onclick="ToolFn.b64SetMode('file')">Archivo</button>
      </div>` +
      `<div id="b64-text-panel" style="margin-top:.6rem">` +
        label('Texto') + ta('b64-input','Texto normal o Base64...') +
        `<div class="btn-row">
          <button class="btn" onclick="ToolFn.b64Action('enc')">Codificar → Base64</button>
          <button class="btn btn--sec" onclick="ToolFn.b64Action('dec')">Decodificar ← Base64</button>
        </div>` +
      `</div>` +
      `<div id="b64-file-panel" style="display:none;margin-top:.6rem">
        <div class="file-drop">
          <input type="file" id="b64-file" onchange="ToolFn.b64FileLoad()" aria-label="Elegí un archivo para codificar en Base64">
          <div class="file-drop__icon">💾</div>
          <div class="file-drop__title">Arrastrá cualquier archivo acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="b64-file-name"></div>
        </div>
      </div>` +
      result('b64-result') + copyRow('b64-result'),

    /* ── HASH GEN ── */
    'hash-gen': () =>
      infoBox('Un hash es una "huella digital" única de un texto o archivo. Sirve para verificar integridad: comparás el hash que te da el sitio de donde bajaste algo (un programa, una ISO) contra el hash de tu archivo descargado — si no coinciden, el archivo se corrompió o fue alterado.') +
      `<div class="pr-scope-group">
        <button class="pr-scope-btn active" id="hash-mode-text" onclick="ToolFn.hashSetMode('text')">Texto</button>
        <button class="pr-scope-btn" id="hash-mode-file" onclick="ToolFn.hashSetMode('file')">Archivo</button>
      </div>` +
      `<div id="hash-text-panel" style="margin-top:.6rem">${label('Texto')}${ta('hash-input','Texto a hashear...')}</div>` +
      `<div id="hash-file-panel" style="display:none;margin-top:.6rem">
        <div class="file-drop">
          <input type="file" id="hash-file" onchange="ToolFn._dropName('hash-file')" aria-label="Elegí un archivo para calcular el hash">
          <div class="file-drop__icon">🔐</div>
          <div class="file-drop__title">Arrastrá cualquier archivo acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="hash-file-name"></div>
        </div>
      </div>` +
      label('Algoritmo') +
      sel('hash-algo',[['SHA-256','SHA-256 (recomendado)'],['SHA-1','SHA-1'],['SHA-512','SHA-512']]) +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.genHash()">Generar hash</button></div>` +
      `<div class="result-area" id="hash-result" style="display:none;word-break:break-all;font-family:var(--mono);font-size:.78rem"></div>` +
      copyRow('hash-result'),

    /* ── TIMER ── */
    'timer': () =>
      infoBox('Cronómetro con laps. Presioná <b>Lap</b> para registrar una vuelta sin detener el tiempo.') +
      `<div class="timer-display" id="timer-display">00:00:00.000</div>` +
      `<div class="btn-row" style="justify-content:center">
        <button class="btn" id="timer-start" onclick="ToolFn.timerToggle()">Iniciar</button>
        <button class="btn btn--sec" id="timer-lap" onclick="ToolFn.timerLap()" disabled>Lap</button>
        <button class="btn btn--sec" onclick="ToolFn.timerReset()">Resetear</button>
      </div>` +
      `<div id="timer-laps" style="margin-top:.9rem;max-height:180px;overflow-y:auto"></div>`,

    /* ── UUID GEN ── */
    'uuid-gen': () =>
      infoBox('Un <b>UUID v4</b> es un identificador único universal. Se genera localmente, no se envía a ningún servidor.') +
      `<div class="result-area" id="uuid-out" style="font-family:var(--mono);font-size:.9rem;text-align:center;letter-spacing:1px;word-break:break-all">—</div>` +
      `<div style="display:flex;gap:.8rem;align-items:center;flex-wrap:wrap;margin-top:.6rem">
        <div style="display:flex;align-items:center;gap:.4rem">
          <label style="margin:0;white-space:nowrap" for="uuid-count">Cantidad</label>
          <input type="number" id="uuid-count" value="1" min="1" max="50" style="width:70px">
        </div>
        <label style="display:flex;align-items:center;gap:.4rem;font-size:.8rem;cursor:pointer;margin:0">
          <input type="checkbox" id="uuid-no-dash"> sin guiones
        </label>
      </div>` +
      `<div class="btn-row">
        <button class="btn" onclick="ToolFn.genUUIDs()">🆔 Generar</button>
        <button class="btn btn--sec" onclick="UI.copyText(document.getElementById('uuid-out').textContent,this)">Copiar</button>
      </div>`,

    /* ── MY IP ── */
    'my-ip': () =>
      infoBox('Consultá tu <b>IP pública</b> actual. Esta es la IP que ven los sitios que visitás.') +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.fetchIP()">🌍 Ver mi IP</button></div>` +
      loader('ip-loader','⏳ consultando...') +
      `<div class="result-area" id="ip-result" style="display:none;font-family:var(--mono);font-size:1.4rem;text-align:center;letter-spacing:2px"></div>` +
      copyRow('ip-result'),

    /* ── EXTERNAL LINK ── */
    'external-link': tool =>
      infoBox(escHtml(tool.desc)) +
      `<div class="btn-row"><a href="${escHtml(safeUrl(tool.url))}" target="_blank" rel="noopener" class="btn" style="text-decoration:none">Abrir ↗</a></div>`,

    /* ── REGEX TESTER ── */
    'regex-test': () =>
      infoBox('Probá expresiones regulares en vivo — las coincidencias se resaltan en el texto a medida que escribís. Todo corre en tu navegador.') +
      label('Patrón') +
      `<div style="display:flex;gap:.4rem;align-items:center">
        <span style="font-family:var(--mono);color:var(--fg3)">/</span>
        <input type="text" id="rx-pattern" placeholder="[a-z]+" oninput="ToolFn.regexRun()" style="flex:1;font-family:var(--mono)" aria-label="Patrón de expresión regular">
        <span style="font-family:var(--mono);color:var(--fg3)">/</span>
      </div>` +
      `<div style="display:flex;gap:.9rem;flex-wrap:wrap;margin:.5rem 0">
        ${['g','i','m','s'].map(f => `<label style="display:flex;align-items:center;gap:.3rem;font-size:.78rem;cursor:pointer;margin:0"><input type="checkbox" id="rx-flag-${f}" ${f==='g'?'checked':''} onchange="ToolFn.regexRun()"> ${f}</label>`).join('')}
      </div>` +
      label('Texto de prueba') +
      ta('rx-test','Pegá el texto donde probar la regex...','style="min-height:120px" oninput="ToolFn.regexRun()"') +
      `<div id="rx-info" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.5rem 0;min-height:1rem"></div>` +
      `<div class="result-area" id="rx-result"></div>` +
      `<div id="rx-groups" style="margin-top:.5rem;font-size:.72rem;font-family:var(--mono);color:var(--fg2);max-height:140px;overflow-y:auto"></div>`,

    /* ── LOREM IPSUM ── */
    'lorem-gen': () =>
      infoBox('Generá texto de relleno <b>Lorem Ipsum</b> para maquetas y prototipos.') +
      `<div style="display:grid;grid-template-columns:1fr 1fr;gap:.6rem">
        <div><label style="margin-top:0" for="lorem-count">Cantidad</label><input type="number" id="lorem-count" value="3" min="1" max="200"></div>
        <div><label style="margin-top:0" for="lorem-unit">Unidad</label>${sel('lorem-unit',[['parrafos','Párrafos'],['oraciones','Oraciones'],['palabras','Palabras']])}</div>
      </div>` +
      `<label style="display:flex;align-items:center;gap:.5rem;font-size:.8rem;cursor:pointer;margin-top:.6rem">
        <input type="checkbox" id="lorem-classic" checked> Empezar con "Lorem ipsum dolor sit amet..."
      </label>` +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.loremGenerate()">¶ Generar</button></div>` +
      result('lorem-result') + copyRow('lorem-result'),

    /* ── SLUGIFY ── */
    'slugify': () =>
      infoBox('Convertí cualquier texto en un slug apto para URLs: minúsculas, sin tildes ni símbolos, separado por guiones.') +
      label('Texto') +
      `<input type="text" id="slug-input" placeholder="Mi Título de Artículo: ¡Genial!" oninput="ToolFn.slugifyLive()" aria-label="Texto a convertir en slug">` +
      `<div class="result-area" id="slug-output" style="font-family:var(--mono);text-align:center;margin-top:.7rem">—</div>` +
      `<div class="btn-row"><button class="btn btn--sec" onclick="UI.copyText(document.getElementById('slug-output').textContent,this)">Copiar</button></div>`,

    /* ── IMAGE DOMINANT COLOR PALETTE ── */
    'img-palette': () =>
      infoBox('Subí una imagen y extraé sus colores dominantes automáticamente. 100% local.') +
      `<div class="file-drop" id="ip-drop">
        <input type="file" id="ip-file" accept="image/*" onchange="ToolFn.imgPaletteLoad()" aria-label="Elegí una imagen para extraer la paleta">
        <div class="file-drop__icon">🖌️</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir</div>
        <div class="file-drop__name" id="ip-name"></div>
      </div>` +
      `<div id="ip-info" style="display:none">
        <img id="ip-preview" style="width:100%;max-height:180px;object-fit:contain;border-radius:10px;border:1.5px solid var(--border);margin:.6rem 0;background:var(--bg3)" alt="preview">
        <label for="ip-count">Cantidad de colores: <span id="ip-count-val">6</span></label>
        <input type="range" min="3" max="10" value="6" id="ip-count" oninput="document.getElementById('ip-count-val').textContent=this.value;ToolFn.imgPaletteExtract()" style="width:100%">
        <div id="ip-result" class="pal-grid" style="display:none;margin-top:.8rem"></div>
      </div>`,

    /* ── IMG CROP ── */
    'img-crop': () =>
      infoBox('Recortá tu imagen arrastrando sobre la vista previa para elegir la zona que querés conservar. 100% local.') +
      `<div class="file-drop" id="ic2-drop">
        <input type="file" id="ic2-file" accept="image/*" onchange="ToolFn.cropLoad()" aria-label="Elegí una imagen para recortar">
        <div class="file-drop__icon">🔲</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir</div>
        <div class="file-drop__name" id="ic2-name"></div>
      </div>` +
      `<div id="ic2-info" style="display:none">
        <div class="pr-scope-group" style="margin:.5rem 0">
          <button class="pr-scope-btn active" id="ic2-ratio-free" onclick="ToolFn.cropSetRatio(null,this)">Libre</button>
          <button class="pr-scope-btn" id="ic2-ratio-1x1" onclick="ToolFn.cropSetRatio(1,this)">Cuadrado 1:1</button>
          <button class="pr-scope-btn" id="ic2-ratio-16x9" onclick="ToolFn.cropSetRatio(16/9,this)">16:9</button>
          <button class="pr-scope-btn" id="ic2-ratio-4x3" onclick="ToolFn.cropSetRatio(4/3,this)">4:3</button>
        </div>
        <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.4rem">arrastrá sobre la imagen para dibujar el recorte</p>
        <div id="ic2-wrap" style="position:relative;display:inline-block;max-width:100%;touch-action:none;user-select:none">
          <img id="ic2-img" draggable="false" ondragstart="return false" style="display:block;max-width:100%;border-radius:8px;border:1.5px solid var(--border)" alt="original">
          <div id="ic2-box" class="crop-box" style="display:none"></div>
        </div>
        <p id="ic2-dims" style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-top:.4rem"></p>
        <div class="btn-row" style="margin-top:.6rem"><button class="btn" onclick="ToolFn.cropExport()">🔲 Recortar y descargar</button></div>
      </div>`,

    /* ── IMG ROTATE ── */
    'img-rotate': () =>
      infoBox('Rotá tu imagen en pasos de 90° o espejala horizontal/vertical. Preview en vivo, 100% local.') +
      `<div class="file-drop" id="irt-drop">
        <input type="file" id="irt-file" accept="image/*" onchange="ToolFn.rotLoad()" aria-label="Elegí una imagen para rotar">
        <div class="file-drop__icon">🔃</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir</div>
        <div class="file-drop__name" id="irt-name"></div>
      </div>` +
      `<div id="irt-info" style="display:none">
        <canvas id="irt-canvas" style="width:100%;display:block;max-height:340px;object-fit:contain;border-radius:8px;border:1.5px solid var(--border);background:var(--bg3)"></canvas>
        <div class="btn-row" style="margin:.6rem 0">
          <button class="btn btn--sec" onclick="ToolFn.rotStep(-90)">↺ -90°</button>
          <button class="btn btn--sec" onclick="ToolFn.rotStep(90)">↻ +90°</button>
          <button class="btn btn--sec" onclick="ToolFn.rotFlip('h')">⇋ Espejo H</button>
          <button class="btn btn--sec" onclick="ToolFn.rotFlip('v')">⇅ Espejo V</button>
        </div>
        <div class="btn-row"><button class="btn" onclick="ToolFn.rotExport()">⬇️ Descargar</button></div>
      </div>`,

    /* ── PDF PAGE NUMBERS ── */
    'pdf-pagenum': () =>
      infoBox('Agregá el número de página a cada hoja de tu PDF, en la posición y con el formato que elijas. 100% local.') +
      label('Archivo PDF') +
      `${dropZone('pn-file','application/pdf','ToolFn.pnLoad()','Arrastrá un PDF acá')}` +
      `<div id="pn-info" style="display:none">
        <p id="pn-pages-info" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.4rem 0"></p>
        ${label('Posición', 'pn-pos')}
        ${sel('pn-pos', [['bottom-center','Abajo, centro'],['bottom-right','Abajo, derecha'],['bottom-left','Abajo, izquierda'],['top-center','Arriba, centro'],['top-right','Arriba, derecha'],['top-left','Arriba, izquierda']])}
        ${label('Formato', 'pn-fmt')}
        ${sel('pn-fmt', [['n','1, 2, 3...'],['n-total','1 / N, 2 / N...'],['pag-n','Página 1, Página 2...']])}
        <label for="pn-start">Empezar en</label>
        <input type="number" id="pn-start" value="1" min="1" style="width:100%">
        <div class="btn-row" style="margin-top:.6rem"><button class="btn" onclick="ToolFn.pnExport()">🔢 Agregar números y descargar</button></div>
        <div id="pn-result" style="margin-top:.6rem"></div>
      </div>`,

    /* ── IMG WATERMARK ── */
    'img-watermark': () =>
      infoBox('Superponé tu propio texto como marca de agua sobre una imagen — en una esquina o repetido en diagonal sobre toda la foto. 100% local.') +
      `<div class="file-drop" id="wm-drop">
        <input type="file" id="wm-file" accept="image/*" onchange="ToolFn.wmLoad()" aria-label="Elegí una imagen para marcar con marca de agua">
        <div class="file-drop__icon">💧</div>
        <div class="file-drop__title">Arrastrá una imagen acá</div>
        <div class="file-drop__sub">o hacé click para elegir</div>
        <div class="file-drop__name" id="wm-name"></div>
      </div>` +
      `<div id="wm-info" style="display:none">
        <canvas id="wm-canvas" style="width:100%;display:block;max-height:340px;object-fit:contain;border-radius:8px;border:1.5px solid var(--border);background:var(--bg3)"></canvas>
        <label for="wm-text">Texto de la marca</label>
        <input type="text" id="wm-text" value="© Mi marca" maxlength="60" oninput="ToolFn.wmDraw()">
        <div class="pr-scope-group" style="margin:.5rem 0">
          <button class="pr-scope-btn active" id="wm-mode-single" onclick="ToolFn.wmSetMode('single',this)">Una esquina</button>
          <button class="pr-scope-btn" id="wm-mode-tile" onclick="ToolFn.wmSetMode('tile',this)">Repetida en diagonal</button>
        </div>
        <div id="wm-pos-row">
          ${label('Posición', 'wm-pos')}
          ${sel('wm-pos', [['bottom-right','Abajo, derecha'],['bottom-left','Abajo, izquierda'],['top-right','Arriba, derecha'],['top-left','Arriba, izquierda'],['center','Centro']])}
        </div>
        <label for="wm-size">Tamaño: <span id="wm-size-val">4</span>% del ancho</label>
        <input type="range" min="1" max="12" value="4" id="wm-size" oninput="document.getElementById('wm-size-val').textContent=this.value;ToolFn.wmDraw()" style="width:100%">
        <label for="wm-op">Opacidad: <span id="wm-op-val">50</span>%</label>
        <input type="range" min="10" max="100" value="50" id="wm-op" oninput="document.getElementById('wm-op-val').textContent=this.value;ToolFn.wmDraw()" style="width:100%">
        <label>Color</label>
        <input type="color" id="wm-color" value="#ffffff" oninput="ToolFn.wmDraw()" style="width:100%;height:2.4rem;padding:.2rem" aria-label="Color de la marca de agua">
        <div class="btn-row" style="margin-top:.6rem"><button class="btn" onclick="ToolFn.wmExport()">💧 Agregar marca y descargar</button></div>
      </div>`,

    /* ── IMG HEIC → JPG/PNG ── */
    'img-heic': () =>
      infoBox('Convertí fotos HEIC/HEIF (el formato que usa tu iPhone) a JPG o PNG para poder subirlas a cualquier sitio. Podés convertir varias a la vez. 100% local — la primera vez se descarga una librería liviana para poder leer el formato.') +
      label('Fotos HEIC/HEIF (múltiples)') +
      `${dropZone('hc-file','.heic,.heif,image/heic,image/heif','ToolFn.heicPreview()','Arrastrá tus fotos HEIC acá',true)}` +
      `<div id="hc-names" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.4rem 0"></div>` +
      label('Convertir a', 'hc-fmt') +
      sel('hc-fmt', [['image/jpeg','JPG'],['image/png','PNG']]) +
      `<div class="btn-row"><button class="btn" id="hc-btn" onclick="ToolFn.heicConvert()">📱 Convertir</button></div>` +
      loader('hc-loader','⏳ convirtiendo (puede tardar unos segundos por foto)...') +
      `<div id="hc-result" style="margin-top:.7rem"></div>`,

    /* ── IMG COLLAGE ── */
    'img-collage': () =>
      infoBox('Armá un collage con varias imágenes en una grilla. Subilas en el orden que querés que aparezcan, elegí la grilla, el tamaño y el estilo, sumale stickers arrastrables encima, y descargá el resultado. 100% local.') +
      label('Imágenes (en el orden que querés)') +
      `${dropZone('cl-file','image/*','ToolFn.collageLoad()','Arrastrá tus imágenes acá',true)}` +
      `<div id="cl-previews" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(56px,1fr));gap:.4rem;margin:.5rem 0"></div>` +
      label('Grilla') +
      `<div class="pr-scope-group" id="cl-grid-group" style="margin:.3rem 0;flex-wrap:wrap">
        <button class="pr-scope-btn active" id="cl-grid-2x2" onclick="ToolFn.collageSetGrid(2,2,this)">2×2</button>
        <button class="pr-scope-btn" id="cl-grid-1x2" onclick="ToolFn.collageSetGrid(1,2,this)">1×2</button>
        <button class="pr-scope-btn" id="cl-grid-2x1" onclick="ToolFn.collageSetGrid(2,1,this)">2×1</button>
        <button class="pr-scope-btn" id="cl-grid-1x3" onclick="ToolFn.collageSetGrid(1,3,this)">1×3</button>
        <button class="pr-scope-btn" id="cl-grid-3x1" onclick="ToolFn.collageSetGrid(3,1,this)">3×1</button>
        <button class="pr-scope-btn" id="cl-grid-2x3" onclick="ToolFn.collageSetGrid(2,3,this)">2×3</button>
        <button class="pr-scope-btn" id="cl-grid-3x2" onclick="ToolFn.collageSetGrid(3,2,this)">3×2</button>
        <button class="pr-scope-btn" id="cl-grid-3x3" onclick="ToolFn.collageSetGrid(3,3,this)">3×3</button>
        <button class="pr-scope-btn" id="cl-grid-4x4" onclick="ToolFn.collageSetGrid(4,4,this)">4×4</button>
      </div>` +
      label('Estilo') +
      `<div class="pr-scope-group" id="cl-style-group" style="margin:.3rem 0;flex-wrap:wrap">
        <button class="pr-scope-btn active" id="cl-style-clean" onclick="ToolFn.collageSetStyle('clean',this)">Clásico</button>
        <button class="pr-scope-btn" id="cl-style-rounded" onclick="ToolFn.collageSetStyle('rounded',this)">Redondeado</button>
        <button class="pr-scope-btn" id="cl-style-polaroid" onclick="ToolFn.collageSetStyle('polaroid',this)">Polaroid</button>
      </div>` +
      `<label for="cl-size">Tamaño de celda: <span id="cl-size-val">360</span>px</label>` +
      `<input type="range" min="150" max="560" step="10" value="360" id="cl-size" oninput="document.getElementById('cl-size-val').textContent=this.value;ToolFn.collageDraw()" style="width:100%">` +
      `<canvas id="cl-canvas" style="width:100%;display:block;max-height:380px;object-fit:contain;border-radius:8px;border:1.5px solid var(--border);background:var(--bg3);margin-top:.6rem;cursor:grab;touch-action:none"></canvas>` +
      `<p id="cl-hint" style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin:.4rem 0"></p>` +
      label('Stickers — imágenes sobrepuestas que podés arrastrar donde quieras') +
      `${dropZone('cl-sticker-file','image/*','ToolFn.collageAddSticker()','Arrastrá un sticker acá',true)}` +
      `<div id="cl-sticker-list" style="display:flex;flex-direction:column;gap:.4rem;margin:.5rem 0"></div>` +
      `<label for="cl-gap">Espaciado</label>` +
      `<input type="range" min="0" max="40" value="10" id="cl-gap" oninput="ToolFn.collageDraw()" style="width:100%">` +
      `<label for="cl-bg">Color de fondo</label>` +
      `<input type="color" id="cl-bg" value="#000000" oninput="ToolFn.collageDraw()" style="width:100%;height:2.4rem;padding:.2rem">` +
      `<div class="btn-row" style="margin-top:.6rem"><button class="btn" onclick="ToolFn.collageExport()">🧩 Descargar collage</button></div>`,

    /* ── IMG OCR (imagen a texto / escanear) ── */
    'img-ocr': () =>
      infoBox('Sacá una foto, subí una imagen o un PDF escaneado y convertí el texto que tiene en texto editable que podés copiar o descargar — ideal para escanear apuntes, carteles o documentos. Con <b>Tesseract.js</b>, 100% en tu navegador: el archivo nunca se sube a ningún servidor.') +
      `<div class="file-drop" id="io-drop">
        <input type="file" id="io-file" accept="image/*,application/pdf" onchange="ToolFn.ioLoad('io-file')" aria-label="Elegí una imagen o un PDF para escanear">
        <div class="file-drop__icon">🔍</div>
        <div class="file-drop__title">Arrastrá una foto, imagen o PDF acá</div>
        <div class="file-drop__sub">o hacé click para elegir · JPG, PNG, WEBP, PDF</div>
        <div class="file-drop__name" id="io-file-name"></div>
      </div>` +
      `<div class="btn-row ocr-gap">
        <label class="btn btn--sec btn--touch" for="io-camera">📷 Usar la cámara</label>
        <input type="file" id="io-camera" class="sr-only" accept="image/*" capture="environment" onchange="ToolFn.ioLoad('io-camera')" aria-label="Sacar una foto para escanear">
      </div>` +
      `<div id="io-preview-wrap" class="ocr-gap" style="display:none">
        <img id="io-preview-img" class="ocr-preview" alt="Vista previa de la imagen a escanear">
      </div>` +
      `<div id="io-info" class="ocr-gap" style="display:none">` +
      label('Idioma del texto', 'io-lang') +
      sel('io-lang',[['spa','Español'],['eng','Inglés'],['por','Portugués'],['fra','Francés'],['deu','Alemán']]) +
      `<div id="io-pdf-opts" class="ocr-gap" style="display:none">
          <p id="io-pdf-pages" class="ocr-note"></p>
          <div class="seg-tabs" role="group" aria-label="Páginas a escanear">
            <button type="button" class="seg-tab active" id="io-scope-all" aria-pressed="true" onclick="ToolFn.ioSetScope('all')">Todas las páginas</button>
            <button type="button" class="seg-tab" id="io-scope-sel" aria-pressed="false" onclick="ToolFn.ioSetScope('sel')">Elegir páginas</button>
          </div>
          <p id="io-sel-hint" class="ocr-note ocr-gap" style="display:none">✦ Tocá las miniaturas de las páginas que querés escanear</p>
          <div id="io-thumbs" class="ocr-thumbs"></div>
        </div>` +
      `<div class="btn-row"><button type="button" class="btn btn--touch" id="io-run" onclick="ToolFn.ioOCR()">🔍 Extraer texto</button></div>` +
      `</div>` +
      /* mientras procesa: barra de progreso real + skeleton con la forma del resultado
         (caja de texto + fila de botones Copiar / Descargar), así no salta el layout */
      `<div class="ocr-wait" id="io-wait" tabindex="-1">
        <div class="ocr-progress">
          <div class="ocr-progress__head">
            <span id="io-progress-label" role="status" aria-live="polite">Cargando el lector de texto…</span>
            <span id="io-progress-pct" aria-hidden="true"></span>
          </div>
          <div class="ocr-progress__track" id="io-progress-track" role="progressbar" aria-label="Progreso del escaneo" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="ocr-progress__bar" id="io-progress-bar"></div>
          </div>
        </div>
        <div class="result-area ocr-skel" aria-hidden="true">
          <div class="tt-skel">
            <div class="tt-skel-line tt-skel-line--lg"></div>
            <div class="tt-skel-line" style="width:84%"></div>
            <div class="tt-skel-line" style="width:90%"></div>
            <div class="tt-skel-line tt-skel-line--sm"></div>
          </div>
        </div>
        <div class="ocr-actions" aria-hidden="true">
          <span class="ocr-skel__btn"></span>
          <span class="ocr-skel__btn ocr-skel__btn--wide"></span>
        </div>
      </div>` +
      result('io-result') +
      `<div class="ocr-actions"><div id="io-result-copy" style="display:none"></div><div id="io-dl"></div></div>`,

    /* ── PDF COMPARE ── */
    'pdf-compare': () =>
      infoBox('Compará el texto de dos PDFs y mirá las diferencias: <span class="diff-ins">agregado</span> y <span class="diff-del">eliminado</span>. Compara el texto extraído, no el diseño visual de la página.') +
      `<div class="diff-cols">
        <div>${label('PDF A')}${dropZone('pcmp-a-file','application/pdf','ToolFn.pcmpLoad(\'a\')','Arrastrá el PDF A acá')}
          <p id="pcmp-a-info" style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-top:.3rem"></p>
        </div>
        <div>${label('PDF B')}${dropZone('pcmp-b-file','application/pdf','ToolFn.pcmpLoad(\'b\')','Arrastrá el PDF B acá')}
          <p id="pcmp-b-info" style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-top:.3rem"></p>
        </div>
      </div>` +
      `<div class="pr-scope-group" id="pcmp-mode-group" style="margin:.6rem 0">
        <button class="pr-scope-btn active" id="pcmp-mode-word" onclick="ToolFn.pcmpSetMode('word',this)">Por palabra</button>
        <button class="pr-scope-btn" id="pcmp-mode-page" onclick="ToolFn.pcmpSetMode('page',this)">Por página</button>
      </div>` +
      `<div class="btn-row"><button class="btn" id="pcmp-btn" onclick="ToolFn.pcmpRun()">📑 Comparar</button></div>` +
      loader('pcmp-loader','⏳ extrayendo y comparando texto...') +
      `<div id="pcmp-stats" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-top:.4rem;min-height:1rem"></div>` +
      result('pcmp-result'),

    /* ── PDF CROP ── */
    'pdf-crop': () => {
      const loaderHtml = loader('pcrop-loader','⏳ recortando PDF...');
      const resultHtml = result('pcrop-result');
      return `<div id="pcrop-upload-screen">` +
        infoBox('Dibujá sobre la vista previa el área que querés conservar — movela y cambiale el tamaño con los tiradores, como en cualquier editor de recorte. Elegí a qué páginas se aplica: todas, solo la que estás viendo, o un rango.') +
        `<div class="file-drop">
          <input type="file" id="pcrop-file" accept="application/pdf" onchange="ToolFn.pcropLoad()" aria-label="Elegí un PDF para recortar márgenes">
          <div class="file-drop__icon">📐</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pcrop-name"></div>
        </div>
        </div>
        <div id="pcrop-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pcrop-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pcrop-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.pcropReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pcrop-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <p style="font-size:.65rem;color:var(--accent2);font-family:var(--mono);margin-bottom:.4rem">Click = usar como referencia</p>
              <div id="pcrop-thumbs"></div>
            </div>
            <div class="pr-panel">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Área a conservar</p>
              <p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.5rem">arrastrá para dibujar, arrastrá adentro para mover, usá los círculos para cambiar el tamaño</p>
              <canvas id="pcrop-canvas" style="width:100%;max-width:520px;display:block;border-radius:8px;border:1.5px solid var(--border);touch-action:none;cursor:crosshair;background:var(--bg3)"></canvas>
              <div class="pr-scope-group" style="margin:.6rem 0;flex-wrap:wrap">
                <button class="pr-scope-btn" onclick="ToolFn.pcropQuickMargin(5)">Margen 5%</button>
                <button class="pr-scope-btn" onclick="ToolFn.pcropQuickMargin(10)">Margen 10%</button>
                <button class="pr-scope-btn" onclick="ToolFn.pcropQuickMargin(15)">Margen 15%</button>
                <button class="pr-scope-btn" onclick="ToolFn.pcropQuickMargin(20)">Margen 20%</button>
                <button class="pr-scope-btn" onclick="ToolFn.pcropClear()" style="border-style:dashed">✕ Restablecer</button>
              </div>
              <div id="pcrop-info" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.7rem">sin recorte — dibujá uno o usá un margen rápido</div>

              <label>Aplicar a</label>
              <div class="pr-scope-group" id="pcrop-scope-group">
                <button class="pr-scope-btn active" onclick="ToolFn.pcropSetScope('all',this)">Todas las páginas</button>
                <button class="pr-scope-btn" onclick="ToolFn.pcropSetScope('current',this)">Solo esta página</button>
                <button class="pr-scope-btn" onclick="ToolFn.pcropSetScope('range',this)">Rango</button>
              </div>
              <div id="pcrop-range-row" style="display:none;margin-top:.5rem">
                <input type="text" id="pcrop-range" placeholder="ej: 1, 3, 5-7" aria-label="Páginas a recortar">
              </div>

              <div class="btn-row" style="margin-top:.9rem">
                <button class="btn" onclick="ToolFn.pcropExport()">📐 Recortar y descargar</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF REDACT ── */
    'pdf-redact': () => {
      const loaderHtml = loader('pred-loader','⏳ redactando PDF...');
      const resultHtml = result('pred-result');
      return `<div id="pred-upload-screen">` +
        infoBox('Dibujá rectángulos negros sobre las páginas para tapar texto o datos sensibles (DNI, direcciones, firmas). El tapado es permanente: las páginas con algo tapado se convierten en imagen, así que no hay forma de deshacerlo ni de copiar el texto de abajo. Las páginas sin nada tapado mantienen su texto normal.') +
        `<div class="file-drop">
          <input type="file" id="pred-file" accept="application/pdf" onchange="ToolFn.predLoad()" aria-label="Elegí un PDF para tapar datos">
          <div class="file-drop__icon">⬛</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pred-name"></div>
        </div>
        </div>
        <div id="pred-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pred-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pred-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.predReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pred-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <p style="font-size:.65rem;color:var(--accent2);font-family:var(--mono);margin-bottom:.4rem">Click = editar esta página</p>
              <div id="pred-thumbs"></div>
            </div>
            <div class="pr-panel">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Tapar en esta página</p>
              <p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.5rem">arrastrá para tapar un área · click sobre un rectángulo para sacarlo</p>
              <canvas id="pred-canvas" style="width:100%;max-width:520px;display:block;border-radius:8px;border:1.5px solid var(--border);touch-action:none;cursor:crosshair;background:var(--bg3)"></canvas>
              <div class="btn-row" style="margin:.6rem 0">
                <button class="btn btn--sec" onclick="ToolFn.predClearPage()">✕ Vaciar esta página</button>
              </div>
              <div id="pred-info" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.7rem">sin tapados en esta página</div>
              <div class="btn-row">
                <button class="btn" onclick="ToolFn.predExport()">⬛ Tapar y descargar</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PDF REPAIR ── */
    'pdf-repair': () =>
      infoBox('Mejor esfuerzo, no magia: releemos tu PDF de forma tolerante (ignorando partes corruptas) y lo re-guardamos limpio — funciona para la mayoría de los casos reales (metadata corrupta, referencias rotas, etc.). Si el archivo está TAN dañado que ni así se puede leer, como último recurso convertimos cada página en imagen para al menos recuperar el contenido visual (se pierde el texto seleccionable).') +
      label('Archivo PDF') +
      `${dropZone('prep-file','application/pdf','ToolFn.prepLoad()','Arrastrá un PDF acá')}` +
      `<div id="prep-info" style="display:none">
        <p id="prep-status" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin:.4rem 0"></p>
        <div class="btn-row" style="margin-top:.6rem"><button class="btn" id="prep-btn" onclick="ToolFn.prepExport()">🩹 Reparar y descargar</button></div>
        <div id="prep-result" style="margin-top:.6rem"></div>
      </div>`,

    /* ── PDF FILL & SIGN ── */
    'pdf-fill-sign': () => {
      const loaderHtml = loader('pfs-loader','⏳ generando PDF...');
      const resultHtml = result('pfs-result');
      return `<div id="pfs-upload-screen">` +
        infoBox('Agregá texto y tu firma dibujada a mano sobre el PDF. Si el PDF trae campos para completar (formularios), te aparecen listos para escribir. Al descargar queda aplanado — ya no se puede editar ni deshacer.') +
        `<input type="file" id="pfs-file" accept="application/pdf" style="display:none" onchange="ToolFn.pfsLoad()" aria-hidden="true" tabindex="-1">
        <div class="file-drop" role="button" tabindex="0" aria-label="Elegí un PDF para rellenar y firmar" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();document.getElementById('pfs-file').click()}" onclick="document.getElementById('pfs-file').click()" ondragover="event.preventDefault();this.classList.add('drag-over')" ondragleave="this.classList.remove('drag-over')" ondrop="event.preventDefault();this.classList.remove('drag-over');document.getElementById('pfs-file').files=event.dataTransfer.files;ToolFn.pfsLoad()">
          <div class="file-drop__icon">✍️</div>
          <div class="file-drop__title">Arrastrá un PDF acá</div>
          <div class="file-drop__sub">o hacé click para elegir</div>
          <div class="file-drop__name" id="pfs-name"></div>
        </div>
        </div>
        <div id="pfs-editor" style="display:none">
          <div class="pr-topbar">
            <div class="pr-topbar__info">
              <span id="pfs-filename" style="font-family:var(--mono);font-size:.78rem;color:var(--fg2)"></span>
              <span id="pfs-pages-info" style="font-family:var(--mono);font-size:.7rem;color:var(--fg3);margin-left:.6rem"></span>
            </div>
            <button class="btn btn--sec" onclick="ToolFn.pfsReset()" style="font-size:.7rem;padding:.25rem .6rem">✕ Cambiar PDF</button>
          </div>
          <div class="pr-workspace">
            <div class="pr-sidebar" id="pfs-sidebar">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Páginas</p>
              <div id="pfs-thumbs"></div>
            </div>
            <div class="pr-panel">
              <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.5rem">Arrastrá para mover cada elemento</p>
              <canvas id="pfs-canvas" style="width:100%;max-width:520px;display:block;border-radius:8px;border:1.5px solid var(--border);touch-action:none;cursor:default;background:var(--bg3)"></canvas>
              <div class="btn-row" style="margin:.6rem 0">
                <button class="btn btn--sec" onclick="ToolFn.pfsAddText()">📝 Agregar texto</button>
                <button class="btn btn--sec" onclick="ToolFn.pfsOpenSigPad()">✍️ Agregar firma</button>
              </div>

              <div id="pfs-sigpad-wrap" style="display:none;margin-bottom:.7rem;padding:.6rem;background:var(--bg3);border-radius:8px;border:1px solid var(--border)">
                <p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.4rem">Dibujá tu firma</p>
                <canvas id="pfs-sigpad" width="500" height="160" style="width:100%;max-width:400px;display:block;border-radius:6px;border:1.5px solid var(--border);background:#fff;touch-action:none;cursor:crosshair"></canvas>
                <div class="btn-row" style="margin-top:.5rem">
                  <button class="btn btn--sec" onclick="ToolFn.pfsSigClear()">✕ Borrar</button>
                  <button class="btn" onclick="ToolFn.pfsSigUse()">✓ Usar esta firma</button>
                  <button class="btn btn--sec" onclick="ToolFn.pfsSigCancel()">Cancelar</button>
                </div>
              </div>

              <div id="pfs-form" style="display:none;margin-bottom:.8rem"></div>
              <div id="pfs-elements-list" style="display:flex;flex-direction:column;gap:.4rem;margin-bottom:.7rem"></div>
              <div class="btn-row">
                <button class="btn btn--sec" onclick="ToolFn.pfsClearPage()">✕ Vaciar esta página</button>
              </div>

              <div class="btn-row" style="margin-top:.9rem">
                <button class="btn" onclick="ToolFn.pfsExport()">✍️ Aplanar y descargar</button>
              </div>
              ${loaderHtml}${resultHtml}
            </div>
          </div>
        </div>`;
    },

    /* ── PASSWORD GENERATOR ── */
    'pwd-gen': () =>
      infoBox('Generá contraseñas seguras usando <b>crypto.getRandomValues</b>. Todo se genera en tu navegador, nunca se envía a ningún servidor.') +
      `<div class="pwd-display" id="pwd-out">—</div>` +
      `<div style="margin:.6rem 0">
        <div class="pwd-strength-bar"><div class="pwd-strength-bar__fill" id="pwd-strength-fill"></div></div>
        <p id="pwd-strength-label" style="font-size:.7rem;font-family:var(--mono);color:var(--fg3);margin-top:.3rem"></p>
      </div>` +
      `<label for="pwd-len">Longitud: <span id="pwd-len-val">16</span> caracteres</label>` +
      `<input type="range" min="6" max="64" value="16" id="pwd-len" oninput="document.getElementById('pwd-len-val').textContent=this.value;ToolFn.pwdGenerate()" style="width:100%">` +
      `<div style="display:grid;grid-template-columns:1fr 1fr;gap:.3rem .6rem;margin:.7rem 0">
        <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;cursor:pointer;margin:0"><input type="checkbox" id="pwd-lower" checked onchange="ToolFn.pwdGenerate()"> minúsculas (a-z)</label>
        <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;cursor:pointer;margin:0"><input type="checkbox" id="pwd-upper" checked onchange="ToolFn.pwdGenerate()"> MAYÚSCULAS (A-Z)</label>
        <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;cursor:pointer;margin:0"><input type="checkbox" id="pwd-num" checked onchange="ToolFn.pwdGenerate()"> números (0-9)</label>
        <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;cursor:pointer;margin:0"><input type="checkbox" id="pwd-sym" checked onchange="ToolFn.pwdGenerate()"> símbolos (!@#$…)</label>
      </div>` +
      `<div class="btn-row">
        <button class="btn" onclick="ToolFn.pwdGenerate()">🔑 Generar otra</button>
        <button class="btn btn--sec" onclick="UI.copyText(document.getElementById('pwd-out').textContent,this)">Copiar</button>
      </div>`,

    /* ── JSON FORMATTER ── */
    'json-fmt': () =>
      infoBox('Pegá un JSON para formatearlo, validarlo o minificarlo. Todo se procesa en tu navegador.') +
      label('JSON') +
      ta('json-input','{"ejemplo": [1, 2, 3]}','style="min-height:140px;font-family:var(--mono)"') +
      `<div class="btn-row">
        <button class="btn" onclick="ToolFn.jsonFormat('pretty')">🧾 Formatear</button>
        <button class="btn btn--sec" onclick="ToolFn.jsonFormat('minify')">Minificar</button>
      </div>` +
      `<div id="json-stats" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-top:.4rem;min-height:1rem"></div>` +
      result('json-result') +
      copyRow('json-result'),

    /* ── TEXT DIFF ── */
    'text-diff': () =>
      infoBox('Compará dos textos y mirá las diferencias: <span class="diff-ins">agregado</span> y <span class="diff-del">eliminado</span>.') +
      `<div class="pr-scope-group">
        <button class="pr-scope-btn active" id="diff-mode-word" onclick="ToolFn.diffSetMode('word')">Por palabra</button>
        <button class="pr-scope-btn" id="diff-mode-line" onclick="ToolFn.diffSetMode('line')">Por línea</button>
      </div>` +
      `<div class="diff-cols" style="margin-top:.6rem">
        <div>${label('Texto A', 'diff-a')}${ta('diff-a','Texto original...','style="min-height:110px"')}</div>
        <div>${label('Texto B', 'diff-b')}${ta('diff-b','Texto nuevo...','style="min-height:110px"')}</div>
      </div>` +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.textDiffRun()">🆚 Comparar</button></div>` +
      `<div id="diff-stats" style="font-size:.72rem;color:var(--fg3);font-family:var(--mono);margin-top:.4rem;min-height:1rem"></div>` +
      result('diff-result'),

    /* ── UNIT CONVERTER ── */
    'unit-conv': () =>
      infoBox('Convertí entre unidades de uso común al instante.') +
      label('Categoría', 'uc-cat') +
      `<select id="uc-cat" onchange="ToolFn.unitCatChange()">
        <option value="longitud">📏 Longitud</option>
        <option value="peso">⚖️ Peso</option>
        <option value="volumen">🧪 Volumen</option>
        <option value="velocidad">🚀 Velocidad</option>
        <option value="temperatura">🌡️ Temperatura</option>
      </select>` +
      `<div style="display:grid;grid-template-columns:1fr auto 1fr;gap:.5rem;align-items:end;margin-top:.6rem">
        <div>
          <label style="margin-top:0" for="uc-val">Desde</label>
          <input type="text" inputmode="decimal" id="uc-val" value="1" autocomplete="off" oninput="ToolFn.unitConvert()">
          <select id="uc-from" onchange="ToolFn.unitConvert()" style="margin-top:.35rem" aria-label="Unidad de origen"></select>
        </div>
        <button class="btn btn--sec" onclick="ToolFn.unitSwap()" style="padding:.5rem .6rem;margin-bottom:.05rem" title="Invertir" aria-label="Invertir unidades">⇄</button>
        <div>
          <label style="margin-top:0" for="uc-out">Hacia</label>
          <input type="text" id="uc-out" readonly style="text-align:center;font-family:var(--mono);font-weight:700;color:var(--accent)">
          <select id="uc-to" onchange="ToolFn.unitConvert()" style="margin-top:.35rem" aria-label="Unidad de destino"></select>
        </div>
      </div>` +
      `<div class="btn-row"><button class="btn btn--sec" onclick="UI.copyText(document.getElementById('uc-out').value,this)">Copiar resultado</button></div>`,

    /* ── COUNTDOWN / POMODORO TIMER ── */
    'countdown-timer': () =>
      infoBox('Temporizador de cuenta regresiva con presets Pomodoro. Suena una alarma al terminar.') +
      `<div class="timer-display" id="ct-display">25:00</div>` +
      `<div style="background:var(--bg3);border-radius:30px;height:6px;overflow:hidden;margin:.7rem 0">
        <div id="ct-bar" style="height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:30px;transition:width .2s;width:100%"></div>
      </div>` +
      `<div class="btn-row" style="justify-content:center">
        <button class="btn" id="ct-start" onclick="ToolFn.ctToggle()">Iniciar</button>
        <button class="btn btn--sec" onclick="ToolFn.ctReset()">Resetear</button>
      </div>` +
      `<div style="display:flex;flex-wrap:wrap;gap:.35rem;margin-top:.9rem">
        <button class="btn btn--sec" onclick="ToolFn.ctSetPreset(25)" style="font-size:.72rem;padding:.3rem .6rem">🍅 25 min — Foco</button>
        <button class="btn btn--sec" onclick="ToolFn.ctSetPreset(5)" style="font-size:.72rem;padding:.3rem .6rem">☕ 5 min — Descanso</button>
        <button class="btn btn--sec" onclick="ToolFn.ctSetPreset(15)" style="font-size:.72rem;padding:.3rem .6rem">🛋️ 15 min — Descanso largo</button>
      </div>` +
      `<div style="display:flex;align-items:center;gap:.5rem;margin-top:.7rem">
        <label style="margin:0;white-space:nowrap" for="ct-custom">Personalizado (min)</label>
        <input type="number" id="ct-custom" min="1" max="180" placeholder="ej: 10" oninput="ToolFn.ctSetCustom()">
      </div>`,

    /* ── CRONÓMETRO + TEMPORIZADOR (fusión de 'timer' y 'countdown-timer', 2026-12-23) ──
       Reusa los dos builders de arriba tal cual, cada uno en su pestaña: los ids
       no chocan (timer-* / ct-*), así que ToolFn sigue funcionando sin cambios y
       los dos pueden correr a la vez. */
    'timer-combo': () =>
      `<div class="seg-tabs" role="tablist" aria-label="Elegí cronómetro o temporizador" onkeydown="ToolFn.timerComboKey(event)">
        <button type="button" class="seg-tab active" role="tab" id="tc-tab-sw" aria-selected="true" aria-controls="tc-panel-sw" onclick="ToolFn.timerComboTab('sw')">⏱️ Cronómetro</button>
        <button type="button" class="seg-tab" role="tab" id="tc-tab-ct" aria-selected="false" aria-controls="tc-panel-ct" tabindex="-1" onclick="ToolFn.timerComboTab('ct')">🍅 Temporizador</button>
      </div>` +
      `<div role="tabpanel" id="tc-panel-sw" aria-labelledby="tc-tab-sw">${BUILDERS.timer()}</div>` +
      `<div role="tabpanel" id="tc-panel-ct" aria-labelledby="tc-tab-ct" hidden>${BUILDERS['countdown-timer']()}</div>`,

    /* ── COLOR PALETTE GENERATOR ── */
    'palette-gen': () =>
      infoBox('Generá paletas de colores armónicas a partir de un color base. Hacé click en un color para copiar su HEX.') +
      `<div style="display:flex;gap:.5rem;align-items:center;margin-bottom:.5rem">
        <input type="text" id="pal-input" placeholder="#ff6ef7" value="#ff6ef7" style="flex:1" aria-label="Color base de la paleta">
        <input type="color" id="pal-picker" value="#ff6ef7" oninput="document.getElementById('pal-input').value=this.value" style="width:44px;height:38px;padding:2px;border-radius:8px;cursor:pointer;border:1.5px solid var(--border)" aria-label="Elegir color base">
      </div>` +
      label('Esquema') +
      sel('pal-scheme',[['complementario','Complementario'],['analogo','Análogo'],['triadico','Triádico'],['monocromatico','Monocromático'],['random','Aleatorio']]) +
      `<div class="btn-row"><button class="btn" onclick="ToolFn.paletteGenerate()">🌈 Generar paleta</button></div>` +
      `<div id="pal-result" class="pal-grid" style="display:none"></div>`,
  };

  function build(tool) {
    if (tool.soon) {
      const s = I18n.get();
      return `<div class="soon-screen">` +
        `<div class="soon-icon" aria-hidden="true">🚧</div>` +
        `<h3>${escHtml(s.soon)}</h3>` +
        `<p>${escHtml(s.soonDesc)}</p>` +
        `</div>`;
    }
    const builder = BUILDERS[tool.type];
    if (!builder) return `<p style="color:var(--fg3)">${escHtml(tool.desc)}</p>`;
    return builder(tool);
  }

  return { build };
})();

/* ═══════════════════════════════════════════════
   TOOL FUNCTIONS
═══════════════════════════════════════════════ */
const ToolFn = (() => {

  // ── internal helpers ──
  // Dentro de la extensión, las librerías de terceros vienen empaquetadas localmente
  // (extension/app/libs/) en vez de pedirse a cdnjs — las extensiones no pueden ejecutar
  // código remoto. Se mapea por nombre de archivo: misma estructura para los dos entornos.
  function _cdnOrLocal(url) {
    if (IS_EXTENSION && url.includes('cdnjs.cloudflare.com')) return 'libs/' + url.split('/').pop();
    return url;
  }

  // una promesa por librería: si dos herramientas la piden a la vez, esperan la
  // misma carga. Si falla, se borra el <script> roto y la promesa, así el próximo
  // intento la vuelve a bajar (antes el <script> fallido quedaba y el reintento
  // "resolvía" al toque sin librería, con un error confuso).
  const _scriptLoads = {};
  function loadScript(src) {
    src = _cdnOrLocal(src);
    if (_scriptLoads[src]) return _scriptLoads[src];
    _scriptLoads[src] = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = () => {
        s.remove();
        delete _scriptLoads[src];
        _markNetFail();
        rej(new Error('No se pudo cargar una parte de la herramienta — revisá tu conexión y reintentá'));
      };
      document.head.appendChild(s);
    });
    return _scriptLoads[src];
  }

  // ── Reintentar ante fallas de conexión ──
  // Si un error llega justo después de que falló una descarga (librería, motor de
  // video) o sin conexión, el resultado ofrece "Reintentar", que repite la última
  // acción principal que tocaste en la herramienta. Para errores de validación
  // ("necesitás 2 PDFs") no aparece: reintentar daría lo mismo.
  let _netFailAt = 0, _lastAction = null;
  function _markNetFail() { _netFailAt = Date.now(); }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('#tool-modal button.btn');
    // cada acción nueva arranca "limpia": solo cuenta una falla de red que pase después del click
    if (b && !b.classList.contains('btn--sec') && !b.classList.contains('btn--retry')) { _lastAction = b; _netFailAt = 0; }
  }, true);
  function retryLast(btn) {
    const a = _lastAction;
    if (btn) btn.closest('.result-area')?.style.setProperty('display', 'none');
    if (a && a.isConnected && !a.disabled) { a.focus(); a.click(); }
  }

  // Las librerías (pdf-lib, pdf.js, el navegador) tiran errores en inglés y técnicos.
  // Esto los pasa a algo que se entienda; si no reconoce el error, muestra el original.
  // Devuelve texto plano (sin HTML): escaparlo si va a innerHTML.
  function _errText(e, fallback) {
    const m = String((e && e.message) || '');
    const n = (e && e.name) || '';
    if (n === 'PasswordException' || /encrypt|password/i.test(m)) return 'Este PDF tiene contraseña o restricciones: hay que sacárselas para poder usarlo.';
    if (n === 'InvalidPDFException' || /No PDF header|Failed to parse PDF|Invalid PDF|Expected .* but got/i.test(m)) return 'Ese archivo no es un PDF o está dañado.';
    if (/WinAnsi cannot encode/i.test(m)) return 'Hay un carácter que el PDF no puede escribir (por ejemplo un emoji). Sacalo y probá de nuevo.';
    if (n === 'EncodingError' || /Unable to decode/i.test(m)) return 'El navegador no pudo leer ese archivo. Puede que no sea del tipo correcto o que el formato no lo soporte.';
    if (/out of memory|Array buffer allocation|allocation failed|Invalid array length/i.test(m)) return 'El archivo es demasiado grande para procesarlo en este dispositivo. Probá con uno más chico o desde una compu.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Se cortó la conexión mientras se cargaba una parte de la herramienta. Revisá internet y probá de nuevo.';
    return m || fallback || 'Algo salió mal. Probá de nuevo.';
  }
  const _errHtml = (e, fallback) => escHtml(_errText(e, fallback));

  function showResult(id, html, isError = false) {
    const el = document.getElementById(id); if (!el) return;
    el.style.display = 'block';
    el.className = 'result-area' + (isError ? ' is-error' : '');
    const netFail = isError && ((_netFailAt && Date.now() - _netFailAt < 30000) || navigator.onLine === false);
    const canRetry = netFail && _lastAction && _lastAction.isConnected && el.closest('#tool-modal');
    el.innerHTML = html + (canRetry
      ? '<button type="button" class="btn btn--sec btn--touch btn--retry" onclick="ToolFn.retryLast(this)">↻ Reintentar</button>'
      : '');
  }

  // ── ffmpeg.wasm: cargado on-demand solo cuando se usa el compresor de video,
  // desde CDN (unpkg) como módulos ESM. Build single-thread (@ffmpeg/core, sin
  // "-mt") a propósito: el core multi-thread necesita SharedArrayBuffer, que
  // requiere headers COOP/COEP a nivel de todo el sitio — no vale la pena el
  // riesgo de romper otras herramientas (iframes, recursos cross-origin) por
  // esto. El worker y el core se traen como blob: URL (en vez de la URL de
  // unpkg directa) porque un Worker no puede crearse con un script de otro
  // origen — es el patrón oficial de ffmpeg.wasm para usarlo desde un CDN.
  const FFMPEG_PKG_VER  = '0.12.15';
  const FFMPEG_CORE_VER = '0.12.10';
  const FFMPEG_UTIL_VER = '0.12.2';
  let _ffmpeg = null, _ffmpegFetchFile = null, _ffmpegLoadPromise = null;

  function _loadFFmpeg() {
    if (_ffmpeg) return Promise.resolve(_ffmpeg);
    if (_ffmpegLoadPromise) return _ffmpegLoadPromise;
    _ffmpegLoadPromise = (async () => {
      if (typeof WebAssembly === 'undefined') {
        throw new Error('Tu navegador no soporta WebAssembly, necesario para comprimir video acá. Probá con una versión reciente de Chrome, Firefox, Edge o Safari.');
      }
      let ffmpegMod, utilMod;
      try {
        [ffmpegMod, utilMod] = await Promise.all([
          import(/* webpackIgnore: true */ `https://unpkg.com/@ffmpeg/ffmpeg@${FFMPEG_PKG_VER}/dist/esm/index.js`),
          import(/* webpackIgnore: true */ `https://unpkg.com/@ffmpeg/util@${FFMPEG_UTIL_VER}/dist/esm/index.js`),
        ]);
      } catch (e) {
        _markNetFail();
        throw new Error('No se pudo descargar el motor de compresión (ffmpeg) — revisá tu conexión a internet e intentá de nuevo.');
      }
      const { FFmpeg } = ffmpegMod;
      const { toBlobURL } = utilMod;
      const coreBase = `https://unpkg.com/@ffmpeg/core@${FFMPEG_CORE_VER}/dist/esm`;
      const pkgBase  = `https://unpkg.com/@ffmpeg/ffmpeg@${FFMPEG_PKG_VER}/dist/esm`;
      const ffmpeg = new FFmpeg();
      try {
        // El worker propio de @ffmpeg/ffmpeg ("worker.js") se crea con `new Worker(url)`,
        // y los navegadores no permiten construir un Worker con un script de otro origen
        // aunque sea de tipo "module" — por eso se trae como blob: URL (mismo-origen para
        // el navegador). Ese worker.js importa a su vez "./const.js" y "./errors.js" con
        // rutas relativas, que no se resuelven contra un blob: URL (no tiene jerarquía de
        // path) — así que esos dos archivos se traen primero como sus propios blobs, y se
        // reescriben esas dos rutas relativas en el texto de worker.js antes de blob-ificarlo.
        const [coreURL, wasmURL, constBlobURL, errorsBlobURL] = await Promise.all([
          toBlobURL(`${coreBase}/ffmpeg-core.js`, 'text/javascript'),
          toBlobURL(`${coreBase}/ffmpeg-core.wasm`, 'application/wasm'),
          toBlobURL(`${pkgBase}/const.js`, 'text/javascript'),
          toBlobURL(`${pkgBase}/errors.js`, 'text/javascript'),
        ]);
        let workerSrc = await (await fetch(`${pkgBase}/worker.js`)).text();
        workerSrc = workerSrc
          .replace('"./const.js"', JSON.stringify(constBlobURL))
          .replace('"./errors.js"', JSON.stringify(errorsBlobURL));
        const classWorkerURL = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
        await ffmpeg.load({ coreURL, wasmURL, classWorkerURL });
      } catch (e) {
        throw new Error('No se pudo iniciar el motor de compresión — tu navegador puede no tener suficiente memoria disponible, o la descarga se interrumpió. Probá de nuevo.');
      }
      _ffmpeg = ffmpeg;
      _ffmpegFetchFile = utilMod.fetchFile;
      return ffmpeg;
    })();
    _ffmpegLoadPromise.catch(() => { _ffmpegLoadPromise = null; _ffmpeg = null; });
    return _ffmpegLoadPromise;
  }

  function showCopyBtn(resultId, getText) {
    const row = document.getElementById(resultId + '-copy'); if (!row) return;
    row.style.display = 'block';
    row.innerHTML = `<button class="btn btn--sec" onclick="UI.copyText((${getText})(),this)">Copiar</button>`;
  }

  function toggleLoader(id, show) {
    const el = document.getElementById(id); if (!el) return;
    el.classList.toggle('show', show);
    // mientras carga, el resultado anterior se esconde: si no, se ven dos cajas
    // (el skeleton y el resultado viejo). showResult lo vuelve a mostrar.
    if (show) {
      const next = el.nextElementSibling;
      if (next && next.classList.contains('result-area')) next.style.display = 'none';
    }
  }

  function fmtSize(bytes) {
    if (bytes < 1024) return bytes + 'B';
    if (bytes < 1024 * 1024) return (bytes/1024).toFixed(0) + 'KB';
    return (bytes/1024/1024).toFixed(1) + 'MB';
  }

  function fmtDur(sec) {
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  }

  function _escHtml(s) {
    return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  /* Comparte un archivo con el share sheet nativo del sistema (mobile,
     principalmente) cuando el navegador lo soporta; si no, avisa que
     conviene descargarlo y compartirlo a mano en vez de fallar en silencio. */
  async function _shareBlob(blob, filename, title) {
    try {
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return; // el usuario canceló, no es un error
    }
    UI.showToast('tu navegador no soporta compartir archivos — descargalo y compartilo a mano');
  }

  /* Slider "arrastrá para comparar" reusable — funciona con mouse y touch
     porque usa Pointer Events (un solo código para los dos). El elemento
     ya debe tener la estructura .compare > img + .compare__after > img. */
  function _initCompareDrag(el) {
    if (!el || el.dataset.compareInit) return;
    el.dataset.compareInit = '1';
    function setPos(clientX) {
      const rect = el.getBoundingClientRect();
      const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      el.style.setProperty('--pos', pct + '%');
    }
    let dragging = false;
    el.addEventListener('pointerdown', e => {
      dragging = true;
      setPos(e.clientX);
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => { if (dragging) setPos(e.clientX); });
    el.addEventListener('pointerup', () => { dragging = false; });
    el.addEventListener('pointercancel', () => { dragging = false; });
  }

  function bufferToWav(buffer) {
    const nCh = buffer.numberOfChannels, sr = buffer.sampleRate, len = buffer.length;
    const out = new Int16Array(len * nCh);
    for (let ch = 0; ch < nCh; ch++) {
      const d = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) out[i * nCh + ch] = Math.max(-1, Math.min(1, d[i])) * 0x7FFF;
    }
    const buf = new ArrayBuffer(44 + out.byteLength), v = new DataView(buf);
    const ws = (o, c) => { for (let i = 0; i < c.length; i++) v.setUint8(o+i, c.charCodeAt(i)); };
    ws(0,'RIFF'); v.setUint32(4, 36+out.byteLength, true); ws(8,'WAVE'); ws(12,'fmt ');
    v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,nCh,true);
    v.setUint32(24,sr,true); v.setUint32(28,sr*nCh*2,true); v.setUint16(32,nCh*2,true);
    v.setUint16(34,16,true); ws(36,'data'); v.setUint32(40,out.byteLength,true);
    new Int16Array(buf,44).set(out);
    return new Blob([buf], { type:'audio/wav' });
  }

  // ── img compress ──
  let _origFile = null;
  let _icFiles = null; // != null cuando hay más de un archivo cargado (modo lote)
  let _qrDebounce = null;

  function previewImg() {
    const files = document.getElementById('ic-file').files;
    if (!files.length) return;
    document.getElementById('ic-result').style.display = 'none';
    const targetInput = document.getElementById('ic-target-kb');
    if (targetInput) targetInput.value = '';
    const note = document.getElementById('ic-target-note');
    if (note) note.textContent = 'Buscamos automáticamente la calidad que más se acerque a ese tamaño.';
    if (files.length > 1) {
      _origFile = null;
      _icFiles = Array.from(files);
      document.getElementById('ic-previews').style.display = 'none';
      _renderBatchList();
      document.getElementById('ic-reduction').textContent = `${_icFiles.length} imágenes cargadas — ajustá la calidad y comprimí todo junto`;
      return;
    }
    _icFiles = null;
    const batchList = document.getElementById('ic-batch-list');
    batchList.style.display = 'none';
    batchList.innerHTML = '';
    const f = files[0];
    _origFile = f;
    if (_icNotImage(f)) {
      document.getElementById('ic-previews').style.display = 'none';
      showResult('ic-result', IC_BAD_FILE, true); Audio.error();
      return;
    }
    const url = URL.createObjectURL(f);
    const before = document.getElementById('ic-before');
    before.src = url;
    document.getElementById('ic-before-size').textContent = fmtSize(f.size);
    document.getElementById('ic-after-size').textContent = '— ajustá la calidad';
    document.getElementById('ic-reduction').textContent = '';
    const compare = document.getElementById('ic-compare');
    compare.style.setProperty('--pos', '100%'); // arranca mostrando todo el "antes"
    _initCompareDrag(compare);
    document.getElementById('ic-previews').style.display = 'block';
    // trigger live preview
    _doLiveCompress();
  }

  function _renderBatchList() {
    const wrap = document.getElementById('ic-batch-list');
    wrap.style.display = 'grid';
    wrap.innerHTML = _icFiles.map(f =>
      `<div style="text-align:center">
        <img src="${URL.createObjectURL(f)}" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px;border:1.5px solid var(--border)" alt="${escHtml(f.name)}">
        <p style="font-size:.6rem;color:var(--fg3);font-family:var(--mono);margin-top:.2rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${escHtml(f.name)}">${escHtml(f.name)}</p>
      </div>`
    ).join('');
  }

  function onQualityChange() {
    document.getElementById('ic-ql').textContent = document.getElementById('ic-q').value;
    if (_icFiles) return; // en modo lote no hay preview en vivo (sería muy pesado)
    _doLiveCompress();
  }

  let _icTargetDebounce = null;
  function icApplyTarget() {
    clearTimeout(_icTargetDebounce);
    _icTargetDebounce = setTimeout(_icRunTargetSearch, 350);
  }

  async function _icRunTargetSearch() {
    const note = document.getElementById('ic-target-note');
    if (_icFiles) { if (note) note.textContent = 'El tamaño objetivo solo funciona con una sola imagen a la vez.'; return; }
    if (!_origFile) return;
    const targetKB = parseFloat(document.getElementById('ic-target-kb').value);
    if (!targetKB) { if (note) note.textContent = 'Buscamos automáticamente la calidad que más se acerque a ese tamaño.'; return; }
    const targetBytes = targetKB * 1024;
    let img;
    try {
      img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('no se pudo leer la imagen'));
        im.src = URL.createObjectURL(_origFile);
      });
    } catch (e) {
      if (note) note.textContent = 'No se pudo calcular el tamaño objetivo para esta imagen.';
      return;
    }
    const c = _drawOpaque(img);
    const encodeAt = q => new Promise(resolve => c.toBlob(resolve, 'image/jpeg', q));
    let lo = 5, hi = 99, best = 5; // si ni la calidad mínima alcanza el objetivo, al menos mostramos la más chica posible
    for (let i = 0; i < 7; i++) {
      const mid = Math.round((lo + hi) / 2);
      const blob = await encodeAt(mid / 100);
      if (blob.size > targetBytes) hi = mid - 1; else { best = mid; lo = mid + 1; }
    }
    document.getElementById('ic-q').value = best;
    document.getElementById('ic-ql').textContent = best;
    if (note) note.textContent = `Calidad ajustada a ${best}% para acercarse a ~${fmtSize(targetBytes)}.`;
    _doLiveCompress();
  }

  // JPEG no soporta transparencia: sin esto, los píxeles transparentes de un PNG
  // salen negros en vez de blancos al exportar a canvas.toBlob('image/jpeg', ...)
  function _drawOpaque(img) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return c;
  }

  function _doLiveCompress() {
    if (!_origFile) return;
    const q = document.getElementById('ic-q').value / 100;
    const img = new Image();
    img.onload = () => {
      const c = _drawOpaque(img);
      c.toBlob(blob => {
        const href = URL.createObjectURL(blob);
        const after = document.getElementById('ic-after');
        after.src = href;
        const compare = document.getElementById('ic-compare');
        if (compare.style.getPropertyValue('--pos') === '100%') compare.style.setProperty('--pos', '50%');
        const pct = Math.round((1 - blob.size / _origFile.size) * 100);
        document.getElementById('ic-after-size').textContent = fmtSize(blob.size);
        const red = document.getElementById('ic-reduction');
        const badge = document.getElementById('ic-reduction-badge');
        if (pct > 0) {
          red.textContent = `✅ Reducción estimada: ${pct}%`;
          red.style.color = 'var(--accent)';
          if (badge) badge.textContent = `-${pct}%`;
        } else {
          red.textContent = `⚠️ Sin reducción a esta calidad`;
          red.style.color = 'var(--fg3)';
          if (badge) badge.textContent = '';
        }
      }, 'image/jpeg', q);
    };
    img.src = URL.createObjectURL(_origFile);
  }

  const _icBase = name => name.replace(/\.[^.]+$/, '');
  const _icNotImage = f => !/^image\//.test(f.type || '') && !/\.(jpe?g|png|webp)$/i.test(f.name);
  const IC_BAD_FILE = '❌ Ese archivo no es una imagen. Probá con un JPG, PNG o WEBP.';

  function compressImg() {
    if (_icFiles && _icFiles.length > 1) { _compressBatch(); return; }
    if (!_origFile) return;
    if (_icNotImage(_origFile)) { showResult('ic-result', IC_BAD_FILE, true); Audio.error(); return; }
    const q = document.getElementById('ic-q').value / 100;
    const img = new Image();
    img.onerror = () => { showResult('ic-result', IC_BAD_FILE, true); Audio.error(); };
    img.onload = () => {
      const c = _drawOpaque(img);
      c.toBlob(blob => {
        // nunca ofrecer un archivo más pesado que el original
        if (blob.size >= _origFile.size) {
          showResult('ic-result',
            `⚠️ A ${Math.round(q * 100)}% de calidad pesaría ${fmtSize(blob.size)}, más que la original (${fmtSize(_origFile.size)}). ` +
            'Ya está bastante liviana: bajá la calidad o quedate con la que tenés.');
          return;
        }
        const href = URL.createObjectURL(blob);
        const name = _icBase(_origFile.name) + '-comprimida.jpg';
        const pct = Math.round((1 - blob.size / _origFile.size) * 100);
        showResult('ic-result',
          `✅ ${fmtSize(_origFile.size)} → ${fmtSize(blob.size)} <b style="color:var(--accent)">(-${pct}%)</b>\n` +
          `<a href="${href}" download="${escHtml(name)}" class="dl-link">⬇️ Descargar imagen</a>`
        );
        const a = document.createElement('a'); a.href = href; a.download = name; a.click();
        Audio.success();
      }, 'image/jpeg', q);
    };
    img.src = URL.createObjectURL(_origFile);
  }

  async function _compressBatch() {
    const q = document.getElementById('ic-q').value / 100;
    const btn = document.getElementById('ic-go-btn');
    btn.disabled = true;
    toggleLoader('ic-batch-loader', true);
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
      const zip = new JSZip();
      const usedNames = new Set();
      let totalOrig = 0, totalOut = 0, kept = 0;
      for (const f of _icFiles) {
        if (_icNotImage(f)) throw new Error(`${f.name} no es una imagen (JPG, PNG o WEBP)`);
        let blob = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => { const c = _drawOpaque(img); c.toBlob(resolve, 'image/jpeg', q); };
          img.onerror = () => reject(new Error(`no pudimos abrir ${f.name} como imagen`));
          img.src = URL.createObjectURL(f);
        });
        // si comprimida pesa más, va la original tal cual (con su formato)
        let name = f.name.replace(/\.[^.]+$/, '.jpg');
        if (blob.size >= f.size) { blob = f; name = f.name; kept++; }
        totalOrig += f.size;
        totalOut += blob.size;
        if (usedNames.has(name)) {
          const m = name.match(/^(.*?)(\.[^.]+)?$/);
          let i = 2;
          while (usedNames.has(`${m[1]}-${i}${m[2] || ''}`)) i++;
          name = `${m[1]}-${i}${m[2] || ''}`;
        }
        usedNames.add(name);
        zip.file(name, blob);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zipBlob);
      a.download = 'taro-comprimidas.zip';
      a.click();
      const pct = Math.round((1 - totalOut / totalOrig) * 100);
      showResult('ic-result',
        `✅ ${_icFiles.length} imágenes comprimidas · ${fmtSize(totalOrig)} → ${fmtSize(totalOut)} ${pct > 0 ? '<b style="color:var(--accent)">(-'+pct+'%)</b>' : ''}\n` +
        `Se descargaron en un .zip` +
        (kept ? `\n${kept === 1 ? '1 ya estaba liviana y quedó' : kept + ' ya estaban livianas y quedaron'} como estaba${kept === 1 ? '' : 'n'}.` : '')
      );
      Audio.success();
    } catch (e) {
      showResult('ic-result', '❌ ' + _errHtml(e), true);
      Audio.error();
    }
    toggleLoader('ic-batch-loader', false);
    btn.disabled = false;
  }

  // ── img convert ──
  function previewConvertFiles() {
    const files = document.getElementById('cv-file').files;
    const wrap = document.getElementById('cv-previews');
    wrap.innerHTML = '';
    Array.from(files).forEach(f => {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(f);
      img.style.cssText = 'width:60px;height:60px;object-fit:cover;border-radius:6px;border:1.5px solid var(--border)';
      img.title = f.name;
      wrap.appendChild(img);
    });
  }

  // cuando el navegador no puede abrir lo que se eligió (no es una imagen, o es un formato
  // como HEIC que Chrome no lee) avisamos en vez de no hacer nada
  const IMG_OPEN_ERR = 'no es una imagen o es un formato que este navegador no abre (si es una foto HEIC del iPhone, pasala antes por «Convertir HEIC a JPG»)';
  function _imgNameOk(prefix, f) {
    const el = document.getElementById(prefix + '-name'); if (!el) return;
    el.textContent = f.name; el.removeAttribute('role'); el.classList.remove('file-drop__name--err');
  }
  function _imgLoadFail(prefix, f, infoId) {
    const el = document.getElementById(prefix + '-name');
    const msg = `No se pudo abrir ${f.name}: ${IMG_OPEN_ERR}.`;
    if (el) { el.textContent = msg; el.setAttribute('role', 'alert'); el.classList.add('file-drop__name--err'); }
    else UI.showToast(msg);
    if (infoId) { const info = document.getElementById(infoId); if (info) info.style.display = 'none'; }
    Audio.error();
  }

  function convertImg() {
    const files = document.getElementById('cv-file').files;
    const fmt = document.getElementById('cv-fmt').value;
    if (!files.length) return;
    const ext = fmt === 'image/jpeg' ? 'jpg' : fmt.split('/')[1];
    const res = document.getElementById('cv-result');
    res.innerHTML = `<p style="font-size:.78rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.5rem">Listo — ${files.length} archivo(s):</p>`;
    Array.from(files).forEach(f => {
      const img = new Image();
      img.onload = () => {
        const c = fmt === 'image/jpeg' ? _drawOpaque(img) : document.createElement('canvas');
        if (fmt !== 'image/jpeg') {
          c.width = img.width; c.height = img.height;
          c.getContext('2d').drawImage(img, 0, 0);
        }
        c.toBlob(blob => {
          const name = f.name.replace(/\.[^.]+$/, '.' + ext);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = name;
          a.className = 'dl-link';
          a.style.cssText = 'margin:.25rem .25rem 0 0;display:inline-block';
          a.textContent = `⬇️ ${name}`;
          res.appendChild(a);
          Audio.success();
        }, fmt);
      };
      img.onerror = () => {
        const p = document.createElement('p');
        p.className = 'file-drop__name--err';
        p.setAttribute('role', 'alert');
        p.style.cssText = 'font-size:.78rem;margin:.3rem 0';
        p.textContent = `⚠️ ${f.name}: ${IMG_OPEN_ERR}.`;
        res.appendChild(p);
        Audio.error();
      };
      img.src = URL.createObjectURL(f);
    });
  }

  // ── img pdf ──
  function previewPdfFiles() {
    const files = document.getElementById('ipdf-file').files;
    const wrap = document.getElementById('ipdf-previews');
    wrap.innerHTML = '';
    Array.from(files).forEach((f, i) => {
      const div = document.createElement('div');
      div.style.cssText = 'position:relative;display:inline-block';
      const img = document.createElement('img');
      img.src = URL.createObjectURL(f);
      img.style.cssText = 'width:60px;height:60px;object-fit:cover;border-radius:6px;border:1.5px solid var(--border)';
      const num = document.createElement('span');
      num.textContent = i + 1;
      num.style.cssText = 'position:absolute;bottom:2px;right:4px;font-size:.62rem;font-family:var(--mono);color:#fff;text-shadow:0 0 3px #000';
      div.appendChild(img); div.appendChild(num);
      wrap.appendChild(div);
    });
  }

  async function imgToPdf() {
    const files = document.getElementById('ipdf-file').files; if (!files.length) return;
    toggleLoader('ipdf-loader', true);
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF(); let first = true;
      const skipped = [];
      for (const f of Array.from(files)) {
        await new Promise(resolve => {
          const img = new Image();
          // antes, una imagen que no abría dejaba el "generando" girando para siempre
          img.onerror = () => { skipped.push(f.name); resolve(); };
          img.onload = () => {
            const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight();
            const ratio = Math.min(pw/img.width, ph/img.height);
            const w = img.width*ratio, h = img.height*ratio;
            if (!first) pdf.addPage(); first = false;
            const c = _drawOpaque(img);
            pdf.addImage(c.toDataURL('image/jpeg',.85),'JPEG',(pw-w)/2,(ph-h)/2,w,h);
            resolve();
          };
          img.src = URL.createObjectURL(f);
        });
      }
      toggleLoader('ipdf-loader', false);
      const ok = files.length - skipped.length;
      if (!ok) throw new Error(`ninguno de los archivos se pudo abrir: ${IMG_OPEN_ERR}`);
      const blob = pdf.output('blob'), href = URL.createObjectURL(blob);
      const note = skipped.length ? `<br><span class="file-drop__name--err" role="alert" style="font-size:.78rem">⚠️ Quedaron afuera ${skipped.map(_escHtml).join(', ')}: ${IMG_OPEN_ERR}.</span>` : '';
      document.getElementById('ipdf-result').innerHTML =
        `✅ PDF con ${ok} página${ok === 1 ? '' : 's'}<br><a href="${href}" download="${_escHtml(_outName(files[0], 'imagenes', 'pdf'))}" class="dl-link">⬇️ Descargar PDF</a>${note}`;
      Audio.success();
    } catch(e) {
      toggleLoader('ipdf-loader', false);
      document.getElementById('ipdf-result').innerHTML = `<span class="file-drop__name--err" role="alert">❌ ${_errHtml(e)}</span>`;
      Audio.error();
    }
  }

  // ── video preview & compress (ffmpeg.wasm, ver _loadFFmpeg más arriba) ──
  let _vcDuration = 0, _vcTargetBps = null;
  const VC_LARGE_FILE_BYTES = 350 * 1024 * 1024; // a partir de aquí avisamos que puede trabar el navegador
  const VC_QUALITY_APPROX_BPS = { 23: 3000000, 28: 1500000, 32: 800000, 36: 400000 }; // solo para la estimación, no se usa para codificar

  function previewVideo() {
    const f = document.getElementById('vc-file').files[0]; if (!f) return;
    _vcTargetBps = null;
    const targetInput = document.getElementById('vc-target-mb');
    if (targetInput) targetInput.value = '';
    document.getElementById('vc-progress-wrap').style.display = 'none';
    document.getElementById('vc-result').innerHTML = '';
    document.getElementById('vc-result').style.display = 'none';
    const warn = document.getElementById('vc-size-warning');
    if (warn) warn.style.display = f.size > VC_LARGE_FILE_BYTES ? 'block' : 'none';
    const video = document.getElementById('vc-orig-video');
    video.src = URL.createObjectURL(f);
    document.getElementById('vc-video-preview').style.display = 'block';
    video.onloadedmetadata = () => {
      _vcDuration = video.duration;
      document.getElementById('vc-orig-info').textContent =
        `${fmtSize(f.size)} · ${video.videoWidth}×${video.videoHeight} · ${fmtDur(video.duration)}`;
      vcUpdateEstimate();
    };
  }

  function vcUpdateEstimate() {
    const el = document.getElementById('vc-estimate'); if (!el) return;
    if (!_vcDuration) { el.textContent = ''; return; }
    const scale = parseFloat(document.getElementById('vc-scale').value);
    if (_vcTargetBps != null) {
      const estimatedBytes = ((_vcTargetBps + 128000) * _vcDuration) / 8;
      el.textContent = `Tamaño objetivo: ~${fmtSize(estimatedBytes)} (aproximado, el resultado real depende del contenido)`;
      return;
    }
    const crf = document.getElementById('vc-quality').value;
    const approxBps = (VC_QUALITY_APPROX_BPS[crf] || 1500000) * scale;
    const estimatedBytes = (approxBps * _vcDuration) / 8;
    const f = document.getElementById('vc-file')?.files?.[0];
    // un video que ya es liviano no se achica con calidad alta: se avisa antes de
    // que la persona espere la compresión para nada
    if (f && estimatedBytes >= f.size) {
      el.textContent = `Este video ya es liviano (${fmtSize(f.size)}): con estos ajustes probablemente no se achique. Probá con menos escala o calidad.`;
      return;
    }
    el.textContent = `Tamaño estimado: ~${fmtSize(estimatedBytes)} (aproximado, depende del contenido del video)`;
  }

  function vcQualityChanged() {
    _vcTargetBps = null; // el usuario eligió una calidad manual, descarta el tamaño objetivo
    const targetInput = document.getElementById('vc-target-mb');
    if (targetInput) targetInput.value = '';
    vcUpdateEstimate();
  }

  function vcApplyTarget() {
    const val = parseFloat(document.getElementById('vc-target-mb').value);
    if (!val || !_vcDuration) { _vcTargetBps = null; vcUpdateEstimate(); return; }
    const targetBytes = val * 1024 * 1024;
    const audioBps = 128000;
    let videoBps = Math.round((targetBytes * 8) / _vcDuration) - audioBps;
    videoBps = Math.max(100000, Math.min(8000000, videoBps)); // rango razonable de bitrate de video
    _vcTargetBps = videoBps;
    vcUpdateEstimate();
  }

  function _vcSetBtnBusy(busy) {
    const btn = document.getElementById('vc-btn'); if (!btn) return;
    btn.disabled = busy;
    btn.textContent = busy ? 'Procesando...' : '🎬 Comprimir a MP4';
  }

  function _vcSetProgress(pct, label) {
    const bar = document.getElementById('vc-progress-bar');
    const pctEl = document.getElementById('vc-progress-pct');
    const lblEl = document.getElementById('vc-progress-label');
    if (bar) bar.style.width = pct + '%';
    if (pctEl) pctEl.textContent = pct + '%';
    if (lblEl && label) lblEl.textContent = label;
  }

  // Lee lo que ffmpeg dice del archivo de entrada (pistas, duración, fps) para
  // elegir a mano qué pistas usar. Los videos del iPhone traen pistas extra
  // (metadatos, y en los modelos nuevos audio espacial "apac" que ffmpeg no
  // puede leer); dejar que ffmpeg elija solo puede terminar en un archivo sin
  // audio o roto.
  function _vcParseProbe(lines) {
    const streams = []; let duration = 0;
    for (const l of lines) {
      const d = l.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (d) duration = (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]);
      const m = l.match(/Stream #0:(\d+)[^:]*:\s*(Video|Audio):\s*([^\s,]+)/);
      if (m) streams.push({ idx: +m[1], type: m[2], codec: m[3], line: l });
    }
    const video = streams.find(x => x.type === 'Video' && x.codec !== 'none' && !/attached pic/i.test(x.line));
    const audio = streams.find(x => x.type === 'Audio' && x.codec !== 'none');
    const fpsM = video && video.line.match(/([\d.]+)\s*fps/);
    return {
      duration, video, audio,
      fps: fpsM ? parseFloat(fpsM[1]) : 0,
      hadAudio: streams.some(x => x.type === 'Audio'),
    };
  }

  // Del log del final de ffmpeg ("frame= 240 ... video:4284kB audio:125kB"):
  // cuántos cuadros y cuánto audio quedaron de verdad en el archivo.
  function _vcParseStats(lines) {
    let frames = null, audioKB = null;
    for (const l of lines) {
      const f = l.match(/frame=\s*(\d+)/); if (f) frames = +f[1];
      const a = l.match(/audio:\s*([\d.]+)\s*[kK]i?B/); if (a) audioKB = parseFloat(a[1]);
    }
    return { frames, audioKB };
  }

  async function compressVid() {
    const f = document.getElementById('vc-file').files[0]; if (!f) return;
    if (IS_EXTENSION) {
      document.getElementById('vc-result').innerHTML =
        `<span style="color:var(--danger-fg)">Esta herramienta no está disponible dentro de la extensión — abrila en <a href="${SITE_BASE}" target="_blank">tarotools.is-a.dev</a>.</span>`;
      document.getElementById('vc-result').style.display = 'block';
      return;
    }

    _vcSetBtnBusy(true);
    toggleLoader('vc-loader', true);
    document.getElementById('vc-progress-wrap').style.display = 'block';
    _vcSetProgress(0, 'Cargando motor de compresión...');
    document.getElementById('vc-result').style.display = 'none';
    document.getElementById('vc-result').innerHTML = '';

    const inputName  = 'input' + (f.name.match(/\.[a-zA-Z0-9]+$/)?.[0] || '.mp4');
    const outputName = 'output.mp4';
    let ffmpeg = null, onProgress = null, onLog = null;

    try {
      ffmpeg = await _loadFFmpeg();
      toggleLoader('vc-loader', false);

      onProgress = ({ progress }) => {
        // progress puede venir fuera de [0,1] en algún frame suelto; se acota.
        const pct = Math.max(0, Math.min(99, Math.round((progress || 0) * 100)));
        _vcSetProgress(pct, 'Comprimiendo...');
      };
      ffmpeg.on('progress', onProgress);
      if (!window.__fflogOn) { window.__fflogOn = 1; ffmpeg.on('log', ({ message }) => { (window.__fflog = window.__fflog || []).push(message); if (window.__fflog.length > 400) window.__fflog.shift(); }); }
      window.__fflog = [];

      await ffmpeg.writeFile(inputName, await _ffmpegFetchFile(f));

      // 1) mirar qué pistas trae (ffmpeg -i sin salida termina con error, es normal)
      _vcSetProgress(0, 'Leyendo el video...');
      const logLines = [];
      onLog = ({ message }) => { logLines.push(message); if (logLines.length > 2000) logLines.splice(0, 500); };
      ffmpeg.on('log', onLog);
      try { await ffmpeg.exec(['-hide_banner', '-i', inputName]); } catch (e) {}
      const info = _vcParseProbe(logLines);
      if (!info.video) throw new Error('No se encontró una imagen de video que se pueda leer en ese archivo. Puede que no sea un video o que use un formato que no se soporta (probá con MP4 o MOV).');
      if (info.hadAudio && !info.audio) throw new Error('El audio de este video está en un formato que el navegador no puede leer (pasa, por ejemplo, con el audio espacial de los iPhone nuevos). Para no darte un video mudo, no lo comprimí. Probá con un video grabado sin audio espacial.');

      const scale = parseFloat(document.getElementById('vc-scale').value);
      const crf   = document.getElementById('vc-quality').value;
      // pistas elegidas a mano: la primera imagen y el primer audio que se puedan
      // leer; sin pistas de datos, subtítulos ni capítulos (los MOV del iPhone traen varias)
      const args = ['-i', inputName, '-map', `0:${info.video.idx}`];
      if (info.audio) args.push('-map', `0:${info.audio.idx}`);
      args.push('-dn', '-sn', '-map_chapters', '-1');
      if (scale !== 1) {
        // trunc(...)*2 para asegurar dimensiones pares, requisito de libx264 en yuv420p
        args.push('-vf', `scale=trunc(iw*${scale}/2)*2:trunc(ih*${scale}/2)*2`);
      }
      // cámara lenta o 60 fps: se baja a 30 cuadros fijos. Pesa menos, tarda
      // mucho menos en el navegador y el reproductor no se traba con los
      // tiempos irregulares de los videos del celu
      if (info.fps > 31) args.push('-r', '30');
      args.push('-c:v', 'libx264', '-preset', 'veryfast');
      if (_vcTargetBps != null) {
        const bps = _vcTargetBps;
        args.push('-b:v', String(bps), '-maxrate', String(Math.round(bps * 1.5)), '-bufsize', String(bps * 2));
      } else {
        args.push('-crf', String(crf));
      }
      args.push('-pix_fmt', 'yuv420p');
      if (info.audio) args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
      else args.push('-an');
      args.push('-movflags', '+faststart', outputName);

      // 2) comprimir
      _vcSetProgress(0, 'Comprimiendo...');
      logLines.length = 0;
      const ret = await ffmpeg.exec(args);
      if (ret !== 0) throw new Error('No se pudo procesar este video. Puede estar dañado o usar un formato que no se soporta (probá con MP4, MOV o WEBM).');

      // 3) revisar que no haya salido roto antes de ofrecerlo
      const stats = _vcParseStats(logLines);
      const fpsOut = Math.min(info.fps || 30, 30);
      if (stats.frames != null && info.duration > 1 && stats.frames < Math.max(2, info.duration * fpsOut * 0.5)) {
        throw new Error('El video comprimido salió trabado (casi sin movimiento), así que no te lo doy. Probá con una escala más chica o un video más corto.');
      }
      if (info.audio && stats.audioKB === 0) {
        throw new Error('El video comprimido salió sin audio, así que no te lo doy. Probá de nuevo o con otro video.');
      }

      const data = await ffmpeg.readFile(outputName);
      const blob = new Blob([data.buffer], { type: 'video/mp4' });

      _vcSetProgress(100, 'Listo');
      const pct = Math.round((1 - blob.size / f.size) * 100);
      const res = document.getElementById('vc-result');
      res.style.display = 'block';
      res.className = 'result-area'; // por si antes había quedado en rojo por un error
      // igual que con el audio: nunca ofrecer un archivo más pesado que el original
      if (blob.size >= f.size) {
        res.innerHTML = `Tu video ya estaba bien comprimido: con estos ajustes pesaría ${fmtSize(blob.size)}, ` +
          `igual o más que el original (${fmtSize(f.size)}). Probá con una escala más chica o menos calidad, o quedate con el que tenés.`;
        return;
      }
      const name = f.name.replace(/\.[^.]+$/, '') + '-comprimido.mp4';
      const outUrl = URL.createObjectURL(blob);
      res.innerHTML =
        `✅ ${fmtSize(f.size)} → ${fmtSize(blob.size)} <b style="color:var(--accent)">(-${pct}%)</b><br>` +
        `<small style="color:var(--fg3)">MP4 · H.264 ${info.audio ? '+ AAC (con audio)' : '(el original no tenía audio)'}${info.fps > 31 ? ' · 30 cuadros por segundo' : ''}</small><br>` +
        `<video src="${outUrl}" controls playsinline preload="metadata" aria-label="Vista previa del video comprimido" style="display:block;width:100%;max-height:240px;margin:var(--space-2) 0;background:var(--bg3);border-radius:var(--radius-sm)"></video>` +
        `<a href="${outUrl}" download="${escHtml(name)}" class="dl-link">⬇️ Descargar .MP4</a>`;
      Audio.success();
    } catch (e) {
      toggleLoader('vc-loader', false);
      document.getElementById('vc-result').style.display = 'block';
      document.getElementById('vc-result').className = 'result-area is-error';
      document.getElementById('vc-result').innerHTML =
        `<span role="alert">❌ ${_errHtml(e, 'No se pudo comprimir el video.')}</span><br>` +
        `<small style="color:var(--fg3)">Podés volver a intentar con el botón de arriba — si el archivo es muy grande o el navegador se quedó sin memoria, probá con un video más corto o una escala menor.</small>`;
      Audio.error();
    } finally {
      if (ffmpeg && onProgress) { try { ffmpeg.off('progress', onProgress); } catch(e) {} }
      if (ffmpeg && onLog) { try { ffmpeg.off('log', onLog); } catch(e) {} }
      if (ffmpeg) {
        try { await ffmpeg.deleteFile(inputName); } catch(e) {}
        try { await ffmpeg.deleteFile(outputName); } catch(e) {}
      }
      _vcSetBtnBusy(false);
    }
  }

  // ── audio preview & compress ──
  /* (2026-12-23) Antes devolvía siempre WAV, que pesa más que un MP3: con un
     MP3 normal el "comprimido" salía ~11 veces más pesado. Ahora codifica a
     MP3 con lamejs (JS puro, ~150 KB, sin servidor). */
  let _acFile = null, _acLevel = 'normal';
  const AC_LEVELS = {
    voice:  { kbps: 48,  sr: 22050, mono: true,  label: 'Liviano: mono, 48 kbps. Ideal para voz, audios y clases.' },
    normal: { kbps: 128, sr: 44100, mono: false, label: 'Recomendado: 128 kbps. Música que suena bien y pesa poco.' },
    high:   { kbps: 192, sr: 44100, mono: false, label: 'Alta: 192 kbps. Casi igual al original, pesa un poco más.' },
  };

  function previewAudio() {
    const f = document.getElementById('ac-file').files[0]; if (!f) return;
    _acFile = f;
    document.getElementById('ac-result').innerHTML = '';
    const audio = document.getElementById('ac-orig-audio');
    audio.src = URL.createObjectURL(f);
    document.getElementById('ac-audio-preview').style.display = 'block';
    audio.onloadedmetadata = () => {
      document.getElementById('ac-orig-info').textContent =
        `${fmtSize(f.size)} · ${fmtDur(audio.duration)}`;
      _updateAudioEstimate();
    };
  }

  function acSetLevel(level) {
    if (level) _acLevel = level;
    Object.keys(AC_LEVELS).forEach(k => {
      const b = document.getElementById('ac-lvl-' + k);
      if (!b) return;
      b.classList.toggle('active', k === _acLevel);
      b.setAttribute('aria-checked', k === _acLevel ? 'true' : 'false');
    });
    _updateAudioEstimate();
  }

  function _updateAudioEstimate() {
    const el = document.getElementById('ac-estimate');
    if (!el) return;
    const lvl = AC_LEVELS[_acLevel];
    const audio = document.getElementById('ac-orig-audio');
    if (!audio || !audio.duration || !_acFile) { el.textContent = lvl.label; return; }
    const est = audio.duration * lvl.kbps * 1000 / 8;
    let txt = `${lvl.label} Va a pesar unos ${fmtSize(est)}.`;
    if (est >= _acFile.size * 0.9) txt += ' Tu archivo ya pesa eso o menos: probá con Liviano.';
    el.textContent = txt;
  }

  function _floatToInt16(f) {
    const o = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const v = Math.max(-1, Math.min(1, f[i]));
      o[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    return o;
  }

  async function compressAudio() {
    const f = _acFile || document.getElementById('ac-file').files[0]; if (!f) return;
    const btn = document.getElementById('ac-btn');
    if (btn) btn.disabled = true;
    const res = document.getElementById('ac-result');
    res.innerHTML = '';
    toggleLoader('ac-loader', true);
    const loaderTxt = document.querySelector('#ac-loader .loader__txt');
    const setTxt = t => { if (loaderTxt) loaderTxt.textContent = t; };
    let ac2 = null;
    try {
      const lvl = AC_LEVELS[_acLevel];
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js');
      setTxt('⏳ leyendo el audio...');
      ac2 = new AudioContext();
      const decoded = await ac2.decodeAudioData(await f.arrayBuffer());
      const ch = lvl.mono || decoded.numberOfChannels < 2 ? 1 : 2;
      const offCtx = new OfflineAudioContext(ch, Math.ceil(decoded.duration * lvl.sr), lvl.sr);
      const src = offCtx.createBufferSource();
      src.buffer = decoded; src.connect(offCtx.destination); src.start();
      const rendered = await offCtx.startRendering();
      const left = _floatToInt16(rendered.getChannelData(0));
      const right = ch === 2 ? _floatToInt16(rendered.getChannelData(1)) : null;
      const enc = new lamejs.Mp3Encoder(ch, lvl.sr, lvl.kbps);
      const parts = [];
      const BLOCK = 1152, total = left.length;
      for (let i = 0; i < total; i += BLOCK) {
        const buf = right
          ? enc.encodeBuffer(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK))
          : enc.encodeBuffer(left.subarray(i, i + BLOCK));
        if (buf.length) parts.push(new Uint8Array(buf));
        if ((i / BLOCK) % 200 === 0) {
          setTxt(`⏳ convirtiendo a MP3... ${Math.round(i / total * 100)}%`);
          await new Promise(r => setTimeout(r)); // deja respirar a la página
        }
      }
      const end = enc.flush();
      if (end.length) parts.push(new Uint8Array(end));
      const mp3 = new Blob(parts, { type: 'audio/mpeg' });
      toggleLoader('ac-loader', false);
      const info = `${ch === 1 ? 'Mono' : 'Estéreo'} · ${lvl.kbps} kbps · MP3`;
      if (mp3.size >= f.size) {
        res.innerHTML = `<div class="result-area">Tu audio ya estaba bien comprimido: en MP3 a ${lvl.kbps} kbps pesaría ${fmtSize(mp3.size)}, igual o más que el original (${fmtSize(f.size)}).` +
          `<br><small class="pc-hint">${_acLevel === 'voice' ? 'Este archivo ya es muy liviano.' : 'Probá con Liviano.'}</small></div>`;
        Audio.success();
        return;
      }
      const pct = Math.round((1 - mp3.size / f.size) * 100);
      const name = f.name.replace(/\.[^.]+$/, '') + '-comprimido.mp3';
      res.innerHTML =
        `<div class="result-area">✅ ${fmtSize(f.size)} → ${fmtSize(mp3.size)} <b style="color:var(--accent)">(-${pct}%)</b><br>` +
        `<small class="pc-hint">${info}</small><br>` +
        `<audio controls src="${URL.createObjectURL(mp3)}" style="width:100%;margin:.4rem 0" aria-label="Escuchar el audio comprimido"></audio>` +
        `<a href="${URL.createObjectURL(mp3)}" download="${escHtml(name)}" class="dl-link">⬇️ Descargar .MP3</a></div>`;
      Audio.success();
    } catch (e) {
      toggleLoader('ac-loader', false);
      // el navegador tira "Unable to decode audio data" en inglés cuando no es un audio que sepa leer
      const bad = e && (e.name === 'EncodingError' || /decode/i.test(e.message || ''));
      const msg = bad ? 'No se pudo leer ese archivo como audio: puede que no sea un audio o que tu navegador no entienda ese formato. Probá con MP3, WAV, M4A u OGG.' : (e.message || 'No se pudo leer este audio.');
      res.innerHTML = `<div class="result-area is-error" role="alert">❌ ${escHtml(msg)}${bad ? '' : _retryBtn('ToolFn.compressAudio()')}</div>`;
      Audio.error();
    } finally {
      setTxt('⏳ procesando audio...');
      if (ac2 && ac2.close) ac2.close();
      if (btn) btn.disabled = false;
    }
  }

  // ── pdf to text ──
  async function pdfToText() {
    const f = document.getElementById('pdf-file').files[0]; if (!f) return;
    toggleLoader('pdf-loader', true);
    const result = document.getElementById('pdf-result'); result.style.display = 'none';
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
      pdfjsLib.GlobalWorkerOptions.workerSrc = _cdnOrLocal('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js');
      const pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise;
      let text = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const pg = await pdf.getPage(i);
        const ct = await pg.getTextContent();
        // respeta los saltos de línea del PDF (antes salía toda la página en un solo párrafo)
        text += ct.items.map(s => s.str + (s.hasEOL ? '\n' : ' ')).join('')
          .replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim() + '\n\n';
      }
      toggleLoader('pdf-loader', false);
      result.style.display = 'block';
      result.className = 'result-area'; // por si antes había quedado en rojo por un error
      const status = document.getElementById('pdf-status');
      if (text.trim()) {
        result.textContent = text.trim();
        showCopyBtn('pdf-result', `() => document.getElementById('pdf-result').textContent`);
        if (status) status.textContent = `Listo: texto extraído de ${pdf.numPages} ${pdf.numPages === 1 ? 'página' : 'páginas'}.`;
        Audio.success();
      } else {
        // estado vacío: casi siempre es un PDF escaneado, que necesita OCR
        result.innerHTML = 'No encontré texto en este PDF: parece escaneado (las páginas son fotos). ' +
          '<a href="/imagen-a-texto" onclick="event.preventDefault();Tools.openToolBySlug(\'imagen-a-texto\')">Probá con Escanear texto (foto o PDF)</a>, que lee el texto de las imágenes.';
        const copy = document.getElementById('pdf-result-copy'); if (copy) copy.style.display = 'none';
        if (status) status.textContent = 'No se encontró texto: parece un PDF escaneado.';
      }
    } catch(e) {
      toggleLoader('pdf-loader', false);
      const copy = document.getElementById('pdf-result-copy'); if (copy) copy.style.display = 'none';
      const msg = e && e.name === 'PasswordException' ? 'Este PDF tiene contraseña: hay que sacársela para poder leerlo.'
        : e && e.name === 'InvalidPDFException' ? 'Ese archivo no es un PDF o está dañado.'
        : _errHtml(e);
      showResult('pdf-result', '❌ ' + msg, true); Audio.error();
    }
  }

// ── descargador (cobalt) ──
  // Plataformas que andan hoy con netlify/functions/cobalt.js (fallback a una
  // instancia comunitaria, probadas a mano). Es la única lista: de acá salen los
  // chips de la herramienta y los mensajes. Si una deja de andar, sacarla de acá
  // y del texto de la tarjeta (b11 en I18n, es/en/pt).
  const DL_PLATFORMS = [
    { name:'TikTok',      icon:'🎵', hosts:['tiktok.com'] },
    { name:'Instagram',   icon:'📸', hosts:['instagram.com'] },
    { name:'X (Twitter)', icon:'🐦', hosts:['x.com','twitter.com'] },
    { name:'Reddit',      icon:'🟠', hosts:['reddit.com','redd.it'] },
    { name:'SoundCloud',  icon:'☁️', hosts:['soundcloud.com'] },
  ];
  // YouTube bloquea las descargas desde servidores tipo Netlify y las instancias
  // públicas de cobalt que lo soportan piden captcha (probado 2026-12-08 y 2026-12-23).
  // Un link de acá no se manda al servidor: se explica por qué no anda.
  const DL_YT_HOSTS = ['youtube.com','youtu.be','youtube-nocookie.com'];
  const DL_NAMES = DL_PLATFORMS.map(p => p.name.replace(/ \(.*\)$/, ''));
  const _dlJoin = conj => DL_NAMES.slice(0, -1).join(', ') + ` ${conj} ` + DL_NAMES[DL_NAMES.length - 1];
  const DL_NAMES_TXT = _dlJoin('y');    // "anda con TikTok, … y SoundCloud"
  const DL_NAMES_OR  = _dlJoin('o');    // "si está en TikTok, … o SoundCloud"

  function dlPlatforms() { return DL_PLATFORMS; }

  function _dlHostIn(hostname, list) {
    const h = hostname.toLowerCase().replace(/^www\./, '');
    return list.some(d => h === d || h.endsWith('.' + d));
  }

  // { kind: 'empty' | 'invalid' | 'youtube' | 'known' | 'other', url, platform }
  function _dlParse(raw) {
    const val = (raw || '').trim();
    if (!val) return { kind:'empty' };
    let u = null;
    try { u = new URL(val); } catch (e) {
      // la gente pega "tiktok.com/..." sin el https:// — se lo agregamos
      if (/^[\w-]+(\.[\w-]+)+\//.test(val)) { try { u = new URL('https://' + val); } catch (e2) {} }
    }
    if (!u || !/^https?:$/.test(u.protocol)) return { kind:'invalid' };
    if (_dlHostIn(u.hostname, DL_YT_HOSTS)) return { kind:'youtube', url:u.href };
    const platform = DL_PLATFORMS.find(p => _dlHostIn(u.hostname, p.hosts));
    return { kind: platform ? 'known' : 'other', url:u.href, platform };
  }

  function _dlHint(text, tone) {
    const el = document.getElementById('dl-url-hint'); if (!el) return;
    el.textContent = text;
    el.className = 'dl-hint' + (tone ? ' dl-hint--' + tone : '');
  }

  // mensaje honesto para YouTube: no es un error del usuario, así que va con el
  // estilo de aviso neutro y no con el rojo de error
  function _dlShowYoutube() {
    const el = document.getElementById('dl-result'); if (!el) return;
    el.className = 'result-area dl-notice';
    el.innerHTML =
      `<p class="dl-notice__title"><span aria-hidden="true">▶️</span> YouTube por ahora no se puede</p>` +
      `<p>YouTube bloquea las descargas que pasan por servicios como este, y todavía no hay una forma gratis y confiable de esquivarlo. No es tu link: es YouTube.</p>` +
      `<p>Si el mismo video está en ${DL_NAMES_OR}, pegá ese link y anda.</p>`;
  }

  function _dlClearResult() {
    const el = document.getElementById('dl-result'); if (!el) return;
    el.className = 'dl-result';
    el.innerHTML = '';
  }

  let _dlDebounce, _dlLastUrl = '';
  function dlValidateUrl() {
    clearTimeout(_dlDebounce);
    _dlDebounce = setTimeout(() => {
      const inp = document.getElementById('dl-url');
      if (!inp) return; // se cambió de herramienta antes de que corra el debounce
      const res = document.getElementById('dl-result');
      const p = _dlParse(inp.value);
      inp.removeAttribute('aria-invalid');
      // un resultado viejo (de otro link) ya no corresponde: se limpia
      if (res && res.innerHTML && inp.value.trim() !== _dlLastUrl) _dlClearResult();
      _dlLastUrl = inp.value.trim();
      if (p.kind === 'empty') { _dlHint('', ''); return; }
      if (p.kind === 'invalid') {
        inp.setAttribute('aria-invalid', 'true');
        _dlHint('Eso no parece un link. Copialo entero desde la app: empieza con https://', 'err');
      } else if (p.kind === 'youtube') {
        _dlHint('Es de YouTube, y YouTube por ahora no se puede.', 'warn');
        _dlShowYoutube();
      } else if (p.kind === 'known') {
        _dlHint(`✓ Link de ${p.platform.name}`, 'ok');
      } else {
        _dlHint('No es de las redes de arriba. Podés probar, pero puede no andar.', 'warn');
      }
    }, 300);
  }

  function dlToggleMode() {
    const isAudio = document.getElementById('dl-mode').value === 'audio';
    document.getElementById('dl-quality-col').hidden = isAudio;
    document.getElementById('dl-audio-col').hidden   = !isAudio;
    document.getElementById('dl-bitrate-col').hidden = !isAudio;
  }

  function _dlBusy(on) {
    const btn = document.getElementById('dl-btn');
    if (btn) {
      btn.disabled = on;
      btn.setAttribute('aria-busy', on ? 'true' : 'false');
      btn.textContent = on ? '⏳ Buscando…' : '⬇️ Obtener enlace de descarga';
    }
    toggleLoader('dl-loader', on);
  }

  async function cobaltDl() {
    clearTimeout(_dlDebounce);
    const p = _dlParse(document.getElementById('dl-url').value);
    if (p.kind === 'empty') {
      showResult('dl-result', '⚠️ Pegá un link para empezar.', true);
      document.getElementById('dl-url').focus();
      return;
    }
    if (p.kind === 'invalid') {
      showResult('dl-result', '⚠️ Eso no parece un link. Copialo entero desde la app: empieza con https://', true);
      document.getElementById('dl-url').focus();
      return;
    }
    if (p.kind === 'youtube') { _dlShowYoutube(); return; }
    const url = p.url;

    const mode    = document.getElementById('dl-mode').value;
    const quality = document.getElementById('dl-quality').value;
    const audiofmt = document.getElementById('dl-audiofmt')?.value || 'mp3';
    const bitrate  = document.getElementById('dl-bitrate')?.value  || '128';

    _dlBusy(true);
    _dlClearResult();

    const body = {
      url,
      downloadMode: mode,
      videoQuality: mode !== 'audio' ? quality : undefined,
      audioFormat:  mode === 'audio' ? audiofmt : undefined,
      audioBitrate: mode === 'audio' ? bitrate : undefined,
      filenameStyle: 'pretty',
    };
    // limpiar keys undefined
    Object.keys(body).forEach(k => body[k] === undefined && delete body[k]);

    const tryLater = 'Probá de nuevo en un rato.';
    const ERRORS = {
      'error.api.auth.jwt.missing':    'El servicio de descarga está pidiendo una verificación que no podemos hacer desde acá. ' + tryLater,
      'error.api.auth.key.missing':    'El servicio de descarga está pidiendo una clave que no tenemos. ' + tryLater,
      'error.api.rate_exceeded':       'Fueron muchos pedidos seguidos. Esperá unos segundos y probá de nuevo.',
      'error.api.content.too_long':    'El video es demasiado largo para procesarlo.',
      'error.api.fetch.short_link':    'No se pudo abrir el link acortado. Probá con el link completo.',
      'error.api.fetch.empty':         'No se encontró nada para bajar en ese link.',
      'error.api.fetch.fail':          'No se pudo bajar. El post puede ser privado o el link puede estar mal.',
      'error.api.link.unsupported':    `Esa plataforma no está soportada. Anda con ${DL_NAMES_TXT}.`,
      'error.api.content.video.unavailable': 'El video no está disponible: puede ser privado, estar borrado o bloqueado en tu país.',
      'error.api.content.age_restricted': 'El contenido tiene restricción de edad y no se puede bajar sin cuenta.',
      'error.proxy.fetch_failed':      'No se pudo conectar con el servicio de descarga. Puede estar caído un rato. ' + tryLater,
    };

    try {
      const r = await fetch(CONFIG.COBALT_API, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept':       'application/json',
        },
        body: JSON.stringify(body),
      });

      // si la función se cae, Netlify devuelve HTML y no JSON
      let data;
      try { data = await r.json(); }
      catch (e) { data = { status:'error', error:{ code:'error.proxy.fetch_failed' } }; }
      _dlBusy(false);

      if (!r.ok || data.status === 'error') {
        const code = data?.error?.code || '';
        const msg  = ERRORS[code] || 'No se pudo procesar ese link.';
        showResult('dl-result', `⚠️ ${escHtml(msg)}${_retryBtn('ToolFn.cobaltDl()')}`, true);
        Audio.error();
        return;
      }

      if (data.status === 'tunnel' || data.status === 'redirect') {
        const dlUrl   = data.url;
        const fname   = data.filename || 'taro-download';
        const estSize = r.headers.get('Estimated-Content-Length');
        const sizeStr = estSize ? ` · ~${fmtSize(parseInt(estSize))}` : '';
        const modeLabel = mode === 'audio' ? `${audiofmt.toUpperCase()} · ${bitrate} kbps` : `${quality === 'max' ? 'calidad máxima' : quality+'p'}`;
        showResult('dl-result',
          `✅ Listo: ${modeLabel}${sizeStr}<br>` +
          `<a href="${escHtml(safeUrl(dlUrl))}" target="_blank" rel="noopener" class="dl-link">⬇️ Descargar "${escHtml(fname)}"</a><br>` +
          `<small class="dl-small">Si no se baja solo: click derecho en el botón → "Guardar enlace como".</small>`
        );
        Audio.success();

      } else if (data.status === 'picker') {
        const items = data.picker || [];
        const pickerHtml = items.map((it, i) => {
          const thumb = it.thumb ? `<img src="${escHtml(safeUrl(it.thumb))}" class="dl-pick__thumb" alt="">` : '';
          const what = it.type === 'video' ? 'Video' : it.type === 'photo' ? 'Foto' : it.type === 'gif' ? 'GIF' : 'Archivo';
          return `<li class="dl-pick">${thumb}<span class="dl-pick__name">${what} ${i+1}</span>` +
            `<a href="${escHtml(safeUrl(it.url))}" target="_blank" rel="noopener" class="dl-link" aria-label="Descargar ${what.toLowerCase()} ${i+1}">⬇️ Bajar</a></li>`;
        }).join('');
        showResult('dl-result',
          `✅ Se encontraron ${items.length} archivos:` +
          `<ul class="dl-picks">${pickerHtml}</ul>`
        );
        Audio.success();

      } else {
        showResult('dl-result',
          `⚠️ El servicio de descarga respondió algo que no entendemos. ${tryLater}` +
          _retryBtn('ToolFn.cobaltDl()'),
          true
        );
        Audio.error();
      }

    } catch(e) {
      _dlBusy(false);
      showResult('dl-result',
        `⚠️ No se pudo conectar con el servicio de descarga. Revisá tu conexión y probá de nuevo.` +
        _retryBtn('ToolFn.cobaltDl()'),
        true
      );
      Audio.error();
    }
  }

  // ── QR (generado 100% local, sin depender de una API externa) ──
  async function _loadQrLib() {
    if (window.qrcode) return window.qrcode;
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js');
    return window.qrcode;
  }

  async function _renderQR(canvas, text, size, bg, fg) {
    const qrLib = await _loadQrLib();
    const qr = qrLib(0, 'M'); // typeNumber 0 = auto (elige el tamaño mínimo que entre)
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const margin = 2; // módulos de quiet zone
    const totalModules = count + margin * 2;
    const cell = Math.max(1, Math.floor(size / totalModules));
    const px = cell * totalModules;
    canvas.width = px; canvas.height = px;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = fg;
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
      }
    }
  }

  function liveQR() {
    clearTimeout(_qrDebounce);
    _qrDebounce = setTimeout(async () => {
      const input = document.getElementById('qr-input');
      if (!input) return; // se cambió de herramienta antes de que corra el debounce
      const txt = input.value.trim(); if (!txt) return;
      const size = parseInt(document.getElementById('qr-size').value);
      const bg   = document.getElementById('qr-bg').value;
      const fg   = document.getElementById('qr-fg').value;
      try {
        await _renderQR(document.getElementById('qr-live'), txt, size, bg, fg);
        document.getElementById('qr-preview-wrap').style.display = 'block';
      } catch(e) {
        // si no bajó la librería, no es culpa del texto: al volver a escribir se reintenta
        UI.showToast(window.qrcode ? '⚠️ Texto muy largo para un QR' : '⚠️ No se pudo cargar el generador de QR — revisá tu conexión y volvé a escribir');
      }
    }, 400);
  }

  function downloadQR() {
    const canvas = document.getElementById('qr-live');
    if (!canvas.width) return;
    canvas.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'taro-qr.png';
      a.click();
      Audio.success();
    }, 'image/png');
  }

  function shareQR() {
    const canvas = document.getElementById('qr-live');
    if (!canvas.width) return;
    canvas.toBlob(blob => _shareBlob(blob, 'taro-qr.png', 'Código QR'), 'image/png');
  }

  // ── color conv ──
  function liveColor() {
    const raw = document.getElementById('col-input').value.trim();
    try {
      let r, g, b;
      if (raw.startsWith('#')) { const h = raw.slice(1); r=parseInt(h.slice(0,2),16); g=parseInt(h.slice(2,4),16); b=parseInt(h.slice(4,6),16); }
      else if (raw.startsWith('rgb')) { [r,g,b] = raw.match(/\d+/g).map(Number); }
      if (!isNaN(r)) document.getElementById('col-preview').style.background = `rgb(${r},${g},${b})`;
    } catch(e) {}
  }

  async function pickScreenColor() {
    if (!('EyeDropper' in window)) return;
    try {
      const result = await new EyeDropper().open();
      document.getElementById('col-input').value = result.sRGBHex;
      document.getElementById('col-picker').value = result.sRGBHex;
      liveColor();
      Audio.success();
    } catch(e) { /* el usuario canceló la selección */ }
  }

  function convertColor() {
    const raw = document.getElementById('col-input').value.trim(); if (!raw) return;
    try {
      let r, g, b;
      if (raw.startsWith('#')) {
        const h = raw.slice(1).padEnd(6,'0');
        r=parseInt(h.slice(0,2),16); g=parseInt(h.slice(2,4),16); b=parseInt(h.slice(4,6),16);
      } else if (raw.startsWith('rgb')) {
        [r,g,b] = raw.match(/\d+/g).map(Number);
      } else if (raw.startsWith('hsl')) {
        let [hh,ss,ll] = raw.match(/[\d.]+/g).map(Number); ss/=100; ll/=100;
        const c=(1-Math.abs(2*ll-1))*ss, x=c*(1-Math.abs((hh/60)%2-1)), m=ll-c/2;
        let rr=0,gg=0,bb=0;
        if(hh<60){rr=c;gg=x;}else if(hh<120){rr=x;gg=c;}else if(hh<180){gg=c;bb=x;}
        else if(hh<240){gg=x;bb=c;}else if(hh<300){rr=x;bb=c;}else{rr=c;bb=x;}
        r=Math.round((rr+m)*255); g=Math.round((gg+m)*255); b=Math.round((bb+m)*255);
      } else { showResult('col-result','Formato no reconocido. Usá #hex, rgb() o hsl()',true); return; }
      const rn=r/255,gn=g/255,bn=b/255;
      const max=Math.max(rn,gn,bn),min=Math.min(rn,gn,bn);
      let h2=0,s2=0,l2=(max+min)/2;
      if(max!==min){const d=max-min;s2=l2>.5?d/(2-max-min):d/(max+min);
        h2=max===rn?(gn-bn)/d+(gn<bn?6:0):max===gn?(bn-rn)/d+2:(rn-gn)/d+4;h2=Math.round(h2*60);}
      const hex='#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('');
      document.getElementById('col-preview').style.background = hex;
      const hsl=`hsl(${h2}, ${Math.round(s2*100)}%, ${Math.round(l2*100)}%)`;
      const rgb=`rgb(${r}, ${g}, ${b})`;
      document.getElementById('col-result').style.display = 'block';
      document.getElementById('col-result').className = 'result-area';
      document.getElementById('col-result').innerHTML =
        `<b>HEX:</b> ${hex} <button class="copy-btn" onclick="UI.copyText('${hex}',this)">copiar</button>\n` +
        `<b>RGB:</b> ${rgb} <button class="copy-btn" onclick="UI.copyText('${rgb}',this)">copiar</button>\n` +
        `<b>HSL:</b> ${hsl} <button class="copy-btn" onclick="UI.copyText('${hsl}',this)">copiar</button>`;
      Audio.success();
    } catch(e) { showResult('col-result','Error al parsear. Revisá el formato.',true); Audio.error(); }
  }

  // ── case conv ──
  function convertCase(mode) {
    const txt = document.getElementById('cc-input').value; if (!txt) return;
    const transforms = [
      t => t.toUpperCase(),
      t => t.toLowerCase(),
      // \p{L} y no \w: con \w, "árbol" quedaba "áRbol" (la tilde no cuenta como letra en \w)
      t => t.replace(/[\p{L}\p{N}][^\s]*/gu, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()),
      t => t.split('').map((c,i) => i%2===0 ? c.toLowerCase() : c.toUpperCase()).join(''),
      t => t.split('').map(c => c===c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()).join(''),
    ];
    showResult('cc-result','');
    document.getElementById('cc-result').textContent = transforms[mode](txt);
    showCopyBtn('cc-result', `() => document.getElementById('cc-result').textContent`);
    Audio.success();
  }

  // ── word count ──
  const _wcSeg = (typeof Intl !== 'undefined' && Intl.Segmenter) ? new Intl.Segmenter('es', { granularity: 'grapheme' }) : null;
  function _wcChars(t) {
    if (!t) return 0;
    if (_wcSeg) { let n = 0; for (const _ of _wcSeg.segment(t)) n++; return n; }
    return [...t].length;
  }

  function updateWC() {
    const txt = document.getElementById('wc-input').value;
    const words = txt.trim() ? txt.trim().split(/\s+/).length : 0;
    const readSec = Math.ceil(words / 3.5);
    document.getElementById('wc-w').textContent  = words;
    // contar letras como las ve la persona: un emoji o una letra con tilde
    // compuesta cuentan 1 (txt.length los contaba como 2 o más)
    document.getElementById('wc-c').textContent  = _wcChars(txt);
    document.getElementById('wc-cs').textContent = _wcChars(txt.replace(/\s/g,''));
    document.getElementById('wc-l').textContent  = txt ? txt.split('\n').length : 0;
    document.getElementById('wc-p').textContent  = txt.trim() ? txt.trim().split(/\n\s*\n/).length : 0;
    document.getElementById('wc-r').textContent  = readSec < 60 ? readSec+'s' : Math.ceil(readSec/60)+'min';
  }

  // ── AI tools (Gemini proxy) ──
  async function _callGemini(prompt) {
    const r = await fetch(CONFIG.GEMINI_PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
    });
    let data;
    try { data = await r.json(); } catch(e) { throw new Error('Respuesta inválida del servidor'); }
    if (!r.ok) throw new Error(data?.error || `Error del servidor (${r.status})`);
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('La IA no devolvió ningún resultado. Probá de nuevo.');
    return text.trim();
  }

  const AI_MAX_CHARS = 6000;

  const _retryBtn = retryCall => retryCall
    ? ` <button type="button" class="btn btn--sec btn--touch btn--retry" onclick="${retryCall}">↻ Reintentar</button>`
    : '';

  async function _runAiTool({ inputId, loaderId, resultId, retryCall, buildPrompt }) {
    const txt = document.getElementById(inputId).value.trim();
    if (!txt) return;
    if (txt.length > AI_MAX_CHARS) {
      showResult(resultId, `⚠️ El texto es muy largo (${txt.length} caracteres). Probá con menos de ${AI_MAX_CHARS}.`, true);
      Audio.error();
      return;
    }
    toggleLoader(loaderId, true);
    document.getElementById(resultId).style.display = 'none';
    try {
      const out = await _callGemini(buildPrompt(txt));
      toggleLoader(loaderId, false);
      showResult(resultId, '');
      document.getElementById(resultId).textContent = out;
      showCopyBtn(resultId, `() => document.getElementById('${resultId}').textContent`);
      Audio.success();
    } catch(e) {
      toggleLoader(loaderId, false);
      showResult(resultId, `⚠️ ${escHtml(e.message)}${_retryBtn(retryCall)}`, true);
      Audio.error();
    }
  }

  function aiSummarize() {
    const lengthMap = {
      corto: 'en 2 o 3 oraciones muy breves',
      medio: 'en un párrafo corto',
      largo: 'de forma detallada pero concisa, en varios párrafos si hace falta',
    };
    const length = document.getElementById('ai-sum-len').value;
    _runAiTool({
      inputId: 'ai-sum-input', loaderId: 'ai-sum-loader', resultId: 'ai-sum-result', retryCall: 'ToolFn.aiSummarize()',
      buildPrompt: txt => `Resumí el siguiente texto en español, ${lengthMap[length]}. Devolvé únicamente el resumen, sin introducciones ni comentarios adicionales:\n\n${txt}`,
    });
  }

  function aiCorrect() {
    _runAiTool({
      inputId: 'ai-cor-input', loaderId: 'ai-cor-loader', resultId: 'ai-cor-result', retryCall: 'ToolFn.aiCorrect()',
      buildPrompt: txt => `Corregí la ortografía, gramática y puntuación del siguiente texto, manteniendo el idioma y el estilo originales. Devolvé únicamente el texto corregido, sin explicaciones ni comentarios:\n\n${txt}`,
    });
  }

  function aiTranslate() {
    const lang = document.getElementById('ai-tr-lang').value;
    _runAiTool({
      inputId: 'ai-tr-input', loaderId: 'ai-tr-loader', resultId: 'ai-tr-result', retryCall: 'ToolFn.aiTranslate()',
      buildPrompt: txt => `Traducí el siguiente texto al idioma "${lang}". Devolvé únicamente la traducción, sin explicaciones ni comentarios adicionales:\n\n${txt}`,
    });
  }

  function aiExpand() {
    _runAiTool({
      inputId: 'ai-exp-input', loaderId: 'ai-exp-loader', resultId: 'ai-exp-result', retryCall: 'ToolFn.aiExpand()',
      buildPrompt: txt => `Expandí y desarrollá el siguiente texto agregando más detalle, ejemplos y contexto, manteniendo el idioma y el tono originales. Devolvé únicamente el texto expandido, sin explicaciones ni comentarios adicionales:\n\n${txt}`,
    });
  }

  // ── base64 ──
  function b64SetMode(mode) {
    document.getElementById('b64-mode-text').classList.toggle('active', mode === 'text');
    document.getElementById('b64-mode-file').classList.toggle('active', mode === 'file');
    document.getElementById('b64-text-panel').style.display = mode === 'text' ? 'block' : 'none';
    document.getElementById('b64-file-panel').style.display = mode === 'file' ? 'block' : 'none';
    document.getElementById('b64-result').style.display = 'none';
    document.getElementById('b64-result-copy').style.display = 'none';
  }

  function b64Action(mode) {
    const txt = document.getElementById('b64-input').value; if (!txt) return;
    try {
      const out = mode==='enc' ? btoa(unescape(encodeURIComponent(txt))) : decodeURIComponent(escape(atob(txt)));
      showResult('b64-result','');
      document.getElementById('b64-result').textContent = out;
      showCopyBtn('b64-result', `() => document.getElementById('b64-result').textContent`);
      Audio.success();
    } catch(e) { showResult('b64-result','Error: texto inválido para decodificar',true); Audio.error(); }
  }

  function b64FileLoad() {
    const f = document.getElementById('b64-file').files[0]; if (!f) return;
    document.getElementById('b64-file-name').textContent = `${f.name} · ${fmtSize(f.size)}`;
    const reader = new FileReader();
    reader.onload = () => {
      showResult('b64-result', '');
      document.getElementById('b64-result').textContent = reader.result;
      showCopyBtn('b64-result', `() => document.getElementById('b64-result').textContent`);
      Audio.success();
    };
    reader.onerror = () => { showResult('b64-result','Error al leer el archivo',true); Audio.error(); };
    reader.readAsDataURL(f);
  }

  // ── hash ──
  function hashSetMode(mode) {
    document.getElementById('hash-mode-text').classList.toggle('active', mode === 'text');
    document.getElementById('hash-mode-file').classList.toggle('active', mode === 'file');
    document.getElementById('hash-text-panel').style.display = mode === 'text' ? 'block' : 'none';
    document.getElementById('hash-file-panel').style.display = mode === 'file' ? 'block' : 'none';
    document.getElementById('hash-result').style.display = 'none';
  }

  async function genHash() {
    const isFile = document.getElementById('hash-mode-file').classList.contains('active');
    const algo = document.getElementById('hash-algo').value;
    let buf;
    if (isFile) {
      const f = document.getElementById('hash-file').files[0]; if (!f) return;
      buf = await f.arrayBuffer();
    } else {
      const txt = document.getElementById('hash-input').value; if (!txt) return;
      buf = new TextEncoder().encode(txt);
    }
    const digest = await crypto.subtle.digest(algo, buf);
    const hash = Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('');
    document.getElementById('hash-result').style.display = 'block';
    document.getElementById('hash-result').textContent = hash;
    showCopyBtn('hash-result', `() => document.getElementById('hash-result').textContent`);
    Audio.success();
  }

  // ── timer with laps ──
  let timerInterval = null, timerMs = 0, timerRunning = false, lapCount = 0;
  let lastLapMs = 0;

  function timerToggle() {
    const btn = document.getElementById('timer-start');
    const lapBtn = document.getElementById('timer-lap');
    if (!btn) return;
    if (!timerRunning) {
      timerRunning = true;
      const start = Date.now() - timerMs;
      timerInterval = setInterval(() => { timerMs = Date.now() - start; _updateTimerDisplay(); }, 13);
      btn.textContent = 'Detener'; btn.style.background = 'var(--accent2)';
      if (lapBtn) lapBtn.disabled = false;
    } else {
      clearInterval(timerInterval); timerRunning = false;
      btn.textContent = 'Continuar'; btn.style.background = '';
      if (lapBtn) lapBtn.disabled = true;
    }
  }

  function timerLap() {
    if (!timerRunning) return;
    lapCount++;
    const lapTime = timerMs - lastLapMs;
    lastLapMs = timerMs;
    const lapsEl = document.getElementById('timer-laps'); if (!lapsEl) return;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:space-between;padding:.3rem .5rem;border-bottom:1px solid var(--border);font-family:var(--mono);font-size:.78rem;color:var(--fg2)';
    row.innerHTML = `<span>Lap ${lapCount}</span><span style="color:var(--fg3)">${_msToStr(lapTime)}</span><span style="color:var(--accent)">${_msToStr(timerMs)}</span>`;
    lapsEl.prepend(row);
    Audio.click();
  }

  function timerReset() {
    clearInterval(timerInterval); timerRunning = false; timerMs = 0; lapCount = 0; lastLapMs = 0;
    _updateTimerDisplay();
    const btn = document.getElementById('timer-start');
    const lapBtn = document.getElementById('timer-lap');
    if (btn) { btn.textContent = 'Iniciar'; btn.style.background = ''; }
    if (lapBtn) lapBtn.disabled = true;
    const lapsEl = document.getElementById('timer-laps');
    if (lapsEl) lapsEl.innerHTML = '';
  }

  function _msToStr(ms) {
    const mil=ms%1000, s=Math.floor(ms/1000)%60, m=Math.floor(ms/60000)%60, h=Math.floor(ms/3600000);
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(mil).padStart(3,'0')}`;
  }

  function _updateTimerDisplay() {
    const d = document.getElementById('timer-display');
    if (d) d.textContent = _msToStr(timerMs);
  }

  // Al cerrar la herramienta el cronómetro y el temporizador siguen corriendo,
  // pero al volver a abrirla se armaba de cero: decía "Iniciar" con el tiempo
  // andando (y tocarlo lo pausaba) y abría en la pestaña equivocada. Esto
  // deja los botones y la pestaña como estaban.
  function timerSyncUI() {
    _updateTimerDisplay();
    const tb = document.getElementById('timer-start'), lap = document.getElementById('timer-lap');
    if (tb && timerRunning) { tb.textContent = 'Detener'; tb.style.background = 'var(--accent2)'; if (lap) lap.disabled = false; }
    else if (tb && timerMs > 0) { tb.textContent = 'Continuar'; }
    _ctUpdateDisplay();
    const cb = document.getElementById('ct-start');
    if (cb && ctRunning) cb.textContent = 'Pausar';
    else if (cb && ctMs > 0 && ctMs < ctTotalMs) cb.textContent = 'Continuar';
    if (ctRunning || (!timerRunning && ctMs !== ctTotalMs)) timerComboTab('ct');
  }

  // ── uuid ──
  function _uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random()*16|0;
      return (c==='x' ? r : r&0x3|0x8).toString(16);
    });
  }
  function genUUIDs() {
    const count = Math.min(50, Math.max(1, parseInt(document.getElementById('uuid-count').value) || 1));
    const noDash = document.getElementById('uuid-no-dash').checked;
    document.getElementById('uuid-out').textContent =
      Array.from({ length: count }, _uuid).map(u => noDash ? u.replace(/-/g,'') : u).join('\n');
    Audio.success();
  }

  // ── ip ──
  async function fetchIP() {
    toggleLoader('ip-loader', true);
    const res = document.getElementById('ip-result'); res.style.display = 'none';
    try {
      const d = await (await fetch(CONFIG.IP_API)).json();
      toggleLoader('ip-loader', false);
      res.style.display = 'block'; res.textContent = d.ip;
      showCopyBtn('ip-result', `() => document.getElementById('ip-result').textContent`);
      Audio.success();
    } catch(e) {
      toggleLoader('ip-loader', false);
      res.style.display = 'block'; res.className = 'result-area is-error';
      res.innerHTML = `⚠️ No se pudo consultar tu IP.${_retryBtn('ToolFn.fetchIP()')}`;
      Audio.error();
    }
  }

  // ── img resize ──
  let _irFile = null, _irOrig = null, _irMode = 'px', _irDebounce = null;

  function irLoad() {
    const f = document.getElementById('ir-file').files[0]; if (!f) return;
    _irFile = f;
    document.getElementById('ir-name').textContent = f.name;
    const img = new Image();
    img.onload = () => {
      _irOrig = img;
      _irMode = 'px';
      document.getElementById('ir-w').value = img.width;
      document.getElementById('ir-h').value = img.height;
      document.getElementById('ir-lbl-w').textContent = 'Ancho (px)';
      document.getElementById('ir-lbl-h').textContent = 'Alto (px)';
      document.getElementById('ir-orig-info').textContent =
        `${img.width} × ${img.height}px · ${fmtSize(f.size)} · ${f.name}`;
      document.getElementById('ir-info').style.display = 'block';
      irPreviewLive();
    };
    img.onerror = () => { UI.showToast('ese archivo no es una imagen: probá con un JPG, PNG o WEBP'); Audio.error(); };
    img.src = URL.createObjectURL(f);
  }

  function irSetMode(mode) {
    if (!_irOrig) return;
    _irMode = mode;
    const pxBtn  = document.getElementById('ir-mode-px');
    const pctBtn = document.getElementById('ir-mode-pct');
    pxBtn.style.opacity  = mode === 'px'  ? '1' : '.5';
    pctBtn.style.opacity = mode === 'pct' ? '1' : '.5';
    if (mode === 'px') {
      document.getElementById('ir-lbl-w').textContent = 'Ancho (px)';
      document.getElementById('ir-lbl-h').textContent = 'Alto (px)';
      document.getElementById('ir-w').value = _irOrig.width;
      document.getElementById('ir-h').value = _irOrig.height;
    } else {
      document.getElementById('ir-lbl-w').textContent = 'Ancho (%)';
      document.getElementById('ir-lbl-h').textContent = 'Alto (%)';
      document.getElementById('ir-w').value = 100;
      document.getElementById('ir-h').value = 100;
    }
    irPreviewLive();
  }

  function irToggleCompress() {
    const on = document.getElementById('ir-compress').checked;
    document.getElementById('ir-q-row').style.display = on ? 'block' : 'none';
    irPreviewLive();
  }

  function _irGetDims() {
    const wVal = parseFloat(document.getElementById('ir-w').value) || 100;
    const hVal = parseFloat(document.getElementById('ir-h').value) || 100;
    if (_irMode === 'pct') {
      return {
        w: Math.round(_irOrig.width  * wVal / 100),
        h: Math.round(_irOrig.height * hVal / 100),
      };
    }
    return { w: Math.round(wVal), h: Math.round(hVal) };
  }

  function irSyncAR(changed) {
    if (!_irOrig || !document.getElementById('ir-ar').checked) { irPreviewLive(); return; }
    const ratio = _irOrig.width / _irOrig.height;
    if (changed === 'w') {
      const wVal = parseFloat(document.getElementById('ir-w').value) || 0;
      if (_irMode === 'pct') {
        document.getElementById('ir-h').value = wVal.toFixed(1);
      } else {
        document.getElementById('ir-h').value = Math.round(wVal / ratio) || '';
      }
    } else {
      const hVal = parseFloat(document.getElementById('ir-h').value) || 0;
      if (_irMode === 'pct') {
        document.getElementById('ir-w').value = hVal.toFixed(1);
      } else {
        document.getElementById('ir-w').value = Math.round(hVal * ratio) || '';
      }
    }
    irPreviewLive();
  }

  function irPreviewLive() {
    if (!_irOrig) return;
    clearTimeout(_irDebounce);
    _irDebounce = setTimeout(() => {
      const canvas = document.getElementById('ir-canvas');
      if (!canvas) return; // se cambió de herramienta antes de que corra el debounce
      const { w, h } = _irGetDims();
      if (!w || !h) return;
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(_irOrig, 0, 0, w, h);
      const infoEl = document.getElementById('ir-preview-info');
      const pctW = Math.round(w / _irOrig.width * 100);
      infoEl.textContent = `${w} × ${h}px (${pctW}%)`;
    }, 120);
  }

  function irPreset(w, h) {
    _irMode = 'px';
    document.getElementById('ir-mode-px').style.opacity  = '1';
    document.getElementById('ir-mode-pct').style.opacity = '.5';
    document.getElementById('ir-lbl-w').textContent = 'Ancho (px)';
    document.getElementById('ir-lbl-h').textContent = 'Alto (px)';
    document.getElementById('ir-w').value = w;
    document.getElementById('ir-h').value = h;
    irPreviewLive();
  }

  function irDownload() {
    if (!_irOrig) return;
    const { w, h } = _irGetDims();
    const doCompress = document.getElementById('ir-compress').checked;
    // sin "Comprimir" se mantiene el formato original (una foto JPG no pasa a
    // ser un PNG que pesa varias veces más); PNG/GIF/otros salen como PNG
    const srcType = (_irFile && _irFile.type) || '';
    const keep = srcType === 'image/jpeg' ? ['image/jpeg', 'jpg'] : srcType === 'image/webp' ? ['image/webp', 'webp'] : ['image/png', 'png'];
    const [mime, ext] = doCompress ? ['image/jpeg', 'jpg'] : keep;
    const q = doCompress ? (parseInt(document.getElementById('ir-q').value) / 100) : 0.92;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (mime === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); } // JPG no tiene transparencia
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(_irOrig, 0, 0, w, h);
    c.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const base = _irFile ? _irFile.name.replace(/\.[^.]+$/, '') : 'imagen';
      a.download = `${base}-${w}x${h}.${ext}`;
      a.click();
      Audio.success();
    }, mime, q);
  }

  // ── meta remove ──
  let _mrFile = null;

  // Lector mínimo de EXIF (JPEG/APP1) — solo los tags más relevantes para mostrarle
  // al usuario qué información personal tiene realmente la foto antes de borrarla.
  function _readExif(buf) {
    try {
      const view = new DataView(buf);
      if (view.getUint16(0) !== 0xFFD8) return null;
      let offset = 2;
      while (offset + 4 <= view.byteLength) {
        const marker = view.getUint16(offset);
        if ((marker & 0xFF00) !== 0xFF00) break;
        const segLen = view.getUint16(offset + 2);
        if (marker === 0xFFE1 && offset + 4 + 6 <= view.byteLength &&
            view.getUint32(offset + 4) === 0x45786966) {
          const tiffStart = offset + 4 + 6;
          const little = view.getUint16(tiffStart) === 0x4949;
          const get16 = o => view.getUint16(o, little);
          const get32 = o => view.getUint32(o, little);
          const ifdOffset = tiffStart + get32(tiffStart + 4);
          const entries = get16(ifdOffset);
          const NAMES = { 0x010F:'Make', 0x0110:'Model', 0x0132:'Fecha', 0x8825:'GPS' };
          const tags = {};
          for (let i = 0; i < entries; i++) {
            const eo = ifdOffset + 2 + i * 12;
            if (eo + 12 > view.byteLength) break;
            const tag = get16(eo), type = get16(eo + 2), count = get32(eo + 4);
            if (!(tag in NAMES)) continue;
            if (tag === 0x8825) { tags.GPS = true; continue; }
            if (type === 2) {
              const strOffset = count > 4 ? tiffStart + get32(eo + 8) : eo + 8;
              let str = '';
              for (let j = 0; j < count - 1 && strOffset + j < view.byteLength; j++) {
                const c = view.getUint8(strOffset + j);
                if (c === 0) break;
                str += String.fromCharCode(c);
              }
              if (str.trim()) tags[NAMES[tag]] = str.trim();
            }
          }
          return tags;
        }
        offset += 2 + segLen;
      }
      return null;
    } catch(e) { return null; }
  }

  async function mrLoad() {
    const input = document.getElementById('mr-file');
    const f = input.files[0]; if (!f) return;
    _mrFile = f;
    document.getElementById('mr-name').textContent = f.name;
    document.getElementById('mr-orig-size').textContent = fmtSize(f.size);
    const metaEl = document.getElementById('mr-orig-meta');
    metaEl.textContent = '⏳ analizando...';
    if (f.type === 'image/jpeg') {
      const exif = _readExif(await f.arrayBuffer());
      const parts = [];
      if (exif) {
        if (exif.Make || exif.Model) parts.push(`📷 ${[exif.Make, exif.Model].filter(Boolean).join(' ')}`);
        if (exif.Fecha) parts.push(`🕐 ${exif.Fecha}`);
        if (exif.GPS) parts.push('📍 ubicación GPS');
      }
      metaEl.textContent = parts.length ? `⚠️ Encontrado: ${parts.join(' · ')}` : '✓ No se detectaron metadatos EXIF';
    } else {
      metaEl.textContent = 'Los archivos PNG/WEBP no suelen incluir EXIF';
    }
    const url = URL.createObjectURL(f);
    document.getElementById('mr-before').src = url;
    document.getElementById('mr-after').style.opacity = '.5';
    // Limpiar y hacer preview de limpia
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      c.getContext('2d').drawImage(img, 0, 0);
      c.toBlob(async blob => {
        document.getElementById('mr-after').src = URL.createObjectURL(blob);
        document.getElementById('mr-after').style.opacity = '1';
        // el tamaño que se muestra es el del archivo que de verdad se va a bajar
        let size = blob.size;
        try {
          const buf = await f.arrayBuffer();
          const ll = f.type === 'image/jpeg' ? _stripJpeg(buf) : f.type === 'image/png' ? _stripPng(buf)
            : f.type === 'image/webp' ? _stripWebp(buf) : null;
          if (ll) size = ll.size;
        } catch (e) {}
        document.getElementById('mr-clean-size').textContent = fmtSize(size);
      }, f.type || 'image/jpeg', 0.95);
    };
    img.src = url;
    document.getElementById('mr-info').style.display = 'block';
  }

  // Borrado sin recomprimir: en JPG se sacan los bloques de metadatos (EXIF/GPS,
  // XMP, IPTC, comentarios) y en PNG los chunks de texto/EXIF; los píxeles quedan
  // idénticos, sin perder calidad. Se conservan JFIF, el perfil de color (ICC) y
  // el bloque Adobe porque cambian cómo se ven los colores.
  function _jpgOrientation(view, start, len) {
    // APP1 "Exif\0\0" + TIFF; busca el tag 0x0112 en el IFD0
    try {
      if (view.getUint32(start) !== 0x45786966) return 1;
      const t = start + 6, le = view.getUint16(t) === 0x4949;
      const ifd = t + view.getUint32(t + 4, le), n = view.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > start + len) break;
        if (view.getUint16(e, le) === 0x0112) return view.getUint16(e + 8, le);
      }
    } catch (e) {}
    return 1;
  }

  function _stripJpeg(buf) {
    const view = new DataView(buf), bytes = new Uint8Array(buf);
    if (view.getUint16(0) !== 0xFFD8) return null;
    const parts = [bytes.subarray(0, 2)];
    let off = 2, orientation = 1;
    while (off + 4 <= bytes.length) {
      if (bytes[off] !== 0xFF) return null;
      const marker = bytes[off + 1];
      if (marker === 0xDA) { parts.push(bytes.subarray(off)); break; } // SOS: de acá en más es la imagen
      const len = view.getUint16(off + 2);
      const seg = bytes.subarray(off, off + 2 + len);
      const sig = String.fromCharCode(...bytes.subarray(off + 4, off + 4 + 11));
      if (marker === 0xE1) orientation = Math.max(orientation, _jpgOrientation(view, off + 4, len - 2));
      const keep = marker === 0xE0 || marker === 0xEE || (marker === 0xE2 && sig.startsWith('ICC_PROFILE')) ||
        !((marker >= 0xE1 && marker <= 0xEF) || marker === 0xFE);
      if (keep) parts.push(seg);
      off += 2 + len;
    }
    // si la foto dependía del EXIF para verse derecha, sacarlo la dejaría girada
    if (orientation !== 1) return null;
    return new Blob(parts, { type: 'image/jpeg' });
  }

  function _stripPng(buf) {
    const view = new DataView(buf), bytes = new Uint8Array(buf);
    if (view.getUint32(0) !== 0x89504E47) return null;
    const drop = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
    const parts = [bytes.subarray(0, 8)];
    let off = 8;
    while (off + 12 <= bytes.length) {
      const len = view.getUint32(off);
      const type = String.fromCharCode(...bytes.subarray(off + 4, off + 8));
      if (!drop.has(type)) parts.push(bytes.subarray(off, off + 12 + len));
      off += 12 + len;
      if (type === 'IEND') break;
    }
    return new Blob(parts, { type: 'image/png' });
  }

  function _stripWebp(buf) {
    const view = new DataView(buf), bytes = new Uint8Array(buf);
    const tag = o => String.fromCharCode(...bytes.subarray(o, o + 4));
    if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null;
    const parts = [];
    let off = 12, vp8x = null;
    while (off + 8 <= bytes.length) {
      const t = tag(off), len = view.getUint32(off + 4, true);
      const end = off + 8 + len + (len & 1); // los chunks van alineados a par
      if (t !== 'EXIF' && t !== 'XMP ') {
        const chunk = bytes.slice(off, Math.min(end, bytes.length));
        if (t === 'VP8X') vp8x = chunk;
        parts.push(chunk);
      }
      off = end;
    }
    if (vp8x) vp8x[8] &= ~0x0C; // apaga las banderas de EXIF y XMP
    const body = parts.reduce((n, p) => n + p.length, 0);
    const head = new Uint8Array(12);
    head.set(bytes.subarray(0, 12));
    new DataView(head.buffer).setUint32(4, body + 4, true);
    return new Blob([head, ...parts], { type: 'image/webp' });
  }

  async function mrProcess() {
    if (!_mrFile) return;
    const f = _mrFile;
    const base = f.name.replace(/\.[^.]+$/, '');
    const done = (blob, ext, lossless) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${base}-sin-datos.${ext}`;
      a.click();
      document.getElementById('mr-result').innerHTML =
        `<div class="result-area" role="status">✅ Metadatos eliminados · ${fmtSize(f.size)} → ${fmtSize(blob.size)}` +
        (lossless ? ' · sin perder calidad' : '') + '</div>';
      Audio.success();
    };
    try {
      const buf = await f.arrayBuffer();
      const lossless = f.type === 'image/jpeg' ? _stripJpeg(buf) : f.type === 'image/png' ? _stripPng(buf)
        : f.type === 'image/webp' ? _stripWebp(buf) : null;
      if (lossless) { done(lossless, { 'image/png': 'png', 'image/webp': 'webp' }[f.type] || 'jpg', true); return; }
    } catch (e) { /* si algo raro pasa, se cae al método de siempre */ }
    const img = new Image();
    img.onerror = () => {
      document.getElementById('mr-result').innerHTML =
        '<div class="result-area is-error" role="alert">❌ No pudimos abrir ese archivo como imagen. Probá con un JPG, PNG o WEBP.</div>';
      Audio.error();
    };
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      c.getContext('2d').drawImage(img, 0, 0);
      const [mime, ext] = f.type === 'image/png' ? ['image/png', 'png'] : f.type === 'image/webp' ? ['image/webp', 'webp'] : ['image/jpeg', 'jpg'];
      c.toBlob(blob => done(blob, ext, false), mime, 0.95);
    };
    img.src = URL.createObjectURL(f);
  }

  // ── favicon gen ──
  let _fvImg = null;

  // recorta al centro en vez de estirar, para no distorsionar logos no cuadrados
  function _drawCover(ctx, img, size) {
    const scale = Math.max(size / img.width, size / img.height);
    const w = img.width * scale, h = img.height * scale;
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  }

  function fvLoad() {
    const input = document.getElementById('fv-file');
    const f = input.files[0]; if (!f) return;
    document.getElementById('fv-name').textContent = f.name;
    const img = new Image();
    img.onload = () => {
      _fvImg = img;
      [16, 32, 48, 192].forEach(sz => {
        const id = sz === 192 ? 'fv-p192' : `fv-p${sz}`;
        const c = document.getElementById(id);
        c.width = sz; c.height = sz;
        _drawCover(c.getContext('2d'), img, sz);
      });
      document.getElementById('fv-info').style.display = 'block';
    };
    img.src = URL.createObjectURL(f);
  }

  function fvDownloadPng(sz) {
    if (!_fvImg) return;
    const c = document.createElement('canvas');
    c.width = sz; c.height = sz;
    _drawCover(c.getContext('2d'), _fvImg, sz);
    c.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `favicon-${sz}.png`;
      a.click();
      Audio.success();
    }, 'image/png');
  }

  function fvShare(sz) {
    if (!_fvImg) return;
    const c = document.createElement('canvas');
    c.width = sz; c.height = sz;
    _drawCover(c.getContext('2d'), _fvImg, sz);
    c.toBlob(blob => _shareBlob(blob, `favicon-${sz}.png`, 'Favicon'), 'image/png');
  }

  function fvDownloadIco() {
    if (!_fvImg) return;

    // Genera un .ico real multi-tamaño (16, 32, 48px) con BMP de 32bpp
    function canvasToRawBMP(canvas) {
      const w = canvas.width, h = canvas.height;
      const ctx = canvas.getContext('2d');
      const imgData = ctx.getImageData(0, 0, w, h);
      const pixels = imgData.data;

      // BMP dentro de ICO: BITMAPINFOHEADER (40 bytes) + pixels XOR (BGRA, bottom-up) + mask AND
      const rowSize = w * 4;
      const xorSize = rowSize * h;
      const andRowSize = Math.ceil(w / 8) * 4; // padded to 4 bytes
      const andSize = andRowSize * h;
      const totalSize = 40 + xorSize + andSize;

      const buf = new ArrayBuffer(totalSize);
      const view = new DataView(buf);

      // BITMAPINFOHEADER
      view.setUint32(0, 40, true);           // biSize
      view.setInt32(4, w, true);             // biWidth
      view.setInt32(8, h * 2, true);         // biHeight (doble: XOR + AND)
      view.setUint16(12, 1, true);           // biPlanes
      view.setUint16(14, 32, true);          // biBitCount
      view.setUint32(16, 0, true);           // biCompression (BI_RGB)
      view.setUint32(20, xorSize, true);     // biSizeImage
      // resto en 0

      // Píxeles XOR: BGRA, bottom-up
      let offset = 40;
      for (let row = h - 1; row >= 0; row--) {
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          view.setUint8(offset++, pixels[i + 2]); // B
          view.setUint8(offset++, pixels[i + 1]); // G
          view.setUint8(offset++, pixels[i]);     // R
          view.setUint8(offset++, pixels[i + 3]); // A
        }
      }
      // AND mask: todo ceros (imagen opaca con canal alpha)
      for (let i = 0; i < andSize; i++) view.setUint8(offset++, 0);

      return new Uint8Array(buf);
    }

    const sizes = [16, 32, 48];
    const bmpData = sizes.map(sz => {
      const c = document.createElement('canvas');
      c.width = sz; c.height = sz;
      _drawCover(c.getContext('2d'), _fvImg, sz);
      return canvasToRawBMP(c);
    });

    // ICO header: ICONDIR + ICONDIRENTRY * n + data
    const numImages = sizes.length;
    const headerSize = 6 + 16 * numImages;
    let dataOffset = headerSize;
    const parts = [];

    // ICONDIR
    const iconDir = new DataView(new ArrayBuffer(6));
    iconDir.setUint16(0, 0, true);         // reserved
    iconDir.setUint16(2, 1, true);         // type = 1 (ICO)
    iconDir.setUint16(4, numImages, true); // count
    parts.push(new Uint8Array(iconDir.buffer));

    // ICONDIRENTRY * n
    const entries = new DataView(new ArrayBuffer(16 * numImages));
    bmpData.forEach((bmp, idx) => {
      const sz = sizes[idx];
      const base = idx * 16;
      entries.setUint8(base + 0, sz === 256 ? 0 : sz); // width (0 = 256)
      entries.setUint8(base + 1, sz === 256 ? 0 : sz); // height
      entries.setUint8(base + 2, 0);                   // colorCount
      entries.setUint8(base + 3, 0);                   // reserved
      entries.setUint16(base + 4, 1, true);            // planes
      entries.setUint16(base + 6, 32, true);           // bitCount
      entries.setUint32(base + 8, bmp.length, true);   // sizeInBytes
      entries.setUint32(base + 12, dataOffset, true);  // offset
      dataOffset += bmp.length;
    });
    parts.push(new Uint8Array(entries.buffer));

    // data
    bmpData.forEach(bmp => parts.push(bmp));

    // merge
    const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
    const merged = new Uint8Array(totalLen);
    let pos = 0;
    parts.forEach(p => { merged.set(p, pos); pos += p.length; });

    const blob = new Blob([merged], { type: 'image/x-icon' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'favicon.ico';
    a.click();
    Audio.success();
  }

  function _dropName(id) {
    const files = document.getElementById(id)?.files;
    const nameEl = document.getElementById(id + '-name');
    if (!nameEl || !files || !files.length) return;
    // con varios archivos se ve cuántos son, no solo el primero
    nameEl.textContent = files.length === 1 ? files[0].name
      : `${files[0].name} y ${files.length - 1} más`;
  }

  // nombre de descarga a partir del archivo original: "apunte-rotado.pdf" en vez
  // de "taro-rotated.pdf", así se encuentra fácil en Descargas
  function _outName(file, suffix, ext) {
    const base = file && file.name ? file.name.replace(/\.[^.]+$/, '') : 'taro';
    return `${base}-${suffix}.${ext}`;
  }

  // ── background remove (chroma-key local + selección manual) ──
  const BG_SEL_MIN_SIZE = 20, BG_SEL_HANDLE_R = 7, BG_SEL_HIT_R = 14, BG_SEL_FEATHER = 6;
  let _bgFile = null, _bgImg = null, _bgColor = null, _bgMode = 'color', _bgSelRect = null;
  let _bgSelShape = 'rect', _bgSelPath = null, _bgFinalPreview = null;

  function bgLoad() {
    const f = document.getElementById('bg-file').files[0]; if (!f) return;
    _imgNameOk('bg', f);
    _bgFile = f;
    const img = new Image();
    img.onerror = () => _imgLoadFail('bg', f);
    img.onload = () => {
      _bgImg = img;
      _bgMode = 'color'; _bgSelRect = null; _bgSelShape = 'rect'; _bgSelPath = null; _bgFinalPreview = null;
      const canvas = document.getElementById('bg-canvas');
      canvas.width = img.width; canvas.height = img.height;
      canvas.getContext('2d').drawImage(img, 0, 0);
      canvas.onclick = _bgPickColor;
      _bgInitSelectDrag(canvas);
      document.querySelectorAll('.pr-mode-btn').forEach((b, i) => b.classList.toggle('active', i === 0));
      document.querySelectorAll('.bg-shape-btn').forEach(b => b.classList.toggle('active', b.id === 'bg-shape-rect-btn'));
      document.getElementById('bg-color-controls').style.display = 'block';
      document.getElementById('bg-select-controls').style.display = 'none';
      document.getElementById('bg-info').style.display = 'block';
      bgAutoDetect();
    };
    img.src = URL.createObjectURL(f);
  }

  function bgSetMode(mode, btn) {
    if (!_bgImg) return;
    _bgMode = mode;
    document.querySelectorAll('.pr-mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('bg-color-controls').style.display = mode === 'color' ? 'block' : 'none';
    document.getElementById('bg-select-controls').style.display = mode === 'select' ? 'block' : 'none';
    if (mode === 'color') bgApply();
    else _bgSelRedrawFinal();
  }

  function bgSetShape(shape, btn) {
    if (!_bgImg) return;
    _bgSelShape = shape;
    document.querySelectorAll('.bg-shape-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    _bgSelRect = null; _bgSelPath = null; _bgFinalPreview = null;
    _bgSelRedrawFinal();
  }

  function _bgSampleAt(x, y) {
    const c = document.createElement('canvas');
    c.width = _bgImg.width; c.height = _bgImg.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(_bgImg, 0, 0);
    const d = ctx.getImageData(x, y, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2] };
  }

  function _bgPickColor(e) {
    if (_bgMode !== 'color') return;
    const canvas = document.getElementById('bg-canvas');
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor((e.clientX - rect.left) * (canvas.width / rect.width))));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((e.clientY - rect.top) * (canvas.height / rect.height))));
    _bgColor = _bgSampleAt(x, y);
    _bgUpdateSwatch();
    bgApply();
    Audio.click();
  }

  function bgAutoDetect() {
    if (!_bgImg) return;
    const w = _bgImg.width, h = _bgImg.height;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(_bgImg, 0, 0);
    const full = ctx.getImageData(0, 0, w, h).data;
    const idxAt = (x, y) => (y * w + x) * 4;
    // muestreamos todo el perímetro (no solo las 4 esquinas) para que un
    // ruido puntual o un borde con jpeg artifacts no arruine la detección
    const step = Math.max(1, Math.floor(Math.min(w, h) / 100));
    const idxs = [];
    for (let x = 0; x < w; x += step) { idxs.push(idxAt(x, 0)); idxs.push(idxAt(x, h - 1)); }
    for (let y = 0; y < h; y += step) { idxs.push(idxAt(0, y)); idxs.push(idxAt(w - 1, y)); }
    const median = arr => { const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
    _bgColor = {
      r: median(idxs.map(i => full[i])),
      g: median(idxs.map(i => full[i + 1])),
      b: median(idxs.map(i => full[i + 2])),
    };
    _bgUpdateSwatch();
    bgApply();
  }

  function _bgUpdateSwatch() {
    if (!_bgColor) return;
    const hex = '#' + [_bgColor.r,_bgColor.g,_bgColor.b].map(v => v.toString(16).padStart(2,'0')).join('');
    document.getElementById('bg-color-swatch').style.background = hex;
    document.getElementById('bg-color-hex').textContent = hex;
  }

  // flood fill desde los bordes de la imagen: marca como "fondo" solo lo que está
  // conectado al borde, dentro de tol+feather de distancia al color dado. Así, si el
  // sujeto tiene una zona con un color parecido (ej. piel + fondo beige), esa zona
  // no se agujerea/detecta como fondo porque no está pegada al borde.
  function _bgFloodFromBorder(data, w, h, color, tol, feather) {
    const { r: br, g: bg, b: bb } = color;
    const n = w * h;
    const dist = new Float32Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const dr = data[i] - br, dg = data[i+1] - bg, db = data[i+2] - bb;
      dist[p] = Math.sqrt(dr*dr + dg*dg + db*db);
    }
    const maxDist = tol + feather;
    const bgMask = new Uint8Array(n);
    const stack = [];
    const pushIfBg = p => { if (!bgMask[p] && dist[p] < maxDist) { bgMask[p] = 1; stack.push(p); } };
    for (let x = 0; x < w; x++) { pushIfBg(x); pushIfBg((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { pushIfBg(y * w); pushIfBg(y * w + w - 1); }
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p - x) / w;
      if (x > 0) pushIfBg(p - 1);
      if (x < w - 1) pushIfBg(p + 1);
      if (y > 0) pushIfBg(p - w);
      if (y < h - 1) pushIfBg(p + w);
    }
    return { dist, bgMask };
  }

  function bgApply() {
    if (!_bgImg || !_bgColor) return;
    const canvas = document.getElementById('bg-canvas');
    const ctx = canvas.getContext('2d');
    ctx.drawImage(_bgImg, 0, 0);
    const tol = parseInt(document.getElementById('bg-tol').value);
    const feather = 24; // banda de transición suave para que el borde no quede dentado
    const w = canvas.width, h = canvas.height;
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const { r: br, g: bg, b: bb } = _bgColor;
    const { dist, bgMask } = _bgFloodFromBorder(data, w, h, _bgColor, tol, feather);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      if (!bgMask[p]) continue;
      const d = dist[p];
      if (d < tol) { data[i+3] = 0; continue; }
      const af = (d - tol) / feather; // fracción de "sujeto" visible en el borde (0..1)
      // despill: el pixel de borde es una mezcla de sujeto y fondo; la revertimos
      // para sacar el tinte del color de fondo que se filtra en el contorno
      data[i]   = Math.max(0, Math.min(255, Math.round((data[i]   - (1 - af) * br) / af)));
      data[i+1] = Math.max(0, Math.min(255, Math.round((data[i+1] - (1 - af) * bg) / af)));
      data[i+2] = Math.max(0, Math.min(255, Math.round((data[i+2] - (1 - af) * bb) / af)));
      data[i+3] = Math.round(data[i+3] * af);
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // ── selección manual (rectángulo arrastrable o dibujo libre, estilo pdf-crop) ──
  function _bgSelHandles(r) {
    const { x, y, w, h } = r;
    return [
      { id: 'nw', cx: x,       cy: y       }, { id: 'n', cx: x + w / 2, cy: y       }, { id: 'ne', cx: x + w, cy: y       },
      { id: 'w',  cx: x,       cy: y + h/2 },                                          { id: 'e',  cx: x + w, cy: y + h/2 },
      { id: 'sw', cx: x,       cy: y + h   }, { id: 's', cx: x + w / 2, cy: y + h   }, { id: 'se', cx: x + w, cy: y + h   },
    ];
  }

  // true si hay una selección válida con la forma actual (rectángulo o path a mano)
  function _bgShapeValid() {
    if (_bgSelShape === 'rect') return !!(_bgSelRect && _bgSelRect.w >= 2 && _bgSelRect.h >= 2);
    return !!(_bgSelPath && _bgSelPath.length >= 3);
  }

  // agrega la forma actual al path ya abierto de ctx (sin hacer beginPath, para poder
  // combinarla con otros subpaths, ej. para el recorte "todo menos la selección")
  function _bgAddShapeSubpath(ctx) {
    if (!_bgShapeValid()) return false;
    if (_bgSelShape === 'rect') {
      const { x, y, w, h } = _bgSelRect;
      ctx.rect(x, y, w, h);
    } else {
      ctx.moveTo(_bgSelPath[0].x, _bgSelPath[0].y);
      for (let i = 1; i < _bgSelPath.length; i++) ctx.lineTo(_bgSelPath[i].x, _bgSelPath[i].y);
      ctx.closePath();
    }
    return true;
  }

  function _bgStrokeShape(ctx) {
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#9184d9';
    ctx.beginPath();
    _bgAddShapeSubpath(ctx);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function _bgDrawHandles(ctx) {
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#9184d9';
    _bgSelHandles(_bgSelRect).forEach(hd => {
      ctx.beginPath();
      ctx.arc(hd.cx, hd.cy, BG_SEL_HANDLE_R, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    });
  }

  function _bgInitSelectDrag(canvas) {
    if (canvas.dataset.selInit) return;
    canvas.dataset.selInit = '1';
    let mode = null, handleId = null, startX = 0, startY = 0, moveDX = 0, moveDY = 0;

    function toCanvasXY(e) {
      const rect = canvas.getBoundingClientRect();
      // escalas separadas: el canvas se estira distinto en X e Y cuando la imagen
      // es vertical (ancho al 100% + alto limitado por max-height), así que usar
      // una sola escala para los dos ejes desalineaba el click con el mouse
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY)),
        scale: Math.min(scaleX, scaleY),
      };
    }

    function resizeTo(id, p) {
      const r = _bgSelRect;
      let { x, y, w, h } = r;
      const x2 = x + w, y2 = y + h;
      if (id.includes('w')) { const nx = Math.min(p.x, x2 - BG_SEL_MIN_SIZE); x = nx; w = x2 - nx; }
      if (id.includes('e')) { const nx2 = Math.max(p.x, x + BG_SEL_MIN_SIZE); w = nx2 - x; }
      if (id.includes('n')) { const ny = Math.min(p.y, y2 - BG_SEL_MIN_SIZE); y = ny; h = y2 - ny; }
      if (id.includes('s')) { const ny2 = Math.max(p.y, y + BG_SEL_MIN_SIZE); h = ny2 - y; }
      _bgSelRect = { x, y, w, h };
    }

    canvas.addEventListener('pointerdown', e => {
      if (_bgMode !== 'select') return;
      const p = toCanvasXY(e);
      if (_bgSelShape === 'lasso') {
        mode = 'lasso';
        _bgSelPath = [{ x: p.x, y: p.y }];
        canvas.setPointerCapture(e.pointerId);
        _bgSelRedrawDim();
        return;
      }
      const hitR = BG_SEL_HIT_R * p.scale;
      if (_bgSelRect) {
        const hit = _bgSelHandles(_bgSelRect).find(h => Math.abs(h.cx - p.x) <= hitR && Math.abs(h.cy - p.y) <= hitR);
        if (hit) {
          mode = 'resize'; handleId = hit.id;
          canvas.setPointerCapture(e.pointerId);
          return;
        }
        if (p.x >= _bgSelRect.x && p.x <= _bgSelRect.x + _bgSelRect.w && p.y >= _bgSelRect.y && p.y <= _bgSelRect.y + _bgSelRect.h) {
          mode = 'move';
          moveDX = p.x - _bgSelRect.x; moveDY = p.y - _bgSelRect.y;
          canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
      mode = 'draw';
      startX = p.x; startY = p.y;
      _bgSelRect = { x: startX, y: startY, w: 0, h: 0 };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (_bgMode !== 'select' || !mode) return;
      const p = toCanvasXY(e);
      if (mode === 'lasso') {
        const last = _bgSelPath[_bgSelPath.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) _bgSelPath.push({ x: p.x, y: p.y });
        _bgSelRedrawDim();
        return;
      }
      if (mode === 'draw') {
        const x = Math.min(startX, p.x), y = Math.min(startY, p.y);
        const w = Math.abs(p.x - startX), h = Math.abs(p.y - startY);
        _bgSelRect = { x, y, w, h };
      } else if (mode === 'move') {
        const nx = Math.max(0, Math.min(canvas.width - _bgSelRect.w, p.x - moveDX));
        const ny = Math.max(0, Math.min(canvas.height - _bgSelRect.h, p.y - moveDY));
        _bgSelRect.x = nx; _bgSelRect.y = ny;
      } else if (mode === 'resize') {
        resizeTo(handleId, p);
      }
      _bgSelRedrawDim();
    });
    const endDrag = () => {
      if (mode) _bgSelRedrawFinal(); // al soltar, calculamos la vista previa real (con feather)
      mode = null; handleId = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  // vista rápida mientras se arrastra/dibuja: solo oscurece lo de afuera, sin
  // recalcular el recorte real (que es más costoso por el blur de feather)
  function _bgSelRedrawDim() {
    const canvas = document.getElementById('bg-canvas');
    if (!canvas || !_bgImg) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(_bgImg, 0, 0);
    if (!_bgShapeValid()) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    _bgAddShapeSubpath(ctx);
    ctx.clip('evenodd'); // todo menos la selección
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    _bgStrokeShape(ctx);
    if (_bgSelShape === 'rect') _bgDrawHandles(ctx);
  }

  // vista previa real: compone el recorte final (con feather) para que se vea
  // exactamente cómo queda sin fondo, y lo deja cacheado para la descarga
  function _bgSelRedrawFinal() {
    const canvas = document.getElementById('bg-canvas');
    if (!canvas || !_bgImg) return;
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d');
    if (!_bgShapeValid()) {
      _bgFinalPreview = null;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(_bgImg, 0, 0);
      return;
    }
    const prev = document.createElement('canvas');
    prev.width = w; prev.height = h;
    const pctx = prev.getContext('2d');
    pctx.drawImage(_bgImg, 0, 0);
    // recortamos con destination-in: lo blanco relleno queda, el resto se hace
    // transparente. El blur del relleno da un borde suave sin tocar pixel a pixel.
    pctx.globalCompositeOperation = 'destination-in';
    pctx.filter = `blur(${BG_SEL_FEATHER}px)`;
    pctx.fillStyle = '#fff';
    pctx.beginPath();
    _bgAddShapeSubpath(pctx);
    pctx.fill();
    pctx.filter = 'none';
    pctx.globalCompositeOperation = 'source-over';
    _bgFinalPreview = prev;

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(prev, 0, 0);
    _bgStrokeShape(ctx);
    if (_bgSelShape === 'rect') _bgDrawHandles(ctx);
  }

  function bgSelClear() {
    _bgSelRect = null; _bgSelPath = null; _bgFinalPreview = null;
    _bgSelRedrawFinal();
  }

  // de todas las regiones que no son fondo, nos quedamos con la más grande
  // (así una mota de ruido o un agujero chico en el flood-fill no arruina nada)
  function _bgLargestForegroundMask(bgMask, w, h) {
    const n = w * h;
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    let bestStart = -1, bestSize = 0, bestQueueCopy = null;
    for (let start = 0; start < n; start++) {
      if (bgMask[start] || visited[start]) continue;
      let qh = 0, qt = 0;
      queue[qt++] = start; visited[start] = 1;
      while (qh < qt) {
        const p = queue[qh++];
        const x = p % w, y = (p - x) / w;
        if (x > 0 && !bgMask[p-1] && !visited[p-1]) { visited[p-1] = 1; queue[qt++] = p-1; }
        if (x < w-1 && !bgMask[p+1] && !visited[p+1]) { visited[p+1] = 1; queue[qt++] = p+1; }
        if (y > 0 && !bgMask[p-w] && !visited[p-w]) { visited[p-w] = 1; queue[qt++] = p-w; }
        if (y < h-1 && !bgMask[p+w] && !visited[p+w]) { visited[p+w] = 1; queue[qt++] = p+w; }
      }
      if (qt > bestSize) { bestSize = qt; bestStart = start; bestQueueCopy = queue.slice(0, qt); }
    }
    if (bestStart === -1) return null;
    const mask = new Uint8Array(n);
    for (let i = 0; i < bestQueueCopy.length; i++) mask[bestQueueCopy[i]] = 1;
    return mask;
  }

  // expande la máscara unos pixeles (multi-source BFS limitado) para compensar el
  // borde que el flood-fill de color descarta como "zona de transición"
  function _bgDilate(mask, w, h, radius) {
    const n = w * h;
    const dist = new Int16Array(n).fill(-1);
    const queue = [];
    for (let p = 0; p < n; p++) if (mask[p]) { dist[p] = 0; queue.push(p); }
    let qi = 0;
    while (qi < queue.length) {
      const p = queue[qi++];
      const d = dist[p];
      if (d >= radius) continue;
      const x = p % w, y = (p - x) / w;
      if (x > 0 && dist[p-1] === -1) { dist[p-1] = d+1; queue.push(p-1); }
      if (x < w-1 && dist[p+1] === -1) { dist[p+1] = d+1; queue.push(p+1); }
      if (y > 0 && dist[p-w] === -1) { dist[p-w] = d+1; queue.push(p-w); }
      if (y < h-1 && dist[p+w] === -1) { dist[p+w] = d+1; queue.push(p+w); }
    }
    const out = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (dist[p] !== -1) out[p] = 1;
    return out;
  }

  // traza el contorno de una máscara binaria (Moore-neighbor tracing), devuelve
  // una lista ordenada de puntos {x,y} que rodean la región, o null si no hay nada
  function _bgTraceContour(mask, w, h) {
    const inside = (x, y) => x >= 0 && x < w && y >= 0 && y < h && mask[y * w + x] === 1;
    let sx = -1, sy = -1;
    for (let y = 0; y < h && sx === -1; y++) {
      for (let x = 0; x < w; x++) { if (inside(x, y)) { sx = x; sy = y; break; } }
    }
    if (sx === -1) return null;
    const dirs = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
    const boundary = [{ x: sx, y: sy }];
    let cx = sx, cy = sy, fromDir = 6; // llegamos "desde el oeste" (es el primer pixel de su fila)
    const maxSteps = w * h;
    for (let steps = 0; steps < maxSteps; steps++) {
      let found = null;
      for (let i = 0; i < 8; i++) {
        const d = (fromDir + 1 + i) % 8;
        const nx = cx + dirs[d][0], ny = cy + dirs[d][1];
        if (inside(nx, ny)) { found = { d, nx, ny }; break; }
      }
      if (!found) break; // pixel aislado
      cx = found.nx; cy = found.ny;
      fromDir = (found.d + 4) % 8;
      if (cx === sx && cy === sy) break; // volvimos al inicio: contorno cerrado
      boundary.push({ x: cx, y: cy });
    }
    return boundary.length >= 3 ? boundary : null;
  }

  function bgAutoDetectFigure() {
    if (!_bgImg) return;
    const w = _bgImg.width, h = _bgImg.height;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(_bgImg, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data;
    const idxAt = (x, y) => (y * w + x) * 4;
    const step = Math.max(1, Math.floor(Math.min(w, h) / 100));
    const idxs = [];
    for (let x = 0; x < w; x += step) { idxs.push(idxAt(x, 0)); idxs.push(idxAt(x, h - 1)); }
    for (let y = 0; y < h; y += step) { idxs.push(idxAt(0, y)); idxs.push(idxAt(w - 1, y)); }
    const median = arr => { const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
    const borderColor = {
      r: median(idxs.map(i => data[i])),
      g: median(idxs.map(i => data[i + 1])),
      b: median(idxs.map(i => data[i + 2])),
    };
    const { bgMask } = _bgFloodFromBorder(data, w, h, borderColor, 40, 24);
    const figMask = _bgLargestForegroundMask(bgMask, w, h);
    const contour = figMask && _bgTraceContour(_bgDilate(figMask, w, h, 12), w, h);

    if (!contour) {
      // no se encontró una figura clara: por defecto, un margen del 10%
      // alrededor de toda la imagen, como rectángulo para seguir editando
      _bgSelRect = { x: w * 0.1, y: h * 0.1, w: w * 0.8, h: h * 0.8 };
      _bgSelShape = 'rect'; _bgSelPath = null;
      document.querySelectorAll('.bg-shape-btn').forEach(b => b.classList.toggle('active', b.id === 'bg-shape-rect-btn'));
    } else {
      // de-cimamos el contorno para no arrastrar miles de puntos pixel a pixel
      const maxPoints = 400;
      const stepP = Math.max(1, Math.floor(contour.length / maxPoints));
      _bgSelPath = contour.filter((_, i) => i % stepP === 0);
      _bgSelRect = null;
      _bgSelShape = 'lasso';
      document.querySelectorAll('.bg-shape-btn').forEach(b => b.classList.toggle('active', b.id === 'bg-shape-lasso-btn'));
    }
    _bgSelRedrawFinal();
    Audio.click();
  }

  function bgDownload() {
    if (!_bgImg) return;
    if (_bgMode === 'select') {
      let c = _bgFinalPreview;
      if (!c) {
        c = document.createElement('canvas');
        c.width = _bgImg.width; c.height = _bgImg.height;
        c.getContext('2d').drawImage(_bgImg, 0, 0);
      }
      c.toBlob(blob => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = _outName(_bgFile, 'sin-fondo', 'png');
        a.click();
        Audio.success();
      }, 'image/png');
      return;
    }
    document.getElementById('bg-canvas').toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_bgFile, 'sin-fondo', 'png');
      a.click();
      Audio.success();
    }, 'image/png');
  }

  // ════ PDF TOOLS — helper: cargar pdf-lib ════
  async function _loadPdfLib() {
    if (window.PDFLib) return window.PDFLib;
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js');
    return window.PDFLib;
  }

  async function _loadPdfJs() {
    if (window.pdfjsLib) return window.pdfjsLib;
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    return window.pdfjsLib;
  }

  // Abre el PDF elegido en un editor (dividir, comprimir, rotar, firmar...). Mientras
  // carga, las miniaturas muestran su forma; si no se puede abrir (no es un PDF, está
  // dañado o tiene contraseña) vuelve a la pantalla de subir y lo dice ahí mismo,
  // en vez de quedar un editor vacío sin explicación.
  function _pdfOpenMsg(e) {
    if (e && e.name === 'PasswordException') return 'Este PDF tiene contraseña: hay que sacársela para poder abrirlo.';
    if (e && e.name === 'InvalidPDFException') return 'Ese archivo no es un PDF o está dañado.';
    return 'No se pudo abrir ese PDF. Probá con otro archivo.';
  }
  async function _openPdfForEditor(prefix, f, resetFn) {
    const nameEl = document.getElementById(prefix + '-name');
    if (nameEl) { nameEl.textContent = ''; nameEl.removeAttribute('role'); nameEl.classList.remove('file-drop__name--err'); }
    const thumbs = document.getElementById(prefix + '-thumbs');
    if (thumbs) thumbs.innerHTML = '<div class="pr-thumb pr-thumb--skel" aria-hidden="true"><div class="pr-thumb__skel"></div></div>'.repeat(3);
    try {
      const pdfjs = await _loadPdfJs();
      return await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
    } catch (e) {
      resetFn();
      if (nameEl) { nameEl.textContent = _pdfOpenMsg(e); nameEl.setAttribute('role', 'alert'); nameEl.classList.add('file-drop__name--err'); }
      else UI.showToast(_pdfOpenMsg(e));
      Audio.error();
      return null;
    }
  }

  function _parsePageRanges(str, total) {
    const pages = new Set();
    str.split(',').forEach(part => {
      const [a, b] = part.trim().split('-').map(Number);
      if (b) { for (let i = a; i <= Math.min(b, total); i++) pages.add(i); }
      else if (a) pages.add(a);
    });
    return [...pages].filter(p => p >= 1 && p <= total).sort((a,b)=>a-b);
  }

  // ── pdf merge ──
  let _pmFiles = [];

  async function _pmThumb(file) {
    const pdfjs = await _loadPdfJs();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await pdf.getPage(1);
    const vp = page.getViewport({ scale: 0.4 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return { dataUrl: c.toDataURL('image/jpeg', 0.7), pages: pdf.numPages };
  }

  // Estado que vive fuera del HTML del modal: si la herramienta se abre de cero
  // (no restaurada), se limpia, para que no se cuelen archivos de una vez anterior
  // que ya no se ven (ej. PDFs viejos que entraban al combinar).
  function resetToolState(type) {
    if (type === 'pdf-merge') _pmFiles = [];
    if (type === 'img-collage') { _clImgs = []; _clStickers = []; }
    if (type === 'pdf-fill-sign') { _pfsForm = []; _pfsFocusField = -1; }
  }

  async function pmLoad() {
    const files = [...document.getElementById('pm-files').files];
    if (!files.length) return;
    // append new files (los que no se pueden abrir como PDF no entran a la lista)
    const bad = [];
    for (const f of files) {
      const thumb = await _pmThumb(f).catch(() => null);
      if (!thumb) { bad.push(f.name); continue; }
      _pmFiles.push({ file: f, dataUrl: thumb.dataUrl, pages: thumb.pages });
    }
    document.getElementById('pm-files').value = ''; // así se puede volver a elegir el mismo archivo
    pmRenderList();
    if (bad.length) {
      showResult('pm-result', `❌ ${bad.map(escHtml).join(', ')}: no ${bad.length === 1 ? 'es un PDF o está dañado' : 'son PDFs o están dañados'}, así que no ${bad.length === 1 ? 'se sumó' : 'se sumaron'}.`, true);
      Audio.error();
    }
  }

  function pmRenderList() {
    const list = document.getElementById('pm-list');
    const totalPages = _pmFiles.reduce((a, f) => a + (typeof f.pages === 'number' ? f.pages : 0), 0);
    const totalEl = document.getElementById('pm-total');
    if (totalEl) totalEl.textContent = _pmFiles.length
      ? `${_pmFiles.length} archivos · ${totalPages} páginas en total`
      : '';

    list.innerHTML = _pmFiles.map((f, i) => `
      <div class="pm-item" draggable="true" data-idx="${i}"
        ondragstart="ToolFn.pmDragStart(event,${i})"
        ondragover="event.preventDefault();this.classList.add('pm-item--over')"
        ondragleave="this.classList.remove('pm-item--over')"
        ondrop="event.preventDefault();this.classList.remove('pm-item--over');ToolFn.pmDrop(event,${i})"
        style="display:flex;align-items:center;gap:.6rem;padding:.4rem .5rem;background:var(--bg3);border-radius:8px;margin-bottom:.3rem;cursor:grab;border:1.5px solid var(--border);transition:border-color .15s">
        ${f.dataUrl
          ? `<img src="${f.dataUrl}" style="width:36px;height:48px;object-fit:cover;border-radius:4px;border:1px solid var(--border);flex-shrink:0" alt="">`
          : `<div style="width:36px;height:48px;background:var(--bg2);border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:.9rem;flex-shrink:0">📄</div>`}
        <div style="flex:1;min-width:0">
          <div style="font-size:.75rem;font-family:var(--mono);color:var(--fg2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${f.file.name}</div>
          <div style="font-size:.67rem;color:var(--fg3);font-family:var(--mono);margin-top:.1rem">${fmtSize(f.file.size)} · ${f.pages} pág.</div>
        </div>
        <span style="color:var(--fg3);font-size:.9rem;cursor:grab;padding:0 .2rem" title="Arrastrá para reordenar">⠿</span>
        <button onclick="ToolFn.pmRemove(${i})" style="background:none;border:none;color:var(--fg3);cursor:pointer;font-size:.9rem;padding:0" title="Quitar">✕</button>
      </div>`
    ).join('');
  }

  let _pmDragIdx = null;
  function pmDragStart(e, idx) { _pmDragIdx = idx; e.dataTransfer.effectAllowed = 'move'; }
  function pmDrop(e, targetIdx) {
    if (_pmDragIdx === null || _pmDragIdx === targetIdx) return;
    const dragged = _pmFiles.splice(_pmDragIdx, 1)[0];
    _pmFiles.splice(targetIdx, 0, dragged);
    _pmDragIdx = null;
    pmRenderList();
  }

  function pmRemove(i) {
    _pmFiles.splice(i, 1);
    pmRenderList();
  }

  async function pmMerge() {
    if (_pmFiles.length < 2) { showResult('pm-result','❌ Necesitás al menos 2 PDFs.',true); Audio.error(); return; }
    toggleLoader('pm-loader', true);
    try {
      const { PDFDocument } = await _loadPdfLib();
      const merged = await PDFDocument.create();
      for (const item of _pmFiles) {
        const buf = await item.file.arrayBuffer();
        const pdf = await PDFDocument.load(buf, { ignoreEncryption: true });
        const pages = await merged.copyPages(pdf, pdf.getPageIndices());
        pages.forEach(p => merged.addPage(p));
      }
      const bytes = await merged.save();
      const blob = new Blob([bytes], { type:'application/pdf' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = _outName(_pmFiles[0].file, 'unido', 'pdf'); a.click();
      toggleLoader('pm-loader', false);
      showResult('pm-result', `✅ ${_pmFiles.length} PDFs combinados · ${fmtSize(blob.size)}`);
      Audio.success();
    } catch(e) { toggleLoader('pm-loader',false); showResult('pm-result','❌ '+_errHtml(e),true); Audio.error(); }
  }

  // ── pdf split ──
  let _psFile = null, _psPagesTotal = 0, _psScope = 'all', _psSelected = new Set();

  async function psLoad() {
    const f = document.getElementById('ps-file').files[0]; if (!f) return;
    _psFile = f; _psSelected = new Set(); _psScope = 'all';
    document.getElementById('ps-filename').textContent = f.name;
    document.getElementById('ps-upload-screen').style.display = 'none';
    document.getElementById('ps-editor').style.display = 'block';

    const pdf = await _openPdfForEditor('ps', f, psReset); if (!pdf) return;
    _psPagesTotal = pdf.numPages;
    document.getElementById('ps-pages-info').textContent = `${_psPagesTotal} páginas · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('ps-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= _psPagesTotal; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb'; wrap.dataset.page = i;
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas><div class="pr-thumb__overlay"></div></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      wrap.addEventListener('click', () => psToggleSelect(i, wrap));
      thumbsEl.appendChild(wrap);
    }
    psUpdateSelInfo();
  }

  function psReset() {
    _psFile = null; _psPagesTotal = 0; _psSelected = new Set();
    document.getElementById('ps-upload-screen').style.display = 'block';
    document.getElementById('ps-editor').style.display = 'none';
    document.getElementById('ps-file').value = '';
  }

  function psSetScope(scope, btn) {
    _psScope = scope;
    document.querySelectorAll('#ps-editor .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const rangeRow = document.getElementById('ps-range-row');
    const selHint  = document.getElementById('ps-sel-hint');
    rangeRow.style.display = scope === 'range' ? 'block' : 'none';
    selHint.style.display  = scope === 'sel'   ? 'block' : 'none';
    // toggle clickability
    document.querySelectorAll('#ps-thumbs .pr-thumb').forEach(t => {
      t.style.cursor = scope === 'sel' ? 'pointer' : 'default';
    });
    if (scope === 'range') psHighlightRange();
    else psUpdateSelInfo();
  }

  function psToggleSelect(pageNum, wrap) {
    if (_psScope !== 'sel') return;
    if (_psSelected.has(pageNum)) { _psSelected.delete(pageNum); wrap.classList.remove('pr-thumb--selected'); }
    else { _psSelected.add(pageNum); wrap.classList.add('pr-thumb--selected'); }
    psUpdateSelInfo();
  }

  function psHighlightRange() {
    const str = document.getElementById('ps-range')?.value || '';
    const highlighted = str ? _parsePageRanges(str, _psPagesTotal) : [];
    document.querySelectorAll('#ps-thumbs .pr-thumb').forEach(t => {
      const n = parseInt(t.dataset.page);
      t.classList.toggle('pr-thumb--selected', highlighted.includes(n));
    });
    psUpdateSelInfo(highlighted);
  }

  function psUpdateSelInfo(pages) {
    const info = document.getElementById('ps-sel-info');
    if (!info) return;
    let list;
    if (_psScope === 'all') list = Array.from({length:_psPagesTotal},(_,i)=>i+1);
    else if (_psScope === 'sel') list = [..._psSelected].sort((a,b)=>a-b);
    else list = pages || [];
    info.textContent = list.length ? `${list.length} páginas seleccionadas (${list.slice(0,8).join(', ')}${list.length>8?'…':''})` : 'ninguna';
  }

  async function psSplit() {
    if (!_psFile) return;
    toggleLoader('ps-loader', true);
    try {
      const { PDFDocument } = await _loadPdfLib();
      const srcPdf = await PDFDocument.load(await _psFile.arrayBuffer(), { ignoreEncryption:true });
      let pageNums;
      if (_psScope === 'all') pageNums = Array.from({length:_psPagesTotal}, (_,i)=>i+1);
      else if (_psScope === 'sel') pageNums = [..._psSelected].sort((a,b)=>a-b);
      else pageNums = _parsePageRanges(document.getElementById('ps-range').value, _psPagesTotal);
      if (!pageNums.length) throw new Error('No se encontraron páginas válidas');

      const files = [];
      for (const num of pageNums) {
        const newPdf = await PDFDocument.create();
        const [page] = await newPdf.copyPages(srcPdf, [num-1]);
        newPdf.addPage(page);
        const bytes = await newPdf.save();
        files.push({ name: _outName(_psFile, `pag${num}`, 'pdf'), bytes });
      }

      // más de 3 archivos: los navegadores bloquean/preguntan ante muchas descargas
      // seguidas, así que los empaquetamos en un .zip en vez de dispararlas una por una.
      if (files.length > 3) {
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
        const zip = new JSZip();
        files.forEach(f => zip.file(f.name, f.bytes));
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(zipBlob);
        a.download = _outName(_psFile, 'paginas', 'zip'); a.click();
      } else {
        for (const f of files) {
          const blob = new Blob([f.bytes], {type:'application/pdf'});
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
          a.download = f.name; a.click();
          await new Promise(r => setTimeout(r, 200));
        }
      }

      toggleLoader('ps-loader', false);
      showResult('ps-result', `✅ ${pageNums.length} páginas exportadas${files.length > 3 ? ' en un .zip' : ''}`);
      Audio.success();
    } catch(e) { toggleLoader('ps-loader',false); showResult('ps-result','❌ '+_errHtml(e),true); Audio.error(); }
  }

  // ── pdf compress ──
  let _pcFile = null, _pcOrigSize = 0;

  async function pcLoad() {
    const f = document.getElementById('pc-file').files[0]; if (!f) return;
    _pcFile = f; _pcOrigSize = f.size;
    document.getElementById('pc-filename').textContent = f.name;
    document.getElementById('pc-upload-screen').style.display = 'none';
    document.getElementById('pc-editor').style.display = 'block';
    document.getElementById('pc-orig-size').textContent = fmtSize(f.size);
    pcSetLevel();
    document.getElementById('pc-result').style.display = 'none';

    const pdf = await _openPdfForEditor('pc', f, pcReset); if (!pdf) return;
    document.getElementById('pc-pages-info').textContent = `${pdf.numPages} páginas`;

    const thumbsEl = document.getElementById('pc-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb';
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      thumbsEl.appendChild(wrap);
    }
  }

  function pcReset() {
    _pcFile = null;
    document.getElementById('pc-upload-screen').style.display = 'block';
    document.getElementById('pc-editor').style.display = 'none';
    document.getElementById('pc-file').value = '';
    document.getElementById('pc-thumbs').innerHTML = '';
  }

  /* Niveles de compresión (2026-12-23): antes el modo normal solo borraba
     metadatos y casi no achicaba nada, y el agresivo convertía todo en foto.
     Ahora se re-guardan las imágenes que tiene el PDF adentro (JPEG más
     liviano y, si son enormes, más chicas) y el texto queda intacto. */
  const PC_LEVELS = {
    light:  { q: 0.85, maxPx: 2600, raster: 2.0, hint: 'Casi no se nota la diferencia en las fotos. Achica menos.' },
    medium: { q: 0.72, maxPx: 1800, raster: 1.6, hint: 'Buen equilibrio: las fotos se siguen viendo bien en pantalla e impresas.' },
    strong: { q: 0.55, maxPx: 1200, raster: 1.25, hint: 'Lo más liviano posible. Las fotos pueden perder algo de detalle.' },
  };
  let _pcLevel = 'medium';

  function pcSetLevel(level) {
    if (level) _pcLevel = level;
    Object.keys(PC_LEVELS).forEach(k => {
      const b = document.getElementById('pc-lvl-' + k);
      if (!b) return;
      b.classList.toggle('active', k === _pcLevel);
      b.setAttribute('aria-checked', k === _pcLevel ? 'true' : 'false');
    });
    const hint = document.getElementById('pc-level-hint');
    if (hint) hint.textContent = PC_LEVELS[_pcLevel].hint;
  }

  // ¿es un stream de imagen que sabemos volver a comprimir sin romperlo?
  function _pcImageInfo(PDFLib, pdf, dict) {
    const { PDFName, PDFArray, PDFNumber, PDFBool } = PDFLib;
    const N = n => PDFName.of(n);
    if (dict.get(N('Subtype')) !== N('Image')) return null;
    if (dict.get(N('ImageMask')) === PDFBool.True) return null;
    if (dict.has(N('Decode')) || dict.has(N('Mask'))) return null;
    const bpc = dict.get(N('BitsPerComponent'));
    if (!(bpc instanceof PDFNumber) || bpc.asNumber() !== 8) return null;
    let filter = dict.get(N('Filter'));
    if (filter instanceof PDFArray) {
      if (filter.size() !== 1) return null;
      filter = filter.get(0);
    }
    let kind = null;
    if (filter === N('DCTDecode')) kind = 'jpeg';
    else if (filter === N('FlateDecode')) kind = 'flate';
    else return null;
    // espacio de color: solo RGB o gris (directo o ICCBased con 3/1 componentes)
    let cs = dict.get(N('ColorSpace'));
    cs = cs && pdf.context.lookup(cs);
    let comps = 0, iccRgb = false;
    if (cs === N('DeviceRGB')) comps = 3;
    else if (cs === N('DeviceGray')) comps = 1;
    else if (cs instanceof PDFArray && cs.get(0) === N('ICCBased')) {
      const icc = pdf.context.lookup(cs.get(1));
      const n = icc && icc.dict && icc.dict.get(N('N'));
      comps = n instanceof PDFNumber ? n.asNumber() : 0;
      if (comps === 3) iccRgb = true;
      else if (comps !== 1) return null;
    } else return null;
    if (kind === 'flate') {
      const parms = dict.get(N('DecodeParms'));
      const p = parms && pdf.context.lookup(parms);
      const pred = p && p.get && p.get(N('Predictor'));
      if (pred instanceof PDFNumber && pred.asNumber() > 1) return null;
    }
    const w = dict.get(N('Width')), h = dict.get(N('Height'));
    if (!(w instanceof PDFNumber) || !(h instanceof PDFNumber)) return null;
    return { kind, comps, iccRgb, w: w.asNumber(), h: h.asNumber() };
  }

  async function _pcInflate(bytes) {
    const ds = new DecompressionStream('deflate');
    const out = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(out).arrayBuffer());
  }

  // devuelve los bytes del JPEG nuevo, o null si no conviene o no se pudo
  async function _pcRecompressImage(info, bytes, lvl) {
    let source;
    if (info.kind === 'jpeg') {
      source = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    } else {
      if (typeof DecompressionStream === 'undefined') return null;
      const raw = await _pcInflate(bytes);
      if (raw.length < info.w * info.h * info.comps) return null;
      const c = document.createElement('canvas');
      c.width = info.w; c.height = info.h;
      const ctx = c.getContext('2d');
      const img = ctx.createImageData(info.w, info.h);
      const d = img.data;
      for (let p = 0, s = 0; p < info.w * info.h; p++, s += info.comps) {
        if (info.comps === 3) { d[p*4] = raw[s]; d[p*4+1] = raw[s+1]; d[p*4+2] = raw[s+2]; }
        else { d[p*4] = d[p*4+1] = d[p*4+2] = raw[s]; }
        d[p*4+3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      source = c;
    }
    const sw = source.width, sh = source.height;
    const scale = Math.min(1, lvl.maxPx / Math.max(sw, sh));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(sw * scale));
    out.height = Math.max(1, Math.round(sh * scale));
    const octx = out.getContext('2d');
    octx.fillStyle = '#fff'; octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(source, 0, 0, out.width, out.height);
    if (source.close) source.close();
    const blob = await new Promise(r => out.toBlob(r, 'image/jpeg', lvl.q));
    if (!blob) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), w: out.width, h: out.height };
  }

  async function _pcCompressImages(pdf, lvl, onProgress) {
    const PDFLib = window.PDFLib;
    const { PDFName, PDFRawStream, PDFNumber } = PDFLib;
    const N = n => PDFName.of(n);
    const objs = pdf.context.enumerateIndirectObjects();
    // las imágenes que se usan como máscara de transparencia de otra no se tocan
    const masks = new Set();
    objs.forEach(([, o]) => {
      if (o instanceof PDFRawStream) { const m = o.dict.get(N('SMask')); if (m) masks.add(m.toString()); }
    });
    const candidates = objs.filter(([ref, o]) =>
      o instanceof PDFRawStream && !masks.has(ref.toString()) && _pcImageInfo(PDFLib, pdf, o.dict));
    let done = 0, changed = 0;
    for (const [ref, o] of candidates) {
      const info = _pcImageInfo(PDFLib, pdf, o.dict);
      try {
        const res = await _pcRecompressImage(info, o.contents, lvl);
        if (res && res.bytes.length < o.contents.length * 0.95) {
          const dict = o.dict.clone(pdf.context);
          dict.set(N('Filter'), N('DCTDecode'));
          dict.delete(N('DecodeParms'));
          dict.set(N('Width'), PDFNumber.of(res.w));
          dict.set(N('Height'), PDFNumber.of(res.h));
          dict.set(N('BitsPerComponent'), PDFNumber.of(8));
          if (!info.iccRgb) dict.set(N('ColorSpace'), N('DeviceRGB')); // el JPEG del navegador siempre es RGB
          dict.set(N('Length'), PDFNumber.of(res.bytes.length));
          pdf.context.assign(ref, PDFRawStream.of(dict, res.bytes));
          changed++;
        }
      } catch (e) { /* imagen rara: se deja como estaba */ }
      done++;
      if (onProgress) onProgress(done, candidates.length);
    }
    return { total: candidates.length, changed };
  }

  async function pcCompress() {
    if (!_pcFile) return;
    const btn = document.getElementById('pc-btn');
    if (btn) btn.disabled = true;
    toggleLoader('pc-loader', true);
    const loaderTxt = document.querySelector('#pc-loader .loader__txt');
    const setTxt = t => { if (loaderTxt) loaderTxt.textContent = t; };
    document.getElementById('pc-result').style.display = 'none';
    try {
      const lvl = PC_LEVELS[_pcLevel];
      const aggressive = document.getElementById('pc-aggressive').checked;
      const { PDFDocument } = await _loadPdfLib();
      const srcBytes = await _pcFile.arrayBuffer();
      let blob, note = '';
      if (aggressive) {
        const pdfjs = await _loadPdfJs();
        const srcPdf = await pdfjs.getDocument({ data: srcBytes.slice(0) }).promise;
        const outPdf = await PDFDocument.create();
        for (let i = 1; i <= srcPdf.numPages; i++) {
          setTxt(`⏳ página ${i} de ${srcPdf.numPages}...`);
          const page = await srcPdf.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: lvl.raster });
          const c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const jpg = await new Promise(r => c.toBlob(r, 'image/jpeg', lvl.q));
          const img = await outPdf.embedJpg(await jpg.arrayBuffer());
          // la página conserva su tamaño real; solo la imagen tiene más resolución
          const newPage = outPdf.addPage([base.width, base.height]);
          newPage.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
        }
        blob = new Blob([await outPdf.save()], { type: 'application/pdf' });
        note = 'Cada página quedó como imagen: el texto ya no se puede copiar ni buscar.';
      } else {
        let pdf;
        try {
          pdf = await PDFDocument.load(srcBytes);
        } catch (e) {
          if (/encrypt/i.test(e.message || '')) throw new Error('Este PDF tiene contraseña o restricciones y no se puede comprimir acá sin romperlo.');
          throw e;
        }
        setTxt('⏳ revisando las imágenes del PDF...');
        const stats = await _pcCompressImages(pdf, lvl, (d, t) => setTxt(`⏳ imagen ${d} de ${t}...`));
        pdf.setTitle(''); pdf.setAuthor(''); pdf.setSubject('');
        pdf.setKeywords([]); pdf.setProducer(''); pdf.setCreator('');
        blob = new Blob([await pdf.save({ useObjectStreams: true })], { type: 'application/pdf' });
        note = stats.total
          ? `Se achicaron ${stats.changed} de ${stats.total} imágenes. El texto sigue siendo texto.`
          : 'No tiene fotos ni imágenes para achicar, así que se gana poco.';
      }
      toggleLoader('pc-loader', false);
      setTxt('⏳ comprimiendo PDF...');
      const saved = Math.round((1 - blob.size / _pcFile.size) * 100);
      if (blob.size >= _pcFile.size * 0.98) {
        // no ofrecemos un archivo igual o más pesado que el original
        const why = aggressive
          ? 'Convertirlo en imágenes lo dejaría igual o más pesado, así que conviene dejarlo como está.'
          : note + ' Si es un escaneo, probá con "Convertir cada página en imagen".';
        showResult('pc-result',
          `Este PDF ya estaba bien comprimido: no se pudo achicar más (${fmtSize(_pcFile.size)}).` +
          `<br><small class="pc-hint">${escHtml(why)}</small>`);
        Audio.success();
        return;
      }
      const url = URL.createObjectURL(blob);
      const name = _pcFile.name.replace(/\.pdf$/i, '') + '-comprimido.pdf';
      const a = document.createElement('a'); a.href = url; a.download = name; a.click();
      showResult('pc-result',
        `✅ ${fmtSize(_pcFile.size)} → ${fmtSize(blob.size)} <b style="color:var(--accent)">(-${saved}%)</b>` +
        `<br><small class="pc-hint">${escHtml(note)}</small>` +
        `<br><a href="${url}" download="${escHtml(name)}" class="dl-link">⬇️ Descargar PDF</a>`);
      Audio.success();
    } catch (e) {
      toggleLoader('pc-loader', false);
      setTxt('⏳ comprimiendo PDF...');
      showResult('pc-result', '❌ ' + _errHtml(e, 'No se pudo comprimir este PDF.') + _retryBtn('ToolFn.pcCompress()'), true);
      Audio.error();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── pdf to jpg ──
  let _pjFile = null, _pjPages = 0, _pjPdfDoc = null;

  async function pjLoad() {
    const f = document.getElementById('pj-file').files[0]; if (!f) return;
    _pjFile = f;
    document.getElementById('pj-filename').textContent = f.name;
    document.getElementById('pj-upload-screen').style.display = 'none';
    document.getElementById('pj-editor').style.display = 'block';

    _pjPdfDoc = await _openPdfForEditor('pj', f, pjReset); if (!_pjPdfDoc) return;
    _pjPages = _pjPdfDoc.numPages;
    document.getElementById('pj-pages-info').textContent = `${_pjPages} páginas · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('pj-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= _pjPages; i++) {
      const page = await _pjPdfDoc.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb';
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      thumbsEl.appendChild(wrap);
    }
  }

  function pjReset() {
    _pjFile = null; _pjPdfDoc = null;
    document.getElementById('pj-upload-screen').style.display = 'block';
    document.getElementById('pj-editor').style.display = 'none';
    document.getElementById('pj-file').value = '';
    document.getElementById('pj-thumbs').innerHTML = '';
    document.getElementById('pj-previews').innerHTML = '';
  }

  function pjUpdateScaleLabel() {
    const v = parseFloat(document.getElementById('pj-scale').value);
    const labels = {1:'Estándar (1x)',1.5:'Media (1.5x)',2:'Alta (2x)',2.5:'Muy alta (2.5x)',3:'Máxima (3x)'};
    document.getElementById('pj-scale-lbl').textContent = labels[v] || v + 'x';
  }

  function pjUpdateQLLabel() {
    document.getElementById('pj-ql').textContent = document.getElementById('pj-quality').value;
  }

  async function pjConvert(asZip = false) {
    if (!_pjFile) return;
    toggleLoader('pj-loader', true);
    const previews = document.getElementById('pj-previews');
    previews.innerHTML = '';
    const progressEl = document.getElementById('pj-progress');
    try {
      const pdfjs = await _loadPdfJs();
      const scale = parseFloat(document.getElementById('pj-scale').value);
      const quality = parseInt(document.getElementById('pj-quality').value) / 100;
      const pdf = await pdfjs.getDocument({ data: await _pjFile.arrayBuffer() }).promise;
      const blobs = [];

      for (let i = 1; i <= pdf.numPages; i++) {
        progressEl.textContent = `Página ${i} de ${pdf.numPages}…`;
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;

        await new Promise(resolve => {
          canvas.toBlob(blob => {
            const url = URL.createObjectURL(blob);
            blobs.push({ blob, name: _outName(_pjFile, `pag${i}`, 'jpg') });
            const wrap = document.createElement('div');
            wrap.style.cssText = 'text-align:center';
            wrap.innerHTML = `<img src="${url}" alt="Página ${i} del PDF convertida a imagen" style="width:100%;border-radius:6px;border:1px solid var(--border)">
              <a href="${url}" download="${escHtml(_outName(_pjFile, `pag${i}`, 'jpg'))}" style="display:block;font-size:.68rem;color:var(--accent);font-family:var(--mono);margin-top:.2rem">⬇️ pag ${i}</a>`;
            previews.appendChild(wrap);
            resolve();
          }, 'image/jpeg', quality);
        });

        if (!asZip) {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blobs[blobs.length-1].blob);
          a.download = _outName(_pjFile, `pag${i}`, 'jpg'); a.click();
          await new Promise(r => setTimeout(r, 300));
        }
      }

      if (asZip) {
        // Use JSZip if available, else fallback to individual downloads
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
        const zip = new JSZip();
        blobs.forEach(({ blob, name }) => zip.file(name, blob));
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(zipBlob);
        a.download = _outName(_pjFile, 'jpg', 'zip'); a.click();
      }

      toggleLoader('pj-loader', false);
      progressEl.textContent = '';
      Audio.success();
    } catch(e) {
      toggleLoader('pj-loader',false);
      progressEl.textContent = '❌ ' + _errText(e);
      Audio.error();
    }
  }

  // ── pdf unlock ──
  let _puFile = null;

  async function puLoad() {
    const f = document.getElementById('pu-file').files[0]; if (!f) return;
    _puFile = f;
    document.getElementById('pu-filename').textContent = f.name;
    document.getElementById('pu-upload-screen').style.display = 'none';
    document.getElementById('pu-editor').style.display = 'block';
    document.getElementById('pu-orig-size').textContent = fmtSize(f.size);

    // detect restrictions via PDF-lib
    try {
      const { PDFDocument } = await _loadPdfLib();
      const pdf = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
      // pdf-lib doesn't expose permission flags directly but we can infer from context
      const enc = pdf.context.lookup(pdf.context.trailerInfo.Encrypt);
      const hasEnc = !!enc;
      const badge = (ok) => ok
        ? `<span style="color:var(--accent)">✅ Permitido</span>`
        : `<span style="color:var(--accent2)">🔒 Restringido</span>`;
      if (hasEnc) {
        document.getElementById('pu-r-print-val').innerHTML = badge(false);
        document.getElementById('pu-r-copy-val').innerHTML  = badge(false);
        document.getElementById('pu-r-edit-val').innerHTML  = badge(false);
      } else {
        document.getElementById('pu-r-print-val').innerHTML = badge(true);
        document.getElementById('pu-r-copy-val').innerHTML  = badge(true);
        document.getElementById('pu-r-edit-val').innerHTML  = badge(true);
      }
    } catch(e) {
      ['print','copy','edit'].forEach(k => {
        document.getElementById('pu-r-'+k+'-val').textContent = 'No disponible';
      });
    }

    document.getElementById('pu-pages-info').textContent = `${fmtSize(f.size)}`;

    // generate thumbnails
    try {
      const pdfjs = await _loadPdfJs();
      const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      document.getElementById('pu-pages-info').textContent = `${pdf.numPages} páginas · ${fmtSize(f.size)}`;
      const thumbsEl = document.getElementById('pu-thumbs');
      thumbsEl.innerHTML = '';
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 0.3 });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        const wrap = document.createElement('div');
        wrap.className = 'pr-thumb';
        wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas></div><p class="pr-thumb__num">${i}</p>`;
        wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
        thumbsEl.appendChild(wrap);
      }
    } catch(e) { /* thumbnails optional */ }
  }

  function puReset() {
    _puFile = null;
    document.getElementById('pu-upload-screen').style.display = 'block';
    document.getElementById('pu-editor').style.display = 'none';
    document.getElementById('pu-file').value = '';
    document.getElementById('pu-thumbs').innerHTML = '';
  }

  async function puUnlock() {
    if (!_puFile) return;
    toggleLoader('pu-loader', true);
    try {
      const { PDFDocument } = await _loadPdfLib();
      const pdf = await PDFDocument.load(await _puFile.arrayBuffer(), { ignoreEncryption:true });
      const bytes = await pdf.save();
      const blob = new Blob([bytes], {type:'application/pdf'});
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = 'taro-unlocked.pdf'; a.click();
      toggleLoader('pu-loader', false);
      showResult('pu-result', '✅ Restricciones eliminadas · ' + fmtSize(blob.size));
      Audio.success();
    } catch(e) { toggleLoader('pu-loader',false); showResult('pu-result','❌ '+e.message,true); Audio.error(); }
  }

  // ── pdf rotate ──
  let _prFile = null, _prPagesTotal = 0, _prDeg = 90, _prScope = 'all', _prSelected = new Set(), _prMode = 'rotate';

  async function prLoad() {
    const f = document.getElementById('pr-file').files[0]; if (!f) return;
    _prFile = f;
    _prSelected = new Set();
    _prScope = 'all';
    _prDeg = 90;
    document.getElementById('pr-filename').textContent = f.name;
    document.getElementById('pr-upload-screen').style.display = 'none';
    document.getElementById('pr-editor').style.display = 'block';

    const pdf = await _openPdfForEditor('pr', f, prReset); if (!pdf) return;
    _prPagesTotal = pdf.numPages;
    document.getElementById('pr-pages-info').textContent = `${_prPagesTotal} páginas · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('pr-thumbs');
    thumbsEl.innerHTML = '';

    for (let i = 1; i <= _prPagesTotal; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;

      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb';
      wrap.dataset.page = i;
      wrap.innerHTML = `
        <div class="pr-thumb__canvas-wrap">
          <canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas>
          <div class="pr-thumb__overlay"><span class="pr-thumb__rot-badge" id="pr-badge-${i}"></span></div>
        </div>
        <p class="pr-thumb__num">${i}</p>
      `;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      wrap.addEventListener('click', () => prToggleSelect(i, wrap));
      thumbsEl.appendChild(wrap);
    }
    prUpdatePreview();
  }

  function prReset() {
    _prFile = null; _prPagesTotal = 0; _prSelected = new Set();
    document.getElementById('pr-upload-screen').style.display = 'block';
    document.getElementById('pr-editor').style.display = 'none';
    document.getElementById('pr-file').value = '';
  }

  function prSetMode(mode, btn) {
    _prMode = mode;
    document.querySelectorAll('.pr-mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const rotOpts = document.getElementById('pr-rotate-opts');
    if (rotOpts) rotOpts.style.display = mode === 'rotate' ? 'block' : 'none';
    prUpdatePreview();
  }

  function prOnSlider(val) {
    _prDeg = parseInt(val);
    const lbl = document.getElementById('pr-deg-label');
    if (lbl) lbl.textContent = _prDeg + '°';
    // quitar active de snap buttons
    document.querySelectorAll('.pr-deg-btn').forEach(b => {
      b.classList.toggle('active', parseInt(b.textContent) === _prDeg);
    });
    prUpdatePreview();
  }

  function prSnapDeg(deg) {
    _prDeg = deg;
    const slider = document.getElementById('pr-deg-slider');
    if (slider) slider.value = deg;
    const lbl = document.getElementById('pr-deg-label');
    if (lbl) lbl.textContent = deg + '°';
    document.querySelectorAll('.pr-deg-btn').forEach(b => {
      b.classList.toggle('active', parseInt(b.textContent) === deg);
    });
    prUpdatePreview();
  }

  function prSetDeg(deg, btn) {
    _prDeg = deg;
    document.querySelectorAll('.pr-deg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    prUpdatePreview();
  }

  function prSetScope(scope, btn) {
    _prScope = scope;
    document.querySelectorAll('.pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('pr-range-row').style.display = scope === 'range' ? 'block' : 'none';
    document.getElementById('pr-sel-hint').style.display = scope === 'sel' ? 'block' : 'none';
    document.querySelectorAll('.pr-thumb').forEach(t => {
      t.classList.toggle('pr-thumb--selectable', scope === 'sel');
      if (scope !== 'sel') t.classList.remove('pr-thumb--active');
    });
    if (scope !== 'sel') _prSelected = new Set();
    prUpdatePreview();
  }

  function prToggleSelect(pageNum, el) {
    if (_prScope !== 'sel') return;
    if (_prSelected.has(pageNum)) {
      _prSelected.delete(pageNum);
      el.classList.remove('pr-thumb--active');
    } else {
      _prSelected.add(pageNum);
      el.classList.add('pr-thumb--active');
    }
    prUpdatePreview();
  }

  function prGetTargetPages() {
    if (_prScope === 'all') return Array.from({length:_prPagesTotal},(_,i)=>i+1);
    if (_prScope === 'sel') return [..._prSelected].sort((a,b)=>a-b);
    return _parsePageRanges(document.getElementById('pr-range')?.value || '', _prPagesTotal);
  }

  function prUpdatePreview() {
    const pages = prGetTargetPages();
    const wrap = document.getElementById('pr-preview-wrap'); if (!wrap) return;

    // badges en miniaturas
    document.querySelectorAll('.pr-thumb__rot-badge').forEach(b => b.textContent = '');
    const badgeLabel = _prMode === 'rotate' ? _prDeg + '°' : (_prMode === 'mirror-h' ? '↔' : '↕');
    pages.forEach(n => {
      const badge = document.getElementById('pr-badge-' + n);
      if (badge) badge.textContent = badgeLabel;
    });

    if (!pages.length) {
      wrap.innerHTML = '<span style="font-size:.72rem;color:var(--fg3);font-family:var(--mono)">ninguna página seleccionada</span>';
      return;
    }

    const toShow = pages.slice(0, 4);
    wrap.innerHTML = '';
    toShow.forEach(n => {
      const srcCanvas = document.querySelector(`.pr-thumb[data-page="${n}"] canvas`);
      if (!srcCanvas) return;
      const sw = srcCanvas.width, sh = srcCanvas.height;
      let dw = sw, dh = sh;

      if (_prMode === 'rotate') {
        const swap = _prDeg === 90 || _prDeg === 270;
        dw = swap ? sh : sw; dh = swap ? sw : sh;
      }

      const c = document.createElement('canvas');
      c.width = dw; c.height = dh;
      const ctx = c.getContext('2d');

      if (_prMode === 'rotate') {
        ctx.translate(dw/2, dh/2);
        ctx.rotate(_prDeg * Math.PI / 180);
        ctx.drawImage(srcCanvas, -sw/2, -sh/2);
      } else if (_prMode === 'mirror-h') {
        ctx.translate(dw, 0); ctx.scale(-1, 1);
        ctx.drawImage(srcCanvas, 0, 0);
      } else {
        ctx.translate(0, dh); ctx.scale(1, -1);
        ctx.drawImage(srcCanvas, 0, 0);
      }

      const div = document.createElement('div');
      div.style.cssText = 'text-align:center';
      div.innerHTML = `<p style="font-size:.6rem;color:var(--accent);font-family:var(--mono);margin-bottom:.2rem">pág ${n}</p>`;
      c.style.cssText = 'max-width:70px;max-height:90px;border-radius:4px;border:1.5px solid var(--accent);display:block';
      div.prepend(c);
      wrap.appendChild(div);
    });
    if (pages.length > 4) {
      const more = document.createElement('span');
      more.style.cssText = 'font-size:.7rem;color:var(--fg3);font-family:var(--mono);align-self:center';
      more.textContent = '+' + (pages.length - 4) + ' más';
      wrap.appendChild(more);
    }
  }

  async function prRotate() {
    if (!_prFile) return;
    const pageNums = prGetTargetPages();
    if (!pageNums.length) { showResult('pr-result','❌ Seleccioná al menos una página.',true); Audio.error(); return; }
    toggleLoader('pr-loader', true);
    try {
      if (_prMode === 'rotate') {
        // rotación simple con pdf-lib
        const { PDFDocument, degrees } = await _loadPdfLib();
        const pdf = await PDFDocument.load(await _prFile.arrayBuffer(), { ignoreEncryption:true });
        pageNums.forEach(n => {
          const page = pdf.getPage(n-1);
          page.setRotation(degrees((page.getRotation().angle + _prDeg) % 360));
        });
        const bytes = await pdf.save();
        const blob = new Blob([bytes], {type:'application/pdf'});
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = _outName(_prFile, 'rotado', 'pdf'); a.click();
        toggleLoader('pr-loader', false);
        showResult('pr-result', `✅ ${pageNums.length} página${pageNums.length>1?'s':''} rotada${pageNums.length>1?'s':''} ${_prDeg}°`);
      } else {
        // mirror: renderizar cada página con canvas y reconstruir PDF
        const pdfjs = await _loadPdfJs();
        const { PDFDocument } = await _loadPdfLib();
        const srcPdf = await pdfjs.getDocument({ data: await _prFile.arrayBuffer() }).promise;
        const outPdf = await PDFDocument.create();

        for (let i = 1; i <= srcPdf.numPages; i++) {
          const page = await srcPdf.getPage(i);
          const vp = page.getViewport({ scale: 2 });
          const c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          const ctx = c.getContext('2d');

          if (pageNums.includes(i)) {
            // aplicar espejo
            if (_prMode === 'mirror-h') {
              ctx.translate(vp.width, 0); ctx.scale(-1, 1);
            } else {
              ctx.translate(0, vp.height); ctx.scale(1, -1);
            }
          }
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          const imgData = c.toDataURL('image/jpeg', 0.92);
          const imgBytes = await fetch(imgData).then(r => r.arrayBuffer());
          const img = await outPdf.embedJpg(imgBytes);
          const newPage = outPdf.addPage([vp.width, vp.height]);
          newPage.drawImage(img, { x:0, y:0, width:vp.width, height:vp.height });
        }

        const bytes = await outPdf.save();
        const blob = new Blob([bytes], {type:'application/pdf'});
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = _outName(_prFile, 'espejado', 'pdf'); a.click();
        toggleLoader('pr-loader', false);
        const label = _prMode === 'mirror-h' ? 'horizontal' : 'vertical';
        showResult('pr-result', `✅ Espejo ${label} aplicado · ${pageNums.length} página${pageNums.length>1?'s':''}`);
      }
      Audio.success();
    } catch(e) { toggleLoader('pr-loader',false); showResult('pr-result','❌ '+_errHtml(e),true); Audio.error(); }
  }
  // ── pdf delete pages ──
  let _pdFile = null, _pdPagesTotal = 0, _pdSelected = new Set();

  async function pdLoad() {
    const f = document.getElementById('pd-file').files[0]; if (!f) return;
    _pdFile = f; _pdSelected = new Set();
    document.getElementById('pd-filename').textContent = f.name;
    document.getElementById('pd-upload-screen').style.display = 'none';
    document.getElementById('pd-editor').style.display = 'block';

    const pdf = await _openPdfForEditor('pd', f, pdReset); if (!pdf) return;
    _pdPagesTotal = pdf.numPages;
    document.getElementById('pd-pages-info').textContent = `${_pdPagesTotal} páginas · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('pd-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= _pdPagesTotal; i++) {
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb'; wrap.dataset.page = i;
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas><div class="pr-thumb__overlay" id="pd-ov-${i}"></div></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      wrap.addEventListener('click', () => pdToggleSelect(i, wrap));
      thumbsEl.appendChild(wrap);
    }
    pdUpdateInfo();
  }

  function pdReset() {
    _pdFile = null; _pdPagesTotal = 0; _pdSelected = new Set();
    document.getElementById('pd-upload-screen').style.display = 'block';
    document.getElementById('pd-editor').style.display = 'none';
    document.getElementById('pd-file').value = '';
    document.getElementById('pd-thumbs').innerHTML = '';
  }

  function pdToggleSelect(pageNum, wrap) {
    if (_pdSelected.has(pageNum)) {
      _pdSelected.delete(pageNum);
      wrap.classList.remove('pr-thumb--selected');
      wrap.style.opacity = '1';
    } else {
      _pdSelected.add(pageNum);
      wrap.classList.add('pr-thumb--selected');
      wrap.style.opacity = '.45';
    }
    pdUpdateInfo();
  }

  function pdUpdateInfo() {
    const toDelete = [..._pdSelected].sort((a,b)=>a-b);
    const keep = _pdPagesTotal - toDelete.length;
    const selInfo  = document.getElementById('pd-sel-info');
    const keepInfo = document.getElementById('pd-keep-info');
    selInfo.textContent  = toDelete.length ? toDelete.join(', ') : 'ninguna';
    keepInfo.textContent = keep > 0 ? `${keep} página${keep>1?'s':''} restante${keep>1?'s':''}` : '⚠️ Quedaría vacío';
  }

  async function pdDelete() {
    if (!_pdFile) return;
    const toDelete = [..._pdSelected];
    if (!toDelete.length) { showResult('pd-result','❌ Seleccioná al menos una página.',true); Audio.error(); return; }
    if (toDelete.length >= _pdPagesTotal) { showResult('pd-result','❌ No podés eliminar todas las páginas.',true); Audio.error(); return; }
    toggleLoader('pd-loader', true);
    try {
      const { PDFDocument } = await _loadPdfLib();
      const pdf = await PDFDocument.load(await _pdFile.arrayBuffer(), { ignoreEncryption:true });
      const keepPages = Array.from({length:_pdPagesTotal},(_,i)=>i+1).filter(n=>!toDelete.includes(n));
      const newPdf = await PDFDocument.create();
      const copied = await newPdf.copyPages(pdf, keepPages.map(n=>n-1));
      copied.forEach(p => newPdf.addPage(p));
      const bytes = await newPdf.save();
      const blob = new Blob([bytes], {type:'application/pdf'});
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = _outName(_pdFile, 'editado', 'pdf'); a.click();
      toggleLoader('pd-loader', false);
      showResult('pd-result', `✅ ${toDelete.length} página${toDelete.length>1?'s':''} eliminada${toDelete.length>1?'s':''} · ${fmtSize(blob.size)}`);
      Audio.success();
    } catch(e) { toggleLoader('pd-loader',false); showResult('pd-result','❌ '+_errHtml(e),true); Audio.error(); }
  }

  // ── pdf ocr ──
  let _poFile = null, _poPagesTotal = 0, _poScope = 'all', _poSelected = new Set();

  async function poLoad() {
    const f = document.getElementById('po-file').files[0]; if (!f) return;
    _poFile = f; _poSelected = new Set(); _poPagesTotal = 0;
    document.getElementById('po-name').textContent = f.name;
    document.getElementById('po-info').style.display = 'block';

    const isPdf = f.type === 'application/pdf';
    const pdfOptsEl = document.getElementById('po-pdf-opts');
    pdfOptsEl.style.display = isPdf ? 'block' : 'none';

    if (isPdf) {
      const pdfjs = await _loadPdfJs();
      const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      _poPagesTotal = pdf.numPages;
      const thumbsEl = document.getElementById('po-thumbs');
      thumbsEl.innerHTML = '';
      for (let i = 1; i <= _poPagesTotal; i++) {
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 0.25 });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        const wrap = document.createElement('div');
        wrap.className = 'pr-thumb'; wrap.dataset.page = i;
        wrap.style.cssText = 'width:52px;flex-shrink:0';
        wrap.innerHTML = `<div class="pr-thumb__canvas-wrap" style="height:70px"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;height:100%;object-fit:cover;display:block"></canvas></div><p class="pr-thumb__num">${i}</p>`;
        wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
        wrap.addEventListener('click', () => poToggleSelect(i, wrap));
        thumbsEl.appendChild(wrap);
      }
    }
  }

  function poSetScope(scope, btn) {
    _poScope = scope;
    document.querySelectorAll('#po-pdf-opts .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('po-sel-hint').style.display = scope === 'sel' ? 'block' : 'none';
  }

  function poToggleSelect(pageNum, wrap) {
    if (_poScope !== 'sel') return;
    if (_poSelected.has(pageNum)) { _poSelected.delete(pageNum); wrap.classList.remove('pr-thumb--selected'); }
    else { _poSelected.add(pageNum); wrap.classList.add('pr-thumb--selected'); }
  }

  async function poOCR() {
    if (!_poFile) return;
    toggleLoader('po-loader', true);
    document.getElementById('po-result').style.display = 'none';
    const progress = document.getElementById('po-progress');
    const progressWrap = document.getElementById('po-progress-wrap');
    const progressBar  = document.getElementById('po-progress-bar');
    const progressPct  = document.getElementById('po-progress-pct');
    const progressLbl  = document.getElementById('po-progress-label');
    progressWrap.style.display = 'block';
    progress.textContent = 'Cargando Tesseract...';
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.0.4/tesseract.min.js');
      const lang = document.getElementById('po-lang').value;
      const isPdf = _poFile.type === 'application/pdf';

      let pagesToProcess = [];
      if (isPdf) {
        if (_poScope === 'all') pagesToProcess = Array.from({length:_poPagesTotal},(_,i)=>i+1);
        else pagesToProcess = [..._poSelected].sort((a,b)=>a-b);
        if (!pagesToProcess.length) pagesToProcess = [1];
      }

      const pdfjs = isPdf ? await _loadPdfJs() : null;
      const pdfDoc = isPdf ? await pdfjs.getDocument({ data: await _poFile.arrayBuffer() }).promise : null;

      let allText = '';
      const total = isPdf ? pagesToProcess.length : 1;

      for (let idx = 0; idx < total; idx++) {
        const pageLabel = isPdf ? `Página ${pagesToProcess[idx]}/${_poPagesTotal}` : 'Imagen';
        progressLbl.textContent = `${pageLabel} — reconociendo...`;
        progressBar.style.width = Math.round(idx / total * 100) + '%';
        progressPct.textContent = Math.round(idx / total * 100) + '%';

        let imageUrl;
        if (isPdf) {
          const page = await pdfDoc.getPage(pagesToProcess[idx]);
          const vp = page.getViewport({ scale: 2 });
          const canvas = document.createElement('canvas');
          canvas.width = vp.width; canvas.height = vp.height;
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
          imageUrl = canvas.toDataURL('image/png');
        } else {
          imageUrl = URL.createObjectURL(_poFile);
        }

        const result = await Tesseract.recognize(imageUrl, lang, {
          ...(IS_EXTENSION ? {
            workerPath: 'libs/worker.min.js',
            corePath: 'libs/tesseract-core',
            langPath: 'libs/tesseract-lang',
          } : {}),
          logger: m => {
            if (m.status === 'recognizing text') {
              const pct = Math.round((idx / total + m.progress / total) * 100);
              progressBar.style.width = pct + '%';
              progressPct.textContent = pct + '%';
              progressLbl.textContent = `${pageLabel} — ${Math.round(m.progress * 100)}%`;
            }
          }
        });
        const text = result.data.text.trim();
        if (text) allText += (isPdf ? `[Página ${pagesToProcess[idx]}]\n` : '') + text + '\n\n';
      }

      toggleLoader('po-loader', false);
      progressWrap.style.display = 'none';
      progress.textContent = '';
      if (!allText.trim()) throw new Error('No se encontró texto');
      document.getElementById('po-result').textContent = allText.trim();
      document.getElementById('po-result').style.display = 'block';
      document.getElementById('po-result-copy').style.display = 'block';
      Audio.success();
    } catch(e) {
      toggleLoader('po-loader', false);
      progressWrap.style.display = 'none';
      progress.textContent = '';
      document.getElementById('po-result').textContent = '❌ ' + _errText(e);
      document.getElementById('po-result').style.display = 'block';
      Audio.error();
    }
  }

  // ── imagen a texto (OCR de fotos/imágenes) ──
  // (2026-12-23) absorbió a la vieja "OCR — imagen a texto" (pdf-ocr): ahora
  // también acepta PDFs escaneados, con elección de páginas.
  let _ioFile = null, _ioPdf = null, _ioPagesTotal = 0, _ioScope = 'all', _ioSelected = new Set();

  const _ioIsPdf = f => f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name));

  async function ioLoad(inputId) {
    const f = document.getElementById(inputId).files[0]; if (!f) return;
    _ioFile = f; _ioPdf = null; _ioPagesTotal = 0; _ioSelected = new Set();
    const nameEl = document.getElementById('io-file-name');
    if (nameEl) nameEl.textContent = inputId === 'io-camera' ? '📷 ' + f.name : f.name;
    const isPdf = _ioIsPdf(f);
    let pdfError = '';
    const pdfOpts = document.getElementById('io-pdf-opts');
    if (pdfOpts) pdfOpts.style.display = isPdf ? 'block' : 'none';
    if (isPdf) {
      document.getElementById('io-preview-wrap').style.display = 'none';
      ioSetScope('all');
      const thumbsEl = document.getElementById('io-thumbs');
      thumbsEl.innerHTML = '';
      document.getElementById('io-pdf-pages').textContent = 'Leyendo el PDF...';
      try {
        const pdfjs = await _loadPdfJs();
        _ioPdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
        _ioPagesTotal = _ioPdf.numPages;
        document.getElementById('io-pdf-pages').textContent = _ioPagesTotal === 1 ? '1 página' : `${_ioPagesTotal} páginas`;
        for (let i = 1; i <= _ioPagesTotal; i++) {
          const page = await _ioPdf.getPage(i);
          const vp = page.getViewport({ scale: 0.25 });
          const c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          c.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
          await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
          // botón (no div) para que se pueda elegir con teclado; 52x70 > zona táctil mínima de 44x44
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pr-thumb';
          btn.dataset.page = i;
          btn.setAttribute('aria-pressed', 'false');
          btn.setAttribute('aria-label', 'Página ' + i);
          btn.style.cssText = 'width:52px;flex-shrink:0;padding:0;background:none;color:inherit;font:inherit';
          btn.innerHTML = `<div class="pr-thumb__canvas-wrap" style="height:70px"></div><p class="pr-thumb__num">${i}</p>`;
          btn.querySelector('.pr-thumb__canvas-wrap').appendChild(c);
          btn.addEventListener('click', () => _ioToggleSelect(i, btn));
          thumbsEl.appendChild(btn);
        }
      } catch (e) {
        document.getElementById('io-pdf-pages').textContent = '❌ No se pudo leer el PDF';
        _ioPdf = null;
        pdfError = e?.message || 'archivo dañado o protegido';
      }
    } else {
      document.getElementById('io-preview-img').src = URL.createObjectURL(f);
      document.getElementById('io-preview-wrap').style.display = 'block';
    }
    document.getElementById('io-info').style.display = 'block';
    document.getElementById('io-result').style.display = 'none';
    document.getElementById('io-result-copy').style.display = 'none';
    document.getElementById('io-dl').innerHTML = '';
    if (pdfError) _ioPdfError(inputId, pdfError);
  }

  // error al abrir el PDF: mensaje en el área de resultado (aria-live) + reintentar la lectura
  function _ioPdfError(inputId, msg) {
    showResult('io-result', `⚠️ No pude leer el PDF: ${escHtml(msg)}. Puede estar dañado o protegido con contraseña.` + _retryBtn(`ToolFn.ioLoad('${inputId}')`), true);
  }

  function ioSetScope(scope) {
    _ioScope = scope;
    ['all','sel'].forEach(k => {
      const b = document.getElementById('io-scope-' + k);
      if (!b) return;
      b.classList.toggle('active', k === scope);
      b.setAttribute('aria-pressed', k === scope ? 'true' : 'false');
    });
    const hint = document.getElementById('io-sel-hint');
    if (hint) hint.style.display = scope === 'sel' ? 'block' : 'none';
    document.querySelectorAll('#io-thumbs .pr-thumb').forEach(b => {
      b.classList.toggle('pr-thumb--selectable', scope === 'sel');
      if (scope === 'all') { b.classList.remove('pr-thumb--selected'); b.setAttribute('aria-pressed', 'false'); }
    });
    if (scope === 'all') _ioSelected = new Set();
  }

  function _ioToggleSelect(pageNum, btn) {
    if (_ioScope !== 'sel') return;
    const on = !_ioSelected.has(pageNum);
    if (on) _ioSelected.add(pageNum); else _ioSelected.delete(pageNum);
    btn.classList.toggle('pr-thumb--selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  async function ioOCR() {
    if (!_ioFile) return;
    if (_ioIsPdf(_ioFile) && !_ioPdf) { _ioPdfError('io-file', 'no se terminó de abrir'); return; }
    const resEl  = document.getElementById('io-result');
    const runBtn = document.getElementById('io-run');
    const wait   = document.getElementById('io-wait');
    const track  = document.getElementById('io-progress-track');
    const bar    = document.getElementById('io-progress-bar');
    const pct    = document.getElementById('io-progress-pct');
    const lbl    = document.getElementById('io-progress-label');
    // si el foco estaba en el botón Reintentar (que va a desaparecer), lo pasamos al área de espera
    const focusWasInResult = resEl.contains(document.activeElement);
    resEl.style.display = 'none';
    document.getElementById('io-result-copy').style.display = 'none';
    document.getElementById('io-dl').innerHTML = '';
    const setPct = n => {
      bar.style.width = n + '%';
      pct.textContent = n ? n + '%' : '';
      track.setAttribute('aria-valuenow', String(n));
    };
    setPct(0);
    lbl.textContent = 'Cargando el lector de texto…';
    if (runBtn) runBtn.disabled = true;
    toggleLoader('io-wait', true);
    if (focusWasInResult) wait.focus();
    const done = () => { toggleLoader('io-wait', false); if (runBtn) runBtn.disabled = false; };
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.0.4/tesseract.min.js');
      const lang = document.getElementById('io-lang').value;
      const isPdf = _ioIsPdf(_ioFile);
      let pages = [null]; // null = la imagen sola
      if (isPdf) {
        pages = _ioScope === 'sel' ? [..._ioSelected].sort((x, y) => x - y) : Array.from({ length: _ioPagesTotal }, (_, i) => i + 1);
        if (!pages.length) pages = [1];
      }
      const total = pages.length;
      let text = '';
      for (let idx = 0; idx < total; idx++) {
        const pageNum = pages[idx];
        // el texto anunciado (aria-live) cambia una vez por página; el % va en la barra (aria-valuenow)
        lbl.textContent = isPdf ? `Leyendo la página ${pageNum} de ${_ioPagesTotal}…` : 'Reconociendo el texto…';
        let imageUrl;
        if (isPdf) {
          const page = await _ioPdf.getPage(pageNum);
          const vp = page.getViewport({ scale: 2 }); // más resolución = mejor lectura
          const canvas = document.createElement('canvas');
          canvas.width = vp.width; canvas.height = vp.height;
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
          imageUrl = canvas.toDataURL('image/png');
        } else {
          imageUrl = URL.createObjectURL(_ioFile);
        }
        const result = await Tesseract.recognize(imageUrl, lang, {
          ...(IS_EXTENSION ? {
            workerPath: 'libs/worker.min.js',
            corePath: 'libs/tesseract-core',
            langPath: 'libs/tesseract-lang',
          } : {}),
          logger: m => {
            if (m.status === 'recognizing text') setPct(Math.round(((idx + m.progress) / total) * 100));
          }
        });
        // en una foto sin letras Tesseract "lee" símbolos sueltos con muy poca
        // confianza: eso no es texto, se descarta en vez de mostrarlo
        const conf = typeof result.data.confidence === 'number' ? result.data.confidence : 100;
        const pageText = conf >= 40 ? result.data.text.trim() : '';
        if (pageText) text += (isPdf && total > 1 ? `[Página ${pageNum}]\n` : '') + pageText + '\n\n';
        else if (isPdf && total > 1) text += `[Página ${pageNum}]\n(sin texto)\n\n`;
      }
      text = text.trim();
      done();
      if (!text.replace(/\[Página \d+\]\n\(sin texto\)/g, '').trim()) {
        // estado vacío: no es un error de la página, pero se puede probar de nuevo con otro idioma o archivo
        showResult('io-result', (isPdf ? 'No encontré texto en esas páginas.' : 'No encontré texto en esta imagen.') + ' Probá con un archivo más nítido y derecho, o elegí otro idioma y reintentá.' + _retryBtn('ToolFn.ioOCR()'), false);
        Audio.error();
        return;
      }
      resEl.textContent = text;
      resEl.className = 'result-area';
      resEl.style.display = 'block';
      showCopyBtn('io-result', `() => document.getElementById('io-result').textContent`);
      const blob = new Blob([text], { type: 'text/plain' });
      document.getElementById('io-dl').innerHTML = `<a href="${URL.createObjectURL(blob)}" download="texto-escaneado.txt" class="dl-link">⬇️ Descargar .TXT</a>`;
      Audio.success();
    } catch(e) {
      done();
      showResult('io-result', `⚠️ No se pudo escanear el archivo: ${escHtml(e?.message || 'error desconocido')}. La primera vez se descarga el lector de texto, así que revisá tu conexión.` + _retryBtn('ToolFn.ioOCR()'), true);
      Audio.error();
    }
  }

  // ── password generator ──
  function pwdGenerate() {
    const len   = parseInt(document.getElementById('pwd-len').value);
    const useLower = document.getElementById('pwd-lower').checked;
    const useUpper = document.getElementById('pwd-upper').checked;
    const useNum   = document.getElementById('pwd-num').checked;
    const useSym   = document.getElementById('pwd-sym').checked;
    let charset = '';
    if (useLower) charset += 'abcdefghijklmnopqrstuvwxyz';
    if (useUpper) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    if (useNum)   charset += '0123456789';
    if (useSym)   charset += '!@#$%^&*()_+-=[]{}|;:,.<>?';
    const out = document.getElementById('pwd-out');
    if (!charset) {
      out.textContent = '—';
      document.getElementById('pwd-strength-fill').style.width = '0%';
      document.getElementById('pwd-strength-label').textContent = 'Elegí al menos un tipo de carácter';
      return;
    }
    // al menos un carácter de cada tipo elegido (si no, una "con mayúsculas" podía
    // salir sin ninguna y un sitio que las pide la rechazaba); el resto al azar,
    // y después se mezcla todo para que los obligatorios no queden al principio
    const sets = [useLower && 'abcdefghijklmnopqrstuvwxyz', useUpper && 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
                  useNum && '0123456789', useSym && '!@#$%^&*()_+-=[]{}|;:,.<>?'].filter(Boolean);
    const rnd = new Uint32Array(len * 2);
    crypto.getRandomValues(rnd);
    const chars = [];
    for (let i = 0; i < len; i++) {
      const set = i < sets.length ? sets[i] : charset;
      chars.push(set[rnd[i] % set.length]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = rnd[len + i] % (i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const pwd = chars.join('');
    out.textContent = pwd;

    const entropy = len * Math.log2(charset.length);
    const fill  = document.getElementById('pwd-strength-fill');
    const label = document.getElementById('pwd-strength-label');
    let pct, txt, color;
    if (entropy < 40)      { pct = 25;  txt = 'Débil';      color = 'var(--danger)'; }
    else if (entropy < 60) { pct = 50;  txt = 'Media';      color = 'var(--accent2)'; }
    else if (entropy < 90) { pct = 75;  txt = 'Fuerte';     color = 'var(--accent3)'; }
    else                    { pct = 100; txt = 'Muy fuerte'; color = 'var(--accent)'; }
    fill.style.width = pct + '%';
    fill.style.background = color;
    label.textContent = `${txt} · ~${Math.round(entropy)} bits de entropía`;
    Audio.success();
  }

  // ── json formatter ──
  function jsonFormat(mode) {
    const raw = document.getElementById('json-input').value.trim();
    if (!raw) return;
    try {
      const obj = JSON.parse(raw);
      const out = mode === 'pretty' ? JSON.stringify(obj, null, 2) : JSON.stringify(obj);
      showResult('json-result', '');
      document.getElementById('json-result').textContent = out;
      showCopyBtn('json-result', `() => document.getElementById('json-result').textContent`);
      document.getElementById('json-stats').textContent =
        `${fmtSize(new Blob([raw]).size)} → ${fmtSize(new Blob([out]).size)}`;
      Audio.success();
    } catch(e) {
      showResult('json-result', '❌ JSON inválido: ' + e.message, true);
      Audio.error();
    }
  }

  // ── text diff ──
  function _diffTokens(ta, tb) {
    const n = ta.length, m = tb.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = ta[i] === tb[j] ? dp[i+1][j+1] + 1 : Math.max(dp[i+1][j], dp[i][j+1]);
      }
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (ta[i] === tb[j]) { ops.push(['eq', ta[i]]); i++; j++; }
      else if (dp[i+1][j] >= dp[i][j+1]) { ops.push(['del', ta[i]]); i++; }
      else { ops.push(['ins', tb[j]]); j++; }
    }
    while (i < n) { ops.push(['del', ta[i]]); i++; }
    while (j < m) { ops.push(['ins', tb[j]]); j++; }
    return ops;
  }

  let _diffMode = 'word';

  function diffSetMode(mode) {
    _diffMode = mode;
    document.getElementById('diff-mode-word').classList.toggle('active', mode === 'word');
    document.getElementById('diff-mode-line').classList.toggle('active', mode === 'line');
  }

  function textDiffRun() {
    const a = document.getElementById('diff-a').value;
    const b = document.getElementById('diff-b').value;
    if (!a && !b) return;
    const isLine = _diffMode === 'line';
    const tokenize = isLine ? s => s.split('\n') : s => s.split(/(\s+)/);
    const ta = tokenize(a), tb = tokenize(b);
    if (ta.length * tb.length > 1000000) {
      showResult('diff-result', '⚠️ Los textos son demasiado largos para comparar en el navegador. Probá con fragmentos más cortos.', true);
      Audio.error();
      return;
    }
    const ops = _diffTokens(ta, tb);
    const html = ops.map(([type, tok]) => {
      if (type === 'eq') return _escHtml(tok);
      return `<span class="diff-${type}">${_escHtml(tok)}</span>`;
    }).join(isLine ? '\n' : '');
    const added   = ops.filter(o => o[0] === 'ins' && o[1].trim()).length;
    const removed = ops.filter(o => o[0] === 'del' && o[1].trim()).length;
    // si son iguales lo decimos claro (antes mostraba el texto entero sin marcas
    // y había que leerlo para darse cuenta de que no cambiaba nada)
    showResult('diff-result', (added || removed) ? html : '✅ Sin diferencias: los dos textos son idénticos.');
    document.getElementById('diff-stats').textContent =
      (added || removed) ? `+${added} agregadas · -${removed} eliminadas` : 'Los textos son idénticos';
    Audio.success();
  }

  // ── regex tester ──
  let _rxDebounce = null;

  function regexRun() {
    clearTimeout(_rxDebounce);
    _rxDebounce = setTimeout(_regexRunNow, 150);
  }

  function _regexRunNow() {
    const patternEl = document.getElementById('rx-pattern');
    if (!patternEl) return; // se cambió de herramienta antes de que corra el debounce
    const pattern = patternEl.value;
    const testStr = document.getElementById('rx-test').value;
    const resultEl = document.getElementById('rx-result');
    const infoEl = document.getElementById('rx-groups');
    const statusEl = document.getElementById('rx-info');
    infoEl.innerHTML = '';

    if (!pattern) { resultEl.innerHTML = _escHtml(testStr); statusEl.textContent = ''; return; }
    if (testStr.length > 20000) {
      resultEl.innerHTML = '';
      statusEl.textContent = '⚠️ El texto de prueba es muy largo. Probá con menos de 20.000 caracteres.';
      statusEl.style.color = '#ff8899';
      return;
    }

    const userFlags = ['g','i','m','s'].filter(f => document.getElementById('rx-flag-'+f).checked).join('');
    let re;
    try {
      // forzamos 'g' para poder iterar todas las coincidencias, sin importar si el usuario tildó "g"
      re = new RegExp(pattern, userFlags.includes('g') ? userFlags : userFlags + 'g');
    } catch(e) {
      resultEl.innerHTML = _escHtml(testStr);
      statusEl.textContent = '❌ Regex inválida: ' + e.message;
      statusEl.style.color = '#ff8899';
      return;
    }

    let html = '', lastIndex = 0, count = 0, m;
    const groupRows = [];
    while ((m = re.exec(testStr)) !== null) {
      count++;
      html += _escHtml(testStr.slice(lastIndex, m.index));
      html += `<mark class="rx-match">${_escHtml(m[0]) || '&nbsp;'}</mark>`;
      lastIndex = m.index + m[0].length;
      if (m.length > 1 && groupRows.length < 30) {
        groupRows.push(`Match ${count}: ` + m.slice(1).map((g,i) => `$${i+1}=${g !== undefined ? '"'+_escHtml(g)+'"' : '—'}`).join(' · '));
      }
      if (m[0].length === 0) re.lastIndex++; // evita loop infinito con coincidencias vacías
      if (count > 3000) break; // guard contra patrones/entradas patológicas
    }
    html += _escHtml(testStr.slice(lastIndex));
    resultEl.innerHTML = html;
    statusEl.style.color = '';
    statusEl.textContent = count ? `${count} coincidencia${count>1?'s':''}` : 'Sin coincidencias';
    infoEl.innerHTML = groupRows.map(r => `<div>${r}</div>`).join('');
  }

  // ── lorem ipsum ──
  const LOREM_WORDS = ['lorem','ipsum','dolor','sit','amet','consectetur','adipiscing','elit','sed','do','eiusmod','tempor','incididunt','ut','labore','et','dolore','magna','aliqua','enim','ad','minim','veniam','quis','nostrud','exercitation','ullamco','laboris','nisi','aliquip','ex','ea','commodo','consequat','duis','aute','irure','in','reprehenderit','voluptate','velit','esse','cillum','fugiat','nulla','pariatur','excepteur','sint','occaecat','cupidatat','non','proident','sunt','culpa','qui','officia','deserunt','mollit','anim','id','est','laborum'];

  function _loremWord() { return LOREM_WORDS[Math.floor(Math.random() * LOREM_WORDS.length)]; }
  function _cap(w) { return w.charAt(0).toUpperCase() + w.slice(1); }

  function _loremSentence() {
    const n = 6 + Math.floor(Math.random() * 8);
    const words = Array.from({ length: n }, _loremWord);
    return _cap(words.join(' ')) + '.';
  }

  function _loremParagraph() {
    const n = 4 + Math.floor(Math.random() * 3);
    return Array.from({ length: n }, _loremSentence).join(' ');
  }

  function loremGenerate() {
    const unit = document.getElementById('lorem-unit').value;
    const count = Math.min(200, Math.max(1, parseInt(document.getElementById('lorem-count').value) || 1));
    const classic = document.getElementById('lorem-classic').checked;
    const CLASSIC_OPENER = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.';
    let out;
    if (unit === 'palabras') {
      const words = Array.from({ length: count }, _loremWord);
      const openerWords = CLASSIC_OPENER.replace('.', '').split(' ').map(w => w.toLowerCase());
      if (classic) for (let i = 0; i < Math.min(openerWords.length, count); i++) words[i] = openerWords[i];
      out = _cap(words.join(' ')) + '.';
    } else if (unit === 'oraciones') {
      const sentences = Array.from({ length: count }, _loremSentence);
      if (classic) sentences[0] = CLASSIC_OPENER;
      out = sentences.join(' ');
    } else {
      const paras = Array.from({ length: count }, _loremParagraph);
      if (classic) paras[0] = CLASSIC_OPENER + ' ' + paras[0];
      out = paras.join('\n\n');
    }
    showResult('lorem-result', '');
    document.getElementById('lorem-result').textContent = out;
    showCopyBtn('lorem-result', `() => document.getElementById('lorem-result').textContent`);
    Audio.success();
  }

  // ── slugify ──
  function _slugify(str) {
    return str
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // quita tildes/diacriticos
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function slugifyLive() {
    document.getElementById('slug-output').textContent = _slugify(document.getElementById('slug-input').value) || '—';
  }

  // ── image dominant color palette ──
  let _ipImg = null;

  function imgPaletteLoad() {
    const f = document.getElementById('ip-file').files[0]; if (!f) return;
    document.getElementById('ip-name').textContent = f.name;
    const img = new Image();
    img.onload = () => {
      _ipImg = img;
      document.getElementById('ip-preview').src = URL.createObjectURL(f);
      document.getElementById('ip-info').style.display = 'block';
      imgPaletteExtract();
    };
    img.src = URL.createObjectURL(f);
  }

  function imgPaletteExtract() {
    if (!_ipImg) return;
    const SIZE = 100; // reducimos la imagen para que el conteo de píxeles sea instantáneo
    const c = document.createElement('canvas');
    c.width = SIZE; c.height = SIZE;
    const ctx = c.getContext('2d');
    ctx.drawImage(_ipImg, 0, 0, SIZE, SIZE);
    const data = ctx.getImageData(0, 0, SIZE, SIZE).data;

    const bucketSize = 24;
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i+3] < 128) continue; // ignoramos píxeles muy transparentes
      const r = data[i], g = data[i+1], b = data[i+2];
      const key = [r/bucketSize|0, g/bucketSize|0, b/bucketSize|0].join(',');
      const entry = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      entry.count++; entry.r += r; entry.g += g; entry.b += b;
      buckets.set(key, entry);
    }

    const count = parseInt(document.getElementById('ip-count').value);
    const swatches = [...buckets.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, count)
      .map(e => '#' + [e.r, e.g, e.b].map(sum => Math.round(sum / e.count).toString(16).padStart(2,'0')).join(''));

    const resultEl = document.getElementById('ip-result');
    resultEl.innerHTML = swatches.map(hex => `
      <div class="pal-swatch" style="background:${hex}" onclick="UI.copyText('${hex}',this.querySelector('.pal-swatch__code'))">
        <span class="pal-swatch__code">${hex}</span>
      </div>`).join('');
    resultEl.style.display = 'grid';
  }

  // ── img crop ──
  let _cropFile = null, _cropImgEl = null, _cropRatio = null, _cropRect = null;

  function cropLoad() {
    const f = document.getElementById('ic2-file').files[0]; if (!f) return;
    _cropFile = f;
    _imgNameOk('ic2', f);
    const img = document.getElementById('ic2-img');
    img.onerror = () => _imgLoadFail('ic2', f, 'ic2-info');
    img.onload = () => {
      _cropImgEl = img;
      _cropRect = null;
      document.getElementById('ic2-box').style.display = 'none';
      document.getElementById('ic2-dims').textContent = '';
      document.getElementById('ic2-info').style.display = 'block';
      _initCropDrag();
    };
    img.src = URL.createObjectURL(f);
  }

  function _initCropDrag() {
    const wrap = document.getElementById('ic2-wrap');
    if (wrap.dataset.cropInit) return;
    wrap.dataset.cropInit = '1';
    let dragging = false, startX = 0, startY = 0;

    function clientToLocal(e) {
      const rect = wrap.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
        y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
      };
    }

    function updateBox(x0, y0, x1, y1) {
      const wrapRect = wrap.getBoundingClientRect();
      let w = Math.abs(x1 - x0);
      let h = _cropRatio ? w / _cropRatio : Math.abs(y1 - y0);
      w = Math.min(w, wrapRect.width); h = Math.min(h, wrapRect.height);
      const x = x1 >= x0 ? x0 : x0 - w;
      const y = (_cropRatio ? y0 : (y1 >= y0 ? y0 : y0 - h));
      const box = document.getElementById('ic2-box');
      box.style.left = x + 'px'; box.style.top = y + 'px';
      box.style.width = w + 'px'; box.style.height = h + 'px';
      box.style.display = 'block';
      _cropRect = { x, y, w, h };
      _updateCropDims();
    }

    wrap.addEventListener('pointerdown', e => {
      dragging = true;
      const p = clientToLocal(e);
      startX = p.x; startY = p.y;
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', e => {
      if (!dragging) return;
      const p = clientToLocal(e);
      updateBox(startX, startY, p.x, p.y);
    });
    wrap.addEventListener('pointerup', () => { dragging = false; });
    wrap.addEventListener('pointercancel', () => { dragging = false; });
  }

  function _updateCropDims() {
    if (!_cropRect || !_cropImgEl || !_cropImgEl.clientWidth) return;
    const scale = _cropImgEl.naturalWidth / _cropImgEl.clientWidth;
    const w = Math.round(_cropRect.w * scale), h = Math.round(_cropRect.h * scale);
    document.getElementById('ic2-dims').textContent = `${w} × ${h}px`;
  }

  function cropSetRatio(ratio, btn) {
    _cropRatio = ratio;
    document.querySelectorAll('#ic2-info .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('ic2-box').style.display = 'none';
    _cropRect = null;
    document.getElementById('ic2-dims').textContent = '';
    Audio.click();
  }

  function cropExport() {
    if (!_cropRect || !_cropImgEl) { UI.showToast('dibujá un recorte sobre la imagen primero'); return; }
    const scale = _cropImgEl.naturalWidth / _cropImgEl.clientWidth;
    const sx = _cropRect.x * scale, sy = _cropRect.y * scale;
    const sw = _cropRect.w * scale, sh = _cropRect.h * scale;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw)); canvas.height = Math.max(1, Math.round(sh));
    canvas.getContext('2d').drawImage(_cropImgEl, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const mime = _cropFile && _cropFile.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    canvas.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_cropFile, 'recortada', ext);
      a.click();
      Audio.success();
    }, mime, 0.92);
  }

  // ── img rotate ──
  let _rotFile = null, _rotImg = null, _rotAngle = 0, _rotFlipH = false, _rotFlipV = false;

  function rotLoad() {
    const f = document.getElementById('irt-file').files[0]; if (!f) return;
    _rotFile = f;
    _imgNameOk('irt', f);
    _rotAngle = 0; _rotFlipH = false; _rotFlipV = false;
    const img = new Image();
    img.onerror = () => _imgLoadFail('irt', f, 'irt-info');
    img.onload = () => {
      _rotImg = img;
      document.getElementById('irt-info').style.display = 'block';
      _rotDraw();
    };
    img.src = URL.createObjectURL(f);
  }

  function _rotDraw() {
    if (!_rotImg) return;
    const canvas = document.getElementById('irt-canvas');
    const swapped = _rotAngle % 180 !== 0;
    const w = swapped ? _rotImg.height : _rotImg.width;
    const h = swapped ? _rotImg.width : _rotImg.height;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.translate(w / 2, h / 2);
    // el flip se aplica ANTES de rotar en el orden de llamadas (se compone al revés:
    // la última transformación llamada es la primera en aplicarse al punto crudo) para
    // que siempre espeje lo que se ve en pantalla, sin importar la rotación acumulada.
    ctx.scale(_rotFlipH ? -1 : 1, _rotFlipV ? -1 : 1);
    ctx.rotate(_rotAngle * Math.PI / 180);
    ctx.drawImage(_rotImg, -_rotImg.width / 2, -_rotImg.height / 2);
    ctx.restore();
  }

  function rotStep(delta) {
    if (!_rotImg) return;
    _rotAngle = (_rotAngle + delta + 360) % 360;
    _rotDraw();
    Audio.click();
  }

  function rotFlip(axis) {
    if (!_rotImg) return;
    if (axis === 'h') _rotFlipH = !_rotFlipH; else _rotFlipV = !_rotFlipV;
    _rotDraw();
    Audio.click();
  }

  function rotExport() {
    if (!_rotImg) return;
    const canvas = document.getElementById('irt-canvas');
    const mime = _rotFile && _rotFile.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    canvas.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_rotFile, 'rotada', ext);
      a.click();
      Audio.success();
    }, mime, 0.92);
  }

  // ── pdf page numbers ──
  let _pnFile = null;

  async function pnLoad() {
    const f = document.getElementById('pn-file').files[0]; if (!f) return;
    _pnFile = f;
    document.getElementById('pn-info').style.display = 'block';
    document.getElementById('pn-pages-info').textContent = '⏳ leyendo PDF...';
    try {
      const { PDFDocument } = await _loadPdfLib();
      const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
      const count = doc.getPageCount();
      document.getElementById('pn-pages-info').textContent = `${f.name} · ${count} página${count === 1 ? '' : 's'}`;
    } catch (e) {
      document.getElementById('pn-pages-info').textContent = '❌ ' + _errText(e);
    }
  }

  async function pnExport() {
    if (!_pnFile) return;
    const btn = document.querySelector('#pn-info .btn');
    if (btn) btn.disabled = true;
    try {
      const { PDFDocument, StandardFonts, rgb } = await _loadPdfLib();
      const doc = await PDFDocument.load(await _pnFile.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pos = document.getElementById('pn-pos').value;
      const fmt = document.getElementById('pn-fmt').value;
      const start = parseInt(document.getElementById('pn-start').value, 10) || 1;
      const pages = doc.getPages();
      const total = pages.length;
      const size = 10;
      pages.forEach((page, i) => {
        const num = start + i;
        const text = fmt === 'n-total' ? `${num} / ${total}` : fmt === 'pag-n' ? `Página ${num}` : String(num);
        const textWidth = font.widthOfTextAtSize(text, size);
        const { width, height } = page.getSize();
        const margin = 24;
        const x = pos.includes('center') ? (width - textWidth) / 2 : pos.includes('right') ? width - textWidth - margin : margin;
        const y = pos.startsWith('top') ? height - margin : margin - size / 3;
        page.drawText(text, { x, y, size, font, color: rgb(0.35, 0.35, 0.35) });
      });
      const bytes = await doc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_pnFile, 'numerado', 'pdf');
      a.click();
      showResult('pn-result', `✅ Números agregados a las ${total} páginas`);
      Audio.success();
    } catch (e) {
      showResult('pn-result', '❌ ' + _errHtml(e), true);
      Audio.error();
    }
    if (btn) btn.disabled = false;
  }

  // ── img watermark ──
  let _wmImg = null, _wmFile = null, _wmMode = 'single';

  function wmLoad() {
    const f = document.getElementById('wm-file').files[0]; if (!f) return;
    _wmFile = f;
    _imgNameOk('wm', f);
    const img = new Image();
    img.onerror = () => _imgLoadFail('wm', f, 'wm-info');
    img.onload = () => {
      _wmImg = img;
      document.getElementById('wm-info').style.display = 'block';
      wmDraw();
    };
    img.src = URL.createObjectURL(f);
  }

  function wmSetMode(mode, btn) {
    _wmMode = mode;
    document.querySelectorAll('#wm-info .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('wm-pos-row').style.display = mode === 'tile' ? 'none' : 'block';
    Audio.click();
    wmDraw();
  }

  function _wmStampAt(ctx, text, x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  function wmDraw() {
    if (!_wmImg) return;
    const canvas = document.getElementById('wm-canvas');
    canvas.width = _wmImg.width; canvas.height = _wmImg.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(_wmImg, 0, 0);

    const text = document.getElementById('wm-text').value.trim() || '© Mi marca';
    const sizePct = parseInt(document.getElementById('wm-size').value, 10);
    const opacity = parseInt(document.getElementById('wm-op').value, 10) / 100;
    const color = document.getElementById('wm-color').value;
    const fontSize = Math.max(10, Math.round(canvas.width * sizePct / 100));
    const margin = Math.max(8, Math.round(fontSize * 0.5));

    ctx.font = `bold ${fontSize}px var(--mono), monospace`;
    ctx.fillStyle = color;
    ctx.globalAlpha = opacity;

    if (_wmMode === 'tile') {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const stepX = ctx.measureText(text).width + fontSize * 2;
      const stepY = fontSize * 4;
      const angle = -Math.PI / 6;
      for (let y = -stepY; y < canvas.height + stepY; y += stepY) {
        for (let x = -stepX; x < canvas.width + stepX; x += stepX) {
          _wmStampAt(ctx, text, x, y, angle);
        }
      }
    } else {
      const pos = document.getElementById('wm-pos').value;
      ctx.textAlign = pos.includes('right') ? 'right' : pos.includes('left') ? 'left' : 'center';
      ctx.textBaseline = pos.startsWith('top') ? 'top' : pos === 'center' ? 'middle' : 'bottom';
      const x = pos.includes('right') ? canvas.width - margin : pos.includes('left') ? margin : canvas.width / 2;
      const y = pos.startsWith('top') ? margin : pos === 'center' ? canvas.height / 2 : canvas.height - margin;
      ctx.fillText(text, x, y);
    }
    ctx.globalAlpha = 1;
  }

  function wmExport() {
    if (!_wmImg) return;
    const canvas = document.getElementById('wm-canvas');
    const mime = _wmFile && _wmFile.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    canvas.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_wmFile, 'marca-de-agua', ext);
      a.click();
      Audio.success();
    }, mime, 0.92);
  }

  // ── img heic → jpg/png ──
  function heicPreview() {
    const files = document.getElementById('hc-file').files;
    document.getElementById('hc-names').textContent = files.length
      ? `${files.length} archivo${files.length === 1 ? '' : 's'} listo${files.length === 1 ? '' : 's'} para convertir`
      : '';
  }

  function _heicFallback(f, fmt) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        if (fmt === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
        ctx.drawImage(img, 0, 0);
        c.toBlob(b => b ? resolve(b) : reject(new Error('no se pudo convertir')), fmt, 0.92);
      };
      img.onerror = () => reject(new Error('no es una imagen'));
      img.src = URL.createObjectURL(f);
    });
  }

  async function heicConvert() {
    const files = [...document.getElementById('hc-file').files];
    if (!files.length) return;
    const fmt = document.getElementById('hc-fmt').value;
    const ext = fmt === 'image/jpeg' ? 'jpg' : 'png';
    const btn = document.getElementById('hc-btn');
    const res = document.getElementById('hc-result');
    res.innerHTML = '';
    btn.disabled = true;
    toggleLoader('hc-loader', true);
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js');
    } catch (e) {
      showResult('hc-result', '❌ ' + e.message, true);
      toggleLoader('hc-loader', false);
      btn.disabled = false;
      return;
    }
    let ok = 0;
    for (const f of files) {
      try {
        // heic2any se cuelga con archivos que no son HEIC: si ya es JPG/PNG/WEBP
        // se convierte directo con el navegador
        const head = new Uint8Array(await f.slice(0, 12).arrayBuffer());
        const isHeif = String.fromCharCode(...head.subarray(4, 8)) === 'ftyp' &&
          /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(String.fromCharCode(...head.subarray(8, 12)));
        const out = isHeif ? await heic2any({ blob: f, toType: fmt, quality: 0.92 }) : await _heicFallback(f, fmt);
        const blobs = Array.isArray(out) ? out : [out];
        blobs.forEach((blob, i) => {
          const suffix = blobs.length > 1 ? `_${i + 1}` : '';
          const name = f.name.replace(/\.[^.]+$/, '') + suffix + '.' + ext;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = name;
          a.className = 'dl-link';
          a.style.cssText = 'margin:.25rem .25rem 0 0;display:inline-block';
          a.textContent = `⬇️ ${name}`;
          res.appendChild(a);
        });
        ok++;
      } catch (e) {
        const p = document.createElement('p');
        p.style.cssText = 'font-size:.72rem;color:var(--danger-fg);font-family:var(--mono);margin:.2rem 0';
        p.setAttribute('role', 'alert');
        p.textContent = `❌ ${f.name}: no se pudo convertir (no parece una foto HEIC, JPG ni PNG)`;
        res.appendChild(p);
      }
    }
    toggleLoader('hc-loader', false);
    btn.disabled = false;
    if (ok) Audio.success(); else Audio.error();
  }

  // ── img collage ──
  let _clImgs = [], _clCols = 2, _clRows = 2, _clStyle = 'clean';
  let _clStickers = []; // { img, fx, fy, fsize } — posición/tamaño como fracción del canvas (0..1), para que sobrevivan a cambios de grilla/tamaño sin desubicarse

  function collageLoad() {
    const files = [...document.getElementById('cl-file').files];
    if (!files.length) return;
    const wrap = document.getElementById('cl-previews');
    wrap.innerHTML = '';
    _clImgs = new Array(files.length);
    let loaded = 0;
    files.forEach((f, i) => {
      const url = URL.createObjectURL(f);
      const thumb = document.createElement('div');
      thumb.style.cssText = 'position:relative;display:inline-block';
      const thumbImg = document.createElement('img');
      thumbImg.src = url;
      thumbImg.style.cssText = 'width:56px;height:56px;object-fit:cover;border-radius:6px;border:1.5px solid var(--border)';
      const num = document.createElement('span');
      num.textContent = i + 1;
      num.style.cssText = 'position:absolute;bottom:2px;right:4px;font-size:.6rem;font-family:var(--mono);color:#fff;text-shadow:0 0 3px #000';
      thumb.appendChild(thumbImg); thumb.appendChild(num);
      wrap.appendChild(thumb);

      const im = new Image();
      const done = () => {
        loaded++;
        if (loaded < files.length) return;
        const bad = files.filter((_, k) => !_clImgs[k]).map(x => x.name);
        _clImgs = _clImgs.filter(Boolean);
        if (bad.length) UI.showToast(`${bad.length === 1 ? bad[0] + ' quedó' : bad.length + ' archivos quedaron'} afuera: no ${bad.length === 1 ? 'es una imagen' : 'son imágenes'} que el navegador pueda abrir`);
        collageDraw();
      };
      im.onload = () => { _clImgs[i] = im; done(); };
      im.onerror = () => { _clImgs[i] = null; thumb.remove(); Audio.error(); done(); };
      im.src = url;
    });
  }

  function collageSetGrid(cols, rows, btn) {
    _clCols = cols; _clRows = rows;
    document.querySelectorAll('#cl-grid-group .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    Audio.click();
    collageDraw();
  }

  function collageSetStyle(style, btn) {
    _clStyle = style;
    document.querySelectorAll('#cl-style-group .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    Audio.click();
    collageDraw();
  }

  // nombre propio (_clDrawCover) para no pisar _drawCover() del generador de favicons —
  // ambos vivían en el mismo scope de ToolFn con firmas distintas y la declaración de acá
  // ganaba por hoisting, rompiendo favicon-gen en silencio (sin error de consola).
  function _clDrawCover(ctx, img, x, y, w, h) {
    const ir = img.width / img.height, cr = w / h;
    let sw, sh, sx, sy;
    if (ir > cr) { sh = img.height; sw = sh * cr; sx = (img.width - sw) / 2; sy = 0; }
    else { sw = img.width; sh = sw / cr; sx = 0; sy = (img.height - sh) / 2; }
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }

  function _clRoundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function collageAddSticker() {
    const files = [...document.getElementById('cl-sticker-file').files];
    if (!files.length) return;
    let loaded = 0;
    files.forEach((f, n) => {
      const im = new Image();
      im.onload = () => {
        const stagger = (_clStickers.length % 4) * 0.06;
        _clStickers.push({ img: im, fx: 0.5 + stagger, fy: 0.5 + stagger, fsize: 0.22 });
        loaded++;
        if (loaded === files.length) { _clRenderStickerList(); collageDraw(); }
      };
      im.src = URL.createObjectURL(f);
    });
  }

  function _clRenderStickerList() {
    const wrap = document.getElementById('cl-sticker-list');
    wrap.innerHTML = _clStickers.map((s, i) => `
      <div style="display:flex;align-items:center;gap:.5rem;padding:.4rem;border:1.5px solid var(--border);border-radius:6px">
        <img src="${s.img.src}" style="width:36px;height:36px;object-fit:contain;border-radius:4px;background:var(--bg3)">
        <input type="range" min="8" max="45" value="${Math.round(s.fsize * 100)}" oninput="ToolFn.collageStickerResize(${i},this.value)" style="flex:1" aria-label="Tamaño del sticker ${i+1}">
        <button class="btn btn--sec" style="padding:.3rem .5rem" onclick="ToolFn.collageRemoveSticker(${i})">✕</button>
      </div>`).join('');
  }

  function collageStickerResize(i, val) {
    if (!_clStickers[i]) return;
    _clStickers[i].fsize = parseInt(val, 10) / 100;
    collageDraw();
  }

  function collageRemoveSticker(i) {
    _clStickers.splice(i, 1);
    _clRenderStickerList();
    collageDraw();
    Audio.click();
  }

  function _clClientToCanvasXY(canvas, e) {
    const rect = canvas.getBoundingClientRect();
    const boxW = rect.width, boxH = rect.height;
    const iw = canvas.width, ih = canvas.height;
    const boxRatio = boxW / boxH, intrinsicRatio = iw / ih;
    let contentW, contentH, offX = 0, offY = 0;
    if (intrinsicRatio > boxRatio) { contentW = boxW; contentH = boxW / intrinsicRatio; offY = (boxH - contentH) / 2; }
    else { contentH = boxH; contentW = boxH * intrinsicRatio; offX = (boxW - contentW) / 2; }
    const scale = iw / contentW;
    return { x: (e.clientX - rect.left - offX) * scale, y: (e.clientY - rect.top - offY) * scale };
  }

  function _clInitStickerDrag(canvas) {
    if (canvas.dataset.stickerInit) return;
    canvas.dataset.stickerInit = '1';
    let dragIdx = -1, dragDX = 0, dragDY = 0;

    canvas.addEventListener('pointerdown', e => {
      const p = _clClientToCanvasXY(canvas, e);
      for (let i = _clStickers.length - 1; i >= 0; i--) {
        const s = _clStickers[i];
        const cx = s.fx * canvas.width, cy = s.fy * canvas.height, half = s.fsize * canvas.width / 2;
        if (p.x >= cx - half && p.x <= cx + half && p.y >= cy - half && p.y <= cy + half) {
          dragIdx = i;
          dragDX = p.x - cx; dragDY = p.y - cy;
          canvas.setPointerCapture(e.pointerId);
          canvas.style.cursor = 'grabbing';
          break;
        }
      }
    });
    canvas.addEventListener('pointermove', e => {
      if (dragIdx < 0) return;
      const p = _clClientToCanvasXY(canvas, e);
      const s = _clStickers[dragIdx];
      s.fx = Math.min(1, Math.max(0, (p.x - dragDX) / canvas.width));
      s.fy = Math.min(1, Math.max(0, (p.y - dragDY) / canvas.height));
      collageDraw();
    });
    const endDrag = () => { dragIdx = -1; canvas.style.cursor = 'grab'; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  function collageDraw() {
    if (!_clImgs.length) return;
    const canvas = document.getElementById('cl-canvas');
    _clInitStickerDrag(canvas);
    const gap = parseInt(document.getElementById('cl-gap').value, 10);
    const bg = document.getElementById('cl-bg').value;
    const cell = parseInt(document.getElementById('cl-size').value, 10);
    const style = _clStyle;

    let cardW = cell, cardH = cell, border = 0, caption = 0, radius = 0;
    if (style === 'rounded') {
      radius = Math.round(cell * 0.1);
    } else if (style === 'polaroid') {
      border = Math.max(10, Math.round(cell * 0.06));
      caption = Math.max(30, Math.round(cell * 0.18));
      cardW = cell + border * 2;
      cardH = cell + border + caption;
    }

    const w = _clCols * cardW + (_clCols + 1) * gap;
    const h = _clRows * cardH + (_clRows + 1) * gap;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const total = _clCols * _clRows;
    for (let i = 0; i < total; i++) {
      const img = _clImgs[i];
      const col = i % _clCols, row = (i / _clCols) | 0;
      const cx = gap + col * (cardW + gap), cy = gap + row * (cardH + gap);

      if (style === 'polaroid') {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.35)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 4;
        ctx.fillStyle = '#fff';
        ctx.fillRect(cx, cy, cardW, cardH);
        ctx.restore();
      }
      if (!img) continue;

      if (style === 'rounded') {
        ctx.save();
        _clRoundRectPath(ctx, cx, cy, cardW, cardH, radius);
        ctx.clip();
        _clDrawCover(ctx, img, cx, cy, cardW, cardH);
        ctx.restore();
      } else if (style === 'polaroid') {
        _clDrawCover(ctx, img, cx + border, cy + border, cell, cell);
      } else {
        _clDrawCover(ctx, img, cx, cy, cardW, cardH);
      }
    }

    _clStickers.forEach(s => {
      const size = s.fsize * canvas.width;
      const iar = s.img.width / s.img.height;
      const dw = iar > 1 ? size : size * iar, dh = iar > 1 ? size / iar : size;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.4)';
      ctx.shadowBlur = 6;
      ctx.drawImage(s.img, s.fx * canvas.width - dw / 2, s.fy * canvas.height - dh / 2, dw, dh);
      ctx.restore();
    });

    const hint = document.getElementById('cl-hint');
    const n = _clImgs.filter(Boolean).length;
    if (n < total) hint.textContent = `${total} celdas, subiste ${n} imagen${n === 1 ? '' : 'es'} — el resto queda con el color de fondo`;
    else if (n > total) hint.textContent = `${total} celdas — se usan las primeras ${total} imágenes (subiste ${n})`;
    else hint.textContent = `${total} celdas, ${n} imágenes — listo`;
  }

  function collageExport() {
    if (!_clImgs.filter(Boolean).length) { UI.showToast('subí imágenes primero'); return; }
    const canvas = document.getElementById('cl-canvas');
    canvas.toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'taro-collage.jpg';
      a.click();
      Audio.success();
    }, 'image/jpeg', 0.92);
  }

  // ── pdf compare ──
  let _pcmpA = null, _pcmpB = null, _pcmpMode = 'word';

  function pcmpSetMode(mode, btn) {
    _pcmpMode = mode;
    document.querySelectorAll('#pcmp-mode-group .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    Audio.click();
  }

  async function pcmpLoad(which) {
    const f = document.getElementById(`pcmp-${which}-file`).files[0]; if (!f) return;
    if (which === 'a') _pcmpA = f; else _pcmpB = f;
    const info = document.getElementById(`pcmp-${which}-info`);
    info.textContent = `⏳ leyendo ${f.name}...`;
    try {
      const pdfjs = await _loadPdfJs();
      const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
      info.textContent = `${f.name} · ${pdf.numPages} página${pdf.numPages === 1 ? '' : 's'}`;
    } catch (e) {
      info.textContent = `❌ No se pudo leer ${f.name}: ${e.message}`;
    }
  }

  async function _pcmpExtractPages(file) {
    const pdfjs = await _loadPdfJs();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const pg = await pdf.getPage(i);
      const ct = await pg.getTextContent();
      pages.push(ct.items.map(s => s.str).join(' ').replace(/\s+/g, ' ').trim());
    }
    return pages;
  }

  async function pcmpRun() {
    if (!_pcmpA || !_pcmpB) { UI.showToast('subí los dos PDFs primero'); return; }
    const btn = document.getElementById('pcmp-btn');
    btn.disabled = true;
    toggleLoader('pcmp-loader', true);
    document.getElementById('pcmp-stats').textContent = '';
    try {
      const [pagesA, pagesB] = await Promise.all([_pcmpExtractPages(_pcmpA), _pcmpExtractPages(_pcmpB)]);
      let ops, html, added, removed;
      if (_pcmpMode === 'page') {
        ops = _diffTokens(pagesA, pagesB);
        let aPage = 0, bPage = 0;
        html = ops.map(([type, pageText]) => {
          if (type === 'eq') {
            aPage++; bPage++;
            return `<div style="margin-bottom:.6rem;padding-bottom:.5rem;border-bottom:1px dashed var(--border);color:var(--fg3)"><b>Página ${aPage} — sin cambios</b></div>`;
          }
          if (type === 'del') {
            aPage++;
            return `<div style="margin-bottom:.6rem;padding-bottom:.5rem;border-bottom:1px dashed var(--border)"><b class="diff-del">Página ${aPage} de A — eliminada/modificada</b><br>${_escHtml(pageText || '(sin texto)')}</div>`;
          }
          bPage++;
          return `<div style="margin-bottom:.6rem;padding-bottom:.5rem;border-bottom:1px dashed var(--border)"><b class="diff-ins">Página ${bPage} de B — agregada/modificada</b><br>${_escHtml(pageText || '(sin texto)')}</div>`;
        }).join('');
        added = ops.filter(o => o[0] === 'ins').length;
        removed = ops.filter(o => o[0] === 'del').length;
      } else {
        const textA = pagesA.join('\n\n'), textB = pagesB.join('\n\n');
        const tokA = textA.split(/(\s+)/), tokB = textB.split(/(\s+)/);
        if (tokA.length * tokB.length > 1500000) {
          showResult('pcmp-result', '⚠️ Los PDFs son demasiado largos para comparar palabra por palabra en el navegador. Probá con el modo "Por página".', true);
          Audio.error();
          toggleLoader('pcmp-loader', false);
          btn.disabled = false;
          return;
        }
        ops = _diffTokens(tokA, tokB);
        html = ops.map(([type, tok]) => type === 'eq' ? _escHtml(tok) : `<span class="diff-${type}">${_escHtml(tok)}</span>`).join('');
        added = ops.filter(o => o[0] === 'ins' && o[1].trim()).length;
        removed = ops.filter(o => o[0] === 'del' && o[1].trim()).length;
      }
      showResult('pcmp-result', html || '<span style="color:var(--fg3)">Sin diferencias.</span>');
      document.getElementById('pcmp-stats').textContent =
        (added || removed)
          ? (_pcmpMode === 'page'
              ? `${added} página${added === 1 ? '' : 's'} agregada(s)/modificada(s) · ${removed} eliminada(s)/modificada(s)`
              : `+${added} agregadas · -${removed} eliminadas`)
          : 'Los PDFs tienen el mismo texto';
      Audio.success();
    } catch (e) {
      showResult('pcmp-result', '❌ ' + e.message, true);
      Audio.error();
    }
    toggleLoader('pcmp-loader', false);
    btn.disabled = false;
  }

  // ── pdf crop ──
  const PCROP_MIN_SIZE = 20, PCROP_HANDLE_R = 7, PCROP_HIT_R = 14;
  let _pcropFile = null, _pcropDoc = null, _pcropPagesTotal = 0, _pcropCurrentPage = 1;
  let _pcropPageCanvas = null, _pcropRect = null, _pcropScope = 'all';

  async function pcropLoad() {
    const f = document.getElementById('pcrop-file').files[0]; if (!f) return;
    _pcropFile = f;
    document.getElementById('pcrop-filename').textContent = f.name;
    document.getElementById('pcrop-upload-screen').style.display = 'none';
    document.getElementById('pcrop-editor').style.display = 'block';

    const pdfjs = await _loadPdfJs();
    _pcropDoc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
    _pcropPagesTotal = _pcropDoc.numPages;
    document.getElementById('pcrop-pages-info').textContent = `${_pcropPagesTotal} página${_pcropPagesTotal === 1 ? '' : 's'} · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('pcrop-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= _pcropPagesTotal; i++) {
      const page = await _pcropDoc.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb pr-thumb--selectable' + (i === 1 ? ' pr-thumb--active' : '');
      wrap.dataset.page = i;
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      wrap.addEventListener('click', () => pcropShowPage(i));
      thumbsEl.appendChild(wrap);
    }
    await pcropShowPage(1);
  }

  async function pcropShowPage(n) {
    _pcropCurrentPage = n;
    document.querySelectorAll('#pcrop-thumbs .pr-thumb').forEach(t => {
      t.classList.toggle('pr-thumb--active', parseInt(t.dataset.page, 10) === n);
    });
    const page = await _pcropDoc.getPage(n);
    const vp = page.getViewport({ scale: 1.4 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    _pcropPageCanvas = c;
    _pcropRect = null;

    const canvas = document.getElementById('pcrop-canvas');
    canvas.width = c.width; canvas.height = c.height;
    _pcropInitDrag(canvas);
    _pcropRedraw();
    _pcropUpdateInfo();
  }

  function pcropReset() {
    _pcropFile = null; _pcropDoc = null; _pcropPagesTotal = 0; _pcropPageCanvas = null; _pcropRect = null;
    document.getElementById('pcrop-upload-screen').style.display = 'block';
    document.getElementById('pcrop-editor').style.display = 'none';
    document.getElementById('pcrop-file').value = '';
    document.getElementById('pcrop-thumbs').innerHTML = '';
  }

  function pcropClear() {
    _pcropRect = null;
    _pcropRedraw();
    _pcropUpdateInfo();
    Audio.click();
  }

  function pcropSetScope(scope, btn) {
    _pcropScope = scope;
    document.querySelectorAll('#pcrop-scope-group .pr-scope-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('pcrop-range-row').style.display = scope === 'range' ? 'block' : 'none';
    Audio.click();
  }

  // 8 tiradores (4 esquinas + 4 bordes) para redimensionar sin tener que volver a dibujar.
  function _pcropHandles(r) {
    const { x, y, w, h } = r;
    return [
      { id: 'nw', cx: x,       cy: y       }, { id: 'n', cx: x + w / 2, cy: y       }, { id: 'ne', cx: x + w, cy: y       },
      { id: 'w',  cx: x,       cy: y + h/2 },                                          { id: 'e',  cx: x + w, cy: y + h/2 },
      { id: 'sw', cx: x,       cy: y + h   }, { id: 's', cx: x + w / 2, cy: y + h   }, { id: 'se', cx: x + w, cy: y + h   },
    ];
  }

  function _pcropInitDrag(canvas) {
    if (canvas.dataset.cropInit) return;
    canvas.dataset.cropInit = '1';
    let mode = null, handleId = null, startX = 0, startY = 0, moveDX = 0, moveDY = 0;

    function toCanvasXY(e) {
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scale)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scale)),
        scale,
      };
    }

    function resizeTo(id, p) {
      const r = _pcropRect;
      let { x, y, w, h } = r;
      const x2 = x + w, y2 = y + h;
      if (id.includes('w')) { const nx = Math.min(p.x, x2 - PCROP_MIN_SIZE); x = nx; w = x2 - nx; }
      if (id.includes('e')) { const nx2 = Math.max(p.x, x + PCROP_MIN_SIZE); w = nx2 - x; }
      if (id.includes('n')) { const ny = Math.min(p.y, y2 - PCROP_MIN_SIZE); y = ny; h = y2 - ny; }
      if (id.includes('s')) { const ny2 = Math.max(p.y, y + PCROP_MIN_SIZE); h = ny2 - y; }
      _pcropRect = { x, y, w, h };
    }

    canvas.addEventListener('pointerdown', e => {
      const p = toCanvasXY(e);
      const hitR = PCROP_HIT_R * p.scale;
      if (_pcropRect) {
        const hit = _pcropHandles(_pcropRect).find(h => Math.abs(h.cx - p.x) <= hitR && Math.abs(h.cy - p.y) <= hitR);
        if (hit) {
          mode = 'resize'; handleId = hit.id;
          canvas.setPointerCapture(e.pointerId);
          return;
        }
        if (p.x >= _pcropRect.x && p.x <= _pcropRect.x + _pcropRect.w && p.y >= _pcropRect.y && p.y <= _pcropRect.y + _pcropRect.h) {
          mode = 'move';
          moveDX = p.x - _pcropRect.x; moveDY = p.y - _pcropRect.y;
          canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
      mode = 'draw';
      startX = p.x; startY = p.y;
      _pcropRect = { x: startX, y: startY, w: 0, h: 0 };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!mode) return;
      const p = toCanvasXY(e);
      if (mode === 'draw') {
        const x = Math.min(startX, p.x), y = Math.min(startY, p.y);
        const w = Math.abs(p.x - startX), h = Math.abs(p.y - startY);
        _pcropRect = { x, y, w, h };
      } else if (mode === 'move') {
        const nx = Math.max(0, Math.min(canvas.width - _pcropRect.w, p.x - moveDX));
        const ny = Math.max(0, Math.min(canvas.height - _pcropRect.h, p.y - moveDY));
        _pcropRect.x = nx; _pcropRect.y = ny;
      } else if (mode === 'resize') {
        resizeTo(handleId, p);
      }
      _pcropRedraw();
      _pcropUpdateInfo();
    });
    const endDrag = () => { mode = null; handleId = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  function _pcropRedraw() {
    const canvas = document.getElementById('pcrop-canvas');
    if (!canvas || !_pcropPageCanvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(_pcropPageCanvas, 0, 0);
    if (!_pcropRect || _pcropRect.w < 2 || _pcropRect.h < 2) return;
    const { x, y, w, h } = _pcropRect;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#9184d9';

    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, 0, canvas.width, y);
    ctx.fillRect(0, y + h, canvas.width, canvas.height - (y + h));
    ctx.fillRect(0, y, x, h);
    ctx.fillRect(x + w, y, canvas.width - (x + w), h);

    // guía de tercios, estética de editor de recorte real
    ctx.strokeStyle = 'rgba(255,255,255,.45)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(x + w * i / 3, y); ctx.lineTo(x + w * i / 3, y + h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y + h * i / 3); ctx.lineTo(x + w, y + h * i / 3); ctx.stroke();
    }

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    _pcropHandles(_pcropRect).forEach(hd => {
      ctx.beginPath();
      ctx.arc(hd.cx, hd.cy, PCROP_HANDLE_R, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    });
  }

  function pcropQuickMargin(pct) {
    if (!_pcropPageCanvas) return;
    const cw = _pcropPageCanvas.width, ch = _pcropPageCanvas.height;
    const mx = cw * pct / 100, my = ch * pct / 100;
    _pcropRect = { x: mx, y: my, w: cw - mx * 2, h: ch - my * 2 };
    _pcropRedraw();
    _pcropUpdateInfo();
    Audio.click();
  }

  function _pcropUpdateInfo() {
    const info = document.getElementById('pcrop-info');
    if (!_pcropRect || _pcropRect.w < 2 || _pcropRect.h < 2) {
      info.textContent = 'sin recorte — dibujá uno o usá un margen rápido';
      return;
    }
    const cw = _pcropPageCanvas.width, ch = _pcropPageCanvas.height;
    const { x, y, w, h } = _pcropRect;
    const top = Math.round(y / ch * 100), left = Math.round(x / cw * 100);
    const bottom = Math.round((ch - (y + h)) / ch * 100), right = Math.round((cw - (x + w)) / cw * 100);
    info.textContent = `márgenes recortados — arriba ${top}% · abajo ${bottom}% · izq ${left}% · der ${right}%`;
  }

  async function pcropExport() {
    if (!_pcropFile) return;
    if (!_pcropRect || _pcropRect.w < 2 || _pcropRect.h < 2) {
      UI.showToast('dibujá un recorte sobre la página primero');
      return;
    }
    let targetPages;
    if (_pcropScope === 'current') {
      targetPages = new Set([_pcropCurrentPage]);
    } else if (_pcropScope === 'range') {
      const raw = document.getElementById('pcrop-range').value.trim();
      if (!raw) { UI.showToast('escribí un rango de páginas, ej: 1, 3, 5-7'); return; }
      targetPages = new Set(_parsePageRanges(raw, _pcropPagesTotal));
      if (!targetPages.size) { UI.showToast('ese rango no tiene páginas válidas'); return; }
    } else {
      targetPages = null; // todas
    }

    toggleLoader('pcrop-loader', true);
    try {
      const cw = _pcropPageCanvas.width, ch = _pcropPageCanvas.height;
      const fx0 = _pcropRect.x / cw, fy0 = _pcropRect.y / ch;
      const fw = _pcropRect.w / cw, fh = _pcropRect.h / ch;

      const { PDFDocument } = await _loadPdfLib();
      const doc = await PDFDocument.load(await _pcropFile.arrayBuffer(), { ignoreEncryption: true });
      let applied = 0;
      doc.getPages().forEach((page, i) => {
        const pageNum = i + 1;
        if (targetPages && !targetPages.has(pageNum)) return;
        const { width: W, height: H } = page.getSize();
        const cropX = fx0 * W;
        const cropWidth = fw * W;
        const cropY = H * (1 - fy0 - fh);
        const cropHeight = fh * H;
        page.setCropBox(cropX, cropY, cropWidth, cropHeight);
        applied++;
      });
      const bytes = await doc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'taro-recortado.pdf';
      a.click();
      toggleLoader('pcrop-loader', false);
      showResult('pcrop-result', `✅ Recorte aplicado a ${applied} página${applied === 1 ? '' : 's'} · ${fmtSize(blob.size)}`);
      Audio.success();
    } catch (e) {
      toggleLoader('pcrop-loader', false);
      showResult('pcrop-result', '❌ ' + e.message, true);
      Audio.error();
    }
  }

  // ── pdf redact ──
  const PRED_MIN_SIZE = 8;
  let _predFile = null, _predDoc = null, _predPagesTotal = 0, _predCurrentPage = 1;
  let _predPageCanvas = null; // render de la página actual, para redibujar sin volver a pedirle a pdf.js
  let _predBoxesByPage = new Map(); // pageNum -> [{fx,fy,fw,fh}, ...] en fracción (0..1) del canvas de esa página

  async function predLoad() {
    const f = document.getElementById('pred-file').files[0]; if (!f) return;
    _predFile = f;
    _predBoxesByPage = new Map();
    document.getElementById('pred-filename').textContent = f.name;
    document.getElementById('pred-upload-screen').style.display = 'none';
    document.getElementById('pred-editor').style.display = 'block';

    _predDoc = await _openPdfForEditor('pred', f, predReset); if (!_predDoc) return;
    _predPagesTotal = _predDoc.numPages;
    document.getElementById('pred-pages-info').textContent = `${_predPagesTotal} página${_predPagesTotal === 1 ? '' : 's'} · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('pred-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= _predPagesTotal; i++) {
      const page = await _predDoc.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb pr-thumb--selectable' + (i === 1 ? ' pr-thumb--active' : '');
      wrap.dataset.page = i;
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas><div class="pr-thumb__overlay"><span class="pr-thumb__rot-badge" id="pred-badge-${i}"></span></div></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      wrap.addEventListener('click', () => predShowPage(i));
      thumbsEl.appendChild(wrap);
    }
    await predShowPage(1);
  }

  async function predShowPage(n) {
    _predCurrentPage = n;
    document.querySelectorAll('#pred-thumbs .pr-thumb').forEach(t => {
      t.classList.toggle('pr-thumb--active', parseInt(t.dataset.page, 10) === n);
    });
    const page = await _predDoc.getPage(n);
    const vp = page.getViewport({ scale: 1.4 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    _predPageCanvas = c;

    const canvas = document.getElementById('pred-canvas');
    canvas.width = c.width; canvas.height = c.height;
    _predInitDrag(canvas);
    _predRedraw();
    _predUpdateInfo();
  }

  function predReset() {
    _predFile = null; _predDoc = null; _predPagesTotal = 0; _predPageCanvas = null; _predBoxesByPage = new Map();
    document.getElementById('pred-upload-screen').style.display = 'block';
    document.getElementById('pred-editor').style.display = 'none';
    document.getElementById('pred-file').value = '';
    document.getElementById('pred-thumbs').innerHTML = '';
  }

  function _predBoxes() {
    if (!_predBoxesByPage.has(_predCurrentPage)) _predBoxesByPage.set(_predCurrentPage, []);
    return _predBoxesByPage.get(_predCurrentPage);
  }

  function predClearPage() {
    _predBoxesByPage.set(_predCurrentPage, []);
    _predRedraw();
    _predUpdateInfo();
    Audio.click();
  }

  function _predInitDrag(canvas) {
    if (canvas.dataset.redactInit) return;
    canvas.dataset.redactInit = '1';
    let mode = null, startX = 0, startY = 0, curRect = null;

    function toCanvasXY(e) {
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scale)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scale)),
      };
    }

    canvas.addEventListener('pointerdown', e => {
      const p = toCanvasXY(e);
      const boxes = _predBoxes();
      const hitIdx = boxes.findIndex(b => {
        const x = b.fx * canvas.width, y = b.fy * canvas.height, w = b.fw * canvas.width, h = b.fh * canvas.height;
        return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h;
      });
      if (hitIdx >= 0) {
        mode = 'delete'; curRect = hitIdx;
      } else {
        mode = 'draw';
        startX = p.x; startY = p.y;
      }
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (mode !== 'draw') return;
      const p = toCanvasXY(e);
      const x = Math.min(startX, p.x), y = Math.min(startY, p.y);
      const w = Math.abs(p.x - startX), h = Math.abs(p.y - startY);
      _predRedraw();
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'rgba(0,0,0,.65)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent2').trim() || '#ff6ef7';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);
    });
    canvas.addEventListener('pointerup', e => {
      if (mode === 'draw') {
        const p = toCanvasXY(e);
        const x = Math.min(startX, p.x), y = Math.min(startY, p.y);
        const w = Math.abs(p.x - startX), h = Math.abs(p.y - startY);
        if (w >= PRED_MIN_SIZE && h >= PRED_MIN_SIZE) {
          _predBoxes().push({ fx: x / canvas.width, fy: y / canvas.height, fw: w / canvas.width, fh: h / canvas.height });
          Audio.click();
        }
      } else if (mode === 'delete') {
        _predBoxes().splice(curRect, 1);
        Audio.click();
      }
      mode = null; curRect = null;
      _predRedraw();
      _predUpdateInfo();
    });
    canvas.addEventListener('pointercancel', () => { mode = null; curRect = null; _predRedraw(); });
  }

  function _predRedraw() {
    const canvas = document.getElementById('pred-canvas');
    if (!canvas || !_predPageCanvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(_predPageCanvas, 0, 0);
    ctx.fillStyle = '#000';
    _predBoxes().forEach(b => {
      ctx.fillRect(b.fx * canvas.width, b.fy * canvas.height, b.fw * canvas.width, b.fh * canvas.height);
    });
  }

  function _predUpdateInfo() {
    const n = _predBoxes().length;
    document.getElementById('pred-info').textContent = n
      ? `${n} área${n === 1 ? '' : 's'} tapada${n === 1 ? '' : 's'} en esta página`
      : 'sin tapados en esta página';
    const badge = document.getElementById(`pred-badge-${_predCurrentPage}`);
    if (badge) badge.textContent = n ? String(n) : '';
  }

  async function predExport() {
    if (!_predFile) return;
    const totalBoxes = [..._predBoxesByPage.values()].reduce((s, arr) => s + arr.length, 0);
    if (!totalBoxes) {
      UI.showToast('tapá al menos un área en alguna página primero');
      return;
    }
    toggleLoader('pred-loader', true);
    try {
      const { PDFDocument } = await _loadPdfLib();
      const srcDoc = await PDFDocument.load(await _predFile.arrayBuffer(), { ignoreEncryption: true });
      const outDoc = await PDFDocument.create();
      let rasterized = 0;

      for (let i = 1; i <= _predPagesTotal; i++) {
        const boxes = _predBoxesByPage.get(i) || [];
        if (!boxes.length) {
          const [copied] = await outDoc.copyPages(srcDoc, [i - 1]);
          outDoc.addPage(copied);
          continue;
        }
        const page = await _predDoc.getPage(i);
        const vpHi = page.getViewport({ scale: 2 });
        const c = document.createElement('canvas');
        c.width = vpHi.width; c.height = vpHi.height;
        const ctx = c.getContext('2d');
        await page.render({ canvasContext: ctx, viewport: vpHi }).promise;
        ctx.fillStyle = '#000';
        boxes.forEach(b => ctx.fillRect(b.fx * c.width, b.fy * c.height, b.fw * c.width, b.fh * c.height));

        const pngBlob = await new Promise(res => c.toBlob(res, 'image/png'));
        const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
        const img = await outDoc.embedPng(pngBytes);
        const vp1 = page.getViewport({ scale: 1 });
        const newPage = outDoc.addPage([vp1.width, vp1.height]);
        newPage.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
        rasterized++;
      }

      const bytes = await outDoc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_predFile, 'tapado', 'pdf');
      a.click();
      toggleLoader('pred-loader', false);
      showResult('pred-result', `✅ ${rasterized} página${rasterized === 1 ? '' : 's'} con tapados (convertida${rasterized === 1 ? '' : 's'} a imagen) · ${_predPagesTotal - rasterized} sin tocar · ${fmtSize(blob.size)}`);
      Audio.success();
    } catch (e) {
      toggleLoader('pred-loader', false);
      showResult('pred-result', '❌ ' + _errHtml(e), true);
      Audio.error();
    }
  }

  // ── pdf repair ──
  let _prepFile = null;

  async function prepLoad() {
    const f = document.getElementById('prep-file').files[0]; if (!f) return;
    _prepFile = f;
    document.getElementById('prep-info').style.display = 'block';
    const status = document.getElementById('prep-status');
    status.textContent = `${f.name} · ${fmtSize(f.size)} · ⏳ analizando...`;
    try {
      const { PDFDocument } = await _loadPdfLib();
      const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
      const n = doc.getPageCount();
      status.textContent = `${f.name} · ${n} página${n === 1 ? '' : 's'} · ${fmtSize(f.size)} — se pudo leer bien`;
    } catch (e) {
      status.textContent = `${f.name} · ${fmtSize(f.size)} · ⚠️ el archivo tiene problemas (${e.message}) — igual vamos a intentar repararlo`;
    }
  }

  async function prepExport() {
    if (!_prepFile) return;
    const btn = document.getElementById('prep-btn');
    btn.disabled = true;
    toggleLoader('prep-loader', true);
    try {
      const { PDFDocument } = await _loadPdfLib();
      let doc, rasterizedFallback = false;
      try {
        doc = await PDFDocument.load(await _prepFile.arrayBuffer(), { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
      } catch (e1) {
        let pjDoc;
        try {
          const pdfjs = await _loadPdfJs();
          pjDoc = await pdfjs.getDocument({ data: await _prepFile.arrayBuffer() }).promise;
        } catch (e2) {
          throw new Error('el archivo está demasiado dañado — no se pudo leer ni con el método de respaldo');
        }
        rasterizedFallback = true;
        const outDoc = await PDFDocument.create();
        for (let i = 1; i <= pjDoc.numPages; i++) {
          const page = await pjDoc.getPage(i);
          const vpHi = page.getViewport({ scale: 2 });
          const c = document.createElement('canvas');
          c.width = vpHi.width; c.height = vpHi.height;
          await page.render({ canvasContext: c.getContext('2d'), viewport: vpHi }).promise;
          const pngBlob = await new Promise(res => c.toBlob(res, 'image/png'));
          const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
          const img = await outDoc.embedPng(pngBytes);
          const vp1 = page.getViewport({ scale: 1 });
          const newPage = outDoc.addPage([vp1.width, vp1.height]);
          newPage.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
        }
        doc = outDoc;
      }
      const n = doc.getPageCount();
      const bytes = await doc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'taro-reparado.pdf';
      a.click();
      toggleLoader('prep-loader', false);
      showResult('prep-result', rasterizedFallback
        ? `⚠️ El PDF estaba muy dañado para mantener el texto — se reparó convirtiendo cada página en imagen (${n} página${n === 1 ? '' : 's'}). El texto ya no es seleccionable. ${fmtSize(blob.size)}`
        : `✅ Se pudo leer y reparar normalmente — ${n} página${n === 1 ? '' : 's'}, estructura reconstruida y archivo re-guardado limpio. ${fmtSize(blob.size)}`);
      Audio.success();
    } catch (e) {
      toggleLoader('prep-loader', false);
      showResult('prep-result', '❌ No se pudo reparar: ' + e.message, true);
      Audio.error();
    }
    btn.disabled = false;
  }

  // ── pdf fill & sign ──
  let _pfsFile = null, _pfsDoc = null, _pfsPagesTotal = 0, _pfsCurrentPage = 1;
  let _pfsPageCanvas = null, _pfsSelectedIdx = -1;
  let _pfsElementsByPage = new Map(); // pageNum -> [{type:'text',fx,fy,fsize,text} | {type:'sig',fx,fy,fw,img,pngBytes}]
  // campos de formulario que ya trae el PDF (AcroForm): {name,label,kind,page,rect,value,options,multiline,maxLen,touched}
  let _pfsForm = [], _pfsFocusField = -1, _pfsViewport = null;

  function _pfsFieldLabel(field, PDFName) {
    // primero el texto de ayuda que puso quien armó el formulario (TU), si no el nombre limpio
    try {
      const tu = field.acroField.dict.get(PDFName.of('TU'));
      const t = tu && (tu.decodeText ? tu.decodeText() : String(tu.value || ''));
      if (t && t.trim()) return t.trim().slice(0, 80);
    } catch (_) {}
    const last = field.getName().split('.').pop().replace(/\[\d+\]$/, '');
    const clean = last.replace(/[_-]+/g, ' ').replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, '$1 $2').trim();
    return clean || 'Campo sin nombre';
  }

  async function _pfsReadForm(bytes) {
    _pfsForm = []; _pfsFocusField = -1;
    try {
      const L = await _loadPdfLib();
      const doc = await L.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      const form = doc.getForm();
      const pages = doc.getPages();
      const pageOf = widget => {
        const ref = doc.context.getObjectRef(widget.dict);
        const pRef = widget.P && widget.P();
        let idx = pRef ? pages.findIndex(pg => pg.ref === pRef) : -1;
        if (idx < 0 && ref) idx = pages.findIndex(pg => { const a = pg.node.Annots(); return a && a.asArray().some(x => x === ref); });
        return idx < 0 ? 1 : idx + 1;
      };
      for (const field of form.getFields()) {
        if (field.isReadOnly && field.isReadOnly()) continue;
        let kind = null, value = '', options = null, multiline = false, maxLen = undefined;
        if (field instanceof L.PDFTextField) {
          kind = 'text'; value = field.getText() || ''; multiline = field.isMultiline(); maxLen = field.getMaxLength();
        } else if (field instanceof L.PDFCheckBox) {
          kind = 'check'; value = field.isChecked();
        } else if (field instanceof L.PDFDropdown || field instanceof L.PDFOptionList) {
          kind = 'choice'; options = field.getOptions(); value = (field.getSelected() || [])[0] || '';
        } else if (field instanceof L.PDFRadioGroup) {
          kind = 'radio'; options = field.getOptions(); value = field.getSelected() || '';
        }
        if (!kind) continue; // botones y campos de firma digital no se tocan
        const widgets = field.acroField.getWidgets();
        if (!widgets.length) continue;
        const r = widgets[0].getRectangle();
        _pfsForm.push({ name: field.getName(), label: _pfsFieldLabel(field, L.PDFName), kind, value, options, multiline, maxLen,
          page: pageOf(widgets[0]), rect: [r.x, r.y, r.x + r.width, r.y + r.height], touched: false });
      }
      _pfsForm.sort((a, b) => a.page - b.page || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
    } catch (_) { _pfsForm = []; }
    _pfsRenderForm();
  }

  function _pfsRenderForm() {
    const wrap = document.getElementById('pfs-form');
    if (!wrap) return;
    if (!_pfsForm.length) { wrap.style.display = 'none'; wrap.innerHTML = ''; return; }
    const multiPage = _pfsPagesTotal > 1;
    wrap.style.display = 'block';
    wrap.innerHTML = `<p style="font-size:.62rem;color:var(--fg3);font-family:var(--mono);text-transform:uppercase;letter-spacing:1px;margin-bottom:.4rem">Campos del formulario (${_pfsForm.length})</p>` +
      `<div style="display:flex;flex-direction:column;gap:.5rem;max-height:340px;overflow:auto;padding-right:.2rem">` +
      _pfsForm.map((f, i) => {
        const id = `pfs-f${i}`;
        const pg = multiPage ? ` <span style="color:var(--fg3);font-size:.68rem">· pág. ${f.page}</span>` : '';
        const ev = `onfocus="ToolFn.pfsFocusField(${i})"`;
        if (f.kind === 'check') {
          return `<label for="${id}" style="display:flex;align-items:center;gap:.5rem;min-height:44px;margin:0;cursor:pointer"><input type="checkbox" id="${id}" ${f.value ? 'checked' : ''} ${ev} onchange="ToolFn.pfsSetField(${i},this.checked)"> ${_escHtml(f.label)}${pg}</label>`;
        }
        let input;
        if (f.kind === 'choice' || f.kind === 'radio') {
          const opts = ['', ...f.options.filter(o => o !== '')];
          input = `<select id="${id}" ${ev} onchange="ToolFn.pfsSetField(${i},this.value)">` +
            opts.map(o => `<option value="${_escHtml(o)}" ${o === f.value ? 'selected' : ''}>${o === '' ? '— elegí —' : _escHtml(o)}</option>`).join('') + `</select>`;
        } else if (f.multiline) {
          input = `<textarea id="${id}" rows="2" ${f.maxLen ? `maxlength="${f.maxLen}"` : ''} ${ev} oninput="ToolFn.pfsSetField(${i},this.value)">${_escHtml(f.value)}</textarea>`;
        } else {
          input = `<input type="text" id="${id}" value="${_escHtml(f.value)}" ${f.maxLen ? `maxlength="${f.maxLen}"` : ''} ${ev} oninput="ToolFn.pfsSetField(${i},this.value)">`;
        }
        return `<div><label for="${id}" style="margin-bottom:.2rem">${_escHtml(f.label)}${pg}</label>${input}</div>`;
      }).join('') + `</div>`;
  }

  async function pfsFocusField(i) {
    const f = _pfsForm[i]; if (!f) return;
    _pfsFocusField = i;
    if (f.page !== _pfsCurrentPage) await pfsShowPage(f.page);
    else _pfsRedraw();
  }

  function pfsSetField(i, val) {
    const f = _pfsForm[i]; if (!f) return;
    f.value = val; f.touched = true;
    _pfsRedraw();
  }

  // Helvetica de los PDF no sabe escribir emojis ni algunos símbolos: se sacan en vez de romper la descarga
  function _pfsSafeText(font, str, dropped) {
    try { font.encodeText(str); return str; } catch (_) {}
    let out = '';
    for (const ch of str) {
      try { font.encodeText(ch); out += ch; } catch (_) { dropped.n++; }
    }
    return out;
  }

  function _pfsElements() {
    if (!_pfsElementsByPage.has(_pfsCurrentPage)) _pfsElementsByPage.set(_pfsCurrentPage, []);
    return _pfsElementsByPage.get(_pfsCurrentPage);
  }

  async function pfsLoad() {
    const f = document.getElementById('pfs-file').files[0]; if (!f) return;
    _pfsFile = f;
    _pfsElementsByPage = new Map();
    _pfsForm = []; _pfsFocusField = -1;
    _pfsRenderForm();
    document.getElementById('pfs-filename').textContent = f.name;
    document.getElementById('pfs-upload-screen').style.display = 'none';
    document.getElementById('pfs-editor').style.display = 'block';

    _pfsDoc = await _openPdfForEditor('pfs', f, pfsReset); if (!_pfsDoc) return;
    _pfsPagesTotal = _pfsDoc.numPages;
    document.getElementById('pfs-pages-info').textContent = `${_pfsPagesTotal} página${_pfsPagesTotal === 1 ? '' : 's'} · ${fmtSize(f.size)}`;

    const thumbsEl = document.getElementById('pfs-thumbs');
    thumbsEl.innerHTML = '';
    for (let i = 1; i <= _pfsPagesTotal; i++) {
      const page = await _pfsDoc.getPage(i);
      const vp = page.getViewport({ scale: 0.3 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const wrap = document.createElement('div');
      wrap.className = 'pr-thumb pr-thumb--selectable' + (i === 1 ? ' pr-thumb--active' : '');
      wrap.dataset.page = i;
      wrap.innerHTML = `<div class="pr-thumb__canvas-wrap"><canvas width="${vp.width}" height="${vp.height}" style="width:100%;display:block"></canvas></div><p class="pr-thumb__num">${i}</p>`;
      wrap.querySelector('canvas').getContext('2d').drawImage(c, 0, 0);
      wrap.addEventListener('click', () => pfsShowPage(i));
      thumbsEl.appendChild(wrap);
    }
    await pfsShowPage(1);
    await _pfsReadForm(await f.arrayBuffer());
    _pfsRedraw();
  }

  async function pfsShowPage(n) {
    _pfsCurrentPage = n;
    _pfsSelectedIdx = -1;
    document.querySelectorAll('#pfs-thumbs .pr-thumb').forEach(t => {
      t.classList.toggle('pr-thumb--active', parseInt(t.dataset.page, 10) === n);
    });
    const page = await _pfsDoc.getPage(n);
    const vp = page.getViewport({ scale: 1.4 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    _pfsPageCanvas = c;
    _pfsViewport = vp;

    const canvas = document.getElementById('pfs-canvas');
    canvas.width = c.width; canvas.height = c.height;
    _pfsInitDrag(canvas);
    _pfsRenderElementsList();
    _pfsRedraw();
  }

  function pfsReset() {
    _pfsFile = null; _pfsDoc = null; _pfsPagesTotal = 0; _pfsPageCanvas = null;
    _pfsElementsByPage = new Map(); _pfsSelectedIdx = -1;
    _pfsForm = []; _pfsFocusField = -1; _pfsViewport = null;
    _pfsRenderForm();
    document.getElementById('pfs-upload-screen').style.display = 'block';
    document.getElementById('pfs-editor').style.display = 'none';
    document.getElementById('pfs-file').value = '';
    document.getElementById('pfs-thumbs').innerHTML = '';
    document.getElementById('pfs-sigpad-wrap').style.display = 'none';
  }

  function pfsAddText() {
    if (!_pfsPageCanvas) return;
    const els = _pfsElements();
    els.push({ type: 'text', fx: 0.4, fy: 0.5, fsize: 0.035, text: 'Texto' });
    _pfsSelectedIdx = els.length - 1;
    _pfsRenderElementsList();
    _pfsRedraw();
    Audio.click();
  }

  function pfsClearPage() {
    _pfsElementsByPage.set(_pfsCurrentPage, []);
    _pfsSelectedIdx = -1;
    _pfsRenderElementsList();
    _pfsRedraw();
    Audio.click();
  }

  function pfsUpdateText(i, val) {
    const el = _pfsElements()[i]; if (!el) return;
    el.text = val;
    _pfsRedraw();
  }

  function pfsUpdateFontSize(i, val) {
    const el = _pfsElements()[i]; if (!el) return;
    el.fsize = parseFloat(val) / 100;
    _pfsRedraw();
  }

  function pfsUpdateSigSize(i, val) {
    const el = _pfsElements()[i]; if (!el) return;
    el.fw = parseInt(val, 10) / 100;
    _pfsRedraw();
  }

  function pfsRemoveElement(i) {
    _pfsElements().splice(i, 1);
    _pfsSelectedIdx = -1;
    _pfsRenderElementsList();
    _pfsRedraw();
    Audio.click();
  }

  function _pfsRenderElementsList() {
    const wrap = document.getElementById('pfs-elements-list');
    const els = _pfsElements();
    wrap.innerHTML = els.map((el, i) => {
      const sel = i === _pfsSelectedIdx ? ';border-color:var(--accent)' : '';
      if (el.type === 'text') {
        return `<div style="display:flex;align-items:center;gap:.5rem;padding:.4rem;border:1.5px solid var(--border);border-radius:6px${sel}">
          <span style="font-size:.9rem">📝</span>
          <input type="text" value="${_escHtml(el.text)}" oninput="ToolFn.pfsUpdateText(${i},this.value)" style="flex:1">
          <input type="range" min="1.5" max="8" step="0.1" value="${(el.fsize * 100).toFixed(1)}" oninput="ToolFn.pfsUpdateFontSize(${i},this.value)" style="width:70px" title="Tamaño">
          <button class="btn btn--sec" style="padding:.3rem .5rem" onclick="ToolFn.pfsRemoveElement(${i})">✕</button>
        </div>`;
      }
      return `<div style="display:flex;align-items:center;gap:.5rem;padding:.4rem;border:1.5px solid var(--border);border-radius:6px${sel}">
        <span style="font-size:.9rem">✍️</span>
        <img src="${el.img.src}" style="width:48px;height:28px;object-fit:contain;background:var(--bg3);border-radius:4px">
        <input type="range" min="10" max="60" value="${Math.round(el.fw * 100)}" oninput="ToolFn.pfsUpdateSigSize(${i},this.value)" style="flex:1" title="Tamaño">
        <button class="btn btn--sec" style="padding:.3rem .5rem" onclick="ToolFn.pfsRemoveElement(${i})">✕</button>
      </div>`;
    }).join('');
  }

  function _pfsInitDrag(canvas) {
    if (canvas.dataset.fillsignInit) return;
    canvas.dataset.fillsignInit = '1';
    let dragIdx = -1, dragDX = 0, dragDY = 0;

    function toCanvasXY(e) {
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      return { x: (e.clientX - rect.left) * scale, y: (e.clientY - rect.top) * scale };
    }

    function hitTest(p) {
      const els = _pfsElements();
      const ctx = canvas.getContext('2d');
      for (let i = els.length - 1; i >= 0; i--) {
        const el = els[i];
        if (el.type === 'text') {
          const fontSize = el.fsize * canvas.width;
          ctx.font = `${fontSize}px Helvetica, Arial, sans-serif`;
          const w = ctx.measureText(el.text).width;
          const x = el.fx * canvas.width, y = el.fy * canvas.height;
          if (p.x >= x - 3 && p.x <= x + w + 3 && p.y >= y - fontSize * 0.85 && p.y <= y + fontSize * 0.3) return i;
        } else {
          const w = el.fw * canvas.width;
          const iar = el.img.width / el.img.height;
          const h = w / iar;
          const x = el.fx * canvas.width - w / 2, y = el.fy * canvas.height - h / 2;
          if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) return i;
        }
      }
      return -1;
    }

    canvas.addEventListener('pointerdown', e => {
      const p = toCanvasXY(e);
      const idx = hitTest(p);
      _pfsSelectedIdx = idx;
      _pfsRenderElementsList();
      if (idx >= 0) {
        const el = _pfsElements()[idx];
        dragIdx = idx;
        dragDX = p.x - el.fx * canvas.width;
        dragDY = p.y - el.fy * canvas.height;
        canvas.setPointerCapture(e.pointerId);
      }
      _pfsRedraw();
    });
    canvas.addEventListener('pointermove', e => {
      if (dragIdx < 0) return;
      const p = toCanvasXY(e);
      const el = _pfsElements()[dragIdx];
      el.fx = Math.min(1, Math.max(0, (p.x - dragDX) / canvas.width));
      el.fy = Math.min(1, Math.max(0, (p.y - dragDY) / canvas.height));
      _pfsRedraw();
    });
    const endDrag = () => { dragIdx = -1; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  function _pfsRedraw() {
    const canvas = document.getElementById('pfs-canvas');
    if (!canvas || !_pfsPageCanvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(_pfsPageCanvas, 0, 0);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#9184d9';
    if (_pfsViewport) {
      _pfsForm.forEach((f, i) => {
        if (f.page !== _pfsCurrentPage) return;
        const [a, b, c2, d] = _pfsViewport.convertToViewportRectangle(f.rect);
        const x = Math.min(a, c2), y = Math.min(b, d), w = Math.abs(c2 - a), h = Math.abs(d - b);
        ctx.save();
        ctx.fillStyle = i === _pfsFocusField ? 'rgba(145,132,217,.22)' : 'rgba(145,132,217,.10)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = accent;
        ctx.lineWidth = i === _pfsFocusField ? 2 : 1;
        if (i !== _pfsFocusField) ctx.setLineDash([3, 3]);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        const shown = f.kind === 'check' ? (f.value ? '✓' : '') : String(f.value || '');
        if (shown) {
          const fs = f.kind === 'check' ? h * 0.85 : Math.max(8, Math.min(h * 0.62, 16 * _pfsViewport.scale));
          ctx.font = `${fs}px Helvetica, Arial, sans-serif`;
          ctx.fillStyle = '#1a1a1a';
          ctx.textBaseline = 'middle';
          ctx.textAlign = f.kind === 'check' ? 'center' : 'left';
          ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
          if (f.kind === 'check') ctx.fillText(shown, x + w / 2, y + h / 2);
          else if (f.multiline) shown.split('\n').forEach((ln, k) => ctx.fillText(ln, x + 2, y + fs * (0.7 + k * 1.15)));
          else ctx.fillText(shown, x + 2, y + h / 2);
        }
        ctx.restore();
      });
    }
    const els = _pfsElements();
    els.forEach((el, i) => {
      if (el.type === 'text') {
        const fontSize = el.fsize * canvas.width;
        ctx.font = `${fontSize}px Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#1a1a1a';
        const x = el.fx * canvas.width, y = el.fy * canvas.height;
        ctx.fillText(el.text, x, y);
        if (i === _pfsSelectedIdx) {
          const w = ctx.measureText(el.text).width;
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(x - 3, y - fontSize * 0.85, w + 6, fontSize * 1.15);
          ctx.setLineDash([]);
        }
      } else {
        const w = el.fw * canvas.width;
        const iar = el.img.width / el.img.height;
        const h = w / iar;
        const x = el.fx * canvas.width - w / 2, y = el.fy * canvas.height - h / 2;
        ctx.drawImage(el.img, x, y, w, h);
        if (i === _pfsSelectedIdx) {
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(x - 3, y - 3, w + 6, h + 6);
          ctx.setLineDash([]);
        }
      }
    });
  }

  // ── signature pad ──
  function pfsOpenSigPad() {
    document.getElementById('pfs-sigpad-wrap').style.display = 'block';
    pfsSigClear();
    _pfsInitSigPad();
  }

  function _pfsInitSigPad() {
    const canvas = document.getElementById('pfs-sigpad');
    if (canvas.dataset.sigInit) return;
    canvas.dataset.sigInit = '1';
    const ctx = canvas.getContext('2d');
    let drawing = false, lastX = 0, lastY = 0;

    function toXY(e) {
      const rect = canvas.getBoundingClientRect();
      const scale = canvas.width / rect.width;
      return { x: (e.clientX - rect.left) * scale, y: (e.clientY - rect.top) * scale };
    }

    canvas.addEventListener('pointerdown', e => {
      drawing = true;
      const p = toXY(e); lastX = p.x; lastY = p.y;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!drawing) return;
      const p = toXY(e);
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      lastX = p.x; lastY = p.y;
    });
    const end = () => { drawing = false; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  function pfsSigClear() {
    const canvas = document.getElementById('pfs-sigpad');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function pfsSigCancel() {
    document.getElementById('pfs-sigpad-wrap').style.display = 'none';
  }

  function pfsSigUse() {
    const canvas = document.getElementById('pfs-sigpad');
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0, found = false;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const i = (y * canvas.width + x) * 4;
        if (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250) {
          found = true;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) { UI.showToast('dibujá algo primero'); return; }
    const pad = 6;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(canvas.width, maxX + pad); maxY = Math.min(canvas.height, maxY + pad);
    const w = maxX - minX, h = maxY - minY;
    const trimmed = document.createElement('canvas');
    trimmed.width = w; trimmed.height = h;
    const tctx = trimmed.getContext('2d');
    tctx.drawImage(canvas, minX, minY, w, h, 0, 0, w, h);
    const timg = tctx.getImageData(0, 0, w, h);
    const td = timg.data;
    for (let i = 0; i < td.length; i += 4) {
      if (td[i] > 245 && td[i + 1] > 245 && td[i + 2] > 245) td[i + 3] = 0;
    }
    tctx.putImageData(timg, 0, 0);

    trimmed.toBlob(blob => {
      blob.arrayBuffer().then(buf => {
        const img = new Image();
        img.onload = () => {
          const els = _pfsElements();
          els.push({ type: 'sig', fx: 0.5, fy: 0.5, fw: 0.3, img, pngBytes: new Uint8Array(buf) });
          _pfsSelectedIdx = els.length - 1;
          document.getElementById('pfs-sigpad-wrap').style.display = 'none';
          _pfsRenderElementsList();
          _pfsRedraw();
          Audio.success();
        };
        img.src = URL.createObjectURL(blob);
      });
    }, 'image/png');
  }

  async function pfsExport() {
    if (!_pfsFile) return;
    const totalEls = [..._pfsElementsByPage.values()].reduce((s, arr) => s + arr.length, 0);
    const filled = _pfsForm.filter(f => f.touched).length;
    if (!totalEls && !filled) { UI.showToast(_pfsForm.length ? 'completá algún campo, o agregá texto o una firma' : 'agregá texto o una firma primero'); return; }
    toggleLoader('pfs-loader', true);
    try {
      const L = await _loadPdfLib();
      const { PDFDocument, StandardFonts, rgb } = L;
      const doc = await PDFDocument.load(await _pfsFile.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = doc.getPages();
      const dropped = { n: 0 };

      if (_pfsForm.length) {
        const form = doc.getForm();
        for (const f of _pfsForm) {
          if (!f.touched) continue;
          let field; try { field = form.getField(f.name); } catch (_) { continue; }
          if (f.kind === 'text') {
            let t = _pfsSafeText(font, String(f.value || ''), dropped);
            if (f.maxLen) t = t.slice(0, f.maxLen);
            field.setText(t || undefined);
          } else if (f.kind === 'check') {
            f.value ? field.check() : field.uncheck();
          } else if (f.kind === 'choice') {
            if (f.value) field.select(f.value); else field.clear();
          } else if (f.kind === 'radio') {
            if (f.value) field.select(f.value); else field.clear();
          }
        }
        // aplanar: lo escrito queda fijo como el resto del PDF (igual que el texto y la firma)
        try { form.updateFieldAppearances(font); form.flatten(); }
        catch (_) { try { form.updateFieldAppearances(font); } catch (__) {} }
      }

      for (let i = 1; i <= _pfsPagesTotal; i++) {
        const els = _pfsElementsByPage.get(i);
        if (!els || !els.length) continue;
        const page = pages[i - 1];
        const { width: W, height: H } = page.getSize();
        for (const el of els) {
          if (el.type === 'text') {
            const size = el.fsize * W;
            const x = el.fx * W;
            const y = H * (1 - el.fy);
            page.drawText(_pfsSafeText(font, el.text, dropped), { x, y, size, font, color: rgb(0.1, 0.1, 0.1) });
          } else {
            const w = el.fw * W;
            const iar = el.img.width / el.img.height;
            const h = w / iar;
            const x = el.fx * W - w / 2;
            const y = H * (1 - el.fy) - h / 2;
            const pngImg = await doc.embedPng(el.pngBytes);
            page.drawImage(pngImg, { x, y, width: w, height: h });
          }
        }
      }

      const bytes = await doc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = _outName(_pfsFile, 'firmado', 'pdf');
      a.click();
      toggleLoader('pfs-loader', false);
      const parts = [];
      if (filled) parts.push(`${filled} campo${filled === 1 ? '' : 's'} completado${filled === 1 ? '' : 's'}`);
      if (totalEls) parts.push(`${totalEls} elemento${totalEls === 1 ? '' : 's'} agregado${totalEls === 1 ? '' : 's'}`);
      const warn = dropped.n ? (dropped.n === 1 ? ' · se sacó 1 símbolo que el PDF no puede escribir (como un emoji)' : ` · se sacaron ${dropped.n} símbolos que el PDF no puede escribir (como emojis)`) : '';
      showResult('pfs-result', `✅ ${parts.join(' y ')} · ${fmtSize(blob.size)}${warn}`);
      Audio.success();
    } catch (e) {
      toggleLoader('pfs-loader', false);
      showResult('pfs-result', '❌ ' + _errHtml(e), true);
      Audio.error();
    }
  }

  // ── unit converter ──
  const UNIT_DATA = {
    longitud:   { units: { mm:0.001, cm:0.01, m:1, km:1000, in:0.0254, ft:0.3048, yd:0.9144, mi:1609.344 } },
    peso:       { units: { mg:0.001, g:1, kg:1000, oz:28.3495, lb:453.592, t:1000000 } },
    volumen:    { units: { ml:0.001, l:1, gal:3.78541, m3:1000 } },
    velocidad:  { units: { 'km/h':1, 'm/s':3.6, mph:1.60934, nudo:1.852 } },
    temperatura:{ units: { '°C':null, '°F':null, 'K':null } },
  };

  function unitCatChange() {
    const cat = document.getElementById('uc-cat').value;
    const units = Object.keys(UNIT_DATA[cat].units);
    const fromSel = document.getElementById('uc-from'), toSel = document.getElementById('uc-to');
    fromSel.innerHTML = units.map(u => `<option value="${u}">${u}</option>`).join('');
    toSel.innerHTML   = units.map(u => `<option value="${u}">${u}</option>`).join('');
    if (units.length > 1) toSel.selectedIndex = 1;
    unitConvert();
  }

  function _tempToC(v, unit) {
    if (unit === '°C') return v;
    if (unit === '°F') return (v - 32) * 5 / 9;
    return v - 273.15;
  }
  function _cFromTemp(c, unit) {
    if (unit === '°C') return c;
    if (unit === '°F') return c * 9 / 5 + 32;
    return c + 273.15;
  }

  function unitConvert() {
    const cat  = document.getElementById('uc-cat').value;
    // acepta coma decimal ("1,5"), que es como se escribe acá y lo que muestra el
    // teclado numérico del celu en español; antes con coma no convertía nada
    const raw  = document.getElementById('uc-val').value.trim().replace(/\s/g, '');
    const val  = /^-?\d*[.,]?\d+$|^-?\d+[.,]$/.test(raw) ? parseFloat(raw.replace(',', '.')) : NaN;
    const from = document.getElementById('uc-from').value;
    const to   = document.getElementById('uc-to').value;
    const out  = document.getElementById('uc-out');
    if (isNaN(val) || !from || !to) { out.value = ''; return; }
    const result = cat === 'temperatura'
      ? _cFromTemp(_tempToC(val, from), to)
      : val * UNIT_DATA[cat].units[from] / UNIT_DATA[cat].units[to];
    // con coma decimal, como se escribe acá (37,77778 y no 37.77778)
    // números muy chicos (1 mm en km = 0,000001) se redondeaban a 0: ahí se
    // muestran con cifras significativas en vez de 5 decimales fijos
    out.value = (result !== 0 && Math.abs(result) < 0.001)
      ? result.toLocaleString('es-AR', { maximumSignificantDigits: 6, useGrouping: false })
      : (Math.round(result * 100000) / 100000).toLocaleString('es-AR', { maximumFractionDigits: 5, useGrouping: false });
  }

  function unitSwap() {
    const fromSel = document.getElementById('uc-from'), toSel = document.getElementById('uc-to');
    const tmp = fromSel.value; fromSel.value = toSel.value; toSel.value = tmp;
    unitConvert();
  }

  // ── countdown / pomodoro timer ──
  let ctMs = 1500000, ctTotalMs = 1500000, ctInterval = null, ctRunning = false;

  function _ctUpdateDisplay() {
    const disp = document.getElementById('ct-display'); if (!disp) return;
    const totalSec = Math.ceil(ctMs / 1000);
    const m = Math.floor(totalSec / 60), s = totalSec % 60;
    disp.textContent = `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
    const bar = document.getElementById('ct-bar');
    if (bar) bar.style.width = (ctTotalMs ? Math.round((ctMs / ctTotalMs) * 100) : 0) + '%';
  }

  function _ctClearDoneState() {
    clearInterval(ctInterval); ctRunning = false;
    const btn = document.getElementById('ct-start'); if (btn) btn.textContent = 'Iniciar';
    document.getElementById('ct-display')?.classList.remove('timer-display--done');
  }

  function ctSetPreset(min) {
    _ctClearDoneState();
    ctTotalMs = min * 60000; ctMs = ctTotalMs;
    const customInput = document.getElementById('ct-custom'); if (customInput) customInput.value = '';
    _ctUpdateDisplay();
  }

  function ctSetCustom() {
    const min = parseFloat(document.getElementById('ct-custom').value);
    if (!min || min <= 0) return;
    _ctClearDoneState();
    ctTotalMs = Math.round(min * 60000); ctMs = ctTotalMs;
    _ctUpdateDisplay();
  }

  function ctToggle() {
    if (!ctTotalMs) return;
    const btn = document.getElementById('ct-start');
    if (!ctRunning) {
      if (ctMs <= 0) return;
      ctRunning = true;
      const start = Date.now(), startMs = ctMs;
      ctInterval = setInterval(() => {
        ctMs = Math.max(0, startMs - (Date.now() - start));
        _ctUpdateDisplay();
        if (ctMs <= 0) ctFinish();
      }, 200);
      btn.textContent = 'Pausar';
      Audio.click();
    } else {
      clearInterval(ctInterval); ctRunning = false;
      // pausado a mitad de camino: el botón retoma, no arranca de cero
      btn.textContent = 'Continuar';
      Audio.click();
    }
  }

  function ctReset() {
    _ctClearDoneState();
    ctMs = ctTotalMs;
    _ctUpdateDisplay();
  }

  function ctFinish() {
    clearInterval(ctInterval); ctRunning = false;
    const btn = document.getElementById('ct-start'); if (btn) btn.textContent = 'Iniciar';
    document.getElementById('ct-display')?.classList.add('timer-display--done');
    Audio.alarm();
    UI.showToast('⏰ ¡Tiempo cumplido!');
  }

  // ── color palette generator ──
  // ── pestañas de "Cronómetro y temporizador" ──
  function timerComboTab(which) {
    ['sw','ct'].forEach(k => {
      const tab = document.getElementById('tc-tab-' + k);
      const panel = document.getElementById('tc-panel-' + k);
      if (!tab || !panel) return;
      const on = k === which;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      panel.hidden = !on;
    });
  }

  // flechas izquierda/derecha entre pestañas (patrón de tablist accesible)
  function timerComboKey(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = document.getElementById('tc-tab-sw').getAttribute('aria-selected') === 'true' ? 'ct' : 'sw';
    timerComboTab(next);
    document.getElementById('tc-tab-' + next).focus();
  }

  function _hexToHsl(hex) {
    const h = hex.replace('#','');
    const r = parseInt(h.slice(0,2),16)/255, g = parseInt(h.slice(2,4),16)/255, b = parseInt(h.slice(4,6),16)/255;
    const max = Math.max(r,g,b), min = Math.min(r,g,b);
    let hh = 0, ss = 0; const ll = (max+min)/2;
    if (max !== min) {
      const d = max-min;
      ss = ll > .5 ? d/(2-max-min) : d/(max+min);
      hh = max===r ? (g-b)/d+(g<b?6:0) : max===g ? (b-r)/d+2 : (r-g)/d+4;
      hh *= 60;
    }
    return [hh, ss*100, ll*100];
  }

  function _hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
    const c = (1-Math.abs(2*l-1))*s, x = c*(1-Math.abs((h/60)%2-1)), m = l-c/2;
    let r=0, g=0, b=0;
    if (h<60){r=c;g=x;} else if (h<120){r=x;g=c;} else if (h<180){g=c;b=x;}
    else if (h<240){g=x;b=c;} else if (h<300){r=x;b=c;} else {r=c;b=x;}
    const to255 = v => Math.round((v+m)*255).toString(16).padStart(2,'0');
    return '#'+to255(r)+to255(g)+to255(b);
  }

  function paletteGenerate() {
    const scheme = document.getElementById('pal-scheme').value;
    let hex = document.getElementById('pal-input').value.trim();
    if (scheme !== 'random') {
      if (!/^#?[0-9a-f]{6}$/i.test(hex)) {
        UI.showToast('⚠️ Ingresá un HEX válido, ej: #ff6ef7');
        Audio.error();
        return;
      }
      if (!hex.startsWith('#')) hex = '#' + hex;
    }
    const lightness = [30, 45, 60, 75, 85];
    const swatches = [];
    if (scheme === 'random') {
      for (let i = 0; i < 5; i++) swatches.push(_hslToHex(Math.random()*360, 65, lightness[i]));
    } else {
      const [h, s] = _hexToHsl(hex);
      const sat = Math.max(s, 45);
      const hueOffsets = {
        complementario: [0, 0, 180, 180, 180],
        analogo:        [-30, -15, 0, 15, 30],
        triadico:       [0, 120, 120, 240, 240],
        monocromatico:  [0, 0, 0, 0, 0],
      }[scheme];
      hueOffsets.forEach((off, i) => swatches.push(_hslToHex(h + off, sat, lightness[i])));
    }
    const resultEl = document.getElementById('pal-result');
    resultEl.innerHTML = swatches.map(c => `
      <div class="pal-swatch" style="background:${c}" onclick="UI.copyText('${c}',this.querySelector('.pal-swatch__code'))">
        <span class="pal-swatch__code">${c}</span>
      </div>`).join('');
    resultEl.style.display = 'grid';
    Audio.success();
  }

  return {
    retryLast, timerSyncUI, resetToolState,
    previewImg, onQualityChange, compressImg, icApplyTarget,
    previewConvertFiles, convertImg,
    previewPdfFiles, imgToPdf,
    previewVideo, compressVid, vcUpdateEstimate, vcQualityChanged, vcApplyTarget,
    previewAudio, compressAudio, acSetLevel,
    pdfToText, cobaltDl, dlValidateUrl, dlToggleMode, dlPlatforms,
    liveQR, downloadQR, shareQR,
    liveColor, convertColor, pickScreenColor,
    convertCase, updateWC,
    aiSummarize, aiCorrect, aiTranslate, aiExpand,
    b64Action, b64SetMode, b64FileLoad, genHash, hashSetMode,
    timerToggle, timerLap, timerReset,
    genUUIDs, fetchIP,
    pmLoad, pmRemove, pmMerge, pmRenderList, pmDragStart, pmDrop,
    psLoad, psReset, psSetScope, psToggleSelect, psHighlightRange, psSplit,
    pcLoad, pcReset, pcCompress, pcSetLevel,
    pjLoad, pjReset, pjUpdateScaleLabel, pjUpdateQLLabel, pjConvert,
    puLoad, puReset, puUnlock,
    prLoad, prReset, prSetMode, prOnSlider, prSnapDeg, prSetDeg, prSetScope, prToggleSelect, prUpdatePreview, prRotate,
    pdLoad, pdReset, pdToggleSelect, pdDelete,
    poLoad, poSetScope, poToggleSelect, poOCR,
    _dropName,
    irLoad, irSetMode, irToggleCompress, irSyncAR, irPreset, irPreviewLive, irDownload,
    mrLoad, mrProcess,
    fvLoad, fvDownloadPng, fvDownloadIco, fvShare,
    bgLoad, bgAutoDetect, bgApply, bgDownload, bgSetMode, bgSetShape, bgSelClear, bgAutoDetectFigure,
    pwdGenerate,
    jsonFormat,
    textDiffRun, diffSetMode,
    regexRun,
    loremGenerate,
    slugifyLive,
    imgPaletteLoad, imgPaletteExtract,
    cropLoad, cropSetRatio, cropExport,
    rotLoad, rotStep, rotFlip, rotExport,
    pnLoad, pnExport,
    wmLoad, wmSetMode, wmDraw, wmExport,
    heicPreview, heicConvert,
    collageLoad, collageSetGrid, collageSetStyle, collageDraw, collageExport,
    collageAddSticker, collageStickerResize, collageRemoveSticker,
    ioLoad, ioOCR, ioSetScope,
    pcmpLoad, pcmpSetMode, pcmpRun,
    pcropLoad, pcropShowPage, pcropReset, pcropClear, pcropSetScope, pcropQuickMargin, pcropExport,
    predLoad, predShowPage, predReset, predClearPage, predExport,
    prepLoad, prepExport,
    pfsLoad, pfsShowPage, pfsReset, pfsAddText, pfsClearPage,
    pfsUpdateText, pfsUpdateFontSize, pfsUpdateSigSize, pfsRemoveElement,
    pfsOpenSigPad, pfsSigClear, pfsSigCancel, pfsSigUse, pfsExport, pfsFocusField, pfsSetField,
    unitCatChange, unitConvert, unitSwap,
    ctSetPreset, ctSetCustom, ctToggle, ctReset,
    timerComboTab, timerComboKey,
    paletteGenerate,
  };
})();

/* ═══════════════════════════════════════════════
   ADMIN MODULE
═══════════════════════════════════════════════ */
const Admin = (() => {
  let unlocked = false;
  let tab = 'tools';
  let extra  = JSON.parse(localStorage.getItem('tt-extra')  || '[]');
  let hidden = JSON.parse(localStorage.getItem('tt-hidden') || '[]');
  let passBuf = '';
  const PASS_LEN = 11;
  async function sha256(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  // ── secret password listener ──
  document.addEventListener('keydown', e => {
    if (['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)) return;
    passBuf = (passBuf + e.key).slice(-PASS_LEN);
    sha256(passBuf).then(hash => {
      if (hash === CONFIG.ADMIN_PASS_HASH) {
        if (!unlocked) {
          unlocked = true; Audio.unlock();
          UI.showToast(I18n.get().toast.unlocked);
          setTimeout(() => { renderPanel(); document.getElementById('admin-modal').classList.add('open'); }, 400);
        } else {
          renderPanel();
          document.getElementById('admin-modal').classList.add('open');
        }
        passBuf = '';
      }
    });
  });

  function isUnlocked() { return unlocked; }
  function getExtra()   { return extra; }
  function getHidden()  { return hidden; }
  function saveExtra()  { localStorage.setItem('tt-extra',  JSON.stringify(extra)); }
  function saveHidden() { localStorage.setItem('tt-hidden', JSON.stringify(hidden)); }

  function switchTab(t) {
    tab = t; Audio.click();
    ['tools','add'].forEach(x =>
      document.getElementById('atab-'+x).classList.toggle('active', x === t)
    );
    renderBody();
  }

  function renderPanel() {
    const s = I18n.get();
    document.getElementById('admin-title').textContent = s.adminTitle;
    document.getElementById('at-tl').textContent = s.atTools;
    document.getElementById('at-al').textContent = s.atAdd;
    renderBody();
  }

  function renderBody() {
    const s = I18n.get();
    const body = document.getElementById('admin-body');

    if (tab === 'tools') {
      // built-in tools management + extra tools
      const allBase = I18n.getTools();
      const baseHTML = allBase.map(t => {
        const isHidden = hidden.includes(t.id);
        return `<div class="tool-item" style="${isHidden ? 'opacity:.5' : ''}">
          <span style="font-size:1rem">${escHtml(t.icon)}</span>
          <span class="tool-item__name">${escHtml(t.name)} ${t.soon ? '<span style="font-size:.6rem;color:var(--accent2);font-family:var(--mono)">soon</span>' : ''}</span>
          <div style="display:flex;gap:.3rem">
            <button class="tool-item__btn" onclick="Admin.toggleHide('${t.id}')">
              ${isHidden ? s.showBtn : s.hideBtn}
            </button>
          </div>
        </div>`;
      }).join('');

      const extraHTML = extra.length
        ? extra.map((t, i) => `
          <div class="tool-item" id="ti-${i}">
            <span style="font-size:1rem">${escHtml(t.icon)}</span>
            <span class="tool-item__name">${escHtml(t.name)}</span>
            <div style="display:flex;gap:.3rem">
              <button class="tool-item__btn" onclick="Admin.moveUp(${i})" ${i===0?'disabled':''} style="${i===0?'opacity:.3':''}">${s.upBtn}</button>
              <button class="tool-item__btn" onclick="Admin.moveDown(${i})" ${i===extra.length-1?'disabled':''} style="${i===extra.length-1?'opacity:.3':''}">${s.downBtn}</button>
              <button class="tool-item__btn" onclick="Admin.startEdit(${i})">${s.editBtn}</button>
              <button class="tool-item__btn tool-item__btn--del" onclick="Admin.deleteTool(${i})">${s.deleteBtn}</button>
            </div>
          </div>
          <div id="edit-${i}" style="display:none"></div>`
        ).join('')
        : '';

      body.innerHTML =
        `<div class="btn-row" style="margin-bottom:.9rem">
          <button class="btn btn--sec" onclick="Admin.exportBackup()" style="font-size:.7rem;padding:.3rem .6rem">⬇️ Exportar backup</button>
          <button class="btn btn--sec" onclick="document.getElementById('admin-import-file').click()" style="font-size:.7rem;padding:.3rem .6rem">⬆️ Importar backup</button>
          <input type="file" id="admin-import-file" accept="application/json" style="display:none" onchange="Admin.importBackup(this.files[0]);this.value=''">
        </div>` +
        `<p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.5rem;text-transform:uppercase;letter-spacing:.5px">Herramientas base</p>` +
        baseHTML +
        (extra.length ? `<p style="font-size:.68rem;color:var(--fg3);font-family:var(--mono);margin:.8rem 0 .5rem;text-transform:uppercase;letter-spacing:.5px">Herramientas personalizadas</p>` + extraHTML : '') +
        (!extra.length ? `<p style="font-size:.78rem;color:var(--fg3);font-family:var(--mono);margin-top:.6rem">${s.listEmpty}</p>` : '');

    } else {
      // add new tool
      body.innerHTML =
        `<p style="font-size:.76rem;color:var(--fg3);font-family:var(--mono);margin-bottom:.9rem">Completá los campos. Si ponés una URL, se abre al clickear.</p>` +
        `<label for="a-name">${s.fields.name}</label><input type="text" id="a-name" placeholder="${s.ph.name}">` +
        `<label for="a-desc">${s.fields.desc}</label><input type="text" id="a-desc" placeholder="${s.ph.desc}">` +
        `<label for="a-icon">${s.fields.icon}</label><input type="text" id="a-icon" placeholder="${s.ph.icon}" style="width:65px">` +
        `<label for="a-cat">${s.fields.cat}</label><select id="a-cat">${Object.entries(s.cats).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')}</select>` +
        `<label for="a-url">${s.fields.url}</label><input type="text" id="a-url" placeholder="${s.ph.url}">` +
        `<div class="btn-row"><button class="btn" onclick="Admin.addTool()">${s.addBtn}</button></div>`;
    }
  }

  function exportBackup() {
    const data = { extra, hidden, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tarotools-backup.json';
    a.click();
    UI.showToast('✦ backup descargado');
    Audio.success();
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.extra) || !Array.isArray(data.hidden)) throw new Error('formato inválido');
        extra = data.extra;
        hidden = data.hidden;
        saveExtra(); saveHidden();
        Tools.renderGrid(); renderBody();
        UI.showToast('✦ backup importado');
        Audio.success();
      } catch(e) {
        UI.showToast('⚠️ Archivo de backup inválido');
        Audio.error();
      }
    };
    reader.readAsText(file);
  }

  function toggleHide(id) {
    const idx = hidden.indexOf(id);
    if (idx === -1) {
      hidden.push(id);
      UI.showToast(I18n.get().toast.hidden);
    } else {
      hidden.splice(idx, 1);
      UI.showToast(I18n.get().toast.shown);
    }
    saveHidden(); Tools.renderGrid(); renderBody(); Audio.click();
  }

  function moveUp(i) {
    if (i === 0) return;
    [extra[i-1], extra[i]] = [extra[i], extra[i-1]];
    saveExtra(); Tools.renderGrid(); renderBody(); Audio.click();
  }

  function moveDown(i) {
    if (i === extra.length - 1) return;
    [extra[i], extra[i+1]] = [extra[i+1], extra[i]];
    saveExtra(); Tools.renderGrid(); renderBody(); Audio.click();
  }

  function startEdit(i) {
    const t = extra[i], s = I18n.get();
    const div = document.getElementById('edit-'+i);
    if (div.style.display !== 'none') { div.style.display = 'none'; return; }
    div.style.display = 'block';
    div.innerHTML =
      `<div class="edit-form">` +
      `<label for="ei-n-${i}">${s.fields.name}</label><input type="text" id="ei-n-${i}" value="${escHtml(t.name)}">` +
      `<label for="ei-d-${i}">${s.fields.desc}</label><input type="text" id="ei-d-${i}" value="${escHtml(t.desc)}">` +
      `<label for="ei-i-${i}">${s.fields.icon}</label><input type="text" id="ei-i-${i}" value="${escHtml(t.icon)}" style="width:65px">` +
      `<label for="ei-c-${i}">${s.fields.cat}</label><select id="ei-c-${i}">${Object.entries(s.cats).map(([v,n])=>`<option value="${escHtml(v)}"${t.cat===v?' selected':''}>${escHtml(n)}</option>`).join('')}</select>` +
      `<label for="ei-u-${i}">${s.fields.url}</label><input type="text" id="ei-u-${i}" value="${escHtml(t.url||'')}">` +
      `<div class="btn-row"><button class="btn" onclick="Admin.saveEdit(${i})">${s.saveBtn}</button></div></div>`;
  }

  function saveEdit(i) {
    extra[i] = { ...extra[i],
      name: document.getElementById('ei-n-'+i).value.trim() || extra[i].name,
      desc: document.getElementById('ei-d-'+i).value.trim() || extra[i].desc,
      icon: document.getElementById('ei-i-'+i).value.trim() || extra[i].icon,
      cat:  document.getElementById('ei-c-'+i).value,
      url:  document.getElementById('ei-u-'+i).value.trim(),
    };
    saveExtra(); Tools.renderGrid(); renderBody();
    UI.showToast(I18n.get().toast.saved); Audio.success();
  }

  function deleteTool(i) {
    extra.splice(i, 1); saveExtra(); Tools.renderGrid(); renderBody();
    UI.showToast(I18n.get().toast.deleted); Audio.delete();
  }

  function addTool() {
    const name = document.getElementById('a-name').value.trim();
    const desc = document.getElementById('a-desc').value.trim();
    if (!name || !desc) return;
    const icon = document.getElementById('a-icon').value.trim() || '🔧';
    const cat  = document.getElementById('a-cat').value;
    const url  = document.getElementById('a-url').value.trim();
    extra.push({ id: 'c_' + Date.now(), name, desc, icon, cat, type: url ? 'external-link' : 'custom', url });
    saveExtra(); Tools.renderGrid();
    UI.showToast(I18n.get().toast.added); Audio.success();
    ['a-name','a-desc','a-icon','a-url'].forEach(id => document.getElementById(id).value = '');
  }

  return {
    isUnlocked, getExtra, getHidden,
    switchTab, renderPanel, renderBody,
    toggleHide, moveUp, moveDown,
    startEdit, saveEdit, deleteTool, addTool,
    exportBackup, importBackup,
  };
})();

/* ═══════════════════════════════════════════════
   INIT
═══════════════════════════════════════════════ */
I18n.set('es');

// año del footer siempre al día, en vez de quedar hardcodeado
const _footerYear = document.getElementById('footer-year');
if (_footerYear) _footerYear.textContent = new Date().getFullYear();

/* ── PWA: cachea lo estático para que ande offline después de la primera visita ──
   (no aplica dentro de la extensión: ahí el origen es chrome-extension:// y los archivos
   ya están empaquetados localmente, no hace falta un service worker para eso) ── */
if ('serviceWorker' in navigator && !IS_EXTENSION) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

/* ── drag over highlight ── */
document.addEventListener('dragover', e => {
  e.preventDefault();
  const drop = e.target.closest('.file-drop');
  if (drop) drop.classList.add('drag-over');
});
document.addEventListener('dragleave', e => {
  const drop = e.target.closest('.file-drop');
  if (drop && !drop.contains(e.relatedTarget)) drop.classList.remove('drag-over');
});
document.addEventListener('drop', e => {
  document.querySelectorAll('.file-drop').forEach(d => d.classList.remove('drag-over'));
});

/* ── deep link ──
   Dos formas de llegar directo a una herramienta: por hash (#id, el link que
   siempre existió, válido para cualquier herramienta) o por ruta propia
   (/slug, solo las 10 del objetivo SEO de PRINCIPIOS.md — ver _redirects). */
(function initDeepLink() {
  function openFromPath() {
    if (IS_EXTENSION) return false; // la extensión no usa rutas, solo hash
    const slug = location.pathname.replace(/^\/+/, '').trim();
    return slug ? Tools.openToolBySlug(slug) : false;
  }
  function openFromHash() {
    const hash = location.hash.replace('#', '').trim();
    if (!hash) return;
    const [id, query] = hash.split('?');
    const tool = Tools.allTools().find(t => t.id === id);
    if (tool && !tool.soon) Tools.openTool(tool, new URLSearchParams(query || ''));
    else if (!tool) Tools.openToolById(id); // herramienta retirada: abre la que la reemplaza o vuelve a la portada
  }
  function openFromUrl() { if (!openFromPath()) openFromHash(); }
  window.addEventListener('DOMContentLoaded', () => setTimeout(openFromUrl, 100));
  window.addEventListener('hashchange', openFromHash);
  window.addEventListener('popstate', openFromUrl);
})();

/* ═══════════════════════════════════════════════
   VISITAS — contador real y compartido (netlify/functions/visits.js),
   con la última cifra conocida cacheada en localStorage para no mostrar
   la pantalla vacía mientras responde el servidor (o si no hay servidor,
   como al abrir el sitio como archivo local).

   Cuenta como máximo una visita por día por navegador: sin esto, cada F5
   sumaba una visita nueva y el número no decía nada real. No usa cookies
   ni cuenta (sigue siendo anónimo): solo guarda en localStorage la fecha
   del último día ya contado, y si hoy ya se contó, pide el total con GET
   en vez de incrementarlo con POST.
═══════════════════════════════════════════════ */
(() => {
  const el = document.getElementById('visit-counter');
  if (!el) return;
  const CACHE_KEY = 'tt_visits_cache';
  const LAST_DAY_KEY = 'tt_visits_last_day';

  function render(total) {
    el.innerHTML = String(total).padStart(6, '0').split('').map(d => `<span>${d}</span>`).join('');
  }

  const cached = parseInt(localStorage.getItem(CACHE_KEY) || '', 10);
  if (!isNaN(cached)) render(cached);

  const today = new Date().toISOString().slice(0, 10);
  const alreadyCountedToday = localStorage.getItem(LAST_DAY_KEY) === today;

  fetch(CONFIG.VISITS_API, { method: alreadyCountedToday ? 'GET' : 'POST' })
    .then(r => r.ok ? r.json() : Promise.reject(r))
    .then(data => {
      if (typeof data.total !== 'number') return;
      render(data.total);
      try {
        localStorage.setItem(CACHE_KEY, String(data.total));
        if (!alreadyCountedToday) localStorage.setItem(LAST_DAY_KEY, today);
      } catch (e) {}
    })
    .catch(() => { if (isNaN(cached)) el.textContent = '------'; });
})();

/* ═══════════════════════════════════════════════
   SUGERENCIAS
═══════════════════════════════════════════════ */
const Suggest = (() => {
  const SUGGEST_TO = 'diazlautarro@gmail.com';

  function open() {
    UI.openModal('sug-modal');
    setTimeout(() => { const t = document.getElementById('sug-text'); if (t) t.focus(); }, 60);
  }
  function _text() {
    const t = (document.getElementById('sug-text').value || '').trim();
    if (!t) { UI.showToast('escribí algo primero'); return null; }
    const c = (document.getElementById('sug-contact').value || '').trim();
    return t + (c ? '\n\ncontacto: ' + c : '');
  }
  function mail() {
    const body = _text(); if (!body) return;
    window.location.href = 'mailto:' + SUGGEST_TO +
      '?subject=' + encodeURIComponent("Sugerencia para Taro's Tools") +
      '&body=' + encodeURIComponent(body);
  }
  function copy() {
    const body = _text(); if (!body) return;
    UI.copyText(body);
  }
  return { open, mail, copy };
})();

/* ═══════════════════════════════════════════════
   LIBRO DE VISITAS — real y compartido (netlify/functions/guestbook.js).
   Las firmas las ve cualquiera que entre al sitio, no solo quien firmó.
═══════════════════════════════════════════════ */
const Guestbook = (() => {
  function wrapEl() { return document.getElementById('gb-list'); }

  function clear() {
    const w = wrapEl();
    if (w) w.innerHTML = '';
    return w;
  }

  function renderMessage(msg) {
    const w = clear();
    if (!w) return;
    const p = document.createElement('p');
    p.className = 'gb__empty';
    p.textContent = msg;
    w.appendChild(p);
  }

  function renderSkeleton() {
    const w = clear();
    if (!w) return;
    const skel = document.createElement('div');
    skel.className = 'gb__skel';
    skel.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      const row = document.createElement('div');
      const meta = document.createElement('div');
      meta.className = 'gb__skel-line gb__skel-line--meta';
      const msg = document.createElement('div');
      msg.className = 'gb__skel-line gb__skel-line--msg';
      msg.style.marginTop = '.25rem';
      row.appendChild(meta);
      row.appendChild(msg);
      skel.appendChild(row);
    }
    w.appendChild(skel);
  }

  function renderError() {
    const w = clear();
    if (!w) return;
    const box = document.createElement('div');
    box.className = 'gb__error';
    const p = document.createElement('p');
    p.className = 'gb__empty';
    p.textContent = 'no se pudo cargar el libro de visitas';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'gb__retry';
    retry.textContent = 'reintentar';
    retry.addEventListener('click', load);
    box.appendChild(p);
    box.appendChild(retry);
    w.appendChild(box);
  }

  function renderEntries(entries) {
    const w = clear();
    if (!w) return;
    if (!entries.length) { renderMessage('nadie firmó todavía — sé el primero'); return; }
    const frag = document.createDocumentFragment();
    entries.forEach(entry => {
      const p = document.createElement('p');
      p.className = 'gb__entry';
      const meta = document.createElement('span');
      meta.className = 'gb__meta';
      meta.textContent = entry.date;
      const who = document.createElement('span');
      who.className = 'gb__who';
      who.textContent = entry.who;
      p.appendChild(meta);
      p.appendChild(document.createTextNode(' '));
      p.appendChild(who);
      p.appendChild(document.createElement('br'));
      p.appendChild(document.createTextNode('> ' + entry.msg));
      frag.appendChild(p);
    });
    w.appendChild(frag);
  }

  function load() {
    renderSkeleton();
    fetch(CONFIG.GUESTBOOK_API)
      .then(r => r.ok ? r.json() : Promise.reject(r))
      .then(data => renderEntries(data.entries || []))
      .catch(renderError);
  }

  function sign() {
    const msg = (prompt('Firmá el libro de visitas:') || '').trim();
    if (!msg) return;
    const who = (prompt('¿Tu nombre?') || 'anon').trim().slice(0, 30) || 'anon';

    fetch(CONFIG.GUESTBOOK_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ who, msg }),
    })
      .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!ok) { UI.showToast(data.error || 'no se pudo firmar'); Audio.error(); return; }
        renderEntries(data.entries || []);
        Audio.success();
        if (typeof Missions !== 'undefined') Missions.complete('gb');
      })
      .catch(() => { UI.showToast('no se pudo firmar — revisá tu conexión'); Audio.error(); });
  }

  load();
  return { sign };
})();

/* ═══════════════════════════════════════════════
   NOW PLAYING — reproductor real (no decorativo), con playlist de
   varias pistas 8-bit. Al terminar una, pasa sola a la siguiente.
   Se acuerda de la última pista elegida (localStorage) entre visitas.
═══════════════════════════════════════════════ */
const NowPlaying = (() => {
  const TRACKS = [
    { title: 'Game 8-Bit On',                artist: 'Moodmode',            src: 'audio/moodmode-game-8-bit-on.mp3' },
    { title: 'Palabras perdidas en 8 bits',  artist: 'pabloherrera01',      src: 'audio/pabloherrera01-palabras-perdidas-en-8-bits.mp3' },
    { title: 'I Love My 8-Bit Game Console', artist: 'DJArtMusic',          src: 'audio/djartmusic-i-love-my-8-bit-game-console.mp3' },
    { title: 'The Return of the 8-Bit Era',  artist: 'DJArtMusic',          src: 'audio/djartmusic-the-return-of-the-8-bit-era.mp3' },
    { title: 'Game 8-Bit',                   artist: 'inono777',            src: 'audio/inono777-game-8-bit.mp3' },
    { title: 'Flat 8-Bit Gaming Music',      artist: 'SoundUniverseStudio', src: 'audio/sounduniversestudio-flat-8-bit-gaming-music-instrumental.mp3' },
    { title: 'Best Game Console',            artist: 'DJArtMusic',          src: 'audio/djartmusic-best-game-console.mp3' },
    { title: 'The World of 8-Bit Games',     artist: 'DJArtMusic',          src: 'audio/djartmusic-the-world-of-8-bit-games.mp3' },
    { title: 'Cosmos',                       artist: 'Lesiakower',          src: 'audio/lesiakower-cosmos.mp3' },
    { title: 'Retro Arcade Game Music',      artist: 'ArpMedia',            src: 'audio/arpmedia-retro-arcade-game-music.mp3' },
  ];
  const KEY_IDX = 'tt_np_track';
  const KEY_VOL = 'tt_np_vol';
  const KEY_MUTED = 'tt_np_muted';

  const wrap = document.getElementById('np');
  const audio = document.getElementById('np-audio');
  const disc = document.getElementById('np-disc');
  const titleEl = document.getElementById('np-title');
  const subEl = document.getElementById('np-sub');
  const barFill = document.getElementById('np-bar-fill');
  const timeEl = document.getElementById('np-time');
  const idxEl = document.getElementById('np-idx');
  const volSlider = document.getElementById('np-vol');
  const muteBtn = document.getElementById('np-mute');

  let idx = 0;
  try { idx = parseInt(localStorage.getItem(KEY_IDX), 10) || 0; } catch (e) {}
  if (!(idx >= 0 && idx < TRACKS.length)) idx = 0;

  // arranca a mitad de volumen para no tapar los sonidos de la página (Audio module)
  let volume = 0.5;
  try { const v = parseFloat(localStorage.getItem(KEY_VOL)); if (v >= 0 && v <= 1) volume = v; } catch (e) {}
  let muted = false;
  try { muted = localStorage.getItem(KEY_MUTED) === '1'; } catch (e) {}

  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateTime() {
    const dur = audio.duration || 0;
    barFill.style.width = (dur ? audio.currentTime / dur * 100 : 0) + '%';
    timeEl.textContent = fmt(audio.currentTime) + ' / ' + fmt(dur);
  }

  function loadTrack(i, autoplay) {
    idx = (i + TRACKS.length) % TRACKS.length;
    try { localStorage.setItem(KEY_IDX, idx); } catch (e) {}
    const t = TRACKS[idx];
    titleEl.textContent = t.title;
    subEl.textContent = t.artist;
    if (idxEl) idxEl.textContent = `${idx + 1}/${TRACKS.length}`;
    audio.src = SITE_BASE + '/' + t.src;
    if (autoplay) audio.play().catch(() => {});
  }

  function applyVolume() {
    audio.volume = muted ? 0 : volume;
    if (muteBtn) muteBtn.textContent = muted || volume === 0 ? '×' : volume < 0.5 ? '♪' : '♫';
    if (volSlider) volSlider.value = Math.round(volume * 100);
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, v / 100));
    if (volume > 0) muted = false; // subir el volumen desde 0 desmutea, como en cualquier reproductor
    try { localStorage.setItem(KEY_VOL, volume); localStorage.setItem(KEY_MUTED, muted ? '1' : '0'); } catch (e) {}
    applyVolume();
  }

  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem(KEY_MUTED, muted ? '1' : '0'); } catch (e) {}
    applyVolume();
    Audio.click();
  }

  function toggle() {
    if (!TRACKS.length) { UI.showToast('todavía no hay pistas configuradas'); return; }
    if (!audio.src) loadTrack(idx, false);
    if (audio.paused) audio.play().catch(() => UI.showToast('no se pudo reproducir el audio'));
    else audio.pause();
  }

  function next() { loadTrack(idx + 1, !audio.paused); Audio.blip(); }
  function prev() { loadTrack(idx - 1, !audio.paused); Audio.blip(); }

  function init() {
    if (!wrap || !audio) return;
    if (!TRACKS.length) {
      titleEl.textContent = 'sin pista cargada';
      subEl.textContent = 'configurala en TRACKS (app.js)';
      disc.setAttribute('aria-label', 'Sin pista configurada');
      return;
    }
    loadTrack(idx, false);
    applyVolume();
    disc.setAttribute('aria-label', 'Reproducir / pausar');
    audio.addEventListener('play', () => wrap.classList.add('np--playing'));
    audio.addEventListener('pause', () => wrap.classList.remove('np--playing'));
    audio.addEventListener('ended', () => loadTrack(idx + 1, true));
    audio.addEventListener('timeupdate', updateTime);
    audio.addEventListener('loadedmetadata', updateTime);
  }

  init();
  return { toggle, next, prev, setVolume, toggleMute };
})();

/* ═══════════════════════════════════════════════
   EASTER EGGS — clickeá cosas random por el sitio.
   Nada de esto es necesario para usar ninguna herramienta, es solo
   para quien anda explorando. Todo con sonidos sintetizados (Audio
   module) y partículas de texto, sin assets externos.
═══════════════════════════════════════════════ */
const Easter = (() => {
  const TARITO_FACES = ['lentes', 'sonrie', 'mira-izq', 'mira-der', 'sorprendido', 'enojado', 'durmiendo', 'compu'];
  const SPARK_EMOJI = ['✦', '★', '✶', '✧', '·'];
  const CONFETTI_EMOJI = ['✦', '★', '✧', '♥', '♪'];
  const ACCENTS = ['var(--accent)', 'var(--accent2)', 'var(--accent3)'];

  function spawnParticles(x, y, emojis, count, spread) {
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'egg-particle';
      el.textContent = emojis[Math.floor(Math.random() * emojis.length)];
      const angle = Math.random() * Math.PI * 2;
      const dist = spread * (.5 + Math.random());
      el.style.setProperty('--dx', (Math.cos(angle) * dist).toFixed(1) + 'px');
      el.style.setProperty('--dy', (Math.sin(angle) * dist).toFixed(1) + 'px');
      el.style.setProperty('--rot', (Math.random() * 360 - 180).toFixed(0) + 'deg');
      el.style.setProperty('--dur', (.6 + Math.random() * .5).toFixed(2) + 's');
      el.style.left = x + 'px';
      el.style.top = y + 'px';
      el.style.color = ACCENTS[i % ACCENTS.length];
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 1300);
    }
  }

  function bounce(el) {
    el.classList.remove('egg-bounce');
    void el.offsetWidth; // reinicia la animación si se clickea rápido varias veces
    el.classList.add('egg-bounce');
  }

  /* ── estrellitas decorativas: sparkle al click, bonus por juntar las 4 ── */
  const starsHit = new Set();
  function onStarClick(e, star) {
    if (e.shiftKey) {
      spawnParticles(e.clientX, e.clientY, ['♦','♥','♣','♠'], 10, 65);
      Audio.tada();
      return;
    }
    spawnParticles(e.clientX, e.clientY, SPARK_EMOJI, 8, 50);
    Audio.sparkle();
    starsHit.add(star);
    const total = document.querySelectorAll('.star').length;
    if (starsHit.size === total) {
      setTimeout(() => {
        UI.showToast('✦ encontraste todas las estrellitas');
        Audio.tada();
        spawnParticles(window.innerWidth / 2, window.innerHeight / 3, CONFETTI_EMOJI, 24, 140);
      }, 250);
    }
  }

  /* ── Tarito (la mascota, abajo de la columna de extras): le cambia la cara ── */
  let faceIdx = 0, faceClicks = 0;
  function onFaceClick(btn) {
    faceIdx = (faceIdx + 1) % TARITO_FACES.length;
    const img = btn.querySelector('.tarito__img');
    if (img) img.src = '/brand/tarito/' + TARITO_FACES[faceIdx] + '.svg';
    bounce(btn.querySelector('.tarito__img') || btn);
    Audio.blip();
    faceClicks++;
    if (faceClicks === 8) UI.showToast('¿por qué me seguís clickeando?');
    if (faceClicks === 20) {
      UI.showToast('✦ ok, encontraste la verdadera forma de Tarito');
      Audio.tada();
      spawnParticles(window.innerWidth / 2, window.innerHeight / 2, CONFETTI_EMOJI, 20, 130);
    }
  }

  /* ── logo: 5 clicks rápidos activan modo glitch ── */
  let logoClicks = 0, logoTimer = null, glitching = false;
  function onLogoClick() {
    logoClicks++;
    clearTimeout(logoTimer);
    logoTimer = setTimeout(() => { logoClicks = 0; }, 700);
    if (logoClicks >= 5 && !glitching) {
      logoClicks = 0;
      glitching = true;
      document.body.classList.add('egg-glitching');
      Audio.glitch();
      UI.showToast('✦ modo glitch');
      setTimeout(() => { document.body.classList.remove('egg-glitching'); glitching = false; }, 900);
    }
  }

  /* ── contador de visitas: tragamonedas — puramente visual, no vuelve
     a pegarle a la función de visitas ni cambia el total real ── */
  let spinning = false;
  function onCounterClick(counterEl) {
    if (spinning) return;
    const spans = [...counterEl.querySelectorAll('span')];
    if (!spans.length) return;
    spinning = true;
    counterEl.classList.add('egg-spin');
    Audio.slot();
    const original = spans.map(s => s.textContent);
    let ticks = 0;
    const iv = setInterval(() => {
      spans.forEach(s => { s.textContent = String(Math.floor(Math.random() * 10)); });
      ticks++;
      if (ticks >= 12) {
        clearInterval(iv);
        spans.forEach((s, i) => { s.textContent = original[i]; });
        counterEl.classList.remove('egg-spin');
        bounce(counterEl);
        spinning = false;
      }
    }, 70);
  }

  /* ── footer: confeti ── */
  function onFooterClick(e) {
    spawnParticles(e.clientX, e.clientY, CONFETTI_EMOJI, 16, 110);
    Audio.tada();
  }

  document.addEventListener('dblclick', e => {
    if (e.target.closest('footer')) { UI.showToast('no somos tan misteriosos'); Audio.blip(); }
  });

  /* mucho Tab seguido: nod a la navegación por teclado ── */
  let tabPresses = 0, tabTimer = null;
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    tabPresses++;
    clearTimeout(tabTimer);
    tabTimer = setTimeout(() => { tabPresses = 0; }, 1500);
    if (tabPresses === 10) { tabPresses = 0; UI.showToast('🧭 navegando con teclado, como debe ser'); }
  });

  /* ── marquee: triple click = modo arcoiris unos segundos ── */
  let rainbowActive = false;
  function rainbowMode() {
    if (rainbowActive) return;
    rainbowActive = true;
    const root = document.documentElement;
    const origAccent = getComputedStyle(root).getPropertyValue('--accent').trim();
    const origAccent2 = getComputedStyle(root).getPropertyValue('--accent2').trim();
    UI.showToast('🌈 modo arcoiris');
    Audio.tada();
    const start = performance.now(), DURATION = 4000;
    function frame(now) {
      const t = now - start;
      if (t >= DURATION) {
        root.style.setProperty('--accent', origAccent);
        root.style.setProperty('--accent2', origAccent2);
        rainbowActive = false;
        return;
      }
      const hue = (t / 12) % 360;
      root.style.setProperty('--accent', `hsl(${hue.toFixed(0)},85%,65%)`);
      root.style.setProperty('--accent2', `hsl(${((hue + 120) % 360).toFixed(0)},85%,65%)`);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
  let marqueeClicks = 0, marqueeTimer = null;
  function onMarqueeClick() {
    marqueeClicks++;
    clearTimeout(marqueeTimer);
    marqueeTimer = setTimeout(() => { marqueeClicks = 0; }, 600);
    if (marqueeClicks >= 3) { marqueeClicks = 0; rainbowMode(); }
  }

  /* ── firma secreta: escribir "taro" en cualquier lado ── */
  function onTaroSignature() {
    UI.showToast('✦ ese soy yo — gracias por explorar');
    Audio.tada();
    spawnParticles(window.innerWidth / 2, window.innerHeight / 2, CONFETTI_EMOJI, 30, 160);
    const logo = document.querySelector('.logo');
    if (logo) bounce(logo);
  }

  /* lluvia de emojis cayendo desde arriba (distinto del estallido radial de spawnParticles) */
  function spawnRain(emojis, count) {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        const el = document.createElement('span');
        el.className = 'egg-particle';
        el.textContent = emojis[Math.floor(Math.random() * emojis.length)];
        el.style.left = (Math.random() * window.innerWidth) + 'px';
        el.style.top = '-24px';
        el.style.setProperty('--dx', '0px');
        el.style.setProperty('--dy', (window.innerHeight + 60) + 'px');
        el.style.setProperty('--rot', (Math.random() * 180 - 90).toFixed(0) + 'deg');
        el.style.setProperty('--dur', (1.1 + Math.random() * .7).toFixed(2) + 's');
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 2200);
      }, i * 55);
    }
  }

  /* lluvia digital estilo Matrix por unos segundos */
  function matrixRain() {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;inset:0;z-index:600;pointer-events:none;';
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const cols = Math.floor(canvas.width / 14);
    const drops = new Array(cols).fill(0);
    const chars = 'アイウエオカキクケコ0123456789TAROSTOOLS';
    const start = performance.now(), DURATION = 3000;
    function draw() {
      ctx.fillStyle = 'rgba(12,13,20,.08)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#7fbf8f';
      ctx.font = '14px monospace';
      drops.forEach((y, i) => {
        ctx.fillText(chars[Math.floor(Math.random() * chars.length)], i * 14, y * 14);
        if (y * 14 > canvas.height && Math.random() > .975) drops[i] = 0;
        drops[i]++;
      });
      if (performance.now() - start < DURATION) requestAnimationFrame(draw);
      else canvas.remove();
    }
    requestAnimationFrame(draw);
  }

  document.addEventListener('click', e => {
    const star = e.target.closest('.star');
    if (star) return onStarClick(e, star);
    const face = e.target.closest('.tarito');
    if (face) return onFaceClick(face);
    if (e.target.closest('.logo')) return onLogoClick();
    const counter = e.target.closest('#visit-counter');
    if (counter) return onCounterClick(counter);
    if (e.target.closest('.marquee-bar')) return onMarqueeClick();
    if (e.target.closest('footer')) return onFooterClick(e);
    const tab = e.target.closest('.tab');
    if (tab) return onTabClick(tab);
    if (e.target.closest('.dl-link')) return onDlLinkClick();
    if (e.target.closest('.mi-bar')) return onMissionsBarClick();
  });

  /* click derecho en una estrellita: reemplaza el menú contextual por un chiste
     (el long-press de más abajo hace lo mismo en celular, vía starJoke()) */
  document.addEventListener('contextmenu', e => {
    if (!e.target.closest('.star')) return;
    e.preventDefault();
    starJoke();
  });

  /* click del medio (rueda) en cualquier lado: mini confeti, rarísimo de encontrar */
  document.addEventListener('auxclick', e => {
    if (e.button !== 1) return;
    spawnParticles(e.clientX, e.clientY, CONFETTI_EMOJI, 10, 80);
    Audio.sparkle();
  });

  /* alt+click en cualquier lado: efecto "encendido de CRT" un momento */
  document.addEventListener('click', e => {
    if (!e.altKey) return;
    document.body.classList.remove('egg-crt');
    void document.body.offsetWidth;
    document.body.classList.add('egg-crt');
    Audio.glitch();
  });

  /* triple click sobre la misma pestaña de categoría: cuenta cuántas hay */
  let tabClickCat = null, tabClicks = 0, tabClickTimer = null;
  function onTabClick(tab) {
    const cat = tab.textContent;
    if (cat === tabClickCat) tabClicks++; else { tabClickCat = cat; tabClicks = 1; }
    clearTimeout(tabClickTimer);
    tabClickTimer = setTimeout(() => { tabClicks = 0; tabClickCat = null; }, 700);
    if (tabClicks >= 3) {
      tabClicks = 0;
      bounce(tab);
      const count = document.querySelectorAll('#tools-container .card').length;
      UI.showToast(`📁 ${count} herramientas acá`);
      Audio.blip();
    }
  }

  /* descargas acumuladas en toda la sesión del navegador: bonus a las 10 */
  function onDlLinkClick() {
    let n = parseInt(localStorage.getItem('tt_egg_dl') || '0', 10) + 1;
    try { localStorage.setItem('tt_egg_dl', String(n)); } catch (e) {}
    if (n === 10) {
      UI.showToast('📦 coleccionista: 10 descargas');
      Audio.unlock();
      spawnParticles(window.innerWidth / 2, window.innerHeight / 2, CONFETTI_EMOJI, 20, 130);
    }
  }

  /* click en la barra de progreso de misiones: dice el % exacto */
  function onMissionsBarClick() {
    const txt = document.getElementById('mi-count');
    if (txt) UI.showToast('📊 misiones: ' + txt.textContent);
  }

  /* Escape mashing sin ningún modal abierto: solo un chiste, no hace nada más */
  let escMashes = 0, escMashTimer = null;
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.querySelector('.modal-bg.open')) return;
    escMashes++;
    clearTimeout(escMashTimer);
    escMashTimer = setTimeout(() => { escMashes = 0; }, 800);
    if (escMashes >= 5) { escMashes = 0; UI.showToast('😤 tranquilo'); Audio.blip(); }
  });

  /* código Konami (detectado en missions.js) — acá le sumamos el efecto visual */
  document.addEventListener('taro:konami', () => {
    document.body.classList.add('egg-glitching');
    Audio.tada();
    spawnParticles(window.innerWidth / 2, 40, CONFETTI_EMOJI, 40, 220);
    setTimeout(() => document.body.classList.remove('egg-glitching'), 900);
  });

  /* ── frases secretas escritas con el teclado (fuera de inputs) ── */
  const PHRASES = {
    snake: () => typeof SnakeGame !== 'undefined' && SnakeGame.open(),
    taro: onTaroSignature,
    matrix: () => { UI.showToast('🐇 seguí al conejo blanco'); Audio.glitch(); matrixRain(); },
    party: () => {
      UI.showToast('🎉 party mode');
      Audio.tada();
      for (let i = 0; i < 5; i++) {
        setTimeout(() => spawnParticles(
          Math.random() * window.innerWidth, Math.random() * window.innerHeight * 0.4,
          CONFETTI_EMOJI, 20, 150
        ), i * 150);
      }
    },
    pizza: () => { UI.showToast('🍕 pizza time'); spawnRain(['🍕'], 20); },
    amor: () => { UI.showToast('♥ para vos también'); spawnRain(['♥','💜','💗'], 18); Audio.tada(); },
    love: () => { UI.showToast('♥ para vos también'); spawnRain(['♥','💜','💗'], 18); Audio.tada(); },
    help: () => UI.showToast('psst — probá "taro", "snake", "party", o el código Konami'),
    wasd: () => UI.showToast('¿buscás el juego? escribí "snake" 🐍'),
    gg: () => { UI.showToast('gg ✦'); Audio.blip(); },
    dialup: () => { UI.showToast('📞 conectando a internet...'); Audio.dialup(); },
    geocities: () => { UI.showToast('🌐 esto hubiera tenido un contador y un guestbook.midi en 1999'); spawnRain(['🌐','✦'], 14); },
    admin: () => UI.showToast('🕵️ lindo intento'),
    konami: () => UI.showToast('↑ ↑ ↓ ↓ ← → ← → b a — ahora probalo de verdad'),
    mute: () => { const m = Audio.toggleMute(); UI.showToast(m ? '🔇 sonidos apagados' : '🔊 sonidos prendidos'); },
    silencio: () => { const m = Audio.toggleMute(); UI.showToast(m ? '🔇 sonidos apagados' : '🔊 sonidos prendidos'); },
    cafecito: () => { UI.showToast('☕ mirá esto'); UI.openModal('don-modal'); },
    coffee: () => { UI.showToast('☕ mirá esto'); UI.openModal('don-modal'); },
    please: () => UI.showToast('con gusto ✦'),
    porfavor: () => UI.showToast('con gusto ✦'),
    gracias: () => { UI.showToast('de nada ✦'); spawnParticles(window.innerWidth/2, window.innerHeight/2, ['✦'], 6, 60); },
    thanks: () => { UI.showToast('de nada ✦'); spawnParticles(window.innerWidth/2, window.innerHeight/2, ['✦'], 6, 60); },
    hola: () => { UI.showToast('¡hola! 👋'); spawnParticles(window.innerWidth/2, window.innerHeight/2, ['👋'], 4, 50); },
    hello: () => { UI.showToast('¡hola! 👋'); spawnParticles(window.innerWidth/2, window.innerHeight/2, ['👋'], 4, 50); },
    sudo: () => UI.showToast('🔒 permission denied (nice try)'),
    root: () => UI.showToast('🔒 permission denied (nice try)'),
    bug: () => UI.showToast('🐛 no es un bug, es una feature'),
    vim: () => UI.showToast(':wq — ah, resolviste salir. bien ahí'),
    exit: () => UI.showToast('esto no es vim, pero probá igual: Esc'),
    quit: () => UI.showToast('esto no es vim, pero probá igual: Esc'),
    test: () => UI.showToast('funciona ✓'),
    testing: () => UI.showToast('funciona ✓'),
    why: () => UI.showToast('¿por qué no? 🤷'),
    egg: () => UI.showToast('🥚 ya estás adentro de uno'),
    easter: () => UI.showToast('🥚 ya estás adentro de uno'),
  };
  const MAX_PHRASE_LEN = Math.max(...Object.keys(PHRASES).map(w => w.length));
  // ordenadas de más larga a más corta para que una frase corta (ej. "gg")
  // nunca tape a otra más larga y específica que también termina igual (ej. "egg")
  const PHRASE_ENTRIES = Object.entries(PHRASES).sort((a, b) => b[0].length - a[0].length);
  let phraseBuffer = '';
  document.addEventListener('keydown', e => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
        (document.activeElement && document.activeElement.isContentEditable)) return;
    if (e.key.length !== 1) return; // ignora flechas, Escape, etc.
    phraseBuffer = (phraseBuffer + e.key.toLowerCase()).slice(-MAX_PHRASE_LEN);
    for (const [word, action] of PHRASE_ENTRIES) {
      if (phraseBuffer.endsWith(word)) { phraseBuffer = ''; action(); break; }
    }
  });

  /* doble click en el buscador vacío: tira una sugerencia al azar */
  const SEARCH_SUGGESTIONS = ['qr', 'pdf', 'contraseña', 'json', 'favicon', 'regex', 'paleta'];
  const search = document.getElementById('search');
  if (search) search.addEventListener('dblclick', () => {
    if (search.value.trim()) return;
    search.value = SEARCH_SUGGESTIONS[Math.floor(Math.random() * SEARCH_SUGGESTIONS.length)];
    search.dispatchEvent(new Event('input'));
    Audio.blip();
  });

  /* llegar al final de la página, una sola vez por carga ── */
  let reachedBottom = false;
  window.addEventListener('scroll', () => {
    if (reachedBottom) return;
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) {
      reachedBottom = true;
      UI.showToast('👋 llegaste al final');
    }
  }, { passive: true });

  /* click acumulado en cualquier badge de categoría de las cards ── */
  let catBadgeClicks = 0;
  function onCatBadgeClick() {
    catBadgeClicks++;
    if (catBadgeClicks === 5) {
      const cats = new Set(Tools.allTools().map(t => t.cat));
      UI.showToast(`🗂️ ${cats.size} categorías, ${Tools.allTools().length} herramientas`);
      Audio.blip();
    }
  }

  /* triple click en la preview grande del favicon: pulso arcoiris breve ── */
  let fvClicks = 0, fvTimer = null;
  function onFvPreviewClick(el) {
    fvClicks++;
    clearTimeout(fvTimer);
    fvTimer = setTimeout(() => { fvClicks = 0; }, 600);
    if (fvClicks >= 3) {
      fvClicks = 0;
      el.style.filter = 'hue-rotate(0deg)';
      const start = performance.now();
      (function spin(now) {
        const t = now - start;
        if (t > 1000) { el.style.filter = ''; return; }
        el.style.filter = `hue-rotate(${(t / 1000 * 360).toFixed(0)}deg)`;
        requestAnimationFrame(spin);
      })(start);
      Audio.sparkle();
    }
  }

  document.addEventListener('click', e => {
    if (e.target.closest('.card__cat')) return onCatBadgeClick();
    if (e.target.closest('#fv-p192')) return onFvPreviewClick(e.target);
  });

  /* ═══════════════════════════════════════════════
     EASTER EGGS DE CELULAR — el teclado (frases secretas, Konami,
     atajos) y el mouse (click derecho, click del medio, shift/alt+click)
     no existen en un celu, así que estos son el equivalente táctil:
     nada de esto depende de tener un teclado físico.
     ═══════════════════════════════════════════════ */

  /* chiste compartido entre el click derecho (PC) y el long-press (celu) */
  function starJoke() { UI.showToast('✦ ¯\\_(ツ)_/¯'); }

  /* long-press (~700ms sin moverse) sobre una estrellita: el "click derecho" del celu */
  let pressTimer = null, pressStart = null;
  document.addEventListener('touchstart', e => {
    const star = e.target.closest && e.target.closest('.star');
    if (!star || e.touches.length !== 1) return;
    pressStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    pressTimer = setTimeout(() => { pressTimer = null; starJoke(); Audio.blip(); }, 700);
  }, { passive: true });
  function cancelPress(e) {
    if (!pressTimer) return;
    if (e && e.touches && e.touches.length && pressStart) {
      const dx = e.touches[0].clientX - pressStart.x, dy = e.touches[0].clientY - pressStart.y;
      if (Math.hypot(dx, dy) < 15) return; // sigue siendo el mismo toque quieto
    }
    clearTimeout(pressTimer);
    pressTimer = null;
  }
  document.addEventListener('touchmove', cancelPress, { passive: true });
  document.addEventListener('touchend', () => clearTimeout(pressTimer), { passive: true });

  /* dos dedos juntos en cualquier lado: el "click del medio" del celu */
  document.addEventListener('touchstart', e => {
    if (e.touches.length !== 2) return;
    const x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
    const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    spawnParticles(x, y, CONFETTI_EMOJI, 10, 80);
    Audio.sparkle();
  }, { passive: true });

  /* sacudir el teléfono: si el navegador da permiso para el acelerómetro */
  (function initShake() {
    let lastX = null, lastY = null, lastZ = null, lastT = 0, hits = 0, hitsTimer = null;
    function onMotion(ev) {
      const a = ev.accelerationIncludingGravity;
      if (!a || a.x === null) return;
      const now = Date.now();
      if (now - lastT < 100) return; // no leer más rápido que cada 100ms
      if (lastX !== null) {
        const delta = Math.abs(a.x - lastX) + Math.abs(a.y - lastY) + Math.abs(a.z - lastZ);
        if (delta > 28) {
          hits++;
          clearTimeout(hitsTimer);
          hitsTimer = setTimeout(() => { hits = 0; }, 1000);
          if (hits >= 3) {
            hits = 0;
            UI.showToast('📳 temblor detectado');
            Audio.tada();
            document.body.classList.add('egg-glitching');
            setTimeout(() => document.body.classList.remove('egg-glitching'), 900);
          }
        }
      }
      lastX = a.x; lastY = a.y; lastZ = a.z; lastT = now;
    }
    function attach() { window.addEventListener('devicemotion', onMotion); }
    // en iOS hace falta permiso explícito, pedido recién al primer toque real de la persona
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      document.addEventListener('touchend', function once() {
        document.removeEventListener('touchend', once);
        DeviceMotionEvent.requestPermission().then(state => { if (state === 'granted') attach(); }).catch(() => {});
      }, { once: true });
    } else if ('DeviceMotionEvent' in window) {
      attach();
    }
  })();

  /* estirar la página hacia abajo estando ya arriba del todo: guiño al "pull to refresh" */
  let pullStartY = null, pullFired = false;
  document.addEventListener('touchstart', e => {
    if (window.scrollY > 0 || e.touches.length !== 1) { pullStartY = null; return; }
    pullStartY = e.touches[0].clientY;
    pullFired = false;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (pullStartY === null || pullFired || !e.touches.length) return;
    if (e.touches[0].clientY - pullStartY > 90) {
      pullFired = true;
      UI.showToast('esto no refresca nada, pero gracias por estirar');
      Audio.blip();
    }
  }, { passive: true });
})();

/* ═══════════════════════════════════════════════
   SNAKE — mini juego escondido (escribí "snake" en cualquier lado
   para abrirlo). Nokia-style: sin wrap en los bordes.
═══════════════════════════════════════════════ */
const SnakeGame = (() => {
  const COLS = 18, ROWS = 18, CELL = 16;
  const HI_KEY = 'tt_snake_high';
  let canvas, ctx;
  let snake, dir, nextDir, food, score, speed, loopId, running = false, gameOver = false;

  function randCell() {
    return { x: Math.floor(Math.random() * COLS), y: Math.floor(Math.random() * ROWS) };
  }
  function placeFood() {
    let c;
    do { c = randCell(); } while (snake.some(s => s.x === c.x && s.y === c.y));
    food = c;
  }

  function reset() {
    snake = [{ x: 8, y: 9 }, { x: 7, y: 9 }, { x: 6, y: 9 }];
    dir = { x: 1, y: 0 };
    nextDir = dir;
    score = 0;
    speed = 140;
    gameOver = false;
    placeFood();
    updateScore();
  }

  function updateScore() {
    const scoreEl = document.getElementById('snake-score');
    const hiEl = document.getElementById('snake-hi');
    if (scoreEl) scoreEl.textContent = score;
    if (hiEl) hiEl.textContent = localStorage.getItem(HI_KEY) || '0';
  }

  function draw() {
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg') || '#0c0d14';
    ctx.fillRect(0, 0, COLS * CELL, ROWS * CELL);

    const accent2 = getComputedStyle(document.documentElement).getPropertyValue('--accent2') || '#ff6ef7';
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#9184d9';
    const accent3 = getComputedStyle(document.documentElement).getPropertyValue('--accent3') || '#7fbf8f';

    ctx.fillStyle = accent3;
    ctx.fillRect(food.x * CELL + 2, food.y * CELL + 2, CELL - 4, CELL - 4);

    snake.forEach((s, i) => {
      ctx.fillStyle = i === 0 ? accent2 : accent;
      ctx.fillRect(s.x * CELL + 1, s.y * CELL + 1, CELL - 2, CELL - 2);
    });

    if (gameOver) {
      ctx.fillStyle = 'rgba(0,0,0,.6)';
      ctx.fillRect(0, 0, COLS * CELL, ROWS * CELL);
      ctx.fillStyle = accent2;
      ctx.font = '700 18px "Silkscreen", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('GAME OVER', COLS * CELL / 2, ROWS * CELL / 2 - 6);
      ctx.font = '12px "Space Mono", monospace';
      ctx.fillStyle = '#fff';
      ctx.fillText('click o espacio para reintentar', COLS * CELL / 2, ROWS * CELL / 2 + 16);
    }
  }

  function tick() {
    dir = nextDir;
    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };

    const hitWall = head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS;
    const hitSelf = snake.some(s => s.x === head.x && s.y === head.y);
    if (hitWall || hitSelf) return endGame();

    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      score++;
      updateScore();
      Audio.blip();
      placeFood();
      speed = Math.max(70, 140 - score * 4);
      restartLoop();
    } else {
      snake.pop();
    }
    draw();
  }

  function restartLoop() {
    clearInterval(loopId);
    loopId = setInterval(tick, speed);
  }

  function endGame() {
    gameOver = true;
    clearInterval(loopId);
    const hi = parseInt(localStorage.getItem(HI_KEY) || '0', 10);
    if (score > hi) {
      localStorage.setItem(HI_KEY, String(score));
      Audio.unlock();
      UI.showToast('✦ nuevo récord en snake: ' + score);
    } else {
      Audio.error();
    }
    updateScore();
    draw();
  }

  function onKeydown(e) {
    if (!running) return;
    const map = {
      ArrowUp: { x: 0, y: -1 }, w: { x: 0, y: -1 }, W: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 }, s: { x: 0, y: 1 }, S: { x: 0, y: 1 },
      ArrowLeft: { x: -1, y: 0 }, a: { x: -1, y: 0 }, A: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 }, d: { x: 1, y: 0 }, D: { x: 1, y: 0 },
    };
    const next = map[e.key];
    if (next) {
      e.preventDefault();
      // no permite invertir 180° sobre sí misma
      if (snake.length > 1 && next.x === -dir.x && next.y === -dir.y) return;
      nextDir = next;
      return;
    }
    if (gameOver && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); reset(); restartLoop(); draw(); }
  }

  function onCanvasClick() {
    if (gameOver) { reset(); restartLoop(); draw(); }
  }

  function open() {
    canvas = document.getElementById('snake-canvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    UI.openModal('snake-modal');
    reset();
    running = true;
    document.addEventListener('keydown', onKeydown);
    canvas.addEventListener('click', onCanvasClick);
    restartLoop();
    draw();
  }

  function stop() {
    running = false;
    clearInterval(loopId);
    document.removeEventListener('keydown', onKeydown);
    if (canvas) canvas.removeEventListener('click', onCanvasClick);
  }

  return { open, stop };
})();

/* ═══════════════════════════════════════════════
   RECIENTES — últimas herramientas usadas, para volver rápido
═══════════════════════════════════════════════ */
const Recent = (() => {
  const KEY = 'tt_recent';

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); }
    catch (e) { return []; }
  }

  function render() {
    const panel = document.getElementById('recent-panel');
    const list = document.getElementById('recent-list');
    if (!panel || !list) return;
    const tools = load().map(id => Tools.allTools().find(t => t.id === id)).filter(Boolean);
    if (!tools.length) { panel.style.display = 'none'; return; }
    panel.style.display = '';
    list.innerHTML = '';
    tools.forEach(t => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-item';
      btn.onclick = () => Tools.openToolById(t.id);
      const icon = document.createElement('span');
      icon.className = 'recent-item__icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = Tools.iconHtml(t);
      const name = document.createElement('span');
      name.textContent = t.name;
      btn.appendChild(icon);
      btn.appendChild(name);
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  render();
  return { render };
})();

/* ═══════════════════════════════════════════════
   ATAJOS DE TECLADO
═══════════════════════════════════════════════ */
const Shortcuts = (() => {
  function isEditableFocused() {
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }
  function anyModalOpen() { return !!document.querySelector('.modal-bg.open'); }

  document.addEventListener('keydown', e => {
    if (isEditableFocused() || anyModalOpen()) return;

    if (e.key === '/') {
      e.preventDefault();
      const s = document.getElementById('search');
      if (s) s.focus();
      return;
    }
    if (e.key === '?') {
      UI.showToast('/ buscar · 1-9 categorías · Esc cerrar');
      return;
    }
    if (/^[1-9]$/.test(e.key)) {
      const tabs = document.querySelectorAll('#tabs-container .tab');
      const tab = tabs[parseInt(e.key, 10) - 1];
      if (tab) tab.click();
    }
  });

  return {};
})();

/* ═══════════════════════════════════════════════
   COMMAND PALETTE — Ctrl/Cmd+K, navegá el sitio entero tipeando
═══════════════════════════════════════════════ */
const Palette = (() => {
  let items = [], activeIdx = 0;

  function modalEl() { return document.getElementById('palette-modal'); }
  function isOpen() { const m = modalEl(); return !!m && m.classList.contains('open'); }

  function open() {
    UI.openModal('palette-modal');
    const input = document.getElementById('palette-input');
    input.value = '';
    render('');
    setTimeout(() => input.focus(), 30);
  }

  function render(query) {
    const q = query.trim().toLowerCase();
    const all = Tools.allTools().filter(t => !t.soon);
    items = !q ? all.slice(0, 40) : all.filter(t => (t.name + ' ' + t.desc + ' ' + t.cat).toLowerCase().includes(q));
    activeIdx = 0;
    const list = document.getElementById('palette-results');
    if (!items.length) { list.innerHTML = '<p class="palette-empty">nada por acá</p>'; return; }
    list.innerHTML = '<ul class="palette-list">' + items.map((t, i) =>
      `<li class="palette-item${i === 0 ? ' active' : ''}" data-idx="${i}">
        <span>${escHtml(t.icon)}</span><span>${escHtml(t.name)}</span><span class="palette-item__cat">${escHtml(t.cat)}</span>
      </li>`
    ).join('') + '</ul>';
    list.querySelectorAll('.palette-item').forEach(el => {
      el.addEventListener('click', () => choose(parseInt(el.dataset.idx, 10)));
    });
  }

  function setActive(i) {
    const els = document.querySelectorAll('#palette-results .palette-item');
    if (!els.length) return;
    activeIdx = (i + els.length) % els.length;
    els.forEach((el, idx) => el.classList.toggle('active', idx === activeIdx));
    els[activeIdx].scrollIntoView({ block: 'nearest' });
  }

  function choose(i) {
    const tool = items[i];
    if (!tool) return;
    UI.closeModal('palette-modal');
    Tools.openTool(tool);
  }

  const paletteInput = document.getElementById('palette-input');
  if (paletteInput) paletteInput.addEventListener('input', e => render(e.target.value));

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      open();
      return;
    }
    if (!isOpen()) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(activeIdx); }
  });

  return { open };
})();

/* ═══════════════════════════════════════════════
   MODO FOCO — esconde la sidebar decorativa para quien solo quiere
   la grilla de herramientas. Se recuerda entre visitas.
═══════════════════════════════════════════════ */
const FocusMode = (() => {
  const KEY = 'tt_focus_mode';

  function apply(on) {
    document.body.classList.toggle('focus-mode', on);
    const btn = document.getElementById('focus-btn');
    if (btn) btn.classList.toggle('active', on);
  }

  function toggle() {
    const on = !document.body.classList.contains('focus-mode');
    apply(on);
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
    UI.showToast(on ? '◱ modo foco activado' : '◱ modo foco desactivado');
    Audio.click();
  }

  let on = false;
  try { on = localStorage.getItem(KEY) === '1'; } catch (e) {}
  apply(on);

  document.addEventListener('keydown', e => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggle();
    }
  });

  return { toggle };
})();


/* ═══════════════════════════════════════════════
   TARITO HACKER en el modal (rediseño 2026-12-23): con la compu mientras procesa,
   contento cuando hay descarga, enojado si algo falla. De madrugada, el del
   costado duerme. Y "/" enfoca el buscador (sin anunciarlo, como en todos lados).
═══════════════════════════════════════════════ */
(() => {
  const set = f => { const i = document.getElementById('modal-tarito'); if (i && !i.src.endsWith('/' + f + '.svg')) i.src = '/brand/tarito/' + f + '.svg'; };
  document.addEventListener('change', e => {
    if (e.target && e.target.type === 'file' && e.target.closest('#tool-modal') && e.target.files && e.target.files.length) set('compu');
  }, true);
  const body = document.getElementById('modal-body');
  if (body) new MutationObserver(() => {
    if (body.querySelector('.is-error')) set('enojado');
    else if (body.querySelector('.dl-link')) set('sonrie');
  }).observe(body, { childList:true, subtree:true, attributes:true, attributeFilter:['class'] });
  const h = new Date().getHours();
  if (h >= 0 && h < 5) { const t = document.getElementById('tarito-img'); if (t) t.src = '/brand/tarito/durmiendo.svg'; }
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.querySelector('.modal-bg.open')) return;
    const q = document.getElementById('search');
    if (q) { e.preventDefault(); q.focus(); }
  });
})();
