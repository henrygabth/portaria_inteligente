// Correções da auditoria de 06/12/2026 na conta e na sessão: aceite dos termos no servidor (E3),
// tempo real fechado na hora ao desativar/trocar a senha (E4) e troca de e-mail com senha (E5).
// Sem banco e sem node_modules: bibliotecas e models simulados.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const raiz = path.join(__dirname, '..');

const fakes = {
    jsonwebtoken: {
        sign: payload => 'tok.' + Buffer.from(JSON.stringify(payload)).toString('base64url'),
        verify: token => {
            if (!String(token).startsWith('tok.')) throw new Error('invalid');
            return JSON.parse(Buffer.from(String(token).slice(4), 'base64url').toString());
        }
    },
    bcrypt: { hash: async s => 'h:' + s, compare: async (s, h) => h === 'h:' + s }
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
    const r = { codigo: 200, corpo: null };
    r.status = c => { r.codigo = c; return r; };
    r.json = c => { r.corpo = c; return r; };
    return r;
};

process.env.JWT_SECRET = 'segredo-de-teste';
const bancoFake = { query: async () => [[]] };
mock('config/banco.js', bancoFake);

// ------------------------------------------------------------------ models e utilitários simulados
const conta = { id_usuario: 5, nome: 'Fulana de Tal', email: 'fulana@exemplo.com', senha: 'h:SenhaAtual1', status: '1', tipo_usuario: 'PAI', token_versao: 0 };
const usuarios = {
    registro: { status: '1', tipo_usuario: 'PAI', token_versao: 0, primeiro_acesso: 0, termos_versao: '2026-11' },
    atualizacoes: [], trocas: [], status: [],
    buscarStatusPorId: async () => usuarios.registro,
    estaAtivo: u => String(u?.status ?? '1') !== '0',
    buscarEmailDeOutro: async () => null,
    buscarContaPorId: async () => ({ ...conta }),
    buscarSenhaHashPorId: async () => conta.senha,
    trocarSenha: async (id, hash) => { usuarios.trocas.push({ id, hash }); },
    atualizarConta: async (...args) => { usuarios.atualizacoes.push(args); },
    buscarPorEmail: async () => ({ ...conta }),
    buscarPorId: async id => ({ id_usuario: id, nome: 'Pessoa da Equipe', email: 'equipe@exemplo.com', tipo_usuario: 'PORTARIA', status: '1' }),
    atualizarStatus: async (id, st) => { usuarios.status.push({ id, st }); },
    definirSenhaTemporaria: async () => {},
    pedidosEmAndamento: async () => 0,
    anonimizar: async () => {}
};
mock('model/usuariosModel.js', usuarios);
const emails = [];
mock('utils/email.js', { enviarEmail: async opcoes => { emails.push(opcoes); } });
mock('utils/verificarEmail.js', { verificarEmail: async () => ({ valido: true }) });
mock('utils/auditoria.js', { registrar: () => {} });
mock('model/doisFatoresModel.js', { esquecerAparelhos: async () => {} });
const encerrados = [];
mock('utils/tempoReal.js', { encerrarUsuario: id => { encerrados.push(Number(id)); return 1; } });

const { auth, gerarTokenSessao } = require(path.join(raiz, 'middlewares/authenticar.js'));
const ctl = require(path.join(raiz, 'controller/usuariosController.js'));
const esperarFila = () => new Promise(r => setImmediate(r));

// ------------------------------------------------------------------ E3
const rodar = async (metodo, rota) => {
    const [baseUrl, ...resto] = rota.replace(/^\/api\/(\w+)/, '/api/$1 ').split(' ');
    const req = { method: metodo, baseUrl, path: resto.join('') || '/', headers: { authorization: `Bearer ${gerarTokenSessao({ id_usuario: 5, tipo_usuario: 'PAI', token_versao: 0 })}` } };
    const r = novoRes(); let passou = false;
    await auth(req, r, () => { passou = true; });
    return { passou, r };
};

