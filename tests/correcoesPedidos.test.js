// Correções da auditoria de 06/12/2026 no controller de pedidos (sem banco: os models são simulados).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
process.env.TZ = 'America/Sao_Paulo';

const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

const chamadas = { cadastrar: [], buscarPorStatus: [] };
let alunoAtual = { aluno_id: 7, nome: 'Aluno Teste', turma_id: 1, status: 'ATIVO' };
const pedidos = {
    cadastrar: async (...args) => { chamadas.cadastrar.push(args); return 99; },
    buscarPorStatus: async (status, opcoes) => { chamadas.buscarPorStatus.push({ status, opcoes }); return []; }
};
mock('config/banco.js', { query: async () => [[]] });
mock('model/pedidosModel.js', pedidos);
mock('model/alunosModel.js', { buscarPorId: async () => (alunoAtual ? [alunoAtual] : []) });
mock('model/responsaveisAlunosModel.js', { pertence: async () => true });
mock('model/ocorrenciasModel.js', {});
let enviarEmailFake = async () => {};
mock('utils/email.js', { enviarEmail: async (...args) => enviarEmailFake(...args) });
mock('utils/emailTemplate.js', { montarEmailHtml: () => '' });
mock('utils/alertasEmail.js', { avisarTodos: async () => {}, retornouAtrasado: () => false });
mock('utils/auditoria.js', { registrar: () => {} });
const ctl = require(path.join(raiz, 'controller/pedidosController.js'));

