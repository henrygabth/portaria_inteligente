// Correções da auditoria de 06/12/2026 nas rotinas de fundo (agendador), sem banco de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
process.env.TZ = 'America/Sao_Paulo';

const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

// ------------------------------------------------------------------ banco e módulos simulados
const config = new Map();
let consultas = [];
mock('config/banco.js', {
    async query(sql, params) {
        consultas.push({ sql, params });
        if (/SELECT valor FROM config_sistema WHERE chave = 'aviso_saidas_abertas'/.test(sql)) {
            return [config.has('aviso_saidas_abertas') ? [{ valor: config.get('aviso_saidas_abertas') }] : []];
        }
        if (/INSERT INTO config_sistema/.test(sql)) { config.set('aviso_saidas_abertas', params[0]); return [{}]; }
        return [[]];
    }
});
let abertas = [];
let listagemFalha = false;
const criadosFake = [];
mock('model/pedidosModel.js', {
    listarSaidasAbertasAntigas: async () => { if (listagemFalha) throw new Error('banco fora'); return abertas; },
    cadastrar: async (...args) => { criadosFake.push(args); return 900 + criadosFake.length; }
});
const recorrentesFake = { moldes: [], dias: [], conferidos: [] };
mock('model/pedidosRecorrentesModel.js', {
    listarAtivosPorDia: async dia => { recorrentesFake.dias.push(dia); return recorrentesFake.moldes; },
    existePedidoHoje: async (id, dataStr) => { recorrentesFake.conferidos.push([id, dataStr]); return false; }
});
mock('model/professoresModel.js', {});
mock('utils/alertasEmail.js', { processarAlertas: async () => {} });
const pushes = [];
mock('utils/push.js', { enviarParaPapeis: async (papeis, msg) => { pushes.push({ papeis, msg }); return 1; } });
const emails = [];
mock('utils/email.js', { enviarEmail: async opcoes => { emails.push(opcoes); } });
mock('model/chatModel.js', { emailsSecretaria: async () => [{ nome: 'Secretaria A', email: 'sec.a@exemplo.com' }, { nome: 'Secretaria B', email: 'sec.b@exemplo.com' }] });
const agendador = require(path.join(raiz, 'utils/agendador.js'));

const em = (dia, hora) => new Date(`2026-12-${dia}T${hora}:00`);
const zerar = () => { consultas = []; pushes.length = 0; emails.length = 0; };

test('E7/D3: saídas de dias anteriores sem retorno geram UM aviso por dia à secretaria (a partir das 7h)', async () => {
    config.clear(); listagemFalha = false;
    abertas = [
        { pedidos_saida_id: 1, nome_aluno: 'Aluno Um', turma: '1º A', hora_saida_real: new Date('2026-12-04T12:05:00') },
        { pedidos_saida_id: 2, nome_aluno: 'Aluno <b>Dois</b>', turma: null, hora_saida_real: null, hora_prevista_saida: new Date('2026-12-05T11:30:00') }
    ];

    zerar();
    assert.equal(await agendador.avisarSaidasAbertasAntigas(em('06', '06:30')), 0, 'antes das 7h não avisa');
    assert.equal(consultas.length, 0);

    zerar();
    assert.equal(await agendador.avisarSaidasAbertasAntigas(em('06', '07:10')), 2);
    assert.equal(pushes.length, 1);
    assert.deepEqual(pushes[0].papeis, ['SECRETARIA', 'ADMIN']);
    assert.match(pushes[0].msg.corpo, /2 saídas de dias anteriores estão sem o retorno registrado/);
    assert.deepEqual(emails.map(e => e.to), ['sec.a@exemplo.com', 'sec.b@exemplo.com']);
    assert.match(emails[0].subject, /^2 saídas de dias anteriores estão sem retorno registrado$/);
    assert.match(emails[0].text, /Aluno Um \(1º A\): saiu em 04\/12/);
    assert.match(emails[0].text, /não fecha esses pedidos sozinho/);
    assert.doesNotMatch(emails[0].html || '', /<b>Dois<\/b>/, 'nome escapado no HTML');
    assert.equal(config.get('aviso_saidas_abertas'), '2026-12-06');

    zerar();
    assert.equal(await agendador.avisarSaidasAbertasAntigas(em('06', '15:00')), 0, 'no mesmo dia não repete');
    assert.equal(pushes.length + emails.length, 0);

    zerar();
    assert.equal(await agendador.avisarSaidasAbertasAntigas(em('07', '08:00')), 2, 'no dia seguinte avisa de novo');
    assert.equal(pushes.length, 1);
});

