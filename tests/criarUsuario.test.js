// E1: o criar_usuario.js pergunta tudo no terminal. Nenhum dado pessoal ou senha fica
// escrito no código, a senha não aparece ao digitar e nunca é mostrada no final.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const raiz = path.join(__dirname, '..');

// Sem .env nem bcrypt de verdade no teste.
const fakes = { dotenv: { config: () => ({}) }, bcrypt: { hash: async s => 'h:' + s } };
const resolverOriginal = Module._resolveFilename;
Module._resolveFilename = function (pedido, ...resto) {
    if (fakes[pedido]) return `fake:${pedido}`;
    return resolverOriginal.call(this, pedido, ...resto);
};
for (const [nome, exp] of Object.entries(fakes)) require.cache[`fake:${nome}`] = { id: nome, filename: nome, loaded: true, exports: exp };

const codigo = fs.readFileSync(path.join(raiz, 'criar_usuario.js'), 'utf8');
const script = require(path.join(raiz, 'criar_usuario.js'));

test('E1: nenhum dado pessoal ou senha escrito no criar_usuario.js', () => {
    assert.doesNotMatch(codigo, /[\w.+-]+@[\w-]+\.[\w.]+/, 'não pode ter e-mail escrito');
    assert.doesNotMatch(codigo, /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/, 'não pode ter CPF escrito');
    assert.doesNotMatch(codigo, /\(?\d{2}\)?\s?9?\d{4}-?\d{4}/, 'não pode ter telefone escrito');
    assert.doesNotMatch(codigo, /const\s+(nome|cpf|email|telefone|senha|tipo_usuario)\s*=\s*['"`]/, 'os dados vêm do terminal');
    // A senha nunca é mostrada: nem durante a digitação (saída muda) nem no resumo final.
    assert.match(codigo, /perguntarOculto\(/);
    assert.match(codigo, /mudo = true/);
    assert.doesNotMatch(codigo, /console\.log\([^)]*senha\b(?!s)[^)]*\$\{/i);
    assert.doesNotMatch(codigo, /\$\{\s*(dados\.)?senha\s*\}/);
});

test('E1: confere cada campo digitado', () => {
    const { CAMPOS, TIPOS } = script;
    assert.deepEqual(CAMPOS.nome('  Maria   Souza '), { valor: 'Maria Souza' });
    assert.ok(CAMPOS.nome('ab').erro);
    assert.ok(CAMPOS.nome('<script>').erro);
    assert.deepEqual(CAMPOS.email(' Maria@Exemplo.COM '), { valor: 'maria@exemplo.com' });
    assert.ok(CAMPOS.email('sem-arroba').erro);
    assert.deepEqual(CAMPOS.cpf('123.456.789-01'), { valor: '123.456.789-01' });
    assert.deepEqual(CAMPOS.cpf('12345678901'), { valor: '123.456.789-01' });
    assert.ok(CAMPOS.cpf('1234').erro);
    assert.deepEqual(CAMPOS.telefone('11987654321'), { valor: '(11) 98765-4321' });
    assert.ok(CAMPOS.telefone('1234').erro);
    assert.match(CAMPOS.senha('curta1').erro, /8 caracteres/);
    assert.match(CAMPOS.senha('somenteletras').erro, /letras e números/);
    assert.deepEqual(CAMPOS.senha('SenhaBoa123'), { valor: 'SenhaBoa123' });
    assert.deepEqual(CAMPOS.tipo_usuario(' admin '), { valor: 'ADMIN' });
    assert.ok(CAMPOS.tipo_usuario('DONO').erro);
    assert.deepEqual(TIPOS, ['ADMIN', 'SECRETARIA', 'PORTARIA', 'PROFESSOR', 'PAI']);
});

test('E1: grava só o hash da senha e não cria conta repetida', async () => {
    const dados = { nome: 'Maria Souza', email: 'maria@exemplo.com', cpf: '123.456.789-01', telefone: '(11) 98765-4321', senha: 'SenhaBoa123', tipo_usuario: 'ADMIN' };
    const bcrypt = { hash: async s => 'hash-de-' + s.length };
    const consultas = [];
    const banco = existe => ({ query: async (sql, p) => { consultas.push({ sql, p }); return sql.startsWith('SELECT') ? [existe ? [{ id_usuario: 1 }] : []] : [{ insertId: 7 }]; } });

    const r = await script.criarConta(banco(false), bcrypt, dados);
    assert.deepEqual(r, { criado: true, id: 7 });
    const insert = consultas.find(c => c.sql.startsWith('INSERT'));
    assert.ok(insert);
    assert.ok(!insert.p.includes('SenhaBoa123'), 'a senha em texto puro não vai para o banco');
    assert.ok(insert.p.includes('hash-de-11'));

    consultas.length = 0;
    const repetido = await script.criarConta(banco(true), bcrypt, dados);
    assert.equal(repetido.criado, false);
    assert.match(repetido.motivo, /Já existe uma conta/);
    assert.ok(!consultas.some(c => c.sql.startsWith('INSERT')));

    const duplicado = await script.criarConta({ query: async sql => { if (sql.startsWith('SELECT')) return [[]]; const e = new Error('dup'); e.code = 'ER_DUP_ENTRY'; throw e; } }, bcrypt, dados);
    assert.equal(duplicado.criado, false);
    assert.match(duplicado.motivo, /CPF ou e-mail/);
});