const resposta = () => ({ code: 200, dados: null, status(c) { this.code = c; return this; }, json(d) { this.dados = d; return this; } });
const daquiA = min => {
    const d = new Date(Date.now() + min * 60000);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const pai = { id_usuario: 5, tipo_usuario: 'PAI' };

test('E2: aluno inativo não recebe pedido novo (409) e o ativo continua normal', async () => {
    for (const status of ['INATIVO', 'inativo', 'TRANSFERIDO']) {
        alunoAtual = { aluno_id: 7, nome: 'Aluno Teste', turma_id: 1, status };
        chamadas.cadastrar.length = 0;
        const res = resposta();
        await ctl.cadastrar({ usuario: pai, body: { aluno_id: 7, hora_prevista_saida: daquiA(30) } }, res);
        assert.equal(res.code, 409, status);
        assert.match(res.dados.erro, /inativo/);
        assert.equal(chamadas.cadastrar.length, 0, 'nada é gravado');
    }
    for (const status of ['ATIVO', 'ativo', null]) {
        alunoAtual = { aluno_id: 7, nome: 'Aluno Teste', turma_id: 1, status };
        const res = resposta();
        await ctl.cadastrar({ usuario: pai, body: { aluno_id: 7, hora_prevista_saida: daquiA(30) } }, res);
        assert.equal(res.code, 201, String(status));
    }
});

test('E8: concluídas vêm só do período pedido (padrão: hoje) e com limite', async () => {
    const listar = async query => { const res = resposta(); await ctl.listarPorStatus({ usuario: { tipo_usuario: 'PORTARIA' }, query }, res); return res; };

    chamadas.buscarPorStatus.length = 0;
    assert.equal((await listar({ status: 'CONCLUIDA' })).code, 200);
    assert.deepEqual(chamadas.buscarPorStatus.at(-1).opcoes, { data: null, desde: null, limite: 200 }, 'sem data = hoje (decidido no model)');

    await listar({ status: 'CONCLUIDA', data: '2026-12-01', limite: '50' });
    assert.deepEqual(chamadas.buscarPorStatus.at(-1).opcoes, { data: '2026-12-01', desde: null, limite: 50 });

    await listar({ status: 'CONCLUIDA', desde: '2026-01-01', limite: '999999' });
    assert.equal(chamadas.buscarPorStatus.at(-1).opcoes.limite, 1000, 'limite máximo');

    const antes = chamadas.buscarPorStatus.length;
    for (const data of ['ontem', '2026-02-31', '2026-13-01', "2026-01-01' OR 1=1"]) {
        const res = await listar({ status: 'CONCLUIDA', data });
        assert.equal(res.code, 400, data);
    }
    assert.equal((await listar({ status: 'CONCLUIDA', desde: 'x' })).code, 400);
    assert.equal(chamadas.buscarPorStatus.length, antes, 'data inválida não chega ao banco');

    // As outras situações continuam sem filtro de data (a fila de aprovadas e de quem está fora).
    await listar({ status: 'EM_SAIDA' });
    assert.deepEqual(chamadas.buscarPorStatus.at(-1), { status: 'EM_SAIDA', opcoes: {} });
});

// ------------------------------------------------------------------ D6
const { ehHoje, diaMes } = require(path.join(raiz, 'utils/formatadores.js'));
const paraTexto = d => {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
};
const emDias = (dias, hora = 12) => { const d = new Date(); d.setDate(d.getDate() + dias); d.setHours(hora, 0, 0, 0); return d; };

test('D6: ehHoje e diaMes usam o dia do fuso da escola (Date do banco ou texto)', () => {
    const agora = new Date(2026, 11, 6, 10, 0);
    assert.equal(ehHoje(new Date(2026, 11, 6, 23, 59), agora), true);
    assert.equal(ehHoje('2026-12-06 07:00:00', agora), true);
    assert.equal(ehHoje('2026-12-06T07:00', agora), true);
    assert.equal(ehHoje('2026-12-07 07:00:00', agora), false);
    assert.equal(ehHoje(new Date(2026, 11, 5, 23, 59), agora), false);
    assert.equal(ehHoje(new Date(2025, 11, 6, 12, 0), agora), false, 'mesmo dia de outro ano');
    for (const vazio of [null, undefined, '', 'texto']) assert.equal(ehHoje(vazio, agora), false);
    assert.equal(diaMes('2026-01-09 10:00:00'), '09/01');
    assert.equal(diaMes(null), '');
});

test('D6: a portaria não libera pedido aprovado de outro dia (409 com a data) e o de hoje segue normal', async () => {
    const mudancas = [];
    let previsto = null;
    pedidos.obterStatus = async () => 'APROVADA';
    pedidos.buscarParaNotificacao = async () => previsto;
    pedidos.atualizarStatus = async (...args) => { mudancas.push(args); return true; };
    const liberar = async () => { const res = resposta(); await ctl.liberar({ params: { id: '15' }, usuario: { id_usuario: 3, tipo_usuario: 'PORTARIA' } }, res); return res; };

    for (const dias of [1, 3, -1]) {
        previsto = { hora_prevista_saida: emDias(dias), tipo: 'SAIDA' };
        const res = await liberar();
        assert.equal(res.code, 409, `dia ${dias}`);
        assert.equal(res.dados.erro, `Esta saída está marcada para ${diaMes(emDias(dias))}, não para hoje. A portaria só registra saídas previstas para hoje. Fale com a secretaria.`);
    }
    previsto = { hora_prevista_saida: paraTexto(emDias(2)), tipo: 'SAIDA' }; // texto, como pode vir do banco
    assert.equal((await liberar()).code, 409);
    assert.equal(mudancas.length, 0, 'nenhum pedido de outro dia foi liberado nem mudado (não expira sozinho)');

    previsto = { hora_prevista_saida: new Date(), tipo: 'SAIDA' };
    const hoje = await liberar();
    assert.equal(hoje.code, 200);
    assert.deepEqual(mudancas[0], ['15', 'EM_SAIDA', 3]);

    // Pedido que não está aprovado continua com a mensagem de antes.
    pedidos.obterStatus = async () => 'PENDENTE';
    const pendente = await liberar();
    assert.equal(pendente.code, 409);
    assert.match(pendente.dados.erro, /já aprovados pela secretaria/);
});

// ------------------------------------------------------------------ E15, E24, E33
const secretaria = { id_usuario: 2, tipo_usuario: 'SECRETARIA' };
const conflito = () => { const e = new Error('O pedido mudou de situação. Atualize a lista.'); e.status = 409; throw e; };

test('E15: conflito (dois cliques/duas abas) responde 409 com a frase da seção 3 em todas as etapas', async () => {
    const etapas = [
        ['aprovar', 'PENDENTE', {}, 'Erro ao aprovar pedido'],
        ['rejeitar', 'PENDENTE', { observacao: 'Fora do horário' }, 'Erro ao rejeitar pedido'],
        ['liberar', 'APROVADA', {}, 'Erro ao registrar saída'],
        ['retorno', 'EM_SAIDA', {}, 'Erro ao registrar retorno do aluno'],
        ['cancelarSecretaria', 'APROVADA', { observacao: 'Família desistiu' }, 'Erro ao cancelar pedido']
    ];
    pedidos.buscarParaNotificacao = async () => ({ hora_prevista_saida: new Date(), tipo: 'ALMOCO' });
    for (const [etapa, status, body, msg500] of etapas) {
        pedidos.obterStatus = async () => status;
        pedidos.atualizarStatus = async () => conflito();
        let res = resposta();
        await ctl[etapa]({ params: { id: '30' }, body, usuario: { ...secretaria, tipo_usuario: etapa === 'liberar' || etapa === 'retorno' ? 'PORTARIA' : 'SECRETARIA' } }, res);
        assert.equal(res.code, 409, etapa);
        assert.equal(res.dados.erro, 'O pedido mudou de situação. Atualize a lista.', etapa);
        // Erro que não é conflito continua 500 com a mensagem de antes.
        pedidos.atualizarStatus = async () => { throw new Error('banco fora'); };
        res = resposta();
        await ctl[etapa]({ params: { id: '30' }, body, usuario: secretaria }, res);
        assert.equal(res.code, 500, etapa);
        assert.equal(res.dados.erro, msg500, etapa);
    }
});

test('E15: cancelar pedido que não está aprovado responde 409 e confere se a linha mudou', async () => {
    const cancelar = async () => { const res = resposta(); await ctl.cancelarSecretaria({ params: { id: '31' }, body: { observacao: 'Família desistiu' }, usuario: secretaria }, res); return res; };
    for (const status of ['EM_SAIDA', 'PENDENTE', 'CONCLUIDA', 'CANCELADA']) {
        pedidos.obterStatus = async () => status;
        const res = await cancelar();
        assert.equal(res.code, 409, status);
        assert.match(res.dados.erro, /Só é possível cancelar pedidos aprovados/);
    }
    pedidos.obterStatus = async () => 'APROVADA';
    pedidos.atualizarStatus = async () => false;
    assert.equal((await cancelar()).code, 404, 'nada mudou: não diz que cancelou');
    pedidos.obterStatus = async () => null;
    assert.equal((await cancelar()).code, 404);
});

test('E24: recusar/cancelar só diz que avisou o responsável se o e-mail saiu de verdade', async () => {
    const enviados = [];
    pedidos.atualizarStatus = async () => true;
    for (const [etapa, status, texto] of [['rejeitar', 'PENDENTE', 'Pedido rejeitado'], ['cancelarSecretaria', 'APROVADA', 'Pedido cancelado']]) {
        pedidos.obterStatus = async () => status;
        const rodar = async () => { const res = resposta(); await ctl[etapa]({ params: { id: '32' }, body: { observacao: 'Motivo qualquer' }, usuario: secretaria }, res); return res.dados.mensagem; };

        pedidos.buscarParaNotificacao = async () => ({ nome_aluno: 'Aluno', responsavel_nome: 'Resp', responsavel_email: null });
        enviarEmailFake = async o => { enviados.push(o); };
        assert.match(await rodar(), /não foi possível enviar o e-mail/, `${etapa}: responsável sem e-mail`);

        pedidos.buscarParaNotificacao = async () => ({ nome_aluno: 'Aluno', responsavel_nome: 'Resp', responsavel_email: 'resp@exemplo.com' });
        assert.match(await rodar(), new RegExp(`^${texto}.*notificado por e-mail`), `${etapa}: e-mail enviado`);
        assert.equal(enviados.at(-1).to, 'resp@exemplo.com');

        enviarEmailFake = async () => { throw new Error('Brevo fora'); };
        assert.match(await rodar(), /não foi possível enviar o e-mail/, `${etapa}: e-mail falhou`);
    }
    enviarEmailFake = async () => {};
});

test('E33: o retorno tem de ser no mesmo dia da saída (além do máximo de 12 h)', async () => {
    alunoAtual = { aluno_id: 7, nome: 'Aluno Teste', turma_id: 1, status: 'ATIVO' };
    const dia = n => { const d = new Date(); d.setDate(d.getDate() + n); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
    const pedir = async (saida, retorno) => { const res = resposta(); await ctl.cadastrar({ usuario: pai, body: { aluno_id: 7, hora_prevista_saida: saida, hora_prevista_retorno: retorno } }, res); return res; };

    const virada = await pedir(`${dia(2)}T23:00`, `${dia(3)}T01:00`); // só 2 h depois, mas no dia seguinte
    assert.equal(virada.code, 400);
    assert.equal(virada.dados.erro, 'O retorno deve ser no mesmo dia da saída.');
    assert.equal((await pedir(`${dia(2)}T06:00`, `${dia(2)}T19:00`)).code, 400, 'mais de 12 h no mesmo dia');
    assert.equal((await pedir(`${dia(2)}T11:30`, `${dia(2)}T13:00`)).code, 201, 'almoço normal');
    assert.equal((await pedir(`${dia(2)}T11:30`, `${dia(2)}T23:29`)).code, 201, 'até 12 h no mesmo dia');
});
