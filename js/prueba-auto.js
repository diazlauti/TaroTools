// SOLO PARA PROBAR (no se mergea). Con ?auto=1 corre cada herramienta de archivos
// con los ejemplos de /pruebas/ y deja un informe en #ttp-report.
(function () {
  if (!/[?&]auto=1/.test(location.search)) return;
  const only = (location.search.match(/[?&]solo=([^&]+)/) || [])[1];
  const T = (slug, input, files, act, opts = {}) => ({ slug, input, files, act, ...opts });
  const CASES = [
    T('comprimir-imagen','ic-file',['foto.jpg'],'ToolFn.compressImg()'),
    T('comprimir-imagen','ic-file',['logo.png'],'ToolFn.compressImg()',{tag:'png chico'}),
    T('comprimir-imagen','ic-file',['foto.jpg','logo.png'],'ToolFn.compressImg()',{tag:'lote'}),
    T('comprimir-imagen','ic-file',['tres-paginas.pdf'],'ToolFn.compressImg()',{tag:'archivo equivocado'}),
    T('convertir-imagen','cv-file',['foto.jpg','logo.png','paisaje.webp'],'ToolFn.convertImg()',{set:{'cv-fmt':'image/webp'}}),
    T('convertir-imagen','cv-file',['logo.png'],'ToolFn.convertImg()',{set:{'cv-fmt':'image/jpeg'},tag:'png a jpg'}),
    T('imagenes-a-pdf','ipdf-file',['foto.jpg','logo.png','paisaje.webp'],'ToolFn.imgToPdf()'),
    T('redimensionar-imagen','ir-file',['foto.jpg'],'ToolFn.irPreset(1080,1080);ToolFn.irDownload()'),
    T('borrar-metadatos-imagen','mr-file',['foto.jpg'],'ToolFn.mrProcess()'),
    T('quitar-fondo-imagen','bg-file',['fondo-liso.png'],'ToolFn.bgAutoDetect();setTimeout(()=>ToolFn.bgDownload(),1500)'),
    T('recortar-imagen','ic2-file',['foto.jpg'],'ToolFn.cropExport()'),
    T('rotar-imagen','irt-file',['foto.jpg'],'ToolFn.rotStep(90);ToolFn.rotExport()'),
    T('marca-de-agua-imagen','wm-file',['foto.jpg'],'ToolFn.wmExport()'),
    T('collage-de-imagenes','cl-file',['foto.jpg','logo.png','paisaje.webp','texto.png'],'ToolFn.collageExport()'),
    T('convertir-heic-a-jpg','hc-file',['foto.heic'],'ToolFn.heicConvert()',{wait:90000}),
    T('convertir-heic-a-jpg','hc-file',['foto.jpg'],'ToolFn.heicConvert()',{tag:'no es heic',wait:30000}),
    T('pdf-a-texto','pdf-file',['tres-paginas.pdf'],'ToolFn.pdfToText()'),
    T('pdf-a-texto','pdf-file',['escaneado.pdf'],'ToolFn.pdfToText()',{tag:'escaneado'}),
    T('pdf-a-texto','pdf-file',['foto.jpg'],'ToolFn.pdfToText()',{tag:'no es pdf'}),
    T('unir-pdf','pm-files',['tres-paginas.pdf','dos-paginas.pdf'],'ToolFn.pmMerge()'),
    T('unir-pdf','pm-files',['tres-paginas.pdf'],'ToolFn.pmMerge()',{tag:'uno solo'}),
    T('dividir-pdf','ps-file',['tres-paginas.pdf'],'ToolFn.psSplit()'),
    T('comprimir-pdf','pc-file',['apunte-con-fotos.pdf'],'ToolFn.pcCompress()',{wait:90000}),
    T('comprimir-pdf','pc-file',['tres-paginas.pdf'],'ToolFn.pcCompress()',{tag:'solo texto'}),
    T('pdf-a-jpg','pj-file',['tres-paginas.pdf'],'ToolFn.pjConvert(true)'),
    T('rotar-pdf','pr-file',['tres-paginas.pdf'],'ToolFn.prRotate()'),
    T('borrar-paginas-pdf','pd-file',['tres-paginas.pdf'],'ToolFn.pdDelete()',{tag:'sin elegir'}),
    T('numerar-paginas-pdf','pn-file',['tres-paginas.pdf'],'ToolFn.pnExport()'),
    T('redactar-pdf','pred-file',['tres-paginas.pdf'],'ToolFn.predExport()',{tag:'sin marcar'}),
    T('rellenar-y-firmar-pdf','pfs-file',['formulario.pdf'],'ToolFn.pfsExport()',{tag:'sin agregar'}),
    T('imagen-a-texto','io-file',['texto.png'],'ToolFn.ioOCR()',{wait:120000}),
    T('imagen-a-texto','io-file',['escaneado.pdf'],'ToolFn.ioOCR()',{wait:120000,tag:'pdf escaneado'}),
    T('comprimir-audio','ac-file',['cancion.wav'],'ToolFn.compressAudio()',{wait:120000}),
    T('comprimir-audio','ac-file',['cancion-128k.mp3'],'ToolFn.compressAudio()',{wait:120000,tag:'mp3 ya liviano'}),
    T('comprimir-video','vc-file',['video.mp4'],'ToolFn.compressVid()',{wait:240000}),
  ];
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
        (0, eval)(c.act);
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
        log('  resultado: ' + (snapRes() || '—').replace(/\s+/g, ' ').slice(0, 260));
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