test('E7/D3: sem saídas antigas não avisa; com o banco fora, tenta de novo na próxima hora', async () => {
    config.clear(); zerar();
    abertas = [];
    assert.equal(await agendador.avisarSaidasAbertasAntigas(em('08', '09:00')), 0);
    assert.equal(pushes.length + emails.length, 0);
    assert.equal(config.get('aviso_saidas_abertas'), '2026-12-08', 'dia conferido');

    config.clear(); zerar();
    listagemFalha = true;
    assert.equal(await agendador.avisarSaidasAbertasAntigas(em('09', '09:00')), 0);
    assert.equal(config.has('aviso_saidas_abertas'), false, 'falhou: não marca o dia');
    listagemFalha = false;
});

test('E7/D3: a rotina diária chama o aviso e nenhum pedido é fechado sozinho', () => {
    const codigo = fs.readFileSync(path.join(raiz, 'utils/agendador.js'), 'utf8');
    const rotina = codigo.slice(codigo.indexOf('const rotinaDiaria'), codigo.indexOf('setTimeout(rotinaDiaria'));
    assert.match(rotina, /avisarSaidasAbertasAntigas\(\)/);
    assert.doesNotMatch(codigo, /atualizarStatus\(|UPDATE pedidos_saida SET status/, 'o agendador não muda status de pedido');
});

test('E20: o horário fixo não gera pedido depois do horário de saída (tolerância de 30 min)', async () => {
    recorrentesFake.moldes = [{ recorrente_id: 3, aluno_id: 7, usuario_id: 5, hora_saida: '12:00:00', hora_retorno: '13:00:00', motivo: 'Almoço', data_criacao: new Date('2026-11-01T08:00:00'), nome_aluno: 'Aluno', turma_id: 1 }];
    const gerar = async (hora) => { criadosFake.length = 0; return agendador.gerarPedidosRecorrentesDoDia(em('07', hora)); };

    assert.deepEqual(await gerar('11:00'), [3], 'antes do horário: cria');
    assert.equal(criadosFake[0][4], '2026-12-07 12:00:00');
    assert.equal(criadosFake[0][8], 3, 'com o recorrente_id');
    assert.equal(recorrentesFake.dias.at(-1), 1, 'segunda-feira');
    assert.deepEqual(recorrentesFake.conferidos.at(-1), [3, '2026-12-07']);
    assert.deepEqual(await gerar('12:25'), [3], 'dentro da tolerância: cria');
    assert.deepEqual(await gerar('12:30'), [3], 'exatamente 30 min: ainda cria');
    assert.deepEqual(await gerar('12:31'), [], 'passou da tolerância: não cria');
    assert.deepEqual(await gerar('14:00'), [], 'servidor ligado às 14h: não cria o pedido das 12h');
    assert.equal(criadosFake.length, 0);
    // Sem argumento (como no setInterval e no controller), usa a hora atual.
    const codigo = fs.readFileSync(path.join(raiz, 'utils/agendador.js'), 'utf8');
    assert.match(codigo, /const agora = momento instanceof Date \? momento : new Date\(\);/);
    assert.match(codigo, /setInterval\(gerarPedidosRecorrentesDoDia, 5 \* 60 \* 1000\)/);
});
