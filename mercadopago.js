// Integração com a API do Mercado Pago (Pix com confirmação automática e assinaturas)
const crypto = require('crypto');

const API = process.env.MP_API_URL || 'https://api.mercadopago.com';
const token = () => process.env.MP_ACCESS_TOKEN || '';
const ativo = () => Boolean(token());

async function chamar(metodo, caminho, corpo) {
  const headers = { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' };
  if (metodo === 'POST') headers['X-Idempotency-Key'] = crypto.randomUUID();
  const r = await fetch(API + caminho, { method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = dados.message || dados.error || `HTTP ${r.status}`;
    const e = new Error(`Mercado Pago: ${msg}`);
    e.status = r.status;
    e.detalhes = dados;
    throw e;
  }
  return dados;
}

// Pix avulso (kit ração): devolve QR Code e copia-e-cola
async function criarPix({ valor, descricao, email, nome, referencia, notificacao }) {
  const p = await chamar('POST', '/v1/payments', {
    transaction_amount: Number(valor),
    description: descricao,
    payment_method_id: 'pix',
    external_reference: String(referencia),
    notification_url: notificacao,
    date_of_expiration: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().replace('Z', '-00:00'),
    payer: { email, first_name: (nome || '').split(' ')[0] || undefined },
  });
  const td = (p.point_of_interaction && p.point_of_interaction.transaction_data) || {};
  return { id: String(p.id), status: p.status, copiaECola: td.qr_code, qrBase64: td.qr_code_base64 };
}

// Assinatura mensal (apadrinhamento): devolve o link do checkout do Mercado Pago
async function criarAssinatura({ valor, motivo, email, referencia, retorno }) {
  const a = await chamar('POST', '/preapproval', {
    reason: motivo,
    external_reference: String(referencia),
    payer_email: email,
    back_url: retorno,
    status: 'pending',
    auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: Number(valor), currency_id: 'BRL' },
  });
  return { id: String(a.id), status: a.status, link: a.init_point };
}

const buscarPagamento = (id) => chamar('GET', `/v1/payments/${encodeURIComponent(id)}`);
const buscarAssinatura = (id) => chamar('GET', `/preapproval/${encodeURIComponent(id)}`);

// Traduz o status do Mercado Pago para o status do pedido no painel
function statusPagamento(s) {
  if (s === 'approved') return 'confirmado';
  if (['rejected', 'cancelled', 'refunded', 'charged_back'].includes(s)) return 'cancelado';
  return 'aguardando';
}
function statusAssinatura(s) {
  if (s === 'authorized') return 'confirmado';
  if (s === 'cancelled') return 'cancelado';
  return 'aguardando'; // pending, paused
}

module.exports = { ativo, criarPix, criarAssinatura, buscarPagamento, buscarAssinatura, statusPagamento, statusAssinatura };
