# Santuário Animal Sente

Site e painel interno do Santuário Animal Sente (Node/Express + Postgres, hospedado no Railway).

## Variáveis de ambiente
- `DATABASE_URL` — Postgres do Railway
- `UPLOAD_DIR` — pasta das fotos dos animais (volume do Railway, ex.: `/data/uploads`)
- `PORT` — definida pelo Railway

## Rodar local
```
npm install
npm run dev
```

## Painel interno
Acesse `/painel`. Login único, definido nas variáveis do Railway:
- `PAINEL_USUARIO` e `PAINEL_SENHA` — login do painel
- `PIX_CHAVE` (e opcional `PIX_NOME`) — chave Pix mostrada depois do formulário

No painel: cadastro de animais (com fotos), kits ração e a lista de pedidos (apadrinhamentos e kits) com status aguardando Pix / confirmado / cancelado.

## Mercado Pago
- `MP_ACCESS_TOKEN` — Access Token de produção da aplicação do santuário (compartilhada com a conta do desenvolvedor)
- Kits: Pix com confirmação automática (QR Code + copia e cola) ou Pix manual (`PIX_CHAVE`)
- Apadrinhamento: sempre assinatura mensal no Mercado Pago, valor ≥ valor do animal. Ao confirmar, o animal passa para "já tem padrinho".
- Confirmação: webhook em `/api/mp/webhook` (Pix envia sozinho; para assinaturas, cadastre a URL em Suas integrações › Webhooks › Planos e assinaturas), conferência ao voltar para `/obrigado.html` e sincronização a cada 15 min.
