// RM do aluno no "Vincular Responsável" e chat professor <-> secretaria.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = p => fs.readFileSync(path.join(raiz, p), 'utf8');
const mock = (arquivo, exports) => {
    const id = require.resolve(path.join(raiz, arquivo));
    require.cache[id] = { id, filename: id, loaded: true, exports };
};

// ---------------------------------------------------------------- banco simulado
let alunosDb = [];
let chatDb = [];
const usuarios = { 7: { nome: 'Carla Souza', tipo: 'PROFESSOR', status: '1' }, 8: { nome: 'Marta Oliveira', tipo: 'SECRETARIA', status: '1' }, 9: { nome: 'Prof. Inativo', tipo: 'PROFESSOR', status: '0' } };
const banco = {
    query: async (sql, p = []) => {
        if (/SELECT aluno_id, nome FROM alunos WHERE matricula = \?/.test(sql)) return [alunosDb.filter(a => a.matricula === p[0]).slice(0, 1)];
        if (/SELECT \* FROM alunos WHERE nome = \? AND turma_id <=> \?/.test(sql)) return [alunosDb.filter(a => a.nome === p[0] && a.turma_id === p[1]).slice(0, 1)];
        if (/UPDATE alunos SET matricula = \? WHERE aluno_id = \?/.test(sql)) { alunosDb.find(a => a.aluno_id === p[1]).matricula = p[0]; return [{ affectedRows: 1 }]; }
        if (/INSERT INTO alunos/.test(sql)) { const a = { aluno_id: alunosDb.length + 1, nome: p[0], matricula: p[1], turma_id: p[2] }; alunosDb.push(a); return [{ insertId: a.aluno_id }]; }
        // chat professores
        if (/FROM usuarios u WHERE u.id_usuario = \? AND UPPER\(u.tipo_usuario\) = 'PROFESSOR'/.test(sql)) { const u = usuarios[p[0]]; return [u && u.tipo === 'PROFESSOR' && u.status !== '0' ? [{ 1: 1 }] : []]; }
        if (/FROM usuarios WHERE id_usuario = \? AND UPPER\(tipo_usuario\) = 'PROFESSOR'/.test(sql)) { const u = usuarios[p[0]]; return [u && u.tipo === 'PROFESSOR' ? [{ 1: 1 }] : []]; }
        if (/SELECT COUNT\(\*\) AS total FROM chat_professores\s+WHERE remetente_id/.test(sql)) return [[{ total: 0 }]];
        if (/SELECT mensagem_id FROM chat_professores WHERE remetente_id = \? AND client_uuid = \?/.test(sql)) return [chatDb.filter(m => m.remetente_id === p[0] && m.client_uuid === p[1])];
        if (/INSERT INTO chat_professores/.test(sql)) { const m = { mensagem_id: chatDb.length + 1, professor_id: p[0], remetente_id: p[1], de: p[2], texto: p[3], client_uuid: p[4], lida: 0 }; chatDb.push(m); return [{ insertId: m.mensagem_id }]; }
        if (/WHERE m.mensagem_id = \?/.test(sql)) { const m = chatDb.find(x => x.mensagem_id === p[0]); return [m ? [{ ...m, remetente: usuarios[m.remetente_id].nome, professor_nome: usuarios[m.professor_id].nome }] : []]; }
        if (/UPDATE chat_professores SET lida = 1/.test(sql)) { let n = 0; chatDb.forEach(m => { if (m.professor_id === p[0] && m.de === p[1] && !m.lida) { m.lida = 1; n++; } }); return [{ affectedRows: n }]; }
        if (/WHERE m.professor_id = \? ORDER BY/.test(sql)) return [chatDb.filter(m => m.professor_id === p[0]).map(m => ({ ...m, remetente: usuarios[m.remetente_id].nome })).reverse()];
        if (/WHERE professor_id = \? AND de = 'SECRETARIA' AND lida = 0/.test(sql)) return [[{ total: chatDb.filter(m => m.professor_id === p[0] && m.de === 'SECRETARIA' && !m.lida).length }]];
        if (/WHERE de = 'PROFESSOR' AND lida = 0/.test(sql)) return [[{ total: chatDb.filter(m => m.de === 'PROFESSOR' && !m.lida).length }]];
        throw new Error('SQL não simulado: ' + sql.slice(0, 80));
    }
};
mock('config/banco.js', banco);
const eventos = [], pushes = [];
mock('utils/tempoReal.js', {
    publicarParaUsuario: (id, ev, d) => eventos.push({ para: id, ev, d }),
    publicarParaPapeis: (papeis, ev, d) => eventos.push({ para: papeis.join(','), ev, d })
});
mock('utils/avisosPush.js', { avisarMensagemProfessor: m => pushes.push(m) });

