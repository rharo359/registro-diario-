/* Extrato do mês, Notificações e conferências com o extrato do banco (pedido do usuário em 23/12/2026).
 *
 * O usuário sobe o extrato do banco todo dia (aba Extrato). O painel guarda só as linhas novas, por mês, em app_state
 * "extrato:AAAA-MM" ({ linhas: [[data, histórico, documento, valor, saldo, ordem]] }) e, com ele:
 *  - monta o Extrato Completo do mês (Excel no formato do usuário, com classificação automática);
 *  - acha as saídas do banco que não estão no Controle Celular (aba Saídas);
 *  - PIX recebidos que não batem com os Lançamentos Manuais e os lançados que não caíram (aba Lançamentos Manuais);
 *  - depósitos sem loja (aba Fluxo de Caixa), recebimentos DIMO/Parcelex fora do painel (aba Painel Financeiro);
 *  - comissões da Claro (aba Extrato).
 * Regra de datas: o banco lança fim de semana e feriado no próximo dia útil; no Controle Celular vale a data do pagamento.
 * As contas (núcleo, sem tela) também rodam no node, para o robô da manhã: module.exports no fim.
 * Nenhum nome, valor ou dado real fica neste arquivo (o repositório é público): tudo vem do banco de dados do painel. */
(function (raiz) {
'use strict';

// ===================== NÚCLEO (sem tela) =====================
const FERIADOS = new Set(['2026-01-01', '2026-04-03', '2026-04-21', '2026-05-01', '2026-06-04', '2026-09-07', '2026-10-12', '2026-11-02',
    '2026-11-15', '2026-11-20', '2026-12-25', '2027-01-01', '2027-03-26', '2027-04-21', '2027-05-01', '2027-05-27', '2027-09-07',
    '2027-10-12', '2027-11-02', '2027-11-15', '2027-11-20', '2027-12-25']);
// CNPJs que aparecem no histórico do banco (não são dados pessoais: são as empresas parceiras)
const CNPJ = { fiserv: '58092747000105', dimo: '54403563000150', parcelex: '14054623000151', claro: ['66970229000167', '40432544000147'] };
const cent = v => Math.round((+v || 0) * 100) / 100;
const dia = ymd => new Date(ymd + 'T12:00:00Z');
const ymdDe_ = d => d.toISOString().slice(0, 10);
function maisDias(ymd, n) { const d = dia(ymd); d.setUTCDate(d.getUTCDate() + n); return ymdDe_(d); }
function util(ymd) { const w = dia(ymd).getUTCDay(); return w > 0 && w < 6 && !FERIADOS.has(ymd); }
function proxUtil(ymd) { let d = ymd; for (let i = 0; i < 10 && !util(d); i++) d = maisDias(d, 1); return d; }
function semAcento(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(); }
function chaveAprender(h) { return semAcento(h).replace(/\d{3,}/g, '#').replace(/\s+/g, ' ').trim(); }
function numero(v) {
    if (typeof v === 'number') return v;
    let s = String(v || '').replace(/R\$|\s/g, ''); if (!s) return 0;
    const neg = /^-|-$|\(.*\)|D$/i.test(s); s = s.replace(/[-()DC]/gi, '');
    s = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    const n = parseFloat(s); return Number.isFinite(n) ? (neg ? -n : n) : 0;
}
function dataDe(v) {
    if (v instanceof Date && !isNaN(v)) return ymdDe_(new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), 12)));
    if (typeof v === 'number' && v > 20000 && v < 80000) return ymdDe_(new Date(Math.round((v - 25569) * 86400000) + 43200000));
    const s = String(v || '').trim(); let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}
const dmy = ymd => ymd ? ymd.slice(8, 10) + '/' + ymd.slice(5, 7) + '/' + ymd.slice(0, 4) : '';
const chaveLinha = l => [l.d, String(l.h).replace(/\s+/g, ' '), l.doc, cent(l.v).toFixed(2), l.s === null || l.s === undefined ? '' : cent(l.s).toFixed(2)].join('|');
// Sem o saldo: o banco recalcula o saldo de um mesmo lançamento de um arquivo para outro (ex.: rendimento lançado em outra ordem)
const chaveSemSaldo = l => [l.d, String(l.h).replace(/\s+/g, ' '), l.doc, cent(l.v).toFixed(2)].join('|');
const linhaDe = a => ({ d: a[0], h: a[1], doc: a[2] || '', v: +a[3] || 0, s: a[4] === null || a[4] === '' || a[4] === undefined ? null : +a[4], o: +a[5] || 0, r: a[6] || '' });
const linhaPara = l => [l.d, l.h, l.doc, cent(l.v), l.s === null ? null : cent(l.s), l.o, l.r || ''];

/** Linhas de uma planilha de extrato (linhas cruas, como o SheetJS ou o openpyxl devolvem). Aceita o extrato do banco
 *  (Data, Histórico, Documento, Valor, Saldo) e o Extrato Completo do usuário (DATA, HISTÓRICO DO BANCO, VALOR). */
function lerPlanilha(rows) {
    const t = c => semAcento(c).trim();
    const hi = rows.findIndex(r => r.some(c => t(c) === 'DATA') && r.some(c => t(c).startsWith('HISTORICO')));
    if (hi < 0) throw new Error('não achei o cabeçalho do extrato (Data, Histórico, Valor)');
    const h = rows[hi].map(t), acha = f => h.findIndex(f);
    const iD = acha(x => x === 'DATA'), iH = acha(x => x.startsWith('HISTORICO')), iDoc = acha(x => x.startsWith('DOC')),
        iV = acha(x => x.startsWith('VALOR')), iS = acha(x => x.startsWith('SALDO'));
    if (iV < 0) throw new Error('o extrato não tem a coluna Valor');
    const linhas = [];
    rows.slice(hi + 1).forEach((r, i) => {
        const d = dataDe(r[iD]), hist = String(r[iH] || '').trim();   // como o banco manda (a conciliação usa o texto original)
        if (!d || !hist || /^SALDO (ANTERIOR|DO DIA|FINAL)/.test(semAcento(hist))) return;
        const v = cent(numero(r[iV])); if (!v) return;
        linhas.push({ d, h: hist, doc: iDoc >= 0 ? String(r[iDoc] ?? '').trim() : '', v, s: iS >= 0 && String(r[iS] ?? '').trim() !== '' ? cent(numero(r[iS])) : null, o: i });
    });
    return linhas;
}

/** Junta um arquivo de extrato às linhas guardadas, pegando SÓ o que é novo (pedido do usuário em 23/12/2026: o extrato
 *  do banco sempre vem com vários dias, e o que já foi guardado não é puxado de novo).
 *  - Dia que ainda não está guardado: entra inteiro.
 *  - Dia já guardado e fechado (o extrato que o trouxe ia além dele): não muda.
 *  - Dia já guardado que era o último do seu extrato (pode ter vindo pela metade, como o dia de hoje): se o arquivo novo
 *    tem tudo o que já estava e mais, o dia fica como no arquivo novo (mesma ordem e saldo do banco); senão entram só os
 *    lançamentos que faltam, reconhecidos por data, histórico, documento e valor (o saldo não conta, porque o banco
 *    recalcula o saldo a cada exportação), contando quantas vezes cada um aparece no dia.
 *  - Mesmos lançamentos com saldo diferente: fica a versão cujo saldo fecha (o banco às vezes exporta um saldo errado).
 *  Cada linha guarda em "r" até que dia ia o extrato de onde veio. */
function quebrasNoDia(l) {
    const c = l.filter(x => x.s !== null).slice().sort((a, b) => b.o - a.o); let q = 0;
    for (let i = 1; i < c.length; i++) if (Math.abs(cent(c[i - 1].s + c[i].v) - c[i].s) > 0.009) q++;
    return q;
}
function mesclar(guardadas, novas, refArquivo) {
    const porDia = l => l.reduce((m, x) => ((m[x.d] = m[x.d] || []).push(x), m), {});
    const ref = refArquivo || novas.reduce((m, x) => x.d > m ? x.d : m, '');
    const G = porDia(guardadas), N = porDia(novas); let add = 0; const diasNovos = [];
    const conta = l => l.reduce((m, x) => { const k = chaveSemSaldo(x); m[k] = (m[k] || 0) + 1; return m; }, {});
    Object.keys(N).forEach(d => {
        const g = G[d] || [], n = N[d].slice().sort((a, b) => a.o - b.o);
        if (!g.length) { G[d] = n.map((x, i) => ({ ...x, o: i, r: ref })); add += n.length; diasNovos.push(d); return; }
        const sobra = conta(g), cn = conta(n), mesmos = Object.keys(sobra).length === Object.keys(cn).length && Object.keys(sobra).every(k => cn[k] === sobra[k]);
        // mesmos lançamentos com outro saldo: fica o saldo que fecha; empatando, o do extrato mais novo (nenhum lançamento entra de novo)
        if (mesmos) { const qn = quebrasNoDia(n), qg = quebrasNoDia(g); if (qn < qg || (qn === qg && ref > (g[0].r || ''))) G[d] = n.map((x, i) => ({ ...x, o: i, r: ref > (g[0].r || '') ? ref : g[0].r })); return; }
        const fechado = g.some(x => (x.r || '') > d); if (fechado) return;
        if (Object.keys(sobra).every(k => (cn[k] || 0) >= sobra[k])) {
            // o arquivo novo tem tudo o que estava guardado e mais: fica a versão dele do dia, na ordem e com o saldo dele
            add += n.length - g.length; if (n.length > g.length) G[d] = n.map((x, i) => ({ ...x, o: i, r: ref })); return;
        }
        const extra = n.filter(x => { const k = chaveSemSaldo(x); if (sobra[k] > 0) { sobra[k]--; return false; } return true; });
        if (!extra.length) return;
        add += extra.length;   // os que faltavam são os mais recentes do dia: vêm antes na ordem do banco
        G[d] = extra.map((x, i) => ({ ...x, o: i - extra.length, r: ref })).concat(g.map(x => ({ ...x, r: ref > (x.r || '') ? ref : x.r })));
    });
    const linhas = Object.keys(G).sort().reverse().flatMap(d => G[d].slice().sort((a, b) => a.o - b.o).map((x, i) => ({ ...x, o: i })));
    return { linhas, add, trocados: 0, diasNovos };
}
/** Do mais antigo para o mais novo (o banco lista o mais novo primeiro). */
const cronologico = linhas => linhas.slice().sort((a, b) => a.d.localeCompare(b.d) || b.o - a.o);
/** Onde o saldo não fecha (saldo anterior + valor ≠ saldo): sinal de que falta algum dia ou lançamento. */
function quebrasDeSaldo(linhas) {
    const c = cronologico(linhas).filter(l => l.s !== null), q = [];
    for (let i = 1; i < c.length; i++) if (Math.abs(cent(c[i - 1].s + c[i].v) - c[i].s) > 0.009) q.push({ de: c[i - 1], ate: c[i], falta: cent(c[i].s - c[i].v - c[i - 1].s) });
    return q;
}
function tipo(l) {
    const h = semAcento(l.h), tem = c => h.replace(/\D/g, ' ').split(' ').includes(c) || h.includes(c);
    if (l.v < 0) return 'saida';
    if (/FISERV/.test(h) && /ANTECIPACAO|CARTAO DE (DEBITO|CREDITO)|CREDENCIADORA/.test(h)) return 'maquininha';
    if (tem(CNPJ.fiserv)) return l.inv ? 'investimento' : 'pix_fiserv';
    if (tem(CNPJ.dimo)) return 'dimo';
    if (tem(CNPJ.parcelex)) return 'parcelex';
    if (CNPJ.claro.some(tem)) return 'claro';
    if (/DEP(OSITO)? (EM )?DINHEIRO|DEP DINHEIRO|DEPOSITO/.test(h)) return 'deposito';
    if (/RENDIMENTO/.test(h)) return 'rendimento';
    if (/DEVOLVIDO|ESTORNO/.test(h)) return 'estorno';
    if (/PIX RECEBIDO|TED RECEBID|TRANSF/.test(h)) return 'pix';
    return 'entrada';
}
/** Dinheiro que volta da conta de investimento (regra do usuário, 30/12/2026): chega com o mesmo CNPJ dos PIX da maquininha,
 *  mas não é venda. O banco lança primeiro o PIX da maquininha e depois o débito e o crédito; o que tem esse CNPJ, vem depois
 *  do último cartão do dia (ou em dia sem cartão) e é milhar exato é retorno de investimento: o usuário só manda e resgata valor
 *  redondo. Valor quebrado é venda da maquininha, mesmo fora da ordem (resposta do usuário, 30/12/2026).
 *  Marca l.inv (não é gravado). Na ordem do extrato, 0 é o lançamento mais novo do dia. */
function marcarInvestimento(linhas) {
    const ultimo = {};
    linhas.forEach(l => { if (l.v > 0 && tipo(l) === 'maquininha') ultimo[l.d] = Math.min(l.d in ultimo ? ultimo[l.d] : Infinity, l.o); });
    linhas.forEach(l => {
        if (!(l.v > 0) || !['pix_fiserv', 'investimento'].includes(tipo(l))) return;
        l.inv = Math.round(l.v * 100) % 100000 === 0 && (!(l.d in ultimo) || l.o < ultimo[l.d]);
    });
    return linhas;
}
const NOME_TIPO = { maquininha: 'Cartão (maquininha Fiserv)', pix_fiserv: 'PIX pela maquininha', dimo: 'Financeira DIMO', parcelex: 'Financeira Parcelex',
    claro: 'Comissões Claro', deposito: 'Depósitos de caixa (dinheiro)', rendimento: 'Rendimento da aplicação', estorno: 'Estornos e devoluções',
    pix: 'PIX e transferências recebidas', investimento: 'Retorno de investimento (não é venda)', entrada: 'Outras entradas' };
/** Entrou × saiu do período: entradas por origem, saídas pela categoria mãe do Extrato Completo. Cada grupo leva os lançamentos dele. */
function gruposDinheiro(comp) {
    const ent = new Map(), sai = new Map();
    comp.forEach(x => {
        const entrou = x.l.v > 0, lado = entrou ? ent : sai, nome = entrou ? NOME_TIPO[tipo(x.l)] || 'Outras entradas' : x.mae || x.cat || SEM_CLASSE;
        const g = lado.get(nome) || { nome, v: 0, itens: [] };
        g.v = cent(g.v + Math.abs(x.l.v)); g.itens.push(x); lado.set(nome, g);
    });
    const ord = m => [...m.values()].sort((a, b) => b.v - a.v);
    return { ent: ord(ent), sai: ord(sai) };
}
const SEM_CLASSE = 'Sem classificação';
function entrouSaiu(comp) { const g = gruposDinheiro(comp), par = l => l.map(x => [x.nome, x.v]); return { ent: par(g.ent), sai: par(g.sai) }; }
const faixaVenda = v => v < 75 ? 'VENDA DE CHIP' : v < 399 ? 'VENDA DE ACESSÓRIO' : 'VENDA DE CELULAR';

/** Saídas do banco × saídas pagas no Controle Celular (conta do banco, pelo dia do pagamento) e saídas do painel ainda não lançadas.
 *  Primeiro valor igual no mesmo dia (antes, quem tem o mesmo nome); depois uma linha do banco que paga várias contas juntas (soma). */
