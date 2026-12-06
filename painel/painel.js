// Painel do Santuário Animal Sente
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reais = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const STATUS_ANIMAL = { esperando: 'Esperando padrinho', apadrinhado: 'Já tem padrinho', oculto: 'Oculto do site' };
const FORMA = { assinatura: 'Assinatura mensal (Mercado Pago)', pix_auto: 'Pix automático (Mercado Pago)', pix_manual: 'Pix manual' };
const STATUS_PEDIDO = { aguardando: 'Aguardando Pix', confirmado: 'Confirmado', cancelado: 'Cancelado' };

async function api(url, opts = {}) {
  const r = await fetch('/api/admin' + url, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (r.status === 401) { location.href = '/painel/login'; throw new Error('login'); }
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(dados.erro || 'Erro ao salvar');
  return dados;
}
function mostraErro(el, msg) { el.textContent = msg; el.hidden = !msg; }
function dadosForm(form) { return Object.fromEntries(new FormData(form).entries()); }

// Abas
document.querySelectorAll('[data-aba]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-aba]').forEach((x) => x.classList.toggle('ativo', x === b));
  document.querySelectorAll('[data-secao]').forEach((s) => (s.hidden = s.dataset.secao !== b.dataset.aba));
  ({ animais: carregarAnimais, kits: carregarKits, pedidos: carregarPedidos })[b.dataset.aba]();
}));

// ---------- Animais ----------
let animais = [];
let animalAtual = null;
const dlgA = $('#dlg-animal'), formA = $('#form-animal');

async function carregarAnimais() {
  animais = await api('/animais');
  const el = $('#lista-animais');
  if (!animais.length) { el.innerHTML = '<p class="vazio">Nenhum animal cadastrado ainda.</p>'; return; }
  el.innerHTML = animais.map((a) => `
    <button type="button" class="item" data-id="${a.id}">
      <span class="miniatura" style="${a.foto_principal ? `background-image:url('${esc(a.foto_principal)}')` : ''}"></span>
      <span class="item-info"><strong>${esc(a.nome)}</strong><span>${esc(a.especie || '')} · ${reais(a.valor_mensal)}/mês</span></span>
      <span class="tag tag-${a.status}">${STATUS_ANIMAL[a.status]}</span>
    </button>`).join('');
  el.querySelectorAll('.item').forEach((b) => b.addEventListener('click', () => abrirAnimal(animais.find((a) => a.id == b.dataset.id))));
}

function abrirAnimal(a) {
  animalAtual = a || null;
  formA.reset();
  mostraErro($('#erro-animal'), '');
  $('#titulo-animal').textContent = a ? a.nome : 'Novo animal';
  if (a) for (const k of ['nome', 'especie', 'idade', 'ano_chegada', 'resumo', 'historia', 'valor_mensal', 'status']) formA.elements[k].value = a[k] ?? '';
  $('#excluir-animal').hidden = !a;
  $('#fotos-animal').hidden = !a;
  desenharFotos();
  dlgA.showModal();
}
function desenharFotos() {
  const g = $('#grade-fotos');
  const a = animalAtual;
  if (!a) { g.innerHTML = ''; return; }
  g.innerHTML = (a.fotos || []).map((u) => `
    <div class="foto-item ${u === a.foto_principal ? 'principal' : ''}" style="background-image:url('${esc(u)}')">
      <button type="button" data-acao="principal" data-url="${esc(u)}" title="Usar como principal" aria-label="Usar como foto principal">★</button>
      <button type="button" data-acao="remover" data-url="${esc(u)}" title="Remover" aria-label="Remover foto">✕</button>
    </div>`).join('') || '<p class="vazio">Sem fotos ainda.</p>';
  g.querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.acao === 'remover' && !confirm('Remover esta foto?')) return;
    animalAtual = await api(`/animais/${a.id}/${b.dataset.acao === 'principal' ? 'principal' : 'remover-foto'}`, { method: 'POST', body: JSON.stringify({ url: b.dataset.url }) });
    desenharFotos(); carregarAnimais();
  }));
}
$('#novo-animal').addEventListener('click', () => abrirAnimal(null));
$('#cancelar-animal').addEventListener('click', () => dlgA.close());
formA.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const d = dadosForm(formA);
    const novo = !animalAtual;
    animalAtual = await api(novo ? '/animais' : `/animais/${animalAtual.id}`, { method: novo ? 'POST' : 'PUT', body: JSON.stringify(d) });
    await carregarAnimais();
    if (novo) { $('#titulo-animal').textContent = animalAtual.nome; $('#excluir-animal').hidden = false; $('#fotos-animal').hidden = false; desenharFotos();
      mostraErro($('#erro-animal'), ''); } else dlgA.close();
  } catch (e) { mostraErro($('#erro-animal'), e.message); }
});
$('#input-fotos').addEventListener('change', async (ev) => {
  const fd = new FormData();
  [...ev.target.files].forEach((f) => fd.append('fotos', f));
  ev.target.value = '';
  try { animalAtual = await api(`/animais/${animalAtual.id}/fotos`, { method: 'POST', body: fd }); desenharFotos(); carregarAnimais(); }
  catch (e) { mostraErro($('#erro-animal'), e.message); }
});
$('#excluir-animal').addEventListener('click', async () => {
  if (!confirm(`Excluir ${animalAtual.nome} e todas as fotos? Isso não pode ser desfeito.`)) return;
  await api(`/animais/${animalAtual.id}`, { method: 'DELETE' });
  dlgA.close(); carregarAnimais();
});

