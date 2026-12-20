"use strict";

// ======================================================
// PROJETO CABISTA — BASES EXTERNAS NO DASHBOARD
// Parcial (ex.: 20261101.csv) e Backlog (BackLogDiario_*.csv)
// Cada linha ganha a FAC no mesmo modelo do Projeto Cabista:
//   CNL + AT + "_" + cabo + "-F#" + primária  ->  11185DD_08-F#59
//
// Parcial: CABO (já vem CNL+AT_cabo) + "-F#" + NUM_PRIMARIA
// Backlog: CNL + TELEPHONIC_AREA + "_" + 2 primeiros dígitos do
//          SPLITTER_FIBRA_L2 + "-F#" + número depois de "SP"
//          (ex.: 05SP77SS4 -> cabo 05, primária 77)
//
// Os arquivos são lidos só neste navegador. Nada é enviado ao
// Firebase; fica guardado aqui apenas a contagem por FAC.
// ======================================================

(function () {
    const CHAVE = "cabista_bases_externas_v1";
    const ABERTO_FORA = ["ENCERRADA", "CANCELADA"];
    const TOP = 15;
    const $ = id => document.getElementById(id);

    // estado: { parcial: {...}, backlog: {...} }
    // cada base: { arquivo, carregadoEm, linhas, comFac, semFac, porFac: { FAC: { cluster, at, total, abertos } } }
    let estado = lerSalvo();
    const brutos = { parcial: null, backlog: null }; // linhas com FAC (só nesta sessão, para exportar)
    let baseCabista = [];
    let mostrarTodos = false;

    // ---------------- utilitários ----------------
    const esc = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const fmt = n => Number(n || 0).toLocaleString("pt-BR");
    const semAcento = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
    const semZero = t => { const s = String(t || "").trim().replace(/^0+(?=\d)/, ""); return /^\d+$/.test(s) ? s : ""; };
    const cabo2 = t => { const s = String(t || "").trim(); return /^\d+$/.test(s) ? s.padStart(2, "0") : ""; };

    function lerSalvo() {
        try { return JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch (e) { return {}; }
    }
    function salvar() {
        try { localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch (e) { console.warn("Não foi possível guardar as bases neste navegador.", e); }
    }

    // Lê o arquivo como UTF-8; se não for UTF-8 válido, usa Windows-1252 (Latin-1)
    async function lerTexto(arquivo) {
        const buf = await arquivo.arrayBuffer();
        try { return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\uFEFF/, ""); }
        catch (e) { return new TextDecoder("windows-1252").decode(buf); }
    }

    // CSV separado por "|" (ou ";" / ","), com campos entre aspas
    function lerCSV(texto) {
        const primeira = texto.slice(0, texto.indexOf("\n") >>> 0);
        const sep = ["|", ";", ","].sort((a, b) => primeira.split(b).length - primeira.split(a).length)[0];
        const linhas = [];
        let campo = "", linha = [], aspas = false;
        for (let i = 0; i < texto.length; i++) {
            const c = texto[i];
            if (aspas) {
                if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
                else campo += c;
            } else if (c === '"') aspas = true;
            else if (c === sep) { linha.push(campo); campo = ""; }
            else if (c === "\n" || c === "\r") {
                if (c === "\r" && texto[i + 1] === "\n") i++;
                linha.push(campo); campo = "";
                if (linha.length > 1 || linha[0] !== "") linhas.push(linha);
                linha = [];
            } else campo += c;
        }
        if (campo !== "" || linha.length) { linha.push(campo); linhas.push(linha); }
        const cab = (linhas.shift() || []).map(h => h.trim().toUpperCase());
        return linhas.map(l => Object.fromEntries(cab.map((h, i) => [h, (l[i] ?? "").trim()])));
    }

    // ---------------- FAC de cada base ----------------
    function facParcial(r) {
        const m = String(r.CABO || "").toUpperCase().match(/^(\d{4,6})([A-Z]{2})_(\d+)$/);
        const prim = semZero(r.NUM_PRIMARIA || r.FIBRA);
        if (!m || !prim) return "";
        return m[1] + m[2] + "_" + cabo2(m[3]) + "-F#" + prim;
    }

    function atBacklog(r) {
        let at = String(r.TELEPHONIC_AREA || "").trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(at)) {
            const p = String(r.PARENT3 || "").toUpperCase().match(/_([A-Z]{2})$/);
            at = p ? p[1] : "";
        }
        return at;
    }

    function facBacklog(r) {
        const cnl = String(r.CNL || "").trim();
        const at = atBacklog(r);
        const sp = String(r.SPLITTER_FIBRA_L2 || "").toUpperCase().match(/^(\d{1,2})SP0*(\d+)/);
        if (!/^\d{4,6}$/.test(cnl) || !at || !sp) return "";
        return cnl + at + "_" + cabo2(sp[1]) + "-F#" + sp[2];
    }

    const TIPOS = {
        parcial: {
            nome: "Parcial",
            exige: ["CABO", "NUM_PRIMARIA"],
            fac: facParcial,
            id: r => r.COD_ID,
            cluster: r => r.NOM_CLUSTER,
            at: r => String(r.AT || "").toUpperCase(),
            status: r => String(r.NOM_STATUS || "").toUpperCase(),
            data: r => r.DAT_ABERTURA || r.DAT_REFERENCIA
        },
        backlog: {
            nome: "Backlog",
            exige: ["CNL", "SPLITTER_FIBRA_L2"],
            fac: facBacklog,
            id: r => r.COD_SS,
            cluster: r => r.CLUSTER_,
            at: atBacklog,
            status: r => String(r.STATUS || "").toUpperCase(),
            data: r => r.DATA_ABERTURA
        }
    };

    async function carregar(tipo, arquivo) {
        const cfg = TIPOS[tipo];
        const aviso = $("bx-aviso-" + tipo);
        aviso.textContent = "Lendo " + arquivo.name + "…";
        try {
            const linhas = lerCSV(await lerTexto(arquivo));
            if (!linhas.length) throw new Error("o arquivo está vazio");
            const faltam = cfg.exige.filter(c => !(c in linhas[0]));
            if (faltam.length) throw new Error("não parece ser a base " + cfg.nome + " (faltam as colunas " + faltam.join(", ") + ")");
            const porFac = {};
            const comFac = [];
            linhas.forEach(r => {
                const f = cfg.fac(r);
                if (!f) return;
                const st = cfg.status(r);
                const item = porFac[f] || (porFac[f] = { cluster: cfg.cluster(r), at: cfg.at(r), total: 0, abertos: 0 });
                item.total++;
                if (!ABERTO_FORA.includes(st)) item.abertos++;
                comFac.push({ origem: cfg.nome, id: cfg.id(r), fac: f, cluster: cfg.cluster(r), at: cfg.at(r), status: st, data: cfg.data(r) });
            });
            estado[tipo] = {
                arquivo: arquivo.name, carregadoEm: new Date().toISOString(),
                linhas: linhas.length, comFac: comFac.length, semFac: linhas.length - comFac.length, porFac
            };
            brutos[tipo] = comFac;
            salvar();
            render();
        } catch (e) {
            console.error(e);
            aviso.textContent = "Não foi possível ler " + arquivo.name + ": " + e.message + ".";
        }
    }

    // ---------------- tela ----------------
    function resumo(tipo) {
        const b = estado[tipo];
        const aviso = $("bx-aviso-" + tipo);
        const limpar = $("bx-limpar-" + tipo);
        if (!b) { aviso.textContent = "Nenhuma base carregada."; limpar.hidden = true; return; }
        limpar.hidden = false;
        const pct = b.linhas ? Math.round(b.comFac / b.linhas * 100) : 0;
        const quando = new Date(b.carregadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        aviso.innerHTML = `<b>${esc(b.arquivo)}</b> · ${fmt(b.linhas)} linhas · ${fmt(b.comFac)} com FAC (${pct}%)` +
            (b.semFac ? ` · ${fmt(b.semFac)} sem cabo/primária` : "") + ` · carregada ${esc(quando)}`;
    }

    function passaFiltro(cluster, at) {
        const fc = $("f-cluster").value, fa = $("f-at").value;
        if (fc && semAcento(cluster) !== semAcento(fc)) return false;
        if (fa && String(at || "").toUpperCase() !== fa) return false;
        return true;
    }

    function tabela() {
        const alvo = $("bx-tabela");
        const linhas = new Map();
        const pega = f => linhas.get(f) || (linhas.set(f, { fac: f, cluster: "", at: "", cab: 0, parcial: 0, backlog: 0, backlogAb: 0 }), linhas.get(f));
        baseCabista.forEach(i => {
            const f = window.StatusCabista.fac(i);
            if (!f) return;
            const l = pega(f); l.cab++; l.cluster = l.cluster || i.cluster; l.at = l.at || String(i.at || "").toUpperCase();
        });
        [["parcial", "parcial"], ["backlog", "backlog"]].forEach(([tipo, campo]) => {
            const b = estado[tipo];
            if (!b) return;
            Object.entries(b.porFac).forEach(([f, d]) => {
                if (!passaFiltro(d.cluster, d.at)) return;
                const l = pega(f);
                l[campo] += d.total;
                if (tipo === "backlog") l.backlogAb += d.abertos;
                l.cluster = l.cluster || d.cluster; l.at = l.at || d.at;
            });
        });
        const busca = semAcento($("bx-busca").value);
        let lista = [...linhas.values()]
            .filter(l => !busca || semAcento(l.fac + " " + l.cluster + " " + l.at).includes(busca))
            .map(l => ({ ...l, total: l.cab + l.parcial + l.backlog }))
            .sort((a, b) => b.total - a.total || b.backlogAb - a.backlogAb || a.fac.localeCompare(b.fac));
        const nas3 = lista.filter(l => l.cab && l.parcial && l.backlog).length;
        $("bx-info").textContent = `${fmt(lista.length)} FAC(s) · ${fmt(nas3)} aparecem nas 3 bases`;
        if (!lista.length) { alvo.innerHTML = '<div class="vazio">Carregue a Parcial e/ou o Backlog para cruzar com os acionamentos.</div>'; return; }
        const mostrar = mostrarTodos ? lista : lista.slice(0, TOP);
        alvo.innerHTML = `<div style="overflow:auto"><table class="tabela">
            <thead><tr><th>FAC</th><th>Cluster</th><th>AT</th>
            <th class="n" title="Acionamentos do Projeto Cabista no período filtrado">Cabista</th>
            <th class="n">Parcial</th><th class="n" title="Total no Backlog (entre parênteses: ainda abertos)">Backlog (abertos)</th>
            <th class="n">Total</th></tr></thead>
            <tbody>${mostrar.map(l => `<tr>
                <td><b>${esc(l.fac)}</b></td><td>${esc(l.cluster)}</td><td>${esc(l.at)}</td>
                <td class="n">${l.cab ? fmt(l.cab) : "—"}</td><td class="n">${l.parcial ? fmt(l.parcial) : "—"}</td>
                <td class="n">${l.backlog ? fmt(l.backlog) + " (" + fmt(l.backlogAb) + ")" : "—"}</td>
                <td class="n"><b>${fmt(l.total)}</b></td></tr>`).join("")}</tbody></table></div>
            ${lista.length > TOP ? `<button type="button" class="mais" id="bx-mais">${mostrarTodos ? "Mostrar só o top " + TOP : "Ver todas (" + fmt(lista.length) + ")"}</button>` : ""}`;
        const mais = $("bx-mais");
        if (mais) mais.addEventListener("click", () => { mostrarTodos = !mostrarTodos; tabela(); });
    }

    function render() {
        if (!$("bx-tabela")) return;
        resumo("parcial");
        resumo("backlog");
        $("bx-exportar").disabled = !(brutos.parcial || brutos.backlog);
        tabela();
    }

    function exportar() {
        const linhas = [...(brutos.parcial || []), ...(brutos.backlog || [])];
        if (!linhas.length) return;
        const cab = ["ORIGEM", "ID", "FAC", "CLUSTER", "AT", "STATUS", "DATA_ABERTURA"];
        const csv = [cab.join(";")].concat(linhas.map(l =>
            [l.origem, l.id, l.fac, l.cluster, l.at, l.status, l.data].map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(";"))).join("\r\n");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
        a.download = "bases_parcial_backlog_com_FAC.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }

    document.addEventListener("DOMContentLoaded", () => {
        if (!$("bx-tabela")) return;
        ["parcial", "backlog"].forEach(tipo => {
            $("bx-arquivo-" + tipo).addEventListener("change", ev => {
                const f = ev.target.files && ev.target.files[0];
                if (f) carregar(tipo, f);
                ev.target.value = "";
            });
            $("bx-limpar-" + tipo).addEventListener("click", () => {
                delete estado[tipo]; brutos[tipo] = null; salvar(); render();
            });
        });
        $("bx-busca").addEventListener("input", () => { mostrarTodos = false; tabela(); });
        $("bx-exportar").addEventListener("click", exportar);
        render();
    });

    // Chamado pelo dashboard.js sempre que os filtros ou os acionamentos mudam
    window.BasesExternas = {
        atualizar(base) { baseCabista = base || []; render(); },
        facParcial, facBacklog
    };
})();
