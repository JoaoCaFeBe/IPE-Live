const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const Database = require('better-sqlite3');
const A = require('../lib/avisos');
const { garantirSchema } = require('../lib/schema');

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1), Buffer.from([0xff, 0xd9])]);

test('aviso: nome padrão, sem temporizador e só imagens que existem', () => {
    // O tempo de troca não fica no aviso (isso é dos cartazes da espera)
    assert.deepEqual(A.normalizarAviso({ tipo: 'aviso', titulo: '  Avisos   do domingo ', segundos: 3, imagens: [3, '4'] }),
        { tipo: 'aviso', titulo: 'Avisos do domingo', imagens: [3, 4] });
    assert.equal(A.normalizarAviso({ titulo: '', imagens: [1] }).titulo, 'Avisos');
    assert.ok(A.normalizarAviso({ imagens: [] }).erro);
    assert.ok(A.normalizarAviso({ imagens: 'x' }).erro);
    assert.ok(A.normalizarAviso({ imagens: [1, 'abc'] }).erro);
    assert.ok(A.normalizarAviso({ imagens: [1, 2] }, (id) => id === 1).erro);
    assert.ok(A.normalizarAviso({ imagens: Array(A.MAX_IMAGENS + 1).fill(1) }).erro);
});

test('rotas: envia e serve a imagem; recusa o que não é imagem e o grande demais', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avisos-'));
    const dbPath = path.join(dir, 'Cultos.sqlite');
    { const db = new Database(dbPath); garantirSchema(db); db.close(); }
    const app = express();
    A.rotasAvisos(app, { abrirBanco: (ro) => new Database(dbPath, ro ? { readonly: true } : {}) });
    const srv = app.listen(0);
    t.after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const enviar = (corpo, tipo = 'image/jpeg') => fetch(`${base}/avisos/imagens`, { method: 'POST', headers: { 'Content-Type': tipo }, body: corpo });

    let r = await enviar(JPG);
    assert.equal(r.status, 200);
    const { id } = await r.json();
    assert.ok(id > 0);

    r = await fetch(`${base}/avisos/imagens/${id}`);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.match(r.headers.get('cache-control'), /immutable/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPG);

    assert.equal((await enviar(Buffer.from('<svg></svg> texto qualquer'), 'image/png')).status, 400);
    assert.equal((await enviar(JPG.subarray(0, 40))).status, 400); // truncada
    r = await enviar(Buffer.concat([JPG, Buffer.alloc(8 * 1024 * 1024)]));
    assert.equal(r.status, 413);
    assert.match((await r.json()).error, /MB/);
    assert.equal((await fetch(`${base}/avisos/imagens/999`)).status, 404);
    assert.equal((await fetch(`${base}/avisos/imagens/abc`)).status, 404);
});