const alunos = require(path.join(raiz, 'model/alunosModel.js'));

// ---------------------------------------------------------------- RM
test('RM informado vira a matrícula do aluno novo (em vez de AUTO-)', async () => {
    alunosDb = [];
    const id = await alunos.buscarOuCriar('Ana Clara Dias', 1, '2026001');
    assert.equal(alunosDb.find(a => a.aluno_id === id).matricula, '2026001');
});

test('sem RM continua gerando a matrícula AUTO-', async () => {
    alunosDb = [];
    const id = await alunos.buscarOuCriar('Pedro Almeida', 1);
    assert.match(alunosDb.find(a => a.aluno_id === id).matricula, /^AUTO-/);
});

test('mesmo RM e mesmo nome reaproveita o aluno (segundo responsável)', async () => {
    alunosDb = [{ aluno_id: 1, nome: 'Ana Clara Dias', matricula: '2026001', turma_id: 1 }];
    assert.equal(await alunos.buscarOuCriar('ana clara  dias', 2, '2026001'), 1);
    assert.equal(alunosDb.length, 1);
});

test('aluno antigo com matrícula AUTO- passa a usar o RM', async () => {
    alunosDb = [{ aluno_id: 1, nome: 'Pedro Almeida', matricula: 'AUTO-1794959015673', turma_id: 1 }];
    assert.equal(await alunos.buscarOuCriar('Pedro Almeida', 1, '2026002'), 1);
    assert.equal(alunosDb[0].matricula, '2026002');
});

test('RM de outro aluno é recusado e não cria nada', async () => {
    alunosDb = [{ aluno_id: 1, nome: 'Ana Clara Dias', matricula: '2026001', turma_id: 1 }];
    assert.equal((await alunos.conflitoDeMatricula('Pedro Almeida', '2026001')).nome, 'Ana Clara Dias');
    await assert.rejects(alunos.buscarOuCriar('Pedro Almeida', 1, '2026001'), e => e.status === 409);
    assert.equal(alunosDb.length, 1);
});

