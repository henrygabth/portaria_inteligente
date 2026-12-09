// Erros pequenos da auditoria de 06/12/2026 (E10 em diante). Conferências estáticas dos arquivos;
// os comportamentos com servidor/banco simulados estão nos outros arquivos "correcoes*.test.js".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const existe = f => fs.existsSync(path.join(raiz, f));
const paginas = () => fs.readdirSync(path.join(raiz, 'public')).filter(n => n.endsWith('.html'));
// O nome da instituição de ensino não é escrito aqui: tests/apoio/nomesProibidos.js guarda só o hash dele.
const { encontrar } = require('./apoio/nomesProibidos');
const citaInstituicao = texto => encontrar(texto, ['instituicao']).length > 0;

test('E10: o login com Google (código morto) e a dependência google-auth-library saíram', () => {
    const ctl = ler('controller/usuariosController.js');
    assert.doesNotMatch(ctl, /loginGoogle|OAuth2Client|GOOGLE_CLIENT_ID|googleClient|google-auth-library/);
    const pacote = JSON.parse(ler('package.json'));
    assert.equal(pacote.dependencies['google-auth-library'], undefined);
    const trava = JSON.parse(ler('package-lock.json'));
    assert.equal(trava.packages[''].dependencies['google-auth-library'], undefined);
    assert.equal(trava.packages['node_modules/google-auth-library'], undefined);
    assert.equal(trava.packages['node_modules/gaxios'], undefined, 'as dependências só dele saíram junto');
    for (const t of ['tests/novidades.test.js', 'tests/recursosSeguranca.test.js', 'tests/seguranca.test.js']) {
        assert.doesNotMatch(ler(t), /google-auth-library/, t);
    }
    assert.doesNotMatch(ler('api/usuariosRotas.js'), /google/i);
});

