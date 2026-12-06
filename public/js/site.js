// Páginas públicas: lista de animais, perfil, kits e formulário de participação
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reais = (v) => (v == null ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const SELO = { esperando: 'Esperando padrinho', apadrinhado: 'Já tem padrinho' };
const getJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
const foto = (url, rotulo) => (url ? `style="background:#DCE6D6 url('${esc(url)}') center/cover"` : '') + ` aria-label="${esc(rotulo)}"`;

// ---------- Formulário (apadrinhar ou kit) ----------
let configSite = null;
const carregarConfig = () => configSite || (configSite = getJSON('/api/config').catch(() => ({})));

function dialogo() {
  let dlg = $('#dlg-participar');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'dlg-participar'; document.body.appendChild(dlg); }
  dlg.onclose = () => { clearInterval(dlg._timer); };
  return dlg;
}
function telaPixManual(dlg, nome, res) {
  dlg.innerHTML = `<div class="modal-form">
    <h2>Obrigado, ${esc(nome)}!</h2>
    <p style="margin:0;line-height:1.55">Para concluir, faça o Pix${res.valor ? ` de <strong>${reais(res.valor)}</strong>` : ''} para a chave abaixo. Assim que confirmarmos, entramos em contato.</p>
    <div class="pix"><span>Chave Pix${res.pixNome ? ` · ${esc(res.pixNome)}` : ''}</span><code>${esc(res.pixChave || '[CHAVE PIX]')}</code>
    ${res.pixChave ? '<button type="button" class="btn btn-verde" id="copiar-pix" style="align-self:flex-start">Copiar chave</button>' : ''}</div>
    <div class="acoes"><span></span><button type="button" class="btn btn-contorno-escuro" id="fechar-ok">Fechar</button></div></div>`;
  const c = $('#copiar-pix', dlg);
  if (c) c.onclick = () => navigator.clipboard.writeText(res.pixChave).then(() => (c.textContent = 'Copiada!'));
  $('#fechar-ok', dlg).onclick = () => dlg.close();
}
function telaPixAuto(dlg, nome, res) {
  dlg.innerHTML = `<div class="modal-form">
    <h2>Quase lá, ${esc(nome)}!</h2>
    <p style="margin:0;line-height:1.55">Pague <strong>${reais(res.valor)}</strong> com o Pix abaixo. A confirmação é automática.</p>
    ${res.qrBase64 ? `<img src="data:image/png;base64,${res.qrBase64}" alt="QR Code do Pix" style="width:220px;height:220px;align-self:center">` : ''}
    <div class="pix"><span>Pix copia e cola</span><code style="font-size:13px;font-weight:600">${esc(res.copiaECola || '')}</code>
    <button type="button" class="btn btn-verde" id="copiar-pix" style="align-self:flex-start">Copiar código</button></div>
    <p id="status-pix" style="margin:0;font-weight:700;color:var(--marrom-txt)">Aguardando pagamento…</p>
    <div class="acoes"><span></span><button type="button" class="btn btn-contorno-escuro" id="fechar-ok">Fechar</button></div></div>`;
  const c = $('#copiar-pix', dlg);
  c.onclick = () => navigator.clipboard.writeText(res.copiaECola).then(() => (c.textContent = 'Copiado!'));
  $('#fechar-ok', dlg).onclick = () => dlg.close();
  clearInterval(dlg._timer);
  dlg._timer = setInterval(async () => {
    const st = await getJSON(`/api/pedidos/${res.codigo}/status`).catch(() => null);
    if (!st || st.status === 'aguardando') return;
    clearInterval(dlg._timer);
    const el = $('#status-pix', dlg);
    if (st.status === 'confirmado') { el.textContent = 'Pagamento confirmado! Obrigado por participar 💚'; el.style.color = 'var(--verde)'; }
    else { el.textContent = 'Este Pix expirou ou foi cancelado. Feche e gere um novo.'; el.style.color = 'var(--vermelho)'; }
  }, 5000);
}

