// chat-professores.js — chat entre professor e secretaria (professor.html e secretaria.html).
// Cada professor tem a sua conversa com a secretaria. Tempo real pela conexão de tempo-real.js
// ('chatprof:mensagem' e 'chatprof:lida'); sem ela, a tela consulta o servidor a cada 8 s.
// Todo texto é escapado antes de ir para a página.
(function () {
    const API = '/api/chat';
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const hora = v => v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const tempoRealOk = () => !!(window.PITempoReal && window.PITempoReal.conectado());
    const novoUuid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
        : 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

    let souSecretaria = false, TELA = 'tela-chat', meuLado = 'PROFESSOR';
    let atual = null;      // secretaria: { professor_id, nome }
    let conversas = [];    // secretaria: lista vinda do servidor
    let timer = null;

    async function chamar(caminho, opcoes = {}) {
        const r = await fetch(API + caminho, {
            ...opcoes,
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' }
        });
        const dados = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(dados.erro || 'Falha ao falar com o servidor.');
        return dados;
    }
    const telaAberta = () => { const t = $(TELA); return !!t && t.style.display !== 'none' && !document.hidden; };
    const irParaTela = () => { if (typeof window.mostrarTela === 'function') window.mostrarTela(TELA); };

    // Aviso de mensagem nova quando a conversa não está na tela.
    function avisar(titulo, texto, aoClicar) {
        if (window.PINotif) { window.PINotif.avisar({ titulo, texto, tag: 'pi-chatprof', aoClicar }); return; }
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
            try { new Notification(titulo, { body: texto, tag: 'pi-chatprof', icon: './img/logo_pi.png' }); } catch (_) { /* sem suporte */ }
        }
        const aviso = document.createElement('div');
        aviso.setAttribute('role', 'alert');
        aviso.className = 'chatprof-toast';
        aviso.innerHTML = `<strong>${esc(titulo)}</strong><span>${esc(String(texto || '').slice(0, 120))}</span>`;
        aviso.addEventListener('click', () => { aviso.remove(); aoClicar && aoClicar(); });
        document.body.appendChild(aviso);
        setTimeout(() => aviso.remove(), 10000);
    }

    function desenhar(mensagens) {
        const el = $('cpMensagens');
        if (!el) return;
        const noFim = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        el.innerHTML = mensagens.length ? mensagens.map(m => {
            const minha = m.de === meuLado;
            const quem = m.de === 'SECRETARIA' ? `Secretaria · ${esc(m.remetente)}` : esc(m.remetente);
            const check = minha ? ` <i class="fas ${m.lida ? 'fa-check-double' : 'fa-check'}" title="${m.lida ? 'Lida' : 'Enviada'}"></i>` : '';
            return `<div class="chat-msg ${minha ? 'minha' : 'outro'}">${minha ? '' : `<span class="chat-quem">${quem}</span>`}${esc(m.texto)}<small>${hora(m.criado_em)}${check}</small></div>`;
        }).join('') : `<p class="chat-vazio">Nenhuma mensagem ainda. ${souSecretaria ? 'Escreva abaixo para falar com este professor.' : 'Escreva abaixo para falar com a secretaria.'}</p>`;
        if (noFim || !el.dataset.ok) el.scrollTop = el.scrollHeight;
        el.dataset.ok = '1';
    }

    function definirContador(n) {
        const el = $('contadorChatProf');
        if (el) { el.textContent = n; el.style.display = n ? 'inline-block' : 'none'; }
        if (window.PINotif) window.PINotif.definir('chatprof', n);
    }
    async function atualizarContador() {
        if (!localStorage.getItem('token')) return;
        try { const { naoLidas } = await chamar('/professores/nao-lidas'); definirContador(naoLidas); } catch (_) { /* silencioso */ }
    }

    // ------------------------------------------------------------ professor
    async function carregarProfessor() {
        try {
            const { mensagens } = await chamar('/professor/minha');
            desenhar(mensagens || []);
            $('cpErro').textContent = '';
            atualizarContador();
        } catch (err) { $('cpErro').textContent = err.message; }
    }

    // ------------------------------------------------------------ secretaria
    function desenharLista() {
        const lista = $('cpLista');
        if (!lista) return;
        const termo = ($('cpBusca')?.value || '').trim().toLowerCase();
        const filtradas = conversas.filter(c => !termo || String(c.nome).toLowerCase().includes(termo) || String(c.turmas || '').toLowerCase().includes(termo));
        lista.innerHTML = filtradas.length ? filtradas.map(c => `
            <button type="button" data-id="${c.professor_id}" data-nome="${esc(c.nome)}" class="${atual && atual.professor_id === c.professor_id ? 'ativa' : ''}">
                <span class="chat-nome"><span>${esc(c.nome)}</span>${c.nao_lidas ? `<span class="notificacao-contador">${c.nao_lidas}</span>` : ''}</span>
                ${c.turmas ? `<small>Turma(s): ${esc(c.turmas)}</small>` : '<small>Sem turma vinculada</small>'}
                <small>${c.ultima_texto ? `${c.ultima_de === 'SECRETARIA' ? 'Você: ' : ''}${esc(c.ultima_texto)}` : 'Nenhuma mensagem ainda'}</small>
            </button>`).join('') : `<p class="chat-vazio" style="padding:14px">${conversas.length ? 'Nenhum professor encontrado.' : 'Nenhum professor cadastrado. Cadastre em "Professores e Turmas".'}</p>`;
        lista.querySelectorAll('button').forEach(b => b.addEventListener('click', () =>
            abrirConversa({ professor_id: Number(b.dataset.id), nome: b.dataset.nome })));
    }
    async function carregarLista() {
        try { conversas = await chamar('/professores'); desenharLista(); }
        catch (err) { const l = $('cpLista'); if (l) l.innerHTML = `<p class="chat-erro">${esc(err.message)}</p>`; }
        atualizarContador();
    }
    async function carregarConversaAtual() {
        if (!atual) return;
        try { const { mensagens } = await chamar(`/professores/${atual.professor_id}`); desenhar(mensagens || []); }
        catch (err) { $('cpErro').textContent = err.message; }
    }
    async function abrirConversa(conv) {
        atual = conv;
        $('cpMensagens').dataset.ok = '';
        $('cpTitulo').textContent = conv.nome;
        $('cpForm').style.display = 'flex';
        $('cpErro').textContent = '';
        await carregarConversaAtual();
        carregarLista();
    }

    // ------------------------------------------------------------ envio
    function ligarFormulario() {
        const form = $('cpForm');
        if (!form || form.dataset.ligado) return;
        form.dataset.ligado = '1';
        const area = $('cpTexto'), botao = form.querySelector('button[type=submit]');
        let ultima = { texto: null, uuid: null }; // mesma mensagem reenviada = mesmo identificador (sem duplicar)
        area.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
        form.addEventListener('submit', async e => {
            e.preventDefault();
            const texto = area.value.trim();
            if (!texto) return;
            if (souSecretaria && !atual) { $('cpErro').textContent = 'Escolha um professor na lista.'; return; }
            if (ultima.texto !== texto) ultima = { texto, uuid: novoUuid() };
            botao.disabled = true; $('cpErro').textContent = '';
            try {
                const caminho = souSecretaria ? `/professores/${atual.professor_id}` : '/professor/minha';
                await chamar(caminho, { method: 'POST', body: JSON.stringify({ texto, client_uuid: ultima.uuid }) });
                area.value = ''; ultima = { texto: null, uuid: null };
                if (souSecretaria) { await carregarConversaAtual(); carregarLista(); } else await carregarProfessor();
            } catch (err) { $('cpErro').textContent = err.message; }
            finally { botao.disabled = false; area.focus(); }
        });
        if (souSecretaria && $('cpBusca')) $('cpBusca').addEventListener('input', desenharLista);
    }

    function recarregarTela() { if (souSecretaria) { carregarLista(); carregarConversaAtual(); } else carregarProfessor(); }

    function abrir() {
        ligarFormulario();
        if (window.PINotif) window.PINotif.pedirPermissao();
        else if ('Notification' in window && Notification.permission === 'default') { try { Notification.requestPermission(); } catch (_) { /* ignora */ } }
        recarregarTela();
        clearInterval(timer);
        let tique = 0;
        timer = setInterval(() => { if (!document.hidden && (!tempoRealOk() || ++tique % 8 === 0)) recarregarTela(); }, 8000);
    }

    // ------------------------------------------------------------ tempo real
    function aoChegar(dados) {
        const m = dados && dados.mensagem;
        if (!m) return;
        const deles = m.de !== meuLado;
        if (telaAberta()) {
            if (souSecretaria) {
                carregarLista();
                if (atual && atual.professor_id === m.professor_id) carregarConversaAtual();
                else if (deles) avisar(`Professor(a) ${m.remetente}`, m.texto, () => abrirConversa({ professor_id: m.professor_id, nome: m.remetente }));
            } else carregarProfessor();
        } else if (deles) {
            const titulo = souSecretaria ? `Professor(a) ${m.remetente}` : 'Nova mensagem da secretaria';
            avisar(titulo, m.texto, () => { irParaTela(); if (souSecretaria) abrirConversa({ professor_id: m.professor_id, nome: m.remetente }); });
        }
        atualizarContador();
    }

    window.PIChatProf = {
        aoMudarTela(id) { if (id === TELA) abrir(); else clearInterval(timer); },
        atualizarContador
    };

    document.addEventListener('DOMContentLoaded', () => {
        souSecretaria = !!$('tela-chat-professores');
        TELA = souSecretaria ? 'tela-chat-professores' : 'tela-chat';
        meuLado = souSecretaria ? 'SECRETARIA' : 'PROFESSOR';
        if (!$(TELA)) return;
        if (window.PINotif) {
            window.PINotif.fonte('chatprof', {
                rotulo: souSecretaria ? 'Mensagens dos professores' : 'Mensagens da secretaria',
                icone: 'fa-chalkboard-user', tela: TELA, pagina: souSecretaria ? 'secretaria.html' : 'professor.html'
            });
        }
        atualizarContador();
        if (window.PITempoReal) {
            PITempoReal.on('chatprof:mensagem', aoChegar);
            PITempoReal.on('chatprof:lida', () => { atualizarContador(); if (telaAberta()) recarregarTela(); });
            PITempoReal.on('reconectado', () => { atualizarContador(); if (telaAberta()) recarregarTela(); });
        }
        let tique = 0;
        setInterval(() => { if (!document.hidden && (!tempoRealOk() || ++tique % 6 === 0)) atualizarContador(); }, 20000);
        document.addEventListener('visibilitychange', () => { if (!document.hidden && telaAberta()) recarregarTela(); });
    });
})();
