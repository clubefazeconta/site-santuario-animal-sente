const express = require('express');
const path = require('path');
const fs = require('fs');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

// Pasta das fotos: no Railway aponta para o volume montado (ex.: /data/uploads)
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : null;

app.use(express.json());
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', async (req, res) => {
  let db = 'não configurado';
  if (pool) {
    try { await pool.query('select 1'); db = 'ok'; }
    catch (e) { db = 'erro'; }
  }
  res.json({ status: 'ok', db, uploadDir: UPLOAD_DIR });
});

app.listen(PORT, () => console.log(`Santuário Animal Sente rodando na porta ${PORT}`));
