const express = require("express");
const app = express();
const http = require("http").createServer(app);
const { Server } = require("socket.io");
const session = require("express-session");
const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");
const cors = require("cors");

// Lê o arquivo .env
require("dotenv").config({ path: path.join(__dirname, ".env") });

// A Liturgia já usa a 3000, logo este servidor local deverá usar a 3001
const PORT = process.env.PORT || 3001;

// Configurar as variáveis globais para o Front-End importadas do `.env`
// Se estiver rodando o Socket no mesmo Node, ele chamará a mesma máquina sem precisar informar domínio complexo
app.locals.SOCKET_SERVER = process.env.SOCKET_SERVER || "http://localhost:3000";
app.locals.SOCKET_NAMESPACE = process.env.SOCKET_NAMESPACE || "IPE.Transmissão";

// app.locals.CULTOS_URL será internalizado para suportar a variável CULTOS_DIR (busca local primeiro)
app.locals.CULTOS_URL = "/api/cultos";

// OBS WebSocket (usado pelo monitor de áudio)
app.locals.obsWsHost = process.env.OBS_WS_HOST || "localhost";
app.locals.obsWsPort = process.env.OBS_WS_PORT || "4455";
app.locals.obsWsPass = process.env.OBS_WS_PASS || "";

// Socket.IO auth (SEC-001) — pre-shared token + grace period + bypass quente
const SOCKET_TOKEN = process.env.SOCKET_TOKEN || "";
const SOCKET_AUTH_GRACE_UNTIL = process.env.SOCKET_AUTH_GRACE_UNTIL || "";
const SOCKET_SCHEMA_MODE = process.env.SOCKET_SCHEMA_MODE || "warn";
const SOCKET_AUTH_BYPASS_FILE = process.env.SOCKET_AUTH_BYPASS_FILE || "/tmp/ipe-bypass-auth";
app.locals.SOCKET_TOKEN = SOCKET_TOKEN;
if (!SOCKET_TOKEN) console.warn("[socket] SOCKET_TOKEN ausente — qualquer conexao sera autorizada (modo legacy)");

// Cache do estado do bypass file para reduzir IO no handshake
let bypassCache = { mtime: 0, present: false };
function isBypassActive() {
  const now = Date.now();
  if (now - bypassCache.mtime < 2000) return bypassCache.present;
  bypassCache = { mtime: now, present: fs.existsSync(SOCKET_AUTH_BYPASS_FILE) };
  return bypassCache.present;
}

function isWithinGrace() {
  if (!SOCKET_AUTH_GRACE_UNTIL) return false;
  const until = new Date(SOCKET_AUTH_GRACE_UNTIL).getTime();
  if (Number.isNaN(until)) return false;
  return Date.now() < until;
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Exposição das Subpastas Essenciais (CSS, Scripts e libs)
app.use(express.static(path.join(__dirname, "public"), { index: false })); // Segurança: Expor apenas os arquivos da pasta /public/

// Middlewares Modernos
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: "ipe-live-secret-key-12345",
    resave: false,
    saveUninitialized: true,
  }),
);

// ==========================================
// EVENTOS (decisão do João, 21/11/2026)
// ==========================================
// Retiro, conferência… com liturgia e projeção próprias, ao mesmo tempo que o culto.
// Painel e telas do evento abrem com `?evento=retiro-de-casais`: a liturgia vem de
// "AAAA-MM-DD@retiro-de-casais" e o Socket usa o canal "<SOCKET_NAMESPACE>@retiro-de-casais",
// então um Painel não mexe nas telas do outro. Sem `?evento`, tudo como sempre: o culto da igreja.
const RE_EVENTO = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const eventoDaQuery = (q) => (typeof q === "string" && q.length <= 40 && RE_EVENTO.test(q) ? q : "");
app.use((req, res, next) => {
  const evento = eventoDaQuery(req.query.evento);
  res.locals.EVENTO = evento;
  res.locals.SOCKET_CANAL = evento ? `${app.locals.SOCKET_NAMESPACE}@${evento}` : app.locals.SOCKET_NAMESPACE;
  next();
});

