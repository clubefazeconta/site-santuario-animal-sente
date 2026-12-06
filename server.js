const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { Pool } = require('pg');
const mp = require('./mercadopago');

const app = express();
const PORT = process.env.PORT || 3000;

// Fotos: no Railway aponta para o volume (/data/uploads)
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
const db = (sql, params) => {
  if (!pool) throw new Error('Banco não configurado (DATABASE_URL)');
  return pool.query(sql, params);
};

async function migrar() {
  if (!pool) return;
  await db(`
    create table if not exists animais (
      id serial primary key,
      nome text not null,
      especie text,
      idade text,
      ano_chegada int,
      resumo text,
      historia text,
      valor_mensal numeric(10,2),
      status text not null default 'esperando' check (status in ('esperando','apadrinhado','oculto')),
      foto_principal text,
      fotos text[] not null default '{}',
      criado_em timestamptz not null default now()
    );
    create table if not exists kits (
      id serial primary key,
      nome text not null,
      descricao text,
      foto text,
      valor numeric(10,2),
      visivel boolean not null default true,
      criado_em timestamptz not null default now()
    );
    create table if not exists pedidos (
      id serial primary key,
      tipo text not null check (tipo in ('apadrinhamento','kit')),
      animal_id int references animais(id) on delete set null,
      kit_id int references kits(id) on delete set null,
      item_nome text,
      valor numeric(10,2),
      nome text not null,
      email text,
      whatsapp text,
      status text not null default 'aguardando' check (status in ('aguardando','confirmado','cancelado')),
      criado_em timestamptz not null default now()
    );
    alter table pedidos add column if not exists forma text;
    alter table pedidos add column if not exists mp_id text;
    alter table pedidos add column if not exists mp_status text;
    alter table pedidos add column if not exists codigo text;
    create unique index if not exists pedidos_codigo on pedidos (codigo);
  `);
}

// ---------- Login único do painel ----------
const USUARIO = process.env.PAINEL_USUARIO || '';
const SENHA = process.env.PAINEL_SENHA || '';
const SEGREDO = crypto.createHash('sha256').update('animal-sente:' + USUARIO + ':' + SENHA).digest();
const DURACAO_MS = 1000 * 60 * 60 * 24 * 7; // 7 dias

function assinar(valor) {
  return crypto.createHmac('sha256', SEGREDO).update(valor).digest('hex');
}
function lerCookie(req, nome) {
  const c = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(nome + '='));
  return c ? decodeURIComponent(c.slice(nome.length + 1)) : null;
}
function logado(req) {
  if (!USUARIO || !SENHA) return false;
  const tok = lerCookie(req, 'painel');
  if (!tok) return false;
  const [exp, sig] = tok.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const esperado = assinar(exp);
  return sig.length === esperado.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperado));
}
function exigeLogin(req, res, next) {
  if (logado(req)) return next();
  if (req.originalUrl.startsWith('/api/')) return res.status(401).json({ erro: 'Faça login no painel' });
  return res.redirect('/painel/login');
}
function iguais(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ---------- Uploads ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' })[file.mimetype] || '';
      cb(null, crypto.randomBytes(12).toString('hex') + ext);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024, files: 12 },
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)),
});
function apagarFoto(url) {
  if (!url || !url.startsWith('/uploads/')) return;
  const arq = path.join(UPLOAD_DIR, path.basename(url));
  fs.promises.unlink(arq).catch(() => {});
}

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

// ---------- API pública ----------
const num = (v) => (v === '' || v == null ? null : Number(v));
const txt = (v, max = 5000) => (v == null ? null : String(v).trim().slice(0, max) || null);

app.get('/health', async (req, res) => {
  let banco = 'não configurado';
  if (pool) { try { await db('select 1'); banco = 'ok'; } catch { banco = 'erro'; } }
  res.json({ status: 'ok', db: banco, uploadDir: UPLOAD_DIR, painel: USUARIO && SENHA ? 'configurado' : 'sem login definido', mercadoPago: mp.ativo() ? 'configurado' : 'sem token' });
});

app.get('/api/config', (req, res) => {
  res.json({ pixChave: process.env.PIX_CHAVE || null, pixNome: process.env.PIX_NOME || null, mercadoPago: mp.ativo() });
});

