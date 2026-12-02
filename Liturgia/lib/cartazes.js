/**
 * Cartazes da espera da transmissão (pedido do André/pastor, 02/12/2026; desenho aprovado pelo João).
 *
 * A Liturgia guarda cada cartaz (imagem + período) no Cultos.sqlite, que já tem backup diário.
 * A tela /Cartazes do Live, posta como fonte de navegador no espaço de cartaz da cena de espera
 * do OBS, pede os vigentes do dia e os alterna. O cartaz sai sozinho depois do fim do período.
 *
 * Rotas:
 *   GET    /cartazes              → { hoje, cartazes: [{ id, titulo, inicio, fim, vigente, imagem }] }
 *   GET    /cartazes?vigentes=1   → só os do dia (o que o Live alterna)
 *   GET    /cartazes/:id/imagem   → a imagem (imutável: trocar a arte é excluir e cadastrar de novo)
 *   POST   /cartazes?titulo=&inicio=&fim=   corpo = a imagem em binário (JPG, PNG ou WebP)
 *   PUT    /cartazes/:id          { titulo, inicio, fim }
 *   DELETE /cartazes/:id
 */
const express = require("express");

const MAX_BYTES = 8 * 1024 * 1024;
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;

function garantirTabela(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS cartazes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo TEXT NOT NULL,
    inicio TEXT NOT NULL,
    fim TEXT NOT NULL,
    mime TEXT NOT NULL,
    imagem BLOB NOT NULL,
    criado_em TEXT NOT NULL
  )`);
}

/**
 * Tipo pela assinatura do arquivo, não pelo cabeçalho que o navegador mandou. Confere também o fim
 * do arquivo (JPEG termina em FFD9, PNG no bloco IEND, WebP tem o tamanho do RIFF), para recusar
 * arte truncada no envio. Não decodifica a imagem inteira: o formulário confere isso no navegador.
 */
function tipoDaImagem(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const fim = buf.subarray(Math.max(0, buf.length - 2048));
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return fim.includes(Buffer.from([0xff, 0xd9])) ? "image/jpeg" : null;
  }
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return fim.includes(Buffer.from("IEND")) ? "image/png" : null;
  }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return buf.readUInt32LE(4) + 8 <= buf.length ? "image/webp" : null;
  }
  return null;
}

const dataValida = (d) => RE_DATA.test(d) && !isNaN(Date.parse(d)) && new Date(d + "T12:00:00Z").toISOString().slice(0, 10) === d;

/**
 * Confere título e período. `novo` exige que o cartaz ainda vá aparecer (fim de hoje em diante).
 * Devolve { erro } ou { titulo, inicio, fim }.
 */
function validarPeriodo({ titulo, inicio, fim }, hoje, { novo = false } = {}) {
  const t = String(titulo || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const ini = String(inicio || hoje);
  const fin = String(fim || "");
  if (!t) return { erro: "Informe o nome do cartaz." };
  if (!dataValida(ini) || !dataValida(fin)) return { erro: "Informe as datas de início e de fim." };
  if (fin < ini) return { erro: "O fim não pode ser antes do início." };
  if (novo && fin < hoje) return { erro: "O fim precisa ser hoje ou uma data futura." };
  return { titulo: t, inicio: ini, fim: fin };
}

const vigente = (c, hoje) => c.inicio <= hoje && hoje <= c.fim;

function listar(db, hoje, { soVigentes = false } = {}) {
  const linhas = db.prepare("SELECT id, titulo, inicio, fim FROM cartazes ORDER BY inicio, id").all();
  return linhas
    .map((c) => ({ ...c, vigente: vigente(c, hoje), imagem: `/cartazes/${c.id}/imagem` }))
    .filter((c) => !soVigentes || c.vigente);
}

/** Registra as rotas no app. `abrirBanco(readonly)` devolve uma conexão; `hoje()` dá "AAAA-MM-DD" na igreja. */
function rotasCartazes(app, { abrirBanco, hoje }) {
  const comBanco = (readonly, fn) => {
    const db = abrirBanco(readonly);
    try { return fn(db); } finally { db.close(); }
  };
  const idValido = (v) => /^\d+$/.test(String(v)) ? Number(v) : null;

  app.get("/cartazes", (req, res) => {
    try {
      const h = hoje();
      const soVigentes = ["1", "true"].includes(String(req.query.vigentes));
      res.setHeader("Cache-Control", "no-store");
      res.json({ hoje: h, cartazes: comBanco(true, (db) => listar(db, h, { soVigentes })) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/cartazes/:id/imagem", (req, res) => {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).end();
    try {
      const c = comBanco(true, (db) => db.prepare("SELECT mime, imagem FROM cartazes WHERE id = ?").get(id));
      if (!c) return res.status(404).end();
      res.setHeader("Content-Type", c.mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.send(c.imagem);
    } catch (e) {
      res.status(500).end();
    }
  });

  app.post(
    "/cartazes",
    express.raw({ type: () => true, limit: MAX_BYTES }),
    (req, res) => {
      const h = hoje();
      const periodo = validarPeriodo(req.query, h, { novo: true });
      if (periodo.erro) return res.status(400).json({ error: periodo.erro });
      const mime = tipoDaImagem(req.body);
      if (!mime) return res.status(400).json({ error: "Envie a arte em JPG, PNG ou WebP." });
      try {
        const id = comBanco(false, (db) => db.prepare(
          "INSERT INTO cartazes (titulo, inicio, fim, mime, imagem, criado_em) VALUES (?, ?, ?, ?, ?, ?)"
        ).run(periodo.titulo, periodo.inicio, periodo.fim, mime, req.body, new Date().toISOString()).lastInsertRowid);
        res.json({ ok: true, id: Number(id), ...periodo, vigente: vigente(periodo, h) });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    }
  );

  app.put("/cartazes/:id", (req, res) => {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).json({ error: "Cartaz não encontrado." });
    const periodo = validarPeriodo(req.body || {}, hoje());
    if (periodo.erro) return res.status(400).json({ error: periodo.erro });
    try {
      const n = comBanco(false, (db) => db.prepare("UPDATE cartazes SET titulo = ?, inicio = ?, fim = ? WHERE id = ?")
        .run(periodo.titulo, periodo.inicio, periodo.fim, id).changes);
      if (!n) return res.status(404).json({ error: "Cartaz não encontrado." });
      res.json({ ok: true, id, ...periodo });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/cartazes/:id", (req, res) => {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).json({ error: "Cartaz não encontrado." });
    try {
      const n = comBanco(false, (db) => db.prepare("DELETE FROM cartazes WHERE id = ?").run(id).changes);
      if (!n) return res.status(404).json({ error: "Cartaz não encontrado." });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Arte acima do limite: resposta legível em vez da página de erro do Express
  app.use("/cartazes", (err, _req, res, next) => {
    if (err && err.type === "entity.too.large") {
      return res.status(413).json({ error: `A arte passa de ${MAX_BYTES / 1024 / 1024} MB. Exporte menor e tente de novo.` });
    }
    next(err);
  });
}

module.exports = { garantirTabela, tipoDaImagem, validarPeriodo, vigente, listar, rotasCartazes, MAX_BYTES };
