// Dúvidas decididas na auditoria de 06/12/2026: D4/D12 (especificação), D5 ("Não é este aluno")
// e D7 (senha temporária da equipe só na tela se o e-mail falhar). Sem banco: models simulados.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = f => fs.readFileSync(path.join(raiz, f), 'utf8');
process.env.TZ = 'America/Sao_Paulo';

const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

// ------------------------------------------------------------------ D4 e D12
test('D4/D12: a especificação descreve a chegada atrasada nos alertas e o evento "pedido" do tempo real', () => {
    const espec = ler('ESPECIFICACAO_DO_SISTEMA.md');
    const s510 = espec.slice(espec.indexOf('### 5.10'), espec.indexOf('### 5.11'));
    assert.match(s510, /`ALERTAS_EQUIPE=criticos`.*\*\*só\*\* atraso, não retorno e chegada atrasada/);
    const s13 = espec.slice(espec.search(/\n## 13\b/), espec.search(/\n## 14\b/));
    assert.match(s13, /`pedido`: pedido novo/);
    // O código continua emitindo o evento "pedido" (o texto acompanha o código, não o contrário).
    assert.match(ler('model/pedidosModel.js'), /'pedido'/);
});

// ------------------------------------------------------------------ D5
mock('config/banco.js', { query: async () => [[]] });
let pedidoAtual = null;
let statusDepois = null;
let atualizacao = async () => true;
const mudancas = [];
mock('model/pedidosModel.js', {
    buscarParaNotificacao: async () => pedidoAtual,
    atualizarStatus: async (...args) => { mudancas.push(args); return atualizacao(); },
    obterStatus: async () => statusDepois
});
mock('model/auditoriaModel.js', {});
const registros = [];
mock('utils/auditoria.js', { registrar: (req, acao, dados) => registros.push({ acao, ...dados }), ROTULOS: {} });
const mensagens = [];
mock('model/chatEquipeModel.js', {
    ladoDoPapel: () => 'PORTARIA',
    enviar: async (id, lado, texto) => { mensagens.push(texto); return { id: 1 }; },
    buscar: async () => ({ id: 1 })
});
mock('utils/tempoReal.js', { publicarParaPapeis: () => 0 });
const pushes = [];
mock('utils/push.js', { enviarParaPapeis: (papeis, msg) => { pushes.push(msg); return Promise.resolve(1); } });
const ctlAud = require(path.join(raiz, 'controller/auditoriaController.js'));

const res = () => ({ code: 200, dados: null, status(c) { this.code = c; return this; }, json(d) { this.dados = d; return this; } });
const identificar = async () => {
    const r = res();
    await ctlAud.identificacao({ body: { pedido_id: 21 }, usuario: { id_usuario: 3, tipo_usuario: 'PORTARIA' }, headers: {} }, r);
    return r;
};
const zerar = () => { mudancas.length = 0; registros.length = 0; mensagens.length = 0; pushes.length = 0; };
const ontem = () => { const d = new Date(); d.setDate(d.getDate() - 1); return d; };

test('D5: "Não é este aluno" de pedido aprovado hoje devolve à secretaria e avisa com o texto certo', async () => {
    zerar();
    pedidoAtual = { nome_aluno: 'Aluno Teste', turma: '2º B', status: 'APROVADA', hora_prevista_saida: new Date() };
    atualizacao = async () => true;
    const r = await identificar();
    assert.equal(r.code, 201);
    assert.equal(r.dados.voltouParaSecretaria, true);
    assert.equal(mudancas[0][1], 'PENDENTE');
    assert.match(mensagens[0], /NÃO confere com a foto cadastrada\. A saída não foi registrada e o pedido voltou para as solicitações pendentes/);
    assert.equal(registros[0].acao, 'IDENTIFICACAO_NAO_CONFERE');
    assert.equal(pushes.length, 1, 'a secretaria continua sendo avisada');
});

test('D5: se a saída já tinha sido registrada, o aviso NÃO diz que ela não foi registrada', async () => {
    zerar();
    pedidoAtual = { nome_aluno: 'Aluno Teste', turma: null, status: 'APROVADA', hora_prevista_saida: new Date() };
    atualizacao = async () => { const e = new Error('mudou'); e.status = 409; throw e; };
    statusDepois = 'EM_SAIDA'; // outra aba liberou antes
    const r = await identificar();
    assert.equal(r.code, 201);
    assert.equal(r.dados.voltouParaSecretaria, false);
    for (const texto of [mensagens[0], registros[0].descricao, r.dados.mensagem]) {
        assert.match(texto, /já tinha sido registrada antes: confira se quem saiu era mesmo o aluno/);
        assert.doesNotMatch(texto, /saída não foi registrada/);
    }
    assert.equal(pushes.length, 1);

    // Os outros casos contam a situação real.
    assert.match(ctlAud._situacaoReal(false, 'CONCLUIDA'), /já tinha sido registrada antes/);
    assert.match(ctlAud._situacaoReal(false, 'PENDENTE'), /não foi registrada.*aguardando conferência/);
    assert.match(ctlAud._situacaoReal(false, 'CANCELADA'), /já estava cancelado/);
    assert.match(ctlAud._situacaoReal(false, 'RECUSADA'), /já estava recusado/);
});

test('D5: só pedidos do dia (pedido de outro dia responde 409 e não avisa ninguém)', async () => {
    zerar();
    pedidoAtual = { nome_aluno: 'Aluno Teste', turma: '2º B', status: 'APROVADA', hora_prevista_saida: ontem() };
    const r = await identificar();
    assert.equal(r.code, 409);
    assert.match(r.dados.erro, /não é de hoje/);
    assert.equal(mudancas.length + registros.length + mensagens.length + pushes.length, 0);

    pedidoAtual = null;
    assert.equal((await identificar()).code, 404);
});

// ------------------------------------------------------------------ D7
test('D7: a tela da equipe só mostra a senha temporária quando ela vem na resposta (e-mail falhou)', () => {
    const js = ler('public/js/general/admin-recursos.js');
    const ini = js.indexOf('function mostrarSenhaTemporaria(');
    assert.ok(ini >= 0);
    const fim = js.slice(ini + 10).search(/\n\s*(async )?function /);
    const trecho = fim < 0 ? js.slice(ini) : js.slice(ini, ini + 10 + fim);
    assert.match(trecho, /const comSenha = !!r\.senha_temporaria;/);
    assert.match(trecho, /comSenha \?/);
    assert.match(ler('public/secretaria.html'), /admin-recursos\.js\?v=6/);
    // No servidor: a senha só volta na resposta se o convite não saiu.
    const ctl = ler('controller/usuariosController.js');
    assert.equal((ctl.match(/\.\.\.\(emailEnviado \? \{\} : \{ senha_temporaria: senhaTemporaria \}\)/g) || []).length, 2, 'criar e reenviar convite');
});

// ------------------------------------------------------------------ D10
// O nome real não é escrito aqui: tests/apoio/nomesProibidos.js guarda só o hash dele.
const { encontrar } = require('./apoio/nomesProibidos');
const temNomeReal = texto => encontrar(texto, ['pessoa']).length > 0;
test('D10: nenhum arquivo do projeto tem o nome real (conteúdo e nome de arquivo); o roteiro virou VALIDACAO_FLUXO_ESCOLA.md', () => {
    const achados = [];
    const varrer = pasta => {
        for (const item of fs.readdirSync(pasta, { withFileTypes: true })) {
            if (['node_modules', '.git'].includes(item.name)) continue;
            const caminho = path.join(pasta, item.name);
            const relativo = path.relative(raiz, caminho);
            if (temNomeReal(item.name)) achados.push(`nome: ${relativo}`);
            if (item.isDirectory()) varrer(caminho);
            else if (item.isFile() && !item.name.startsWith('.env') && temNomeReal(fs.readFileSync(caminho).toString('latin1'))) achados.push(relativo);
        }
    };
    varrer(raiz);
    assert.deepEqual(achados, []);
    assert.ok(fs.existsSync(path.join(raiz, 'VALIDACAO_FLUXO_ESCOLA.md')));
    for (const f of ['README.md', 'GUIA_FLUXO_ESCOLA_FINAL.md']) assert.match(ler(f), /`VALIDACAO_FLUXO_ESCOLA\.md`/, f);
    // O campo do motivo da recusa (que tinha as mesmas letras por acaso) continua ligado à tela.
    assert.match(ler('public/secretaria.html'), /<textarea id="motivoRecusa"/);
    assert.equal((ler('public/js/general/secretaria.js').match(/getElementById\('motivoRecusa'\)/g) || []).length, 2);
    assert.match(ler('public/secretaria.html'), /secretaria\.js\?v=261209\.1"/);
});

// ------------------------------------------------------------------ D11
test('D11: "Conheça" mostra o e-mail público e não promete backup diário nem que nada se perde', () => {
    const html = ler('public/conheca.html');
    assert.ok((html.match(/href="mailto:portariainteligente950@gmail\.com"/g) || []).length >= 1);
    assert.match(html, /@portariainteligente\.br/);
    assert.doesNotMatch(html, /nenhum registro se perde/i);
    assert.doesNotMatch(html, /backup (diário|todos os dias)/i);
    assert.doesNotMatch(html, /há backup/i);
    // A cópia de segurança que existe de verdade: o administrador baixa pela tela do sistema.
    assert.match(ler('public/secretaria.html'), /id="btnBaixarBackup"/);
});