async function abrirFormulario({ titulo, subtitulo, campo, id, minimo, temValor }) {
  const cfg = await carregarConfig();
  const dlg = dialogo();
  const apadrinhar = campo === 'animal_id';
  const pixAuto = !apadrinhar && cfg.mercadoPago && temValor;
  dlg.innerHTML = `<form class="modal-form" id="form-participar">
    <h2>${esc(titulo)}</h2>${subtitulo ? `<p style="margin:0;color:var(--marrom-txt)">${esc(subtitulo)}</p>` : ''}
    <label>Seu nome*<input name="nome" required maxlength="200" autocomplete="name"></label>
    <label>E-mail${apadrinhar ? '*' : ''}<input name="email" type="email" maxlength="200" autocomplete="email" ${apadrinhar ? 'required' : ''}></label>
    <label>WhatsApp<input name="whatsapp" type="tel" maxlength="40" autocomplete="tel" placeholder="(11) 90000-0000"></label>
    ${apadrinhar ? `<label>Valor mensal (R$)*<input name="valor" type="number" step="0.01" ${minimo ? `min="${minimo}" value="${Number(minimo).toFixed(2)}"` : 'min="1"'} required></label>
      <p style="margin:0;font-size:14px;color:var(--marrom-txt);line-height:1.5">${minimo ? `Mínimo de ${reais(minimo)}. ` : ''}A cobrança é mensal e automática pelo Mercado Pago, e você pode cancelar quando quiser.</p>` : ''}
    ${pixAuto ? `<fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px"><legend style="font-weight:700;font-size:14px;margin-bottom:6px">Como prefere pagar?</legend>
      <label style="flex-direction:row;align-items:center;gap:8px;font-weight:600"><input type="radio" name="forma" value="pix_auto" checked> Pix com confirmação automática</label>
      <label style="flex-direction:row;align-items:center;gap:8px;font-weight:600"><input type="radio" name="forma" value="pix_manual"> Pix direto para a chave do santuário</label></fieldset>` : ''}
    <p class="erro" id="erro-participar" hidden></p>
    <div class="acoes"><span></span><button type="button" class="btn btn-contorno-escuro" id="fechar-participar">Fechar</button>
    <button type="submit" class="btn btn-vermelho">${apadrinhar ? 'Continuar no Mercado Pago' : 'Continuar'}</button></div>
  </form>`;
  $('#fechar-participar', dlg).onclick = () => dlg.close();
  $('#form-participar', dlg).onsubmit = async (ev) => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(ev.target).entries());
    const erro = $('#erro-participar', dlg);
    const mostra = (m) => { erro.textContent = m; erro.hidden = false; };
    if (!d.email && !d.whatsapp) return mostra('Deixe um e-mail ou WhatsApp para a gente falar com você.');
    if (d.forma === 'pix_auto' && !d.email) return mostra('Para gerar o Pix precisamos do seu e-mail.');
    d[campo] = id;
    const botao = ev.target.querySelector('button[type=submit]');
    botao.disabled = true; botao.textContent = 'Enviando…';
    const r = await fetch('/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
    const res = await r.json().catch(() => ({}));
    if (!r.ok) { botao.disabled = false; botao.textContent = apadrinhar ? 'Continuar no Mercado Pago' : 'Continuar'; return mostra(res.erro || 'Não foi possível enviar. Tente de novo.'); }
    const primeiro = d.nome.split(' ')[0];
    if (res.tipo === 'assinatura' && res.link) { location.href = res.link; return; }
    if (res.tipo === 'pix_auto') return telaPixAuto(dlg, primeiro, res);
    telaPixManual(dlg, primeiro, res);
  };
  dlg.showModal();
}

// ---------- Apadrinhe: lista ----------
const elAnimais = $('#animais');
if (elAnimais) {
  getJSON('/api/animais').then((lista) => {
    const especies = [...new Set(lista.map((a) => a.especie).filter(Boolean))].sort();
    const filtros = [['todos', 'Todos'], ['esperando', 'Esperando padrinho'], ...especies.map((e) => ['esp:' + e, e])];
    let ativo = 'todos';
    const desenhar = () => {
      const vis = lista.filter((a) => ativo === 'todos' || (ativo === 'esperando' ? a.status === 'esperando' : a.especie === ativo.slice(4)));
      elAnimais.innerHTML = vis.length ? vis.map((a) => `
        <a class="animal" href="/animal.html?id=${a.id}">
          <div class="foto" ${foto(a.foto_principal, 'Foto de ' + a.nome)}>${a.foto_principal ? '' : 'Foto em breve'}<span class="selo ${a.status}">${SELO[a.status]}</span></div>
          <div class="info"><div><h2>${esc(a.nome)}</h2><span class="meta">${esc([a.especie, a.idade].filter(Boolean).join(' · '))}</span></div>
          <p>${esc(a.resumo || '')}</p>
          <div class="rodape-card">${a.valor_mensal ? `<span class="minimo">A partir de ${reais(a.valor_mensal)}/mês</span>` : '<span></span>'}
          <span class="coracao"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z"/></svg><span class="rotulo">Conhecer</span></span></div></div>
        </a>`).join('') : '<p class="vazio">Em breve você vai conhecer os moradores por aqui.</p>';
      $('#filtros').innerHTML = lista.length ? filtros.map(([v, t]) => `<button type="button" data-f="${esc(v)}" class="${v === ativo ? 'ativo' : ''}">${esc(t)}</button>`).join('') : '';
      document.querySelectorAll('#filtros button').forEach((b) => (b.onclick = () => { ativo = b.dataset.f; desenhar(); }));
    };
    desenhar();
  }).catch(() => (elAnimais.innerHTML = '<p class="vazio">Não foi possível carregar agora.</p>'));
}

