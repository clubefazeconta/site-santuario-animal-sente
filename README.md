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
