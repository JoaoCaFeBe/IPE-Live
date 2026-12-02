/**
 * AvisoSlide.js — a imagem de aviso da liturgia que o operador tocou no Painel (João, 02/12/2026).
 *
 * Usado pela página /Avisos (fonte do OBS por cima da legenda), pelo Projetor e pela TV.
 * Sem temporizador: a imagem fica até o Painel tirar ou mostrar outra (o temporizador é dos
 * cartazes da espera, na tela /Cartazes). A troca é por esmaecimento. A imagem ocupa o elemento
 * inteiro sem distorcer (object-fit: contain, centralizada): o tamanho e o formato vêm de quem
 * posiciona o elemento (no OBS, a própria fonte de navegador).
 *
 *   const aviso = AvisoSlide.criar(elemento);
 *   aviso.mostrar({ imagens: [url] });
 *   aviso.parar();   // esmaece e esvazia
 */
window.AvisoSlide = (() => {
    function criar(raiz) {
        raiz.classList.add('aviso-slide');
        const [a, b] = [0, 1].map(() => {
            const img = document.createElement('img');
            img.className = 'aviso-img';
            img.alt = '';
            raiz.append(img);
            return img;
        });
        let frente = a, tras = b, pedido = '';

        function mostrar({ imagens } = {}) {
            const src = Array.isArray(imagens) && typeof imagens[0] === 'string' ? imagens[0] : '';
            if (!src) return parar();
            pedido = src;
            raiz.classList.add('ativo');
            if (frente.classList.contains('visivel') && frente.src === new URL(src, location.href).href) return;
            // Só a imagem pedida por último aparece: carga antiga que chega depois não volta
            const exibir = () => {
                if (pedido !== src) return;
                tras.classList.add('visivel');
                frente.classList.remove('visivel');
                [frente, tras] = [tras, frente];
            };
            tras.onload = exibir;
            // Arte que não abriu: sai a anterior também, para o público não ficar com o aviso errado
            tras.onerror = () => { if (pedido === src) parar(); };
            tras.src = src;
            if (tras.complete && tras.naturalWidth) { tras.onload = null; exibir(); }
        }

        function parar() {
            pedido = '';
            a.onload = b.onload = a.onerror = b.onerror = null;
            a.classList.remove('visivel');
            b.classList.remove('visivel');
            raiz.classList.remove('ativo');
        }

        return { mostrar, parar };
    }

    return { criar };
})();