test('E3: sem o aceite da versão atual dos termos, a API só deixa aceitar, ver a conta ou definir a 1ª senha', async () => {
    usuarios.registro = { status: '1', tipo_usuario: 'PAI', token_versao: 0, primeiro_acesso: 0, termos_versao: null };
    for (const [metodo, rota] of [['GET', '/api/pedidos/solicitante/5'], ['PUT', '/api/usuarios/conta'], ['GET', '/api/tempo-real/eventos'], ['GET', '/api/usuarios/aceitar-termos']]) {
        const { passou, r } = await rodar(metodo, rota);
        assert.equal(passou, false, `${metodo} ${rota}`);
        assert.equal(r.codigo, 403);
        assert.equal(r.corpo.aceitarTermos, true);
    }
    for (const [metodo, rota] of [['POST', '/api/usuarios/aceitar-termos'], ['GET', '/api/usuarios/conta'], ['POST', '/api/usuarios/primeira-senha']]) {
        assert.equal((await rodar(metodo, rota)).passou, true, `${metodo} ${rota}`);
    }
    // Versão antiga também precisa aceitar de novo.
    usuarios.registro.termos_versao = '2025-01';
    assert.equal((await rodar('GET', '/api/pedidos/solicitante/5')).r.corpo.aceitarTermos, true);
    // Com o aceite atual, tudo normal.
    usuarios.registro.termos_versao = '2026-11';
    assert.equal((await rodar('GET', '/api/pedidos/solicitante/5')).passou, true);
    // Banco ainda sem a coluna (migração não rodou): não tranca ninguém.
    usuarios.registro = { status: '1', tipo_usuario: 'PAI', token_versao: 0, primeiro_acesso: 0 };
    assert.equal((await rodar('GET', '/api/pedidos/solicitante/5')).passou, true);
    // Primeiro acesso vem antes: até trocar a senha, a resposta é trocarSenha.
    usuarios.registro = { status: '1', tipo_usuario: 'PAI', token_versao: 0, primeiro_acesso: 1, termos_versao: null };
    assert.equal((await rodar('GET', '/api/pedidos/solicitante/5')).r.corpo.trocarSenha, true);
    assert.equal((await rodar('POST', '/api/usuarios/primeira-senha')).passou, true);
    usuarios.registro = { status: '1', tipo_usuario: 'PAI', token_versao: 0, primeiro_acesso: 0, termos_versao: '2026-11' };
});

// ------------------------------------------------------------------ E5
const atualizar = async corpo => { const r = novoRes(); await ctl.atualizarConta({ body: corpo, usuario: { id_usuario: 5, tipo_usuario: 'PAI', nome: conta.nome }, headers: {} }, r); return r; };

test('E5: trocar o e-mail exige a senha atual e avisa o e-mail antigo', async () => {
    usuarios.atualizacoes.length = 0; emails.length = 0;
    const semSenha = await atualizar({ nome: conta.nome, email: 'outra@exemplo.com' });
    assert.equal(semSenha.codigo, 400);
    assert.match(semSenha.corpo.erro, /senha atual para trocar o e-mail/);
    const errada = await atualizar({ nome: conta.nome, email: 'outra@exemplo.com', senhaAtual: 'Errada123' });
    assert.equal(errada.codigo, 400);
    assert.match(errada.corpo.erro, /Senha atual incorreta/);
    assert.equal(usuarios.atualizacoes.length, 0, 'nada muda sem a senha certa');

    const certa = await atualizar({ nome: conta.nome, email: 'Outra@Exemplo.com', senhaAtual: 'SenhaAtual1' });
    assert.equal(certa.codigo, 200);
    assert.equal(usuarios.atualizacoes[0][2], 'outra@exemplo.com');
    await esperarFila();
    const aviso = emails.find(e => e.to === 'fulana@exemplo.com');
    assert.ok(aviso, 'o e-mail ANTIGO recebe o aviso');
    assert.match(aviso.subject, /e-mail da sua conta foi alterado/);
    assert.match(aviso.text, /o\*+a@exemplo\.com/, 'o e-mail novo vai mascarado');
    assert.doesNotMatch(aviso.text, /outra@exemplo\.com/);
    assert.equal(usuarios.trocas.length, 0, 'trocar o e-mail não troca a senha');
});

test('E5: mudar só nome/telefone (ou mandar o mesmo e-mail) continua sem pedir senha', async () => {
    usuarios.atualizacoes.length = 0; emails.length = 0;
    assert.equal((await atualizar({ nome: 'Fulana T.', telefone: '11987654321' })).codigo, 200);
    assert.equal((await atualizar({ nome: 'Fulana T.', email: ' FULANA@exemplo.com ' })).codigo, 200);
    await esperarFila();
    assert.equal(emails.length, 0, 'sem troca de e-mail, sem aviso');
    // Nova senha continua exigindo a senha atual.
    assert.equal((await atualizar({ novaSenha: 'NovaSenha123' })).codigo, 400);
});