// ==========================================
// FUNÇÕES HELPERS DO ANTIGO `dados.php`
// ==========================================
const getBibliaDb = (req) => {
  let bibliaName =
    req.session.biblia || "Almeida Revista e Atualizada - ARA.sqlite";
  // Proteção de path
  bibliaName = path.basename(bibliaName);
  return new Database(path.join(__dirname, "database", "Biblias", bibliaName), {
    readonly: true,
  });
};

const getArquivosBiblia = () => {
  return fs
    .readdirSync(path.join(__dirname, "database", "Biblias"))
    .filter((f) => f.endsWith(".sqlite"))
    .sort();
};

// ==========================================
// ROTEAMENTO (SUBSTITUI OS ARQUIVOS .PHP)
// ==========================================

// Interceptador para permitir carregar json do diretório local (CULTOS_DIR) ou da URL (CULTOS_URL)
app.get("/api/cultos/:arquivo", (req, res) => {
  const arquivo = req.params.arquivo;
  const cultosDir = process.env.CULTOS_DIR;
  const fallbackUrl = process.env.CULTOS_URL || "/Liturgia/cultos";

  if (cultosDir) {
    const filePath = path.join(cultosDir, arquivo);
    if (fs.existsSync(filePath)) {
      return res.sendFile(filePath);
    }
  }

  // Fallback - Redireciona para baixar da URL original
  res.redirect(`${fallbackUrl}/${arquivo}${req.query.vozes === "1" ? "?vozes=1" : ""}`);
});

// Lista dos cultos cadastrados ("AAAA-MM-DD.json"): do diretório local, se houver; senão, da Liturgia.
// O Painel usa para oferecer o próximo culto quando a data aberta não tem liturgia.
app.get("/api/cultos", async (_req, res) => {
  const cultosDir = process.env.CULTOS_DIR;
  const fallbackUrl = process.env.CULTOS_URL || "/Liturgia/cultos";
  // Culto da igreja ("AAAA-MM-DD.json") e de evento ("AAAA-MM-DD@slug.json"); o Painel filtra o seu.
  const ehCulto = (f) => /^\d{4}-\d{2}-\d{2}(?:@[a-z0-9]+(?:-[a-z0-9]+)*)?\.json$/.test(String(f));
  const locais = cultosDir && fs.existsSync(cultosDir) ? fs.readdirSync(cultosDir).filter(ehCulto) : [];
  if (!locais.length) return res.redirect(fallbackUrl);
  // Mesma fonte da leitura de cada culto: o local primeiro, e a Liturgia remota para o resto.
  let remotos = [];
  if (/^https?:\/\//.test(fallbackUrl)) {
    try {
      const r = await fetch(fallbackUrl, { signal: AbortSignal.timeout(4000) });
      if (r.ok) remotos = (await r.json()).filter(ehCulto);
    } catch (e) {
      console.error("[api/cultos] lista remota indisponível:", e.message);
    }
  }
  res.json([...new Set([...locais, ...remotos])].sort().reverse());
});

// Nomes dos eventos como foram digitados na Liturgia ({ nomes: { slug: "ECC 2027" } }), para a
// faixa do Painel. Vem do GET /eventos da mesma Liturgia de CULTOS_URL; sem ela, lista vazia
// e o Painel mostra o slug legível.
app.get("/api/eventos", (_req, res) => {
  const fallbackUrl = process.env.CULTOS_URL || "";
  if (!/^https?:\/\/.+\/Cultos\/?$/i.test(fallbackUrl)) return res.json({ nomes: {} });
  res.redirect(fallbackUrl.replace(/\/Cultos\/?$/i, "/eventos"));
});

// Cartazes vigentes da espera da transmissão, cadastrados na Liturgia de CULTOS_URL
// (GET /cartazes?vigentes=1). Sem Liturgia remota, lista vazia: a tela /Cartazes fica transparente.
app.get("/api/cartazes", (_req, res) => {
  const fallbackUrl = process.env.CULTOS_URL || "";
  if (!/^https?:\/\/.+\/Cultos\/?$/i.test(fallbackUrl)) return res.json({ cartazes: [] });
  res.redirect(fallbackUrl.replace(/\/Cultos\/?$/i, "/cartazes?vigentes=1"));
});