test('a tela envia o RM e o controller usa o RM', () => {
    assert.match(ler('public/js/general/secretaria.js'), /rm: \(document\.getElementById\('rmAluno'\)/);
    const c = ler('controller/usuariosController.js');
    assert.match(c, /conflitoDeMatricula\(/);
    assert.equal((c.match(/buscarOuCriar\(nome_aluno, turma_id \|\| null, rm(, conn)?\)/g) || []).length, 2);
    assert.match(ler('public/secretaria.html'), /id="rmAluno" inputmode="text"/); // E22: o teclado do celular mostra as letras
});

test('importação por planilha reconhece a coluna "RM"', () => {
    assert.match(ler('public/js/general/admin-recursos.js'), /\^rm\$/);
});

// ---------------------------------------------------------------- chat professor <-> secretaria
const ctrl = require(path.join(raiz, 'controller/chatProfessoresController.js'));
const resposta = () => {
    const r = { codigo: 200, corpo: null };
    r.status = c => { r.codigo = c; return r; };
    r.json = c => { r.corpo = c; return r; };
    return r;
};
const professor = { id_usuario: 7, tipo_usuario: 'PROFESSOR' };
const secretaria = { id_usuario: 8, tipo_usuario: 'SECRETARIA' };

test('professor envia: grava na própria conversa, avisa em tempo real e no celular', async () => {
    chatDb = []; eventos.length = 0; pushes.length = 0;
    const res = resposta();
    await ctrl.enviarProfessor({ usuario: professor, body: { texto: 'O Pedro pode sair mais cedo?', client_uuid: 'abc12345' } }, res);
    assert.equal(res.codigo, 201);
    assert.equal(chatDb[0].professor_id, 7);
    assert.equal(chatDb[0].de, 'PROFESSOR');
    assert.ok(eventos.some(e => e.ev === 'chatprof:mensagem' && e.para === 7));
    assert.ok(eventos.some(e => e.ev === 'chatprof:mensagem' && /SECRETARIA/.test(e.para)));
    assert.equal(pushes.length, 1);
});

test('reenvio com o mesmo identificador não duplica', async () => {
    const res = resposta();
    await ctrl.enviarProfessor({ usuario: professor, body: { texto: 'O Pedro pode sair mais cedo?', client_uuid: 'abc12345' } }, res);
    assert.equal(res.codigo, 200);
    assert.equal(chatDb.length, 1);
});

test('secretaria vê a não lida, abre a conversa e ela fica lida', async () => {
    let res = resposta();
    await ctrl.naoLidas({ usuario: secretaria }, res);
    assert.equal(res.corpo.naoLidas, 1);
    res = resposta();
    await ctrl.conversaDoProfessor({ usuario: secretaria, params: { id: '7' } }, res);
    assert.equal(res.corpo.mensagens.length, 1);
    res = resposta();
    await ctrl.naoLidas({ usuario: secretaria }, res);
    assert.equal(res.corpo.naoLidas, 0);
    assert.ok(eventos.some(e => e.ev === 'chatprof:lida'));
});

test('secretaria responde e o professor recebe na conversa dele', async () => {
    let res = resposta();
    await ctrl.responder({ usuario: secretaria, params: { id: '7' }, body: { texto: 'Pode sim, já aprovei.' } }, res);
    assert.equal(res.codigo, 201);
    res = resposta();
    await ctrl.naoLidas({ usuario: professor }, res);
    assert.equal(res.corpo.naoLidas, 1);
    res = resposta();
    await ctrl.minhaConversa({ usuario: professor }, res);
    assert.equal(res.corpo.mensagens.length, 2);
});

test('não responde para professor inativo, inexistente ou com mensagem vazia', async () => {
    let res = resposta();
    await ctrl.responder({ usuario: secretaria, params: { id: '9' }, body: { texto: 'oi' } }, res);
    assert.equal(res.codigo, 403);
    res = resposta();
    await ctrl.responder({ usuario: secretaria, params: { id: '8' }, body: { texto: 'oi' } }, res);
    assert.equal(res.codigo, 404);
    res = resposta();
    await ctrl.enviarProfessor({ usuario: professor, body: { texto: '   ' } }, res);
    assert.equal(res.codigo, 400);
});

test('rotas: professor só usa a própria conversa; secretaria vê todos', () => {
    const r = ler('api/chatRotas.js');
    assert.match(r, /'\/professor\/minha', auth, exigirPapel\('PROFESSOR'\)/);
    assert.match(r, /'\/professores\/:id', auth, exigirPapel\('SECRETARIA', 'ADMIN'\)/);
    assert.match(ler('utils/migrar.js'), /CREATE TABLE chat_professores \(/);
    assert.match(ler('public/professor.html'), /id="tela-chat"/);
    assert.match(ler('public/secretaria.html'), /id="tela-chat-professores"/);
});

test('campo RM da tela aceita letras (ex.: T001), como o servidor', () => {
    const js = ler('public/js/general/ui-extras.js');
    const corpo = js.slice(js.indexOf('function formatarRM'), js.indexOf('const MASCARAS'));
    const formatarRM = new Function('return ' + corpo.trim())();
    assert.equal(formatarRM('T001'), 'T001');
    assert.equal(formatarRM('2026/15-a'), '2026/15-a');
    assert.equal(formatarRM('12 34<'), '1234');
    assert.match(js, /tipo === 'rm' \? 'text' : 'numeric'/);
});

test('guia de leitura não trava a página: a faixa não usa a classe que vai no <html>', () => {
    const css = ler('public/css/acessibilidade.css');
    const js = ler('public/js/general/acessibilidade.js');
    // "a11y-guia" é posta no <html>; se a regra da faixa usasse esse nome, a página inteira ficaria sem cliques.
    assert.doesNotMatch(css, /\.a11y-guia\s*[{,]/);
    assert.match(css, /\.a11y-guia-faixa\s*\{[^}]*pointer-events:\s*none/);
    assert.match(js, /className = 'a11y-guia-faixa'/);
});