// ---------- Perfil ----------
const elPerfil = $('#perfil');
if (elPerfil) {
  const id = new URLSearchParams(location.search).get('id');
  getJSON('/api/animais/' + encodeURIComponent(id || '0')).then((a) => {
    document.title = `${a.nome} — Santuário Animal Sente`;
    const fotos = a.fotos || [];
    const principal = a.foto_principal || fotos[0];
    const paragrafos = (a.historia || '').split(/\n\s*\n/).filter((p) => p.trim()).map((p) => `<p>${esc(p.trim())}</p>`).join('');
    const meta = [a.especie, a.idade, a.ano_chegada ? `no santuário desde ${a.ano_chegada}` : ''].filter(Boolean).join(' · ');
    elPerfil.innerHTML = `
      <div class="galeria">
        <div class="principal" id="foto-principal" ${foto(principal, 'Foto de ' + a.nome)}>${principal ? '' : 'Foto em breve'}</div>
        ${fotos.length > 1 ? `<div class="mini">${fotos.map((u) => `<button type="button" data-u="${esc(u)}" style="border:0;cursor:pointer;height:96px;border-radius:16px;background:#E6EDE1 url('${esc(u)}') center/cover" aria-label="Ver foto"></button>`).join('')}</div>` : ''}
      </div>
      <div class="ficha">
        <div><span class="selo ${a.status}">${SELO[a.status]}</span><h1>${esc(a.nome)}</h1><p class="meta">${esc(meta)}</p></div>
        ${paragrafos ? `<div class="historia"><h2>A história de ${esc(a.nome)}</h2>${paragrafos}</div>` : ''}
        <div class="apadrinhar">
          ${a.valor_mensal ? `<div class="valor">${reais(a.valor_mensal)} <span>por mês</span></div>` : ''}
          <button type="button" class="btn btn-vermelho" id="quero">Quero ser padrinho de ${esc(a.nome)}</button>
          <p style="font-size:14px">Você recebe um certificado de apadrinhamento e pode agendar visitas para conhecer e acompanhar ${esc(a.nome)}.</p>
        </div>
      </div>`;
    elPerfil.querySelectorAll('.mini button').forEach((b) => (b.onclick = () => ($('#foto-principal').style.backgroundImage = `url('${b.dataset.u}')`)));
    $('#quero').onclick = () => abrirFormulario({ titulo: `Apadrinhar ${a.nome}`, subtitulo: 'Participação mensal e recorrente', campo: 'animal_id', id: a.id, minimo: a.valor_mensal });
  }).catch(() => (elPerfil.innerHTML = '<p class="vazio">Morador não encontrado. <a href="/apadrinhe.html">Ver todos</a></p>'));
}

// ---------- Kits ----------
const elKits = $('#kits');
if (elKits) {
  getJSON('/api/kits').then((kits) => {
    elKits.innerHTML = kits.length ? kits.map((k) => `
      <div class="card" style="padding:0;overflow:hidden">
        <div style="height:200px;display:flex;align-items:center;justify-content:center;color:#4E6B53;font-weight:600;background:#DCE6D6" ${foto(k.foto, 'Foto do ' + k.nome)}>${k.foto ? '' : 'Foto em breve'}</div>
        <div style="padding:24px;display:flex;flex-direction:column;gap:12px;flex-grow:1">
          <h3>${esc(k.nome)}</h3><p>${esc(k.descricao || '')}</p>
          ${k.valor ? `<div class="display" style="font-size:26px;font-weight:800;color:var(--verde)">${reais(k.valor)}</div>` : ''}
          <button type="button" class="btn btn-vermelho" data-id="${k.id}" style="align-self:flex-start">Quero este kit</button>
        </div>
      </div>`).join('') : '<p class="vazio">Em breve os kits estarão disponíveis por aqui.</p>';
    elKits.querySelectorAll('button[data-id]').forEach((b) => {
      const k = kits.find((x) => x.id == b.dataset.id);
      b.onclick = () => abrirFormulario({ titulo: k.nome, subtitulo: k.valor ? `Participação única de ${reais(k.valor)}` : '', campo: 'kit_id', id: k.id, temValor: Boolean(k.valor) });
    });
  }).catch(() => (elKits.innerHTML = '<p class="vazio">Não foi possível carregar agora.</p>'));
}
