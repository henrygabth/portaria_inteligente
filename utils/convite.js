// utils/convite.js
// E-mail de convite da equipe (secretaria, portaria e professor) com a senha temporária.
// Usado em "Novo login da equipe", "Reenviar convite" e no cadastro de "Professores e Turmas".
// Os módulos de e-mail são lidos na hora do envio (assim os testes podem simular o envio).
const { escaparHtml } = require('./seguranca');
const ROTULO_PERFIL = { SECRETARIA: 'Secretaria', PORTARIA: 'Portaria', PORTEIRO: 'Portaria', PROFESSOR: 'Professor(a)' };
// E-mail de convite com a senha temporária. Devolve true se o envio funcionou.
async function enviarConvite({ nome, email, tipo, senha, quem, reenvio }) {
    const base = (process.env.BASE_URL || '').replace(/\/+$/, '');
    try {
        await require('./email').enviarEmail({
            to: email,
            subject: reenvio ? 'Nova senha temporária - Portaria Inteligente' : 'Seu acesso ao Portaria Inteligente foi criado',
            text: `Olá ${nome}. ${reenvio ? 'Foi gerada uma nova senha temporária para o seu acesso' : `Foi criado um acesso para você (${ROTULO_PERFIL[tipo] || tipo})`}. E-mail: ${email} | Senha temporária: ${senha}${base ? ` | Entre em: ${base}` : ''}. No primeiro acesso você vai criar a sua própria senha.`,
            html: require('./emailTemplate').montarEmailHtml({
                titulo: reenvio ? 'Nova senha temporária' : 'Seu acesso foi criado',
                saudacao: `Olá, <strong>${escaparHtml(nome)}</strong>.`,
                paragrafos: [reenvio
                    ? 'Foi gerada uma nova senha temporária para você entrar no Portaria Inteligente. A senha anterior não vale mais.'
                    : `${escaparHtml(quem || 'A escola')} criou o seu acesso ao Portaria Inteligente com o perfil <strong>${escaparHtml(ROTULO_PERFIL[tipo] || tipo)}</strong>.`],
                destaque: `
                    <p style="margin: 0 0 6px 0; color: #2d3748; font-size: 13px;"><strong>E-mail de acesso:</strong> ${escaparHtml(email)}</p>
                    <p style="margin: 0; color: #2d3748; font-size: 13px;"><strong>Senha temporária:</strong> <span style="font-family: monospace; font-weight: bold; background-color: #e2e8f0; padding: 2px 6px; border-radius: 3px;">${escaparHtml(senha)}</span></p>
                    ${base ? `<p style="margin: 10px 0 0 0; font-size: 13px;"><a href="${escaparHtml(base)}" style="color: #0052cc; font-weight: bold;">Abrir o Portaria Inteligente</a></p>` : ''}`,
                rodape: 'No primeiro acesso você vai receber um código de 6 números neste e-mail, criar a sua própria senha e aceitar a política de privacidade. Se não esperava este e-mail, ignore-o.'
            }),
            tag: 'convite-equipe', tentativas: 2
        });
        return true;
    } catch (err) {
        console.error('[equipe] Falha ao enviar convite:', err.message);
        return false;
    }
}

module.exports = { enviarConvite };
