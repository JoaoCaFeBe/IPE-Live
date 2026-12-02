/**
 * Televisao.js — Tela da televisão com relógio
 * Usa Base.js para lógica compartilhada
 */

// -----------------------------------------------------------------------------------------
// Relógio sincronizado com o servidor
// -----------------------------------------------------------------------------------------

let clockInterval = null;
let serverTimeOffset = 0;

function updateClock() {
    const agora = new Date(Date.now() + serverTimeOffset);
    document.getElementById('clock').textContent = agora.toTimeString().slice(0, 8);
}

function sincronizarHora() {
    return fetch('Hora.php')
        .then(response => response.json())
        .then(data => {
            const [h, m, s] = data.hora.split(':').map(Number);
            const agora = new Date();
            const horaServidor = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate(), h, m, s);
            serverTimeOffset = horaServidor.getTime() - Date.now();
        })
        .catch(error => console.error('Erro ao sincronizar hora do servidor:', error));
}

// Relógio só com a tela vazia (João, 02/12/2026): sem letra, passagem nem aviso no ar, ele aparece;
// chegou conteúdo, sai na hora, antes de a letra surgir. Antes ele só piscava numa troca e sumia.
const telaVazia = () => !$('body>louvor:visible, body>passagem:visible, .aviso-slide.ativo').length;
const vigiarRelogio = () => {
    const $relogio = $('#clock');
    if (telaVazia()) {
        if (!$relogio.is(':visible')) $relogio.stop(true, true).fadeIn(200);
    } else if ($relogio.is(':visible')) {
        $relogio.stop(true, true).hide();
    }
};
const iniciarRelogio = () => {
    updateClock();
    if (!clockInterval) {
        clockInterval = setInterval(() => { updateClock(); vigiarRelogio(); }, 500);
        setInterval(sincronizarHora, 60000);
    }
    return sincronizarHora();
};

// -----------------------------------------------------------------------------------------
// Configuração da tela
// -----------------------------------------------------------------------------------------

// A TV é igual ao Projetor (João, 02/12/2026): Projetor.js, carregado antes, já configurou a tela
// (abertura do título, letra que cabe, referência exata, fade, avisos). Aqui só o que é da TV:
// a Mensagem para o púlpito e o relógio quando a tela está vazia.
const renderizarProjetor = telaCfg.aoRenderizar;
inicializarTela({
    temAlerta: true,
    aoRenderizar: (tipo, conteudo, elementoAlvo) => {
        $('#clock').stop(true, true).hide();
        if (typeof renderizarProjetor === 'function') renderizarProjetor(tipo, conteudo, elementoAlvo);
    },
    aoIniciar: iniciarRelogio
});