// ---------- Kits ----------
let kits = [];
let kitAtual = null;
const dlgK = $('#dlg-kit'), formK = $('#form-kit');

async function carregarKits() {
  kits = await api('/kits');
  const el = $('#lista-kits');
  if (!kits.length) { el.innerHTML = '<p class="vazio">Nenhum kit cadastrado ainda.</p>'; return; }
  el.innerHTML = kits.map((k) => `
    <button type="button" class="item" data-id="${k.id}">
      <span class="miniatura" style="${k.foto ? `background-image:url('${esc(k.foto)}')` : ''}"></span>
      <span class="item-info"><strong>${esc(k.nome)}</strong><span>${reais(k.valor)}</span></span>
      <span class="tag ${k.visivel ? 'tag-esperando' : 'tag-oculto'}">${k.visivel ? 'Visível' : 'Oculto'}</span>
    </button>`).join('');
  el.querySelectorAll('.item').forEach((b) => b.addEventListener('click', () => abrirKit(kits.find((k) => k.id == b.dataset.id))));
}
function abrirKit(k) {
  kitAtual = k || null;
  formK.reset();
  mostraErro($('#erro-kit'), '');
  $('#titulo-kit').textContent = k ? k.nome : 'Novo kit';
  if (k) { formK.elements.nome.value = k.nome; formK.elements.descricao.value = k.descricao || ''; formK.elements.valor.value = k.valor ?? ''; formK.elements.visivel.value = String(k.visivel); }
  $('#excluir-kit').hidden = !k;
  $('#foto-kit').hidden = !k;
  desenharFotoKit();
  dlgK.showModal();
}
function desenharFotoKit() {
  $('#previa-kit').innerHTML = kitAtual && kitAtual.foto ? `<div class="foto-item" style="background-image:url('${esc(kitAtual.foto)}')"></div>` : '<p class="vazio">Sem foto.</p>';
}
$('#novo-kit').addEventListener('click', () => abrirKit(null));
$('#cancelar-kit').addEventListener('click', () => dlgK.close());
formK.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    const novo = !kitAtual;
    kitAtual = await api(novo ? '/kits' : `/kits/${kitAtual.id}`, { method: novo ? 'POST' : 'PUT', body: JSON.stringify(dadosForm(formK)) });
    await carregarKits();
    if (novo) { $('#titulo-kit').textContent = kitAtual.nome; $('#excluir-kit').hidden = false; $('#foto-kit').hidden = false; desenharFotoKit(); }
    else dlgK.close();
  } catch (e) { mostraErro($('#erro-kit'), e.message); }
});
$('#input-foto-kit').addEventListener('change', async (ev) => {
  const fd = new FormData();
  fd.append('foto', ev.target.files[0]);
  ev.target.value = '';
  try { kitAtual = await api(`/kits/${kitAtual.id}/foto`, { method: 'POST', body: fd }); desenharFotoKit(); carregarKits(); }
  catch (e) { mostraErro($('#erro-kit'), e.message); }
});
$('#excluir-kit').addEventListener('click', async () => {
  if (!confirm(`Excluir o kit ${kitAtual.nome}?`)) return;
  await api(`/kits/${kitAtual.id}`, { method: 'DELETE' });
  dlgK.close(); carregarKits();
});

// ---------- Pedidos ----------
async function carregarPedidos() {
  const pedidos = await api('/pedidos');
  const filtro = $('#filtro-pedidos').value;
  const lista = pedidos.filter((p) => !filtro || p.status === filtro);
  const el = $('#lista-pedidos');
  if (!lista.length) { el.innerHTML = '<p class="vazio">Nenhum pedido por aqui.</p>'; return; }
  el.innerHTML = `<div class="tabela"><table>
    <thead><tr><th>Data</th><th>Tipo</th><th>Item</th><th>Valor</th><th>Pagamento</th><th>Pessoa</th><th>Contato</th><th>Status</th></tr></thead>
    <tbody>${lista.map((p) => `<tr>
      <td>${new Date(p.criado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td>${p.tipo === 'kit' ? 'Kit ração' : 'Apadrinhamento'}</td>
      <td>${esc(p.item_nome)}</td>
      <td>${reais(p.valor)}${p.tipo === 'apadrinhamento' ? '/mês' : ''}</td>
      <td>${FORMA[p.forma] || 'Pix manual'}</td>
      <td>${esc(p.nome)}</td>
      <td>${esc(p.email || '')}${p.email && p.whatsapp ? '<br>' : ''}${esc(p.whatsapp || '')}</td>
      <td><select data-id="${p.id}">${Object.entries(STATUS_PEDIDO).map(([v, t]) => `<option value="${v}" ${v === p.status ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
    </tr>`).join('')}</tbody></table></div>`;
  el.querySelectorAll('select').forEach((s) => s.addEventListener('change', () => api(`/pedidos/${s.dataset.id}`, { method: 'PUT', body: JSON.stringify({ status: s.value }) })));
}
$('#filtro-pedidos').addEventListener('change', carregarPedidos);

carregarAnimais();
