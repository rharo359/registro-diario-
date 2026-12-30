// Pagamentos do banco × contas do sistema (dados inventados). Rodar: node --test testes/*.test.js
const test = require('node:test'), assert = require('node:assert');
const X = require('../extrato-mes.js');
const banco = (d, h, v, o) => ({ d, h, doc: '', v: -v, s: null, o: o || 0 });
const conta = (hist, v, pago, extra) => ({ hist, valor: v, vpago: v, pago, venc: pago, cat: 'CATEGORIA', mae: 'MAE', conta: 'SANTANDER MATRIZ', local: 'LOJA A', forn: '', vend: '', ...extra });
const nomes = r => r.achadas.map(a => a.l.h.replace('PIX ENVIADO ', '') + ' => ' + a.contas.map(c => c.c.hist).join(' + ')).sort();

test('valores iguais no mesmo dia: cada pagamento fica com a conta do próprio nome', () => {
    const r = X.conferirSaidas([banco('2026-03-10', 'PIX ENVIADO MARCELO TESTE', 208, 0), banco('2026-03-10', 'PIX ENVIADO JOANA EXEMPLO', 208, 1)],
        [conta('VT JOANA', 208, '2026-03-10'), conta('VT MARCELO', 208, '2026-03-10')], [], {});
    assert.deepEqual(nomes(r), ['JOANA EXEMPLO => VT JOANA', 'MARCELO TESTE => VT MARCELO']);
});
test('um pagamento só para várias contas do mesmo nome, mesmo com outro PIX do valor de uma delas', () => {
    const r = X.conferirSaidas([banco('2026-03-11', 'PIX ENVIADO OUTRA EMPRESA', 400, 0), banco('2026-03-10', 'PIX ENVIADO ZETA CONTABILIDADE', 1475, 1)],
        [conta('ZETA CONTABILIDADE LOJA A', 400, '2026-03-10'), conta('ZETA CONTABILIDADE LOJA B', 400, '2026-03-10'), conta('ZETA CONTABILIDADE LOJA C', 675, '2026-03-10')], [], {});
    assert.equal(r.achadas.length, 1); assert.equal(r.achadas[0].contas.length, 3); assert.equal(r.faltam.length, 1); assert.match(r.faltam[0].h, /OUTRA EMPRESA/);
});
test('contas do mesmo nome que não somam o valor não são juntadas', () => {
    const r = X.conferirSaidas([banco('2026-03-10', 'PIX ENVIADO ZETA CONTABILIDADE', 1000)], [conta('ZETA CONTABILIDADE LOJA A', 400, '2026-03-10'), conta('ZETA CONTABILIDADE LOJA B', 400, '2026-03-10')], [], {});
    assert.equal(r.achadas.length, 0); assert.equal(r.faltam.length, 1);
});
test('sem nome igual, continua valendo o valor no mesmo dia; cada conta serve para um pagamento só', () => {
    const r = X.conferirSaidas([banco('2026-03-10', 'PIX ENVIADO FULANO', 50, 0), banco('2026-03-10', 'PIX ENVIADO BELTRANO', 50, 1)], [conta('FRETE', 50, '2026-03-10')], [], {});
    assert.equal(r.achadas.length, 1); assert.equal(r.faltam.length, 1);
});
test('"Parece ser" só com palpite bom', () => {
    const l = (d, h, v) => banco(d, h, v), aberta = (hist, v, venc) => conta(hist, v, '', { venc, vpago: 0 });
    const p = X.pistasDeConta([l('2026-03-10', 'PIX ENVIADO IMOBILIARIA', 900), l('2026-03-10', 'TARIFA TED', 13.5), l('2026-03-20', 'PIX ENVIADO CICRANO', 77)],
        [aberta('ALUGUEL LOJA A', 900, '2026-03-08'), aberta('VT ALGUEM', 13.5, '2026-03-10'), aberta('RESCISAO', 77, '2026-04-02')], {});
    assert.deepEqual([...p.values()].map(c => c.hist), ['ALUGUEL LOJA A']);
});
