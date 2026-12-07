// Correções da auditoria de 06/12/2026 nos models (o banco é simulado: confere o SQL e os parâmetros).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
process.env.TZ = 'America/Sao_Paulo';

const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

// ------------------------------------------------------------------ banco simulado
let consultas = [];
let responder = () => [[]];
const conexao = {
    transacao: [],
    async beginTransaction() { this.transacao.push('BEGIN'); },
    async commit() { this.transacao.push('COMMIT'); },
    async rollback() { this.transacao.push('ROLLBACK'); },
    release() {},
    async query(sql, params) { consultas.push({ sql, params }); return responder(sql, params); }
};
const banco = {
    async query(sql, params) { consultas.push({ sql, params }); return responder(sql, params); },
    async getConnection() { return conexao; }
};
mock('config/banco.js', banco);
mock('utils/tempoReal.js', { publicarParaPapeis: () => 0, publicarParaUsuario: () => 0 });
const limpar = s => s.replace(/\s+/g, ' ');

test('E2: a lista de alunos do responsável traz o status e só os ativos', async () => {
    const modelo = require(path.join(raiz, 'model/responsaveisAlunosModel.js'));
    consultas = []; responder = () => [[{ aluno_id: 1, status: 'ATIVO' }]];
    await modelo.listarAlunosPorResponsavel(5);
    const sql = limpar(consultas[0].sql);
    assert.match(sql, /a\.status/);
    assert.match(sql, /AND \(a\.status IS NULL OR UPPER\(a\.status\) = 'ATIVO'\)/, 'mesmo critério do horário fixo');
    assert.deepEqual(consultas[0].params, [5]);
});

test('E3: buscarStatusPorId devolve a versão do termo aceita (null = não aceitou; sem coluna = undefined)', async () => {
    const usuarios = require(path.join(raiz, 'model/usuariosModel.js'));
    responder = () => [[{ status: '1', tipo_usuario: 'PAI', token_versao: 2, primeiro_acesso: 0, termos_versao: null }]];
    assert.equal((await usuarios.buscarStatusPorId(5)).termos_versao, null);
    responder = () => [[{ status: '1', tipo_usuario: 'PAI', token_versao: 2, primeiro_acesso: 0, termos_versao: '2026-11' }]];
    assert.equal((await usuarios.buscarStatusPorId(5)).termos_versao, '2026-11');
    responder = () => [[{ status: '1', tipo_usuario: 'PAI', token_versao: 2, primeiro_acesso: 0 }]];
    const semColuna = await usuarios.buscarStatusPorId(5);
    assert.equal(semColuna.termos_versao, undefined);
    assert.ok('termos_versao' in semColuna);
});

