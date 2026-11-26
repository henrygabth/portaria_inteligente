// Padrão visual: todas as telas têm o fundo de pontinhos e as telas logadas têm a mesma sidebar/menu.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pub = path.join(__dirname, '..', 'public');
// offline.html fica de fora: precisa abrir sem internet, sem bibliotecas externas.
const paginas = fs.readdirSync(pub).filter(f => f.endsWith('.html') && f !== 'offline.html');
const ler = f => fs.readFileSync(path.join(pub, f), 'utf8');

test('toda tela carrega o particulas.js e nenhuma carrega a biblioteca direto', () => {
    assert(paginas.length >= 12);
    for (const p of paginas) {
        const html = ler(p);
        assert.match(html, /js\/general\/particulas\.js/, `${p} sem particulas.js`);
        assert.doesNotMatch(html, /particles\.min\.js/, `${p} carrega a biblioteca por conta própria`);
    }
});

test('telas de login/cadastro usam pontinhos claros sobre o degradê', () => {
    for (const p of ['login.html', 'index.html', 'register.html', 'recover_password.html', 'reset_password.html']) {
        assert.match(ler(p), /data-fundo="gradiente"/, p);
    }
    // O fundo cobre a página inteira: sem emenda no degradê ao rolar e no print de página inteira.
    const css = fs.readFileSync(path.join(pub, 'css/style.css'), 'utf8');
    assert.match(css, /#particles-js\s*\{[^}]*position:\s*absolute/);
    const body = css.match(/(?:^|\n)body\s*\{([^}]*)\}/)[1];
    assert.match(body, /min-height:\s*100vh/);
    assert.doesNotMatch(body, /(^|[^-])height:\s*100vh/, 'body com altura fixa repete o degradê em faixas');
    assert.match(body, /repeating-linear-gradient\(135deg/);
    assert.doesNotMatch(fs.readFileSync(path.join(pub, 'css/recursos.css'), 'utf8'), /pagina-conheca[^}]*background-attachment:\s*fixed/);
});

test('telas logadas têm navbar, sidebar e menu que empurra o conteúdo', () => {
    const logadas = ['home.html', 'secretaria.html', 'portaria.html', 'professor.html', 'professores-admin.html', 'conta.html'];
    for (const p of logadas) {
        const html = ler(p);
        assert.match(html, /id="menuToggle"/, p);
        assert.match(html, /id="sidebar"/, p);
        assert.match(html, /id="mainContent"/, p);
        assert.match(html, /id="themeToggle"/, p);
    }
    for (const p of ['professor.html', 'professores-admin.html', 'conta.html']) {
        assert.match(ler(p), /js\/general\/layout\.js/, p);
    }
    for (const p of ['professores-admin.html', 'conta.html']) {
        assert.match(ler(p), /data-sidebar-auto/, p);
    }
});

test('só particulas.js inicia as partículas (sem cópias locais)', () => {
    const dir = path.join(pub, 'js/general');
    for (const f of fs.readdirSync(dir)) {
        if (f === 'particulas.js') continue;
        assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /function iniciarParticulas|particlesJS\(/, f);
    }
});

test('particulas.js desenha sozinho (funciona offline) e acompanha zoom e tamanho da tela', () => {
    const js = fs.readFileSync(path.join(pub, 'js/general/particulas.js'), 'utf8');
    assert.doesNotMatch(js, /https?:\/\//, 'não carrega biblioteca de fora');
    assert.match(js, /devicePixelRatio/);
    assert.match(js, /ResizeObserver/);
    assert.match(js, /window\.iniciarParticulas\s*=/);
    assert.match(js, /className = 'particulas'/, 'o CSS de acessibilidade esconde canvas.particulas');
});

test('o professor não usa o painel de ADMIN e o admin não cai numa tela que a API recusa', () => {
    const js = fs.readFileSync(path.join(pub, 'js/general/professor.js'), 'utf8');
    assert.match(js, /ADMIN'\) \{ location\.href = 'selecionar-painel\.html'/);
});