function conferirSaidas(linhas, contas, painel, marcas) {
    const cand = [];
    (contas || []).forEach((c, i) => {
        if (!c.pago || !(+c.vpago > 0) || !/SANTANDER/i.test(c.conta || '')) return;
        cand.push({ id: 's' + i, dias: [c.pago, proxUtil(c.pago)], v: cent(c.vpago), c, fonte: 'sistema' });
    });
    (painel || []).forEach(s => {
        const pg = s.paga ? (s.pagoDia || s.data) : ''; if (!pg || !/SANTANDER/i.test(s.conta || '')) return;
        cand.push({ id: 'p' + s.id, dias: [pg, proxUtil(pg)], v: cent(s.valorPago || s.valorVenc || s.valor), c: { hist: s.historico, cat: s.categoria, local: s.ratear ? '' : s.local, rat: s.ratear ? 1 : 0, pago: pg }, fonte: 'painel' });
    });
    const usado = new Set(), achadas = [], faltam = [];
    const resto = linhas.filter(l => { const m = marcas && marcas[chaveLinha(l)]; return l.v < 0 && !(m && m.acao === 'ignorar'); });
    // Primeiro quem tem o mesmo nome (30/12/2026): só pelo valor, um PIX de R$ 400 pegava 1 das 9 contas da contabilidade e o PIX dela ficava "sem classificação".
    const comNome = (l, x) => x.dias.includes(l.d) && !usado.has(x.id) && nomeConfere(l, x.c);
    resto.splice(0).forEach(l => {
        const v = cent(-l.v), c = cand.find(x => x.v === v && comNome(l, x));
        if (c) { usado.add(c.id); achadas.push({ l, contas: [c] }); } else resto.push(l);
    });
    resto.splice(0).forEach(l => {   // um pagamento só para várias contas do mesmo nome
        const cs = cand.filter(x => comNome(l, x));
        if (cs.length > 1 && cent(cs.reduce((t, x) => t + x.v, 0)) === cent(-l.v)) { cs.forEach(x => usado.add(x.id)); achadas.push({ l, contas: cs }); } else resto.push(l);
    });
    resto.splice(0).forEach(l => {
        const v = cent(-l.v), c = cand.find(x => !usado.has(x.id) && x.v === v && x.dias.includes(l.d));
        if (c) { usado.add(c.id); achadas.push({ l, contas: [c] }); } else resto.push(l);
    });
    // 2ª volta: mesmo valor com a data do pagamento até 3 dias antes ou 2 depois do banco (lançado com a data do dia em que mandou pagar)
    const perto = (x, l) => { const d = (dia(l.d) - dia(x.c.pago)) / 864e5; return d >= -2 && d <= 3 ? Math.abs(d) : null; };
    const r2 = []; resto.splice(0).forEach(l => {
        const v = cent(-l.v), c = cand.filter(x => !usado.has(x.id) && x.v === v && perto(x, l) !== null).sort((a, b) => perto(a, l) - perto(b, l))[0];
        if (c) { usado.add(c.id); achadas.push({ l, contas: [c], aviso: 'data diferente: no sistema ' + c.c.pago }); } else r2.push(l);
    });
    resto.push(...r2);
    resto.splice(0).forEach(l => {
        const v = Math.round(-l.v * 100), pool = cand.filter(x => !usado.has(x.id) && x.dias.includes(l.d)).slice(0, 40);
        const comb = somaExata(pool.map(x => Math.round(x.v * 100)), v);
        if (comb) { const cs = comb.map(i => pool[i]); cs.forEach(x => usado.add(x.id)); achadas.push({ l, contas: cs }); }
        else resto.push(l);
    });
    // 3ª volta: diferença de centavos (até R$ 0,10) no mesmo período: localizada, mas com aviso
    resto.forEach(l => {
        const v = cent(-l.v), c = cand.filter(x => !usado.has(x.id) && Math.abs(x.v - v) <= 0.1 && perto(x, l) !== null).sort((a, b) => perto(a, l) - perto(b, l))[0];
        if (c) { usado.add(c.id); achadas.push({ l, contas: [c], aviso: 'valor diferente: no sistema ' + c.v.toFixed(2) }); } else faltam.push(l);
    });
    return { achadas, faltam };
}
// Palavras comuns demais para servir de confirmação de nome (empresa, loja, genéricas).
const COMUNS_NOME = new Set(('LOJA LOJAS CARTAO PAGAMENTO BOLETO OUTROS BANCOS PIX TED ENVIADO ENVIADA DEPOSITO TRANSFERENCIA ' +
    'PARCELA COMPRA COMPRAS LTDA EIRELI EPP COMERCIO DISTRIBUIDORA SERVICO SERVICOS INOVACELL MATRIZ REFERENTE VALOR CONTA ' +
    'REEMBOLSO SALARIO ADIANTAMENTO COMISSAO DIAS CLARO TAXA FRETE DEBITO CREDITO FATURA MENSAL ALUGUEL ENERGIA AGUA INTERNET ' +
    'ABAETETUBA BRAGANCA CASTANHAL ICOARACI BELEM MARABA PARAGOMINAS PARAUAPEBAS').split(' '));
function semAc(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase(); }
function palavrasNome(t) { return new Set(semAc(t).replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/).filter(p => p.length >= 4 && !/^\d+$/.test(p) && !COMUNS_NOME.has(p))); }
function nomeBanco(h) { return semAc(h).replace(/^(PIX ENVIADO|PAGAMENTO DE BOLETO OUTROS BANCOS|PAGAMENTO DE BOLETO|TED ENVIADA|PAGAMENTO|DEBITO)\s*/, '').replace(/\d{5,}/g, ' '); }
/** O nome de quem o banco pagou combina com a conta (fornecedor, histórico ou vendedor)? */
function nomeConfere(l, c) {
    const a = palavrasNome(nomeBanco(l.h)), b = palavrasNome((c.hist || '') + ' ' + (c.forn || '') + ' ' + (c.vend || ''));
    for (const w of a) if (b.has(w)) return true;
    return false;
}
/** Saídas do banco que ainda estão EM ABERTO no sistema (não pagas) e poderiam receber baixa. Entram as linhas do
 *  banco que não casaram com nenhuma conta já paga (as "faltam" de conferirSaidas). Pedido do usuário (24/12/2026).
 *  - "certeza": UMA única conta aberta SANTANDER, valor exato, vencimento perto da data do banco (de 2 dias antes a 5
 *    depois), sem outra linha do banco disputando, E o nome de quem o banco pagou confere com a conta → baixa sozinho.
 *  - "duvida": valor+data batem mas o nome não confere ('nome'); mais de uma conta ('multi'); valor só perto ('centavos');
 *    data longe do vencimento ('data') → o usuário confirma. Só compara; a baixa é feita pelo robô, com o comando do painel. */
function conferirBaixas(faltam, contas, marcas) {
    const abertas = (contas || []).filter(c => !String(c.pago || '').trim() && /SANTANDER/i.test(c.conta || '') && c.venc && cent(c.valor) > 0);
    const linhas = (faltam || []).filter(l => { const m = marcas && marcas[chaveLinha(l)]; return !(m && m.acao === 'ignorar'); });
    const dv = (c, l) => Math.round((dia(l.d) - dia(c.venc)) / 864e5);   // dias entre a data do banco e o vencimento
    const usado = new Set(), achou = new Map();
    const exato = (l, lo, hi) => abertas.filter(c => !usado.has(c) && cent(c.valor) === cent(-l.v) && dv(c, l) >= lo && dv(c, l) <= hi);
    linhas.forEach(l => {   // 1ª volta: certeza = 1 para 1, com o nome conferindo
        const cs = exato(l, -2, 5);
        if (cs.length !== 1) return;
        const c = cs[0], disputa = linhas.some(o => o !== l && cent(-o.v) === cent(c.valor) && dv(c, o) >= -2 && dv(c, o) <= 5);
        if (!disputa && nomeConfere(l, c)) { usado.add(c); achou.set(l, { conta: c, tipo: 'certeza' }); }
    });
    linhas.forEach(l => {   // 2ª volta: dúvidas
        if (achou.has(l)) return;
        const umExato = exato(l, -2, 5);
        if (umExato.length === 1) return achou.set(l, { conta: umExato[0], tipo: 'duvida', motivo: nomeConfere(l, umExato[0]) ? 'multi' : 'nome' });
        if (umExato.length > 1) return achou.set(l, { conta: umExato[0], tipo: 'duvida', motivo: 'multi' });
        const longe = abertas.filter(c => !usado.has(c) && cent(c.valor) === cent(-l.v) && dv(c, l) >= -15 && dv(c, l) <= 30);
        if (longe.length) return achou.set(l, { conta: longe.sort((a, b) => Math.abs(dv(a, l)) - Math.abs(dv(b, l)))[0], tipo: 'duvida', motivo: nomeConfere(l, longe[0]) ? 'data' : 'nome' });
        const centavos = abertas.filter(c => !usado.has(c) && Math.abs(cent(c.valor) + l.v) <= 0.1 && dv(c, l) >= -5 && dv(c, l) <= 10);
        if (centavos.length) achou.set(l, { conta: centavos.sort((a, b) => Math.abs(cent(a.valor) + l.v) - Math.abs(cent(b.valor) + l.v))[0], tipo: 'duvida', motivo: 'centavos' });
    });
    const certezas = [], duvidas = [], ord = a => a.sort((x, y) => y.l.d.localeCompare(x.l.d));
    achou.forEach((x, l) => (x.tipo === 'certeza' ? certezas : duvidas).push({ l, conta: x.conta, motivo: x.motivo || '' }));
    return { certezas: ord(certezas), duvidas: ord(duvidas) };
}
/** "Parece ser: …" ao lado do pagamento sem classificação. Só palpite bom: mesmo valor com data perto, ou o mesmo nome. */
function pistasDeConta(faltam, contas, marcas) {
    const b = conferirBaixas(faltam, contas, marcas), m = new Map();
    b.certezas.concat(b.duvidas).forEach(({ l, conta, motivo }) => {
        const dias = Math.abs(dia(l.d) - dia(conta.venc)) / 864e5;
        if (motivo !== 'multi' && (motivo === 'data' || dias <= 7) && !/TARIFA/.test(semAc(l.h))) m.set(chaveLinha(l), conta);
    });
    return m;
}
/** Índices de itens que somam exatamente o alvo (em centavos), até 12 itens. */
function somaExata(vals, alvo) {
    if (alvo <= 0 || vals.length < 2 || alvo > 5e7) return null;
    const ant = new Map([[0, null]]);
    for (let i = 0; i < vals.length; i++) {
        const v = vals[i]; if (v > alvo) continue;
        for (const [s, p] of [...ant.entries()]) { const n = s + v; if (n <= alvo && !ant.has(n)) { ant.set(n, { i, de: s }); if (n === alvo) break; } }
        if (ant.has(alvo)) break;
        if (ant.size > 200000) return null;
    }
    if (!ant.has(alvo)) return null;
    const r = []; let s = alvo; while (s) { const p = ant.get(s); r.push(p.i); s = p.de; }
    return r.length > 1 && r.length <= 12 ? r : null;
}
/** PIX: o que caiu na conta × os Lançamentos Manuais. Sobrando = caiu e não tem lançamento; não recebido = lançado e não caiu. */
function conferirPix(linhas, listaPix, marcas, de, ate) {
    const rec = linhas.filter(l => tipo(l) === 'pix' && l.d >= de && l.d <= ate), usado = new Set(), achados = [], sobrando = [];
    const lanc = (listaPix || []).filter(p => (p.modalidade || 'PIX') === 'PIX').map(p => { const d = dataDe(p.dataHora || p.dataVenda); return { p, d, esp: proxUtil(d), v: cent(p.valor) }; }).filter(x => x.d);
    rec.forEach(l => {
        const c = lanc.filter(x => !usado.has(x.p.id) && x.v === cent(l.v) && (x.d === l.d || x.esp === l.d))
            .sort((a, b) => (a.d === l.d ? 0 : 1) - (b.d === l.d ? 0 : 1))[0];
        if (c) { usado.add(c.p.id); achados.push({ l, p: c.p }); }
        else { const m = marcas && marcas[chaveLinha(l)]; sobrando.push({ l, ignorado: !!(m && m.acao === 'ignorar'), motivo: m && m.motivo || '' }); }
    });
    const naoRecebidos = lanc.filter(x => !usado.has(x.p.id) && x.esp >= de && x.esp <= ate)
        .map(x => { const m = marcas && marcas['pix:' + x.p.id]; return { p: x.p, esperado: x.esp, justificado: !!m, motivo: m && m.motivo || '' }; });
    return { achados, sobrando, naoRecebidos };
}
/** PIX por dia do banco (pedido do usuário em 28/12/2026): o que caiu no dia × o que foi lançado para cair nesse dia. */
function pixPorDia(c) {
    const D = {}, d = k => D[k] = D[k] || { dia: k, sabe: [], falta: [], justificados: [], naoCaiu: [], naoCaiuOk: [] };
    c.achados.forEach(x => d(x.l.d).sabe.push(x));
    c.sobrando.forEach(x => d(x.l.d)[x.ignorado ? 'justificados' : 'falta'].push(x));
    c.naoRecebidos.forEach(x => d(x.esperado)[x.justificado ? 'naoCaiuOk' : 'naoCaiu'].push(x));
    const banco = l => l.reduce((t, x) => t + x.l.v, 0), painel = l => l.reduce((t, x) => t + cent(x.p.valor), 0);
    return Object.values(D).sort((a, b) => b.dia.localeCompare(a.dia)).map(x => ({ ...x,
        n: x.sabe.length + x.falta.length + x.justificados.length, nLancado: x.sabe.length + x.naoCaiu.length + x.naoCaiuOk.length,
        recebido: cent(banco(x.sabe) + banco(x.falta) + banco(x.justificados)), lancado: cent(painel(x.sabe) + painel(x.naoCaiu) + painel(x.naoCaiuOk)),
        pendentes: x.falta.length + x.naoCaiu.length }));
}
/** Depósitos em dinheiro no banco × depósitos registrados no painel (mesmo valor, até 5 dias antes). */
function conferirDepositos(linhas, depositos, marcas) {
    const usado = new Set(), ok = [], semLoja = [];
    linhas.filter(l => tipo(l) === 'deposito').forEach(l => {
        const m = marcas && marcas[chaveLinha(l)]; if (m && m.acao === 'ignorar') return;
        const i = (depositos || []).findIndex((x, k) => !usado.has(k) && cent(x.valor) === cent(l.v) && x.data <= l.d && x.data >= maisDias(l.d, -5));
        if (i >= 0) { usado.add(i); ok.push({ l, dep: depositos[i] }); } else semLoja.push(l);
    });
    return { ok, semLoja };
}
/** Recebimentos da planilha da conciliação (aba 6). "chave" é a mesma que o painel e o robô de baixas usam. */
function linhasAba6(aba6) {
    if (!aba6 || !aba6.length) return [];
    const h = aba6[0].map(x => semAcento(x)), iD = h.findIndex(x => x.includes('DATA')), iF = h.findIndex(x => x.includes('FINANCEIRA')), iV = h.findIndex(x => x.includes('VALOR'));
    return aba6.slice(1).map(r => ({ d: dataDe(r[iD]), f: semAcento(r[iF]).includes('PARCELEX') ? 'parcelex' : 'dimo', v: cent(numero(r[iV])), chave: `${r[iD]}_${numero(r[iV])}` })).filter(x => x.d);
}
/** DIMO e Parcelex que caíram no banco × o que está no painel (aba 6 importada e recebimentos manuais). */
function conferirFinanceiras(linhas, aba6, manuais, marcas) {
    const painel = linhasAba6(aba6);
    (manuais || []).forEach(m => painel.push({ d: m.data, f: String(m.financeira).toUpperCase() === 'PARCELEX' ? 'parcelex' : 'dimo', v: cent(m.valor) }));
    const usado = new Set(), fora = [];
    linhas.filter(l => ['dimo', 'parcelex'].includes(tipo(l))).forEach(l => {
        const m = marcas && marcas[chaveLinha(l)]; if (m && m.acao === 'ignorar') return;
        const i = painel.findIndex((x, k) => !usado.has(k) && x.f === tipo(l) && x.v === cent(l.v) && Math.abs(dia(x.d) - dia(l.d)) <= 3 * 864e5);
        if (i >= 0) usado.add(i); else fora.push(l);
    });
    return { fora };
}
/** DIMO sozinha, só pelo extrato (pedido do usuário em 24/12/2026: "não precisa eu aprovar a entrada", "tudo que tiver no
 *  extrato deve estar no painel"; só a DIMO: a Parcelex continua com o botão Incluir). Compara cada crédito do banco com a planilha da conciliação (aba 6) e com a lista
 *  "recebimentos_manuais" (a mesma que o robô de baixas lê) e devolve a lista certa:
 *  - crédito que falta entra sozinho (origem 'extrato'); o que o usuário marcou como Ignorar não entra;
 *  - quando a planilha traz depois o mesmo crédito, o que tinha entrado sozinho sai (não conta duas vezes);
 *  - o mesmo crédito lançado à mão mais vezes do que caiu no banco fica uma vez só (os outros saem em "repetidos");
 *  - lançado à mão e que o banco não tem: fica, e aparece em "semBanco" para o usuário decidir.
 *  "para" diz em qual chave o crédito ficou, para levar junto a loja e o mês escolhidos à mão. */