test('E6: excluir a conta tira o e-mail dos alertas e o nome/e-mail da auditoria, na mesma transação', async () => {
    const usuarios = require(path.join(raiz, 'model/usuariosModel.js'));
    consultas = []; conexao.transacao = [];
    responder = sql => {
        if (/SELECT nome, email FROM usuarios/.test(sql)) return [[{ nome: 'Fulana de Tal', email: 'fulana@exemplo.com' }]];
        if (/SELECT aluno_id FROM responsaveis_alunos/.test(sql)) return [[{ aluno_id: 3 }, { aluno_id: 4 }]];
        return [{ affectedRows: 1 }];
    };
    await usuarios.anonimizar(9, 'hash-aleatorio');
    assert.deepEqual(conexao.transacao, ['BEGIN', 'COMMIT']);
    const achar = re => consultas.find(c => re.test(limpar(c.sql)));

    const alertas = achar(/UPDATE alertas_email_envios SET email_destino = \?/);
    assert.ok(alertas, 'o e-mail sai do registro de alertas');
    assert.deepEqual(alertas.params, ['removido-9@removido.invalid', 'fulana@exemplo.com']);
    assert.match(limpar(alertas.sql), /ultimo_erro = NULL/);
    assert.match(limpar(alertas.sql), /'DESCARTADO'/, 'o que estava na fila não é mais enviado');

    const nomeColuna = achar(/UPDATE auditoria SET usuario_nome = \?/);
    assert.deepEqual(nomeColuna.params, ['Titular removido', 9]);
    const textos = achar(/UPDATE auditoria SET descricao = REPLACE\(descricao, \?, \?\) WHERE \(usuario_id = \?/);
    assert.deepEqual(textos.params, ['Fulana de Tal', 'Titular removido', 9, 9, '%Fulana de Tal%']);
    const vinculos = achar(/acao = 'RESPONSAVEL_VINCULADO'/);
    assert.deepEqual(vinculos.params, ['conta de Fulana de Tal', 'conta de Titular removido', [3, 4], '%conta de Fulana de Tal%']);
    const email = achar(/UPDATE auditoria SET descricao = REPLACE\(descricao, \?, \?\) WHERE descricao LIKE \?/);
    assert.deepEqual(email.params, ['fulana@exemplo.com', 'e-mail removido', '%fulana@exemplo.com%']);

    // Os vínculos são lidos ANTES de serem apagados.
    const iLeitura = consultas.findIndex(c => /SELECT aluno_id FROM responsaveis_alunos/.test(c.sql));
    const iApaga = consultas.findIndex(c => /DELETE FROM responsaveis_alunos/.test(c.sql));
    assert.ok(iLeitura >= 0 && iLeitura < iApaga);

    // Erro no meio: desfaz tudo.
    consultas = []; conexao.transacao = [];
    responder = sql => { if (/UPDATE auditoria SET usuario_nome/.test(sql)) { const e = new Error('falhou'); e.code = 'ER_LOCK_WAIT_TIMEOUT'; throw e; } return /^\s*SELECT/.test(sql) ? [[]] : [{}]; };
    await assert.rejects(usuarios.anonimizar(9, 'h'));
    assert.deepEqual(conexao.transacao, ['BEGIN', 'ROLLBACK']);
});

test('E6: "Baixar meus dados" traz observações, linha do tempo, aparelhos confiáveis e e-mails enviados', async () => {
    const usuarios = require(path.join(raiz, 'model/usuariosModel.js'));
    consultas = [];
    responder = sql => /FROM usuarios WHERE id_usuario/.test(sql) ? [[{ id_usuario: 9, email: 'fulana@exemplo.com' }]] : [[{ ok: 1 }]];
    const dados = await usuarios.exportarDados(9);
    for (const chave of ['linha_do_tempo_das_solicitacoes', 'aparelhos_confiaveis', 'emails_de_aviso_enviados']) {
        assert.deepEqual(dados[chave], [{ ok: 1 }], chave);
    }
    assert.match(limpar(consultas.find(c => /FROM pedidos_saida WHERE solicitante_id/.test(c.sql)).sql), /observacoes, observacao AS observacao_da_escola/);
    assert.deepEqual(consultas.find(c => /FROM alertas_email_envios/.test(c.sql)).params, ['fulana@exemplo.com']);
    assert.deepEqual(consultas.find(c => /FROM historico_pedidos h JOIN pedidos_saida/.test(c.sql)).params, [9]);
});

test('E7: "fora da escola agora" e "atrasados" contam só as saídas de hoje; as antigas vêm à parte', async () => {
    const relatorios = require(path.join(raiz, 'model/relatoriosModel.js'));
    consultas = [];
    responder = () => [[{ pendentes: 1, aguardandoSaida: 2, foraDaEscola: 3, atrasados: 1, abertosAntigos: 4 }]];
    const agora = await relatorios.situacaoAgora();
    assert.deepEqual(agora, { pendentes: 1, aguardandoSaida: 2, foraDaEscola: 3, atrasados: 1, abertosAntigos: 4 });
    const sql = limpar(consultas[0].sql);
    const deHoje = "DATE(COALESCE(hora_saida_real, hora_prevista_saida)) >= CURDATE()";
    assert.ok(sql.includes(`SUM(status = 'EM_SAIDA' AND ${deHoje}) AS foraDaEscola`));
    assert.ok(sql.includes(`SUM(status = 'EM_SAIDA' AND ${deHoje} AND hora_prevista_retorno IS NOT NULL`));
    assert.ok(sql.includes(`SUM(status = 'EM_SAIDA' AND NOT (${deHoje})) AS abertosAntigos`));

    const pedidos = require(path.join(raiz, 'model/pedidosModel.js'));
    consultas = [];
    responder = sql => /COUNT\(\*\)/.test(sql) ? [[{ total: /NOT \(/.test(sql) ? 4 : 2 }]] : (/AVG/.test(sql) ? [[{ media: null }]] : [[]]);
    const est = await pedidos.obterEstatisticas('2026-12-06');
    assert.equal(est.abertosAntigos, 4);
    assert.equal(est.emSaida, 2);
    const contagemFora = limpar(consultas.find(c => /status = 'EM_SAIDA' AND DATE/.test(c.sql) && !/hora_prevista_retorno IS NOT NULL/.test(c.sql) && !/NOT \(/.test(c.sql)).sql);
    assert.ok(contagemFora.includes(deHoje));

    consultas = [];
    responder = () => [[{ pedidos_saida_id: 1 }]];
    await pedidos.listarSaidasAbertasAntigas(50);
    assert.match(limpar(consultas[0].sql), /p\.status = 'EM_SAIDA' AND DATE\(COALESCE\(p\.hora_saida_real, p\.hora_prevista_saida\)\) < CURDATE\(\)/);
    assert.deepEqual(consultas[0].params, [50]);
});

test('E8: concluídas saem do banco só do período e com limite, das mais recentes para as mais antigas', async () => {
    const pedidos = require(path.join(raiz, 'model/pedidosModel.js'));
    responder = () => [[]];
    const sqlDe = async (...args) => { consultas = []; await pedidos.buscarPorStatus(...args); return { sql: limpar(consultas[0].sql), params: consultas[0].params }; };

    const hoje = await sqlDe('CONCLUIDA', {});
    assert.match(hoje.sql, /WHERE p\.status = \? AND DATE\(COALESCE\(p\.hora_retorno_real, p\.hora_saida_real, p\.data_criacao\)\) = CURDATE\(\)/);
    assert.match(hoje.sql, /ORDER BY COALESCE\(p\.hora_retorno_real, p\.hora_saida_real, p\.data_criacao\) DESC LIMIT \?$/);
    assert.deepEqual(hoje.params, ['CONCLUIDA', 200]);

    const dia = await sqlDe('CONCLUIDA', { data: '2026-12-01', limite: 50 });
    assert.match(dia.sql, /\) = \? ORDER BY/);
    assert.deepEqual(dia.params, ['CONCLUIDA', '2026-12-01', 50]);

    const desde = await sqlDe('CONCLUIDA', { desde: '2026-12-01', limite: 500 });
    assert.match(desde.sql, /\) >= \? ORDER BY/);
    assert.deepEqual(desde.params, ['CONCLUIDA', '2026-12-01', 500]);

    // Aprovadas e "fora da escola" continuam completas (são as filas de trabalho da portaria).
    const fila = await sqlDe('APROVADA');
    assert.doesNotMatch(fila.sql, /LIMIT \?/);
    assert.match(fila.sql, /ORDER BY p\.data_criacao ASC$/);
    assert.deepEqual(fila.params, ['APROVADA']);
});

test('E16 (conferido): pedido do horário fixo já entra na linha do tempo como gerado automaticamente', async () => {
    mock('utils/avisosPush.js', { avisarNovoPedido: () => {} });
    const pedidos = require(path.join(raiz, 'model/pedidosModel.js'));
    const textoDaLinhaDoTempo = async (...args) => {
        consultas = [];
        responder = sql => (/INSERT INTO pedidos_saida/.test(sql) ? [{ insertId: 77 }] : [{ insertId: 1 }]);
        await pedidos.cadastrar(...args);
        const h = consultas.find(c => /INSERT INTO historico_pedidos/.test(c.sql));
        return h.params[4];
    };
    assert.equal(await textoDaLinhaDoTempo(7, 'Aluno', 1, 5, '2026-12-07 12:00', 'Almoço', null, '2026-12-07 13:00', 12), 'Solicitação gerada automaticamente (pedido recorrente)');
    assert.equal(await textoDaLinhaDoTempo(7, 'Aluno', 1, 5, '2026-12-07 12:00', 'Almoço', null, null, null), 'Solicitação criada pelo responsável');
    assert.equal(await textoDaLinhaDoTempo(7, 'Aluno', 1, 5, '2026-12-07 12:00', 'Médico', null, null, null, 'CASA'), 'Solicitação de liberação para ir para casa criada pelo responsável');
    // A rotina do horário fixo (única que cria esses pedidos) sempre passa o recorrente_id.
    const agendador = require('node:fs').readFileSync(path.join(raiz, 'utils/agendador.js'), 'utf8');
    assert.match(agendador, /horaPrevistaRetorno,\s*molde\.recorrente_id\s*\)/);
});
