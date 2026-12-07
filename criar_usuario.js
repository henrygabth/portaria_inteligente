// ==========================================================
// Script para criar uma conta direto no banco (uso manual).
// Use isso para criar a PRIMEIRA conta de administração (ADMIN),
// já que o cadastro pelo site exige o login de alguém da secretaria.
//
// Como usar, no terminal, dentro da pasta do projeto:
//   node criar_usuario.js
// O script pergunta nome, e-mail, CPF, telefone, senha e tipo de perfil.
// Nenhum dado fica escrito neste arquivo e a senha não aparece na tela.
// ==========================================================

require('dotenv').config();
const readline = require('readline');
const { Writable } = require('stream');
const { validarSenha, emailValido } = require('./utils/seguranca');
const { formatarCPF, formatarTelefone } = require('./utils/formatadores');

const TIPOS = ['ADMIN', 'SECRETARIA', 'PORTARIA', 'PROFESSOR', 'PAI'];
const soDigitos = v => String(v ?? '').replace(/\D/g, '');

// Cada campo: confere o que foi digitado e devolve { valor } ou { erro }.
const CAMPOS = {
    nome(v) {
        const nome = String(v ?? '').replace(/\s+/g, ' ').trim();
        if (nome.length < 3 || nome.length > 150 || /[<>{}]/.test(nome)) return { erro: 'Informe o nome completo (3 a 150 caracteres).' };
        return { valor: nome };
    },
    email(v) {
        const email = String(v ?? '').trim().toLowerCase();
        if (!emailValido(email)) return { erro: 'E-mail inválido.' };
        return { valor: email };
    },
    cpf(v) {
        if (soDigitos(v).length !== 11) return { erro: 'O CPF deve ter 11 números.' };
        return { valor: formatarCPF(soDigitos(v)) };
    },
    telefone(v) {
        const d = soDigitos(v);
        if (d.length < 10 || d.length > 11) return { erro: 'Telefone inválido: informe o DDD e o número.' };
        return { valor: formatarTelefone(d) };
    },
    senha(v) {
        const problema = validarSenha(v);
        return problema ? { erro: problema } : { valor: v };
    },
    tipo_usuario(v) {
        const tipo = String(v ?? '').trim().toUpperCase();
        if (!TIPOS.includes(tipo)) return { erro: `Tipo inválido. Use: ${TIPOS.join(', ')}.` };
        return { valor: tipo };
    }
};

// Grava a conta. Devolve { criado: true, id } ou { criado: false, motivo }.
// O status '1' é o perfil ativo; primeiro_acesso fica com o padrão do banco.
async function criarConta(db, bcrypt, dados) {
    const [existente] = await db.query('SELECT id_usuario FROM usuarios WHERE email = ?', [dados.email]);
    if (existente.length > 0) return { criado: false, motivo: `Já existe uma conta com o e-mail ${dados.email}. Nada foi criado.` };
    const senhaHash = await bcrypt.hash(dados.senha, 10);
    try {
        const [resultado] = await db.query(
            'INSERT INTO usuarios (nome, cpf, email, telefone, senha, tipo_usuario, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [dados.nome, dados.cpf, dados.email, dados.telefone, senhaHash, dados.tipo_usuario, '1']
        );
        return { criado: true, id: resultado.insertId };
    } catch (erro) {
        if (erro.code === 'ER_DUP_ENTRY') return { criado: false, motivo: 'Já existe uma conta com este CPF ou e-mail. Nada foi criado.' };
        throw erro;
    }
}