app.get("/", (req, res) => res.redirect("/Painel"));

// 1. Painel Administrativo de Controle O.B.S./Tela
app.get("/Painel", (req, res) => {
  // Caso a Bíblia seja alternada pelo Dropdown
  if (req.query.biblia) {
    req.session.biblia = req.query.biblia;
  }
  const currentBiblia =
    req.session.biblia || "Almeida Revista e Atualizada - ARA.sqlite";

  try {
    const db = getBibliaDb(req);
    const arquivos = getArquivosBiblia();

    // Consulta todos os livros e limites de capitulos
    const stmt = db.prepare(
      "SELECT verse.book_id as id, book.name, max(verse.chapter) as capitulos FROM verse INNER JOIN book ON (verse.book_id = book.id) GROUP BY verse.book_id",
    );
    const livros = stmt.all();
    db.close();

    // Flag para alternar recursos do OBS Studio
    const painelOBS = Object.keys(req.query).includes("painelOBS");

    res.render("Painel", {
      livros,
      arquivos,
      currentBiblia,
      painelOBS,
    });
  } catch (e) {
    console.error("Erro na rota Painel:", e);
    // Versão gravada na sessão que não abre não pode prender o operador: volta à padrão.
    delete req.session.biblia;
    res.status(500).render("Erro", {
      titulo: "Não consegui abrir a Bíblia",
      texto: "Recarregue o Painel. Se continuar, avise quem cuida do sistema.",
    });
  }
});

// 2. Bíblia (O Pop-up de Versículos de Capítulo)
app.get("/Biblia", (req, res) => {
  // Quando ele clica num botão de buscar capitulo, definimos a sessão para garantir leitura!
  if (req.query.biblia) req.session.biblia = req.query.biblia;

  const nomeLivro = req.query.nomeLivro || "";
  const livro = parseInt(req.query.livro) || 0;
  const capitulo = parseInt(req.query.capitulo) || 0;
  const biblia =
    req.session.biblia || "Almeida Revista e Atualizada - ARA.sqlite";

  try {
    const db = getBibliaDb(req);

    // Busca os versículos do capítulo
    const stmt = db.prepare(
      "SELECT book.name, verse.verse, verse.text FROM verse INNER JOIN book on (verse.book_id=book.id) WHERE verse.book_id=? AND verse.chapter=?",
    );
    const versiculos = stmt.all(livro, capitulo);

    // Busca informações de navegação
    const stmtMaxCap = db.prepare(
      "SELECT MAX(verse.chapter) as maxCapitulo FROM verse WHERE verse.book_id=?",
    );
    const { maxCapitulo } = stmtMaxCap.get(livro);

    const stmtLivros = db.prepare(
      "SELECT id, name FROM book WHERE id IN (?, ?) ORDER BY id",
    );
    const livrosNav = stmtLivros.all(livro - 1, livro + 1);

    let livroAnterior = livrosNav.find((l) => l.id === livro - 1) || null;
    let livroProximo = livrosNav.find((l) => l.id === livro + 1) || null;

    // Último capítulo do livro anterior (para navegar ao final dele)
    let maxCapituloAnterior = 0;
    if (livroAnterior) {
      const r = stmtMaxCap.get(livroAnterior.id);
      maxCapituloAnterior = r ? r.maxCapitulo : 1;
    }

    db.close();

    res.render("Biblia", {
      nomeLivro,
      livro,
      capitulo,
      maxCapitulo,
      versiculos,
      biblia,
      livroAnterior,
      livroProximo,
      maxCapituloAnterior,
    });
  } catch (e) {
    console.error("Erro na rota Biblia:", e);
    delete req.session.biblia;
    res.status(500).render("Erro", {
      titulo: "Não consegui abrir esta versão da Bíblia",
      texto: "Escolha a versão de novo no Painel. Se continuar, avise quem cuida do sistema.",
    });
  }
});

// 3. Telas de Projeção / Multi-Telas
app.get("/Projetor", (req, res) => {
  const telaPrincipal = Object.keys(req.query).includes("telaPrincipal");
  res.render("Projetor", { telaPrincipal });
});

