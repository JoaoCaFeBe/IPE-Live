/**
 * Avisos.js — página /Avisos (fonte de navegador do OBS, por cima da legenda).
 *
 * O operador toca uma imagem dos avisos da liturgia no Painel: ela aparece aqui (AvisoSlide.js).
 * Sai quando o Painel limpa, fecha o item ou projeta outra coisa (letra, passagem, Bíblia).
 * A imagem da abertura (cartazes da espera) é outra coisa: fica na página /Cartazes.
 */
(() => {
    const slide = AvisoSlide.criar(document.getElementById('aviso'));
    const socket = io(servidor, { transports: ['polling', 'websocket'], auth: { token: window.SOCKET_TOKEN || '' } });
    const CONTEUDO = new Set(['passagem', 'hino', 'louvor', 'coral']);

    // Reconectou: tira o aviso; se ainda estiver no ar, o servidor manda de novo logo em seguida
    socket.on('connect', () => slide.parar());
    socket.onAny((aplicativo, evento, args) => {
        if (aplicativo !== empresa) return;
        if (evento === 'aviso') return slide.mostrar(args || {});
        if (evento === 'fecharJanela' || evento === 'fecharBiblia') return slide.parar();
        if (CONTEUDO.has(evento) && args && typeof args === 'object' && 'corpo' in args) slide.parar();
    });
})();