// ------------------------------------------------------------------ E4 (o controller fecha o tempo real na hora)
test('E4: desativar perfil, trocar/redefinir senha, reenviar convite e excluir conta fecham o tempo real da pessoa', async () => {
    const admin = { id_usuario: 1, tipo_usuario: 'ADMIN', nome: 'Admin' };
    encerrados.length = 0;
    await ctl.alterarStatus({ params: { id: '30' }, body: { ativo: true }, usuario: admin, headers: {} }, novoRes());
    assert.deepEqual(encerrados, [], 'reativar não derruba ninguém');
    await ctl.alterarStatus({ params: { id: '30' }, body: { ativo: false }, usuario: admin, headers: {} }, novoRes());
    assert.deepEqual(encerrados, [30]);

    encerrados.length = 0;
    await ctl.reenviarConvite({ params: { id: '31' }, body: {}, usuario: admin, headers: {} }, novoRes());
    assert.deepEqual(encerrados, [31]);

    encerrados.length = 0;
    const link = fakes.jsonwebtoken.sign({ id_usuario: 5, proposito: 'reset', tv: 0 });
    const r = novoRes();
    await ctl.redefinirSenha({ body: { token: link, novaSenha: 'NovaSenha123' }, headers: {} }, r);
    assert.equal(r.codigo, 200);
    assert.deepEqual(encerrados, [5]);

    encerrados.length = 0;
    assert.equal((await atualizar({ nome: conta.nome })).codigo, 200);
    assert.deepEqual(encerrados, [], 'mudar só o nome não derruba');
    const troca = await atualizar({ senhaAtual: 'SenhaAtual1', novaSenha: 'NovaSenha123' });
    assert.equal(troca.codigo, 200);
    assert.ok(troca.corpo.token, 'esta aba recebe o token novo');
    assert.deepEqual(encerrados, [5]);

    encerrados.length = 0;
    const exclusao = novoRes();
    await ctl.excluirConta({ body: { senha: 'SenhaAtual1', confirmacao: 'EXCLUIR' }, usuario: { id_usuario: 5, tipo_usuario: 'PAI' }, headers: {} }, exclusao);
    assert.equal(exclusao.codigo, 200);
    assert.deepEqual(encerrados, [5]);
});

// ------------------------------------------------------------------ E22 e E23 (Vincular Responsável)
const alunosReal = require(path.join(raiz, 'model/alunosModel.js'));
const vinculosReal = require(path.join(raiz, 'model/responsaveisAlunosModel.js'));
const transacao = [];
const conexaoFake = {
    async beginTransaction() { transacao.push('BEGIN'); },
    async commit() { transacao.push('COMMIT'); },
    async rollback() { transacao.push('ROLLBACK'); },
    release() { transacao.push('RELEASE'); }
};
bancoFake.getConnection = async () => conexaoFake;
const vincularResp = async corpo => {
    const r = novoRes();
    await ctl.criarResponsavel({ body: { nome: 'Rui Responsável', cpf: '123.456.789-09', email: 'rui@exemplo.com', telefone: '11987654321', nome_aluno: 'Ana Aluna', turma_id: 1, rm: '2026001', ...corpo }, usuario: { id_usuario: 1, tipo_usuario: 'SECRETARIA', nome: 'Sec' }, headers: {} }, r);
    return r;
};

test('E22: RM obrigatório e só com letras, números, ponto, barra ou traço', async () => {
    usuarios.buscarPorEmail = async () => null;
    alunosReal.conflitoDeMatricula = async () => null;
    for (const rm of [undefined, '', '   ']) {
        const r = await vincularResp({ rm });
        assert.equal(r.codigo, 400, `rm ${JSON.stringify(rm)}`);
        assert.match(r.corpo.erro, /Informe o RM/);
    }
    for (const rm of ['AB_12', '12 34', '12;3', 'x'.repeat(51)]) assert.equal((await vincularResp({ rm })).codigo, 400, rm);
    assert.equal(transacao.length, 0, 'nada começou a ser gravado');
});