// ---------------------------------------------------------------- terminal
// Uma única leitura do teclado para todas as perguntas. Na senha, a saída fica "muda":
// o que é digitado não aparece (nem asteriscos).
function abrirTerminal() {
    let mudo = false;
    const saida = new Writable({ write(pedaco, codificacao, pronto) { if (!mudo) process.stdout.write(pedaco, codificacao); pronto(); } });
    const rl = readline.createInterface({ input: process.stdin, output: saida, terminal: Boolean(process.stdin.isTTY) });
    const linhas = [];
    const esperando = [];
    let fechado = false;
    rl.on('line', linha => { const r = esperando.shift(); if (r) r(linha); else linhas.push(linha); });
    rl.on('close', () => { fechado = true; while (esperando.length) esperando.shift()(null); });
    rl.on('SIGINT', () => cancelar());
    const lerLinha = () => (linhas.length ? Promise.resolve(linhas.shift())
        : fechado ? Promise.resolve(null) : new Promise(r => esperando.push(r)));
    function cancelar() {
        mudo = false;
        process.stdout.write('\nCancelado. Nada foi criado.\n');
        process.exit(130);
    }
    return {
        async perguntar(texto) {
            rl.setPrompt(texto);
            rl.prompt();
            const linha = await lerLinha();
            if (linha === null) cancelar();
            return linha;
        },
        async perguntarOculto(texto) {
            process.stdout.write(texto);
            rl.setPrompt('');
            mudo = true;
            const linha = await lerLinha();
            mudo = false;
            process.stdout.write('\n');
            if (linha === null) cancelar();
            return linha;
        },
        fechar: () => rl.close()
    };
}

// Pergunta até a resposta passar na conferência do campo.
async function perguntarCampo(terminal, campo, texto, oculto = false) {
    for (;;) {
        const resposta = oculto ? await terminal.perguntarOculto(texto) : await terminal.perguntar(texto);
        const r = CAMPOS[campo](resposta);
        if (!r.erro) return r.valor;
        console.log(`  ${r.erro}`);
    }
}

async function main() {
    let db;
    try {
        db = require('./config/banco');
    } catch (erro) {
        console.error(`Não foi possível ler a configuração do banco: ${erro.message}`);
        process.exit(1);
    }
    const bcrypt = require('bcrypt');
    const terminal = abrirTerminal();
    console.log('Criar conta no Portaria Inteligente (Ctrl+C cancela).');
    try {
        const dados = {};
        dados.nome = await perguntarCampo(terminal, 'nome', 'Nome completo: ');
        dados.email = await perguntarCampo(terminal, 'email', 'E-mail: ');
        dados.cpf = await perguntarCampo(terminal, 'cpf', 'CPF (11 números): ');
        dados.telefone = await perguntarCampo(terminal, 'telefone', 'Telefone com DDD: ');
        for (;;) {
            dados.senha = await perguntarCampo(terminal, 'senha', 'Senha (8 a 72 caracteres, com letras e números; não aparece ao digitar): ', true);
            const repetida = await terminal.perguntarOculto('Digite a senha de novo: ');
            if (repetida === dados.senha) break;
            console.log('  As senhas não são iguais. Digite de novo.');
        }
        dados.tipo_usuario = await perguntarCampo(terminal, 'tipo_usuario', `Tipo (${TIPOS.join(', ')}): `);
        terminal.fechar();

        const r = await criarConta(db, bcrypt, dados);
        if (!r.criado) {
            console.log(r.motivo);
        } else {
            console.log('Usuário criado com sucesso!');
            console.log(`   id_usuario: ${r.id}`);
            console.log(`   nome: ${dados.nome}`);
            console.log(`   e-mail: ${dados.email}`);
            console.log(`   tipo: ${dados.tipo_usuario}`);
            console.log('   A senha não é mostrada. No primeiro acesso, entre com ela: o sistema pede uma senha nova e o aceite dos termos.');
        }
        process.exitCode = r.criado ? 0 : 1;
    } catch (erro) {
        console.error('Erro ao criar usuário:', erro.message);
        process.exitCode = 1;
    } finally {
        terminal.fechar();
        await db.end().catch(() => {});
    }
}

if (require.main === module) main();

module.exports = { CAMPOS, TIPOS, criarConta };
