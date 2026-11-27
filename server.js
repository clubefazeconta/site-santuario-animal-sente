const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { Pool } = require('pg');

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
  res.json({ status: 'ok', db: banco, uploadDir: UPLOAD_DIR, painel: USUARIO && SENHA ? 'configurado' : 'sem login definido' });
});

app.get('/api/config', (req, res) => {
  res.json({ pixChave: process.env.PIX_CHAVE || null, pixNome: process.env.PIX_NOME || null });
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

app.post('/api/pedidos', async (req, res, next) => {
  try {
    const b = req.body || {};
    const nome = txt(b.nome, 200);
    const email = txt(b.email, 200);
    const whatsapp = txt(b.whatsapp, 40);
    if (!nome || (!email && !whatsapp)) return res.status(400).json({ erro: 'Informe seu nome e um e-mail ou WhatsApp.' });
    let tipo, animal_id = null, kit_id = null, item_nome, valor;
    if (b.animal_id) {
      const { rows } = await db(`select id, nome, valor_mensal from animais where id = $1 and status <> 'oculto'`, [Number(b.animal_id)]);
      if (!rows[0]) return res.status(404).json({ erro: 'Animal não encontrado' });
      tipo = 'apadrinhamento'; animal_id = rows[0].id; item_nome = rows[0].nome; valor = rows[0].valor_mensal;
    } else if (b.kit_id) {
      const { rows } = await db(`select id, nome, valor from kits where id = $1 and visivel`, [Number(b.kit_id)]);
      if (!rows[0]) return res.status(404).json({ erro: 'Kit não encontrado' });
      tipo = 'kit'; kit_id = rows[0].id; item_nome = rows[0].nome; valor = rows[0].valor;
    } else return res.status(400).json({ erro: 'Escolha um animal ou um kit.' });
    const { rows } = await db(`insert into pedidos (tipo, animal_id, kit_id, item_nome, valor, nome, email, whatsapp)
      values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, valor`, [tipo, animal_id, kit_id, item_nome, valor, nome, email, whatsapp]);
    res.json({ ok: true, id: rows[0].id, valor: rows[0].valor, pixChave: process.env.PIX_CHAVE || null, pixNome: process.env.PIX_NOME || null });
  } catch (e) { next(e); }
});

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
