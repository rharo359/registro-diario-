/* Extrato Completo em Excel com o visual da Inovacell (logo, resumo e tabela com filtros). 28/12/2026.
   Usa a ExcelJS, carregada só na hora de baixar. Sem dados aqui: tudo vem do extrato-mes.js. */
(function (raiz) {
'use strict';
const VERMELHO = 'FFC62828', ESCURO = 'FF1F2937', CINZA = 'FF6B7280', LINHA = 'FFE5E7EB', FUNDO = 'FFF9FAFB', VERDE = 'FF15803D', SAIDA = 'FFB91C1C', FALTA = 'FFFFF3C4';
const DINHEIRO = '#,##0.00;-#,##0.00', REAIS = '"R$" #,##0.00;-"R$" #,##0.00';
const cor = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const fio = argb => ({ style: 'thin', color: { argb } });
const cent = v => Math.round(v * 100) / 100;
const dataExcel = iso => new Date(iso + 'T00:00:00Z');
const dmy = iso => iso.split('-').reverse().join('/');
const COLUNAS = [['DATA', 13], ['HISTÓRICO DO BANCO', 56], ['VALOR', 16], ['CATEGORIA MÃE', 30], ['CATEGORIA', 32], ['TIPO', 13], ['HISTÓRICO DO CONTROLE CELULAR', 56], ['FILIAIS', 24]];
const TOPO = 8; // linha do cabeçalho da tabela

/* comp: linhas do extratoCompleto; mes: 'AAAA-MM'; titulo: 'dezembro de 2026'; logo: ArrayBuffer/Buffer ou null */
function montar(ExcelJS, comp, mes, titulo, logo) {
    const wb = new ExcelJS.Workbook(); wb.creator = 'Inovacell'; wb.created = new Date();
    const ws = wb.addWorksheet('MES ' + mes.slice(5, 7), {
        properties: { tabColor: { argb: VERMELHO } },
        views: [{ state: 'frozen', ySplit: TOPO, showGridLines: false, zoomScale: 90, activeCell: 'A' + (TOPO + 1) }],
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${TOPO}:${TOPO}`, margins: { left: .3, right: .3, top: .4, bottom: .5, header: .2, footer: .25 } },
        headerFooter: { oddFooter: '&L&8Inovacell - Extrato Completo&R&8Página &P de &N' },
    });
    COLUNAS.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; });

    // cabeçalho: logo à esquerda, título à direita e o fio vermelho embaixo
    [24, 24, 20, 8].forEach((h, i) => { ws.getRow(i + 1).height = h; });
    if (logo) ws.addImage(wb.addImage({ buffer: logo, extension: 'png' }), { tl: { col: 0.12, row: 0.2 }, ext: { width: 203, height: 80 }, editAs: 'absolute' });
    const dias = comp.map(x => x.l.d).sort();
    const texto = (cel, ate, v, font) => { ws.mergeCells(`${cel}:${ate}`); const c = ws.getCell(cel); c.value = v; c.font = { name: 'Calibri', ...font }; c.alignment = { vertical: 'middle', horizontal: 'left' }; };
    texto('C1', 'H1', 'EXTRATO COMPLETO', { size: 20, bold: true, color: { argb: ESCURO } });
    texto('C2', 'H2', titulo.charAt(0).toUpperCase() + titulo.slice(1), { size: 14, bold: true, color: { argb: VERMELHO } });
    texto('C3', 'H3', `Período de ${dmy(dias[0])} a ${dmy(dias[dias.length - 1])}  ·  ${comp.length} lançamentos`, { size: 10, color: { argb: CINZA } });
    for (let c = 1; c <= 8; c++) ws.getCell(4, c).border = { bottom: { style: 'thick', color: { argb: VERMELHO } } };

    // resumo: os valores são fórmulas, então acompanham o que for alterado na tabela
    const ini = TOPO + 1, fim = TOPO + comp.length, faixa = `C${ini}:C${fim}`;
    const ent = cent(comp.reduce((t, x) => t + Math.max(x.l.v, 0), 0)), sai = cent(comp.reduce((t, x) => t - Math.min(x.l.v, 0), 0));
    ws.getRow(5).height = 20; ws.getRow(6).height = 28; ws.getRow(7).height = 10;
    [['A', 'ENTRADAS', `SUMIF(${faixa},">0")`, ent, VERDE], ['C', 'SAÍDAS', `-SUMIF(${faixa},"<0")`, sai, SAIDA], ['E', 'RESULTADO (ENTROU − SAIU)', `SUM(${faixa})`, cent(ent - sai), ent >= sai ? VERDE : SAIDA]].forEach(([c, nome, formula, result, argb]) => {
        if (c !== 'E') { const d = c === 'A' ? 'B' : 'D'; ws.mergeCells(`${c}5:${d}5`); ws.mergeCells(`${c}6:${d}6`); }
        const a = ws.getCell(c + 5), b = ws.getCell(c + 6), lado = { left: { style: 'thick', color: { argb } } };
        a.value = nome; a.font = { name: 'Calibri', size: 9, bold: true, color: { argb: CINZA } }; a.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };
        b.value = { formula, result }; b.numFmt = REAIS; b.font = { name: 'Calibri', size: 16, bold: true, color: { argb } }; b.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        [a, b].forEach(x => { x.fill = cor(FUNDO); x.border = lado; });
    });

    ws.addTable({
        name: 'ExtratoCompleto', ref: 'A' + TOPO, headerRow: true, style: { theme: 'TableStyleLight1', showRowStripes: false },
        columns: COLUNAS.map(([name]) => ({ name, filterButton: true })),
        rows: comp.map(x => [dataExcel(x.l.d), x.l.h, x.l.v, x.mae || '', x.cat || '', x.l.v > 0 ? 'ENTRADA' : 'SAÍDA', x.hcc || '', x.filial || '']),
    });
    const cab = ws.getRow(TOPO); cab.height = 26;
    for (let c = 1; c <= 8; c++) Object.assign(cab.getCell(c), { fill: cor(VERMELHO), font: { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }, alignment: { vertical: 'middle', horizontal: c === 1 || c === 3 || c === 6 ? 'center' : 'left', indent: c === 1 || c === 3 || c === 6 ? 0 : 1 } });
    comp.forEach((x, i) => {
        const r = ws.getRow(ini + i), argb = x.l.v > 0 ? VERDE : SAIDA; r.height = 18;
        for (let c = 1; c <= 8; c++) {
            const cel = r.getCell(c);
            cel.font = { name: 'Calibri', size: 10, bold: c === 3 || c === 6, color: { argb: c === 3 || c === 6 ? argb : ESCURO } };
            cel.border = { bottom: fio(LINHA) };
            cel.alignment = c === 1 || c === 6 ? { vertical: 'middle', horizontal: 'center' } : c === 3 ? { vertical: 'middle', horizontal: 'right', indent: 1 } : { vertical: 'middle', horizontal: 'left', indent: 1 };
        }
        r.getCell(1).numFmt = 'dd/mm/yyyy'; r.getCell(3).numFmt = DINHEIRO;
    });
    // listras claras; sem categoria fica em amarelo até ser preenchida
    const fundo = argb => ({ fill: { type: 'pattern', pattern: 'solid', bgColor: { argb } } });
    ws.addConditionalFormatting({ ref: `D${ini}:E${fim}`, rules: [{ type: 'expression', priority: 1, stopIfTrue: true, formulae: [`$E${ini}=""`], style: fundo(FALTA) }] });
    ws.addConditionalFormatting({ ref: `A${ini}:H${fim}`, rules: [{ type: 'expression', priority: 2, formulae: ['MOD(ROW(),2)=0'], style: fundo('FFF3F4F6') }] });
    return wb;
}

let lib = null;
function carregar() {
    if (raiz.ExcelJS) return Promise.resolve(raiz.ExcelJS);
    return lib = lib || new Promise((ok, erro) => {
        const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
        s.onload = () => ok(raiz.ExcelJS); s.onerror = () => { lib = null; s.remove(); erro(new Error('não consegui carregar o gerador de Excel (internet?)')); };
        document.head.appendChild(s);
    });
}
async function baixar(comp, mes, titulo) {
    const [E, logo] = await Promise.all([carregar(), fetch('inovacell-logo.png').then(r => r.ok ? r.arrayBuffer() : null).catch(() => null)]);
    const buf = await montar(E, comp, mes, titulo, logo).xlsx.writeBuffer();
    const u = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), a = document.createElement('a');
    a.href = u; a.download = `EXTRATO COMPLETO ${mes.slice(5, 7)}-${mes.slice(0, 4)}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
if (typeof module !== 'undefined' && module.exports) module.exports = { montar }; else raiz.extratoExcel = { montar, baixar };
})(typeof window !== 'undefined' ? window : globalThis);
