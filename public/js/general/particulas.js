// particulas.js — fundo animado de pontinhos compartilhado por TODAS as telas.
// Desenha sozinho, sem biblioteca externa (funciona até offline): cria o #particles-js se a
// página não tiver, acompanha o tema claro/escuro e expõe window.iniciarParticulas(tema)
// para as telas que já chamam essa função.
//
// Páginas com fundo em degradê azul (login, cadastro, recuperar senha, política...) usam
// <body data-fundo="gradiente"> e recebem pontinhos claros. Nelas o #particles-js cobre a
// página inteira (style.css), então o print de página inteira sai com pontinhos do começo ao fim.
//
// Zoom do navegador (Ctrl + rodinha do mouse): os pontinhos continuam do mesmo tamanho e na
// mesma quantidade na tela, sem amontoar nas bordas e sem deixar a tela pesada.
(function () {
    'use strict';

    // Mesmo visual da configuração antiga (cores, opacidades, tamanho, distância e velocidade).
    const CORES = {
        gradiente: { ponto: '255,255,255', linha: '255,255,255', opPonto: 0.45, opLinha: 0.25 },
        dark: { ponto: '79,143,247', linha: '59,111,196', opPonto: 0.35, opLinha: 0.16 },
        light: { ponto: '0,82,204', linha: '10,25,47', opPonto: 0.5, opLinha: 0.2 }
    };
    const RAIO_MAX = 3;                    // raio sorteado entre 0 e 3 px
    const DISTANCIA = 150;                 // liga dois pontinhos que estão a até 150 px
    const DENSIDADE = 150 / 800000;        // 150 pontinhos a cada 800 mil px² de tela
    const DENSIDADE_CELULAR = 70 / 800000; // telas de até 768 px de largura
    const MAX_PONTOS = 1500, MAX_PONTOS_CELULAR = 400;
    const FAIXAS = 12;                     // linhas agrupadas por opacidade: desenha rápido mesmo com muitas
    const LIMITE_PIXELS = 16e6;            // página muito comprida: o desenho perde um pouco de nitidez, não trava
    const LADO_MAX = 16384;

    let tema = null;
    let cor = CORES.light;
    let caixa = null, canvas = null, ctx = null, observador = null;
    let pontos = [];
    let larg = 0, alt = 0;                 // tamanho do fundo, em px da página
    let escalaX = 1, escalaY = 1;          // pixels do desenho por px da página
    let zoom = 1;                          // zoom do navegador desde que a tela abriu
    const dprInicial = Math.max(1, window.devicePixelRatio || 1);
    // Em telas de alta densidade (celular, notebook com escala de 125%...) a biblioteca antiga
    // desenhava "densidade da tela / 2" vezes a quantidade: mantém a mesma quantidade de antes.
    const FATOR_TELA = dprInicial > 1 ? dprInicial / 2 : 1;
    let pedido = 0, espera = 0, ultimo = 0, quadros = 0, tudo = true;
    const linhas = Array.from({ length: FAIXAS }, () => []);
    let sel = new Int32Array(0), ordem = new Int32Array(0), celula = new Int32Array(0), inicio = new Int32Array(0);

    // Aplica o tema salvo o quanto antes (evita piscar claro -> escuro ao abrir a tela).
    try {
        if (localStorage.getItem('theme') === 'dark' && !document.documentElement.getAttribute('data-theme')) {
            document.documentElement.setAttribute('data-theme', 'dark');
        }
    } catch (_) { /* sem storage: segue no tema claro */ }

    function ehGradiente() {
        return !!(document.body && document.body.dataset.fundo === 'gradiente');
    }

    function temaAtual() {
        if (ehGradiente()) return 'gradiente';
        return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    }

    function garantirContainer() {
        let el = document.getElementById('particles-js');
        if (!el) {
            el = document.createElement('div');
            el.id = 'particles-js';
            document.body.insertBefore(el, document.body.firstChild);
        }
        return el;
    }

    function prepararCanvas() {
        caixa = garantirContainer();
        caixa.querySelectorAll('canvas').forEach(c => c.remove());
        canvas = document.createElement('canvas');
        canvas.className = 'particulas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;';
        caixa.appendChild(canvas);
        ctx = canvas.getContext('2d');
        larg = alt = 0;
        if (observador) observador.disconnect();
        if ('ResizeObserver' in window) {
            observador = new ResizeObserver(aoRedimensionar);
            observador.observe(caixa);
        }
    }

    function novoPonto() {
        return {
            x: Math.random() * larg,
            y: Math.random() * alt,
            vx: Math.random() - 0.5,       // px de tela por quadro (60 quadros por segundo)
            vy: Math.random() - 0.5,
            r: Math.random() * RAIO_MAX    // px de tela
        };
    }

    // Lê o tamanho do fundo e o zoom. Devolve false se o fundo está escondido.
    function medir() {
        const r = caixa.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const dpr = window.devicePixelRatio || 1;
        const novoZoom = dpr / dprInicial;
        const celular = window.innerWidth * novoZoom <= 768;
        let s = dpr;
        const limite = celular ? LIMITE_PIXELS / 2 : LIMITE_PIXELS;
        if (r.width * r.height * s * s > limite) s = Math.sqrt(limite / (r.width * r.height));
        s = Math.min(s, LADO_MAX / r.width, LADO_MAX / r.height);
        const bw = Math.max(1, Math.round(r.width * s));
        const bh = Math.max(1, Math.round(r.height * s));
        if (bw === canvas.width && bh === canvas.height && novoZoom === zoom &&
            Math.abs(r.width - larg) < 0.5 && Math.abs(r.height - alt) < 0.5) return true;

        // Mudou o tamanho (zoom, janela, página que cresceu): leva cada pontinho para o mesmo
        // lugar relativo, em vez de jogar os que ficaram de fora todos na borda.
        if (larg && alt) {
            const fx = r.width / larg, fy = r.height / alt;
            for (const p of pontos) { p.x *= fx; p.y *= fy; }
        }
        larg = r.width; alt = r.height; zoom = novoZoom;
        canvas.width = bw; canvas.height = bh;
        escalaX = bw / larg; escalaY = bh / alt;

        // A mesma quantidade de pontinhos por área de tela, com ou sem zoom.
        const alvo = Math.min(celular ? MAX_PONTOS_CELULAR : MAX_PONTOS,
            Math.round(larg * alt * zoom * zoom * FATOR_TELA * (celular ? DENSIDADE_CELULAR : DENSIDADE)));
        while (pontos.length < alvo) pontos.push(novoPonto());
        if (pontos.length > alvo) pontos.length = alvo;
        tudo = true;
        return true;
    }

    function mover(passo) {
        const k = passo / zoom;
        for (const p of pontos) {
            p.x += p.vx * k;
            p.y += p.vy * k;
            const r = p.r / zoom;
            // Saiu por um lado, volta pelo outro (como antes).
            if (p.x - r > larg) { p.x = -r; p.y = Math.random() * alt; }
            else if (p.x + r < 0) { p.x = larg + r; p.y = Math.random() * alt; }
            if (p.y - r > alt) { p.y = -r; p.x = Math.random() * larg; }
            else if (p.y + r < 0) { p.y = alt + r; p.x = Math.random() * larg; }
        }
    }

    function garantirEspaco(n, celulas) {
        if (sel.length < n) { sel = new Int32Array(n * 2); ordem = new Int32Array(n * 2); celula = new Int32Array(n * 2); }
        if (inicio.length < celulas + 1) inicio = new Int32Array((celulas + 1) * 2);
    }

    // Redesenha a faixa da página entre y0 e y1 (em px da página).
    function desenhar(y0, y1) {
        const d = DISTANCIA / zoom, d2 = d * d, rMax = RAIO_MAX / zoom;
        const parcial = y0 > 0 || y1 < alt;
        ctx.setTransform(escalaX, 0, 0, escalaY, 0, 0);
        if (parcial) { ctx.save(); ctx.beginPath(); ctx.rect(0, y0, larg, y1 - y0); ctx.clip(); }
        ctx.clearRect(0, y0, larg, y1 - y0);

        // Grade com células do tamanho da distância: cada pontinho só é comparado com os vizinhos.
        const ya = y0 - d, yb = y1 + d;
        const cols = Math.ceil(larg / d) + 2, rows = Math.ceil((yb - ya) / d) + 2, celulas = cols * rows;
        garantirEspaco(pontos.length, celulas);
        let n = 0;
        for (let i = 0; i < pontos.length; i++) {
            const y = pontos[i].y;
            if (y >= ya && y <= yb) sel[n++] = i;
        }
        inicio.fill(0, 0, celulas + 1);
        for (let k = 0; k < n; k++) {
            const p = pontos[sel[k]];
            const cx = Math.min(cols - 1, Math.max(0, Math.floor(p.x / d) + 1));
            const cy = Math.min(rows - 1, Math.max(0, Math.floor((p.y - ya) / d) + 1));
            const c = cy * cols + cx;
            celula[k] = c;
            inicio[c + 1]++;
        }
        for (let c = 0; c < celulas; c++) inicio[c + 1] += inicio[c];
        const pos = inicio.slice(0, celulas);
        for (let k = 0; k < n; k++) ordem[pos[celula[k]]++] = sel[k];

        const ligar = (a, b) => {
            const dx = a.x - b.x, dy = a.y - b.y, q = dx * dx + dy * dy;
            if (q >= d2) return;
            const f = 1 - Math.sqrt(q) / d;
            linhas[Math.min(FAIXAS - 1, Math.floor(f * FAIXAS))].push(a.x, a.y, b.x, b.y);
        };
        for (let cy = 0; cy < rows; cy++) {
            for (let cx = 0; cx < cols; cx++) {
                const c = cy * cols + cx, ci = inicio[c], cf = inicio[c + 1];
                if (ci === cf) continue;
                for (let i = ci; i < cf; i++) {
                    const a = pontos[ordem[i]];
                    for (let j = i + 1; j < cf; j++) ligar(a, pontos[ordem[j]]);
                    // vizinhos "para frente": direita, e a linha de baixo (esquerda, meio, direita)
                    if (cx + 1 < cols) { const v = c + 1; for (let j = inicio[v]; j < inicio[v + 1]; j++) ligar(a, pontos[ordem[j]]); }
                    if (cy + 1 < rows) {
                        for (let ox = -1; ox <= 1; ox++) {
                            const nx = cx + ox;
                            if (nx < 0 || nx >= cols) continue;
                            const v = c + cols + ox;
                            for (let j = inicio[v]; j < inicio[v + 1]; j++) ligar(a, pontos[ordem[j]]);
                        }
                    }
                }
            }
        }

        // Linhas primeiro (mais fracas quanto mais longe), pontinhos por cima.
        ctx.lineWidth = 1 / zoom;
        for (let k = 0; k < FAIXAS; k++) {
            const s = linhas[k];
            if (!s.length) continue;
            ctx.strokeStyle = 'rgba(' + cor.linha + ',' + (cor.opLinha * (k + 0.5) / FAIXAS).toFixed(3) + ')';
            ctx.beginPath();
            for (let i = 0; i < s.length; i += 4) { ctx.moveTo(s[i], s[i + 1]); ctx.lineTo(s[i + 2], s[i + 3]); }
            ctx.stroke();
            s.length = 0;
        }
        ctx.fillStyle = 'rgba(' + cor.ponto + ',' + cor.opPonto + ')';
        ctx.beginPath();
        for (let k = 0; k < n; k++) {
            const p = pontos[sel[k]], r = p.r / zoom;
            if (r <= 0 || p.y < y0 - rMax || p.y > y1 + rMax) continue;
            ctx.moveTo(p.x + r, p.y);
            ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        }
        ctx.fill();
        if (parcial) ctx.restore();
    }

    function desenharTudo() { desenhar(0, alt); tudo = false; }

    function quadro(agora) {
        pedido = 0;
        if (!canvas || document.hidden) return;              // volta quando a aba aparecer de novo
        if (!caixa.getClientRects().length) {                // escondido (alto contraste, "sem animações")
            espera = setTimeout(agendar, 700);
            return;
        }
        if (!larg && !medir()) { espera = setTimeout(agendar, 700); return; }
        const passo = ultimo ? Math.min(3, (agora - ultimo) / (1000 / 60)) : 1;
        ultimo = agora;
        mover(passo);
        quadros++;
        // Página comprida: a cada quadro redesenha só a parte que está na tela; a cada meio
        // segundo, a página toda (é o que aparece no print de página inteira).
        const topo = -caixa.getBoundingClientRect().top;
        const margem = (DISTANCIA + RAIO_MAX) / zoom;
        const y0 = Math.max(0, topo - margem), y1 = Math.min(alt, topo + window.innerHeight + margem);
        if (tudo || quadros % 30 === 0 || (y0 <= 0 && y1 >= alt)) desenharTudo();
        else desenhar(y0, y1);
        agendar();
    }

    function agendar() {
        clearTimeout(espera);
        if (!pedido && canvas) pedido = requestAnimationFrame(quadro);
    }

    function aoRedimensionar() {
        if (!canvas) return;
        if (medir() && tudo) desenharTudo();                 // redesenha na hora: nada de imagem esticada
        agendar();
    }

    // O zoom do navegador muda a densidade de pixels da tela; avisa quando isso acontece.
    function vigiarZoom() {
        if (!window.matchMedia) return;
        const mq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
        const mudou = () => {
            if (mq.removeEventListener) mq.removeEventListener('change', mudou); else mq.removeListener(mudou);
            aoRedimensionar();
            vigiarZoom();
        };
        if (mq.addEventListener) mq.addEventListener('change', mudou); else mq.addListener(mudou);
    }

    function iniciarParticulas(novoTema) {
        if (!document.body) return;
        tema = novoTema === 'dark' || novoTema === 'light' || novoTema === 'gradiente' ? novoTema : temaAtual();
        cor = CORES[tema];
        if (!canvas || !caixa || !caixa.isConnected || canvas.parentNode !== caixa) prepararCanvas();
        tudo = true;
        if (medir()) desenharTudo();
        agendar();
    }

    window.iniciarParticulas = iniciarParticulas;

    function iniciar() {
        iniciarParticulas();
        vigiarZoom();
        window.addEventListener('resize', aoRedimensionar);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) { ultimo = 0; agendar(); }
        });
        // Trocou o tema (por qualquer tela ou botão): refaz as cores dos pontinhos.
        new MutationObserver(() => {
            if (temaAtual() !== tema) iniciarParticulas();
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
