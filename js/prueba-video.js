// SOLO PRUEBA: revisa el resultado del compresor de video
(function () {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99999;background:#222;color:#fff;padding:8px;border-radius:8px;font:11px monospace;width:420px;max-height:60vh;overflow:auto';
  box.innerHTML = '<button id="tpv-check" type="button">revisar video</button> <button id="tpv-log" type="button">log</button><pre id="tpv-out" style="white-space:pre-wrap"></pre>';
  document.body.appendChild(box);
  const out = document.getElementById('tpv-out');
  document.getElementById('tpv-log').onclick = () => { out.textContent = (window.__fflog || []).slice(-60).join('\n'); };
  const check = async () => {
    const a = document.querySelector('#vc-result a.dl-link');
    if (!a) { out.textContent = 'no hay resultado'; return; }
    const blob = await (await fetch(a.href)).blob();
    const lines = ['bytes ' + blob.size];
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const buf = await ac.decodeAudioData(await blob.arrayBuffer());
      let peak = 0; const d = buf.getChannelData(0); for (let i = 0; i < d.length; i += 100) peak = Math.max(peak, Math.abs(d[i]));
      lines.push('audio ' + buf.duration.toFixed(2) + 's ch' + buf.numberOfChannels + ' peak ' + peak.toFixed(3));
    } catch (e) { lines.push('audio ERROR ' + e.message); }
    const v = document.createElement('video'); v.muted = true; v.src = a.href;
    await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error('video no carga')); }).catch(e => lines.push(e.message));
    lines.push('video ' + v.videoWidth + 'x' + v.videoHeight + ' dur ' + v.duration);
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
    const grab = async t => { v.currentTime = t; await new Promise(r => v.onseeked = r); g.drawImage(v, 0, 0, 64, 64); return g.getImageData(0, 0, 64, 64).data; };
    try {
      const f1 = await grab(Math.min(1, v.duration / 4)), f2 = await grab(v.duration * 0.75);
      let diff = 0; for (let i = 0; i < f1.length; i += 4) diff += Math.abs(f1[i] - f2[i]);
      lines.push('diferencia entre cuadros ' + Math.round(diff / 4096));
    } catch (e) { lines.push('cuadros ERROR ' + e.message); }
    out.textContent = lines.join('\n') + '\n--- log ---\n' + (window.__fflog || []).filter(l => /Stream|Error|error|Invalid|failed|frame=|muxing|Output|Input/.test(l)).slice(-40).join('\n');
  };
  document.getElementById('tpv-check').onclick = check;
  let lastHref = '';
  setInterval(() => {
    const a = document.querySelector('#vc-result a.dl-link');
    const err = document.querySelector('#vc-result.is-error');
    if (a && a.href !== lastHref) { lastHref = a.href; out.textContent = 'revisando...'; check(); }
    else if (err && lastHref !== 'err' + err.textContent) { lastHref = 'err' + err.textContent; out.textContent = 'ERROR\n' + (window.__fflog || []).slice(-40).join('\n'); }
  }, 1000);
})();