app.get('/api/animais', async (req, res, next) => {
  try {
    const { rows } = await db(`select id, nome, especie, idade, ano_chegada, resumo, valor_mensal, status, foto_principal
      from animais where status <> 'oculto' order by (status = 'esperando') desc, nome`);
    res.json(rows);
  } catch (e) { next(e); }
});

app.get('/api/animais/:id', async (req, res, next) => {
  try {
    const { rows } = await db(`select * from animais where id = $1 and status <> 'oculto'`, [Number(req.params.id) || 0]);
    if (!rows[0]) return res.status(404).json({ erro: 'Animal não encontrado' });
    res.json(rows[0]);
  } catch (e) { next(e); }
});

app.get('/api/kits', async (req, res, next) => {
  try {
    const { rows } = await db(`select id, nome, descricao, foto, valor from kits where visivel order by valor nulls last, nome`);
    res.json(rows);
  } catch (e) { next(e); }
});

const baseUrl = (req) => (process.env.SITE_URL || `https://${req.headers['x-forwarded-host'] || req.headers.host}`).replace(/\/$/, '');
const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || '');

// Atualiza um pedido a partir do status do Mercado Pago; ao confirmar um apadrinhamento, o animal passa a "já tem padrinho"
async function atualizarPedido(pedidoId, status, mpStatus) {
  const { rows } = await db(`update pedidos set status=$1, mp_status=$2 where id=$3 and status <> $1 returning tipo, animal_id`, [status, mpStatus, pedidoId]);
  if (!rows[0]) { await db(`update pedidos set mp_status=$1 where id=$2`, [mpStatus, pedidoId]); return; }
  if (rows[0].tipo === 'apadrinhamento' && status === 'confirmado' && rows[0].animal_id) {
    await db(`update animais set status='apadrinhado' where id=$1 and status='esperando'`, [rows[0].animal_id]);
  }
}
async function sincronizarPedido(p) {
  if (!mp.ativo() || !p.mp_id) return;
  if (p.forma === 'assinatura') {
    const a = await mp.buscarAssinatura(p.mp_id);
    await atualizarPedido(p.id, mp.statusAssinatura(a.status), a.status);
  } else if (p.forma === 'pix_auto') {
    const pg = await mp.buscarPagamento(p.mp_id);
    await atualizarPedido(p.id, mp.statusPagamento(pg.status), pg.status);
  }
}

