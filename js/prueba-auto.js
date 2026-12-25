// SOLO PARA PROBAR (no se mergea). Con ?auto=1 corre cada herramienta de archivos
// con los ejemplos de /pruebas/ y deja un informe en #ttp-report.
(function () {
  if (!/[?&]auto=1/.test(location.search)) return;
  const only = (location.search.match(/[?&]solo=([^&]+)/) || [])[1];
  const T = (slug, input, files, act, opts = {}) => ({ slug, input, files, act, ...opts });
  const ALL = [
    T('comprimir-imagen','ic-file',['foto.jpg'],'ToolFn.compressImg()'),
    T('comprimir-imagen','ic-file',['logo.png'],'ToolFn.compressImg()',{tag:'png chico: debe avisar, sin descarga'}),
    T('comprimir-imagen','ic-file',['foto.jpg','logo.png','paisaje.webp'],'ToolFn.compressImg()',{tag:'lote: logo queda png'}),
    T('comprimir-imagen','ic-file',['tres-paginas.pdf'],'ToolFn.compressImg()',{tag:'archivo equivocado: error claro',wait:6000}),
    T('redimensionar-imagen','ir-file',['foto.jpg'],'ToolFn.irPreset(1080,1080);ToolFn.irDownload()',{tag:'debe salir jpg'}),
    T('redimensionar-imagen','ir-file',['logo.png'],'ToolFn.irPreset(512,512);ToolFn.irDownload()',{tag:'png sigue png'}),
    T('borrar-metadatos-imagen','mr-file',['foto.jpg'],'ToolFn.mrProcess()',{tag:'sin perder calidad'}),
    T('borrar-metadatos-imagen','mr-file',['paisaje.webp'],'ToolFn.mrProcess()',{tag:'webp sigue webp'}),
    T('pdf-a-texto','pdf-file',['tres-paginas.pdf'],'ToolFn.pdfToText()',{tag:'con saltos de línea',raw:true}),
    T('pdf-a-texto','pdf-file',['foto.jpg'],'ToolFn.pdfToText()',{tag:'no es pdf: mensaje en castellano'}),
    T('unir-pdf','pm-files',['tres-paginas.pdf','dos-paginas.pdf'],'ToolFn.pmMerge()'),
    T('unir-pdf','pm-files',['tres-paginas.pdf'],'ToolFn.pmMerge()',{tag:'uno solo tras reabrir: pide 2'}),
    T('unir-pdf','pm-files',['tres-paginas.pdf','foto.jpg'],'',{tag:'jpg rechazado al cargar',wait:5000}),
    T('convertir-heic-a-jpg','hc-file',['foto.jpg'],'ToolFn.heicConvert()',{tag:'no es heic: convierte igual',wait:30000}),
    T('imagen-a-texto','io-file',['escaneado.pdf'],'ToolFn.ioOCR()',{wait:120000,tag:'página 2 sin texto'}),
    T('comprimir-video','vc-file',['video.mp4'],'ToolFn.compressVid()',{wait:240000,tag:'ya liviano: debe avisar'}),
  ];
  const CASES = ALL;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rep = document.createElement('pre');
  rep.id = 'ttp-report';
  rep.setAttribute('role', 'log');
  rep.style.cssText = 'position:fixed;right:0;top:0;width:45vw;height:100vh;overflow:auto;z-index:99998;background:#111;color:#0f0;font:11px monospace;margin:0;padding:6px;white-space:pre-wrap';
  document.body.appendChild(rep);
  const log = s => { rep.textContent += s + '\n'; };
  let cur = null;
  const rec = () => cur;
  window.addEventListener('error', e => rec() && rec().errs.push('onerror: ' + e.message));
  window.addEventListener('unhandledrejection', e => rec() && rec().errs.push('rejection: ' + (e.reason && e.reason.message || e.reason)));
  const oce = console.error;
  console.error = function (...a) { rec() && rec().errs.push('console: ' + a.map(String).join(' ').slice(0, 160)); return oce.apply(this, a); };
  const oclick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && rec()) { rec().dls.push({ name: this.download, href: this.href }); return; }
    return oclick.apply(this, arguments);
  };
  const toastEl = () => document.getElementById('toast');
  async function size(href) { try { const b = await (await fetch(href)).blob(); return b.size + 'B ' + b.type; } catch (e) { return '?'; } }
  async function run() {
    await sleep(1500);
    for (const c of CASES) {
      if (only && !c.slug.includes(only)) continue;
      cur = { errs: [], dls: [], toasts: [] };
      const tObs = new MutationObserver(() => { const t = toastEl(); if (t && t.textContent) cur.toasts.push(t.textContent); });
      tObs.observe(toastEl(), { childList: true, characterData: true, subtree: true });
      const t0 = performance.now();
      try {
        Tools.openToolBySlug(c.slug);
        await sleep(600);
        const input = document.getElementById(c.input);
        const dt = new DataTransfer();
        for (const n of c.files) { const b = await (await fetch('/pruebas/' + n)).blob(); dt.items.add(new File([b], n, { type: b.type })); }
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(c.loadWait || 3500);
        for (const [id, v] of Object.entries(c.set || {})) { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }
        const modal = document.getElementById('tool-modal');
        const snapRes = () => [...modal.querySelectorAll('.result-area')].filter(r => r.offsetParent && !r.classList.contains('tt-skel-box')).map(r => r.textContent.trim()).join(' | ');
        const before = snapRes();
        if (c.act) (0, eval)(c.act);
        const limit = c.wait || 20000;
        let last = '';
        while (performance.now() - t0 < limit) {
          await sleep(700);
          const busy = [...modal.querySelectorAll('.loader')].some(l => l.offsetParent && getComputedStyle(l).display !== 'none');
          const now = snapRes();
          if (!busy && (cur.dls.length || (now && now !== before) || cur.toasts.length) && now === last) break;
          last = now;
        }
        await sleep(500);
        const links = [...modal.querySelectorAll('a[download]')].map(a => ({ name: a.download, href: a.href }));
        const dls = [...cur.dls, ...links];
        const sizes = await Promise.all(dls.map(d => size(d.href)));
        log(`■ ${c.slug}${c.tag ? ' ('+c.tag+')' : ''} [${c.files.join(',')}] ${Math.round(performance.now()-t0)}ms`);
        log('  resultado: ' + (c.raw ? JSON.stringify((snapRes() || '—').slice(0, 160)) : (snapRes() || '—').replace(/\s+/g, ' ').slice(0, 260)));
        const nm = document.getElementById(c.input + '-name'); if (nm && nm.textContent) log('  selector: ' + nm.textContent);
        if (dls.length) log('  descargas: ' + dls.map((d, i) => d.name + ' ' + sizes[i]).join(' ; '));
        if (cur.toasts.length) log('  toasts: ' + [...new Set(cur.toasts)].join(' ; '));
        if (cur.errs.length) log('  ERRORES: ' + cur.errs.join(' ; '));
      } catch (e) {
        log(`■ ${c.slug} EXCEPCIÓN ${e.message}`);
      }
      tObs.disconnect();
      try { UI.closeModal('tool-modal'); } catch (e) {}
      await sleep(400);
    }
    log('FIN');
  }
  window.addEventListener('load', run);
})();
