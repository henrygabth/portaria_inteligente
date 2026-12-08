// Notificações no celular, conferência por foto, importação de alunos, auditoria,
// login em duas etapas, backup/saúde do sistema e LGPD.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const Module = require('node:module');
const { Writable } = require('node:stream');
const zlib = require('node:zlib');
const raiz = path.join(__dirname, '..');
// E27: o servidor roda no fuso da escola (o index.js fixa process.env.TZ): o teste faz o mesmo, para
// não depender do fuso do computador (com TZ=UTC o horário dos avisos saía 3 h diferente).
process.env.TZ = 'America/Sao_Paulo';
const ler = f => fs.readFileSync(path.join(raiz, f), 'utf8');
// O nome da instituição de ensino não é escrito aqui: tests/apoio/nomesProibidos.js guarda só o hash dele.
const { encontrar } = require('./apoio/nomesProibidos');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste';
delete process.env.DOIS_FATORES;

// ------------------------------------------------------------------ dublês
const fakes = {
    jsonwebtoken: {
        sign: (payload) => 'tok.' + Buffer.from(JSON.stringify(payload)).toString('base64url'),
        verify: (token) => JSON.parse(Buffer.from(String(token).slice(4), 'base64url').toString())
    },
    bcrypt: { hash: async s => '$2b$h:' + s, compare: async (s, h) => h === '$2b$h:' + s },
    nodemailer: { createTransport: () => ({ sendMail: async () => ({}) }) }
};
const resolverOriginal = Module._resolveFilename;
Module._resolveFilename = function (pedido, ...resto) {
    if (fakes[pedido]) return `fake:${pedido}`;
    return resolverOriginal.call(this, pedido, ...resto);
};
for (const [nome, exp] of Object.entries(fakes)) require.cache[`fake:${nome}`] = { id: nome, filename: nome, loaded: true, exports: exp };
const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};
const novoRes = () => {
    const r = { codigo: 200, corpo: null, cabecalhos: {} };
    r.status = c => { r.codigo = c; return r; };
    r.json = c => { r.corpo = c; return r; };
    r.set = h => { Object.assign(r.cabecalhos, h); return r; };
    r.send = c => { r.corpo = c; return r; };
    return r;
};
const auditados = [];
mock('config/banco.js', { query: async () => [[]], getConnection: async () => ({ beginTransaction() {}, query: async () => [[]], commit() {}, rollback() {}, release() {} }) });
mock('model/auditoriaModel.js', { inserir: async l => { auditados.push(l); } });
const emails = [];
let falharEmail = false; // D7: simula o Brevo fora do ar
mock('utils/email.js', { enviarEmail: async o => { if (falharEmail) throw new Error('e-mail fora do ar'); emails.push(o); } });
mock('utils/verificarEmail.js', { verificarEmail: async () => ({ valido: true }) });
const esperar = () => new Promise(r => setImmediate(() => setImmediate(r)));

// ================================================================== WEB PUSH
const push = require(path.join(raiz, 'utils/push.js'));

