/**
 * Avisos da liturgia (pedido do João, 02/12/2026): item da liturgia como Louvor, Passagem e Coral,
 * com imagens. No Painel do Live cada imagem vira um cartão: tocar mostra no Projetor, na TV e na
 * página /Avisos do OBS (fonte própria, por cima da legenda); tocar de novo tira. Sem temporizador:
 * isso é dos cartazes da espera (lib/cartazes.js), uma coisa distinta.
 *
 * O item guarda só os ids das imagens, na ordem dos cartões:
 *   { tipo: "aviso", titulo: "Avisos", imagens: [12, 13] }
 * As imagens ficam na tabela `avisos_imagens` do Cultos.sqlite (que já tem backup diário).
 *
 * Rotas:
 *   POST /avisos/imagens          corpo = a imagem em binário (JPG, PNG ou WebP) → { id }
 *   GET  /avisos/imagens/:id      a imagem (imutável: trocar é enviar outra)
 */
const express = require("express");
const { tipoDaImagem, MAX_BYTES } = require("./cartazes");

const MAX_IMAGENS = 40;

function garantirTabelaAvisos(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS avisos_imagens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mime TEXT NOT NULL,
    imagem BLOB NOT NULL,
    criado_em TEXT NOT NULL
  )`);
}

const idValido = (v) => (/^\d{1,9}$/.test(String(v)) && Number(v) > 0 ? Number(v) : 0);

/**
 * Normaliza o item de avisos antes de gravar. `existe(id)` diz se a imagem está no banco.
 * Devolve { erro } ou o item limpo.
 */
function normalizarAviso(item, existe = () => true) {
  const titulo = String(item.titulo || "").replace(/\s+/g, " ").trim().slice(0, 80) || "Avisos";
  if (!Array.isArray(item.imagens)) return { erro: "Adicione ao menos uma imagem ao aviso." };
  const imagens = item.imagens.map(idValido);
  if (!imagens.length) return { erro: "Adicione ao menos uma imagem ao aviso." };
  if (imagens.length > MAX_IMAGENS) return { erro: `O aviso aceita até ${MAX_IMAGENS} imagens.` };
  if (imagens.some((id) => !id || !existe(id))) return { erro: "Uma das imagens do aviso não foi encontrada. Envie de novo." };
  return { tipo: "aviso", titulo, imagens };
}

function rotasAvisos(app, { abrirBanco }) {
  const comBanco = (readonly, fn) => {
    const db = abrirBanco(readonly);
    try { return fn(db); } finally { db.close(); }
  };

  app.get("/avisos/imagens/:id", (req, res) => {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).end();
    try {
      const c = comBanco(true, (db) => db.prepare("SELECT mime, imagem FROM avisos_imagens WHERE id = ?").get(id));
      if (!c) return res.status(404).end();
      res.setHeader("Content-Type", c.mime);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.send(c.imagem);
    } catch (e) {
      res.status(500).end();
    }
  });

  app.post("/avisos/imagens", express.raw({ type: () => true, limit: MAX_BYTES }), (req, res) => {
    const mime = tipoDaImagem(req.body);
    if (!mime) return res.status(400).json({ error: "Envie a imagem em JPG, PNG ou WebP." });
    try {
      const id = comBanco(false, (db) => db.prepare(
        "INSERT INTO avisos_imagens (mime, imagem, criado_em) VALUES (?, ?, ?)"
      ).run(mime, req.body, new Date().toISOString()).lastInsertRowid);
      res.json({ ok: true, id: Number(id) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Imagem acima do limite: resposta legível em vez da página de erro do Express
  app.use("/avisos", (err, _req, res, next) => {
    if (err && err.type === "entity.too.large") {
      return res.status(413).json({ error: `A imagem passa de ${MAX_BYTES / 1024 / 1024} MB. Exporte menor e tente de novo.` });
    }
    next(err);
  });
}

module.exports = { garantirTabelaAvisos, normalizarAviso, rotasAvisos, MAX_IMAGENS };
