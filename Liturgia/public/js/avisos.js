/**
 * avisos.js — item "Aviso" da liturgia (pedido do João, 02/12/2026).
 *
 * Um aviso tem nome e imagens em ordem. No Painel do Live cada imagem vira um cartão: tocar mostra
 * no Projetor, na TV e na página /Avisos do OBS; tocar de novo tira. Sem temporizador (o temporizador
 * é dos cartazes da espera, em "Cartazes"). As imagens sobem uma a uma para /avisos/imagens e o item
 * guarda só os ids (lib/avisos.js).
 */

const AVISO_MAX_MB = 8;
let avisoEnviando = 0; // lotes de imagens subindo: Salvar e Ctrl+S esperam todos
const urlImagemAviso = id => `/avisos/imagens/${id}`;

function mostraAviso(codigo) {
    codigo = codigo ?? $('#bodyLiturgia>ul>li.bg-warning').index();
    const aviso = codigo >= 0
        ? $.passarObjeto(Liturgia[codigo])
        : { tipo: 'aviso', titulo: 'Avisos', imagens: [] };
    aviso.imagens = Array.isArray(aviso.imagens) ? aviso.imagens : [];
    delete aviso.segundos;

    const $form = $(`<div class="aviso-form">
        <div><label class="form-label" for="avisoTitulo">Nome</label>
            <input type="text" class="form-control" id="avisoTitulo" maxlength="80" placeholder="Ex.: Avisos do domingo"></div>
        <div class="aviso-ajuda">No Painel, cada imagem vira um cartão, nesta ordem: tocar mostra nas telas, inteira e sem distorcer; tocar de novo tira.</div>
        <ul class="aviso-imagens" aria-label="Imagens do aviso"></ul>
        <div class="aviso-adicionar">
            <label class="btn btn-outline-primary btn-sm mb-0" for="avisoArquivos"><i class="fas fa-plus"></i>&nbsp;Adicionar imagens</label>
            <input type="file" id="avisoArquivos" class="visually-hidden" accept="image/jpeg,image/png,image/webp" multiple>
            <span class="aviso-status form-text"></span>
        </div>
        <textarea id="final" style="display:none;"></textarea>
    </div>`);

    const $titulo = $form.find('#avisoTitulo').val(aviso.titulo);
    const $lista = $form.find('.aviso-imagens');
    const $status = $form.find('.aviso-status');

    const sincronizar = () => {
        aviso.titulo = $titulo.val().replace(/\s+/g, ' ').trim() || 'Avisos';
        $form.find('#final').val(JSON.stringify(aviso, undefined, 4));
    };

    const desenhar = () => {
        $lista.empty();
        if (!aviso.imagens.length) $lista.append('<li class="aviso-vazio">Nenhuma imagem ainda. Adicione as artes dos avisos.</li>');
        aviso.imagens.forEach((id, i) => {
            $('<li class="aviso-imagem">').attr('data-i', i).append(
                $('<span class="aviso-ordem">').text(i + 1),
                $('<img alt="" loading="lazy">').attr('src', urlImagemAviso(id)),
                $('<div class="aviso-acoes">').append(
                    $('<button type="button" class="btn btn-sm btn-light aviso-mover" data-d="-1" title="Passar para antes">').prop('disabled', i === 0).html('<i class="fas fa-arrow-left"></i>'),
                    $('<button type="button" class="btn btn-sm btn-light aviso-mover" data-d="1" title="Passar para depois">').prop('disabled', i === aviso.imagens.length - 1).html('<i class="fas fa-arrow-right"></i>'),
                    $('<button type="button" class="btn btn-sm btn-outline-danger aviso-tirar" title="Tirar do aviso">').html('<i class="fas fa-trash"></i>'))
            ).appendTo($lista);
        });
        sincronizar();
    };

    $titulo.on('input', sincronizar);
    $lista.on('click', '.aviso-mover', function () {
        const i = Number($(this).closest('li').attr('data-i')), j = i + Number($(this).attr('data-d'));
        if (j < 0 || j >= aviso.imagens.length) return;
        [aviso.imagens[i], aviso.imagens[j]] = [aviso.imagens[j], aviso.imagens[i]];
        desenhar();
    });
    $lista.on('click', '.aviso-tirar', function () {
        aviso.imagens.splice(Number($(this).closest('li').attr('data-i')), 1);
        desenhar();
    });

    // Sobe as imagens na ordem escolhida; a que não for imagem válida fica de fora com o motivo
    $form.find('#avisoArquivos').on('change', async function () {
        const arquivos = Array.from(this.files);
        this.value = '';
        if (!arquivos.length) return;
        const $botao = $form.find('label[for=avisoArquivos]').addClass('disabled');
        avisoEnviando++; // salvar() espera todos os lotes terminarem
        $('#botoesLiturgia button[onclick="salvar()"]').prop('disabled', true);
        const recusadas = [];
        try {
        for (const [n, f] of arquivos.entries()) {
            $status.removeClass('text-danger').text(`Enviando ${n + 1} de ${arquivos.length}…`);
            if (f.size > AVISO_MAX_MB * 1024 * 1024) { recusadas.push(`${f.name}: passa de ${AVISO_MAX_MB} MB`); continue; }
            try {
                const r = await fetch('/avisos/imagens', { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream' }, body: f });
                const j = await r.json().catch(() => ({}));
                if (!r.ok || !j.id) { recusadas.push(`${f.name}: ${j.error || 'não consegui enviar'}`); continue; }
                aviso.imagens.push(j.id);
                desenhar();
            } catch (_) {
                recusadas.push(`${f.name}: sem conexão com o servidor`);
            }
        }
        } finally {
            avisoEnviando = Math.max(0, avisoEnviando - 1);
            if (!avisoEnviando) $('#botoesLiturgia button[onclick="salvar()"]').prop('disabled', false);
        }
        $botao.removeClass('disabled');
        if (recusadas.length) $status.addClass('text-danger').text('Ficaram de fora: ' + recusadas.join('; '));
        else $status.text('Imagens adicionadas. Clique em Salvar.');
    });

    $('#bodyCorpo>*:not(#botoesLiturgia)').remove();
    $('#bodyCorpo').prepend($form);
    query('#headerCorpo>titulo').innerHTML = "<i class='fas fa-bullhorn'></i>";
    query('#headerCorpo>titulo').append(document.createTextNode(aviso.titulo));
    query('#cardCorpo').classList.remove('d-none');
    $('#excluir').toggleClass('d-none', codigo < 0);
    $form.find('input').prop('disabled', somenteConsulta);
    desenhar();
    if (codigo < 0) $titulo.trigger('focus').trigger('select');
}

/** Item novo de avisos (menu "+" da liturgia) */
function avisoLocal() {
    novaSelecao('Aviso');
}