function acertarDimo(linhas, aba6, manuais, marcas, metas) {
    const dias = new Set(linhas.map(l => l.d)), ds = [...dias].sort(), p0 = ds[0] || '', ate = ds[ds.length - 1] || '';
    const banco = linhas.filter(l => tipo(l) === 'dimo').map(l => ({ l, d: l.d, v: cent(l.v), por: '',
        ignorado: ((marcas || {})[chaveLinha(l)] || {}).acao === 'ignorar' })).sort((a, b) => a.d.localeCompare(b.d) || b.l.o - a.l.o);
    const fechado = d => d >= p0 && d < ate && (dias.has(d) || !util(d));   // dia que o extrato já mostra inteiro
    const iguais = x => banco.filter(b => b.d === x.d && b.v === x.v);
    const pegar = (x, tol) => banco.filter(b => !b.por && b.v === x.v && Math.abs(dia(b.d) - dia(x.d)) <= tol * 864e5)
        .sort((a, b) => a.ignorado - b.ignorado || Math.abs(dia(a.d) - dia(x.d)) - Math.abs(dia(b.d) - dia(x.d)))[0];
    const P = linhasAba6(aba6).filter(x => x.f === 'dimo'), M = (manuais || []).map(m => ({ m, d: String(m.data).slice(0, 10), v: cent(m.valor), dimo: /DIMO/i.test(m.financeira) }));
    M.forEach(x => { if (!x.dimo && x.m.origem) { const { origem, ...m } = x.m; x.m = m; } });   // outras financeiras: não mexe
    const temLoja = x => ((metas || {})['m_' + x.m.id] || {}).loja ? 0 : 1;
    const mao = M.filter(x => x.dimo && x.m.origem !== 'extrato').sort((a, b) => temLoja(a) - temLoja(b)), auto = M.filter(x => x.dimo && x.m.origem === 'extrato');
    const casar = (l, tol, chave) => l.forEach(x => { if (x.ok || x.fora) return; const b = pegar(x, tol); if (!b) return; b.por = chave(x); x.ok = true;
        if (x.m && !b.ignorado) x.m = { ...x.m, data: b.d, origem: 'extrato' }; });   // está no banco: vale como do extrato, com o dia do banco
    casar(P, 0, x => x.chave); casar(P, 3, x => x.chave);   // até 3 dias: lançado com o dia um pouco diferente do banco
    auto.forEach(x => { const b = iguais(x).find(y => !y.por && !y.ignorado); if (b) { b.por = 'm_' + x.m.id; x.ok = true; } });
    casar(mao, 0, x => 'm_' + x.m.id);
    // igual a um crédito do banco que já está no painel: é repetido
    const para = x => (iguais(x).find(b => b.por) || {}).por || '';
    mao.forEach(x => { if (!x.ok && iguais(x).length) { x.fora = true; x.para = para(x); } });
    casar(mao, 3, x => 'm_' + x.m.id);
    auto.forEach(x => { if (!x.ok && (iguais(x).length || fechado(x.d))) { x.fora = true; x.para = para(x); } });   // a planilha trouxe, foi ignorado ou saiu do extrato
    const ids = new Set(M.filter(x => !x.fora).map(x => String(x.m.id))), entraram = [];
    banco.filter(b => !b.por && !b.ignorado).forEach(b => {
        let n = 1, id; do { id = `x${b.d}-dimo-${Math.round(b.v * 100)}-${n++}`; } while (ids.has(id));
        ids.add(id); b.por = 'm_' + id; entraram.push({ id, data: b.d, financeira: 'DIMO', valor: b.v, origem: 'extrato' });
    });
    const saiu = l => l.filter(x => x.fora).map(x => ({ m: x.m, para: x.para })), lista = M.filter(x => !x.fora).map(x => x.m).concat(entraram);
    const valem = banco.filter(b => !b.ignorado || b.por), soma = l => cent(l.reduce((t, x) => t + x.v, 0));
    return { lista, mudou: JSON.stringify(lista) !== JSON.stringify(manuais || []), entraram, trocados: saiu(auto), repetidos: saiu(mao),
        semBanco: mao.filter(x => !x.ok && !x.fora && fechado(x.d)).map(x => x.m), ignorados: banco.filter(b => b.ignorado && !b.por).map(b => b.l),
        sobraPlanilha: P.filter(x => !x.ok && fechado(x.d)), banco: { de: p0, ate, n: valem.length, v: soma(valem) } };
}
/** Comissões da Claro: o que caiu no banco por mês × o que foi lançado no sistema para receber (entradas com vencimento no mês). */
function claro(linhas, entradas, de, ate) {
    const meses = {};
    const mes = d => d.slice(0, 7), m = k => meses[k] = meses[k] || { mes: k, previsto: 0, recebido: 0, nPrev: 0, nRec: 0, itensRec: [], itensPrev: [] };
    linhas.filter(l => tipo(l) === 'claro' && l.d >= de && l.d <= ate).forEach(l => { const x = m(mes(l.d)); x.recebido += l.v; x.nRec++; x.itensRec.push(l); });
    (entradas || []).filter(e => /CLARO|COMISS|REBATE/.test(semAcento(e.hist + ' ' + e.cat)) && e.venc >= de && e.venc <= ate)
        .forEach(e => { const x = m(mes(e.venc)); x.previsto += +e.valor || 0; x.nPrev++; x.itensPrev.push(e); });
    return Object.values(meses).sort((a, b) => a.mes.localeCompare(b.mes)).map(x => ({ ...x, previsto: cent(x.previsto), recebido: cent(x.recebido), dif: cent(x.recebido - x.previsto) }));
}
/** Cada previsão da Claro lançada em Outras receitas (P1, P2…) × o que caiu no banco perto do vencimento.
 *  Pedido do usuário (23/12/2026): "o P1 de outubro devia ter caído no início de dezembro: quanto caiu nesse período?" */
function claroPrevisoes(linhas, entradas, hoje) {
    const ted = linhas.filter(l => tipo(l) === 'claro').map(l => ({ d: l.d, v: cent(l.v) })).sort((a, b) => a.d.localeCompare(b.d)), usado = new Set();
    const prev = (entradas || []).filter(e => /CLARO|COMISS|REBATE|\bP ?\d\b/.test(semAcento(e.hist + ' ' + e.cat)) && e.venc)
        .map(e => ({ hist: e.hist, venc: e.venc, v: cent(e.valor), pagoSis: e.pago || '' })).sort((a, b) => a.venc.localeCompare(b.venc));
    const janela = (p, t) => t.d >= maisDias(p.venc, -10) && t.d <= maisDias(p.venc, 25);
    for (const tol of [0.01, 1, 0.03]) prev.forEach(p => {   // 1º valor exato, depois até R$ 1, depois até 3%
        if (p.receb) return;
        const i = ted.findIndex((t, k) => !usado.has(k) && janela(p, t) && Math.abs(t.v - p.v) <= (tol < 0.02 || tol === 1 ? tol : p.v * tol));
        if (i >= 0) { usado.add(i); p.receb = ted[i].d; p.caiu = ted[i].v; }
    });
    prev.forEach(p => {
        // não achou um pagamento do mesmo valor: mostra quanto da Claro caiu na janela, para comparar
        if (!p.receb) p.naJanela = cent(ted.filter((t, k) => !usado.has(k) && janela(p, t)).reduce((s, t) => s + t.v, 0));
        p.dif = p.receb ? cent(p.caiu - p.v) : 0;
        p.situacao = p.receb ? (Math.abs(p.dif) > 0.009 ? 'diferenca' : 'recebido') : maisDias(p.venc, 5) < hoje ? 'atrasado' : 'aberto';
    });
    const sobra = ted.filter((t, k) => !usado.has(k));
    const soma = f => cent(prev.filter(f).reduce((t, p) => t + p.v, 0));
    return { prev, sobra, total: { devia: soma(p => p.venc <= hoje), caiu: cent(prev.reduce((t, p) => t + (p.caiu || 0), 0)), atrasado: soma(p => p.situacao === 'atrasado'), aberto: soma(p => p.situacao === 'aberto') } };
}
/** Classificação de uma linha para o Extrato Completo: [mãe, categoria, histórico do Controle Celular, filial, origem]. */
function classificar(l, achada, aprendizado) {
    const t = tipo(l);
    if (t === 'claro') return ['RECEITA', 'PAGAMENTO CLARO COMISSÃO/REBATE', '', '', 'regra'];
    if (t === 'deposito') return ['DEPÓSITO EM DINHEIRO – FECHAMENTO DE CAIXA', 'DEPÓSITO EM DINHEIRO – FECHAMENTO DE CAIXA', '', '', 'regra'];
    if (t === 'rendimento') return ['RENDIMENTO LIQUIDO DE CONTAMAX', 'RENDIMENTO LIQUIDO DE CONTAMAX', '', '', 'regra'];
    if (t === 'estorno') return ['RECEITA', 'ESTORNO DE PAGAMENTO', '', '', 'regra'];
    if (t === 'investimento') return ['INVESTIMENTOS', 'RETORNO DE INVESTIMENTO', 'RETORNO DE INVESTIMENTO', '', 'regra'];
    if (l.v > 0) { const c = faixaVenda(l.v); return ['RECEITA', c, c, '', 'regra']; }
    if (achada && achada.contas.length) {
        const c = achada.contas[0].c, lojas = new Set(achada.contas.map(x => x.c.rat ? '*' : (x.c.local || '')));
        const ap = aprendizado && aprendizado[chaveAprender(l.h)];
        const fil = lojas.size > 1 ? 'VÁRIAS' : c.rat ? (ap && /LOJAS/.test(ap[3]) ? ap[3] : '8 LOJAS') : (c.local || '');
        return [c.mae || (ap ? ap[0] : ''), c.cat || '', achada.contas.map(x => x.c.hist).filter(Boolean).join(' + '), fil, achada.contas[0].fonte];
    }
    const ap = aprendizado && aprendizado[chaveAprender(l.h)];
    if (ap && ap[5] >= 0.6) return [ap[0], ap[1], ap[2], ap[3], 'sugestao'];
    return ['', '', '', '', ''];
}
/** Linhas do Extrato Completo do mês, no formato do usuário (mais novo primeiro). */
function extratoCompleto(linhas, achadas, aprendizado) {
    const porChave = new Map(achadas.map(a => [chaveLinha(a.l), a]));
    return linhas.slice().sort((a, b) => b.d.localeCompare(a.d) || a.o - b.o).map(l => {
        const c = classificar(l, porChave.get(chaveLinha(l)), aprendizado);
        return { l, mae: c[0], cat: c[1], hcc: c[2], filial: c[3], origem: c[4] };
    });
}

/** Vendas DIMO lidas no Controle Celular. O robô guardou algumas duas vezes em 23/12/2026 (uma sem o vencimento, às vezes
 *  sem o número do atendimento, e outra completa): fica uma só, senão a repetida aparece como atrasada. */
function vendasDoSistema(cc) {
    const L = s => semAcento(s).replace(/[^A-Z]/g, ''), k = x => [x.data, L(x.loja), cent(x.valor).toFixed(2)].join('|');
    const r = cc.filter(x => x.venc).map(x => ({ ...x })), usadas = new Set();
    cc.filter(x => !x.venc).forEach(x => {
        const i = r.findIndex((c, n) => k(c) === k(x) && (x.os ? c.os === x.os : !usadas.has(n)));
        if (i < 0) { r.push({ ...x }); usadas.add(r.length - 1); return; }
        if (!x.os) usadas.add(i); if (!r[i].pago && x.pago) r[i].pago = x.pago;
    });
    return r;
}
/** Controle DIMO (pedido do usuário em 23/12/2026): cada venda da DIMO (lista do robô de previsão) × o lançado no
 *  Controle Celular (lista do robô de baixas) × o que caiu no banco. Previsto = assinatura + 4 dias, no próximo dia útil
 *  (a mesma regra do robô de previsão). Devolve uma linha por venda, com a situação.
 *  Desde 24/12/2026 (pedido do usuário) vale só o extrato, e a DIMO pode pagar depois do dia ou juntar vendas: se o que devia
 *  ter caído de um dia até outro é igual ao que caiu, todas essas vendas ficam recebidas, com o dia em que o dinheiro entrou. */
function conferirDimo(dimo, cc, banco, hojeYmd, extratoAte, ccAte) {
    const L = s => semAcento(s).replace(/[^A-Z]/g, '');
    const nome = t => String(t || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());   // PARAUAPEBAS → Parauapebas
    const C = vendasDoSistema(cc || []).map(x => ({ data: x.data, loja: x.loja, v: cent(x.valor), os: x.os, pago: x.pago || '' }));
    const noSistema = C.reduce((m, c) => { m[L(c.loja)] = m[L(c.loja)] || c.loja; return m; }, {});   // BELEM → Belém
    const D = (dimo || []).map(x => ({ data: x.a, loja: noSistema[L(x.loja)] || nome(x.loja), v: cent(x.v), prev: x.p || proxUtil(maisDias(x.a, 4)) }));
    const iniD = D.reduce((m, x) => !m || x.data < m ? x.data : m, '');
    const usadoC = new Set(), itens = [];
    // mesma loja e dia: 1) valor igual; 2) diferença de até R$ 5; 3) até 10% (a mesma venda lançada com outro valor)
    for (const tol of [() => 0.009, () => 5, v => v * 0.1]) D.forEach(d => {
        if (d.par !== undefined) return;
        let i = -1, dif = Infinity;
        C.forEach((c, k) => { const x = Math.abs(c.v - d.v); if (!usadoC.has(k) && c.data === d.data && L(c.loja) === L(d.loja) && x <= tol(d.v) && x < dif) { dif = x; i = k; } });
        if (i >= 0) { usadoC.add(i); d.par = i; }
    });
    D.forEach(d => { const c = d.par !== undefined ? C[d.par] : null;
        itens.push({ data: d.data, loja: c ? c.loja : d.loja, v: d.v, vSistema: c ? c.v : null, os: c ? c.os : '', prev: d.prev, pagoCC: c ? c.pago : '', origem: c ? 'ambos' : 'dimo' }); });
    C.forEach((c, k) => { if (usadoC.has(k)) return;
        itens.push({ data: c.data, loja: c.loja, v: c.v, vSistema: c.v, os: c.os, prev: proxUtil(maisDias(c.data, 4)), pagoCC: c.pago, origem: iniD && c.data >= iniD ? 'sistema' : 'antigo' }); });
    // venda da DIMO depois do último dia que o robô leu no sistema: ainda não dá para dizer que falta lançar
    itens.forEach(it => { if (it.origem === 'dimo' && (!ccAte || it.data > ccAte)) it.origem = 'naolido'; });
    itens.sort((a, b) => a.data.localeCompare(b.data) || a.prev.localeCompare(b.prev));

    // ----- banco: cada TED da DIMO paga uma ou mais vendas -----
    const ted = banco.filter(l => tipo(l) === 'dimo').map(l => ({ d: l.d, v: cent(l.v), partes: [] })).sort((a, b) => a.d.localeCompare(b.d));
    const livre = t => !t.partes.length, abertas = () => itens.filter(it => !it.receb).sort((a, b) => a.prev.localeCompare(b.prev) || a.data.localeCompare(b.data));
    const cabe = (it, t, dias) => livre(t) && t.d > it.data && t.d <= maisDias(it.prev, dias), longe = (it, t) => Math.abs(dia(t.d) - dia(it.prev));
    const difere = (it, t) => Math.min(...[it.v, it.vSistema].filter(v => v !== null).map(v => Math.abs(t.v - v)));
    const pagar = (it, t) => { t.partes = [{ loja: it.loja, v: t.v, q: 1 }]; it.receb = t.d; it.vReceb = t.v; if (Math.abs(t.v - it.v) > 0.009) it.difBanco = cent(t.v - it.v); };
    // venda que já tinha baixa no sistema antes do primeiro dia do extrato guardado: não disputa os TEDs de agora
    const iniB = banco.reduce((m, l) => !m || l.d < m ? l.d : m, '');
    itens.forEach(it => { const p = dataDe(it.pagoCC); if (p && iniB && p < iniB) { it.receb = p; it.recebPor = 'sistema'; } });
    // 1) valor igual, no TED mais perto da data prevista: primeiro quem foi pago no prazo, depois os atrasos cada vez maiores;
    //    em cada volta, primeiro as vendas que estão na lista da DIMO e depois as que só o sistema tem
    for (const dias of [5, 12, 20, 45]) for (const so of [false, true]) itens.filter(it => !it.receb && (it.origem === 'sistema') === so).forEach(it => {
        const t = ted.filter(x => cabe(it, x, dias) && difere(it, x) <= 0.009).sort((a, b) => longe(it, a) - longe(it, b))[0]; if (t) pagar(it, t); });
    // 2) valor quase igual (até R$ 5: venda lançada com outro valor), o par mais parecido primeiro
    itens.filter(it => !it.receb).flatMap(it => ted.filter(t => cabe(it, t, 20) && difere(it, t) <= 5).map(t => ({ it, t, x: difere(it, t) })))
        .sort((a, b) => a.x - b.x || longe(a.it, a.t) - longe(b.it, b.t)).forEach(p => { if (!p.it.receb && livre(p.t)) pagar(p.it, p.t); });
    // 3) pagamentos juntos: o dia de cada venda é o do TED que completou o valor até ela
    let grupos = 0; const c100 = v => Math.round(v * 100);
    const juntar = (vs, ts) => {
        const g = { n: ++grupos, total: cent(ts.reduce((s, t) => s + t.v, 0)), vendas: vs.length, teds: ts.length }; let i = 0, resta = ts[0].v;
        vs.forEach((it, k) => { let falta = it.v;
            while (falta > 0.009) {
                if (resta <= 0.009) { if (i === ts.length - 1) break; resta = ts[++i].v; }
                const x = Math.min(falta, resta); falta = cent(falta - x); resta = cent(resta - x); ts[i].partes.push({ loja: it.loja, v: cent(x), q: falta > 0.009 ? 0 : 1 });
            }
            it.receb = ts[i].d; it.vReceb = it.v; it.junto = g; });
    };
    //    a) um TED igual à soma de vendas vencidas; b) uma venda igual à soma de TEDs
    ted.forEach(t => { if (!livre(t)) return; const vs = abertas().filter(it => it.prev <= t.d && cabe(it, t, 45)), r = somaExata(vs.map(it => c100(it.v)), c100(t.v)); if (r) juntar(r.map(i => vs[i]).sort((a, b) => a.prev.localeCompare(b.prev)), [t]); });
    abertas().filter(it => it.prev <= extratoAte).forEach(it => { const ts = ted.filter(t => cabe(it, t, 45)), r = somaExata(ts.map(t => c100(t.v)), c100(it.v)); if (r) juntar([it], r.map(i => ts[i]).sort((a, b) => a.d.localeCompare(b.d))); });
    //    c) acumulado: de um dia até outro, o que devia ter caído = o que caiu
    for (let achou = true; achou;) {
        achou = false; const V = abertas(), T = ted.filter(livre), inicios = [...new Set(V.map(it => it.prev))].reverse(), soma = l => l.reduce((s, x) => s + x.v, 0);
        busca: for (const t of T) for (const ini of inicios) {
            if (ini > t.d) continue;
            const vs = V.filter(it => it.prev >= ini && it.prev <= t.d), ts = T.filter(x => x.d >= ini && x.d <= t.d);
            if (Math.abs(soma(vs) - soma(ts)) <= 0.05) { juntar(vs, ts); achou = true; break busca; }
        }
    }

    itens.forEach(it => {
        // baixa no sistema sem o dinheiro no extrato só vale para os dias que o extrato guardado não mostra
        if (!it.receb && it.pagoCC) { const p = dataDe(it.pagoCC); if (iniB && it.prev >= iniB && extratoAte > it.prev) it.baixaSemBanco = p; else { it.receb = p; it.recebPor = 'sistema'; } }
        it.difSistema = it.vSistema !== null && Math.abs(it.vSistema - it.v) > 0.009 ? cent(it.v - it.vSistema) : 0;
        if (it.receb) { it.situacao = 'recebido'; it.atraso = Math.max(0, diasUteis(it.prev, it.receb)); }
        else if (extratoAte && extratoAte > it.prev) { it.situacao = 'atrasado'; it.atraso = diasUteis(it.prev, extratoAte < hojeYmd ? hojeYmd : extratoAte); }
        else it.situacao = 'areceber';
    });
    const soma = f => cent(itens.filter(f).reduce((t, x) => t + x.v, 0));
    // acumulado do mês do extrato: o que devia ter caído até o último dia guardado × o que caiu
    const mes1 = (extratoAte || '').slice(0, 7) + '-01', deAc = mes1 < iniB ? iniB : mes1, noMes = d => d >= deAc && d <= extratoAte;
    const acumulado = { de: deAc, ate: extratoAte || '', devia: soma(x => noMes(x.prev)), caiu: cent(ted.filter(t => noMes(t.d)).reduce((s, t) => s + t.v, 0)) };
    return { itens, teds: ted, semVenda: ted.filter(livre), acumulado, total: { areceber: soma(x => x.situacao === 'areceber'), atrasado: soma(x => x.situacao === 'atrasado'),
        nAtrasado: itens.filter(x => x.situacao === 'atrasado').length, nDif: itens.filter(x => x.difSistema).length,
        nSoDimo: itens.filter(x => x.origem === 'dimo').length, nNaoLido: itens.filter(x => x.origem === 'naolido').length, nSoSistema: itens.filter(x => x.origem === 'sistema').length } };
}
/** Controle DIMO por loja: lançado no sistema × recebido × falta (pedido do usuário em 23/12/2026). */
function dimoPorLoja(itens) {
    const L = {};
    itens.forEach(x => {
        const o = L[x.loja] = L[x.loja] || { loja: x.loja, qSis: 0, vSis: 0, qRec: 0, vRec: 0, qFalta: 0, vFalta: 0, pend: [], ultimoOk: '', difs: 0 };
        if (x.vSistema !== null) { o.qSis++; o.vSis += x.vSistema; }
        if (x.situacao === 'recebido') { o.qRec++; o.vRec += x.vReceb || x.v; } else { o.qFalta++; o.vFalta += x.v; o.pend.push(x); }
        if (x.difSistema || x.difBanco) o.difs++;
    });
    return Object.values(L).map(o => {
        const primeiraAberta = o.pend.map(x => x.data).sort()[0];
        o.ultimoOk = itens.filter(x => x.loja === o.loja && x.situacao === 'recebido' && (!primeiraAberta || x.data < primeiraAberta)).map(x => x.data).sort().pop() || '';
        ['vSis', 'vRec', 'vFalta'].forEach(k => { o[k] = cent(o[k]); });
        o.ticket = o.qSis ? cent(o.vSis / o.qSis) : 0;
        return o;
    }).sort((a, b) => b.vFalta - a.vFalta || b.vSis - a.vSis);
}
/** Dias úteis de a (exclusive) até b (inclusive). */
function diasUteis(a, b) { let n = 0, d = a; if (!a || !b || b <= a) return 0; while (d < b) { d = maisDias(d, 1); if (util(d)) n++; } return n; }

