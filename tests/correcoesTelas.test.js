// Correções da auditoria de 06/12/2026 nas telas, textos e arquivos públicos (conferência estática).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const existe = f => fs.existsSync(path.join(raiz, f));
const paginas = () => fs.readdirSync(path.join(raiz, 'public')).filter(n => n.endsWith('.html'));
// Trecho de uma função do arquivo (do "function nome" até a próxima função de topo).
const funcao = (codigo, nome) => {
    const ini = codigo.indexOf(`function ${nome}(`);
    assert.ok(ini >= 0, `função ${nome} não encontrada`);
    const fim = codigo.slice(ini + 10).search(/\n(async )?function |\ndocument\.addEventListener/);
    return fim < 0 ? codigo.slice(ini) : codigo.slice(ini, ini + 10 + fim);
};
// Versão (?v=) com que cada página carrega um arquivo.
const versoes = arquivo => paginas().map(p => [p, (ler(`public/${p}`).match(new RegExp(`${arquivo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?v=([\\w.-]+)`)) || [])[1]]).filter(([, v]) => v !== undefined);

test('E2: a tela do responsável avisa quando não há aluno ativo', () => {
    assert.match(ler('public/js/general/home.js'), /Nenhum aluno ativo vinculado à sua conta/);
});

test('E3: sem o aceite dos termos, a tela volta ao login (que pede o aceite) e a versão do sessao.js subiu', () => {
    const js = ler('public/js/general/sessao.js');
    const trecho = js.slice(js.indexOf('corpo.aceitarTermos'));
    assert.match(trecho, /localStorage\.removeItem\('token'\)/);
    assert.match(trecho, /window\.location\.href = 'login\.html'/);
    assert.match(ler('public/js/general/index.js'), /if \(data\.aceitarTermos && !data\.trocarSenha\) await pedirAceiteTermos/);
    const lista = versoes('js/general/sessao.js');
    assert.equal(lista.length, 7);
    for (const [pagina, v] of lista) assert.equal(v, '261206', pagina);
});

test('E5: a senha atual vai junto quando preenchida (confirma a troca de e-mail)', () => {
    for (const arquivo of ['public/js/general/home.js', 'public/js/general/conta.js']) {
        const js = ler(arquivo);
        assert.match(js, /if \(!corpo\.novaSenha\) delete corpo\.novaSenha;/, arquivo);
        assert.match(js, /if \(!corpo\.senhaAtual\) delete corpo\.senhaAtual;/, arquivo);
        assert.doesNotMatch(js, /if \(!corpo\.novaSenha\) \{\s*delete corpo\.novaSenha;\s*delete corpo\.senhaAtual;/, arquivo);
    }
    assert.deepEqual(versoes('js/general/home.js'), [['home.html', '261206']]);
    assert.deepEqual(versoes('js/general/conta.js'), [['conta.html', '261206']]);
});

test('E7/D3: na portaria, saída de dia anterior aparece à parte ("Aberto desde dd/mm") e fora da contagem de agora', () => {
    const js = ler('public/js/general/portaria.js');
    const emSaida = funcao(js, 'carregarEmSaida');
    assert.match(emSaida, /Aberto desde \$\{desde\}/);
    assert.match(emSaida, /const atuais = dados\.filter\(deHoje\)/);
    assert.match(emSaida, /elemQtdFora\.textContent = atuais\.length/);
    assert.match(emSaida, /registrarRetorno\(\$\{pedido\.pedidos_saida_id\}\)/, 'continua dando para registrar o retorno');
    const html = ler('public/portaria.html');
    assert.match(html, /id="box-abertas-antigas" style="display: none;"/);
    assert.match(html, /id="qtd-abertas-antigas"/);
    // Relatório da secretaria: as antigas aparecem só quando existem, fora de "fora da escola".
    assert.match(ler('public/js/general/relatorio.js'), /\$\('agAntigos'\)\.style\.display = a\.abertosAntigos > 0/);
    assert.match(ler('public/secretaria.html'), /id="agAntigos" style="display: none;/);
    assert.deepEqual(versoes('js/general/relatorio.js'), [['secretaria.html', '2']]);
    assert.deepEqual(versoes('js/general/portaria.js'), [['portaria.html', '14']]);
});

test('E8: o histórico da portaria carrega só ao abrir a aba (ou trocar o período), com data e limite', () => {
    const js = ler('public/js/general/portaria.js');
    for (const nome of ['liberarSaida', 'registrarRetorno']) assert.doesNotMatch(funcao(js, nome), /carregarHistoricoPortaria\(\)/, nome);
    const inicio = js.slice(js.indexOf("document.addEventListener('DOMContentLoaded'"));
    assert.doesNotMatch(inicio.replace("addEventListener('change', carregarHistoricoPortaria)", ''), /carregarHistoricoPortaria/);
    assert.match(funcao(js, 'mostrarTela'), /idTela === 'tela-historico'\) \{\s*carregarHistoricoPortaria\(\)/);
    assert.match(funcao(js, 'carregarHistoricoPortaria'), /status=CONCLUIDA&\$\{filtroDoPeriodo\(periodo\)\}&limite=\$\{LIMITE_HISTORICO\}/);
    assert.match(ler('public/portaria.html'), /<option value="hoje" selected>Hoje<\/option>/);
});

test('E17/D2: almoço sem horário de retorno (continua opcional) aparece "Sem retorno previsto", nunca "No horário"', () => {
    const js = ler('public/js/general/portaria.js');
    assert.match(funcao(js, 'renderizarHistoricoPortaria'), /pedido\.tipo === 'CASA' \|\| !pedido\.hora_prevista_retorno \? 'Sem retorno previsto'/);
    assert.match(funcao(js, 'carregarEmSaida'), /pedido\.hora_prevista_retorno \? formatarHorario\(pedido\.hora_prevista_retorno\) : 'Sem retorno previsto'/);
});

// Os nomes (instituição e docentes) não são escritos aqui: tests/apoio/nomesProibidos.js guarda só o hash deles.
test('E9: textos sem a instituição de ensino nem docentes reais; e-mails com alt="Portaria Inteligente"', () => {
    const { encontrar, DOCENTES } = require('./apoio/nomesProibidos');
    for (const arquivo of ['README.md', 'package.json', 'utils/emailTemplate.js', 'GUIA_IMPLEMENTACAO_PROFESSORES.md']) {
        const texto = ler(arquivo);
        assert.deepEqual(encontrar(texto, ['instituicao', ...DOCENTES]), [], arquivo);
        assert.doesNotMatch(texto, /fins educacionais|alunos do curso/i, arquivo);
    }
    const tpl = ler('utils/emailTemplate.js');
    assert.match(tpl, /alt="Portaria Inteligente"/);
    assert.deepEqual([...tpl.matchAll(/alt="([^"]*)"/g)].map(m => m[1]).filter(a => a !== 'Portaria Inteligente'), [], 'nenhum outro alt nos e-mails');
    // As duas imagens com o logo da instituição foram apagadas (nenhum arquivo de imagem com o nome dela).
    assert.deepEqual(fs.readdirSync(path.join(raiz, 'public/img'), { recursive: true }).filter(n => encontrar(n, ['instituicao']).length), []);
    JSON.parse(ler('package.json'));
});