app.post('/api/pedidos', async (req, res, next) => {
  let pedidoId = null;
  try {
    const b = req.body || {};
    const nome = txt(b.nome, 200);
    const email = txt(b.email, 200);
    const whatsapp = txt(b.whatsapp, 40);
    if (!nome || (!email && !whatsapp)) return res.status(400).json({ erro: 'Informe seu nome e um e-mail ou WhatsApp.' });
    if (email && !emailValido(email)) return res.status(400).json({ erro: 'Confira o e-mail digitado.' });
    const codigo = crypto.randomBytes(12).toString('hex');

    // Apadrinhamento: sempre assinatura mensal no Mercado Pago
    if (b.animal_id) {
      if (!mp.ativo()) return res.status(503).json({ erro: 'O apadrinhamento online ainda não está disponível. Tente mais tarde.' });
      if (!email) return res.status(400).json({ erro: 'Para a assinatura mensal precisamos do seu e-mail.' });
      const { rows } = await db(`select id, nome, valor_mensal from animais where id = $1 and status <> 'oculto'`, [Number(b.animal_id)]);
      const animal = rows[0];
      if (!animal) return res.status(404).json({ erro: 'Animal não encontrado' });
      const minimo = Number(animal.valor_mensal || 0);
      const valor = Math.round(Number(b.valor || minimo) * 100) / 100;
      if (!(valor > 0)) return res.status(400).json({ erro: 'Informe o valor mensal.' });
      if (minimo && valor < minimo) return res.status(400).json({ erro: `O valor mínimo para ${animal.nome} é R$ ${minimo.toFixed(2).replace('.', ',')}.` });
      const ins = await db(`insert into pedidos (tipo, animal_id, item_nome, valor, nome, email, whatsapp, forma, codigo)
        values ('apadrinhamento',$1,$2,$3,$4,$5,$6,'assinatura',$7) returning id`, [animal.id, animal.nome, valor, nome, email, whatsapp, codigo]);
      pedidoId = ins.rows[0].id;
      const a = await mp.criarAssinatura({
        valor, email, referencia: pedidoId,
        motivo: `Apadrinhamento de ${animal.nome} - Santuário Animal Sente`,
        retorno: `${baseUrl(req)}/obrigado.html?pedido=${codigo}`,
      });
      await db(`update pedidos set mp_id=$1, mp_status=$2 where id=$3`, [a.id, a.status, pedidoId]);
      return res.json({ ok: true, tipo: 'assinatura', link: a.link, codigo });
    }

    // Kit ração: Pix com confirmação automática (Mercado Pago) ou Pix manual
    if (b.kit_id) {
      const { rows } = await db(`select id, nome, valor from kits where id = $1 and visivel`, [Number(b.kit_id)]);
      const kit = rows[0];
      if (!kit) return res.status(404).json({ erro: 'Kit não encontrado' });
      const automatico = b.forma !== 'pix_manual' && mp.ativo() && kit.valor;
      if (automatico && !email) return res.status(400).json({ erro: 'Para gerar o Pix precisamos do seu e-mail.' });
      const ins = await db(`insert into pedidos (tipo, kit_id, item_nome, valor, nome, email, whatsapp, forma, codigo)
        values ('kit',$1,$2,$3,$4,$5,$6,$7,$8) returning id`, [kit.id, kit.nome, kit.valor, nome, email, whatsapp, automatico ? 'pix_auto' : 'pix_manual', codigo]);
      pedidoId = ins.rows[0].id;
      if (!automatico) {
        return res.json({ ok: true, tipo: 'pix_manual', codigo, valor: kit.valor, pixChave: process.env.PIX_CHAVE || null, pixNome: process.env.PIX_NOME || null });
      }
      const pix = await mp.criarPix({
        valor: kit.valor, email, nome, referencia: pedidoId,
        descricao: `${kit.nome} - Santuário Animal Sente`,
        notificacao: `${baseUrl(req)}/api/mp/webhook`,
      });
      await db(`update pedidos set mp_id=$1, mp_status=$2 where id=$3`, [pix.id, pix.status, pedidoId]);
      return res.json({ ok: true, tipo: 'pix_auto', codigo, valor: kit.valor, copiaECola: pix.copiaECola, qrBase64: pix.qrBase64 });
    }
    return res.status(400).json({ erro: 'Escolha um animal ou um kit.' });
  } catch (e) {
    if (pedidoId && e.message && e.message.startsWith('Mercado Pago')) {
      console.error(e.message, JSON.stringify(e.detalhes || {}));
      await db(`delete from pedidos where id=$1`, [pedidoId]).catch(() => {});
      return res.status(502).json({ erro: 'Não conseguimos falar com o Mercado Pago agora. Tente de novo em instantes.' });
    }
    next(e);
  }
});

// Status do pedido (para a tela do Pix e a página de obrigado)
app.get('/api/pedidos/:codigo/status', async (req, res, next) => {
  try {
    const { rows } = await db(`select * from pedidos where codigo=$1`, [String(req.params.codigo)]);
    let p = rows[0];
    if (!p) return res.status(404).json({ erro: 'Pedido não encontrado' });
    if (p.status === 'aguardando') {
      await sincronizarPedido(p).catch((e) => console.error('sync', e.message));
      p = (await db(`select * from pedidos where id=$1`, [p.id])).rows[0];
    }
    res.json({ status: p.status, tipo: p.tipo, item: p.item_nome, valor: p.valor });
  } catch (e) { next(e); }
});

// Avisos do Mercado Pago: sempre consultamos a API antes de mudar qualquer status
app.post('/api/mp/webhook', async (req, res) => {
  res.sendStatus(200);
  try {
    const tipo = (req.body && (req.body.type || req.body.topic)) || req.query.type || req.query.topic;
    const id = (req.body && req.body.data && req.body.data.id) || req.query['data.id'] || req.query.id;
    if (!id || !mp.ativo()) return;
    if (tipo === 'payment') {
      const pg = await mp.buscarPagamento(id);
      const ref = Number(pg.external_reference);
      if (ref) await atualizarPedido(ref, mp.statusPagamento(pg.status), pg.status);
    } else if (tipo === 'subscription_preapproval' || tipo === 'preapproval') {
      const a = await mp.buscarAssinatura(id);
      const ref = Number(a.external_reference);
      if (ref) await atualizarPedido(ref, mp.statusAssinatura(a.status), a.status);
    }
  } catch (e) { console.error('webhook', e.message); }
});