test('E11: a página órfã de cadastro saiu e o endereço antigo leva ao login', () => {
    for (const f of ['public/register.html', 'public/css/register.css']) assert.equal(existe(f), false, f);
    // A imagem de fundo que só ela usava (com o nome da instituição no arquivo) também saiu.
    assert.deepEqual(fs.readdirSync(path.join(raiz, 'public/img'), { recursive: true }).filter(citaInstituicao), []);
    const js = ler('public/js/general/index.js');
    assert.doesNotMatch(js, /function register\(|registerForm|register\.html/);
    for (const p of paginas()) {
        assert.doesNotMatch(ler(`public/${p}`), /register\.(html|css)/, p);
        assert.equal(citaInstituicao(ler(`public/${p}`)), false, p);
    }
    const servidor = ler('index.js');
    const redirecionar = servidor.indexOf("app.get('/register.html', (req, res) => res.redirect(301, '/login.html'));");
    assert.ok(redirecionar > 0, 'redireciona para o login');
    assert.ok(redirecionar < servidor.indexOf('app.use(express.static'), 'antes dos arquivos estáticos');
    assert.doesNotMatch(ler('README.md'), /register\.html/);
    // index.js mudou: versão nova em todas as páginas que o carregam.
    const com = paginas().filter(p => /js\/general\/index\.js/.test(ler(`public/${p}`)));
    assert.deepEqual(com.sort(), ['index.html', 'login.html', 'recover_password.html']);
    for (const p of com) assert.match(ler(`public/${p}`), /js\/general\/index\.js\?v=4"/, p);
});

test('E12: a variável de cor com o nome da instituição virou --cor-alerta (mesma cor #E52207) e o style sem efeito saiu das 3 páginas', () => {
    const todos = [...paginas().map(p => `public/${p}`), ...fs.readdirSync(path.join(raiz, 'public/css')).map(c => `public/css/${c}`)];
    for (const f of todos) assert.equal(citaInstituicao(ler(f)), false, f);
    assert.match(ler('public/css/global.css'), /background: var\(--cor-alerta, #E52207\);/);
    assert.match(ler('public/css/professor.css'), /background:var\(--cor-alerta,#e52207\);/);
    assert.match(ler('public/css/casa-chat.css'), /background:var\(--cor-alerta,#e52207\);/);
    assert.equal((ler('public/home.html').match(/<i class="fas fa-check-circle"><\/i>/g) || []).length, 4);
    assert.match(ler('public/secretaria.html'), /<h2><i class="fas fa-exclamation-circle"><\/i> Negar Solicitação<\/h2>/);
    assert.match(ler('public/portaria.html'), /<h2 style="margin-bottom: 15px; font-size: 18px;">Controle de Liberação de Alunos<\/h2>/);
});

// Versão (?v=) de cada arquivo local em cada página ("./css/x.css" e "/css/x.css" são o mesmo arquivo).
function versoesPorArquivo() {
    const mapa = new Map();
    for (const p of paginas()) {
        for (const [, url] of ler(`public/${p}`).matchAll(/(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)) {
            if (/^(https?:)?\/\//.test(url)) continue;
            const [arquivo, consulta = ''] = url.replace(/^\.?\//, '').split('?');
            const v = (consulta.match(/(?:^|&)v=([^&]+)/) || [])[1] || null;
            if (!mapa.has(arquivo)) mapa.set(arquivo, new Map());
            mapa.get(arquivo).set(p, v);
        }
    }
    return mapa;
}

test('E13: cada JS/CSS tem versão e a mesma versão em todas as páginas (inclusive na lista do sw.js)', () => {
    const mapa = versoesPorArquivo();
    for (const [arquivo, porPagina] of mapa) {
        const lista = [...porPagina.entries()];
        for (const [p, v] of lista) assert.ok(v, `${p} carrega ${arquivo} sem ?v=`);
        assert.equal(new Set(lista.map(([, v]) => v)).size, 1, `${arquivo} com versões diferentes: ${JSON.stringify(lista)}`);
    }
    // acessibilidade.js foi para v=2 em 09/12 (guia de leitura que travava os cliques).
    assert.deepEqual([...new Set(mapa.get('js/general/acessibilidade.js').values())], ['2']);
    for (const arquivo of ['js/general/dialogo.js']) {
        assert.equal(mapa.get(arquivo).size, paginas().length, `${arquivo} em todas as páginas`);
        assert.deepEqual([...new Set(mapa.get(arquivo).values())], ['1'], arquivo);
    }
    assert.deepEqual([...new Set(mapa.get('css/casa-chat.css').values())], ['11']);
    assert.deepEqual([...new Set(mapa.get('js/general/index.js').values())], ['4']);
    // O service worker guarda as mesmas URLs que as páginas pedem.
    const sw = ler('public/sw.js');
    const essenciais = sw.match(/const ESSENCIAIS = \[([^\]]+)\]/)[1].match(/'[^']+'/g).map(s => s.slice(1, -1));
    for (const url of essenciais.filter(u => /\.(js|css)/.test(u))) {
        const [arquivo, consulta] = url.replace(/^\//, '').split('?');
        assert.ok(consulta, `${url} sem versão no sw.js`);
        assert.equal(consulta, `v=${[...mapa.get(arquivo).values()][0]}`, url);
    }
    assert.match(sw, /const VERSAO = 'pi-v6';/);
});

// Carrega um JS de tela num contexto isolado, com navegador simulado (sem DOM de verdade).
function carregarTela(arquivo, extras = {}) {
    const vm = require('node:vm');
    const ctx = {
        console, setTimeout, clearTimeout, URLSearchParams, Date, Map, Set, JSON, Promise,
        document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
        localStorage: { getItem: () => 'tok', setItem() {}, removeItem() {} },
        location: { href: '', search: '' },
        ...extras
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(ler(arquivo), ctx, { filename: arquivo });
    return ctx;
}

test('E14: "Não é este aluno" mostra o que o servidor respondeu (sem internet ou com erro: "Não foi possível registrar")', async () => {
    const avisos = [];
    const chamadas = [];
    let responder;
    const ctx = carregarTela('public/js/general/portaria.js', {
        PIDialogo: { avisar: async (texto, opcoes) => { avisos.push({ texto, opcoes }); } },
        fetch: async (url, opcoes) => { chamadas.push({ url, metodo: opcoes?.method || 'GET' }); return responder(); }
    });
    let recarregou = 0;
    ctx.confirmarIdentidade = async () => 'nao';
    ctx.carregarSaidas = () => { recarregou++; };
    const resposta = (status, corpo) => () => ({ ok: status >= 200 && status < 300, status, json: async () => corpo });
    const rodar = async r => { responder = r; avisos.length = 0; chamadas.length = 0; await ctx.liberarSaida(21); return avisos[0]; };

    let aviso = await rodar(() => { throw new TypeError('Failed to fetch'); });
    assert.equal(aviso.texto, 'Não foi possível registrar. Tente de novo.');
    assert.equal(chamadas[0].url, '/api/auditoria/identificacao');

    aviso = await rodar(resposta(500, { erro: 'Não foi possível registrar.' }));
    assert.equal(aviso.texto, 'Não foi possível registrar. Tente de novo.');

    aviso = await rodar(resposta(409, { erro: 'Este pedido não é de hoje. Atualize a lista.' }));
    assert.equal(aviso.texto, 'Não foi possível registrar. Este pedido não é de hoje. Atualize a lista.');

    aviso = await rodar(resposta(201, { voltouParaSecretaria: true, mensagem: 'Registrado. O pedido voltou para a secretaria conferir.' }));
    assert.match(aviso.texto, /O pedido voltou para a secretaria conferir/);
    assert.equal(aviso.opcoes.titulo, 'Saída bloqueada');

    const jaSaiu = 'Registrado e a secretaria foi avisada. A saída deste pedido já tinha sido registrada antes: confira se quem saiu era mesmo o aluno.';
    aviso = await rodar(resposta(201, { voltouParaSecretaria: false, mensagem: jaSaiu }));
    assert.equal(aviso.texto, jaSaiu, 'não diz que voltou para a secretaria quando não voltou');

    assert.equal(recarregou, 5, 'a lista é recarregada em todos os casos');
    assert.ok(!chamadas.some(c => /pedidos\/liberar/.test(c.url)), 'nunca registra a saída');
});

test('E18: "Ver alertas" mostra também a linha do tempo do pedido (quem criou, aprovou e liberou)', async () => {
    const elementos = new Map();
    const ctx = carregarTela('public/js/general/secretaria.js', {
        fetch: async url => {
            if (/\/pedidos\/ocorrencias\/9$/.test(url)) return { ok: true, json: async () => ({ ocorrencias: [], envios: [] }) };
            if (/\/pedidos\/historico\/9$/.test(url)) {
                if (ctx.historicoFalha) return { ok: false, json: async () => ({ erro: 'x' }) };
                return { ok: true, json: async () => [ // o servidor manda do mais novo para o mais antigo
                    { status_anterior: 'APROVADA', status_novo: 'EM_SAIDA', observacao: null, data_mudanca: '2026-12-01T12:05:00', usuario_nome: 'Paulo Porteiro', papel: 'PORTARIA' },
                    { status_anterior: 'PENDENTE', status_novo: 'APROVADA', observacao: null, data_mudanca: '2026-12-01T11:00:00', usuario_nome: 'Sara <Secretaria>', papel: 'SECRETARIA' },
                    { status_anterior: null, status_novo: 'PENDENTE', observacao: 'Solicitação criada pelo responsável', data_mudanca: '2026-12-01T10:00:00', usuario_nome: 'Rui Responsável', papel: 'PAI' }
                ] };
            }
            throw new Error('URL inesperada: ' + url);
        }
    });
    const elemento = () => ({ style: {}, innerHTML: '' });
    ctx.document.getElementById = id => { if (!elementos.has(id)) elementos.set(id, elemento()); return elementos.get(id); };
    await ctx.abrirOcorrencias(9);
    const html = elementos.get('conteudoOcorrencias').innerHTML;
    assert.match(html, /<h3[^>]*>Linha do tempo<\/h3>/);
    const ordem = ['Solicitação criada', 'Rui Responsável (Responsável)', 'Aprovada', 'Sara &lt;Secretaria&gt; (Secretaria)', 'Saída registrada', 'Paulo Porteiro (Portaria)'].map(t => html.indexOf(t));
    assert.ok(ordem.every(i => i >= 0), 'todos os passos aparecem, com o nome escapado');
    assert.deepEqual([...ordem].sort((a, b) => a - b), ordem, 'do mais antigo para o mais novo');
    assert.ok(html.indexOf('Linha do tempo') < html.indexOf('Ocorrências'));

    ctx.historicoFalha = true;
    await ctx.abrirOcorrencias(9);
    const semLinha = elementos.get('conteudoOcorrencias').innerHTML;
    assert.match(semLinha, /Não foi possível carregar a linha do tempo/);
    assert.match(semLinha, /Nenhuma ocorrência automática registrada/, 'os alertas aparecem mesmo assim');

    // Rótulos das outras mudanças.
    assert.equal(ctx.rotuloLinhaDoTempo({ status_anterior: 'APROVADA', status_novo: 'PENDENTE' }), 'Voltou para a secretaria conferir');
    assert.equal(ctx.rotuloLinhaDoTempo({ status_anterior: 'APROVADA', status_novo: 'CONCLUIDA' }), 'Liberado para ir para casa');
    assert.equal(ctx.rotuloLinhaDoTempo({ status_anterior: 'EM_SAIDA', status_novo: 'CONCLUIDA' }), 'Retorno registrado');
    assert.match(ler('public/secretaria.html'), /secretaria\.js\?v=261209\.1"/);
});

test('E18: a linha do tempo do servidor traz o nome e o perfil de quem fez cada mudança', async () => {
    const consultas = [];
    const id = require.resolve(path.join(raiz, 'config/banco.js'));
    const antigo = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports: { query: async (sql, params) => { consultas.push({ sql, params }); return [[]]; } } };
    const idModelo = require.resolve(path.join(raiz, 'model/historicoModel.js'));
    delete require.cache[idModelo];
    try {
        await require(idModelo).listarPorPedido(9);
        const sql = consultas[0].sql.replace(/\s+/g, ' ');
        assert.match(sql, /SELECT h\.\*, u\.nome AS usuario_nome, u\.tipo_usuario AS papel FROM historico_pedidos h LEFT JOIN usuarios u ON u\.id_usuario = h\.usuario_id WHERE h\.pedido_id = \?/);
        assert.deepEqual(consultas[0].params, [9]);
    } finally {
        delete require.cache[idModelo];
        if (antigo) require.cache[id] = antigo; else delete require.cache[id];
    }
});

// ------------------------------------------------------------------ E19 (controller com models simulados)
const simular = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};
const resposta = () => ({ code: 200, dados: null, status(c) { this.code = c; return this; }, json(d) { this.dados = d; return this; } });

test('E19: o mesmo horário fixo não pode ser criado de novo para o aluno, nem por outro responsável; HH:MM e motivo validados', async () => {
    const existentes = []; // { aluno_id, dia_semana, hora_saida, usuario_id }
    const consultas = [];
    simular('config/banco.js', { query: async (sql, params) => { consultas.push({ sql, params }); return [[]]; } });
    simular('model/responsaveisAlunosModel.js', { pertence: async () => true });
    simular('utils/agendador.js', { gerarPedidosRecorrentesDoDia: async () => [] });
    const modelo = require(path.join(raiz, 'model/pedidosRecorrentesModel.js'));
    modelo.existeIgual = async (aluno, dia, hora) => existentes.some(e => e.aluno_id === aluno && e.dia_semana === dia && e.hora_saida === hora);
    modelo.cadastrar = async (aluno_id, usuario_id, dia_semana, hora_saida) => { existentes.push({ aluno_id, usuario_id, dia_semana, hora_saida }); return existentes.length; };
    const ctl = require(path.join(raiz, 'controller/pedidosRecorrentesController.js'));
    const criar = async (usuario, corpo) => { const res = resposta(); await ctl.cadastrar({ usuario: { id_usuario: usuario, tipo_usuario: 'PAI' }, body: { aluno_id: 7, dias_semana: [1, 3], hora_saida: '12:00', hora_retorno: '13:00', motivo: 'Saída para Almoço', ...corpo } }, res); return res; };

    assert.equal((await criar(5, {})).code, 201, 'a mãe cria');
    const pai = await criar(6, {});
    assert.equal(pai.code, 409, 'o pai não cria o mesmo horário para o mesmo aluno');
    assert.match(pai.dados.erro, /por você ou por outro responsável/);
    assert.equal((await criar(6, { dias_semana: [1, 2] })).code, 201, 'dia novo continua permitido');
    assert.deepEqual(existentes.map(e => [e.usuario_id, e.dia_semana]), [[5, 1], [5, 3], [6, 2]]);

    for (const hora of ['12h', '24:00', '9:00', '12:60', 'x', '']) {
        const res = await criar(5, { hora_saida: hora, dias_semana: [5] });
        assert.equal(res.code, 400, `saída "${hora}"`);
    }
    assert.equal((await criar(5, { hora_retorno: '25:00', dias_semana: [5] })).code, 400);
    assert.equal((await criar(5, { hora_saida: '07:30:00', hora_retorno: '', dias_semana: [5] })).code, 201, 'segundos opcionais e retorno vazio');
    assert.equal((await criar(5, { motivo: 'x'.repeat(256), dias_semana: [6] })).code, 400);
    assert.equal((await criar(5, { motivo: { a: 1 }, dias_semana: [6] })).code, 400);
    assert.equal((await criar(5, { motivo: 'x'.repeat(255), dias_semana: [6] })).code, 201);

    // A consulta de repetido não filtra mais pelo responsável.
    const real = require(path.join(raiz, 'model/pedidosRecorrentesModel.js'));
    delete require.cache[require.resolve(path.join(raiz, 'model/pedidosRecorrentesModel.js'))];
    const novo = require(path.join(raiz, 'model/pedidosRecorrentesModel.js'));
    assert.notEqual(novo, real);
    await novo.existeIgual(7, 1, '12:00');
    const sql = consultas.at(-1).sql.replace(/\s+/g, ' ');
    assert.match(sql, /WHERE aluno_id = \? AND dia_semana = \? AND hora_saida = \? LIMIT 1/);
    assert.doesNotMatch(sql, /usuario_id/);
    assert.deepEqual(consultas.at(-1).params, [7, 1, '12:00']);
});

test('E21: aviso de mensagem não lida é registrado no primeiro envio que der certo (sem repetir para quem já recebeu)', async () => {
    const enviados = [];
    const registrados = [];
    const falhas = new Map(); // e-mail -> 'temporaria' | 'permanente'
    let pendentes = [];
    simular('utils/email.js', { enviarEmail: async e => {
        const tipo = falhas.get(e.to);
        if (tipo) { const err = new Error('falhou'); if (tipo === 'permanente') err.permanente = true; throw err; }
        enviados.push(e.to);
    } });
    simular('model/chatModel.js', {
        pendentesDeAvisoEmail: async () => pendentes,
        emailsSecretaria: async () => [{ nome: 'Sec A', email: 'a@escola.test' }, { nome: 'Sec B', email: 'b@escola.test' }],
        registrarAvisoEmail: async (...a) => { registrados.push(a); }
    });
    simular('model/chatProfessoresModel.js', {
        pendentesDeAvisoEmail: async () => pendentes.map(c => ({ ...c, professor_id: c.responsavel_id, de: 'PROFESSOR', professor_nome: 'Prof' })),
        registrarAvisoEmail: async (...a) => { registrados.push(['prof', ...a]); }
    });
    delete require.cache[require.resolve(path.join(raiz, 'utils/avisosChat.js'))];
    const { processarAvisosChat, processarAvisosChatProfessores } = require(path.join(raiz, 'utils/avisosChat.js'));
    const zerar = () => { enviados.length = 0; registrados.length = 0; };
    pendentes = [{ responsavel_id: 2, de: 'RESPONSAVEL', total: 1, ultimo_id: 12, ultimo_texto: 'Oi', responsavel_nome: 'Bruno' }];

    for (const [rodar, chave] of [[processarAvisosChat, [2, 'RESPONSAVEL', 12]], [processarAvisosChatProfessores, ['prof', 2, 'PROFESSOR', 12]]]) {
        // A recebe e B falha (temporário): registra uma vez, logo depois do envio para A.
        zerar(); falhas.clear(); falhas.set('b@escola.test', 'temporaria');
        assert.equal(await rodar(), 1);
        assert.deepEqual(enviados, ['a@escola.test']);
        assert.deepEqual(registrados, [chave], 'registrado: no minuto seguinte A não recebe de novo');

        // Ninguém recebeu (falha temporária): não registra, para tentar de novo.
        zerar(); falhas.set('a@escola.test', 'temporaria');
        assert.equal(await rodar(), 0);
        assert.deepEqual(registrados, []);

        // Falha permanente em todos: registra para não insistir para sempre (como antes).
        zerar(); falhas.set('a@escola.test', 'permanente'); falhas.set('b@escola.test', 'permanente');
        await rodar();
        assert.deepEqual(registrados, [chave]);

        // Tudo certo: as duas recebem e registra uma vez só.
        zerar(); falhas.clear();
        assert.equal(await rodar(), 2);
        assert.deepEqual(enviados, ['a@escola.test', 'b@escola.test']);
        assert.deepEqual(registrados, [chave]);
    }
});

test('E26: os e-mails de alerta usam o fuso da escola (TZ_ESCOLA), com São Paulo de padrão', () => {
    simular('model/pedidosModel.js', {});
    simular('model/alertasEmailModel.js', {});
    simular('model/ocorrenciasModel.js', {});
    delete require.cache[require.resolve(path.join(raiz, 'utils/alertasEmail.js'))];
    const { mensagem } = require(path.join(raiz, 'utils/alertasEmail.js'));
    const pedido = { nome_aluno: 'Ana', turma: '1º A', hora_saida_real: new Date('2026-12-07T14:00:00Z'), hora_prevista_retorno: new Date('2026-12-07T15:00:00Z') };
    const antes = process.env.TZ_ESCOLA;
    try {
        delete process.env.TZ_ESCOLA;
        const padrao = mensagem('SAIDA', pedido);
        assert.match(padrao.text, /Retorno previsto: 12:00\./, 'Brasília (UTC-3)');
        assert.match(padrao.html, /11:00 de 07\/12\/2026/);
        process.env.TZ_ESCOLA = 'America/Manaus';
        const manaus = mensagem('SAIDA', pedido);
        assert.match(manaus.text, /Retorno previsto: 11:00\./, 'Manaus (UTC-4)');
        assert.match(manaus.html, /10:00 de 07\/12\/2026/);
    } finally {
        if (antes === undefined) delete process.env.TZ_ESCOLA; else process.env.TZ_ESCOLA = antes;
    }
    assert.doesNotMatch(ler('utils/alertasEmail.js'), /timeZone: 'America\/Sao_Paulo'/);
});

test('E28: professor nasce com pelo menos uma turma, CPF/telefone formatados e cadastro na auditoria', async () => {
    const Module = require('node:module');
    const resolverOriginal = Module._resolveFilename;
    Module._resolveFilename = function (pedido, ...resto) { return pedido === 'bcrypt' ? 'fake:bcrypt' : resolverOriginal.call(this, pedido, ...resto); };
    require.cache['fake:bcrypt'] = { id: 'bcrypt', filename: 'bcrypt', loaded: true, exports: { hash: async s => 'h:' + s, compare: async () => false } };
    const gravados = [];
    const transacao = [];
    const conexao = {
        async beginTransaction() { transacao.push('BEGIN'); }, async commit() { transacao.push('COMMIT'); },
        async rollback() { transacao.push('ROLLBACK'); }, release() {},
        async query(sql, params) {
            if (/SELECT id_turma FROM turmas/.test(sql)) return [params.map(id => ({ id_turma: id }))];
            if (/INSERT INTO usuarios/.test(sql)) { gravados.push(params); return [{ insertId: 55 }]; }
            return [{}];
        }
    };
    simular('config/banco.js', { query: async () => [[]], getConnection: async () => conexao });
    const auditados = [];
    simular('utils/auditoria.js', { registrar: (req, acao, dados) => auditados.push({ acao, ...dados }), ROTULOS: {} });
    for (const f of ['controller/professoresController.js', 'model/professoresModel.js', 'model/usuariosModel.js']) delete require.cache[require.resolve(path.join(raiz, f))];
    const modelo = require(path.join(raiz, 'model/professoresModel.js'));
    modelo.sincronizarPedidosDoDia = async () => {};
    const ctl = require(path.join(raiz, 'controller/professoresController.js'));
    Module._resolveFilename = resolverOriginal;
    const criar = async corpo => { const res = resposta(); await ctl.criar({ body: { nome: 'Carla Souza', cpf: '12345678909', email: 'Carla@Escola.test', telefone: '11987654321', senha: 'Senha1234', turmas: [3, 4], ...corpo }, usuario: { id_usuario: 1, tipo_usuario: 'SECRETARIA', nome: 'Sec' }, headers: {} }, res); return res; };

    const semTurma = await criar({ turmas: [] });
    assert.equal(semTurma.code, 400);
    assert.match(semTurma.dados.erro, /pelo menos uma turma/);
    assert.equal((await criar({ turmas: undefined })).code, 400);
    assert.equal(transacao.length, 0, 'nada é gravado sem turma');

    const ok = await criar({});
    assert.equal(ok.code, 201);
    assert.deepEqual(transacao, ['BEGIN', 'COMMIT']);
    assert.equal(gravados[0][1], '123.456.789-09', 'CPF no mesmo formato do Vincular Responsável');
    assert.equal(gravados[0][2], 'carla@escola.test');
    assert.equal(gravados[0][3], '(11) 98765-4321');
    assert.deepEqual(auditados.map(a => [a.acao, a.alvo_tipo, a.alvo_id]), [['USUARIO_CRIADO', 'USUARIO', 55]]);
    assert.match(auditados[0].descricao, /Cadastrou o professor Carla Souza \(2 turmas\)/);
    assert.equal((await criar({ telefone: '' })).code, 201);
    assert.equal(gravados.at(-1)[3], null, 'telefone continua opcional');
});

test('E29: remover turma vazia que já teve avisos aos professores responde 409 ("turma com histórico"), não 500', async () => {
    let falha = null;
    const apagadas = [];
    simular('model/turmasModel.js', {
        buscarPorId: async id => ({ id_turma: id, sala_turma: '2º B', turno: 'Tarde' }),
        contarVinculos: async () => ({ alunos: 0, professores: 0 }),
        apagar: async id => { if (falha) throw falha; apagadas.push(id); return true; }
    });
    const auditados = [];
    simular('utils/auditoria.js', { registrar: (req, acao) => auditados.push(acao), ROTULOS: {} });
    delete require.cache[require.resolve(path.join(raiz, 'controller/turmasController.js'))];
    const ctl = require(path.join(raiz, 'controller/turmasController.js'));
    const apagar = async () => { const res = resposta(); await ctl.apagar({ params: { id: '8' }, usuario: { id_usuario: 1 }, headers: {} }, res); return res; };

    falha = Object.assign(new Error('Cannot delete or update a parent row: a foreign key constraint fails (fk_com_turma)'), { code: 'ER_ROW_IS_REFERENCED_2', errno: 1451 });
    const comHistorico = await apagar();
    assert.equal(comHistorico.code, 409);
    assert.match(comHistorico.dados.erro, /^Turma com histórico: a turma 2º B já aparece em avisos de saída enviados aos professores/);
    assert.deepEqual(auditados, [], 'nada removido, nada auditado');

    falha = new Error('conexão perdida');
    const erroComum = await apagar();
    assert.equal(erroComum.code, 500, 'outros erros continuam como erro do servidor');

    falha = null;
    const ok = await apagar();
    assert.equal(ok.code, 200);
    assert.deepEqual(apagadas, [8]);
    assert.deepEqual(auditados, ['TURMA_APAGADA']);
});

test('E30: schema.sql cria responsaveis_alunos, o seed não duplica turmas e não cita curso', () => {
    const sql = ler('database/schema.sql');
    const criacoes = [...sql.matchAll(/CREATE TABLE (IF NOT EXISTS )?(\w+)/g)];
    for (const [linha, seNaoExiste] of criacoes) assert.ok(seNaoExiste, `${linha} pode rodar de novo`);
    const ordem = criacoes.map(c => c[2]);
    assert.ok(ordem.includes('responsaveis_alunos'), 'a tabela de vínculos está no schema');
    assert.ok(ordem.indexOf('responsaveis_alunos') > ordem.indexOf('usuarios') && ordem.indexOf('responsaveis_alunos') > ordem.indexOf('alunos'), 'depois das tabelas que ela referencia');
    // Mesma estrutura que o servidor cria em utils/migrar.js.
    const bloco = s => (s.match(/CREATE TABLE (?:IF NOT EXISTS )?responsaveis_alunos \(([\s\S]*?)\n\s*\)/) || [])[1] || '';
    const colunas = s => bloco(s).split('\n').map(l => l.replace(/--.*$/, '').trim().replace(/,$/, '').replace(/\s+/g, ' ')).filter(Boolean);
    assert.deepEqual(colunas(sql), colunas(ler('utils/migrar.js')));
    assert.ok(colunas(sql).includes('UNIQUE KEY vinculo_unico (usuario_id, aluno_id)'));

    // Seed: cada turma só entra se ainda não existir; simula rodar o arquivo duas vezes.
    assert.doesNotMatch(sql, /INSERT INTO turmas[^;]*ON DUPLICATE KEY/);
    const inserts = [...sql.matchAll(/INSERT INTO turmas \(sala_turma, turno\)\s*SELECT '([^']+)', '([^']+)' FROM DUAL\s*WHERE NOT EXISTS \(SELECT 1 FROM turmas WHERE sala_turma = '([^']+)'\);/g)];
    assert.equal(inserts.length, 2);
    assert.equal((sql.match(/INSERT INTO turmas/g) || []).length, inserts.length, 'nenhum outro INSERT de turma');
    const turmas = [];
    for (let vez = 0; vez < 2; vez++) {
        for (const [, nome, turno, conferido] of inserts) if (!turmas.some(t => t.nome === conferido)) turmas.push({ nome, turno });
    }
    assert.deepEqual(turmas, [{ nome: '1º Ano A', turno: 'Manhã' }, { nome: '2º Ano B', turno: 'Tarde' }]);
    assert.doesNotMatch(sql, /Desenvolvimento de Sistemas|Termo/i);
});

test('E32: alunos — situação só ATIVO/INATIVO, turma precisa existir, nascimento opcional, matrícula repetida 409, buscas pela URL', async () => {
    const chamadas = [];
    let falhaCadastro = null;
    let achados = [];
    simular('config/banco.js', { query: async () => [[]] });
    simular('model/responsaveisAlunosModel.js', { pertence: async () => true });
    simular('model/turmasModel.js', { buscarPorId: async id => ([3, 4].includes(id) ? { id_turma: id, sala_turma: `T${id}`, turno: 'Manhã' } : null) });
    simular('model/alunosModel.js', {
        atualizarTurmaEStatus: async (...a) => { chamadas.push(['turmaStatus', ...a]); return true; },
        cadastrar: async (...a) => { chamadas.push(['cadastrar', ...a]); if (falhaCadastro) throw falhaCadastro; return 70; },
        buscarPorNome: async v => { chamadas.push(['nome', v]); return achados; },
        buscarPorId: async v => { chamadas.push(['id', v]); return achados; },
        buscarPorMatricula: async v => { chamadas.push(['matricula', v]); return achados; },
        buscarPorTurma: async v => { chamadas.push(['turma', v]); return achados; },
        buscarPorStatus: async v => { chamadas.push(['status', v]); return achados; }
    });
    const auditados = [];
    simular('utils/auditoria.js', { registrar: (req, acao, dados) => auditados.push(dados.descricao), ROTULOS: {} });
    delete require.cache[require.resolve(path.join(raiz, 'controller/alunosController.js'))];
    const ctl = require(path.join(raiz, 'controller/alunosController.js'));
    // Resposta que acusa se o controller responder duas vezes (faltava "return" depois do 404).
    const respostaUnica = () => ({ code: 200, dados: null, vezes: 0, status(c) { this.code = c; return this; }, json(d) { this.vezes++; if (this.vezes > 1) throw new Error('respondeu duas vezes'); this.dados = d; return this; } });
    const chamar = async (acao, req) => { chamadas.length = 0; const res = respostaUnica(); await ctl[acao]({ params: {}, query: {}, headers: {}, usuario: { id_usuario: 1 }, ...req }, res); return res; };

    // Gerenciar Alunos (PUT /api/alunos/turma-status/:id)
    const turmaStatus = corpo => chamar('atualizarTurmaEStatus', { params: { id: '5' }, body: corpo });
    let r = await turmaStatus({ status: 'XYZ' });
    assert.equal(r.code, 400); assert.equal(r.dados.erro, 'Situação inválida. Use ATIVO ou INATIVO.');
    for (const turma_id of [99, 'abc', -3, 2.5]) {
        r = await turmaStatus({ turma_id });
        assert.equal(r.code, 400, String(turma_id)); assert.equal(r.dados.erro, 'Turma não encontrada.');
    }
    assert.equal(chamadas.length, 0, 'nada inválido chega ao banco');
    assert.equal((await turmaStatus({})).code, 400);
    r = await turmaStatus({ turma_id: '3', status: ' inativo ' });
    assert.equal(r.code, 200);
    assert.deepEqual(chamadas, [['turmaStatus', '5', 3, 'INATIVO']]);
    assert.match(auditados.at(-1), /a situação \(INATIVO\)/);
    r = await turmaStatus({ turma_id: '', status: 'ATIVO' }); // a tela manda turma vazia quando o aluno está sem turma
    assert.equal(r.code, 200);
    assert.deepEqual(chamadas, [['turmaStatus', '5', null, 'ATIVO']]);

    // Cadastro direto (POST /api/alunos/cadastrar)
    const base = { nome: 'Rafael Lima', matricula: 'RM100', turma_id: 4, status: 'ATIVO', data_criacao: '2026-12-06' };
    r = await chamar('cadastrar', { body: base });
    assert.equal(r.code, 200, 'sem data de nascimento');
    assert.deepEqual(chamadas, [['cadastrar', 'Rafael Lima', 'RM100', 4, null, 'ATIVO', '2026-12-06']]);
    assert.equal((await chamar('cadastrar', { body: { ...base, status: 'XYZ' } })).code, 400);
    assert.equal((await chamar('cadastrar', { body: { ...base, turma_id: 99 } })).code, 400);
    assert.equal((await chamar('cadastrar', { body: { ...base, nome: '' } })).code, 400);
    falhaCadastro = Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
    r = await chamar('cadastrar', { body: { ...base, data_nascimento: '2012-03-04' } });
    assert.equal(r.code, 409); assert.equal(r.dados.erro, 'Matrícula já usada por outro aluno.');
    falhaCadastro = null;

    // Buscas (GET): o filtro vem na URL; o corpo continua aceito.
    achados = [];
    r = await chamar('buscarPorNome', { query: { nome: 'Ana' } });
    assert.deepEqual([r.code, chamadas], [404, [['nome', 'Ana']]], 'não achou: 404 e uma resposta só');
    achados = [{ aluno_id: 9 }];
    r = await chamar('buscarPorId', { query: { id: '9' } });
    assert.deepEqual([r.code, r.dados, chamadas], [200, [{ aluno_id: 9 }], [['id', '9']]]);
    r = await chamar('buscarPorMatricula', { body: { matricula: 'RM9' } });
    assert.deepEqual([r.code, chamadas], [200, [['matricula', 'RM9']]]);
    achados = [];
    r = await chamar('buscarPorTurma', { query: { turma_id: '99' } });
    assert.deepEqual([r.code, r.dados], [404, { resultado: 'Turma não encontrada' }]);
    r = await chamar('buscarPorTurma', { query: { turma_id: '3' } });
    assert.deepEqual([r.code, r.dados, chamadas], [200, { resultado: [] }, [['turma', 3]]], 'turma sem alunos: lista vazia');
    r = await chamar('buscarPorStatus', { query: { status: 'xyz' } });
    assert.equal(r.code, 400);
    r = await chamar('buscarPorStatus', { query: { status: 'inativo' } });
    assert.deepEqual([r.code, chamadas], [200, [['status', 'INATIVO']]]);
});

test('E34: o contato das notificações push é o e-mail público (ou PUSH_CONTATO do .env)', async () => {
    const crypto = require('node:crypto');
    const push = require(path.join(raiz, 'utils/push.js'));
    const salvo = {};
    for (const v of ['PUSH_CONTATO', 'EMAIL_REMETENTE', 'EMAIL_USER', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']) { salvo[v] = process.env[v]; delete process.env[v]; }
    try {
        const ch = push.gerarChavesVapid();
        process.env.VAPID_PUBLIC_KEY = ch.publica; process.env.VAPID_PRIVATE_KEY = ch.privada; push._limparCache();
        const cli = crypto.createECDH('prime256v1'); cli.generateKeys();
        const ins = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: cli.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
        const contatoEnviado = async () => {
            let cabecalho = '';
            await push.enviarParaInscricao(ins, { titulo: 'Teste' }, { fetch: async (url, o) => { cabecalho = o.headers.Authorization; return { ok: true, status: 201 }; } });
            const jwt = cabecalho.match(/^vapid t=([^,]+),/)[1];
            return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).sub;
        };
        assert.equal(await contatoEnviado(), 'mailto:portariainteligente950@gmail.com');
        process.env.PUSH_CONTATO = 'avisos@escola.test';
        assert.equal(await contatoEnviado(), 'mailto:avisos@escola.test');
    } finally {
        for (const [v, valor] of Object.entries(salvo)) { if (valor === undefined) delete process.env[v]; else process.env[v] = valor; }
        push._limparCache();
    }
    assert.doesNotMatch(ler('utils/push.js'), /portariainteligente\.app/);
    assert.match(ler('.env.example'), /# PUSH_CONTATO=/);
});

test('E35: sem a rota morta app.get("/") (o "/" continua abrindo o index.html) e comentários corrigidos', async () => {
    const servidor = ler('index.js');
    assert.doesNotMatch(servidor, /app\.get\(\s*['"]\/['"]/);
    assert.match(servidor, /app\.use\(express\.static\(path\.join\(__dirname, 'public'\)\)\);/);
    // O que o navegador recebe em "/" é o public/index.html, servido pelo express.static.
    const express = require('express');
    const app = express();
    app.use(express.static(path.join(raiz, 'public')));
    const http = app.listen(0);
    try {
        await new Promise(r => http.once('listening', r));
        const resp = await fetch(`http://127.0.0.1:${http.address().port}/`);
        assert.equal(resp.status, 200);
        assert.equal(await resp.text(), ler('public/index.html'));
    } finally { http.close(); }
    const rotas = ler('api/usuariosRotas.js');
    assert.doesNotMatch(rotas, /self-service|2ª etapa do login \(secretaria\/admin\)/);
    assert.match(rotas, /2ª etapa do login \(responsável, professor, secretaria, admin e portaria; muda com DOIS_FATORES_PAPEIS\)/);
});

test('E25: login também limitado por e-mail somando todos os IPs (30 a cada 15 min), sem perder os limites antigos', async () => {
    const seg = require(path.join(raiz, 'utils/seguranca.js'));
    seg.zerarLimites();
    const tentativas = []; // e-mails que chegaram ao controller de login
    simular('controller/usuariosController.js', new Proxy({}, {
        get: (_, nome) => (req, res) => { if (nome === 'login') tentativas.push(req.body.email); res.status(401).json({ erro: 'Credenciais inválidas' }); }
    }));
    simular('middlewares/authenticar.js', { auth: (req, res, next) => next(), exigirPapel: () => (req, res, next) => next() });
    const arquivoRotas = require.resolve(path.join(raiz, 'api/usuariosRotas.js'));
    delete require.cache[arquivoRotas];
    const express = require('express');
    const app = express();
    app.set('trust proxy', 1); // como no index.js: o IP vem do X-Forwarded-For do Render
    app.use(express.json());
    app.use('/api/usuarios', require(arquivoRotas));
    const http = app.listen(0);
    try {
        await new Promise(r => http.once('listening', r));
        const url = `http://127.0.0.1:${http.address().port}/api/usuarios/login`;
        const login = (email, ip) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ email, senha: 'errada123' }) }).then(r => r.status);

        // Como na auditoria: 8 erros num IP bloqueiam aquele IP; a 9ª tentativa, de outro IP, passa.
        for (let i = 0; i < 8; i++) assert.equal(await login('alvo@escola.test', '10.0.0.1'), 401);
        assert.equal(await login('alvo@escola.test', '10.0.0.1'), 429);
        assert.equal(await login('alvo@escola.test', '10.0.0.2'), 401);
        // Trocando de IP a cada tentativa, o mesmo e-mail (maiúsculas e espaços não mudam nada) para em 30.
        let n = 3;
        while (tentativas.length < 30) assert.equal(await login(' Alvo@Escola.test ', `10.0.0.${n++}`), 401);
        assert.equal(await login('alvo@escola.test', '10.0.1.1'), 429, '31ª tentativa, de um IP novo');
        assert.equal(tentativas.length, 30);
        assert.equal(await login('outra@escola.test', '10.0.1.1'), 401, 'outro e-mail continua entrando');
        // Sem e-mail não existe contador compartilhado (só os limites por IP).
        for (let i = 0; i < 31; i++) assert.equal(await login('', `10.0.2.${i}`), 401);
        // 40 por IP continua valendo.
        for (let i = 0; i < 40; i++) assert.equal(await login(`pessoa${i}@escola.test`, '10.0.3.1'), 401);
        assert.equal(await login('mais.uma@escola.test', '10.0.3.1'), 429);
    } finally {
        http.close();
        for (const f of ['controller/usuariosController.js', 'middlewares/authenticar.js']) delete require.cache[require.resolve(path.join(raiz, f))];
        delete require.cache[arquivoRotas];
        seg.zerarLimites();
    }
    assert.match(ler('ESPECIFICACAO_DO_SISTEMA.md'), /8 por e-mail no mesmo IP, 30 por e-mail somando todos os IPs e 40 por IP/);
});

test('E31: migração com erro numa etapa do meio registra qual falhou e as seguintes continuam', async () => {
    // Banco simulado: lembra as tabelas e colunas criadas, como o information_schema real.
    const tabelas = new Set(['usuarios', 'pedidos_saida', 'alunos', 'turmas', 'historico_pedidos']);
    const colunas = new Map([
        ['usuarios.tipo_usuario', { COLUMN_TYPE: "enum('PAI','SECRETARIA','PORTARIA','PORTEIRO','ADMIN')", IS_NULLABLE: 'NO' }],
        ['pedidos_saida.status', { COLUMN_TYPE: "enum('PENDENTE','APROVADA','RECUSADA')", IS_NULLABLE: 'NO' }]
    ]);
    const executados = [];
    let quebrar = () => false;
    simular('config/banco.js', {
        query: async (sql, params = []) => {
            const t = sql.replace(/\s+/g, ' ').trim();
            if (quebrar(t)) throw Object.assign(new Error('falha simulada'), { code: 'ER_SIMULADO' });
            if (t === 'SELECT 1') return [[{ 1: 1 }]];
            if (/information_schema\.TABLES/.test(t)) return [tabelas.has(params[0]) ? [{ 1: 1 }] : []];
            if (/information_schema\.COLUMNS/.test(t)) { const c = colunas.get(`${params[0]}.${params[1]}`); return [c ? [c] : []]; }
            if (/information_schema\.STATISTICS/.test(t)) return [[]];
            executados.push(t);
            let m;
            if ((m = t.match(/^CREATE TABLE (?:IF NOT EXISTS )?(\w+)/))) tabelas.add(m[1]);
            if ((m = t.match(/^ALTER TABLE `?(\w+)`? ADD COLUMN `?(\w+)`? (.+)$/))) colunas.set(`${m[1]}.${m[2]}`, { COLUMN_TYPE: m[3], IS_NULLABLE: 'YES' });
            return [{ affectedRows: 0 }];
        }
    });
    delete require.cache[require.resolve(path.join(raiz, 'utils/migrar.js'))];
    const { migrar } = require(path.join(raiz, 'utils/migrar.js'));
    const erros = [];
    const original = { log: console.log, warn: console.warn, error: console.error };
    console.log = () => {}; console.warn = () => {}; console.error = (...a) => erros.push(a.join(' '));
    try {
        // Três etapas do meio falham: uma coluna, um ajuste de ENUM e uma tabela.
        quebrar = t => /^ALTER TABLE `pedidos_saida` ADD COLUMN `hora_saida_real`/.test(t)
            || /^ALTER TABLE pedidos_saida MODIFY COLUMN status/.test(t)
            || /^CREATE TABLE comunicados_professores/.test(t);
        const falhas = await migrar();
        assert.deepEqual(falhas, ['coluna pedidos_saida.hora_saida_real', 'pedidos_saida.status com todos os status', 'tabela comunicados_professores']);
        for (const f of falhas) assert.ok(erros.some(e => e.includes(`Falha na etapa "${f}": falha simulada`)), f);
        assert.match(erros.at(-1), /conferida com 3 falha\(s\): coluna pedidos_saida\.hora_saida_real; pedidos_saida\.status com todos os status; tabela comunicados_professores\. As demais etapas rodaram\./);
        // O que vem depois de cada falha rodou, até a última etapa.
        const rodou = re => executados.some(t => re.test(t));
        assert.ok(rodou(/^ALTER TABLE `pedidos_saida` ADD COLUMN `hora_retorno_real`/), 'a coluna seguinte');
        assert.ok(rodou(/^CREATE TABLE alertas_email_envios/), 'a tabela seguinte');
        assert.ok(rodou(/^CREATE TABLE chat_professores_avisos/), 'tabelas do fim');
        assert.ok(rodou(/^CREATE TABLE auditoria/), 'tabelas de segurança');
        assert.ok(rodou(/^ALTER TABLE `usuarios` ADD COLUMN `excluido_em`/), 'a última etapa');
        assert.ok(rodou(/^ALTER TABLE usuarios MODIFY COLUMN tipo_usuario ENUM\('PAI','SECRETARIA','PORTARIA','PORTEIRO','ADMIN','PROFESSOR'\)/), 'ajuste de antes da falha');

        // Na próxima inicialização, só o que faltou é feito e não sobra falha.
        quebrar = () => false;
        executados.length = 0; erros.length = 0;
        assert.deepEqual(await migrar(), []);
        assert.deepEqual(erros, []);
        assert.ok(rodou(/^CREATE TABLE comunicados_professores/));
        assert.ok(rodou(/^ALTER TABLE `pedidos_saida` ADD COLUMN `hora_saida_real`/));
        assert.equal(executados.filter(t => /^CREATE TABLE alertas_email_envios/.test(t)).length, 0, 'o que já existe não é refeito');

        // Banco fora do ar: um aviso só, sem tentar etapa por etapa.
        quebrar = () => true;
        executados.length = 0; erros.length = 0;
        assert.deepEqual(await migrar(), ['conexão com o banco']);
        assert.equal(erros.length, 1);
        assert.match(erros[0], /Erro ao conferir a estrutura do banco: falha simulada/);
    } finally {
        Object.assign(console, original);
        delete require.cache[require.resolve(path.join(raiz, 'utils/migrar.js'))];
    }
});

test('Títulos: as páginas de login e conta usam "Portaria Inteligente" (como os e-mails do E23)', () => {
    for (const p of paginas()) assert.doesNotMatch(ler(`public/${p}`), /Controle de Saídas/, p);
    const esperados = {
        'conta.html': 'Minha Conta', 'index.html': 'Login', 'login.html': 'Login',
        'recover_password.html': 'Recuperar Senha', 'reset_password.html': 'Redefinir Senha'
    };
    for (const [p, tela] of Object.entries(esperados)) assert.match(ler(`public/${p}`), new RegExp(`<title>${tela} - Portaria Inteligente</title>`), p);
});

test('Especificação: sem GOOGLE_CLIENT_ID (o login com Google saiu no E10) e sem o nome da instituição', () => {
    const espec = ler('ESPECIFICACAO_DO_SISTEMA.md');
    const secao16 = espec.slice(espec.indexOf('## 16.'), espec.indexOf('## 17.'));
    assert.ok(secao16.length > 100);
    assert.doesNotMatch(secao16, /GOOGLE_CLIENT_ID/);
    assert.match(secao16, /- chaves VAPID do push\.\n/);
    assert.equal(citaInstituicao(espec), false);
    assert.match(espec, /7\. \*\*Variável CSS de cor com o nome da instituição\*\*.*renomeada para `--cor-alerta`/);
});
