// Avisos no celular: permitir no convite do login (ou em outro aviso) precisa deixar o aparelho
// inscrito, para o perfil mostrar "Ligados" e não pedir de novo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const js = f => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'general', f), 'utf8');

test('permissão já concedida sem inscrição é completada sozinha, menos se a pessoa desligou no perfil', () => {
    const s = js('push-cliente.js');
    assert.match(s, /Notification\.permission === 'granted' && !desligadoPeloUsuario\(\)/);
    assert.match(s, /async function desativar\(\) \{\s*marcarDesligado\(true\)/);
    assert.match(s, /marcarDesligado\(false\)/, 'ativar de novo limpa a marca de desligado');
});

test('uma ativação por vez e o perfil espera a sincronização antes de mostrar o estado', () => {
    const s = js('push-cliente.js');
    assert.match(s, /if \(!emAndamento\) emAndamento = ativarAgora\(\)/);
    assert.match(s, /estadoAtual/);
    assert.match(js('privacidade.js'), /PIPush\.estadoAtual \|\| PIPush\.estado/);
});

test('o pedido de permissão das outras telas também inscreve o aparelho', () => {
    assert.match(js('notificacoes.js'), /PIPush\.ativar\(\)/);
});

test('convite que falhou não some para sempre', () => {
    const s = js('push-cliente.js');
    const sucesso = s.indexOf("'<strong>Pronto!</strong>"), marca = s.indexOf("localStorage.setItem('pi-push-convite', '1'); } catch (_) {}\n            } catch (err)");
    assert(sucesso > 0 && marca > sucesso, 'o convite só é marcado como visto depois de ativar com sucesso');
});