// Rede de segurança: a cada 15 min confere pedidos do Mercado Pago ainda aguardando
setInterval(async () => {
  if (!pool || !mp.ativo()) return;
  try {
    const { rows } = await db(`select * from pedidos where status='aguardando' and mp_id is not null and criado_em > now() - interval '30 days'`);
    for (const p of rows) await sincronizarPedido(p).catch((e) => console.error('sync', p.id, e.message));
  } catch (e) { console.error('sync geral', e.message); }
}, 15 * 60 * 1000);

// ---------- Painel ----------
app.get('/painel/login', (req, res) => res.sendFile(path.join(__dirname, 'painel', 'login.html')));
app.post('/painel/login', (req, res) => {
  const { usuario, senha } = req.body || {};
  if (!USUARIO || !SENHA) return res.redirect('/painel/login?erro=config');
  if (iguais(usuario || '', USUARIO) && iguais(senha || '', SENHA)) {
    const exp = String(Date.now() + DURACAO_MS);
    const seguro = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `painel=${exp}.${assinar(exp)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DURACAO_MS / 1000}${seguro}`);
    return res.redirect('/painel');
  }
  return res.redirect('/painel/login?erro=1');
});
app.post('/painel/sair', (req, res) => {
  res.setHeader('Set-Cookie', 'painel=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.redirect('/painel/login');
});
app.get('/painel', exigeLogin, (req, res) => res.sendFile(path.join(__dirname, 'painel', 'index.html')));
app.use('/painel', exigeLogin, express.static(path.join(__dirname, 'painel'), { index: false }));

const admin = express.Router();
admin.use(exigeLogin);

// Animais
const camposAnimal = (b) => [txt(b.nome, 120), txt(b.especie, 80), txt(b.idade, 60), num(b.ano_chegada), txt(b.resumo, 400), txt(b.historia, 10000), num(b.valor_mensal),
  ['esperando', 'apadrinhado', 'oculto'].includes(b.status) ? b.status : 'esperando'];
admin.get('/animais', async (req, res, next) => {
  try { res.json((await db(`select * from animais order by nome`)).rows); } catch (e) { next(e); }
});
admin.post('/animais', async (req, res, next) => {
  try {
    const c = camposAnimal(req.body || {});
    if (!c[0]) return res.status(400).json({ erro: 'Nome é obrigatório' });
    const { rows } = await db(`insert into animais (nome, especie, idade, ano_chegada, resumo, historia, valor_mensal, status)
      values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`, c);
    res.json(rows[0]);
  } catch (e) { next(e); }
});
admin.put('/animais/:id', async (req, res, next) => {
  try {
    const c = camposAnimal(req.body || {});
    if (!c[0]) return res.status(400).json({ erro: 'Nome é obrigatório' });
    const { rows } = await db(`update animais set nome=$1, especie=$2, idade=$3, ano_chegada=$4, resumo=$5, historia=$6, valor_mensal=$7, status=$8
      where id=$9 returning *`, [...c, Number(req.params.id)]);
    if (!rows[0]) return res.status(404).json({ erro: 'Não encontrado' });
    res.json(rows[0]);
  } catch (e) { next(e); }
});
admin.delete('/animais/:id', async (req, res, next) => {
  try {
    const { rows } = await db(`delete from animais where id=$1 returning foto_principal, fotos`, [Number(req.params.id)]);
    if (rows[0]) { apagarFoto(rows[0].foto_principal); rows[0].fotos.forEach(apagarFoto); }
    res.json({ ok: true });
  } catch (e) { next(e); }
});
admin.post('/animais/:id/fotos', upload.array('fotos', 12), async (req, res, next) => {
  try {
    const urls = (req.files || []).map((f) => '/uploads/' + f.filename);
    if (!urls.length) return res.status(400).json({ erro: 'Envie fotos JPG, PNG ou WEBP de até 8 MB' });
    const { rows } = await db(`update animais set fotos = fotos || $1::text[], foto_principal = coalesce(foto_principal, $2)
      where id=$3 returning *`, [urls, urls[0], Number(req.params.id)]);
    if (!rows[0]) { urls.forEach(apagarFoto); return res.status(404).json({ erro: 'Não encontrado' }); }
    res.json(rows[0]);
  } catch (e) { next(e); }
});
admin.post('/animais/:id/principal', async (req, res, next) => {
  try {
    const { rows } = await db(`update animais set foto_principal=$1 where id=$2 and $1 = any(fotos) returning *`, [req.body.url, Number(req.params.id)]);
    res.json(rows[0] || {});
  } catch (e) { next(e); }
});
admin.post('/animais/:id/remover-foto', async (req, res, next) => {
  try {
    const url = req.body.url;
    const { rows } = await db(`update animais set fotos = array_remove(fotos, $1),
      foto_principal = case when foto_principal = $1 then (array_remove(fotos, $1))[1] else foto_principal end
      where id=$2 and $1 = any(fotos) returning *`, [url, Number(req.params.id)]);
    if (rows[0]) apagarFoto(url);
    res.json(rows[0] || {});
  } catch (e) { next(e); }
});

// Kits
const camposKit = (b) => [txt(b.nome, 120), txt(b.descricao, 600), num(b.valor), b.visivel === false || b.visivel === 'false' ? false : true];
admin.get('/kits', async (req, res, next) => {
  try { res.json((await db(`select * from kits order by nome`)).rows); } catch (e) { next(e); }
});
admin.post('/kits', async (req, res, next) => {
  try {
    const c = camposKit(req.body || {});
    if (!c[0]) return res.status(400).json({ erro: 'Nome é obrigatório' });
    res.json((await db(`insert into kits (nome, descricao, valor, visivel) values ($1,$2,$3,$4) returning *`, c)).rows[0]);
  } catch (e) { next(e); }
});
admin.put('/kits/:id', async (req, res, next) => {
  try {
    const c = camposKit(req.body || {});
    if (!c[0]) return res.status(400).json({ erro: 'Nome é obrigatório' });
    const { rows } = await db(`update kits set nome=$1, descricao=$2, valor=$3, visivel=$4 where id=$5 returning *`, [...c, Number(req.params.id)]);
    res.json(rows[0] || {});
  } catch (e) { next(e); }
});
admin.delete('/kits/:id', async (req, res, next) => {
  try {
    const { rows } = await db(`delete from kits where id=$1 returning foto`, [Number(req.params.id)]);
    if (rows[0]) apagarFoto(rows[0].foto);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
admin.post('/kits/:id/foto', upload.single('foto'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ erro: 'Envie uma foto JPG, PNG ou WEBP de até 8 MB' });
    const url = '/uploads/' + req.file.filename;
    const antigo = await db(`select foto from kits where id=$1`, [Number(req.params.id)]);
    const { rows } = await db(`update kits set foto=$1 where id=$2 returning *`, [url, Number(req.params.id)]);
    if (!rows[0]) { apagarFoto(url); return res.status(404).json({ erro: 'Não encontrado' }); }
    if (antigo.rows[0]) apagarFoto(antigo.rows[0].foto);
    res.json(rows[0]);
  } catch (e) { next(e); }
});

// Pedidos
admin.get('/pedidos', async (req, res, next) => {
  try { res.json((await db(`select * from pedidos order by criado_em desc limit 500`)).rows); } catch (e) { next(e); }
});
admin.put('/pedidos/:id', async (req, res, next) => {
  try {
    const status = req.body.status;
    if (!['aguardando', 'confirmado', 'cancelado'].includes(status)) return res.status(400).json({ erro: 'Status inválido' });
    res.json((await db(`update pedidos set status=$1 where id=$2 returning *`, [status, Number(req.params.id)])).rows[0] || {});
  } catch (e) { next(e); }
});

app.use('/api/admin', admin);

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  console.error(err);
  if (err instanceof multer.MulterError) return res.status(400).json({ erro: 'Foto grande demais (máx. 8 MB) ou fotos demais.' });
  res.status(500).json({ erro: 'Erro interno. Tente de novo.' });
});

migrar()
  .catch((e) => console.error('Falha ao criar tabelas:', e))
  .finally(() => app.listen(PORT, () => console.log(`Santuário Animal Sente na porta ${PORT}`)));
