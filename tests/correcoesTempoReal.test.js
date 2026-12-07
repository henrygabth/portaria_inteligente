// E4: o tempo real (SSE) deixa de valer para perfil desativado, senha trocada ou conta excluída,
// mesmo com o token ainda dentro das 8 h. O servidor SSE roda de verdade numa porta local.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

mock('config/banco.js', { query: async () => [[]] });
const registros = new Map();
let bancoFora = false;
mock('model/usuariosModel.js', {
    buscarStatusPorId: async id => { if (bancoFora) throw new Error('banco fora'); return registros.get(Number(id)) || null; },
    estaAtivo: u => String(u?.status ?? '1') !== '0'
});
const tempoReal = require(path.join(raiz, 'utils/tempoReal.js'));

function subirServidor() {
    const servidor = http.createServer((req, res) => {
        req.usuario = JSON.parse(req.headers['x-teste-usuario'] || 'null');
        res.status = c => { res.statusCode = c; return res; };
        res.set = h => { for (const [k, v] of Object.entries(h)) res.setHeader(k, v); return res; };
        res.json = b => { res.end(JSON.stringify(b)); return res; };
        tempoReal.conectar(req, res);
    });
    return new Promise(ok => servidor.listen(0, '127.0.0.1', () => ok(servidor)));
}
async function abrir(servidor, usuario) {
    const ctrl = new AbortController();
    const resp = await fetch(`http://127.0.0.1:${servidor.address().port}/`, { headers: { 'x-teste-usuario': JSON.stringify(usuario) }, signal: ctrl.signal });
    const estado = { fechada: false, fechar: () => ctrl.abort() };
    (async () => {
        const leitor = resp.body.getReader();
        try { for (;;) { const { done } = await leitor.read(); if (done) break; } } catch (_) { /* abortado */ }
        estado.fechada = true;
    })();
    return estado;
}
const esperar = ms => new Promise(r => setTimeout(r, ms));

test('E4: a conferência periódica fecha só as conexões que não valem mais', async () => {
    const servidor = await subirServidor();
    try {
        registros.set(40, { status: '1', token_versao: 0 });
        registros.set(41, { status: '1', token_versao: 0 });
        registros.set(42, { status: '1', token_versao: 3 });
        const desativado = await abrir(servidor, { id_usuario: 40, tipo_usuario: 'SECRETARIA', tv: 0 });
        const trocouSenha = await abrir(servidor, { id_usuario: 41, tipo_usuario: 'PAI', tv: 0 });
        const valido = await abrir(servidor, { id_usuario: 42, tipo_usuario: 'PORTARIA', tv: 3 });
        await esperar(50);
        assert.equal(tempoReal.totalConexoes(), 3);

        // Banco fora do ar: ninguém é derrubado por engano.
        bancoFora = true;
        assert.equal(await tempoReal.revalidarConexoes(), 0);
        bancoFora = false;

        registros.set(40, { status: '0', token_versao: 0 });   // perfil desativado
        registros.set(41, { status: '1', token_versao: 1 });   // senha trocada em outro aparelho
        assert.equal(await tempoReal.revalidarConexoes(), 2);
        await esperar(80);
        assert.equal(desativado.fechada, true);
        assert.equal(trocouSenha.fechada, true);
        assert.equal(valido.fechada, false);
        assert.equal(tempoReal.totalConexoes(), 1);

        // Conta apagada: some do banco.
        registros.delete(42);
        assert.equal(await tempoReal.revalidarConexoes(), 1);
        await esperar(50);
        assert.equal(valido.fechada, true);
        assert.equal(tempoReal.totalConexoes(), 0);
    } finally { tempoReal.encerrarTodos(); servidor.close(); }
});

test('E4: encerrarUsuario fecha na hora todas as abas daquela pessoa e só dela', async () => {
    const servidor = await subirServidor();
    try {
        const aba1 = await abrir(servidor, { id_usuario: 50, tipo_usuario: 'PAI', tv: 0 });
        const aba2 = await abrir(servidor, { id_usuario: 50, tipo_usuario: 'PAI', tv: 0 });
        const outra = await abrir(servidor, { id_usuario: 51, tipo_usuario: 'PAI', tv: 0 });
        await esperar(50);
        assert.equal(tempoReal.encerrarUsuario(50), 2);
        assert.equal(tempoReal.encerrarUsuario(999), 0);
        await esperar(80);
        assert.equal(aba1.fechada, true);
        assert.equal(aba2.fechada, true);
        assert.equal(outra.fechada, false);
        outra.fechar();
    } finally { tempoReal.encerrarTodos(); servidor.close(); }
});

test('E4: a conexão guarda a versão do token e a conferência roda a cada minuto', () => {
    const codigo = require('node:fs').readFileSync(path.join(raiz, 'utils/tempoReal.js'), 'utf8');
    assert.match(codigo, /tv: Number\(usuario\.tv \|\| 0\)/);
    assert.match(codigo, /INTERVALO_REVALIDAR_MS = 60000/);
    const ctl = require('node:fs').readFileSync(path.join(raiz, 'controller/usuariosController.js'), 'utf8');
    assert.ok((ctl.match(/tempoReal\.encerrarUsuario\(/g) || []).length >= 5, 'desativar, trocar/redefinir senha, convite e exclusão');
});
