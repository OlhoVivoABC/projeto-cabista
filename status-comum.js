"use strict";

// ======================================================
// PROJETO CABISTA — STATUS ÚNICOS (Gestão, ETA e Mapa)
// Um só campo "status" na ocorrência. Qualquer tela que
// mude o status grava aqui do mesmo jeito, e as outras
// recebem a mudança em tempo real.
// ======================================================

(function () {
    // fim: a atividade para de contar tempo para o cabista
    // motivo: texto obrigatório ao escolher o status
    // cabista: exige um cabista atribuído
    const LISTA = [
        { nome: "Em aberto",       grupo: "Em aberto",       icone: "🕓", fundo: "#e2e8f0", borda: "#94a3b8", texto: "#334155" },
        { nome: "Na agenda",       grupo: "Com Cabista",     icone: "📅", fundo: "#facc15", borda: "#ca8a04", texto: "#3f2d00", cabista: true },
        { nome: "Em deslocamento", grupo: "Com Cabista",     icone: "🚗", fundo: "#bef264", borda: "#65a30d", texto: "#1a2e05", cabista: true },
        { nome: "No local",        grupo: "Com Cabista",     icone: "📍", fundo: "#22c55e", borda: "#15803d", texto: "#052e16", cabista: true },
        { nome: "Em testes",       grupo: "Com Cabista",     icone: "🔧", fundo: "#0d9488", borda: "#115e59", texto: "#ffffff", cabista: true },
        { nome: "Não produtiva",   grupo: "Não produtiva",   icone: "⛔", fundo: "#ef4444", borda: "#b91c1c", texto: "#ffffff", cabista: true, fim: true,
          motivo: "Motivo da não produtiva (obrigatório):" },
        { nome: "Aberto suspeita", grupo: "Aberto suspeita", icone: "⚠️", fundo: "#fb923c", borda: "#c2410c", texto: "#431407", cabista: true,
          motivo: "Descreva a suspeita (obrigatório):" },
        { nome: "Fechado",         grupo: "Fechado",         icone: "✔", fundo: "#3b82f6", borda: "#1d4ed8", texto: "#ffffff", fim: true,
          motivo: "Serviço realizado / conclusão DOCA (obrigatório):" }
    ];
    const POR_NOME = Object.fromEntries(LISTA.map(s => [s.nome, s]));
    const GRUPOS = ["Em aberto", "Com Cabista", "Não produtiva", "Aberto suspeita", "Fechado"];

    const semAcento = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
    const POR_CHAVE = Object.fromEntries(LISTA.map(s => [semAcento(s.nome), s.nome]));
    // Valores antigos -> novos
    const LEGADO = {
        "": "Em aberto",
        "em tratativa": "Na agenda",
        "em tratamento": "Na agenda",
        "despachado": "Na agenda",
        "suspeita": "Aberto suspeita",
        "concluido": "Fechado",
        "improcedente": "Fechado"
    };

    function normalizar(status) {
        const k = semAcento(status);
        return POR_CHAVE[k] || LEGADO[k] || "Em aberto";
    }

    function grupo(status) { return POR_NOME[normalizar(status)].grupo; }
    function config(status) { return POR_NOME[normalizar(status)]; }
    function classe(status) { return "st-" + semAcento(normalizar(status)).replace(/[^a-z0-9]+/g, "-"); }

    // Cores para barras (.ativ), selos (.selo / .status-badge), cartões e botões
    function aplicarCores() {
        if (document.getElementById("cores-status-cabista")) return;
        const css = LISTA.map(s => {
            const c = classe(s.nome);
            return `.ativ.${c}{background:${s.fundo};border-color:${s.borda};color:${s.texto}}
.selo.${c},.status-badge.${c}{background:${s.fundo};color:${s.texto};border:1px solid ${s.borda}}
.card-cab.${c}{border-left-color:${s.fundo}}
.botoes-status button.${c}{background:${s.fundo}22;border-color:${s.borda};color:#0f172a}`;
        }).join("\n");
        const el = document.createElement("style");
        el.id = "cores-status-cabista";
        el.textContent = css;
        document.head.append(el);
    }

    // Monta a gravação no Firestore para mudar o status.
    // opcoes: { cabista, motivo, uid, por, FV }
    function montarAlteracao(item, novo, opcoes) {
        const cfg = POR_NOME[novo];
        if (!cfg) throw new Error("Status inválido: " + novo);
        const { cabista = null, motivo = "", uid = "", por = "", FV } = opcoes;
        const agora = new Date().toISOString();
        const anterior = normalizar(item.status);
        const texto = String(motivo || "").trim();

        if (cfg.motivo && !texto) throw new Error("Preencha: " + cfg.motivo.replace(/:$/, ""));
        if (cfg.cabista && !cabista && !item.etaCabistaId) throw new Error("Escolha o cabista para este status.");

        const alt = {
            status: novo,
            statusGrupo: cfg.grupo,
            etaStatus: novo,
            etaGrupo: cfg.grupo,
            etaAtualizadoEm: agora,
            etaAtualizadoPor: por,
            etaHistorico: FV.arrayUnion({
                status: novo, em: agora, por,
                ...(cabista ? { cabista: cabista.nome } : {}),
                ...(texto ? { obs: texto } : {})
            })
        };

        if (novo === "Em aberto") {
            Object.assign(alt, {
                etaStatus: FV.delete(), etaGrupo: FV.delete(),
                etaCabistaId: FV.delete(), etaCabistaNome: FV.delete(), etaCabistaEmail: FV.delete(),
                etaDespachadoEm: FV.delete(), etaMotivo: FV.delete(), etaFimEm: FV.delete(),
                responsavelTratativa: FV.delete()
            });
        } else {
            if (cabista && cabista.id !== item.etaCabistaId) {
                const area = cabista.area || item.areaAtuacao || "Rede Externa";
                Object.assign(alt, {
                    etaCabistaId: cabista.id,
                    etaCabistaNome: cabista.nome,
                    etaCabistaEmail: cabista.email || "",
                    etaDespachadoEm: agora,
                    responsavelTratativa: cabista.nome,
                    areaAtuacao: area
                });
                if (item.areaAtuacao !== area || !item.direcionadoEm) alt.direcionadoEm = FV.serverTimestamp();
            }
            alt.etaMotivo = texto && novo !== "Fechado" ? texto : FV.delete();
            alt.etaFimEm = cfg.fim ? agora : FV.delete();
        }

        if (novo === "Fechado") {
            alt.justificativaEncerramento = texto;
            alt.encerradoEm = FV.serverTimestamp();
            alt.encerradoPor = uid;
        }
        if (anterior === "Fechado" && novo !== "Fechado") alt.reabertoEm = FV.serverTimestamp();
        return alt;
    }

    window.StatusCabista = {
        LISTA, POR_NOME, GRUPOS,
        NOMES: LISTA.map(s => s.nome),
        normalizar, grupo, config, classe, aplicarCores, montarAlteracao
    };
})();