app.get("/Televisao", (req, res) => {
  const telaPrincipal = Object.keys(req.query).includes("telaPrincipal");
  res.render("Televisao", { telaPrincipal });
});

app.get("/Legendas", (req, res) => res.render("Legendas"));
// Fonte de navegador do OBS no espaço do cartaz da cena de espera (public/js/Cartazes.js)
app.get("/Cartazes", (req, res) => res.render("Cartazes"));
// Fonte de navegador do OBS por cima da legenda: as imagens dos avisos da liturgia (public/js/Avisos.js)
app.get("/Avisos", (req, res) => res.render("Avisos"));
app.get("/LegendasAoVivo", (req, res) => res.render("LegendasAoVivo"));

// 5. Monitor de Áudio (OBS WebSocket)
app.get("/Audio", (req, res) => res.render("Audio"));

// 4. API Utilitária: Retornar Relógio Servidor
app.get(["/Hora.php", "/Hora"], (req, res) => {
  const data = new Date();
  res.json({
    hora: data.toTimeString().slice(0, 8),
    data: data.toISOString().slice(0, 10),
    fuso: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
});

// 5. Integração com o Link da Live no seu Canal
app.get("/Chat.php", (req, res) => {
  // Opcional: Aqui podíamos replicar o logic para ver a API do youtube!
  // Ele procurava seu live_chat diretamente no canal da church.
  const channelId = "UCIjAWGccTvvw9QW0r_6ZY4A";
  const liveUrl = `https://www.youtube.com/channel/${channelId}/live`;
  // Encaminhando de base (futuramente você implementa log de crawler mais sofisticado se necessário)
  res.redirect(liveUrl);
});

// ==========================================
// SOCKET.IO EMBUTIDO (ANTIGO CHAT.JS)
// ==========================================
const io = new Server(http, {
  cors: {
    origin: [
      "http://transmissao",
      "http://localhost",
      "http://localhost:8080",
      "http://192.168.1.43",
      "http://10.0.0.253",
      "https://ipe.live.test",
    ],
  },
});

// Auth middleware Socket.IO (SEC-001)
io.use((socket, next) => {
  const ip = socket.handshake.address;
  const token = socket.handshake.auth && socket.handshake.auth.token;
  const tokenStatus = token ? "[present]" : "[missing]";

  if (isBypassActive()) {
    console.warn(`[socket][bypass] conexao aceita via arquivo sentinela — ip=${ip} token=${tokenStatus}`);
    return next();
  }

  if (!SOCKET_TOKEN) {
    // Sem token configurado no servidor: modo legacy (compatibilidade); apenas avisa.
    console.warn(`[socket][legacy] SOCKET_TOKEN nao configurado — conexao aceita sem checagem; ip=${ip}`);
    return next();
  }

  if (token === SOCKET_TOKEN) {
    return next();
  }

  if (isWithinGrace()) {
    console.warn(`[socket][grace] token invalido aceito durante grace period — ip=${ip} token=${tokenStatus}`);
    return next();
  }

  console.warn(`[socket][reject] auth_required — ip=${ip} token=${tokenStatus}`);
  return next(new Error("auth_required"));
});

// Allowlist de eventos (SEC-001) — emitidos pelos clientes Painel/Biblia/Base
const ALLOWED_EVENTS = new Set([
  "passagem",
  "Alerta",
  "fecharJanela",
  "fecharBiblia",
  "obsSceneChanged",
  "hino",
  "coral",
  "louvor",
  // Avisos da liturgia: a imagem tocada no Painel, no Projetor, na TV e na página /Avisos do OBS
  "aviso",
]);

const ORIGEM_LITURGIA = (() => { try { return new URL(process.env.CULTOS_URL || "").origin; } catch (_) { return ""; } })();
// As telas montam o endereço das imagens dos avisos com esta origem (a única que o servidor aceita)
app.locals.LITURGIA_ORIGEM = ORIGEM_LITURGIA;

// Avisos da liturgia (02/12/2026): { tipo: "aviso", titulo, corpo: "", imagens: [um endereço absoluto de
// ".../avisos/imagens/N" na Liturgia de CULTOS_URL] }. Recusado sempre que inválido, mesmo fora do modo enforce.
const RE_AVISO = /^https?:\/\/[^\s"'<>]+\/avisos\/imagens\/\d+$/;
const avisoValido = (a) => Boolean(a) && typeof a === "object" && a.tipo === "aviso" &&
  typeof a.titulo === "string" && a.titulo.length <= 200 && a.corpo === "" &&
  (a.chave === undefined || (typeof a.chave === "string" && /^\d{1,3}-\d{1,3}$/.test(a.chave))) &&
  Array.isArray(a.imagens) && a.imagens.length === 1 &&
  a.imagens.every((u) => typeof u === "string" && u.length <= 500 && RE_AVISO.test(u) &&
    Boolean(ORIGEM_LITURGIA) && new URL(u).origin === ORIGEM_LITURGIA);

function validatePayload(funcao, args) {
  if (funcao === "fecharJanela" || funcao === "fecharBiblia") {
    return args === undefined || args === false || args === null;
  }
  if (funcao === "aviso") return avisoValido(args);
  if (funcao === "Alerta" || funcao === "obsSceneChanged") {
    return typeof args === "string";
  }
  // passagem / hino / coral / louvor: objeto { tipo, titulo, corpo }
  if (!args || typeof args !== "object") return false;
  if (typeof args.tipo !== "string") return false;
  if (typeof args.titulo !== "string") return false;
  if (args.corpo !== undefined && args.corpo !== null && typeof args.corpo !== "string") return false;
  return true;
}

// Aviso que está nas telas, por canal (empresa): tela ou fonte do OBS que conecta ou recarrega
// depois do toque no Painel recebe o aviso na hora. Sai com Limpar, fechar ou outro conteúdo.
const avisoNoAr = new Map();
const MAX_CANAIS_AVISO = 20;
function lembrarAviso(empresa, funcao, args) {
  if (typeof empresa !== "string" || empresa.length > 100) return;
  if (funcao === "aviso") {
    if (!avisoNoAr.has(empresa) && avisoNoAr.size >= MAX_CANAIS_AVISO) return;
    avisoNoAr.set(empresa, args);
  } else if (funcao === "fecharJanela" || funcao === "fecharBiblia" ||
    (args && typeof args === "object" && "corpo" in args)) {
    avisoNoAr.delete(empresa);
  }
}

io.on("connection", (socket) => {
  const ip = socket.handshake.address;
  console.log(`⚡ Nova Conexão no Painel Node/IO: ${socket.id} ip=${ip}`);
  avisoNoAr.forEach((args, empresa) => socket.emit(empresa, "aviso", args));

  socket.on("disconnect", (reason) => {
    console.log(`👋 Conexão encerrada: ${socket.id} ip=${ip} reason=${reason}`);
  });

  // Handlers especificos com schema validation. Mantem assinatura (empresa, funcao, args)
  // identica ao broadcaster original para preservar contrato com as 6 views EJS.
  socket.onAny((empresa, funcao, args = false) => {
    try {
      if (!ALLOWED_EVENTS.has(funcao)) {
        console.warn(`[socket][reject-event] evento fora da allowlist — funcao=${funcao} ip=${ip}`);
        return;
      }
      const ok = validatePayload(funcao, args);
      if (!ok) {
        console.warn(`[socket][schema] payload invalido — funcao=${funcao} ip=${ip}`);
        if (SOCKET_SCHEMA_MODE === "enforce" || funcao === "aviso") return;
        // warn-only: deixa passar mas marca log
      }
      lembrarAviso(empresa, funcao, args);
      io.emit(empresa, funcao, args);
    } catch (err) {
      console.error(`[socket][error] handler falhou — funcao=${funcao} ip=${ip} err=${err && err.message}`);
    }
  });
});

http.listen(PORT, "0.0.0.0", () => {
  console.log(`=========================================`);
  console.log(`🚀 IPE Live Back-end Rodando na porta ${PORT}`);
  console.log(`🖥️  Acesse: http://localhost:${PORT}/Painel`);
  console.log(`🎚️  Áudio:  http://localhost:${PORT}/Audio`);
  console.log(`=========================================`);
});