const NUCLEO = { dimoPorLoja, claroPrevisoes, entrouSaiu, gruposDinheiro, pistasDeConta, SEM_CLASSE, NOME_TIPO, conferirDimo, diasUteis, FERIADOS, CNPJ, cent, chaveSemSaldo, maisDias, util, proxUtil, numero, dataDe, dmy, chaveLinha, linhaDe, linhaPara, lerPlanilha, mesclar, cronologico,
    quebrasDeSaldo, tipo, marcarInvestimento, conferirSaidas, conferirBaixas, somaExata, conferirPix, pixPorDia, conferirDepositos, conferirFinanceiras, acertarDimo, vendasDoSistema, claro, classificar, extratoCompleto, chaveAprender, faixaVenda };
if (typeof module !== 'undefined' && module.exports) { module.exports = NUCLEO; return; }
raiz.ExtratoNucleo = NUCLEO;

// ===================== TELA =====================
const X = NUCLEO, $q = s => document.querySelector(s);
const EX = raiz.EX = { meses: {}, lista: [], mes: '', marcas: {}, notif: [], aprendizado: null, contas: null, contasEm: '', carregando: false, resultado: null };
const mesHoje = () => sdHojeX().slice(0, 7);
function sdHojeX() { return typeof sdHoje === 'function' ? sdHoje() : new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10); }
const nomeMes = m => ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'][+m.slice(5, 7) - 1] + ' de ' + m.slice(0, 4);
const R = v => (typeof brl === 'function' ? brl(v) : 'R$ ' + cent(v).toFixed(2));

async function ler(chave) { const { data, error } = await sb.from('app_state').select('value,updated_at').eq('key', chave).maybeSingle(); if (error) throw new Error(error.message); return data; }
async function gravar(chave, valor) { const { error } = await sb.from('app_state').upsert({ key: chave, value: valor, updated_at: new Date().toISOString() }); if (error) throw new Error(error.message); }

/** Aviso na aba Notificações (o painel e os robôs escrevem aqui). */
async function notificar(nivel, titulo, texto, origem) {
    if (!sb) return;
    try {
        const atual = await ler('notificacoes'), l = Array.isArray(atual && atual.value) ? atual.value : [];
        l.unshift({ em: new Date().toISOString(), nivel, titulo, texto: texto || '', origem: origem || 'painel' });
        EX.notif = l.slice(0, 400); await gravar('notificacoes', EX.notif);
        if (currentAba === 'notif') renderNotif();
    } catch (e) { console.warn('notificação', e); }
}
raiz.exNotificar = notificar;

async function carregarLista() {
    const { data, error } = await sb.from('app_state').select('key,updated_at').like('key', 'extrato:%');
    if (error) throw new Error(error.message);
    EX.lista = (data || []).map(r => r.key.slice(8)).sort();
}
async function garantirMeses(meses, forcar) {
    for (const m of meses) {
        if (EX.meses[m] && !forcar) continue;
        const r = await ler('extrato:' + m);
        EX.meses[m] = r && r.value && Array.isArray(r.value.linhas) ? X.marcarInvestimento(r.value.linhas.map(X.linhaDe)) : [];
    }
}
const mesesEntre = (de, ate) => { const l = []; let m = de.slice(0, 7); while (m <= ate.slice(0, 7)) { l.push(m); const [a, b] = m.split('-').map(Number); m = b === 12 ? `${a + 1}-01` : `${a}-${String(b + 1).padStart(2, '0')}`; } return l; };
const linhasEntre = (de, ate) => mesesEntre(de, ate).flatMap(m => EX.meses[m] || []).filter(l => l.d >= de && l.d <= ate);
/** Quem pedir enquanto está carregando espera o mesmo carregamento (antes a segunda aba aberta ficava vazia). */
function carregarBase(forcar) {
    if (!sb) return Promise.resolve();
    return EX.carregando = EX.carregando || carregarBase_(forcar).finally(() => { EX.carregando = null; });
}
async function carregarBase_(forcar) {
        await carregarLista();
        const ultimo = EX.lista[EX.lista.length - 1] || mesHoje();
        if (!EX.mes) EX.mes = EX.lista.includes(mesHoje()) ? mesHoje() : ultimo;
        const ant = mesesEntre(X.maisDias(EX.mes + '-01', -40), EX.mes + '-01');
        await garantirMeses([...new Set(ant.concat([EX.mes]))].filter(m => EX.lista.includes(m)), forcar);
        const [mc, ap, nt, cs, en, rs, lc] = await Promise.all(['extrato_marcas', 'extrato_aprendizado', 'notificacoes', 'robo_semana_contas', 'robo_entradas_contas', 'conc_resultado', 'robo_saidas_lancadas']
            .map(k => k === 'robo_semana_contas' || k === 'conc_resultado' ? sb.from('app_state').select('updated_at').eq('key', k).maybeSingle().then(r => r.data) : ler(k)));
        EX.marcas = (mc && mc.value) || {}; EX.aprendizado = (ap && ap.value) || {}; EX.notif = Array.isArray(nt && nt.value) ? nt.value : [];
        EX.entradas = en && en.value ? linhasSistema(en.value) : [];
        // sem isto, abrindo o Extrato antes da aba Saídas, a conta já lançada contava duas vezes (no sistema e no painel) e escondia uma que falta
        if (lc && lc.value) sdr.robo_saidas_lancadas = lc.value;
        if (cs && cs.updated_at !== EX.contasEm) { const c = await ler('robo_semana_contas'); EX.contas = c ? linhasSistema(c.value) : []; EX.contasEm = cs.updated_at; EX.contasInfo = c && c.value; }
        if (rs && (!EX.resultado || rs.updated_at !== EX.resultadoEm)) { const r = await ler('conc_resultado'); EX.resultado = r && r.value; EX.resultadoEm = rs.updated_at; }
        try { const rb = await ler('robo_baixas_extrato_resultado'); EX.baixasResultado = rb && rb.value; } catch (e) { /* sem resultado de baixa ainda */ }
}
function linhasSistema(d) { const c = (d && d.colunas) || []; return ((d && d.linhas) || []).map(a => { const o = {}; c.forEach((k, i) => { o[k] = a[i]; }); return o; }); }

// ----- importar o extrato -----
async function importarExtrato(files) {
    files = [...(files || [])]; if (!files.length || !sb) return;
    const st = $q('#exEstado'); st.textContent = 'Lendo o extrato…';
    try {
        await carregarLista();
        // cada arquivo entra separado, do que vai até a data mais antiga para o mais novo (o mais novo vale nos dias repetidos)
        const arqs = [];
        for (const f of files) {
            const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
            const l = X.lerPlanilha(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true }));
            if (l.length) arqs.push({ l, ref: l.reduce((m, x) => x.d > m ? x.d : m, '') });
        }
        if (!arqs.length) throw new Error('o arquivo não tem lançamentos');
        arqs.sort((a, b) => a.ref.localeCompare(b.ref));
        let add = 0, total = 0; const dias = new Set(), porMesAdd = {}, mudou = new Set();
        for (const a of arqs) {
            total += a.l.length;
            const porMes = a.l.reduce((m, l) => ((m[l.d.slice(0, 7)] = m[l.d.slice(0, 7)] || []).push(l), m), {});
            for (const m of Object.keys(porMes).sort()) {
                if (!EX.meses[m] || !mudou.has(m)) await garantirMeses([m], !mudou.has(m));
                const r = X.mesclar(EX.meses[m] || [], porMes[m], a.ref);
                if (r.add || r.trocados || !EX.lista.includes(m)) { EX.meses[m] = X.marcarInvestimento(r.linhas); mudou.add(m); if (!EX.lista.includes(m)) EX.lista.push(m); }
                add += r.add; porMesAdd[m] = (porMesAdd[m] || 0) + r.add; porMes[m].forEach(l => dias.add(l.d));
            }
        }
        for (const m of mudou) await gravar('extrato:' + m, { linhas: EX.meses[m].map(X.linhaPara), em: new Date().toISOString() });
        const resumo = Object.keys(porMesAdd).filter(m => porMesAdd[m]).map(m => `${nomeMes(m)}: ${porMesAdd[m]} nova(s)`);
        const ds = [...dias].sort(), periodo = `${X.dmy(ds[0])} a ${X.dmy(ds[ds.length - 1])}`;
        const txt = add ? `✅ Extrato salvo (${periodo}): ${add} linha(s) nova(s). As repetidas foram ignoradas.` : `Nada novo: todas as ${total} linhas desse extrato (${periodo}) já estavam guardadas.`;
        st.textContent = txt; EX.mes = ds[ds.length - 1].slice(0, 7);
        if (add) notificar('ok', 'Extrato do banco salvo', `${periodo}: ${add} linha(s) nova(s)${resumo.length > 1 ? ' (' + resumo.join('; ') + ')' : ''}.`);
        const fin = await acertarFin(); if (fin && fin.entraram.length) st.textContent += ` ${fin.entraram.length} recebimento(s) da DIMO entraram sozinhos no Painel Financeiro.`;
        if (add) pedirLeituraSistema(ds[0], ds[ds.length - 1]).then(t => { if (t) st.textContent += ' ' + t; });
        renderExtrato(true);
    } catch (e) { st.textContent = '❌ Não consegui ler o extrato: ' + e.message; }
    finally { const i = $q('#exArquivo'); if (i) i.value = ''; }
}

/** Pedido do usuário (23/12/2026): ao subir o extrato, conferir com o Controle Celular atualizado.
 *  Pede ao robô "Lançar Saídas" uma leitura nova das contas do sistema (ele liga sozinho se estiver desligado). */
async function pedirLeituraSistema(de, ate) {
    try {
        const info = EX.contasInfo, velha = !info || !info.em || Date.now() - Date.parse(info.em) > 2 * 36e5 || (info.ate || '') < ate;
        if (!velha) return '';
        const atual = await ler('robo_semana_comando');
        if (atual && atual.value && Date.now() - Date.parse(atual.value.em) < 10 * 6e4) return 'O robô já está lendo o Controle Celular.';
        const ligado = typeof sdLigado === 'function' && sdLigado(), em = new Date().toISOString();
        const v = { acao: 'buscar', de: X.maisDias(de, -100), ate: X.maisDias(ate, 21), em, ligar: !ligado, por: 'extrato' };
        await gravar('robo_semana_comando', v);
        if (!ligado && typeof ligarRobo === 'function') await ligarRobo('lancar_saidas');
        return 'Pedi ao robô uma leitura nova do Controle Celular: a conferência das saídas se atualiza em alguns minutos.';
    } catch (e) { console.warn('leitura do sistema', e); return ''; }
}

/** Botão "Buscar saídas no Controle Celular" (pedido do usuário em 28/12/2026): o robô lê as saídas lançadas no sistema
 *  (só leitura) e o extrato do mês é preenchido de novo com o que apareceu. Mostra o andamento e o que entrou. */
const espera = ms => new Promise(r => setTimeout(r, ms));
function extratoDoMes(mes) {
    const l = EX.meses[mes] || []; if (!l.length) return [];
    const ds = l.map(x => x.d).sort(); return X.extratoCompleto(l, conferencia(ds[0], ds[ds.length - 1]).saidas.achadas, EX.aprendizado);
}
const minutosDe = em => (Date.now() - Date.parse(em || 0)) / 6e4;
raiz.exBuscarSistema = async () => {
    if (!sb || EX.buscando) return;
    const st = t => { $q('#exSistema').innerHTML = t; }, b = $q('#exBuscar'), mes = EX.mes;
    EX.buscando = true; b.disabled = true;
    try {
        st('Pedindo ao robô…');
        const hoje = sdHojeX(), ate = X.maisDias(hoje, 21); let de = X.maisDias(mes + '-01', -100);
        if (de < X.maisDias(ate, -199)) de = X.maisDias(ate, -199);   // o robô lê até 200 dias de vencimento
        if (de > X.maisDias(mes + '-01', -40)) return st(`Este botão só alcança os últimos meses. As saídas de ${nomeMes(mes)} já são antigas demais para o robô ler de uma vez.`);
        // os dois robôs usam o Controle Celular: espera a baixa de cartões terminar antes de pedir (até 1 hora)
        for (let n = 0; n < 240; n++) {
            const bx = await ler('robo_baixa_status').catch(() => null), v = (bx && bx.value) || {};
            if (v.estado !== 'rodando' || minutosDe(v.em) > 15) break;
            st('⏳ O robô está dando baixa agora. Assim que terminar eu peço a leitura (deixe esta página aberta).'); await espera(15000);
        }
        const atual = await ler('robo_semana_comando'), ja = atual && atual.value, sit = await ler('robo_semana_status');
        const emAndamento = ja && minutosDe(ja.em) < 10 && ja.de <= de && ja.ate >= hoje && !(sit && sit.value && sit.value.pedido === ja.em && sit.value.estado !== 'rodando');
        const em = emAndamento ? ja.em : new Date().toISOString();
        if (!emAndamento) {
            await gravar('robo_semana_comando', { acao: 'buscar', de, ate, em, ligar: true, por: 'extrato' });
            await ligarRobo('lancar_saidas');
        }
        const inicio = Date.now(), antes = new Map(extratoDoMes(mes).map(x => [X.chaveLinha(x.l), x]));
        for (;;) {
            await espera(8000);
            let s, c;
            try { s = await ler('robo_semana_status'); c = await ler('central_estado'); } catch (e) { continue; }   // internet piscou: tenta de novo
            finally { if (Date.now() - inicio > 60 * 6e4) throw new Error('o robô não respondeu em 1 hora'); }
            const v = (s && s.value) || {}, ce = (c && c.value) || {}, meu = v.pedido === em;
            if (meu && v.estado === 'erro') throw new Error(v.texto);
            if (meu && v.estado === 'pronto') break;
            const semSinal = minutosDe(ce.em) > 2;
            if (!meu && semSinal && minutosDe(em) > 9) throw new Error('o computador dos robôs está desligado ou sem internet. Ligue e aperte o botão de novo');
            st(meu ? '🔄 Lendo as saídas no Controle Celular (só leitura, leva uns 2 minutos)…'
                : semSinal ? '⚠️ O computador dos robôs está desligado ou sem internet. Se ele voltar em até 10 minutos, o pedido é atendido.'
                : /^Esperando/.test(ce.resposta || '') ? '⏳ ' + esc(ce.resposta) : '⏳ Ligando o robô…');
        }
        await carregarBase();
        const novas = extratoDoMes(mes).filter(x => { const a = antes.get(X.chaveLinha(x.l)); return x.l.v < 0 && x.origem === 'sistema' && (!a || a.origem !== 'sistema' || a.cat !== x.cat || a.hcc !== x.hcc || a.filial !== x.filial); });
        const ds = (EX.meses[mes] || []).map(l => l.d).sort(), faltam = conferencia(ds[0], ds[ds.length - 1]).saidas.faltam.length;
        renderTudo();
        st(`✅ Controle Celular lido agora: ${(EX.contas || []).length} saídas. ` + (novas.length
            ? `<b>${novas.length}</b> linha(s) do extrato foram preenchidas ou atualizadas.<details class="ex-dias"><summary>Ver o que entrou</summary><div class="wrap"><table class="ex-tab"><thead><tr><th>Data</th><th>Histórico do banco</th><th class="num">Valor</th><th>Categoria</th><th>Histórico no Controle Celular</th></tr></thead><tbody>${novas.map(x =>
                `<tr><td>${X.dmy(x.l.d)}</td><td>${esc(x.l.h)}</td><td class="num ba">${R(x.l.v)}</td><td>${esc(x.cat)}</td><td>${esc(x.hcc)}</td></tr>`).join('')}</tbody></table></div></details>`
            : 'Nada novo para este extrato.') + (faltam ? ` <span class="robo-meta">${faltam} saída(s) do banco ainda não foram achadas no sistema.</span>` : ''));
    } catch (e) { st('❌ Não consegui buscar: ' + esc(e.message) + '.'); }
    finally { EX.buscando = false; b.disabled = false; }
};