test('E22: conta nova, aluno e vínculo na mesma transação (se o vínculo falha, a conta não fica criada)', async () => {
    const chamadas = [];
    usuarios.buscarPorEmail = async () => null;
    usuarios.cadastrar = async (...args) => { chamadas.push(['conta', args.at(-1)]); return 70; };
    alunosReal.conflitoDeMatricula = async () => null;
    alunosReal.buscarOuCriar = async (nome, turma, rm, conn) => { chamadas.push(['aluno', conn, rm]); return 33; };
    vinculosReal.vincular = async (u, a, parentesco, conn) => { chamadas.push(['vinculo', conn, u, a]); };
    emails.length = 0; transacao.length = 0;
    process.env.BASE_URL = 'https://portaria.exemplo.com/';

    const ok = await vincularResp({ rm: '2026-001/A' });
    assert.equal(ok.codigo, 201);
    assert.deepEqual(transacao, ['BEGIN', 'COMMIT', 'RELEASE']);
    assert.deepEqual(chamadas.map(c => c[0]), ['conta', 'aluno', 'vinculo']);
    for (const c of chamadas) assert.equal(c[1], conexaoFake, `${c[0]} usa a conexão da transação`);
    assert.equal(chamadas[1][2], '2026-001/A');
    assert.deepEqual(chamadas[2].slice(2), [70, 33]);

    // E23: e-mail de boas-vindas com o nome certo, a troca obrigatória e o botão para o login.
    const boasVindas = emails.at(-1);
    assert.equal(boasVindas.to, 'rui@exemplo.com');
    assert.match(boasVindas.html, /Bem-vindo ao Portaria Inteligente/);
    assert.match(boasVindas.html, /No primeiro acesso você vai receber um código de 6 números neste e-mail e criar a sua própria senha/);
    assert.match(boasVindas.html, /href="https:\/\/portaria\.exemplo\.com\/login\.html"/);
    assert.match(boasVindas.text, /Entre em: https:\/\/portaria\.exemplo\.com\/login\.html/);
    assert.doesNotMatch(boasVindas.html + boasVindas.text, /Controle de Saídas|Recomendamos alterar/);
    assert.equal(ok.corpo.senha_temporaria, undefined, 'e-mail enviado: a senha não volta na tela');

    // Falha no vínculo: desfaz tudo, não manda e-mail e responde erro.
    chamadas.length = 0; transacao.length = 0; emails.length = 0;
    vinculosReal.vincular = async () => { throw new Error('falhou o vínculo'); };
    const falhou = await vincularResp({});
    assert.equal(falhou.codigo, 500);
    assert.deepEqual(transacao, ['BEGIN', 'ROLLBACK', 'RELEASE']);
    assert.equal(emails.length, 0);

    // RM de outro aluno descoberto dentro da transação: 409 e nada fica gravado.
    transacao.length = 0;
    alunosReal.buscarOuCriar = async () => { throw Object.assign(new Error('O RM 2026001 já pertence ao aluno Outro.'), { status: 409 }); };
    const conflito = await vincularResp({});
    assert.equal(conflito.codigo, 409);
    assert.deepEqual(transacao, ['BEGIN', 'ROLLBACK', 'RELEASE']);
    delete process.env.BASE_URL;
});

test('E22: vincular a uma conta de responsável desativada avisa a secretaria', async () => {
    alunosReal.conflitoDeMatricula = async () => null;
    alunosReal.buscarOuCriar = async () => 34;
    vinculosReal.pertence = async () => false;
    vinculosReal.vincular = async () => {};
    usuarios.buscarPorEmail = async () => ({ id_usuario: 80, nome: 'Rui Responsável', email: 'rui@exemplo.com', tipo_usuario: 'PAI', status: '0' });
    const desativada = await vincularResp({});
    assert.equal(desativada.codigo, 200);
    assert.match(desativada.corpo.mensagem, /Aluno vinculado à conta já existente de Rui Responsável/);
    assert.match(desativada.corpo.mensagem, /esta conta está desativada.*reative o perfil em Gerenciar Perfis/);
    usuarios.buscarPorEmail = async () => ({ id_usuario: 80, nome: 'Rui Responsável', email: 'rui@exemplo.com', tipo_usuario: 'PAI', status: '1' });
    assert.doesNotMatch((await vincularResp({})).corpo.mensagem, /desativada/);
    usuarios.buscarPorEmail = async () => ({ ...conta });
});

test('E22/E23: campo RM com teclado de texto e cabeçalho/rodapé dos e-mails com "Portaria Inteligente"', () => {
    const fs = require('node:fs');
    assert.match(fs.readFileSync(path.join(raiz, 'public/secretaria.html'), 'utf8'), /id="rmAluno" inputmode="text"/);
    const { montarEmailHtml } = require(path.join(raiz, 'utils/emailTemplate.js'));
    const html = montarEmailHtml({ titulo: 'Teste' });
    assert.match(html, /Portaria Inteligente\s*<\/span>/);
    assert.match(html, /Este é um e-mail automático do Portaria Inteligente\./);
    assert.doesNotMatch(html, /Controle de Saídas/);
});
