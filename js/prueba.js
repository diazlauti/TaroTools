// SOLO PARA PROBAR — esta rama no se mergea. Carga archivos de ejemplo de /pruebas/
// en el input de archivo de la herramienta abierta, sin tener que subir nada.
(function () {
  const FILES = ['foto.jpg','no-es-imagen.jpg','no-es-audio.mp3','no-es-pdf.pdf','formulario-completo.pdf','logo.png','fondo-liso.png','paisaje.webp','texto.png','foto.heic',
    'tres-paginas.pdf','dos-paginas.pdf','formulario.pdf','escaneado.pdf','apunte-con-fotos.pdf',
    'video.mp4','cancion.wav','cancion-128k.mp3'];
  const box = document.createElement('div');
  box.id = 'tt-prueba';
  box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;background:#222;color:#fff;padding:8px;border-radius:8px;font:12px monospace;max-width:260px';
  box.innerHTML = '<div>🧪 prueba</div>' +
    '<label for="ttp-input">input</label> <select id="ttp-input"></select><br>' +
    '<label for="ttp-files">archivos</label><br><select id="ttp-files" multiple size="5">' +
    FILES.map(f => `<option>${f}</option>`).join('') + '</select><br>' +
    '<button id="ttp-go" type="button">cargar</button> <button id="ttp-ref" type="button">↻</button>' +
    '<div id="ttp-log" role="status"></div>';
  document.body.appendChild(box);
  const $ = id => document.getElementById(id);
  function refresh() {
    const ins = [...document.querySelectorAll('#tool-modal input[type=file], input[type=file]')]
      .filter((el, i, a) => a.indexOf(el) === i && el.id && el.id !== 'admin-import-file');
    $('ttp-input').innerHTML = ins.map(el => `<option>${el.id}</option>`).join('');
  }
  $('ttp-ref').onclick = refresh;
  $('ttp-go').onclick = async () => {
    refresh();
    const input = document.getElementById($('ttp-input').value);
    const names = [...$('ttp-files').selectedOptions].map(o => o.value);
    if (!input || !names.length) { $('ttp-log').textContent = 'falta input o archivo'; return; }
    const dt = new DataTransfer();
    for (const n of names) {
      const r = await fetch('/pruebas/' + n);
      const b = await r.blob();
      dt.items.add(new File([b], n, { type: b.type || '' }));
    }
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    $('ttp-log').textContent = 'ok: ' + names.join(', ') + ' → ' + input.id;
  };
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: false });
  refresh();
})();