// ----- marcas (ignorar, justificar) -----
async function marcar(chave, valor) {
    const atual = await ler('extrato_marcas'), m = (atual && atual.value) || {};
    if (valor) m[chave] = { ...valor, em: new Date().toISOString() }; else delete m[chave];
    await gravar('extrato_marcas', m); EX.marcas = m;
}
raiz.exIgnorar = async (k, pedir) => {
    const motivo = pedir ? prompt('Por que ignorar? (ex.: reembolso, transferência do chefe)', '') : '';
    if (motivo === null) return;
    await marcar(k, { acao: 'ignorar', motivo }); renderTudo();
};
raiz.exDesfazer = async k => { await marcar(k, null); renderTudo(); };
raiz.exEditarPix = id => {
    const p = listaPix.find(x => x.id === id); if (!p) return;
    const loja = prompt('Loja deste PIX (' + lojasNomes.join(', ') + '):', p.loja || ''); if (loja === null) return;
    if (loja && !lojasNomes.includes(loja)) return alert('Loja não encontrada. Escreva igual à lista.');
    const quando = prompt('Data e hora do atendimento (dd/mm/aaaa hh:mm):', p.dataHora ? new Date(p.dataHora).toLocaleString('pt-BR').slice(0, 16).replace(',', '') : ''); if (quando === null) return;
    const m = quando.match(/(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})/); if (!m) return alert('Use o formato dd/mm/aaaa hh:mm.');
    p.loja = loja || p.loja; p.dataHora = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}`; p.dataVenda = `${m[3]}-${m[2]}-${m[1]}`;
    persist('lista_pix', listaPix); renderTudo();
};
raiz.exJustificarPix = async id => {
    const motivo = prompt('Justificativa deste PIX (ex.: loja não mandou comprovante, cliente pagou em dinheiro):', '');
    if (motivo === null) return; await marcar('pix:' + id, { acao: 'justificado', motivo }); renderTudo();
};

// ----- contas do período -----
function periodoConferencia() { const ate = ultimaData() || sdHojeX(); return { de: X.maisDias(ate, -45) < EX.mes + '-01' ? X.maisDias(ate, -45) : EX.mes + '-01', ate }; }
function ultimaData() { const t = EX.lista.flatMap(m => (EX.meses[m] || []).map(l => l.d)).sort(); return t[t.length - 1] || ''; }
function primeiraData() { const m = EX.lista[0]; const t = m && EX.meses[m] ? EX.meses[m].map(l => l.d).sort() : []; return t[0] || ''; }
function conferencia(de, ate) {
    const p0 = primeiraData(); if (p0 && de < p0) de = p0;   // antes do primeiro extrato guardado não dá para conferir
    const linhas = linhasEntre(de, ate);
    return {
        linhas,
        saidas: X.conferirSaidas(linhas, EX.contas, typeof saidas !== 'undefined' ? saidas.filter(s => !(sdr.robo_saidas_lancadas || {})[s.id] || (sdr.robo_saidas_lancadas[s.id] || {}).situacao !== 'lancada') : [], EX.marcas),
        pix: X.conferirPix(linhas, typeof listaPix !== 'undefined' ? listaPix : [], EX.marcas, de, ate),
        dep: X.conferirDepositos(linhas, typeof depositos !== 'undefined' ? depositos : [], EX.marcas),
        fin: X.conferirFinanceiras(linhas, typeof T === 'function' && D ? T(6) : [], typeof recebManuais !== 'undefined' ? recebManuais : [], EX.marcas)
    };
}
const contasCobrem = (de, ate) => !!(EX.contasInfo && EX.contasInfo.de <= X.maisDias(de, -40) && EX.contasInfo.em);

// ===================== ABA EXTRATO =====================
function renderExtrato() {
    const box = $q('#abaExtrato'); if (!box || box.classList.contains('hide')) return;
    const sel = $q('#exMes'), meses = [...new Set(EX.lista.concat([mesHoje()]))].sort().reverse();
    sel.innerHTML = meses.map(m => `<option value="${m}"${m === EX.mes ? ' selected' : ''}>${nomeMes(m)}</option>`).join('');
    const linhas = EX.meses[EX.mes] || [], lido = EX.contasInfo && EX.contasInfo.em;
    $q('#exBuscar').disabled = !!EX.buscando || !linhas.length;
    if (!EX.buscando && !$q('#exSistema').innerHTML && lido) $q('#exSistema').textContent = 'Saídas do Controle Celular lidas em ' + new Date(lido).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + '.';
    if (!linhas.length) {
        $q('#exResumo').innerHTML = `<p class="robo-meta">Nenhum extrato guardado em ${nomeMes(EX.mes)}. Toque em <b>Enviar extrato</b> e escolha o arquivo do banco.</p>`;
        ['#exTabela', '#exClaro', '#exSaldo'].forEach(s => { $q(s).innerHTML = ''; }); $q('#exBaixar').disabled = true; return;
    }
    const ds = linhas.map(l => l.d).sort(), de = ds[0], ate = ds[ds.length - 1];
    const ent = linhas.filter(l => l.v > 0).reduce((t, l) => t + l.v, 0), sai = linhas.filter(l => l.v < 0).reduce((t, l) => t - l.v, 0);
    const inv = linhas.filter(l => X.tipo(l) === 'investimento').reduce((t, l) => t + l.v, 0);
    const c = conferencia(de, ate), comp = X.extratoCompleto(linhas, c.saidas.achadas, EX.aprendizado);
    EX.completo = comp;
    const semClass = comp.filter(x => !x.cat).length, sug = comp.filter(x => x.origem === 'sugestao').length;
    const quebras = X.quebrasDeSaldo(linhas);
    $q('#exResumo').innerHTML = `<div class="ex-cards">
        <div><small>Período guardado</small><b>${X.dmy(de)} a ${X.dmy(ate)}</b><span>${linhas.length} lançamentos</span></div>
        <div><small>Entradas</small><b class="ok">${R(ent)}</b><span>${linhas.filter(l => l.v > 0).length} linhas${inv ? ` · ${R(inv)} voltou de investimento, não é venda` : ''}</span></div>
        <div><small>Saídas</small><b class="ba">${R(sai)}</b><span>${linhas.filter(l => l.v < 0).length} linhas</span></div>
        <div><small>Resultado (entrou − saiu)</small><b class="${ent - sai >= 0 ? 'ok' : 'ba'}">${R(ent - sai)}</b><span>${ent - sai >= 0 ? 'sobrou dinheiro no período' : 'saiu mais do que entrou'}</span></div>
        <div><small>Classificação</small><b>${comp.length - semClass} de ${comp.length}</b><span>${semClass ? semClass + ' em branco' : 'todas preenchidas'}${sug ? ' · ' + sug + ' por sugestão' : ''}</span></div></div>`;
    $q('#exResumo').innerHTML += '<div id="exDinheiro"></div>';
    EX.dinheiro = { ...X.gruposDinheiro(comp), pistas: X.pistasDeConta(c.saidas.faltam, EX.contas, EX.marcas) };   // conta em aberto no sistema com o mesmo valor: ajuda a saber o que é
    renderDinheiro();
    $q('#exSaldo').innerHTML = quebras.length ? `<p class="ex-alerta">⚠️ O saldo não fecha em ${quebras.length} ponto(s): pode estar faltando um dia de extrato. ${quebras.slice(0, 5).map(q => `Entre ${X.dmy(q.de.d)} e ${X.dmy(q.ate.d)} (diferença ${R(q.falta)})`).join('; ')}.</p>`
        : linhas.some(l => l.s !== null) ? '<p class="robo-meta">✅ O saldo fecha linha a linha: não falta nenhum lançamento entre o primeiro e o último dia guardado.</p>' : '';
    $q('#exBaixar').disabled = false;
    const f = semAcento($q('#exBusca').value || ''), so = $q('#exFiltro').value;
    const vis = comp.filter(x => (!f || semAcento(x.l.h + ' ' + x.cat + ' ' + x.hcc + ' ' + x.filial).includes(f))
        && (!so || (so === 'branco' ? !x.cat : so === 'entrada' ? x.l.v > 0 : so === 'saida' ? x.l.v < 0 : so === 'sugestao' ? x.origem === 'sugestao' : true)));
    const orig = { sistema: '<span class="tag s">sistema</span>', painel: '<span class="tag m">painel</span>', sugestao: '<span class="tag p">sugestão</span>', regra: '' };
    $q('#exTabela').innerHTML = `<p class="robo-meta">${vis.length} de ${comp.length} linhas.</p><table class="ex-tab"><thead><tr><th>Data</th><th>Histórico do banco</th><th class="num">Valor</th><th>Categoria</th><th>Histórico no Controle Celular</th><th>Filial</th></tr></thead><tbody>${vis.slice(0, 600).map(x =>
        `<tr class="${x.cat ? '' : 'ex-branco'}"><td>${X.dmy(x.l.d)}</td><td>${esc(x.l.h)}</td><td class="num ${x.l.v > 0 ? 'ok' : 'ba'}">${R(x.l.v)}</td><td>${esc(x.cat)}${x.mae && x.mae !== x.cat ? `<br><small>${esc(x.mae)}</small>` : ''} ${orig[x.origem] || ''}</td><td>${esc(x.hcc)}</td><td>${esc(x.filial)}</td></tr>`).join('')}</tbody></table>${vis.length > 600 ? '<p class="robo-meta">Mostrando as 600 primeiras. Use a busca para achar o resto.</p>' : ''}`;
    renderClaro();
    renderResultadoConc();
}
/** "De onde veio e para onde foi o dinheiro": tocar numa linha abre os lançamentos que estão dentro dela (pedido do usuário, 30/12/2026). */
const gruposAbertos = new Set();
function renderDinheiro() {
    const box = $q('#exDinheiro'), z = EX.dinheiro; if (!box || !z) return;
    const linha = x => {
        const conta = !x.cat && !x.mae && z.pistas.get(X.chaveLinha(x.l)), banco = x.l.h.replace(/\s+/g, ' ').trim(), nome = x.hcc && x.hcc !== x.cat ? x.hcc : '';
        const obs = conta ? `Parece ser: ${conta.hist} (em aberto no sistema, vence ${X.dmy(conta.venc).slice(0, 5)})`
            : [nome && banco, x.l.v < 0 && x.cat, x.origem === 'sugestao' && 'classificação sugerida'].filter(Boolean).join(' · ');
        return `<tr><td>${X.dmy(x.l.d).slice(0, 5)}</td><td>${esc(nome || banco)}${obs ? `<br><small>${esc(obs)}</small>` : ''}</td><td class="num">${R(Math.abs(x.l.v))}</td></tr>`;
    };
    const tabela = (lado, titulo, cls) => {
        const total = z[lado].reduce((t, g) => t + g.v, 0);
        return `<div class="wrap"><table class="ex-tab"><thead><tr><th>${titulo}</th><th class="num">Valor</th><th class="num">%</th></tr></thead><tbody>${z[lado].map(g => {
            const k = lado + '|' + g.nome, ab = gruposAbertos.has(k);
            return `<tr class="ex-grupo" role="button" tabindex="0" aria-expanded="${ab}" data-k="${esc(k)}" onclick="exAbrirGrupo(this)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();exAbrirGrupo(this)}">
                <td>${esc(g.nome)} <small>(${g.itens.length})</small></td><td class="num ${cls}">${R(g.v)}</td><td class="num"><small>${total ? (g.v / total * 100).toFixed(1).replace('.', ',') : 0}%</small></td></tr>`
                + (ab ? `<tr class="ex-dentro"><td colspan="3"><table class="ex-tab"><tbody>${g.itens.slice().sort((a, b) => Math.abs(b.l.v) - Math.abs(a.l.v)).map(linha).join('')}</tbody></table></td></tr>` : '');
        }).join('')}</tbody></table></div>`;
    };
    box.innerHTML = `<details class="ex-dias"${EX.dinheiroAberto ? ' open' : ''} ontoggle="exDinheiroAbriu(this.open)"><summary>De onde veio e para onde foi o dinheiro</summary>
        <p class="robo-meta">Toque em uma linha para ver os lançamentos que estão dentro dela, do maior para o menor.</p>
        <div class="grid two">${tabela('ent', 'Entrou por', 'ok')}${tabela('sai', 'Saiu para', 'ba')}</div></details>`;
}
raiz.exDinheiroAbriu = aberto => { EX.dinheiroAberto = aberto; };
raiz.exAbrirGrupo = tr => {
    const k = tr.dataset.k, box = $q('#exDinheiro'), rolagem = [...box.querySelectorAll('.wrap')].map(w => w.scrollTop);
    gruposAbertos.has(k) ? gruposAbertos.delete(k) : gruposAbertos.add(k);
    renderDinheiro();
    box.querySelectorAll('.wrap').forEach((w, i) => { w.scrollTop = rolagem[i] || 0; });   // a lista não pula ao abrir
    const novo = [...box.querySelectorAll('.ex-grupo')].find(x => x.dataset.k === k); if (novo) novo.focus({ preventScroll: true });
};
async function baixarCompleto() {
    if (!EX.completo || !EX.completo.length) return;
    const b = $q('#exBaixar'), rotulo = b.textContent; b.disabled = true; b.textContent = 'Montando o Excel…';
    try { await raiz.extratoExcel.baixar(EX.completo, EX.mes, nomeMes(EX.mes)); }
    catch (e) { console.error(e); baixarSimples(); } // sem a biblioteca do Excel bonito, baixa o modelo antigo
    finally { b.disabled = false; b.textContent = rotulo; }
}
function baixarSimples() {
    if (!EX.completo || !EX.completo.length) return;
    const ent = cent(EX.completo.filter(x => x.l.v > 0).reduce((t, x) => t + x.l.v, 0)), sai = cent(EX.completo.filter(x => x.l.v < 0).reduce((t, x) => t - x.l.v, 0));
    const linhas = [['DATA', ' HISTÓRICO DO BANCO', 'VALOR ', 'CATEGORIA MÃE ', 'CATEGORIA', 'Coluna1', ' HISTÓRICO DO CONTROLE CELULAR', 'FILIAIS ', '', '', '']];
    EX.completo.forEach((x, i) => {
        const r = [X.dmy(x.l.d), x.l.h, x.l.v, x.mae, x.cat, x.l.v > 0 ? 'ENTRADA' : 'SAÍDA', x.hcc, x.filial, '', '', ''];
        if (i === 0) { r[9] = 'ENTRADA'; r[10] = ent; } if (i === 1) { r[9] = 'SAÍDA'; r[10] = sai; } if (i === 2) { r[10] = cent(ent - sai); }
        linhas.push(r);
    });
    const ws = XLSX.utils.aoa_to_sheet(linhas); ws['!cols'] = [{ wch: 11 }, { wch: 48 }, { wch: 12 }, { wch: 28 }, { wch: 30 }, { wch: 9 }, { wch: 50 }, { wch: 22 }, { wch: 2 }, { wch: 9 }, { wch: 14 }];
    for (let i = 2; i <= linhas.length; i++) { const c = ws['C' + i]; if (c) c.z = '#,##0.00'; }
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'MES ' + EX.mes.slice(5, 7));
    XLSX.writeFile(wb, `EXTRATO COMPLETO ${EX.mes.slice(5, 7)}-${EX.mes.slice(0, 4)}.xlsx`);
}
function claroDetalhe(linhas) {
    const r = X.claroPrevisoes(linhas, EX.entradas, sdHojeX());
    if (!r.prev.length) return '';
    const S = { recebido: ['ok', 'Recebido'], diferenca: ['ba', 'Caiu com diferença'], atrasado: ['ba', 'Não caiu'], aberto: ['', 'No prazo'] };
    return `<h4 style="margin:14px 0 6px">Previsão por previsão</h4><div class="ex-cards">
        <div><small>Devia ter caído até hoje</small><b>${R(r.total.devia)}</b></div><div><small>Caiu (casado com a previsão)</small><b class="ok">${R(r.total.caiu)}</b></div>
        <div><small>Não caiu</small><b class="${r.total.atrasado ? 'ba' : 'ok'}">${R(r.total.atrasado)}</b></div><div><small>Ainda no prazo</small><b>${R(r.total.aberto)}</b></div></div>
        <table class="ex-tab"><thead><tr><th>Previsão no sistema</th><th>Vencimento</th><th class="num">Previsto</th><th>Caiu</th><th class="num">Diferença</th><th>Situação</th></tr></thead><tbody>${
        r.prev.slice().reverse().map(p => `<tr><td>${esc(p.hist)}</td><td>${X.dmy(p.venc)}</td><td class="num">${R(p.v)}</td>
        <td>${p.receb ? R(p.caiu) + ' em ' + X.dmy(p.receb) : p.naJanela ? `<small>sem pagamento desse valor; caiu ${R(p.naJanela)} da Claro nesse período</small>` : '—'}</td>
        <td class="num ${p.dif ? 'ba' : ''}">${p.receb ? R(p.dif) : '—'}</td><td class="${S[p.situacao][0]}">${S[p.situacao][1]}</td></tr>`).join('')}</tbody></table>`
        + (r.sobra.length ? `<p class="robo-meta">Caiu da Claro sem previsão no sistema: ${r.sobra.map(t => R(t.v) + ' em ' + X.dmy(t.d)).join(' · ')}.</p>` : '');
}
function renderClaro() {
    const de = $q('#exClaroDe').value || X.maisDias(EX.mes + '-01', -150), ate = $q('#exClaroAte').value || (ultimaData() || sdHojeX());
    if (!$q('#exClaroDe').value) $q('#exClaroDe').value = de; if (!$q('#exClaroAte').value) $q('#exClaroAte').value = ate;
    garantirMeses(mesesEntre(de, ate).filter(m => EX.lista.includes(m) && !EX.meses[m])).then(() => {
        const l = X.claro(linhasEntre(de, ate), EX.entradas, de, ate), temPrev = (EX.entradas || []).length > 0;
        const tot = l.reduce((t, x) => ({ p: t.p + x.previsto, r: t.r + x.recebido }), { p: 0, r: 0 });
        $q('#exClaro').innerHTML = l.length ? `<table class="ex-tab"><thead><tr><th>Mês</th><th class="num">Devia receber</th><th class="num">Recebido no banco</th><th class="num">Diferença</th></tr></thead><tbody>${l.map(x =>
            `<tr><td>${nomeMes(x.mes)}</td><td class="num">${temPrev ? R(x.previsto) + ` <small>(${x.nPrev})</small>` : '—'}</td><td class="num ok">${R(x.recebido)} <small>(${x.nRec})</small></td><td class="num ${temPrev ? (x.dif < -0.009 ? 'ba' : 'ok') : ''}">${temPrev ? (x.dif > 0.009 ? '+' : '') + R(x.dif) : '—'}</td></tr>`).join('')}
            <tr class="tot"><td>Total</td><td class="num">${temPrev ? R(tot.p) : '—'}</td><td class="num">${R(tot.r)}</td><td class="num">${temPrev ? R(cent(tot.r - tot.p)) : '—'}</td></tr></tbody></table>`
            + (temPrev ? claroDetalhe(linhasEntre(de, ate)) : '<p class="robo-meta">O "devia receber" aparece quando o robô ler as Outras receitas do Controle Celular (o P1, P2… lançados com a previsão). Ele lê junto com a próxima busca de contas.</p>')
            : '<p class="robo-meta">Nenhum pagamento da Claro no extrato guardado nesse período.</p>';
    });
}

// ===================== BAIXAS PELO EXTRATO (contas em aberto que o banco já pagou) =====================
/** Baixas pelo extrato (pedido do usuário em 24/12/2026): mostra as contas EM ABERTO no sistema que o banco já pagou
 *  e deixa o robô dar a baixa. "Certeza" vai em lote (um botão só); "dúvida", uma a uma, depois de você confirmar.
 *  Sempre com a opção de testar (abre e cancela) antes de gravar. Quem grava é o robô, com a Central aberta. */
function renderBaixas(b) {
    const box = $q('#exBaixas'); if (!box) return;
    const r = EX.baixasResultado, cont = res => (r && r.itens ? r.itens.filter(i => res.includes(i.resultado)).length : 0);
    const resumo = r && r.itens ? `<p class="robo-meta">Última rodada do robô (${r.modo === 'testar' ? 'teste, não gravou' : 'de verdade'}, ${dataHoraRobo(r.em)}): ${cont(['baixa'])} baixa(s) dada(s), ${cont(['teste'])} testada(s), ${cont(['pulei', 'duvida', 'erro'])} pulada(s). <a href="#" onclick="exVerBaixas();return false;">ver detalhes</a></p>` : '';
    if (!b.certezas.length && !b.duvidas.length) { box.innerHTML = resumo ? `<div class="card" style="margin:0 0 12px">${resumo}</div>` : ''; return; }
    const porque = x => x.motivo === 'nome' ? 'valor e data batem, mas o nome de quem o banco pagou não confere com a conta — pode ser coincidência'
        : x.motivo === 'multi' ? 'há mais de uma conta em aberto com esse valor perto do vencimento'
        : x.motivo === 'data' ? `valor igual, mas a data do banco está longe do vencimento (${X.dmy(x.conta.venc)})`
        : x.motivo === 'centavos' ? `valor quase igual: no sistema ${R(x.conta.valor)} (diferença ${R(Math.abs(cent(x.conta.valor) + x.l.v))})`
        : 'confira antes';
    const conta = c => `${esc(c.hist || '')} · venc. ${X.dmy(c.venc)} · ${R(c.valor)}${c.rat ? ' · rateada' : c.local ? ' · ' + esc(c.local) : ''}`;
    const linha = x => `<tr><td>${X.dmy(x.l.d)}</td><td>${esc(x.l.h)}</td><td class="num ba">${R(-x.l.v)}</td><td><small>${conta(x.conta)}</small></td>`;
    const certo = b.certezas.length ? `<h4 class="ok">✅ Baixas que o robô pode dar (tenho certeza) — ${b.certezas.length}</h4>
        <p class="robo-meta">Cada uma saiu do banco e tem <b>uma única</b> conta em aberto no sistema, com o mesmo valor, perto do vencimento <b>e o nome de quem o banco pagou conferindo</b>.</p>
        <div class="robo-acoes"><button onclick="exBaixarExtrato('testar')">🧪 Testar as ${b.certezas.length} (abre e cancela, não grava)</button>
        <button class="pri" onclick="exBaixarExtrato('gravar')">✅ Dar baixa de verdade nas ${b.certezas.length}</button></div>
        <table class="ex-tab"><thead><tr><th>Data no banco</th><th>Histórico do banco</th><th class="num">Valor</th><th>Conta no sistema (em aberto)</th><th></th></tr></thead><tbody>${
        b.certezas.map(x => linha(x) + `<td class="ex-acoes"><button onclick="exIgnorar('${esc(X.chaveLinha(x.l))}',true)" title="Não é essa conta / não é para baixar">Não é essa</button></td></tr>`).join('')}</tbody></table>` : '';
    const duv = b.duvidas.length ? `<h4 class="ba">❓ Para você confirmar antes da baixa — ${b.duvidas.length}</h4>
        <p class="robo-meta">Parece já ter sido paga, mas não tenho certeza. Se for a mesma conta, toque em <b>Dar baixa</b> que o robô baixa só essa.</p>
        <table class="ex-tab"><thead><tr><th>Data no banco</th><th>Histórico do banco</th><th class="num">Valor</th><th>Conta parecida (em aberto)</th><th>Por que conferir</th><th></th></tr></thead><tbody>${
        b.duvidas.map(x => linha(x) + `<td><small>${porque(x)}</small></td><td class="ex-acoes"><button class="pri" onclick="exBaixarExtrato('gravar','${esc(X.chaveLinha(x.l))}')">Dar baixa</button><button onclick="exIgnorar('${esc(X.chaveLinha(x.l))}',true)">Não é essa</button></td></tr>`).join('')}</tbody></table>` : '';
    box.innerHTML = `<div class="card" style="margin:0 0 12px;border-left:3px solid var(--ok,#2a9d4a)">${certo}${duv}<div id="exBaixasStatus" class="robo-meta"></div>${resumo}</div>`;
}
/** Manda o robô dar baixa: modo 'testar' (abre e cancela) ou 'gravar'. soChave = só aquela linha do banco (as dúvidas). */
raiz.exBaixarExtrato = async (modo, soChave) => {
    const b = EX.baixas; if (!b) return;
    const testar = modo === 'testar';
    const itens = soChave ? [...b.certezas, ...b.duvidas].filter(x => X.chaveLinha(x.l) === soChave) : b.certezas;
    if (!itens.length) return alert('Nada para baixar.');
    const quem = itens.length === 1 ? `a conta "${itens[0].conta.hist}" (${R(itens[0].conta.valor)})` : `${itens.length} conta(s) com certeza`;
    const msg = testar ? `TESTE: o robô vai abrir ${quem} no Controle Celular e CANCELAR sem gravar. Serve só para você ver. Continuar?`
        : `O robô vai DAR BAIXA em ${quem} no Controle Celular — isso GRAVA o pagamento no sistema. Continuar?`;
    if (!confirm(msg)) return;
    const itensCmd = itens.map(x => ({ chave: X.chaveLinha(x.l), historico: x.conta.hist, venc: X.dmy(x.conta.venc), valor: x.conta.valor,
        local: x.conta.local || '', rat: x.conta.rat ? 1 : 0, pagoDia: x.l.d, valorPago: cent(-x.l.v), dBanco: x.l.d, hBanco: x.l.h }));
    const ligado = typeof sdLigado === 'function' && sdLigado();
    try {
        await gravar('robo_baixas_extrato_comando', { em: new Date().toISOString(), testar, por: 'extrato', itens: itensCmd, ligar: !ligado });
        if (!ligado && typeof ligarRobo === 'function') await ligarRobo('lancar_saidas');
        notificar('info', testar ? 'Teste de baixa pedido' : 'Baixa pelo extrato pedida', `${itens.length} conta(s) enviada(s) ao robô${testar ? ' (teste, não grava)' : ''}.`);
        const st = $q('#exBaixasStatus'); if (st) st.textContent = `⏳ Pedido enviado ao robô (${testar ? 'teste' : 'baixa de verdade'}). Acompanhe pela tela do Controle Celular e pela aba Notificações; o resultado aparece aqui quando terminar.`;
    } catch (e) { alert('Não consegui enviar o pedido: ' + e.message); }
};
raiz.exVerBaixas = () => {
    const r = EX.baixasResultado; if (!r || !r.itens) return;
    alert(`Baixas pelo extrato (${r.modo === 'testar' ? 'teste, não gravou' : 'de verdade'}):\n\n` + r.itens.map(i => `• ${i.historico || ''} — ${i.resultado}: ${i.motivo || ''}`).join('\n'));
};

// ===================== SAÍDAS NÃO LOCALIZADAS (aba Saídas) =====================
function renderSaidasFaltam() {
    const box = $q('#exSaidasBox'); if (!box) return;
    if (!EX.lista.length) { $q('#exSaidasLista').innerHTML = '<p class="robo-meta">Suba o extrato do banco na aba <b>Extrato</b> para ver aqui as saídas que não estão no Controle Celular.</p>'; return; }
    const ate = $q('#exSdAte').value || ultimaData(), de = $q('#exSdDe').value || [X.maisDias(ate, -14), primeiraData()].sort()[1];
    if (!$q('#exSdDe').value) $q('#exSdDe').value = de; if (!$q('#exSdAte').value) $q('#exSdAte').value = ate;
    garantirMeses(mesesEntre(X.maisDias(de, -5), ate).filter(m => EX.lista.includes(m) && !EX.meses[m])).then(() => {
        const c = conferencia(de, ate);
        const baixas = X.conferirBaixas(c.saidas.faltam, EX.contas, EX.marcas);   // contas em aberto que o banco já pagou
        const idBaixa = new Set([...baixas.certezas, ...baixas.duvidas].map(b => X.chaveLinha(b.l)));
        EX.baixas = baixas; renderBaixas(baixas);
        const f = c.saidas.faltam.filter(l => !idBaixa.has(X.chaveLinha(l))).sort((a, b) => b.d.localeCompare(a.d) || a.o - b.o);
        const ign = c.linhas.filter(l => l.v < 0 && EX.marcas[X.chaveLinha(l)] && EX.marcas[X.chaveLinha(l)].acao === 'ignorar');
        const tot = f.reduce((t, l) => t - l.v, 0), sis = EX.contasInfo;
        $q('#exSdResumo').textContent = `${f.length} saída(s) do banco sem lançamento no Controle Celular de ${X.dmy(de)} a ${X.dmy(ate)}, total ${R(tot)}. ` +
            `${c.saidas.achadas.length} localizada(s).` + (sis ? ` Contas do sistema lidas em ${dataHoraRobo(sis.em)}.` : ' O robô ainda não leu as contas do sistema.');
        EX.faltamSaidas = f;
        // resumo por dia (pedido do usuário em 23/12/2026): saber de que dia está faltando lançar
        const porDia = {};
        const dd = d => porDia[d] = porDia[d] || { banco: 0, sistema: 0, painel: 0, faltam: 0, vFaltam: 0 };
        c.saidas.achadas.forEach(a => { const x = dd(a.l.d); x.banco++; a.contas.every(k => k.fonte === 'sistema') ? x.sistema++ : x.painel++; });
        f.forEach(l => { const x = dd(l.d); x.banco++; x.faltam++; x.vFaltam -= l.v; });
        $q('#exSdDias').innerHTML = Object.keys(porDia).length ? `<details class="ex-dias" ${f.length ? 'open' : ''}><summary>Resumo por dia: ${Object.values(porDia).filter(x => x.faltam).length} dia(s) com saída faltando</summary>
            <table class="ex-tab"><thead><tr><th>Dia</th><th class="num">Saídas no banco</th><th class="num">No sistema</th><th class="num">Só no painel</th><th class="num">Faltam</th><th></th></tr></thead><tbody>${
            Object.keys(porDia).sort().reverse().map(d => { const x = porDia[d]; return `<tr><td>${X.dmy(d)}</td><td class="num">${x.banco}</td><td class="num">${x.sistema}</td><td class="num">${x.painel || '—'}</td>
            <td class="num ${x.faltam ? 'ba' : 'ok'}">${x.faltam ? x.faltam + ' · ' + R(x.vFaltam) : '✅'}</td><td><small>${x.faltam ? 'falta lançar' : x.painel ? 'robô ainda vai lançar' : 'completo'}</small></td></tr>`; }).join('')}</tbody></table></details>` : '';
        $q('#exSaidasLista').innerHTML = f.length ? `<table class="ex-tab"><thead><tr><th>Data no banco</th><th>Histórico do banco</th><th class="num">Valor</th><th>Sugestão</th><th></th></tr></thead><tbody>${f.map((l, i) => {
            const ap = EX.aprendizado && EX.aprendizado[X.chaveAprender(l.h)];
            return `<tr><td>${X.dmy(l.d)}</td><td>${esc(l.h)}</td><td class="num ba">${R(-l.v)}</td><td><small>${ap && ap[5] >= 0.6 ? esc(ap[2] || ap[1]) : ''}</small></td>
            <td class="ex-acoes"><button class="pri" onclick="exLancarSaida(${i})">Lançar</button><button onclick="exIgnorar('${esc(X.chaveLinha(l))}',true)" title="Não é para lançar">Ignorar</button></td></tr>`; }).join('')}</tbody></table>`
            : '<p class="robo-meta">✅ Todas as saídas do banco nesse período estão no Controle Celular (ou no painel esperando o robô).</p>';
        $q('#exSaidasIgn').innerHTML = ign.length ? `<details class="sm-grupo"><summary>Ignoradas (${ign.length})</summary>${ign.map(l => `<div class="sm-ja"><span>${X.dmy(l.d)} · ${esc(l.h)} <small>${R(-l.v)} ${esc(EX.marcas[X.chaveLinha(l)].motivo || '')}</small></span><button onclick="exDesfazer('${esc(X.chaveLinha(l))}')">Voltar</button></div>`).join('')}</details>` : '';
    });
}
/** Abre a mesma tela do lançamento pelo print, já com data, valor e favorecido; falta só o histórico. */
raiz.exLancarSaida = i => {
    const l = (EX.faltamSaidas || [])[i]; if (!l) return;
    const nome = l.h.replace(/^(PIX ENVIADO|PAGAMENTO DE BOLETO OUTROS BANCOS|PAGAMENTO DE BOLETO|TED ENVIADA|PAGAMENTO)\s*/i, '').replace(/\d{6,}/g, '').trim();
    if (typeof raiz.spDoExtrato === 'function') raiz.spDoExtrato({ valor: cent(-l.v), data: l.d, recebedor: nome, historicoBanco: l.h });
};

// ===================== PIX (aba Lançamentos Manuais) =====================
const pixAbertos = new Set();   // dias abertos continuam abertos depois de justificar
function pixDia(d) {
    const hora = p => { const h = String(p.dataHora || '').slice(11, 16); return X.dmy(X.dataDe(p.dataHora || p.dataVenda)) + (h ? ' ' + h : ''); };
    const semana = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][new Date(d.dia + 'T12:00:00').getDay()], dif = cent(d.recebido - d.lancado);
    const bloco = (titulo, l, linha) => l.length ? `<h5>${titulo} (${l.length})</h5><div class="wrap"><table class="ex-tab"><tbody>${l.map(linha).join('')}</tbody></table></div>` : '';
    const chave = x => esc(X.chaveLinha(x.l));
    return `<details class="ex-pixdia${d.pendentes ? '' : ' certo'}" data-dia="${d.dia}"${pixAbertos.has(d.dia) ? ' open' : ''}><summary>
        <span class="dt"><b>${X.dmy(d.dia)}</b><small>${semana}</small></span>
        <span><small>Recebido no banco</small><b class="ok">${R(d.recebido)}</b><small>${d.n} PIX</small></span>
        <span><small>Lançado</small><b>${R(d.lancado)}</b><small>${d.nLancado} PIX</small></span>
        <span><small>Diferença</small><b class="${Math.abs(dif) < 0.01 ? 'ok' : 'ba'}">${R(dif)}</b></span>
        <span class="st ${d.pendentes ? 'ba' : 'ok'}">${d.pendentes ? '⚠️ ' + d.pendentes + ' para justificar' : '✅ tudo explicado'}</span></summary>
        ${bloco('⚠️ Caiu e não foi lançado', d.falta, x => `<tr><td>${esc(x.l.h)}</td><td class="num ok">${R(x.l.v)}</td><td class="ex-acoes"><button class="pri" onclick="exJustificarBanco('${chave(x)}')">Justificar</button></td></tr>`)}
        ${bloco('⚠️ Lançado e não caiu no banco', d.naoCaiu, x => `<tr><td>${esc(x.p.loja || '—')} <small>${hora(x.p)}</small></td><td class="num ba">${R(x.p.valor)}</td><td class="ex-acoes"><button onclick="exEditarPix(${esc(JSON.stringify(x.p.id))})">Loja/data</button><button class="pri" onclick="exJustificarPix(${esc(JSON.stringify(String(x.p.id)))})">Justificar</button></td></tr>`)}
        ${bloco('✅ Já sabemos: caiu e está lançado', d.sabe, x => `<tr><td>${esc(x.p.loja || 'Sem loja')} <small>${hora(x.p)}</small></td><td><small>${esc(x.l.h)}</small></td><td class="num ok">${R(x.l.v)}</td></tr>`)}
        ${bloco('📝 Justificados', d.justificados.concat(d.naoCaiuOk), x => `<tr><td>${x.l ? esc(x.l.h) : esc(x.p.loja || '—') + ' <small>não caiu no banco</small>'}</td><td><small>${esc(x.motivo || 'sem motivo escrito')}</small></td><td class="num">${R(x.l ? x.l.v : x.p.valor)}</td><td class="ex-acoes"><button onclick="exDesfazer('${x.l ? chave(x) : 'pix:' + esc(String(x.p.id))}')">Voltar</button></td></tr>`)}
    </details>`;
}
raiz.exJustificarBanco = async k => {
    const motivo = prompt('O que é este PIX? (ex.: reembolso, transferência do chefe, cliente da loja tal)', '');
    if (motivo === null) return;
    if (!motivo.trim()) return alert('Escreva a justificativa para poder salvar.');
    await marcar(k, { acao: 'ignorar', motivo: motivo.trim() }); renderTudo();
};
function renderPixConf() {
    if (!$q('#exPixBox')) return;
    if (!EX.lista.length) { $q('#exPixConteudo').innerHTML = '<p class="robo-meta">Suba o extrato do banco na aba <b>Extrato</b> para conferir os PIX.</p>'; return; }
    const ate = $q('#exPixAte').value || ultimaData(), de = $q('#exPixDe').value || (ate.slice(0, 7) + '-01');
    if (!$q('#exPixDe').value) $q('#exPixDe').value = de; if (!$q('#exPixAte').value) $q('#exPixAte').value = ate;
    garantirMeses(mesesEntre(de, ate).filter(m => EX.lista.includes(m) && !EX.meses[m])).then(() => {
        const c = conferencia(de, ate).pix, sob = c.sobrando.filter(x => !x.ignorado);
        const nr = c.naoRecebidos.filter(x => !x.justificado);
        const tS = sob.reduce((t, x) => t + x.l.v, 0), tN = nr.reduce((t, x) => t + cent(x.p.valor), 0);
        $q('#exPixConteudo').innerHTML = `<div class="ex-cards"><div><small>Batem com o lançado</small><b class="ok">${c.achados.length}</b><span>PIX</span></div>
            <div><small>Sobrando na conta</small><b class="${sob.length ? 'ba' : 'ok'}">${R(tS)}</b><span>${sob.length} PIX sem lançamento</span></div>
            <div><small>Lançados e não recebidos</small><b class="${nr.length ? 'ba' : 'ok'}">${R(tN)}</b><span>${nr.length} PIX</span></div></div>
        <h4>Dia a dia</h4><p class="robo-meta">Toque no dia para ver as transações e justificar cada uma.</p>${X.pixPorDia(c).map(pixDia).join('') || '<p class="robo-meta">Nenhum PIX neste período.</p>'}`;
        $q('#exPixConteudo').querySelectorAll('details[data-dia]').forEach(e => { e.ontoggle = () => { e.open ? pixAbertos.add(e.dataset.dia) : pixAbertos.delete(e.dataset.dia); }; });
    });
}

// ===================== DEPÓSITOS (aba Fluxo de Caixa) e DIMO/PARCELEX (aba Painel Financeiro) =====================
function renderDepConf() {
    if (!$q('#exDepBox')) return;
    if (!EX.lista.length) { $q('#exDepConteudo').innerHTML = '<p class="robo-meta">Suba o extrato do banco na aba <b>Extrato</b> para ver os depósitos que caíram na conta.</p>'; return; }
    const ate = ultimaData(), de = X.maisDias(ate, -60);
    garantirMeses(mesesEntre(de, ate).filter(m => EX.lista.includes(m) && !EX.meses[m])).then(() => {
        const c = conferencia(de, ate).dep; EX.depSemLoja = c.semLoja;
        $q('#exDepConteudo').innerHTML = c.semLoja.length ? `<p class="robo-meta">Caíram na conta e ainda não têm loja. Diga de qual loja e de qual dia é: o depósito entra no caixa do painel.</p><table class="ex-tab"><tbody>${c.semLoja.map((l, i) =>
            `<tr><td>${X.dmy(l.d)}</td><td>${esc(l.h)}</td><td class="num ok">${R(l.v)}</td><td class="ex-acoes"><select id="exDepLoja${i}"><option value="">Loja…</option>${(typeof lojasNomes !== 'undefined' ? lojasNomes : []).map(n => `<option>${esc(n)}</option>`).join('')}</select><input type="date" id="exDepData${i}" value="${l.d}"><button class="pri" onclick="exDepSalvar(${i})">Salvar</button><button onclick="exIgnorar('${esc(X.chaveLinha(l))}',true)">Ignorar</button></td></tr>`).join('')}</tbody></table>`
            : `<p class="robo-meta">✅ Todos os ${c.ok.length} depósito(s) em dinheiro dos últimos 60 dias já estão no caixa do painel.</p>`;
    });
}
raiz.exDepSalvar = i => {
    const l = (EX.depSemLoja || [])[i], loja = $q('#exDepLoja' + i).value, data = $q('#exDepData' + i).value;
    if (!l || !loja || !data) return alert('Escolha a loja e o dia do depósito.');
    depositos.push({ loja, data, valor: cent(l.v) }); persist('depositos_caixa', depositos);
    notificar('ok', 'Depósito com loja', `${loja}: ${R(l.v)} de ${X.dmy(data)} entrou no caixa do painel.`);
    renderDepConf(); if (typeof renderFluxo === 'function' && currentAba === 'fluxo') renderFluxo();
};
/** A DIMO entra sozinha pelo extrato (pedido do usuário em 24/12/2026: sem aprovar, sem repetir; só a DIMO). Roda ao abrir as
 *  abas do extrato e logo depois de subir o extrato ou a planilha da conciliação. Grava na lista "recebimentos_manuais", que o
 *  robô de baixas também lê; o que estava repetido vai para "recebimentos_repetidos" (cópia: nada se perde). */
let acertando = null;
function acertarFin() {
    return acertando = acertando || acertarFin_().then(r => { EX.finErro = ''; return r; }, e => { console.warn('DIMO pelo extrato', e); EX.finErro = e.message || String(e); return null; }).finally(() => { acertando = null; });
}
async function acertarFin_() {
    if (!sb) return null;
    if (!EX.lista.length) await carregarLista();
    if (!EX.lista.length) return null;
    await garantirMeses(EX.lista.slice(-3));
    // lê de novo do banco de dados: outro aparelho pode ter mudado a lista
    const [a, b] = await Promise.all([sb.from('app_state').select('key,value').in('key', ['recebimentos_manuais', 'metas_financeiras', 'vendas_dimo', 'extrato_marcas']),
        sb.from('app_state').select('key,value').like('key', 'aba:6.%')]);
    if (a.error || b.error) throw new Error((a.error || b.error).message);
    const v = {}; (a.data || []).forEach(r => { v[r.key] = r.value; });
    EX.marcas = v.extrato_marcas || {};
    const guard = { metas_financeiras: v.metas_financeiras || {}, vendas_dimo: v.vendas_dimo || {} }, metas = guard.metas_financeiras;
    const r = EX.fin = X.acertarDimo(Object.values(EX.meses).flat(), ((b.data || [])[0] || {}).value || [], v.recebimentos_manuais || [], EX.marcas, metas);
    if (!r.mudou) return r;
    if (r.repetidos.length) {
        const c = await ler('recebimentos_repetidos'), em = new Date().toISOString();
        await gravar('recebimentos_repetidos', ((c && c.value) || []).concat(r.repetidos.map(x => ({ ...x.m, meta: metas['m_' + x.m.id] || null, tirado_em: em }))));
    }
    // a loja e o mês escolhidos à mão acompanham o recebimento para a chave em que ele ficou
    const mudou = new Set(), pagas = new Set(typeof bxPagas === 'function' ? bxPagas().map(i => String(i.id || '')) : []);
    r.trocados.concat(r.repetidos).forEach(x => {
        const de = 'm_' + x.m.id;
        Object.entries(guard).forEach(([k, o]) => {
            if (o[de] === undefined) return;
            const vale = k !== 'metas_financeiras' || o[de].loja || (o[de].mesRef && o[de].mesRef !== String(x.m.data).slice(0, 7));
            if (x.para && x.para !== de && vale && o[x.para] === undefined) o[x.para] = o[de];
            delete o[de]; mudou.add(k);
        });
        if (x.para && pagas.has(de)) { metas[x.para] = { ...(metas[x.para] || {}), antes: de }; mudou.add('metas_financeiras'); }   // já tinha baixa do robô: continua verde
    });
    await gravar('recebimentos_manuais', r.lista);
    for (const k of mudou) await gravar(k, guard[k]);
    Object.entries({ recebimentos_manuais: r.lista, ...guard }).forEach(([k, x]) => { STATE[k].set(x); store.set(k, JSON.stringify(x)); });
    const soma = l => R(l.reduce((t, x) => t + (+x.valor || 0), 0));
    if (r.entraram.length) await notificar('ok', 'DIMO pelo extrato', `${r.entraram.length} recebimento(s) do banco entraram sozinhos no Painel Financeiro: ${soma(r.entraram)}.`);
    if (r.repetidos.length) await notificar('info', 'Recebimentos repetidos retirados', `${r.repetidos.length} lançamento(s) à mão repetiam um TED que já estava no Painel Financeiro (${soma(r.repetidos.map(x => x.m))}). Ficou guardada uma cópia.`);
    if (currentAba === 'fin' && typeof renderFinanceiras === 'function') renderFinanceiras();
    return r;
}
raiz.exAcertarFin = acertarFin;
function renderFinConf() {
    if (!$q('#exFinBox')) return;
    const el = $q('#exFinConteudo'), r = EX.fin, p = t => `<p class="robo-meta">${t}</p>`;
    if (!EX.lista.length) { el.innerHTML = p('Suba o extrato do banco na aba <b>Extrato</b>: os recebimentos da DIMO entram aqui sozinhos.'); return; }
    if (!r) { el.innerHTML = p(EX.finErro ? 'Não consegui conferir com o extrato agora: ' + esc(EX.finErro) : 'Conferindo com o extrato…'); return; }
    const soma = l => R(l.reduce((t, x) => t + (+x.valor || x.v || 0), 0));
    const ate = ultimaData(); EX.finFora = X.conferirFinanceiras(linhasEntre(X.maisDias(ate, -60), ate), typeof T === 'function' && D ? T(6) : [], recebManuais, EX.marcas).fora.filter(l => X.tipo(l) === 'parcelex');
    const tab = l => `<table class="ex-tab"><tbody>${l.join('')}</tbody></table>`, lin = (d, f, v, acao) => `<tr><td>${X.dmy(d)}</td><td>${f}</td><td class="num">${R(v)}</td><td class="ex-acoes">${acao}</td></tr>`;
    el.innerHTML = p(`✅ Tudo o que a DIMO pagou no banco está no painel, uma vez só: <b>${r.banco.n} recebimento(s), ${R(r.banco.v)}</b>, no extrato de ${X.dmy(r.banco.de)} a ${X.dmy(r.banco.ate)}. Quando você sobe o extrato, eles entram sozinhos: não precisa aprovar nem lançar à mão.`)
        + (r.entraram.length ? p(`➕ Entraram agora: ${r.entraram.length} recebimento(s), ${soma(r.entraram)}.`) : '')
        + (r.repetidos.length ? p(`🧹 Tirei agora ${r.repetidos.length} lançamento(s) à mão que repetiam o mesmo TED (${soma(r.repetidos.map(x => x.m))}). Ficou guardada uma cópia.`) : '')
        + (r.semBanco.length ? '<h4>Lançados à mão que não estão no extrato</h4>' + tab(r.semBanco.map(m => lin(m.data, esc(m.financeira), +m.valor, `<button onclick="removerRecebimento('${esc(m.id)}')">Excluir</button>`))) : '')
        + (r.sobraPlanilha.length ? '<h4>Na planilha da conciliação, mas não no extrato</h4>' + tab(r.sobraPlanilha.map(x => lin(x.d, x.f.toUpperCase(), x.v, ''))) : '')
        + (r.ignorados.length ? `<details class="ex-dias"><summary>${r.ignorados.length} que você mandou ignorar (${soma(r.ignorados)})</summary>${tab(r.ignorados.map((l, i) => lin(l.d, 'DIMO', l.v, `<button onclick="exFinVoltar(${i})">Voltar para o painel</button>`)))}</details>` : '')
        + (EX.finFora.length ? '<h4>Parcelex no banco, fora do painel</h4>' + p('Toque em Incluir para lançar o recebimento. Depois dê a baixa pela aba <b>Baixas do Robô</b>.') + tab(EX.finFora.map((l, i) =>
            lin(l.d, 'PARCELEX', l.v, `<button class="pri" onclick="exFinIncluir(${i})">Incluir</button><button onclick="exIgnorar('${esc(X.chaveLinha(l))}',true)">Ignorar</button>`))) : '');
}
raiz.exFinIncluir = i => {
    const l = (EX.finFora || [])[i]; if (!l || typeof abrirRecebimento !== 'function') return;
    abrirRecebimento(); $q('#rcData').value = l.d; $q('#rcMesRef').value = l.d.slice(0, 7); $q('#rcFin').value = 'PARCELEX'; $q('#rcValor').value = cent(l.v).toFixed(2);
    if ($q('#rcFin').onchange) $q('#rcFin').onchange();
};
/** Tirar do painel um recebimento que está no extrato: a linha do banco fica marcada como ignorada (dá para voltar). */
raiz.exFinTirar = async id => {
    const m = recebManuais.find(x => x.id === id); if (!m) return;
    const l = Object.values(EX.meses).flat().find(x => x.d === m.data && X.tipo(x) === String(m.financeira).toLowerCase() && cent(x.v) === cent(m.valor) && !EX.marcas[X.chaveLinha(x)]);
    if (!l) return alert('Ainda estou lendo o extrato guardado. Tente de novo em alguns segundos.');
    const motivo = prompt(`Este recebimento de ${R(m.valor)} está no extrato do banco. Por que tirar do painel?`, ''); if (motivo === null) return;
    await marcar(X.chaveLinha(l), { acao: 'ignorar', motivo }); await acertarFin(); renderTudo();
};
raiz.exFinVoltar = async i => { const l = EX.fin && EX.fin.ignorados[i]; if (!l) return; await marcar(X.chaveLinha(l), null); await acertarFin(); renderTudo(); };
/** Lançamento à mão: diz se o TED já está no extrato ('tem'), se o usuário mandou ignorar ('ignorado') ou se o extrato daquele dia não tem esse valor ('nao'). */
raiz.exFinNoExtrato = (d, fin, valor) => {
    const l = Object.values(EX.meses).flat(), iguais = l.filter(x => x.d === d && X.tipo(x) === fin.toLowerCase() && cent(x.v) === cent(valor));
    if (iguais.length) return iguais.every(x => (EX.marcas[X.chaveLinha(x)] || {}).acao === 'ignorar') ? 'ignorado' : 'tem';
    return l.some(x => x.d === d) && l.some(x => x.d > d) ? 'nao' : '';
};

// ===================== CONTROLE DIMO (aba Painel Financeiro) =====================
async function dadosDimo() {
    const [dv, cc, pv] = await Promise.all(['dimo_vendas', 'cc_dimo', 'robo_previsao'].map(k => ler(k)));
    const guard = (dv && dv.value) || { itens: {} }, itens = { ...(guard.itens || {}) };
    let novas = 0;   // a previsão de cada noite traz a lista da DIMO: junta ao que já estava guardado
    ((pv && pv.value && pv.value.dimo && pv.value.dimo.vendas) || []).forEach(x => { const k = `${x.a}|${x.id}|${cent(x.v).toFixed(2)}`; if (!itens[k]) { itens[k] = x; novas++; } });
    if (novas) { try { await gravar('dimo_vendas', { em: new Date().toISOString(), itens }); } catch (e) { console.warn(e); } }
    return { dimo: Object.values(itens), cc: Object.values(((cc && cc.value) || {}).itens || {}), ccEm: cc && cc.value && cc.value.em, ccAte: cc && cc.value && cc.value.ate, dvEm: pv && pv.value && pv.value.gerado_em };
}
const SIT = { recebido: ['ok', 'Recebido'], atrasado: ['ba', 'Atrasado'], areceber: ['', 'A receber'] };
async function renderDimo() {
    if (!$q('#exDimoBox')) return;
    let d; try { d = await dadosDimo(); } catch (e) { $q('#exDimoConteudo').textContent = 'Não consegui ler: ' + e.message; return; }
    const datas = d.dimo.map(x => x.a).concat(d.cc.map(x => x.data)).sort(), de = datas[0] || sdHojeX();
    await garantirMeses(mesesEntre(de, ultimaData() || sdHojeX()).filter(m => EX.lista.includes(m) && !EX.meses[m]));
    const ate = ultimaData(), banco = linhasEntre(de, ate || de), r = X.conferirDimo(d.dimo, d.cc, banco, sdHojeX(), ate, d.ccAte);
    EX.dimo = r;
    const f = $q('#exDimoFiltro').value, vis = r.itens.filter(x => !f || (f === 'dif' ? x.difSistema || x.origem === 'dimo' || x.difBanco : x.situacao === f)).slice().reverse();
    const orig = x => x.origem === 'dimo' ? '<br><small class="ba">não está no sistema</small>' : x.origem === 'sistema' ? '<br><small>não veio na lista da DIMO</small>' : x.origem === 'naolido' ? '<br><small>sistema ainda não lido</small>' : '';
    const junto = x => !x.junto ? '' : `<br><small>${x.junto.vendas > 1 ? `pago junto: ${x.junto.vendas} vendas, ${R(x.junto.total)}` : 'pago'}${x.junto.teds > 1 ? ` em ${x.junto.teds} TEDs` : ''}</small>`;
    $q('#exDimoConteudo').innerHTML = `<div class="ex-cards">
        <div><small>Atrasado</small><b class="${r.total.nAtrasado ? 'ba' : 'ok'}">${R(r.total.atrasado)}</b><span>${r.total.nAtrasado} venda(s) já deviam ter caído</span></div>
        <div><small>A receber</small><b>${R(r.total.areceber)}</b><span>ainda no prazo</span></div>
        ${(() => { const ac = r.acumulado, falta = cent(ac.devia - ac.caiu); return ac.ate ? `<div><small>Caiu de ${X.dmy(ac.de).slice(0, 5)} a ${X.dmy(ac.ate).slice(0, 5)}</small><b class="${falta > 0.05 ? 'ba' : 'ok'}">${R(ac.caiu)}</b><span>devia ter caído ${R(ac.devia)}${Math.abs(falta) <= 0.05 ? ' · bate' : falta > 0 ? ' · falta ' + R(falta) : ' · ' + R(-falta) + ' a mais'}</span></div>` : ''; })()}
        <div><small>Sistema × DIMO</small><b class="${r.total.nDif + r.total.nSoDimo ? 'ba' : 'ok'}">${r.total.nDif + r.total.nSoDimo}</b><span>${r.total.nDif} com valor diferente · ${r.total.nSoDimo} sem lançamento no sistema</span></div></div>
      <p class="robo-meta">Vendas da DIMO lidas em ${d.dvEm ? dataHoraRobo(d.dvEm) : '—'} · Controle Celular lido até ${X.dmy(d.ccAte) || '—'}, em ${d.ccEm ? dataHoraRobo(d.ccEm) : '—'} (atualiza quando o robô de baixas roda) · banco até ${X.dmy(ate) || '—'}. Previsto = assinatura + 4 dias, no próximo dia útil. A baixa sai só pelo extrato: se a DIMO paga depois ou junta vendas e o valor acumulado bate, todas ficam recebidas com o dia em que o dinheiro entrou.</p>
      ${r.semVenda.length ? `<p class="ex-alerta">⚠️ Caiu da DIMO e não achei a venda: ${r.semVenda.map(t => `${X.dmy(t.d)} ${R(t.v)}`).join('; ')}.</p>` : ''}
      ${(() => { const pl = X.dimoPorLoja(r.itens.filter(x => x.origem !== 'antigo')); return pl.length ? `<h4 style="margin:12px 0 6px">Por loja</h4><div class="wrap"><table class="ex-tab"><thead><tr><th>Loja</th><th class="num">Lançado no sistema</th><th class="num">Ticket médio</th><th class="num">Recebido</th><th class="num">Falta receber</th><th>Situação</th></tr></thead><tbody>${pl.map(o => `<tr>
        <td>${esc(o.loja)}</td><td class="num">${o.qSis} · ${R(o.vSis)}</td><td class="num">${R(o.ticket)}</td><td class="num ok">${o.qRec} · ${R(o.vRec)}</td>
        <td class="num ${o.qFalta ? 'ba' : 'ok'}">${o.qFalta ? o.qFalta + ' · ' + R(o.vFalta) : '✅'}</td>
        <td><small>${o.ultimoOk ? 'recebido até as vendas de ' + X.dmy(o.ultimoOk) : ''}${o.pend.length ? (o.ultimoOk ? '; ' : '') + 'pendente: ' + [...new Set(o.pend.map(x => X.dmy(x.data).slice(0, 5)))].join(', ') : ''}${o.difs ? ` · ${o.difs} com diferença pequena (provável erro de lançamento)` : ''}</small></td></tr>`).join('')}</tbody></table></div>` : ''; })()}
      <details class="ex-dias"><summary>Ver venda a venda</summary>
      <table class="ex-tab"><thead><tr><th>Venda</th><th>Loja</th><th>Atend.</th><th class="num">DIMO paga</th><th class="num">No sistema</th><th>Previsto</th><th>Recebido</th><th>Situação</th></tr></thead><tbody>${vis.map(x => `<tr>
        <td>${X.dmy(x.data)}</td><td>${esc(x.loja)}${orig(x)}</td><td>${esc(x.os || '—')}</td><td class="num">${x.origem === 'sistema' || x.origem === 'antigo' ? '—' : R(x.v)}</td>
        <td class="num ${x.difSistema ? 'ba' : ''}">${x.vSistema === null ? '—' : R(x.vSistema)}${x.difSistema ? `<br><small>${x.difSistema > 0 ? 'DIMO paga ' + R(x.difSistema) + ' a mais' : 'DIMO paga ' + R(-x.difSistema) + ' a menos'}</small>` : ''}</td>
        <td>${X.dmy(x.prev)}</td><td>${x.receb ? X.dmy(x.receb) + (x.difBanco ? `<br><small class="ba">caiu ${R(x.vReceb)}</small>` : '') + (x.recebPor ? ' <small>(baixa no sistema)</small>' : '') + (x.atraso ? `<br><small>${x.atraso} dia(s) útil(eis) depois</small>` : '') + junto(x) : '—' + (x.baixaSemBanco ? `<br><small class="ba">no sistema tem baixa em ${X.dmy(x.baixaSemBanco)}, mas não achei no extrato</small>` : '')}</td>
        <td class="${SIT[x.situacao][0]}">${SIT[x.situacao][1]}${x.situacao === 'areceber' && x.prev === sdHojeX() ? ' <small>(previsto para hoje)</small>' : ''}${x.situacao === 'atrasado' ? ` <small>(${x.atraso} dia(s) útil(eis))</small>` : ''}</td></tr>`).join('')}</tbody></table></details>`;
    $q('#exDimoCobrar').disabled = !r.total.nAtrasado;
    // o Detalhamento por filial usa estas lojas para os recebimentos sem loja ("Pendente")
    const sinal = JSON.stringify(r.teds);
    if (EX.dimoSinal !== sinal && currentAba === 'fin' && typeof renderFinanceiras === 'function') { EX.dimoSinal = sinal; renderFinanceiras(); }
}
/** Loja(s) de um recebimento da DIMO (dia e valor do banco), pelo Controle DIMO: [{ loja, v, q }]. Um TED pode juntar vendas de
 *  várias lojas. "n" = qual deles, quando há recebimentos iguais no mesmo dia. */
raiz.exDimoPartes = (ymd, valor, n) => {
    const ts = ((EX.dimo && EX.dimo.teds) || []).filter(t => t.d === ymd && Math.abs(t.v - valor) < 0.01 && t.partes.length), t = ts[Math.min(n || 0, ts.length - 1)];
    if (!t) return null;
    const p = {}; t.partes.forEach(x => { const o = p[x.loja] = p[x.loja] || { loja: x.loja, v: 0, q: 0 }; o.v = cent(o.v + x.v); o.q += x.q; });
    return Object.values(p);
};
raiz.exDimoCobranca = async () => {
    const r = EX.dimo; if (!r) return; const a = r.itens.filter(x => x.situacao === 'atrasado');
    const t = `*DIMO – pagamentos em atraso (${X.dmy(sdHojeX())})*\n\n` + a.map(x => `• Venda de ${X.dmy(x.data)} – ${x.loja} – ${R(x.v)} (previsto ${X.dmy(x.prev)})`).join('\n') + `\n\n*Total: ${R(r.total.atrasado)}* (${a.length} venda${a.length > 1 ? 's' : ''})`;
    try { await navigator.clipboard.writeText(t); $q('#exDimoMsg').textContent = '✅ Mensagem copiada.'; } catch (e) { prompt('Copie a mensagem:', t); }
};

// ===================== NOTIFICAÇÕES =====================
function placar() {
    const ate = ultimaData(); if (!ate) return null;
    const de = X.maisDias(ate, -30), c = conferencia(de, ate), hoje = sdHojeX();
    return { ate, atrasado: ate < X.maisDias(hoje, -1) && X.util(hoje),
        saidas: c.saidas.faltam.length, pix: c.pix.sobrando.filter(x => !x.ignorado).length, pixNr: c.pix.naoRecebidos.filter(x => !x.justificado).length,
        dep: c.dep.semLoja.length, fin: c.fin.fora.length, achadas: c.saidas.achadas.length };
}
function renderNotif() {
    const box = $q('#abaNotif'); if (!box || box.classList.contains('hide')) return;
    const p = EX.lista.length ? placar() : null, item = (ok, t, s, aba) => `<div class="ex-placar-item ${ok ? 'ok' : 'av'}"${aba ? ` onclick="mudarAba('${aba}')"` : ''}><b>${ok ? '✅' : '⚠️'} ${t}</b><span>${s}</span></div>`;
    const r = EX.resultado;
    $q('#ntPlacar').innerHTML = p ? [
        item(!p.atrasado, 'Extrato do banco', `guardado até ${X.dmy(p.ate)}${p.atrasado ? ' · suba o de hoje' : ''}`, 'extrato'),
        item(!p.saidas, 'Saídas não lançadas', p.saidas ? `${p.saidas} no último mês` : 'nenhuma', 'saidas'),
        item(!p.pix, 'PIX sobrando na conta', p.pix ? `${p.pix} sem lançamento` : 'nenhum', 'pix'),
        item(!p.pixNr, 'PIX lançados e não recebidos', p.pixNr ? `${p.pixNr} para conferir` : 'nenhum', 'pix'),
        item(!p.dep, 'Depósitos sem loja', p.dep ? `${p.dep} esperando loja` : 'nenhum', 'fluxo'),
        item(!p.fin, 'DIMO/Parcelex fora do painel', p.fin ? `${p.fin} para incluir` : 'nenhum', 'fin'),
        ...(EX.dimo ? [item(!EX.dimo.total.nAtrasado, 'DIMO em atraso', EX.dimo.total.nAtrasado ? `${EX.dimo.total.nAtrasado} venda(s), ${R(EX.dimo.total.atrasado)}` : 'nenhuma', 'fin')] : []),
        item(!!r, 'Planilha da conciliação', r ? `${X.dmy(r.dia || '')} pronta` : 'ainda não gerada', 'robo')].join('')
        : '<p class="robo-meta">Suba o extrato do banco na aba <b>Extrato</b> para ver o placar do dia.</p>';
    const f = $q('#ntFiltro').value, l = (EX.notif || []).filter(n => !f || n.nivel === f);
    const grupos = {}; l.forEach(n => { const d = new Date(n.em).toLocaleDateString('pt-BR'); (grupos[d] = grupos[d] || []).push(n); });
    const ic = { ok: '✅', aviso: '⚠️', erro: '❌', info: 'ℹ️' };
    $q('#ntLista').innerHTML = l.length ? Object.entries(grupos).map(([d, ns]) => `<div class="sm-dia"><b>${d}</b><span>${ns.length}</span></div>` + ns.map(n =>
        `<div class="ex-notif ${n.nivel}"><span>${ic[n.nivel] || 'ℹ️'}</span><div><b>${esc(n.titulo)}</b>${n.texto ? `<p>${esc(n.texto)}</p>` : ''}<small>${new Date(n.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${esc(n.origem || '')}</small></div></div>`).join('')).join('')
        : '<p class="robo-meta">Nenhuma notificação ainda.</p>';
}

// ===================== CONCILIAÇÃO PRONTA (aba Robô) =====================
function renderResultadoConc() {
    const el = $q('#concResultado'); if (!el) return;
    const r = EX.resultado;
    el.innerHTML = r && r.b64 ? `<p class="robo-meta">Planilha da conciliação de <b>${X.dmy(r.dia || '')}</b> (vendas de ${esc(r.periodo || '')}), gerada em ${dataHoraRobo(r.em)}${r.linhas_extrato ? ` com ${r.linhas_extrato} linha(s) do extrato` : ''}.</p>
        <div class="robo-acoes"><button onclick="exBaixarConc()">⬇️ Baixar</button><button class="pri" onclick="exImportarConc()">📥 Importar no painel</button></div>`
        : '<p class="robo-meta">Quando o robô tirar as planilhas do dia e você subir o extrato na aba Extrato, a planilha da conciliação aparece aqui.</p>';
    const cmd = sdr && sdr.conc_status;
    $q('#concStatus').textContent = cmd && cmd.texto ? `${cmd.texto} (${dataHoraRobo(cmd.em)})` : '';
}
function arquivoConc() { const r = EX.resultado, b = atob(r.b64), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new File([u], r.nome || 'RELATORIO_PROCESSADO.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); }
raiz.exBaixarConc = () => { if (!EX.resultado) return; const a = document.createElement('a'), u = URL.createObjectURL(arquivoConc()); a.href = u; a.download = EX.resultado.nome || 'RELATORIO_PROCESSADO.xlsx'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
raiz.exImportarConc = async () => { if (!EX.resultado || !confirm('Importar a planilha da conciliação no painel?')) return; await importFile([arquivoConc()]); notificar('ok', 'Conciliação importada', `Planilha de ${X.dmy(EX.resultado.dia || '')} importada no painel.`); };
raiz.exPedirConc = async acao => {
    const txt = acao === 'planilhas' ? 'Tirar de novo as 3 planilhas (Fiserv e Resumo Caixa) do dia?' : 'Refazer a conciliação com o extrato guardado?';
    if (!confirm(txt)) return;
    await gravar('conc_comando', { acao, em: new Date().toISOString() });
    $q('#concStatus').textContent = '⏳ Pedido enviado. O celular confere a cada 5 minutos.';
};

// ===================== LIGAÇÃO COM O PAINEL =====================
function renderTudo() {
    if (currentAba === 'extrato') renderExtrato(); if (currentAba === 'notif') renderNotif(); if (currentAba === 'saidas') renderSaidasFaltam();
    if (currentAba === 'pix') renderPixConf(); if (currentAba === 'fluxo') renderDepConf(); if (currentAba === 'fin') { renderFinConf(); renderDimo(); } if (currentAba === 'robo') renderResultadoConc();
}
raiz.exAbriu = async aba => {
    if (!sb) return;
    try { await carregarBase(); } catch (e) { console.warn('extrato', e); }
    const fin = acertarFin(); if (aba === 'fin' || aba === 'notif') await fin;
    try { const s = await ler('conc_status'); if (s) sdr.conc_status = s.value; } catch (e) { /* sem status ainda */ }
    if (aba === currentAba) renderTudo();
};
raiz.exBaixarFaltam = () => {
    const f = EX.faltamSaidas || []; if (!f.length) return alert('Nenhuma saída não localizada no período.');
    const linhas = [['DATA NO BANCO', 'HISTÓRICO DO BANCO', 'VALOR', 'SUGESTÃO']].concat(f.map(l => { const ap = EX.aprendizado && EX.aprendizado[X.chaveAprender(l.h)]; return [X.dmy(l.d), l.h, cent(-l.v), ap && ap[5] >= 0.6 ? (ap[2] || ap[1]) : '']; }));
    linhas.push(['', 'TOTAL', cent(f.reduce((t, l) => t - l.v, 0)), '']);
    const ws = XLSX.utils.aoa_to_sheet(linhas); ws['!cols'] = [{ wch: 13 }, { wch: 50 }, { wch: 12 }, { wch: 40 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Não localizadas');
    XLSX.writeFile(wb, `SAIDAS NAO LOCALIZADAS ${$q('#exSdDe').value} a ${$q('#exSdAte').value}.xlsx`);
};
raiz.exImportar = importarExtrato;
// para a aba Relatórios (relatorios.js)
raiz.exBase = { carregarBase, garantirMeses, linhasEntre, mesesEntre, conferencia, dadosDimo, ultimaData: () => ultimaData(), primeiraData: () => primeiraData() };
raiz.exBaixarCompleto = baixarCompleto;
raiz.exApagarMes = async () => {
    const m = EX.mes; if (!m || !(EX.meses[m] || []).length) return alert('Não há extrato guardado neste mês.');
    if (!confirm(`Apagar o extrato guardado de ${nomeMes(m)} (${EX.meses[m].length} lançamentos)? Depois é só subir os extratos de novo. As marcas de "Ignorar" continuam.`)) return;
    try {
        const { error } = await sb.from('app_state').delete().eq('key', 'extrato:' + m); if (error) throw new Error(error.message);
        EX.meses[m] = []; EX.lista = EX.lista.filter(x => x !== m);
        $q('#exEstado').textContent = `Extrato de ${nomeMes(m)} apagado. Suba os extratos de novo.`;
        notificar('info', 'Extrato do mês apagado', `${nomeMes(m)}: apagado para subir de novo.`); renderExtrato();
    } catch (e) { alert('Não consegui apagar: ' + e.message); }
};
raiz.exMudarMes = async m => { EX.mes = m; await garantirMeses([m]); renderExtrato(); };
raiz.exRender = { fin: renderFinConf, dimo: renderDimo, extrato: renderExtrato, notif: renderNotif, saidas: renderSaidasFaltam, pix: renderPixConf, claro: renderClaro };
})(typeof window !== 'undefined' ? window : globalThis);