test('push: criptografia confere com o vetor oficial da RFC 8291', () => {
    const local = crypto.createECDH('prime256v1');
    local.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
    const corpo = push.criptografar('When I grow up, I want to be a watermelon',
        'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
        { ecdh: local, salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') });
    assert.equal(corpo.toString('base64url'),
        'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('push: o navegador consegue abrir a mensagem (acentos incluídos)', () => {
    const cli = crypto.createECDH('prime256v1'); cli.generateKeys();
    const auth = crypto.randomBytes(16).toString('base64url');
    const texto = JSON.stringify({ titulo: 'Lucas saiu da escola', corpo: 'Saída às 11:55. Retorno previsto: 13:00.' });
    assert.equal(push.descriptografar(push.criptografar(texto, cli.getPublicKey().toString('base64url'), auth), cli, auth), texto);
});

test('push: assinatura VAPID (ES256) é válida para o serviço de push', () => {
    const chaves = push.gerarChavesVapid();
    const cab = push.cabecalhoVapid('https://fcm.googleapis.com/fcm/send/abc', chaves, 'mailto:escola@exemplo.com');
    const [, jwt, k] = cab.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, chaves.publica);
    const [h, c, s] = jwt.split('.');
    const pub = Buffer.from(chaves.publica, 'base64url');
    const chave = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
    assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: chave, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://fcm.googleapis.com');
});

test('push: envio usa aes128gcm e marca inscrição expirada (410) para apagar', async () => {
    process.env.VAPID_PUBLIC_KEY = 'x'; push._limparCache();
    const ch = push.gerarChavesVapid();
    process.env.VAPID_PUBLIC_KEY = ch.publica; process.env.VAPID_PRIVATE_KEY = ch.privada; push._limparCache();
    const cli = crypto.createECDH('prime256v1'); cli.generateKeys();
    const ins = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc', p256dh: cli.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
    let pedido = null;
    const ok = await push.enviarParaInscricao(ins, { titulo: 'Teste', tag: 'pedido-1' }, { fetch: async (url, o) => { pedido = o; return { ok: true, status: 201 }; } });
    assert.deepEqual(ok, { ok: true });
    assert.equal(pedido.headers['Content-Encoding'], 'aes128gcm');
    assert.match(pedido.headers.Authorization, /^vapid t=.+, k=/);
    assert.equal(JSON.parse(push.descriptografar(pedido.body, cli, ins.auth)).titulo, 'Teste');
    const exp = await push.enviarParaInscricao(ins, { titulo: 'x' }, { fetch: async () => ({ ok: false, status: 410 }) });
    assert.equal(exp.expirada, true);
});

test('push: só aceita inscrição https com chaves do tamanho certo', () => {
    const { _inscricaoValida: valida } = require(path.join(raiz, 'controller/pushController.js'));
    const cli = crypto.createECDH('prime256v1'); cli.generateKeys();
    const keys = { p256dh: cli.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
    assert.equal(valida({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }), true);
    assert.equal(valida({ endpoint: 'http://fcm.googleapis.com/x', keys }), false);
    assert.equal(valida({ endpoint: 'https://x.com', keys: { ...keys, p256dh: 'abc' } }), false);
    assert.equal(valida(null), false);
});

test('push: textos dos avisos para a família e para a equipe', () => {
    const { textos } = require(path.join(raiz, 'utils/avisosPush.js'));
    const p = { nome_aluno: 'Lucas Martins', turma: '2º A', hora_saida_real: '2026-11-16T11:55:00', hora_prevista_retorno: '2026-11-16T13:00:00' };
    assert.match(textos('SAIDA', p).familia[0], /Lucas saiu da escola/);
    assert.match(textos('SAIDA', p).familia[1], /11:55/);
    assert.equal(textos('APROVADA', p).equipe, undefined);
    assert.match(textos('NAO_RETORNOU', p).equipe[1], /Lucas Martins \(2º A\)/);
    assert.ok(textos('ATRASADO', p).familia && textos('ATRASADO', p).equipe);
});

test('push: o mesmo aviso não é enviado duas vezes (agendador repete a cada minuto)', async () => {
    let enviados = 0, publicados = 0;
    mock('model/pushModel.js', {
        vistos: new Set(),
        async marcarAvisado(id, tipo) { const k = id + tipo; if (this.vistos.has(k)) return false; this.vistos.add(k); return true; },
        responsaveisDoPedido: async () => [5], usuariosComPapel: async () => [2], listarPorUsuarios: async () => []
    });
    mock('model/pedidosModel.js', { buscarParaNotificacao: async () => ({ nome_aluno: 'Ana', hora_prevista_retorno: '2026-11-16T13:00:00' }) });
    const pushId = require.resolve(path.join(raiz, 'utils/push.js'));
    const tr = require(path.join(raiz, 'utils/tempoReal.js'));
    const orig = tr.publicarParaPapeis; tr.publicarParaPapeis = () => { publicados++; return 0; };
    const origU = push.enviarParaUsuarios, origP = push.enviarParaPapeis;
    push.enviarParaUsuarios = async () => { enviados++; return 1; }; push.enviarParaPapeis = async () => { enviados++; return 1; };
    delete require.cache[require.resolve(path.join(raiz, 'utils/avisosPush.js'))];
    require.cache[pushId].exports = push;
    const { _avisarPedido } = require(path.join(raiz, 'utils/avisosPush.js'));
    await _avisarPedido(7, 'ATRASADO');
    await _avisarPedido(7, 'ATRASADO');
    assert.equal(enviados, 2);  // família + equipe, uma vez só
    assert.equal(publicados, 1); // aviso na tela da secretaria/portaria
    tr.publicarParaPapeis = orig; push.enviarParaUsuarios = origU; push.enviarParaPapeis = origP;
});

test('service worker mostra a notificação e abre a tela certa ao tocar', () => {
    const sw = ler('public/sw.js');
    assert.match(sw, /addEventListener\('push'/);
    assert.match(sw, /showNotification/);
    assert.match(sw, /notificationclick/);
    assert.match(sw, /openWindow/);
});

// ================================================================== PORTARIA: FOTO
test('portaria confere a foto antes de liberar e "não é o aluno" avisa a secretaria', () => {
    const js = ler('public/js/general/portaria.js');
    assert.match(js, /function confirmarIdentidade/);
    assert.match(js, /É o aluno/);
    assert.match(js, /\/auditoria\/identificacao/);
    assert.doesNotMatch(js.slice(js.indexOf('async function liberarSaida')), /confirm\(pergunta\)/);
});

// ================================================================== IMPORTAÇÃO
const { conferir, lerData } = require(path.join(raiz, 'utils/importarAlunos.js'));
const TURMAS = [{ id_turma: 1, sala_turma: '1º A' }, { id_turma: 2, sala_turma: '2º A' }];

test('importação: datas em dd/mm/aaaa, aaaa-mm-dd e número do Excel', () => {
    assert.deepEqual(lerData('14/03/2011'), { ok: true, valor: '2011-03-14' });
    assert.deepEqual(lerData('2011-03-14'), { ok: true, valor: '2011-03-14' });
    assert.deepEqual(lerData('40616'), { ok: true, valor: '2011-03-14' });
    assert.equal(lerData('31/02/2012').ok, false);
    assert.equal(lerData('').valor, null);
});

test('importação: confere turma (sem diferenciar acento/maiúscula), duplicados e erros', () => {
    const r = conferir([
        { nome: 'Bruno Teixeira', matricula: '27001', turma: '1º a' },
        { nome: 'Ana Clara Dias', matricula: '24001', turma: '2º A' },
        { nome: 'Eduarda Lima', turma: '9º Z' },
        { nome: 'X', turma: '1º A' },
        { nome: 'Bruno Teixeira', matricula: '27009', turma: '1º A' },
        { nome: 'Carla <script>', turma: '1º A' }
    ], TURMAS, { matriculasExistentes: new Set(['24001']), nomesExistentes: new Set() });
    assert.deepEqual(r.map(l => l.situacao), ['novo', 'existe', 'erro', 'erro', 'erro', 'erro']);
    assert.equal(r[0].turma_id, 1);
    assert.match(r[2].motivo, /não existe/);
    assert.match(r[4].motivo, /repetido/);
    const comCriacao = conferir([{ nome: 'Eduarda Lima', turma: '9º Z' }], TURMAS, { criarTurmas: true });
    assert.equal(comCriacao[0].situacao, 'novo');
    assert.equal(comCriacao[0].turma_nova, true);
    assert.throws(() => conferir([], TURMAS), /vazia/);
});

test('importação: leitor de CSV do navegador (separador ; e aspas)', () => {
    const ctx = { window: {}, TextDecoder, Uint8Array, DataView, Blob: class {}, Response: class {} };
    vm.runInNewContext(ler('public/js/general/planilha.js'), ctx);
    const linhas = ctx.window.PIPlanilha._lerCsv('Nome;Turma\r\n"Silva; Ana";1º A\r\nPedro "Pê";2º A\r\n');
    assert.deepEqual(JSON.parse(JSON.stringify(linhas)), [['Nome', 'Turma'], ['Silva; Ana', '1º A'], ['Pedro "Pê"', '2º A']]);
    assert.equal(ctx.window.PIPlanilha._colunaIndice('AB12'), 27);
});

test('importação: rota só para secretaria/admin, com limite de 1 MB', () => {
    assert.match(ler('api/alunosRotas.js'), /rotas\.post\('\/importar', auth, exigirPapel\('SECRETARIA', 'ADMIN'\)/);
    assert.match(ler('index.js'), /\/api\/alunos\/importar' \? jsonGrande/);
});

// ================================================================== AUDITORIA
test('auditoria: registra em segundo plano e nunca derruba a operação', async () => {
    const { registrar } = require(path.join(raiz, 'utils/auditoria.js'));
    registrar({ usuario: { id_usuario: 2, nome: 'Helena', tipo_usuario: 'secretaria' }, ip: '10.0.0.1' }, 'PEDIDO_APROVADO', { alvo_tipo: 'PEDIDO', alvo_id: 48 });
    await esperar();
    const l = auditados.at(-1);
    assert.equal(l.acao, 'PEDIDO_APROVADO');
    assert.equal(l.papel, 'SECRETARIA');
    assert.equal(l.descricao, 'Saída aprovada');
    assert.equal(l.ip, '10.0.0.1');
});

test('auditoria: CSV protege contra fórmula no Excel e filtros são validados', () => {
    const ctl = require(path.join(raiz, 'controller/auditoriaController.js'));
    assert.equal(ctl._csv('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(ctl._csv('normal'), 'normal');
    const f = ctl._lerFiltros({ de: '2026-11-01', ate: "2026-11-30' OR 1=1", acao: 'DROP', usuario: '12' });
    assert.deepEqual(f, { de: '2026-11-01', ate: null, acao: null, usuario: 12, busca: null });
});

test('auditoria: aprovar, recusar, liberar, retorno e cadastros ficam registrados', () => {
    const p = ler('controller/pedidosController.js');
    ['PEDIDO_APROVADO', 'PEDIDO_RECUSADO', 'SAIDA_REGISTRADA', 'RETORNO_REGISTRADO', 'PEDIDO_CANCELADO'].forEach(a => assert.match(p, new RegExp(`'${a}'`), a));
    const u = ler('controller/usuariosController.js');
    ['LOGIN', 'LOGIN_FALHOU', 'USUARIO_CRIADO', 'PERFIL_DESATIVADO', 'SENHA_REDEFINIDA', 'RESPONSAVEL_VINCULADO'].forEach(a => assert.match(u, new RegExp(a), a));
    assert.match(ler('controller/alunosController.js'), /ALUNO_APAGADO/);
    assert.doesNotMatch(ler('model/auditoriaModel.js'), /UPDATE auditoria|DELETE FROM auditoria/);
});

// ================================================================== 2 ETAPAS + LGPD
const codigos = [];
const confiaveis = new Set();
const doisFatores = {
    hash: t => crypto.createHash('sha256').update(String(t)).digest('hex'),
    criarCodigo: async (u, desafio, codigo) => { codigos.push({ codigo_id: codigos.length + 1, usuario_id: u, desafio, codigo_hash: doisFatores.hash(codigo), tentativas: 0, usado: 0, codigo }); },
    codigosRecentes: async () => 0,
    buscarDesafio: async d => { const c = codigos.find(x => x.desafio === d && !x.usado); return c ? { ...c } : null; },
    registrarErro: async id => { codigos[id - 1].tentativas++; },
    marcarUsado: async id => { if (codigos[id - 1].usado) return false; codigos[id - 1].usado = 1; return true; },
    confiarAparelho: async (u, token) => { confiaveis.add(u + ':' + token); },
    aparelhoConfiavel: async (u, token) => confiaveis.has(u + ':' + token),
    esquecerAparelhos: async () => {}, limparAntigos: async () => {}
};
mock('model/doisFatoresModel.js', doisFatores);
const contas = {
    'helena@escola.test': { id_usuario: 2, nome: 'Helena', email: 'helena@escola.test', tipo_usuario: 'SECRETARIA', senha: '$2b$h:Senha1234', status: '1', token_versao: 0, primeiro_acesso: 0, termos_versao: '2026-11' },
    'pai@familia.test': { id_usuario: 5, nome: 'Fernanda', email: 'pai@familia.test', tipo_usuario: 'PAI', senha: '$2b$h:Senha1234', status: '1', token_versao: 0, primeiro_acesso: 0, termos_versao: null }
};
const usuarios = {
    anonimizados: [], emAndamento: 0,
    buscarPorEmail: async e => contas[e] || null,
    buscarContaPorId: async id => Object.values(contas).find(c => c.id_usuario === id) || null,
    buscarSenhaHashPorId: async id => Object.values(contas).find(c => c.id_usuario === id)?.senha,
    estaAtivo: u => String(u.status) === '1',
    pedidosEmAndamento: async () => usuarios.emAndamento,
    anonimizar: async id => { usuarios.anonimizados.push(id); },
    exportarDados: async id => ({ conta: { id_usuario: id }, alunos_vinculados: [] }),
    registrarAceiteTermos: async () => {}
};
mock('model/usuariosModel.js', usuarios);
const ctlU = require(path.join(raiz, 'controller/usuariosController.js'));
const chamar = async (fn, body, usuario) => { const r = novoRes(); await fn({ body, usuario, headers: {}, ip: '127.0.0.1' }, r); return r; };

test('2 etapas: secretaria e família recebem código por e-mail', async () => {
    const pai = await chamar(ctlU.login, { email: 'pai@familia.test', senha: 'Senha1234' });
    assert.equal(pai.corpo.doisFatores, true);
    assert.equal(pai.corpo.token, undefined);
    const codigoPai = codigos.at(-1);
    const entrou = await chamar(ctlU.confirmarCodigo, { desafio: pai.corpo.desafio, codigo: codigoPai.codigo });
    assert.ok(entrou.corpo.token);
    assert.equal(entrou.corpo.redirecionarPara, 'home.html');
    assert.equal(entrou.corpo.aceitarTermos, true); // LGPD: ainda não aceitou a versão atual
    const sec = await chamar(ctlU.login, { email: 'helena@escola.test', senha: 'Senha1234' });
    assert.equal(sec.corpo.doisFatores, true);
    assert.equal(sec.corpo.token, undefined);
    assert.match(sec.corpo.email, /^h\*+a@escola\.test$/);
    await esperar();
    assert.match(emails.at(-1).subject, /^\d{6} é o seu código de acesso/);
});

test('2 etapas: código errado conta tentativa; certo entra e pode confiar no aparelho', async () => {
    const sec = await chamar(ctlU.login, { email: 'helena@escola.test', senha: 'Senha1234' });
    const registro = codigos.at(-1);
    const errado = registro.codigo === '000000' ? '111111' : '000000';
    const r1 = await chamar(ctlU.confirmarCodigo, { desafio: sec.corpo.desafio, codigo: errado });
    assert.equal(r1.codigo, 400); assert.match(r1.corpo.erro, /4 tentativa/);
    const r2 = await chamar(ctlU.confirmarCodigo, { desafio: sec.corpo.desafio, codigo: registro.codigo, confiar: true });
    assert.equal(r2.codigo, 200); assert.ok(r2.corpo.token); assert.ok(r2.corpo.dispositivo);
    // Reusar o mesmo código não funciona.
    assert.equal((await chamar(ctlU.confirmarCodigo, { desafio: sec.corpo.desafio, codigo: registro.codigo })).codigo, 400);
    // Aparelho confiável: próximo login sem código.
    const direto = await chamar(ctlU.login, { email: 'helena@escola.test', senha: 'Senha1234', dispositivo: r2.corpo.dispositivo });
    assert.ok(direto.corpo.token);
    assert.equal(direto.corpo.doisFatores, undefined);
});

test('2 etapas: 5 erros bloqueiam o código', async () => {
    const sec = await chamar(ctlU.login, { email: 'helena@escola.test', senha: 'Senha1234' });
    codigos.at(-1).tentativas = 5;
    const r = await chamar(ctlU.confirmarCodigo, { desafio: sec.corpo.desafio, codigo: codigos.at(-1).codigo });
    assert.equal(r.codigo, 429); assert.equal(r.corpo.expirado, true);
});

test('LGPD: baixar meus dados gera um arquivo JSON', async () => {
    const r = await chamar(ctlU.meusDados, {}, { id_usuario: 5, tipo_usuario: 'PAI' });
    assert.match(r.cabecalhos['Content-Disposition'], /attachment; filename="meus-dados/);
    assert.equal(JSON.parse(r.corpo).conta.id_usuario, 5);
});

test('LGPD: exclusão exige senha + EXCLUIR, só para responsável e sem saída em andamento', async () => {
    const pai = { id_usuario: 5, tipo_usuario: 'PAI' };
    assert.equal((await chamar(ctlU.excluirConta, { senha: 'Senha1234', confirmacao: 'EXCLUIR' }, { id_usuario: 2, tipo_usuario: 'SECRETARIA' })).codigo, 403);
    assert.equal((await chamar(ctlU.excluirConta, { senha: 'Senha1234', confirmacao: 'sim' }, pai)).codigo, 400);
    assert.equal((await chamar(ctlU.excluirConta, { senha: 'errada', confirmacao: 'EXCLUIR' }, pai)).codigo, 400);
    usuarios.emAndamento = 1;
    assert.equal((await chamar(ctlU.excluirConta, { senha: 'Senha1234', confirmacao: 'EXCLUIR' }, pai)).codigo, 409);
    usuarios.emAndamento = 0;
    const ok = await chamar(ctlU.excluirConta, { senha: 'Senha1234', confirmacao: 'EXCLUIR' }, pai);
    assert.equal(ok.codigo, 200);
    assert.deepEqual(usuarios.anonimizados, [5]);
});

test('LGPD: aceite exige a versão atual; página da política existe e não cita instituição de ensino', async () => {
    const { VERSAO_TERMOS } = require(path.join(raiz, 'utils/lgpd.js'));
    assert.equal((await chamar(ctlU.aceitarTermos, { aceito: true, versao: 'velha' }, { id_usuario: 5 })).codigo, 400);
    assert.equal((await chamar(ctlU.aceitarTermos, { aceito: true, versao: VERSAO_TERMOS }, { id_usuario: 5 })).codigo, 200);
    const pol = ler('public/politica-privacidade.html');
    assert.match(pol, new RegExp(`Versão ${VERSAO_TERMOS}`));
    assert.match(pol, /art\. 18/);
    assert.deepEqual(encontrar(pol, ['instituicao']), []);
    assert.doesNotMatch(pol, /TCC/i);
    assert.match(ler('public/trocar-senha.html'), /id="tsTermos"/);
});

// ================================================================== BACKUP E SAÚDE
test('backup: SQL com CREATE + INSERT e valores escapados, compactado em gzip', async () => {
    const { valorSql, escreverBackup } = require(path.join(raiz, 'utils/backup.js'));
    assert.equal(valorSql("O'Neil\\n"), "'O\\'Neil\\\\n'");
    assert.equal(valorSql(null), 'NULL');
    assert.equal(valorSql(Buffer.from([0xff, 0xd8])), "X'ffd8'");
    const db = {
        query: async (sql) => {
            if (/DATABASE\(\)/.test(sql)) return [[{ banco: 'escola', versao: '8.0' }]];
            if (/SHOW FULL TABLES/.test(sql)) return [[{ Tables_in_escola: 'turmas' }]];
            if (/SHOW CREATE TABLE/.test(sql)) return [[{ 'Create Table': 'CREATE TABLE `turmas` (`id_turma` int)' }]];
            if (/SELECT \* FROM `turmas`/.test(sql)) return [[{ id_turma: 1, sala_turma: "1º A'" }]];
            return [[]];
        }
    };
    const partes = [];
    await escreverBackup(new Writable({ write(c, e, cb) { partes.push(c); cb(); } }), db);
    const sql = zlib.gunzipSync(Buffer.concat(partes)).toString();
    assert.match(sql, /DROP TABLE IF EXISTS `turmas`;\nCREATE TABLE `turmas`/);
    assert.match(sql, /INSERT INTO `turmas` \(`id_turma`, `sala_turma`\) VALUES\n\(1, '1º A\\''\);/);
    assert.match(sql, /SET FOREIGN_KEY_CHECKS = 1/);
});

test('saúde do sistema: situação geral pelo pior item; backup só para ADMIN', () => {
    const { _nivel } = require(path.join(raiz, 'controller/sistemaController.js'));
    assert.equal(_nivel([{ situacao: 'ok' }, { situacao: 'atencao' }]), 'atencao');
    assert.equal(_nivel([{ situacao: 'ok' }, { situacao: 'erro' }, { situacao: 'atencao' }]), 'erro');
    assert.equal(_nivel([{ situacao: 'ok' }]), 'ok');
    const rotas = ler('api/sistemaRotas.js');
    assert.match(rotas, /get\('\/backup', auth, exigirPapel\('ADMIN'\)/);
    assert.match(rotas, /get\('\/saude', auth, exigirPapel\('ADMIN', 'SECRETARIA'\)/);
});

test('telas novas: auditoria, saúde, importar, privacidade e avisos no celular', () => {
    const sec = ler('public/secretaria.html');
    ['tela-auditoria', 'tela-saude', 'btnImportarAlunos', 'admin-recursos.js', 'planilha.js'].forEach(t => assert.ok(sec.includes(t), t));
    assert.match(ler('public/js/general/layout.js'), /tela-auditoria/);
    for (const p of ['public/home.html', 'public/conta.html']) {
        assert.match(ler(p), /data-privacidade/, p);
        assert.match(ler(p), /privacidade\.js/, p);
    }
    for (const p of ['public/home.html', 'public/secretaria.html', 'public/portaria.html']) assert.match(ler(p), /push-cliente\.js/, p);
    assert.match(ler('public/js/general/index.js'), /usuarios\/login\/codigo/);
});

test('tabelas novas são criadas sozinhas ao iniciar', () => {
    const { TABELAS_NOVAS } = require(path.join(raiz, 'utils/migrar.js'));
    assert.deepEqual(TABELAS_NOVAS.map(t => t[0]), ['config_sistema', 'push_inscricoes', 'push_envios', 'auditoria', 'login_codigos', 'contatos_comerciais', 'dispositivos_confiaveis']);
    const sql = ler('database/migration_seguranca_lgpd_push_up.sql');
    TABELAS_NOVAS.forEach(([n]) => assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${n}`)));
});

// ================================================================== MANUTENÇÃO
test('2 etapas: a portaria também recebe o código por e-mail', async () => {
    contas['portaria@escola.test'] = { id_usuario: 9, nome: 'Seu José', email: 'portaria@escola.test', tipo_usuario: 'PORTARIA', senha: '$2b$h:Senha1234', status: '1', token_versao: 0, primeiro_acesso: 0, termos_versao: '2026-11' };
    const r = await chamar(ctlU.login, { email: 'portaria@escola.test', senha: 'Senha1234' });
    assert.equal(r.corpo.doisFatores, true);
    assert.equal(r.corpo.token, undefined);
});

test('2 etapas: o professor também recebe o código por e-mail e entra no painel dele', async () => {
    contas['prof@escola.test'] = { id_usuario: 11, nome: 'Carla Souza', email: 'prof@escola.test', tipo_usuario: 'PROFESSOR', senha: '$2b$h:Senha1234', status: '1', token_versao: 0, primeiro_acesso: 0, termos_versao: '2026-11' };
    const r = await chamar(ctlU.login, { email: 'prof@escola.test', senha: 'Senha1234' });
    assert.equal(r.corpo.doisFatores, true);
    assert.equal(r.corpo.token, undefined);
    const entrou = await chamar(ctlU.confirmarCodigo, { desafio: r.corpo.desafio, codigo: codigos.at(-1).codigo });
    assert.ok(entrou.corpo.token);
    assert.equal(entrou.corpo.redirecionarPara, 'professor.html');
});

test('2 etapas: só o responsável pode desligar o código, com a senha; o login passa a pedir só a senha', async () => {
    usuarios.definirDoisFatores = async (id, desligado) => { Object.values(contas).find(c => c.id_usuario === id).dois_fatores_desligado = desligado ? 1 : 0; };
    const pai = { id_usuario: 5, tipo_usuario: 'PAI' };
    // a tela da conta mostra a opção só para o responsável
    let r = await chamar(ctlU.getConta, {}, pai);
    assert.deepEqual(r.corpo.codigo_login, { pode_escolher: true, ligado: true });
    assert.equal(r.corpo.dois_fatores_desligado, undefined);
    r = await chamar(ctlU.getConta, {}, { id_usuario: 11, tipo_usuario: 'PROFESSOR' });
    assert.deepEqual(r.corpo.codigo_login, { pode_escolher: false, ligado: true });
    // professor e secretaria não podem desligar
    assert.equal((await chamar(ctlU.alterarCodigoLogin, { ligado: false, senhaAtual: 'Senha1234' }, { id_usuario: 11, tipo_usuario: 'PROFESSOR' })).codigo, 403);
    assert.equal((await chamar(ctlU.alterarCodigoLogin, { ligado: false, senhaAtual: 'Senha1234' }, { id_usuario: 2, tipo_usuario: 'SECRETARIA' })).codigo, 403);
    // desligar exige a senha certa
    assert.equal((await chamar(ctlU.alterarCodigoLogin, { ligado: false }, pai)).codigo, 400);
    assert.equal((await chamar(ctlU.alterarCodigoLogin, { ligado: false, senhaAtual: 'errada123' }, pai)).codigo, 400);
    r = await chamar(ctlU.alterarCodigoLogin, { ligado: false, senhaAtual: 'Senha1234' }, pai);
    assert.equal(r.codigo, 200);
    assert.deepEqual(r.corpo.codigo_login, { pode_escolher: true, ligado: false });
    await esperar();
    assert.match(emails.at(-1).subject, /Código por e-mail desligado/);
    assert.equal(emails.at(-1).to, 'pai@familia.test');
    // agora o login do responsável entra só com a senha
    const direto = await chamar(ctlU.login, { email: 'pai@familia.test', senha: 'Senha1234' });
    assert.equal(direto.corpo.doisFatores, undefined);
    assert.ok(direto.corpo.token);
    // ligar de novo não pede senha e volta a pedir o código
    r = await chamar(ctlU.alterarCodigoLogin, { ligado: true }, pai);
    assert.equal(r.codigo, 200);
    const comCodigo = await chamar(ctlU.login, { email: 'pai@familia.test', senha: 'Senha1234' });
    assert.equal(comCodigo.corpo.doisFatores, true);
    // a tela tem o cartão e a rota existe
    assert.match(ler('public/js/general/privacidade.js'), /codigo-login/);
    assert.match(ler('api/usuariosRotas.js'), /'\/conta\/codigo-login', auth/);
    assert.match(ler('utils/migrar.js'), /garantirColuna\('usuarios', 'dois_fatores_desligado'/);
});

test('manter acordado: visita /api/saude no Render e pode ser desligado', async () => {
    const { iniciarManterAcordado } = require(path.join(raiz, 'utils/manterAcordado.js'));
    const antes = { ...process.env };
    delete process.env.MANTER_ACORDADO; delete process.env.MANTER_ACORDADO_URL;
    process.env.RENDER_EXTERNAL_URL = 'https://portaria-teste.onrender.com/';
    let chamado = null, agendado = null;
    const r = iniciarManterAcordado({ fetch: async u => { chamado = u; return { ok: true }; }, setInterval: (fn, ms) => { agendado = ms; return 1; } });
    assert.equal(r.url, 'https://portaria-teste.onrender.com/api/saude');
    assert.equal(agendado, 10 * 60 * 1000); // menos que os 15 min que o Render espera para "dormir"
    await r.visitar();
    assert.equal(chamado, 'https://portaria-teste.onrender.com/api/saude');
    process.env.MANTER_ACORDADO = 'desligado';
    assert.equal(iniciarManterAcordado({ fetch: async () => ({}), setInterval: () => 1 }), null);
    delete process.env.MANTER_ACORDADO; delete process.env.RENDER_EXTERNAL_URL;
    assert.equal(iniciarManterAcordado({ fetch: async () => ({}), setInterval: () => 1 }), null); // fora do Render: não faz nada
    Object.assign(process.env, antes);
});

test('versão do Node fixada para o Render', () => {
    const pkg = JSON.parse(ler('package.json'));
    assert.equal(pkg.engines.node, '24.x');
    assert.equal(ler('.node-version').trim(), '24');
});

// ================================================================== SALAS E TURMAS
test('turmas: nome e turno validados (turno aceita sem acento) e nada de HTML', () => {
    const { _validar } = require(path.join(raiz, 'controller/turmasController.js'));
    assert.deepEqual(_validar({ sala_turma: '  1º   Ano A ', turno: 'MANHA' }), { sala_turma: '1º Ano A', turno: 'Manhã' });
    assert.ok(_validar({ sala_turma: '', turno: 'Tarde' }).erro);
    assert.ok(_validar({ sala_turma: '1º A', turno: 'Madrugada' }).erro);
    assert.ok(_validar({ sala_turma: '<b>x</b>', turno: 'Tarde' }).erro);
});

test('turmas: não duplica nome, e só remove turma sem alunos e sem professores', async () => {
    const base = { 1: { id_turma: 1, sala_turma: '1º A', turno: 'Manhã' }, 2: { id_turma: 2, sala_turma: '2º B', turno: 'Tarde' } };
    const vinculos = { 1: { alunos: 12, professores: 1 }, 2: { alunos: 0, professores: 0 } };
    const apagadas = [];
    mock('model/turmasModel.js', {
        buscarPorId: async id => base[id] || null,
        buscarMesmoNome: async (nome, ignorar = 0) => Object.values(base).find(t => t.sala_turma.toLowerCase() === nome.toLowerCase() && t.id_turma !== ignorar) || null,
        cadastrar: async () => 3, atualizar: async () => true,
        contarVinculos: async id => vinculos[id], apagar: async id => { apagadas.push(id); return true; }
    });
    delete require.cache[require.resolve(path.join(raiz, 'controller/turmasController.js'))];
    const ctl = require(path.join(raiz, 'controller/turmasController.js'));
    const chamarT = async (fn, body, params = {}) => { const r = novoRes(); await fn({ body, params, usuario: { id_usuario: 2, tipo_usuario: 'SECRETARIA' }, headers: {} }, r); return r; };
    assert.equal((await chamarT(ctl.cadastrar, { sala_turma: '1º a', turno: 'Manhã' })).codigo, 409);
    assert.equal((await chamarT(ctl.cadastrar, { sala_turma: '3º C', turno: 'Noite' })).codigo, 201);
    assert.equal((await chamarT(ctl.atualizar, { sala_turma: '2º B', turno: 'Manhã' }, { id: '1' })).codigo, 409);
    assert.equal((await chamarT(ctl.atualizar, { sala_turma: '1º A', turno: 'Integral' }, { id: '1' })).codigo, 200);
    const emUso = await chamarT(ctl.apagar, {}, { id: '1' });
    assert.equal(emUso.codigo, 409); assert.match(emUso.corpo.erro, /12 aluno/);
    assert.equal((await chamarT(ctl.apagar, {}, { id: '2' })).codigo, 200);
    assert.deepEqual(apagadas, [2]);
    assert.equal((await chamarT(ctl.apagar, {}, { id: '99' })).codigo, 404);
});

test('turmas: tela "Salas e Turmas" na secretaria, rotas só para secretaria/admin', () => {
    const html = ler('public/secretaria.html');
    assert.match(html, /id="tela-turmas"/);
    assert.match(html, /mostrarTela\('tela-turmas'\)/);
    assert.match(ler('public/js/general/layout.js'), /tela-turmas/);
    const rotas = ler('api/turmasRotas.js');
    assert.match(rotas, /put\('\/:id', auth, exigirPapel\('SECRETARIA', 'ADMIN'\)/);
    assert.match(rotas, /delete\('\/:id', auth, exigirPapel\('SECRETARIA', 'ADMIN'\)/);
});

// ================================================================== LOGINS DA EQUIPE
test('equipe: admin cria secretaria/portaria/professor com senha temporária e convite por e-mail', async () => {
    const criados = [];
    usuarios.cadastrarEquipe = async (nome, cpf, email, tel, hash, tipo) => { criados.push({ nome, cpf, email, tel, hash, tipo }); return 40 + criados.length; };
    const admin = { id_usuario: 1, nome: 'Admin', tipo_usuario: 'ADMIN' };
    emails.length = 0;
    const r = await chamar(ctlU.criarEquipe, { nome: 'Maria Souza', email: 'Maria@Escola.test', tipo_usuario: 'secretaria' }, admin);
    assert.equal(r.codigo, 201);
    assert.equal(r.corpo.email_enviado, true);
    assert.equal(r.corpo.senha_temporaria, undefined, 'D7: convite enviado, a senha não aparece na tela');
    const senha = emails.at(-1).text.match(/Senha temporária: ([A-Za-z2-9]{10})/)[1];
    assert.equal(criados[0].tipo, 'SECRETARIA');
    assert.equal(criados[0].email, 'maria@escola.test');
    assert.match(criados[0].cpf, /^PROV-[0-9a-f]{10}$/); // CPF opcional para a equipe
    assert.equal(criados[0].hash, '$2b$h:' + senha); // só o hash vai para o banco
    assert.match(emails.at(-1).subject, /acesso ao Portaria Inteligente foi criado/);
    assert.match(emails.at(-1).html, new RegExp(senha));
    // D7: e-mail fora do ar -> a senha temporária volta para a tela, para ser passada pessoalmente.
    falharEmail = true;
    const semEmail = await chamar(ctlU.criarEquipe, { nome: 'Carla Dias', email: 'carla@escola.test', tipo_usuario: 'PORTARIA' }, admin);
    falharEmail = false;
    assert.equal(semEmail.codigo, 201);
    assert.equal(semEmail.corpo.email_enviado, false);
    assert.match(semEmail.corpo.senha_temporaria, /^[A-Za-z2-9]{10}$/);
    assert.equal(criados.at(-1).hash, '$2b$h:' + semEmail.corpo.senha_temporaria);
    for (const tipo of ['PORTARIA', 'PROFESSOR']) {
        assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Pessoa ' + tipo, email: 'novo-' + tipo.toLowerCase() + '@escola.test', tipo_usuario: tipo }, admin)).codigo, 201);
    }
});

test('equipe: secretaria não cria secretaria nem admin; dados inválidos são recusados', async () => {
    const sec = { id_usuario: 2, nome: 'Helena', tipo_usuario: 'SECRETARIA' };
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Outra Secretária', email: 'outra@escola.test', tipo_usuario: 'SECRETARIA' }, sec)).codigo, 403);
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Super', email: 'super@escola.test', tipo_usuario: 'ADMIN' }, { ...sec, tipo_usuario: 'ADMIN' })).codigo, 400);
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Porteiro Novo', email: 'porteiro@escola.test', tipo_usuario: 'PORTARIA' }, sec)).codigo, 201);
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Jo', email: 'jo@escola.test', tipo_usuario: 'PORTARIA' }, sec)).codigo, 400);
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Sem Email', email: 'nao-e-email', tipo_usuario: 'PORTARIA' }, sec)).codigo, 400);
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Fulano', email: 'f@escola.test', tipo_usuario: 'PORTARIA', cpf: '123' }, sec)).codigo, 400);
    assert.equal((await chamar(ctlU.criarEquipe, { nome: 'Repetida', email: 'helena@escola.test', tipo_usuario: 'PORTARIA' }, sec)).codigo, 409);
});

test('equipe: reenviar convite gera nova senha, exige troca e respeita quem pode gerir quem', async () => {
    const pessoas = {
        9: { id_usuario: 9, nome: 'Seu José', email: 'portaria@escola.test', tipo_usuario: 'PORTARIA', status: '1' },
        2: { id_usuario: 2, nome: 'Helena', email: 'helena@escola.test', tipo_usuario: 'SECRETARIA', status: '1' },
        7: { id_usuario: 7, nome: 'Desligado', email: 'x@escola.test', tipo_usuario: 'PORTARIA', status: '0' }
    };
    const definidas = [];
    usuarios.buscarPorId = async id => pessoas[id] || null;
    usuarios.definirSenhaTemporaria = async (id, hash) => { definidas.push([id, hash]); };
    const sec = { id_usuario: 3, nome: 'Outra', tipo_usuario: 'SECRETARIA' };
    const chamarId = async (id, quem) => { const r = novoRes(); await ctlU.reenviarConvite({ params: { id: String(id) }, body: {}, usuario: quem, headers: {} }, r); return r; };
    const ok = await chamarId(9, sec);
    assert.equal(ok.codigo, 200);
    assert.equal(definidas[0][0], 9);
    assert.equal(ok.corpo.senha_temporaria, undefined, 'D7: convite enviado, a senha não aparece na tela');
    assert.equal(definidas[0][1], '$2b$h:' + emails.at(-1).text.match(/Senha temporária: ([A-Za-z2-9]{10})/)[1]);
    assert.match(emails.at(-1).subject, /Nova senha temporária/);
    falharEmail = true;
    const semEmail = await chamarId(9, sec);
    falharEmail = false;
    assert.equal(semEmail.corpo.email_enviado, false);
    assert.equal(definidas.at(-1)[1], '$2b$h:' + semEmail.corpo.senha_temporaria);
    assert.equal((await chamarId(2, sec)).codigo, 403);                         // secretaria não mexe em secretaria
    assert.equal((await chamarId(2, { id_usuario: 1, tipo_usuario: 'ADMIN' })).codigo, 200); // admin pode
    assert.equal((await chamarId(7, sec)).codigo, 409);                         // perfil desativado
    assert.equal((await chamarId(3, sec)).codigo, 400);                         // a própria conta
});

test('equipe: tela tem o botão "Novo login da equipe" e as rotas exigem secretaria/admin', () => {
    assert.match(ler('public/secretaria.html'), /id="btnNovoLoginEquipe"/);
    assert.match(ler('public/js/general/admin-recursos.js'), /\/usuarios\/equipe/);
    const rotas = ler('api/usuariosRotas.js');
    assert.match(rotas, /post\('\/equipe', auth, exigirPapel\('SECRETARIA', 'ADMIN'\)/);
    assert.match(rotas, /post\('\/:id\/convite', auth, exigirPapel\('SECRETARIA', 'ADMIN'\)/);
});

// ================================================================== PÁGINA DE APRESENTAÇÃO (link da bio)
test('contato: valida, salva o pedido e avisa os administradores por e-mail', async () => {
    const salvos = [];
    mock('model/contatosModel.js', { cadastrar: async c => { salvos.push(c); return 7; }, emailsAdmins: async () => ['admin@escola.test'] });
    delete require.cache[require.resolve(path.join(raiz, 'controller/contatoController.js'))];
    const ctl = require(path.join(raiz, 'controller/contatoController.js'));
    const ok = { nome: 'Ana Souza', escola: 'Colégio Exemplo', cargo: 'Direção', alunos: '201 a 500', email: 'Ana@Exemplo.test', telefone: '(19) 99999-0000', mensagem: 'Oi <b>', aceite: true };
    emails.length = 0;
    const r = await chamar(ctl.enviar, ok);
    assert.equal(r.codigo, 201);
    assert.equal(salvos[0].email, 'ana@exemplo.test');
    assert.equal(salvos[0].telefone, '19999990000');
    await new Promise(s => setImmediate(s));
    assert.equal(emails.at(-1).to, 'admin@escola.test');
    assert.match(emails.at(-1).subject, /Colégio Exemplo/);
    assert.doesNotMatch(emails.at(-1).html, /<b>/);                          // mensagem escapada no e-mail
    for (const [campo, valor] of [['nome', 'A'], ['escola', ''], ['cargo', 'Rei'], ['email', 'x'], ['alunos', '9'], ['aceite', false], ['telefone', '123']]) {
        assert.equal((await chamar(ctl.enviar, { ...ok, [campo]: valor })).codigo, 400, campo);
    }
    const n = salvos.length;
    assert.equal((await chamar(ctl.enviar, { ...ok, site: 'http://spam' })).codigo, 201);   // robô: finge sucesso
    assert.equal(salvos.length, n);                                                          // ...mas não salva
});

test('contato: rota pública com limite, tabela criada sozinha e página com o formulário', () => {
    assert.match(ler('index.js'), /app\.use\('\/api\/contato', contatoRotas\)/);
    assert.match(ler('api/contatoRotas.js'), /limitar\(\{ nome: 'contato-comercial', max: 5/);
    assert.match(ler('utils/migrar.js'), /'contatos_comerciais'/);
    const pagina = ler('public/conheca.html');
    assert.match(pagina, /id="formContato"/);
    assert.match(pagina, /id="ctAceite"/);
    assert.deepEqual(encontrar(pagina, ['instituicao']), []);
    assert.doesNotMatch(pagina, /tcc/i);
});
