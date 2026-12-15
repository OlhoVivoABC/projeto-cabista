
"use strict";

// ======================================================
// PROJETO CABISTA — PESQUISA DE OCORRÊNCIAS
// Pesquisa acionada pelo botão Buscar
// ======================================================

(function () {
    let pesquisaAplicada = "";
    let pesquisaOriginal = null;

    function normalizar(valor) {
        return String(valor ?? "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .trim();
    }

    function correspondeAPesquisa(item) {
        if (!pesquisaAplicada) return true;

        const numero = String(item.numeroOcorrencia ?? "")
            .replace(/\D/g, "");

        const termoNumerico = pesquisaAplicada.replace(/\D/g, "");

        const campos = [
            item.numeroOcorrencia,
            numero,
            numero ? numero.padStart(4, "0") : "",
            numero ? "OCOR-" + numero.padStart(4, "0") : "",
            item.nome,
            item.contato,
            item.cluster,
            item.at,
            item.tipoAtividade,
            item.matricula,
            item.ponAtividade,
            item.cabo,
            item.primaria,
            item.tipoFalha,
            item.status,
            item.areaAtuacao,
            item.responsavelTratativa,
            item.logradouro,
            item.numero,
            item.bairro,
            item.cidade,
            item.uf,
            item.cep,
            item.observacoes
        ];

        if (typeof obterDescricaoAT === "function") {
            campos.push(obterDescricaoAT(item));
        }

        const encontrouTexto = campos.some(campo =>
            normalizar(campo).includes(pesquisaAplicada)
        );

        const encontrouNumero =
            termoNumerico.length > 0 &&
            numero.length > 0 &&
            numero === termoNumerico;

        return encontrouTexto || encontrouNumero;
    }

    function atualizarContador() {
        const contador = document.getElementById(
            "pesquisa-ocorrencias-resultado"
        );

        if (!contador) return;

        if (!pesquisaAplicada) {
            contador.textContent = "";
            return;
        }

        const quantidade =
            typeof ocorrenciasFiltradas === "function"
                ? ocorrenciasFiltradas().length
                : 0;

        contador.textContent =
            quantidade === 1
                ? "1 ocorrência encontrada."
                : quantidade + " ocorrências encontradas.";
    }

    function instalarPesquisa() {
        const filtros = document.querySelector(
            "#portal-gestao .filtros-detalhados"
        );

        if (!filtros) {
            console.warn(
                "Projeto Cabista: área de filtros da Gestão não encontrada."
            );
            return;
        }

        if (document.getElementById("pesquisa-ocorrencias")) {
            return;
        }

        if (typeof ocorrenciasFiltradas !== "function" ||
            typeof renderizarLista !== "function") {
            console.error(
                "Projeto Cabista: gestao.js precisa ser carregado antes da pesquisa."
            );
            return;
        }

        pesquisaOriginal = ocorrenciasFiltradas;

        // Mantém os filtros existentes e acrescenta a pesquisa.
        ocorrenciasFiltradas = function (incluirStatus = true) {
            const resultados = pesquisaOriginal(incluirStatus);

            if (!pesquisaAplicada) return resultados;

            return resultados.filter(correspondeAPesquisa);
        };

        const area = document.createElement("section");
        area.id = "pesquisa-ocorrencias";
        area.setAttribute("aria-label", "Pesquisar ocorrências");

        area.style.cssText = [
            "margin:18px 0",
            "padding:16px",
            "border:1px solid #e2e8f0",
            "border-radius:10px",
            "background:#f8fafc"
        ].join(";");

        area.innerHTML = `
            <label
                for="pesquisa-ocorrencias-campo"
                style="display:block;font-weight:bold;margin-bottom:9px;"
            >
                Localizar ocorrência
            </label>

            <div style="
                display:flex;
                flex-wrap:wrap;
                gap:9px;
                align-items:center;
            ">
                <input
                    id="pesquisa-ocorrencias-campo"
                    type="search"
                    placeholder="Número, técnico, Cluster, AT ou endereço"
                    autocomplete="off"
                    style="
                        flex:1;
                        min-width:190px;
                        padding:11px;
                        border:1px solid #cbd5e1;
                        border-radius:7px;
                        font-size:0.95rem;
                    "
                >

                <button
                    id="pesquisa-ocorrencias-buscar"
                    type="button"
                    style="
                        background:#660099;
                        color:white;
                        border:0;
                        border-radius:7px;
                        padding:11px 17px;
                        font-weight:bold;
                        cursor:pointer;
                    "
                >
                    Buscar
                </button>

                <button
                    id="pesquisa-ocorrencias-limpar"
                    type="button"
                    style="
                        background:#e2e8f0;
                        color:#334155;
                        border:0;
                        border-radius:7px;
                        padding:11px 17px;
                        font-weight:bold;
                        cursor:pointer;
                    "
                >
                    Limpar
                </button>
            </div>

            <p
                id="pesquisa-ocorrencias-resultado"
                role="status"
                aria-live="polite"
                style="
                    margin:10px 0 0;
                    color:#475569;
                    font-size:0.85rem;
                "
            ></p>
        `;

        filtros.parentNode.insertBefore(area, filtros);

        const campo = document.getElementById(
            "pesquisa-ocorrencias-campo"
        );

        const buscar = document.getElementById(
            "pesquisa-ocorrencias-buscar"
        );

        const limpar = document.getElementById(
            "pesquisa-ocorrencias-limpar"
        );

        function executarPesquisa() {
            pesquisaAplicada = normalizar(campo.value);
            renderizarLista();
            atualizarContador();
        }

        buscar.addEventListener("click", executarPesquisa);

        campo.addEventListener("keydown", evento => {
            if (evento.key === "Enter") {
                evento.preventDefault();
                executarPesquisa();
            }
        });

        limpar.addEventListener("click", () => {
            campo.value = "";
            pesquisaAplicada = "";
            renderizarLista();
            atualizarContador();
            campo.focus();
        });

        // Atualiza a quantidade quando a lista é renderizada,
        // inclusive após alterações dos filtros existentes.
        const renderizacaoOriginal = renderizarLista;

        renderizarLista = function (...argumentos) {
            const resultado = renderizacaoOriginal(...argumentos);
            atualizarContador();
            return resultado;
        };

        console.log(
            "Projeto Cabista: pesquisa de ocorrências instalada."
        );
    }

    if (document.readyState === "loading") {
        document.addEventListener(
            "DOMContentLoaded",
            instalarPesquisa,
            { once: true }
        );
    } else {
        instalarPesquisa();
    }
})();
