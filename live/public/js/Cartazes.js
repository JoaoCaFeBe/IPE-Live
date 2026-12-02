/**
 * Cartazes.js — alterna os cartazes da espera da transmissão (tela /Cartazes).
 *
 * Os cartazes se cadastram na Liturgia ("Cartazes", na barra de cima), com arte e período.
 * Esta tela pede os vigentes do dia por /api/cartazes (que leva à Liturgia de CULTOS_URL),
 * mostra um de cada vez e troca com esmaecimento. A lista se renova a cada 5 minutos; se a
 * internet cair, segue com a última lista que conseguiu.
 *
 * Parâmetros: ?tempo=12 (segundos de cada cartaz).
 */
(() => {
    const params = new URLSearchParams(location.search);
    const TEMPO = Math.max(3, Number(params.get('tempo')) || 12) * 1000;
    const RENOVAR = 5 * 60 * 1000;

    const [a, b] = document.querySelectorAll('.cartaz');
    let frente = a, tras = b;
    let lista = [];          // URLs absolutas das artes vigentes
    let cartazes = [];       // { src, inicio, fim }: sem conexão, a lista se refiltra pela data
    let geracao = 0;         // troca de lista invalida cargas de imagem pendentes
    const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Recife' }).format(new Date());
    let indice = -1;
    let relogio = null;

    async function carregarLista() {
        try {
            const r = await fetch('api/cartazes', { cache: 'no-store' });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const dados = await r.json();
            cartazes = (dados.cartazes || []).map(c => ({ src: new URL(c.imagem, r.url).href, inicio: c.inicio, fim: c.fim }));
        } catch (e) {
            console.warn('[Cartazes] lista indisponível, mantendo a anterior dentro do período:', e.message);
        }
        aplicar(vigentes());
    }

    const vigentes = () => cartazes.filter(c => !c.fim || (c.inicio <= hoje() && hoje() <= c.fim)).map(c => c.src);

    function aplicar(nova) {
        if (nova.join('|') === lista.join('|')) return;
        lista = nova;
        geracao++;
        // O que está na tela e saiu da lista some já, sem esperar a próxima arte carregar
        [frente, tras].forEach(img => { if (!lista.includes(img.src)) img.classList.remove('visivel'); });
        // Pré-carrega as artes para a troca não piscar
        lista.forEach(src => { const i = new Image(); i.src = src; });
        if (!lista.length) esconder();
        else { clearTimeout(relogio); relogio = null; indice = -1; proximo(); }
    }

    function esconder() {
        frente.onload = tras.onload = null;
        clearTimeout(relogio);
        relogio = null;
        indice = -1;
        frente.classList.remove('visivel');
        tras.classList.remove('visivel');
    }

    function proximo() {
        clearTimeout(relogio);
        relogio = null;
        if (!lista.length) return esconder();
        indice = (indice + 1) % lista.length;
        const src = lista[indice];
        // Um cartaz só: fica parado, sem esmaecer de novo a cada volta
        if (lista.length === 1 && frente.classList.contains('visivel') && frente.src === src) return;
        const mostrar = () => {
            tras.classList.add('visivel');
            frente.classList.remove('visivel');
            [frente, tras] = [tras, frente];
            if (lista.length > 1) relogio = setTimeout(proximo, TEMPO);
        };
        const minha = geracao;
        tras.onload = () => { if (minha === geracao) mostrar(); };
        tras.onerror = () => { if (minha === geracao) relogio = setTimeout(proximo, 1000); };
        tras.src = src;
        if (tras.complete && tras.naturalWidth) { tras.onload = null; mostrar(); }
    }

    carregarLista();
    setInterval(carregarLista, RENOVAR);
    // Virada do dia sem resposta da Liturgia: o período vale mesmo com a consulta pendente
    setInterval(() => aplicar(vigentes()), 60 * 1000);
})();
