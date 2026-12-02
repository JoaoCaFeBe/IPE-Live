const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const Database = require('better-sqlite3');
const C = require('../lib/cartazes');
const { garantirSchema } = require('../lib/schema');

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1), Buffer.from([0xff, 0xd9])]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 2), Buffer.from('IEND'), Buffer.alloc(4)]);

test('tipo da imagem vem da assinatura do arquivo', () => {
    assert.equal(C.tipoDaImagem(JPG), 'image/jpeg');
    assert.equal(C.tipoDaImagem(PNG), 'image/png');
    const webp = Buffer.from('RIFF0000WEBPVP8 '); webp.writeUInt32LE(8, 4);
    assert.equal(C.tipoDaImagem(webp), 'image/webp');
    // Arte truncada (o envio caiu no meio) não passa
    assert.equal(C.tipoDaImagem(JPG.subarray(0, 40)), null);
    assert.equal(C.tipoDaImagem(PNG.subarray(0, 40)), null);
    assert.equal(C.tipoDaImagem(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')), null);
    assert.equal(C.tipoDaImagem(Buffer.alloc(3)), null);
});

test('período: nome obrigatório, datas reais, fim depois do início e cartaz novo ainda por vir', () => {
    const hoje = '2026-12-02';
    assert.deepEqual(C.validarPeriodo({ titulo: '  Retiro   de Casais ', fim: '2026-12-06' }, hoje, { novo: true }),
        { titulo: 'Retiro de Casais', inicio: hoje, fim: '2026-12-06' });
    assert.ok(C.validarPeriodo({ titulo: '', fim: '2026-12-06' }, hoje).erro);
    assert.ok(C.validarPeriodo({ titulo: 'X', inicio: '2026-02-30', fim: '2026-03-01' }, hoje).erro);
    assert.ok(C.validarPeriodo({ titulo: 'X', inicio: '2026-12-06', fim: '2026-12-05' }, hoje).erro);
    assert.ok(C.validarPeriodo({ titulo: 'X', inicio: '2026-11-01', fim: '2026-12-01' }, hoje, { novo: true }).erro);
    // Edição pode deixar o período no passado (o cartaz só some da espera)
    assert.ok(!C.validarPeriodo({ titulo: 'X', inicio: '2026-11-01', fim: '2026-12-01' }, hoje).erro);
});

test('vigente inclui o primeiro e o último dia', () => {
    const c = { inicio: '2026-12-02', fim: '2026-12-06' };
    assert.ok(C.vigente(c, '2026-12-02'));
    assert.ok(C.vigente(c, '2026-12-06'));
    assert.ok(!C.vigente(c, '2026-12-07'));
    assert.ok(!C.vigente(c, '2026-12-01'));
});

test('rotas: cadastra, lista vigentes, serve a imagem, edita e exclui', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cartazes-'));
    const dbPath = path.join(dir, 'Cultos.sqlite');
    { const db = new Database(dbPath); garantirSchema(db); db.close(); }
    let hoje = '2026-12-02';
    const app = express();
    app.use(express.json());
    C.rotasCartazes(app, {
        abrirBanco: (ro) => new Database(dbPath, ro ? { readonly: true } : {}),
        hoje: () => hoje,
    });
    const srv = app.listen(0);
    t.after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const postar = (q, corpo, tipo = 'image/jpeg') => fetch(`${base}/cartazes?${new URLSearchParams(q)}`,
        { method: 'POST', headers: { 'Content-Type': tipo }, body: corpo });

    let r = await postar({ titulo: 'Retiro de Casais', fim: '2026-12-06' }, JPG);
    assert.equal(r.status, 200);
    const { id } = await r.json();
    r = await postar({ titulo: 'Futuro', inicio: '2026-12-10', fim: '2026-12-13' }, PNG, 'image/png');
    assert.equal(r.status, 200);

    // Arquivo que não é imagem é recusado, mesmo com o tipo certo no cabeçalho
    r = await postar({ titulo: 'Falso', fim: '2026-12-06' }, Buffer.from('<svg></svg> e mais texto'), 'image/png');
    assert.equal(r.status, 400);
    // Arte grande demais
    r = await postar({ titulo: 'Grande', fim: '2026-12-06' }, Buffer.concat([JPG, Buffer.alloc(C.MAX_BYTES)]));
    assert.equal(r.status, 413);
    assert.match((await r.json()).error, /MB/);

    let lista = await (await fetch(`${base}/cartazes?vigentes=1`)).json();
    assert.deepEqual(lista.cartazes.map((c) => c.titulo), ['Retiro de Casais']);
    lista = await (await fetch(`${base}/cartazes`)).json();
    assert.equal(lista.cartazes.length, 2);

    r = await fetch(`${base}/cartazes/${id}/imagem`);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPG);

    // Depois do culto de domingo o cartaz sai da espera sozinho
    hoje = '2026-12-07';
    lista = await (await fetch(`${base}/cartazes?vigentes=1`)).json();
    assert.equal(lista.cartazes.length, 0);

    r = await fetch(`${base}/cartazes/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ titulo: 'Retiro de Casais', inicio: '2026-12-02', fim: '2026-12-08' }) });
    assert.equal(r.status, 200);
    lista = await (await fetch(`${base}/cartazes?vigentes=1`)).json();
    assert.equal(lista.cartazes.length, 1);

    assert.equal((await fetch(`${base}/cartazes/${id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await fetch(`${base}/cartazes/${id}/imagem`)).status, 404);
    assert.equal((await fetch(`${base}/cartazes/${id}`, { method: 'DELETE' })).status, 404);
});
