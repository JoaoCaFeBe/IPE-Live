/**
 * cartazes.js — cartazes da espera da transmissão (barra de cima → "Cartazes").
 *
 * Cada cartaz tem arte e período. No período, a tela /Cartazes do Live (fonte de navegador no
 * espaço de cartaz da cena de espera do OBS) mostra a arte, alternando com os outros do dia.
 * Depois do fim, sai sozinho. Servidor: lib/cartazes.js.
 */

const CARTAZ_PROPORCAO = 1080 / 1350; // espaço da cena de espera: retrato 4:5
const CARTAZ_MAX_MB = 8;

const periodoCartaz = c => c.inicio === c.fim ? dataBR(c.inicio) : `${dataBR(c.inicio)} a ${dataBR(c.fim)}`;

function situacaoCartaz(c, hoje) {
    if (c.fim < hoje) return { classe: 'encerrado', selo: '<span class="badge text-bg-secondary">Encerrado</span>' };
    if (c.inicio > hoje) return { classe: 'agendado', selo: '<span class="badge text-bg-light border">Agendado</span>' };
    return { classe: 'vigente', selo: '<span class="badge text-bg-success">Na espera</span>' };
}

/** Janela dos cartazes: formulário de novo cartaz em cima, lista embaixo */
function abrirCartazes() {
    const hoje = HOJE || hojeLocal();
    const $corpo = $(`<div class="cartazes">
        <p class="cartazes-ajuda">Os cartazes do período aparecem, um de cada vez, no espaço do cartaz da tela de espera da transmissão, de manhã e à noite. Depois do fim, saem sozinhos.</p>
        <form class="cartaz-novo" autocomplete="off">
            <div class="cartaz-previa" aria-hidden="true"><i class="fas fa-image"></i></div>
            <div class="cartaz-campos">
                <label class="form-label" for="cartazArquivo">Arte (JPG, PNG ou WebP, retrato 1080×1350)</label>
                <input type="file" class="form-control" id="cartazArquivo" accept="image/jpeg,image/png,image/webp" required>
                <div class="form-text cartaz-aviso"></div>
                <label class="form-label mt-2" for="cartazTitulo">Nome</label>
                <input type="text" class="form-control" id="cartazTitulo" maxlength="80" required placeholder="Ex.: Culto do Retiro de Casais">
                <div class="row g-2 mt-1">
                    <div class="col"><label class="form-label" for="cartazInicio">Início</label>
                        <input type="date" class="form-control" id="cartazInicio" required value="${hoje}"></div>
                    <div class="col"><label class="form-label" for="cartazFim">Fim</label>
                        <input type="date" class="form-control" id="cartazFim" required min="${hoje}"></div>
                </div>
                <button type="submit" class="btn btn-primary mt-3"><i class="fas fa-plus"></i>&nbsp;Adicionar cartaz</button>
            </div>
        </form>
        <h6 class="cartazes-titulo">Cadastrados</h6>
        <ul class="cartazes-lista"><li class="cartazes-vazio">Carregando…</li></ul>
    </div>`);

    const $arquivo = $corpo.find('#cartazArquivo'), $titulo = $corpo.find('#cartazTitulo');
    const $ini = $corpo.find('#cartazInicio'), $fim = $corpo.find('#cartazFim');
    const $previa = $corpo.find('.cartaz-previa'), $aviso = $corpo.find('.cartaz-aviso');
    let urlPrevia = null;
    let arteValida = false; // a arte escolhida abriu no navegador (arquivo corrompido não passa)

    const desenharLista = () => $.getJSON('/cartazes').done(r => {
        const $lista = $corpo.find('.cartazes-lista').empty();
        // Na espera primeiro, depois os agendados, e os encerrados por último
        const ordem = { vigente: 0, agendado: 1, encerrado: 2 };
        const cartazes = r.cartazes.map(c => ({ ...c, sit: situacaoCartaz(c, r.hoje) }))
            .sort((a, b) => ordem[a.sit.classe] - ordem[b.sit.classe] || a.inicio.localeCompare(b.inicio));
        if (!cartazes.length) $lista.append('<li class="cartazes-vazio">Nenhum cartaz ainda. Adicione o primeiro acima.</li>');
        cartazes.forEach(c => {
            $('<li class="cartaz-item">').addClass(c.sit.classe).attr('data-id', c.id).append(
                $('<img class="cartaz-miniatura" loading="lazy" alt="">').attr('src', c.imagem),
                $('<div class="cartaz-info">').append(
                    $('<strong>').text(c.titulo),
                    $('<span class="cartaz-periodo">').text(periodoCartaz(c)),
                    $(c.sit.selo)),
                $('<div class="cartaz-acoes">').append(
                    $('<button type="button" class="btn btn-sm btn-outline-secondary cartaz-editar" title="Mudar nome ou período">').html('<i class="fas fa-pen"></i>'),
                    $('<button type="button" class="btn btn-sm btn-outline-danger cartaz-excluir" title="Excluir o cartaz">').html('<i class="fas fa-trash"></i>'))
            ).data('cartaz', c).appendTo($lista);
        });
    }).fail(() => $corpo.find('.cartazes-lista').html('<li class="cartazes-vazio text-danger">Não consegui carregar os cartazes.</li>'));

    $arquivo.on('change', function () {
        const f = this.files[0];
        $aviso.text('').removeClass('text-danger');
        arteValida = false;
        if (urlPrevia) URL.revokeObjectURL(urlPrevia);
        urlPrevia = null;
        $previa.html('<i class="fas fa-image"></i>');
        if (!f) return;
        if (f.size > CARTAZ_MAX_MB * 1024 * 1024) {
            $aviso.text(`A arte passa de ${CARTAZ_MAX_MB} MB. Exporte menor e tente de novo.`).addClass('text-danger');
            this.value = '';
            return;
        }
        const escolha = f; // só a prévia do arquivo escolhido agora vale para o envio
        if (!$titulo.val().trim()) $titulo.val(f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim());
        urlPrevia = URL.createObjectURL(f);
        const img = new Image();
        img.onerror = () => {
            if ($arquivo[0].files[0] !== escolha) return;
            $aviso.text('Não consegui abrir esta arte. Exporte de novo em JPG ou PNG e tente outra vez.').addClass('text-danger');
        };
        img.onload = () => {
            if ($arquivo[0].files[0] !== escolha) return;
            arteValida = true;
            $previa.empty().append(img);
            const p = img.naturalWidth / img.naturalHeight;
            if (Math.abs(p - CARTAZ_PROPORCAO) > 0.03) {
                $aviso.text(`A arte tem ${img.naturalWidth}×${img.naturalHeight}. O espaço da espera é retrato 4:5 (1080×1350): ela aparece inteira, mas com sobra ${p > CARTAZ_PROPORCAO ? 'em cima e embaixo' : 'dos lados'}.`);
            }
        };
        img.src = urlPrevia;
    });
    $ini.on('change', () => { $fim.attr('min', $ini.val() > hoje ? $ini.val() : hoje); if ($fim.val() && $fim.val() < $ini.val()) $fim.val($ini.val()); });

    $corpo.find('.cartaz-novo').on('submit', function (e) {
        e.preventDefault();
        if (!this.reportValidity()) return;
        if (!arteValida) { $aviso.text('Escolha uma arte que abra normalmente (JPG, PNG ou WebP).').addClass('text-danger'); return; }
        const f = $arquivo[0].files[0];
        const $btn = $(this).find('[type=submit]').prop('disabled', true);
        const q = new URLSearchParams({ titulo: $titulo.val(), inicio: $ini.val(), fim: $fim.val() });
        fetch('/cartazes?' + q, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream' }, body: f })
            .then(r => r.json().then(j => ({ ok: r.ok, j })), () => ({ ok: false, j: {} }))
            .then(({ ok, j }) => {
                if (!ok) { bootbox.alert(j.error || 'Não consegui adicionar o cartaz.'); return; }
                mostrarToast(`<i class="fas fa-image"></i>&nbsp;${escHtml(j.titulo)}: ${j.vigente ? 'já está na espera' : 'agendado para ' + dataBR(j.inicio)}`);
                this.reset();
                arteValida = false;
                $ini.val(hoje);
                $fim.attr('min', hoje);
                $previa.html('<i class="fas fa-image"></i>');
                $aviso.text('');
                desenharLista();
            })
            .finally(() => $btn.prop('disabled', false));
    });

    $corpo.on('click', '.cartaz-excluir', function () {
        const c = $(this).closest('.cartaz-item').data('cartaz');
        bootbox.confirm({
            message: `Excluir o cartaz "${escHtml(c.titulo)}"? Ele sai da espera da transmissão.`,
            buttons: { confirm: { label: 'Excluir', className: 'btn-danger' }, cancel: { label: 'Cancelar' } },
            callback: ok => {
                if (!ok) return;
                $.ajax({ url: '/cartazes/' + c.id, method: 'DELETE' })
                    .done(() => { mostrarToast('<i class="fas fa-trash"></i>&nbsp;Cartaz excluído', 'secondary'); desenharLista(); })
                    .fail(xhr => bootbox.alert(xhr.responseJSON?.error || 'Não consegui excluir o cartaz.'));
            },
        });
    });

    $corpo.on('click', '.cartaz-editar', function () {
        const c = $(this).closest('.cartaz-item').data('cartaz');
        const $f = $(`<form autocomplete="off">
            <label class="form-label" for="ecTitulo">Nome</label>
            <input type="text" class="form-control" id="ecTitulo" maxlength="80" required>
            <div class="row g-2 mt-1">
                <div class="col"><label class="form-label" for="ecInicio">Início</label><input type="date" class="form-control" id="ecInicio" required></div>
                <div class="col"><label class="form-label" for="ecFim">Fim</label><input type="date" class="form-control" id="ecFim" required></div>
            </div>
            <div class="form-text">Para trocar a arte, exclua este cartaz e adicione a nova.</div>
        </form>`);
        $f.find('#ecTitulo').val(c.titulo); $f.find('#ecInicio').val(c.inicio); $f.find('#ecFim').val(c.fim);
        const salvar = () => {
            if (!$f[0].reportValidity()) return false;
            if ($f.find('#ecFim').val() < $f.find('#ecInicio').val()) { bootbox.alert('O fim não pode ser antes do início.'); return false; }
            $.ajax({ url: '/cartazes/' + c.id, method: 'PUT', contentType: 'application/json',
                data: JSON.stringify({ titulo: $f.find('#ecTitulo').val(), inicio: $f.find('#ecInicio').val(), fim: $f.find('#ecFim').val() }) })
                .done(() => { mostrarToast('<i class="fas fa-check-circle"></i>&nbsp;Cartaz salvo!'); desenharLista(); })
                .fail(xhr => bootbox.alert(xhr.responseJSON?.error || 'Não consegui salvar o cartaz.'));
        };
        bootbox.dialog({
            title: '<i class="fas fa-pen"></i>&nbsp;Cartaz',
            message: $f,
            centerVertical: true,
            onEscape: true,
            buttons: {
                cancel: { label: 'Cancelar', className: 'btn-secondary' },
                ok: { label: 'Salvar', className: 'btn-primary', callback: salvar },
            },
        });
    });

    const dialogo = bootbox.dialog({
        title: '<i class="fas fa-images"></i>&nbsp;Cartazes da espera',
        message: $corpo,
        centerVertical: true,
        size: 'large',
        onEscape: true,
        buttons: { fechar: { label: 'Fechar', className: 'btn-secondary' } },
    });
    dialogo.on('hidden.bs.modal', () => { if (urlPrevia) URL.revokeObjectURL(urlPrevia); });
    desenharLista();
}
