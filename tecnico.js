/*
 * PROJETO CABISTA - PORTAL DO TÉCNICO
 * Firebase Authentication anônimo
 * GPS, foto com compressão automática
 * Numeração oficial pelo Cloudflare Worker
 * Armazenamento offline com IndexedDB
 * Notificações por EmailJS
 */

document.addEventListener("DOMContentLoaded", () => {

    // ==========================================
    // 1. CONFIGURAÇÕES
    // ==========================================

    const firebaseConfig = {
        apiKey: "AIzaSyBBxp4rFHT67f68dh8VKEzaTVHIwAsEHUY",
        authDomain: "projeto-cabista-abc-mogi.firebaseapp.com",
        projectId: "projeto-cabista-abc-mogi",
        storageBucket: "projeto-cabista-abc-mogi.firebasestorage.app",
        messagingSenderId: "1088680332633",
        appId: "1:1088680332633:web:2163f9d686ead7c7c05048",
    };

    const WORKER_URL =
        "https://cabista-numeracao.olhovivoabcmogi.workers.dev/";

    const EMAILJS_PUBLIC_KEY = "SY-b3N4No9OnyymMy";
    const EMAILJS_SERVICE_ID = "service_h0metzm";
    const EMAILJS_TEMPLATE_ID = "template_6zyh879";

    const DB_NOME = "olho_vivo_offline_v1";
    const DB_VERSAO = 2;
    const STORE = "pendentes";
    const STORE_EMAILS = "emails_pendentes";

    // Limite atual preservado para compatibilidade
    // com o Cloudflare Worker.
    // 4 fotos por acionamento: cada uma até ~200 KB para caber no registro (limite 1 MB).
    const LIMITE_FOTO = 200000;

    if (!window.firebase) {
        console.error("Firebase SDK não foi carregado.");
        alert("Não foi possível iniciar o Firebase.");
        return;
    }

    if (!firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
    }

    const auth = firebase.auth();

    // ==========================================
    // 2. ELEMENTOS DO FORMULÁRIO
    // ==========================================

    const formOcorrencia =
        document.getElementById("form-apontamento");

    const inputTelefone =
        document.getElementById("contato");

    const btnGps =
        document.getElementById("btn-gps");

    const statusGps =
        document.getElementById("gps-status");

    const inputFile =
        document.getElementById("foto");

    const botaoEnviar =
        formOcorrencia?.querySelector('button[type="submit"]');

    const statusFila =
        document.getElementById("offline-status");

    const btnSincronizar =
        document.getElementById("btn-sincronizar");

    // ==========================================
    // CATÁLOGO OFICIAL DE CLUSTERS E ATs
    // ==========================================
    // Os cadastros são mantidos exclusivamente na Gestão/Firebase.
    // O cache local serve apenas para funcionamento sem conexão.

    const CATALOGO_URL =
        "https://cabista-clusters.olhovivoabcmogi.workers.dev/api/catalogo-tecnico";

    const CHAVE_CACHE_CATALOGO = "olho_vivo_catalogo_tecnico_v1";

    const seletorCluster = document.getElementById("cluster");
    const seletorAT = document.getElementById("at");
    const avisoCluster = document.getElementById("cluster-aviso");
    const avisoAT = document.getElementById("at-aviso");

    let catalogoAtual = null;
    let consultaCatalogoEmAndamento = null;

    function mostrarAvisoCluster(mensagem) {
        if (avisoCluster) avisoCluster.textContent = mensagem;
    }

    function validarCatalogo(dados) {
        if (
            !dados ||
            !Array.isArray(dados.clusters) ||
            !Array.isArray(dados.ats)
        ) {
            throw new Error(
                "O servidor retornou um catálogo inválido."
            );
        }

        const clusters = dados.clusters.filter(c =>
            c &&
            typeof c.id === "string" &&
            c.id.trim() &&
            typeof c.nome === "string" &&
            c.nome.trim()
        ).map(c => ({
            id: c.id.trim(),
            nome: c.nome.trim()
        }));

        const ids = new Set(clusters.map(c => c.id));

        const ats = dados.ats.filter(a =>
            a &&
            typeof a.sigla === "string" &&
            a.sigla.trim() &&
            typeof a.nome === "string" &&
            a.nome.trim() &&
            typeof a.clusterId === "string" &&
            ids.has(a.clusterId)
        ).map(a => ({
            sigla: a.sigla.trim(),
            nome: a.nome.trim(),
            clusterId: a.clusterId
        }));

        return { clusters, ats };
    }

    function lerCatalogoCache() {
        try {
            const bruto = localStorage.getItem(
                CHAVE_CACHE_CATALOGO
            );

            return bruto
                ? validarCatalogo(JSON.parse(bruto))
                : null;

        } catch (erro) {
            console.warn(
                "Cache do catálogo indisponível:",
                erro
            );
            return null;
        }
    }

    function atualizarATs() {
        if (!seletorCluster || !seletorAT) return;

        const cluster = catalogoAtual?.clusters.find(
            c => c.nome === seletorCluster.value
        );

        const lista = cluster
            ? catalogoAtual.ats.filter(
                a => a.clusterId === cluster.id
            )
            : [];

        const selecaoAnterior = seletorAT.value;

        seletorAT.replaceChildren();

        const placeholder = document.createElement("option");
        placeholder.value = "";

        placeholder.textContent = !cluster
            ? "-- Selecione primeiro o Cluster --"
            : lista.length
                ? "-- Selecione a AT --"
                : "-- Nenhuma AT ativa cadastrada --";

        seletorAT.appendChild(placeholder);

        for (const at of lista) {
            const opcao = document.createElement("option");

            opcao.value = at.sigla;
            opcao.textContent =
                `${at.sigla} - ${at.nome}`;

            seletorAT.appendChild(opcao);
        }

        seletorAT.value = lista.some(
            a => a.sigla === selecaoAnterior
        )
            ? selecaoAnterior
            : "";

        seletorAT.disabled = !cluster || lista.length === 0;

        if (avisoAT) {
            avisoAT.textContent = !cluster
                ? "Selecione um cluster para visualizar suas ATs."
                : lista.length
                    ? "Selecione a área técnica correspondente."
                    : "Este cluster não possui ATs ativas cadastradas.";
        }
    }

    function aplicarCatalogo(dados, origem) {
        catalogoAtual = validarCatalogo(dados);

        if (!seletorCluster || !seletorAT) return;

        const selecaoAnterior = seletorCluster.value;

        seletorCluster.replaceChildren();

        const placeholder = document.createElement("option");
        placeholder.value = "";

        placeholder.textContent = catalogoAtual.clusters.length
            ? "-- Selecione o Cluster --"
            : "-- Nenhum cluster ativo cadastrado --";

        seletorCluster.appendChild(placeholder);

        for (const cluster of catalogoAtual.clusters) {
            const opcao = document.createElement("option");

            // Preserva o formato de cluster usado
            // pelas ocorrências existentes.
            opcao.value = cluster.nome;
            opcao.textContent = cluster.nome;

            seletorCluster.appendChild(opcao);
        }

        seletorCluster.value = catalogoAtual.clusters.some(
            c => c.nome === selecaoAnterior
        )
            ? selecaoAnterior
            : "";

        seletorCluster.disabled =
            catalogoAtual.clusters.length === 0;

        atualizarATs();

        mostrarAvisoCluster(
            origem === "cache"
                ? "Catálogo salvo neste dispositivo (offline). Atualizaremos quando houver conexão."
                : `${catalogoAtual.clusters.length} cluster(s) ativo(s) carregado(s) do cadastro oficial.`
        );
    }

    async function carregarCatalogoOficial() {
        if (consultaCatalogoEmAndamento) {
            return consultaCatalogoEmAndamento;
        }

        consultaCatalogoEmAndamento = (async () => {
            try {
                const usuario = await autenticarTecnico();
                const token = await usuario.getIdToken();

                const resposta = await fetch(CATALOGO_URL, {
                    method: "GET",
                    headers: {
                        Authorization: "Bearer " + token
                    },
                    cache: "no-store"
                });

                if (!resposta.ok) {
                    throw new Error(
                        `Consulta HTTP ${resposta.status}`
                    );
                }

                const dados = await resposta.json();
                const catalogo = validarCatalogo(dados);

                // Nunca grava erro ou resposta malformada
                // sobre o cache válido.
                aplicarCatalogo(catalogo, "servidor");

                try {
                    localStorage.setItem(
                        CHAVE_CACHE_CATALOGO,
                        JSON.stringify(catalogo)
                    );
                } catch (erroCache) {
                    console.warn(
                        "Não foi possível guardar o catálogo offline:",
                        erroCache
                    );
                }

                console.info(
                    "Catálogo oficial carregado:",
                    catalogo.clusters.length,
                    "cluster(s) e",
                    catalogo.ats.length,
                    "AT(s)."
                );

            } catch (erro) {
                console.warn(
                    "Catálogo oficial indisponível:",
                    erro.message || erro
                );

                if (!catalogoAtual) {
                    const cache = lerCatalogoCache();

                    if (cache) {
                        aplicarCatalogo(cache, "cache");
                    }
                }

                if (!catalogoAtual) {
                    mostrarAvisoCluster(
                        "Não foi possível carregar os cadastros. Conecte-se à internet e atualize a página."
                    );

                    if (seletorCluster) {
                        seletorCluster.disabled = true;
                    }

                    if (seletorAT) {
                        seletorAT.disabled = true;
                    }

                } else {
                    mostrarAvisoCluster(
                        "Sem atualização do servidor. Utilizando o último catálogo disponível no dispositivo."
                    );
                }
            }

        })().finally(() => {
            consultaCatalogoEmAndamento = null;
        });

        return consultaCatalogoEmAndamento;
    }

    if (seletorCluster && seletorAT) {
        seletorCluster.addEventListener(
            "change",
            atualizarATs
        );

        // Apresenta o último catálogo imediatamente,
        // inclusive sem internet.
        const cacheInicial = lerCatalogoCache();

        if (cacheInicial) {
            aplicarCatalogo(cacheInicial, "cache");
        } else {
            seletorCluster.disabled = true;
            seletorAT.disabled = true;
            atualizarATs();
        }
    }

    // Campos adicionais, sem substituir a localização GPS.
    const CAMPOS_ENDERECO = [
        "logradouro",
        "numero",
        "bairro",
        "cidade",
        "uf",
        "cep"
    ];

    const campoEndereco = (nome) =>
        document.getElementById(nome);

    const statusEndereco =
        document.getElementById("endereco-status");

    let consultaEnderecoAtual = 0;

    function obterEndereco() {
        const dados = {};

        for (const campo of CAMPOS_ENDERECO) {
            dados[campo] = (
                campoEndereco(campo)?.value || ""
            ).trim();
        }

        dados.cep = formatarCep(dados.cep);
        dados.uf = dados.uf.toUpperCase();

        return dados;
    }
        function formatarCep(valor) {
        const digitos = String(valor || "").replace(/\D/g, "").slice(0, 8);
        return digitos.length > 5
            ? digitos.slice(0, 5) + "-" + digitos.slice(5)
            : digitos;
    }

    campoEndereco("cep")?.addEventListener("blur", () => {
        campoEndereco("cep").value =
            formatarCep(campoEndereco("cep").value);
    });

    campoEndereco("uf")?.addEventListener("blur", () => {
        campoEndereco("uf").value =
            campoEndereco("uf").value.trim().toUpperCase();
    });

    // ==========================================
    // CONSULTA DE ENDEREÇO
    // ==========================================

    const seletorEnderecos =
        document.getElementById("enderecos-encontrados");

    const btnAplicarEndereco =
        document.getElementById("btn-aplicar-endereco");

    let versaoConsultaManual = 0;
    let candidatosEndereco = [];
    let consultaManualPendente = false;
    let divergenciaEndereco = false;

    function avisoEndereco(mensagem) {
        if (statusEndereco) {
            statusEndereco.textContent = mensagem;
        }
    }

    function normalizarLogradouro(valor) {
        return String(valor || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(
                /\b(rua|r|avenida|av|travessa|tv|alameda|praca)\.?\s+/g,
                ""
            )
            .replace(/[^a-z0-9]/g, "");
    }

    function ocultarSugestoes() {
        candidatosEndereco = [];

        if (seletorEnderecos) {
            seletorEnderecos.replaceChildren();
            seletorEnderecos.hidden = true;
        }

        if (btnAplicarEndereco) {
            btnAplicarEndereco.hidden = true;
        }
    }

    function aplicarDadosViaCep(dados) {
        const mapa = {
            logradouro: dados.logradouro,
            bairro: dados.bairro,
            cidade: dados.localidade,
            uf: dados.uf,
            cep: formatarCep(dados.cep)
        };

        for (const [nome, valor] of Object.entries(mapa)) {
            if (valor && campoEndereco(nome)) {
                campoEndereco(nome).value = valor;
            }
        }

        // O número do imóvel não é alterado automaticamente.
        divergenciaEndereco = false;
    }

    async function consultarCepManual() {
        const cep = (
            campoEndereco("cep")?.value || ""
        ).replace(/\D/g, "");

        const versao = ++versaoConsultaManual;

        ocultarSugestoes();
        divergenciaEndereco = false;

        if (!cep) return;

        if (cep.length !== 8) {
            avisoEndereco(
                "CEP incompleto. Informe oito dígitos."
            );
            return;
        }

        consultaManualPendente = true;
        avisoEndereco("Consultando o CEP...");

        try {
            const resposta = await fetch(
                `https://viacep.com.br/ws/${cep}/json/`
            );

            if (!resposta.ok) {
                throw new Error("Consulta indisponível");
            }

            const dados = await resposta.json();

            if (versao !== versaoConsultaManual) return;

            if (dados.erro) {
                avisoEndereco(
                    "CEP não encontrado. Confira o número informado."
                );
                return;
            }

            const ruaAtual =
                campoEndereco("logradouro")?.value.trim() || "";

            if (
                ruaAtual &&
                dados.logradouro &&
                normalizarLogradouro(ruaAtual) !==
                normalizarLogradouro(dados.logradouro)
            ) {
                divergenciaEndereco = true;

                if (!window.confirm(
                    `O CEP ${formatarCep(cep)} está associado a "${dados.logradouro}".\n` +
                    `A rua informada é "${ruaAtual}".\n\n` +
                    "Deseja usar o endereço retornado pelo CEP?"
                )) {
                    avisoEndereco(
                        "Atenção: rua e CEP divergentes. Confira antes de enviar."
                    );
                    return;
                }
            }

            aplicarDadosViaCep(dados);

            avisoEndereco(
                "Endereço consultado pelo CEP. Confira o número e o trecho da rua."
            );

        } catch (erro) {
            if (versao === versaoConsultaManual) {
                avisoEndereco(
                    "Consulta indisponível. Confira o endereço manualmente; o envio permanece disponível."
                );
            }

        } finally {
            if (versao === versaoConsultaManual) {
                consultaManualPendente = false;
            }
        }
    }

    async function consultarRuaManual() {
        const rua =
            campoEndereco("logradouro")?.value.trim() || "";

        const cidade =
            campoEndereco("cidade")?.value.trim() || "";

        const uf = (
            campoEndereco("uf")?.value || ""
        ).trim().toUpperCase();

        const versao = ++versaoConsultaManual;

        ocultarSugestoes();
        divergenciaEndereco = false;

        if (
            rua.length < 3 ||
            cidade.length < 2 ||
            !/^[A-Z]{2}$/.test(uf)
        ) {
            avisoEndereco(
                "Para consultar a rua, informe logradouro, cidade e UF."
            );
            return;
        }

        consultaManualPendente = true;

        avisoEndereco(
            "Pesquisando CEPs para o logradouro..."
        );

        try {
            const url =
                `https://viacep.com.br/ws/` +
                `${encodeURIComponent(uf)}/` +
                `${encodeURIComponent(cidade)}/` +
                `${encodeURIComponent(rua)}/json/`;

            const resposta = await fetch(url);

            if (!resposta.ok) {
                throw new Error("Consulta indisponível");
            }

            const dados = await resposta.json();

            if (versao !== versaoConsultaManual) return;

            if (!Array.isArray(dados) || !dados.length) {
                avisoEndereco(
                    "Não foi encontrado CEP para a rua informada. Confira os dados."
                );
                return;
            }

            candidatosEndereco = dados
                .filter(d => d.cep && d.logradouro)
                .slice(0, 50);

            if (
                !candidatosEndereco.length ||
                !seletorEnderecos ||
                !btnAplicarEndereco
            ) {
                return;
            }

            const placeholder =
                document.createElement("option");

            placeholder.value = "";
            placeholder.textContent =
                "Selecione o endereço e o CEP corretos";

            seletorEnderecos.append(placeholder);

            candidatosEndereco.forEach((dados, indice) => {
                const opcao =
                    document.createElement("option");

                opcao.value = String(indice);

                opcao.textContent =
                    `${dados.logradouro} — ` +
                    `${dados.bairro || "bairro não informado"} — ` +
                    `${dados.cep}`;

                seletorEnderecos.append(opcao);
            });

            seletorEnderecos.hidden = false;
            btnAplicarEndereco.hidden = false;

            avisoEndereco(
                "Selecione o endereço correto. Uma mesma rua pode ter vários CEPs."
            );

        } catch (erro) {
            if (versao === versaoConsultaManual) {
                avisoEndereco(
                    "Não foi possível pesquisar a rua. Confira os dados manualmente."
                );
            }

        } finally {
            if (versao === versaoConsultaManual) {
                consultaManualPendente = false;
            }
        }
    }

    campoEndereco("cep")?.addEventListener(
        "change",
        consultarCepManual
    );

    campoEndereco("logradouro")?.addEventListener(
        "change",
        consultarRuaManual
    );

    btnAplicarEndereco?.addEventListener("click", () => {
        const escolha = seletorEnderecos?.value;

        if (
            escolha === "" ||
            escolha === undefined
        ) {
            return;
        }

        const dados =
            candidatosEndereco[Number(escolha)];

        if (!dados) return;

        ++versaoConsultaManual;

        aplicarDadosViaCep(dados);
        ocultarSugestoes();

        avisoEndereco(
            "Endereço selecionado. Confira o número do imóvel."
        );
    });

    async function consultarEnderecoGps(
        latitude,
        longitude,
        versao
    ) {
        if (statusEndereco) {
            statusEndereco.textContent =
                "Consultando endereço aproximado...";
        }

        try {
            const url =
                "https://nominatim.openstreetmap.org/reverse" +
                "?format=jsonv2&addressdetails=1&zoom=18" +
                "&accept-language=pt-BR&lat=" +
                encodeURIComponent(latitude) +
                "&lon=" +
                encodeURIComponent(longitude);

            const resposta = await fetch(url, {
                headers: {
                    Accept: "application/json"
                }
            });

            if (!resposta.ok) {
                throw new Error(
                    "Serviço de endereço indisponível"
                );
            }

            const resultado = await resposta.json();

            if (versao !== consultaEnderecoAtual) return;

            const a = resultado.address || {};

            const endereco = {
                logradouro:
                    a.road ||
                    a.pedestrian ||
                    a.residential ||
                    a.footway ||
                    a.path ||
                    "",

                numero: a.house_number || "",

                bairro:
                    a.suburb ||
                    a.neighbourhood ||
                    a.quarter ||
                    a.city_district ||
                    "",

                cidade:
                    a.city ||
                    a.town ||
                    a.municipality ||
                    a.village ||
                    "",

                uf: ({
                    "São Paulo": "SP",
                    "Rio de Janeiro": "RJ",
                    "Minas Gerais": "MG",
                    "Espírito Santo": "ES"
                })[a.state] ||
                    a["ISO3166-2-lvl4"]?.split("-").pop() ||
                    "",

                cep: formatarCep(a.postcode || "")
            };

            for (const nome of CAMPOS_ENDERECO) {
                const campo = campoEndereco(nome);

                if (
                    campo &&
                    !campo.value.trim() &&
                    endereco[nome]
                ) {
                    campo.value = endereco[nome];
                }
            }

            if (statusEndereco) {
                statusEndereco.textContent =
                    "Endereço aproximado consultado. Confira número, CEP e demais campos antes de enviar.";
            }

        } catch (erro) {
            if (versao !== consultaEnderecoAtual) return;

            if (statusEndereco) {
                statusEndereco.textContent =
                    "Não foi possível consultar o endereço automaticamente. Preencha ou corrija manualmente; o GPS foi preservado.";
            }

            console.warn(
                "Consulta de endereço indisponível:",
                erro.message
            );
        }
    }

    let latCapturada = null;
    let lngCapturada = null;

    let envioEmAndamento = false;
    let sincronizando = false;
    let sincronizandoEmails = false;
    let novaVerificacaoEmails = false;

    // ==========================================
    // AUTENTICAÇÃO FIREBASE
    // ==========================================

    let promessaAutenticacao = null;

    function autenticarTecnico() {
        if (promessaAutenticacao) {
            return promessaAutenticacao;
        }

        promessaAutenticacao = (async () => {
            const usuarioAtual = await new Promise(
                (resolve, reject) => {
                    let cancelarObservacao = null;

                    cancelarObservacao =
                        auth.onAuthStateChanged(
                            (usuario) => {
                                if (cancelarObservacao) {
                                    cancelarObservacao();
                                }

                                resolve(usuario);
                            },
                            reject
                        );
                }
            );

            if (usuarioAtual) {
                return usuarioAtual;
            }

            const credencial =
                await auth.signInAnonymously();

            return credencial.user;

        })().catch((erro) => {
            promessaAutenticacao = null;
            throw erro;
        });

        return promessaAutenticacao;
    }

    autenticarTecnico()
        .then(async () => {
            console.log(
                "Firebase Authentication inicializado."
            );

            // Carrega os clusters e ATs após autenticar.
            await carregarCatalogoOficial();
        })
        .catch((erro) => {
            console.error(
                "Erro na autenticação do técnico:",
                erro.code || erro.message
            );

            mostrarAvisoCluster(
                "Não foi possível autenticar para consultar os cadastros."
            );
        });

    // ==========================================
    // FORMATAÇÃO DE TELEFONE
    // ==========================================
        function formatarTelefone(valorBruto) {

        const numeros = String(valorBruto || "")
            .replace(/\D/g, "");

        if (!numeros) {
            return "";
        }

        if (numeros.length === 11) {
            return "(" + numeros.slice(0, 2) + ") " +
                numeros.slice(2, 7) + "-" +
                numeros.slice(7, 11);
        }

        if (numeros.length === 10) {
            return "(" + numeros.slice(0, 2) + ") " +
                numeros.slice(2, 6) + "-" +
                numeros.slice(6, 10);
        }

        if (numeros.length === 9) {
            return "(11) " +
                numeros.slice(0, 5) + "-" +
                numeros.slice(5, 9);
        }

        if (numeros.length === 8) {
            return "(11) " +
                numeros.slice(0, 4) + "-" +
                numeros.slice(4, 8);
        }

        return valorBruto;
    }

    if (inputTelefone) {

        inputTelefone.addEventListener("blur", () => {
            inputTelefone.value =
                formatarTelefone(inputTelefone.value);
        });

        inputTelefone.addEventListener("focus", () => {

            const numeros = inputTelefone.value
                .replace(/\D/g, "");

            if (numeros.length >= 8) {
                inputTelefone.select();
            }
        });
    }

    // ==========================================
    // 5. CAPTURA DE LOCALIZAÇÃO GPS
    // ==========================================

    if (btnGps) {

        btnGps.addEventListener("click", (evento) => {

            evento.preventDefault();

            if (!navigator.geolocation) {

                if (statusGps) {
                    statusGps.textContent =
                        "Geolocalização não suportada pelo navegador.";

                    statusGps.style.color = "#dc2626";
                }

                return;
            }

            btnGps.disabled = true;

            if (statusGps) {
                statusGps.textContent =
                    "Obtendo localização GPS...";

                statusGps.style.color = "#64748b";
            }

            navigator.geolocation.getCurrentPosition(

                (posicao) => {

                    latCapturada =
                        posicao.coords.latitude;

                    lngCapturada =
                        posicao.coords.longitude;

                    const latitude =
                        document.getElementById("latitude");

                    const longitude =
                        document.getElementById("longitude");

                    if (latitude) {
                        latitude.value = latCapturada;
                    }

                    if (longitude) {
                        longitude.value = lngCapturada;
                    }

                    if (statusGps) {

                        statusGps.textContent =
                            "📍 Localização capturada: " +
                            latCapturada.toFixed(6) + ", " +
                            lngCapturada.toFixed(6);

                        statusGps.style.color = "#16a34a";
                    }

                    btnGps.disabled = false;

                    consultarEnderecoGps(
                        latCapturada,
                        lngCapturada,
                        ++consultaEnderecoAtual
                    );
                },

                (erro) => {

                    latCapturada = null;
                    lngCapturada = null;
                    consultaEnderecoAtual++;

                    const latitude =
                        document.getElementById("latitude");

                    const longitude =
                        document.getElementById("longitude");

                    if (latitude) latitude.value = "";
                    if (longitude) longitude.value = "";

                    let mensagem =
                        "Não foi possível capturar a localização.";

                    if (erro.code === 1) {
                        mensagem = "Permissão de localização negada.";
                    } else if (erro.code === 2) {
                        mensagem = "Localização indisponível neste momento.";
                    } else if (erro.code === 3) {
                        mensagem = "Tempo esgotado ao obter localização.";
                    }

                    if (statusGps) {
                        statusGps.textContent = mensagem;
                        statusGps.style.color = "#dc2626";
                    }

                    btnGps.disabled = false;
                },

                {
                    enableHighAccuracy: true,
                    timeout: 15000,
                    maximumAge: 0
                }
            );
        });
    }

    // ==========================================
    // 6. PROCESSAMENTO E COMPRESSÃO DAS FOTOS
    // ==========================================

    function converterFotoBase64(arquivo) {

        return new Promise((resolve, reject) => {

            if (!arquivo) {
                reject(
                    new Error("Foto não selecionada.")
                );
                return;
            }

            const leitor = new FileReader();

            leitor.onload = () => {
                resolve(leitor.result);
            };

            leitor.onerror = () => {
                reject(
                    new Error("Não foi possível ler a foto.")
                );
            };

            leitor.readAsDataURL(arquivo);
        });
    }

    function carregarImagem(arquivo) {

        return new Promise((resolve, reject) => {

            const url = URL.createObjectURL(arquivo);
            const imagem = new Image();

            imagem.onload = () => {
                resolve({
                    imagem,
                    url
                });
            };

            imagem.onerror = () => {
                URL.revokeObjectURL(url);

                reject(
                    new Error(
                        "Não foi possível abrir a foto. " +
                        "Selecione uma imagem JPG, PNG " +
                        "ou outro formato compatível."
                    )
                );
            };

            imagem.src = url;
        });
    }

    async function comprimirFoto(arquivo) {

        if (!arquivo) {
            throw new Error("Selecione uma foto.");
        }

        console.log(
            "Foto original:",
            arquivo.name,
            arquivo.size,
            "bytes"
        );

        // Mantém arquivos já compatíveis,
        // evitando processamento desnecessário.
        if (
            arquivo.type === "image/jpeg" &&
            arquivo.size <= 600000
        ) {

            const original =
                await converterFotoBase64(arquivo);

            if (new Blob([original]).size <= LIMITE_FOTO) {

                console.log(
                    "Foto já está dentro do limite."
                );

                return original;
            }
        }

        const { imagem, url } =
            await carregarImagem(arquivo);

        try {

            const larguraOriginal =
                imagem.naturalWidth || imagem.width;

            const alturaOriginal =
                imagem.naturalHeight || imagem.height;

            if (
                !larguraOriginal ||
                !alturaOriginal
            ) {
                throw new Error(
                    "A foto não possui dimensões válidas."
                );
            }

            // Resolução inicial adequada para
            // registrar falhas em campo.
            let maiorDimensao = 1600;

            // Reduz gradualmente a resolução
            // quando necessário.
            const resolucoes = [
                1600,
                1400,
                1200,
                1000,
                900,
                800,
                640,
                480
            ];

            const qualidades = [
                0.82,
                0.72,
                0.62,
                0.52,
                0.42,
                0.32
            ];

            let melhorResultado = null;

            for (const resolucao of resolucoes) {

                maiorDimensao = resolucao;

                const escala = Math.min(
                    1,
                    maiorDimensao /
                    Math.max(
                        larguraOriginal,
                        alturaOriginal
                    )
                );

                const largura = Math.max(
                    1,
                    Math.round(larguraOriginal * escala)
                );

                const altura = Math.max(
                    1,
                    Math.round(alturaOriginal * escala)
                );

                const canvas =
                    document.createElement("canvas");

                canvas.width = largura;
                canvas.height = altura;

                const contexto =
                    canvas.getContext("2d");

                if (!contexto) {
                    throw new Error(
                        "O navegador não conseguiu " +
                        "processar a imagem."
                    );
                }

                contexto.imageSmoothingEnabled = true;
                contexto.imageSmoothingQuality = "high";

                // Fundo branco para imagens com
                // transparência, como PNG.
                contexto.fillStyle = "#ffffff";
                contexto.fillRect(
                    0,
                    0,
                    largura,
                    altura
                );

                contexto.drawImage(
                    imagem,
                    0,
                    0,
                    largura,
                    altura
                );

                for (const qualidade of qualidades) {

                    const resultado =
                        canvas.toDataURL(
                            "image/jpeg",
                            qualidade
                        );

                    if (
                        !resultado.startsWith(
                            "data:image/jpeg"
                        )
                    ) {
                        throw new Error(
                            "O navegador não conseguiu " +
                            "converter a foto para JPEG."
                        );
                    }

                    const tamanho =
                        new Blob([resultado]).size;

                    melhorResultado = resultado;

                    if (tamanho <= LIMITE_FOTO) {

                        console.log(
                            "Foto comprimida com sucesso:",
                            {
                                largura,
                                altura,
                                qualidade,
                                tamanhoFinal: tamanho
                            }
                        );

                        return resultado;
                    }
                }
            }

            // Proteção caso a imagem continue
            // ultrapassando o limite.
            if (
                melhorResultado &&
                new Blob([melhorResultado]).size <= LIMITE_FOTO
            ) {
                return melhorResultado;
            }

            throw new Error(
                "Não foi possível reduzir a foto " +
                "ao tamanho permitido. " +
                "Selecione outra imagem."
            );

        } finally {

            URL.revokeObjectURL(url);
        }
    }

    // ==========================================
    // 7. ARMAZENAMENTO OFFLINE
    // ==========================================
        function abrirBanco() {

        return new Promise((resolve, reject) => {

            if (!window.indexedDB) {

                reject(
                    new Error(
                        "Este navegador não permite " +
                        "armazenamento offline."
                    )
                );

                return;
            }

            const req =
                indexedDB.open(DB_NOME, DB_VERSAO);

            req.onupgradeneeded = () => {

                const banco = req.result;

                if (!banco.objectStoreNames.contains(STORE)) {

                    banco.createObjectStore(
                        STORE,
                        { keyPath: "requestId" }
                    );
                }

                if (
                    !banco.objectStoreNames.contains(
                        STORE_EMAILS
                    )
                ) {

                    banco.createObjectStore(
                        STORE_EMAILS,
                        { keyPath: "requestId" }
                    );
                }
            };

            req.onsuccess = () => resolve(req.result);

            req.onerror = () => reject(
                req.error ||
                new Error(
                    "Falha no armazenamento offline."
                )
            );

            req.onblocked = () => reject(
                new Error(
                    "Feche outras abas do Projeto Cabista " +
                    "e tente novamente."
                )
            );
        });
    }

    async function transacao(
        tipo,
        acao,
        nomeStore = STORE
    ) {

        const banco = await abrirBanco();

        try {

            return await new Promise((resolve, reject) => {

                const tx =
                    banco.transaction(nomeStore, tipo);

                const req =
                    acao(tx.objectStore(nomeStore));

                let valor;

                req.onsuccess = () => {
                    valor = req.result;
                };

                req.onerror = () =>
                    reject(req.error);

                tx.oncomplete = () =>
                    resolve(valor);

                tx.onerror = () =>
                    reject(tx.error);

                tx.onabort = () => reject(
                    tx.error ||
                    new Error(
                        "Transação cancelada."
                    )
                );
            });

        } finally {

            banco.close();
        }
    }

    const guardar = (item) =>
        transacao(
            "readwrite",
            (store) => store.put(item)
        );

    const listar = () =>
        transacao(
            "readonly",
            (store) => store.getAll()
        );

    const excluir = (id) =>
        transacao(
            "readwrite",
            (store) => store.delete(id)
        );

    const guardarEmail = (item) =>
        transacao(
            "readwrite",
            (store) => store.put(item),
            STORE_EMAILS
        );

    const listarEmails = () =>
        transacao(
            "readonly",
            (store) => store.getAll(),
            STORE_EMAILS
        );

    const excluirEmail = (id) =>
        transacao(
            "readwrite",
            (store) => store.delete(id),
            STORE_EMAILS
        );

    async function atualizarFila(mensagem = "") {

        if (!statusFila) return;

        try {

            const itens = await listar();

            statusFila.textContent =
                `${itens.length} ocorrência(s) pendente(s).` +
                (mensagem ? ` ${mensagem}` : "");

        } catch (erro) {

            statusFila.textContent =
                "Armazenamento offline indisponível: " +
                erro.message;
        }
    }

    // ==========================================
    // 8. IDENTIFICADOR ÚNICO
    // ==========================================

    function criarRequestId() {

        if (
            !window.crypto ||
            typeof window.crypto.randomUUID !== "function"
        ) {

            throw new Error(
                "Identificador seguro indisponível. " +
                "Abra pelo localhost ou HTTPS."
            );
        }

        return window.crypto.randomUUID();
    }

    // ==========================================
    // 9. PREPARAÇÃO DO E-MAIL
    // ==========================================

    function prepararNotificacao(item, numero) {

        const dados = item.dados || {};

        let dataHora;

        try {

            dataHora = new Date(
                item.criadoEm || Date.now()
            ).toLocaleString("pt-BR");

        } catch (_) {

            dataHora =
                new Date().toLocaleString("pt-BR");
        }

        return {

            requestId: item.requestId,
            numero: numero,
            criadoEm: item.criadoEm,

            parametros: {

                id: numero,
                numero_ocorrencia: numero,

                dataHora: dataHora,
                data_hora: dataHora,

                nome: dados.nome || "",
                nome_tecnico: dados.nome || "",
                id_tecnico: dados.idTecnico || "",

                contato: dados.contato || "",

                cluster: dados.cluster || "",

                at: dados.at || "",
                area_tecnica: dados.at || "",

                tipoAtividade: dados.tipoAtividade || "",
                tipo_atividade: dados.tipoAtividade || "",
                matricula: dados.matricula || "",
                pon_atividade: dados.ponAtividade || "",
                cabo: dados.cabo || "",
                primaria: dados.primaria || "",
                fotos_zeus: dados.fotosZeus || "",
                manobra_contagem: dados.manobraContagem || "",
                tipoFalha: dados.tipoFalha || "",
                tipo_falha: dados.tipoFalha || "",

                logradouro: dados.logradouro || "",
                numero: dados.numero || "",
                bairro: dados.bairro || "",
                cidade: dados.cidade || "",
                uf: dados.uf || "",
                cep: dados.cep || "",

                endereco_completo: [
                    [dados.logradouro, dados.numero]
                        .filter(Boolean).join(", "),

                    dados.bairro,

                    [dados.cidade, dados.uf]
                        .filter(Boolean).join("/"),

                    dados.cep
                        ? "CEP: " + dados.cep
                        : ""

                ].filter(Boolean).join(" - "),

                observacoes: dados.observacoes || "",

                observacoes_adicionais:
                    dados.observacoes || ""
            }
        };
    }

    // ==========================================
    // 10. ENVIO PELO EMAILJS
    // ==========================================

    async function enviarEmail(itemEmail) {

        if (!navigator.onLine) {

            throw new Error(
                "Sem internet para enviar a notificação."
            );
        }

        if (
            !window.emailjs ||
            typeof window.emailjs.send !== "function"
        ) {

            throw new Error(
                "Biblioteca EmailJS não foi carregada."
            );
        }

        emailjs.init(EMAILJS_PUBLIC_KEY);

        await emailjs.send(
            EMAILJS_SERVICE_ID,
            EMAILJS_TEMPLATE_ID,
            itemEmail.parametros
        );

        console.log(
            "EmailJS: notificação enviada:",
            itemEmail.numero
        );
    }

    // ==========================================
    // 11. SINCRONIZAÇÃO DOS E-MAILS
    // ==========================================

    async function sincronizarEmailsPendentes() {

        if (!navigator.onLine) {
            return;
        }

        if (sincronizandoEmails) {
            novaVerificacaoEmails = true;
            return;
        }

        sincronizandoEmails = true;

        try {

            do {

                novaVerificacaoEmails = false;

                const emails = await listarEmails();

                console.log(
                    "EmailJS: notificações aguardando envio:",
                    emails.length
                );

                for (const itemEmail of emails) {

                    if (!navigator.onLine) {
                        break;
                    }

                    try {

                        await enviarEmail(itemEmail);

                        await excluirEmail(
                            itemEmail.requestId
                        );

                        console.log(
                            "EmailJS: notificação concluída:",
                            itemEmail.numero
                        );

                    } catch (erro) {

                        console.warn(
                            "EmailJS: notificação pendente:",
                            itemEmail.numero,
                            erro.message || erro
                        );

                        if (!navigator.onLine) {
                            break;
                        }
                    }
                }

            } while (
                novaVerificacaoEmails &&
                navigator.onLine
            );

        } catch (erro) {

            console.warn(
                "Falha ao processar fila de e-mails:",
                erro.message || erro
            );

        } finally {

            sincronizandoEmails = false;
        }
    }

    async function registrarNotificacao(
        item,
        numero
    ) {

        const notificacao =
            prepararNotificacao(item, numero);

        await guardarEmail(notificacao);

        console.log(
            "Notificação preparada para:",
            numero
        );

        await sincronizarEmailsPendentes();
    }

    // ==========================================
    // 12. ENVIO DA OCORRÊNCIA
    // ==========================================
        async function enviarItem(item) {

        const usuario =
            await autenticarTecnico();

        if (!usuario) {

            throw new Error(
                "Autenticação Firebase indisponível."
            );
        }

        const token =
            await usuario.getIdToken();

        const resposta = await fetch(
            WORKER_URL,
            {
                method: "POST",

                headers: {

                    "Content-Type": "application/json",

                    "Authorization": "Bearer " + token,

                    "X-Request-ID": item.requestId
                },

                body: JSON.stringify(item.dados)
            }
        );

        let resultado;

        try {

            resultado = await resposta.json();

        } catch (_) {

            throw new Error(
                "Resposta não confirmada. " +
                "Registro preservado para nova tentativa."
            );
        }

        if (
            !resposta.ok ||
            !resultado.sucesso ||
            !resultado.numeroFormatado
        ) {

            throw new Error(
                resultado.erro ||
                `Envio não confirmado (HTTP ${resposta.status}).`
            );
        }

        const numeroOficial =
            resultado.numeroFormatado;

        try {

            await registrarNotificacao(
                item,
                numeroOficial
            );

        } catch (erro) {

            console.warn(
                "Ocorrência confirmada, mas não foi " +
                "possível registrar a notificação:",
                erro.message || erro
            );
        }

        await excluir(item.requestId);

        return numeroOficial;
    }

    // ==========================================
    // 13. SINCRONIZAÇÃO DAS OCORRÊNCIAS
    // ==========================================

    async function sincronizarPendentes(
        mostrarResumo = false
    ) {

        if (
            sincronizando ||
            !navigator.onLine
        ) {

            await atualizarFila(
                navigator.onLine
                    ? "Sincronização já em andamento."
                    : "Sem internet."
            );

            return;
        }

        sincronizando = true;

        if (btnSincronizar) {
            btnSincronizar.disabled = true;
        }

        let enviados = 0;
        let falhas = 0;

        try {

            const itens = await listar();

            for (const item of itens) {

                try {

                    await enviarItem(item);
                    enviados++;

                } catch (erro) {

                    falhas++;

                    console.warn(
                        "Pendente preservado:",
                        item.requestId,
                        erro.message
                    );

                    if (!navigator.onLine) {
                        break;
                    }
                }
            }

            const resumo =
                `${enviados} sincronizada(s); ` +
                `${falhas} não confirmada(s).`;

            await atualizarFila(resumo);

            if (mostrarResumo) {

                alert(
                    resumo +
                    " Consulte a Gestão para confirmar os números."
                );
            }

        } catch (erro) {

            await atualizarFila(
                "Falha na fila: " + erro.message
            );

            if (mostrarResumo) {

                alert(
                    "Não foi possível sincronizar: " +
                    erro.message
                );
            }

        } finally {

            sincronizando = false;

            if (btnSincronizar) {
                btnSincronizar.disabled = false;
            }
        }

        await sincronizarEmailsPendentes();
    }

    // ==========================================
    // 14. BOTÃO DE SINCRONIZAÇÃO
    // ==========================================

    if (btnSincronizar) {

        btnSincronizar.addEventListener(
            "click",
            async () => {

                await sincronizarPendentes(true);
                await sincronizarEmailsPendentes();
            }
        );
    }

    // ==========================================
    // 15. RETORNO DA INTERNET
    // ==========================================

    window.addEventListener(
        "online",
        async () => {

            carregarCatalogoOficial();
            await sincronizarPendentes(false);
            await sincronizarEmailsPendentes();
        }
    );

    // ==========================================
    // 16. INICIALIZAÇÃO DAS FILAS
    // ==========================================

    atualizarFila();

    if (navigator.onLine) {

        sincronizarPendentes(false);
        sincronizarEmailsPendentes();
    }

    // ==========================================
        // 17. CADASTRO DE NOVAS OCORRÊNCIAS
    // ==========================================

    if (formOcorrencia) {

        formOcorrencia.addEventListener(
            "submit",
            async (evento) => {

                evento.preventDefault();

                if (envioEmAndamento) {
                    return;
                }

                const nome =
                    document.getElementById("nome")
                        ?.value.trim() || "";



                const contato =
                    inputTelefone?.value.trim() || "";

                const cluster =
                    document.getElementById("cluster")
                        ?.value || "";

                // AT selecionada pelo técnico.
                const at =
                    document.getElementById("at")
                        ?.value || "";

                const tipoAtividade =
                    document.getElementById("tipo-atividade")
                        ?.value || "";

                const matricula =
                    document.getElementById("matricula")
                        ?.value.trim() || "";

                const ponAtividade =
                    document.getElementById("pon-atividade")
                        ?.value.trim() || "";

                const cabo =
                    document.getElementById("cabo")
                        ?.value || "";

                const primaria =
                    document.getElementById("primaria")
                        ?.value.trim() || "";

                const fotosZeus =
                    document.getElementById("fotos-zeus")
                        ?.value || "";

                const manobraContagem =
                    document.getElementById("manobra-contagem")
                        ?.value || "";

                const tipoFalha =
                    document.getElementById("tipo-falha")
                        ?.value || "";

                const observacoes =
                    document.getElementById("observacoes")
                        ?.value.trim() || "";

                const arquivoFoto =
                    inputFile?.files?.[0];

                const arquivoFotoHgu =
                    document.getElementById("foto-hgu")?.files?.[0];

                const arquivoFotoCtop =
                    document.getElementById("foto-ctop")?.files?.[0];

                const arquivoFotoSecundaria =
                    document.getElementById("foto-secundaria")?.files?.[0];

                // Validação antes de salvar offline
                // ou enviar a ocorrência.
                if (
                    !nome ||
                    !contato ||
                    !cluster ||
                    !at ||
                    !tipoAtividade ||
                    !matricula ||
                    !ponAtividade ||
                    !cabo ||
                    !primaria ||
                    !fotosZeus ||
                    !manobraContagem ||
                    !tipoFalha ||
                    !arquivoFoto ||
                    !arquivoFotoHgu ||
                    !arquivoFotoCtop ||
                    !arquivoFotoSecundaria
                ) {

                    alert(
                        "Preencha os campos obrigatórios: " +
                        "nome, ID, telefone, cluster, " +
                        "matrícula, AT, tipo de atividade, PON, cabo, " +
                        "primária, fotos no Zeus, manobra, tipo de falha e as 4 fotos."
                    );

                    return;
                }

                if (!/^(0[1-9]|1[0-9]|20)$/.test(cabo)) {
                    alert("Cabo inválido. Selecione de 01 a 20.");
                    return;
                }

                if (!/^[1-9][0-9]{0,5}$/.test(primaria)) {
                    alert(
                        "Primária inválida. Use somente números, " +
                        "sem zero à esquerda (ex.: 7, e não 07)."
                    );
                    return;
                }

                // Confere a vinculação no catálogo oficial ou no cache validado.
                const clusterCadastrado = catalogoAtual?.clusters.find(
                    (item) => item.nome === cluster
                );

                const atValida = Boolean(clusterCadastrado) &&
                    catalogoAtual.ats.some(
                        (area) =>
                            area.clusterId === clusterCadastrado.id &&
                            area.sigla === at
                    );

                if (!atValida) {

                    alert(
                        "A AT selecionada não pertence " +
                        "ao cluster informado, ou ainda " +
                        "não foi cadastrada."
                    );

                    return;
                }

                if (consultaManualPendente) {

                    alert(
                        "Aguarde a consulta do endereço terminar antes de enviar."
                    );

                    return;
                }

                if (
                    divergenciaEndereco &&
                    !window.confirm(
                        "Rua e CEP podem não corresponder. " +
                        "Deseja enviar a ocorrência com os dados informados?"
                    )
                ) {
                    return;
                }

                envioEmAndamento = true;

                if (botaoEnviar) {

                    botaoEnviar.disabled = true;

                    botaoEnviar.textContent =
                        "Processando fotos (1 de 4)...";
                }

                try {

                    // Compressão automática antes
                    // de salvar ou enviar.
                    const foto =
                        await comprimirFoto(
                            arquivoFoto
                        );

                    const tamanhoFinal =
                        new Blob([foto]).size;

                    console.log(
                        "Tamanho final da foto:",
                        tamanhoFinal,
                        "bytes"
                    );

                    if (tamanhoFinal > LIMITE_FOTO) {

                        throw new Error(
                            "A foto continua acima " +
                            "do limite permitido."
                        );
                    }

                    if (botaoEnviar) {
                        botaoEnviar.textContent = "Processando fotos (2 de 4)...";
                    }
                    const fotoHgu = await comprimirFoto(arquivoFotoHgu);

                    if (botaoEnviar) {
                        botaoEnviar.textContent = "Processando fotos (3 de 4)...";
                    }
                    const fotoCtop = await comprimirFoto(arquivoFotoCtop);

                    if (botaoEnviar) {
                        botaoEnviar.textContent = "Processando fotos (4 de 4)...";
                    }
                    const fotoSecundaria = await comprimirFoto(arquivoFotoSecundaria);

                    for (const extra of [fotoHgu, fotoCtop, fotoSecundaria]) {
                        if (new Blob([extra]).size > LIMITE_FOTO) {
                            throw new Error("Uma das fotos continua acima do limite permitido.");
                        }
                    }

                    if (botaoEnviar) {

                        botaoEnviar.textContent =
                            "Salvando ocorrência...";
                    }

                    const item = {

                        requestId:
                            criarRequestId(),

                        criadoEm:
                            new Date().toISOString(),

                        dados: {

                            nome,
                            // Campo "ID do Técnico" removido do formulário:
                            // a matrícula ocupa esse lugar no registro.
                            idTecnico: matricula,
                            contato,
                            cluster,

                            // Informação enviada
                            // ao Cloudflare Worker.
                            at,

                            tipoAtividade,
                            matricula,
                            ponAtividade,
                            cabo,
                            primaria,
                            fotosZeus,
                            manobraContagem,
                            tipoFalha,
                            observacoes,
                            ...obterEndereco(),

                            // GPS preservado.
                            lat: latCapturada,
                            lng: lngCapturada,

                            foto,
                            fotoHgu,
                            fotoCtop,
                            fotoSecundaria
                        }
                    };

                    // Salva antes de enviar.
                    await guardar(item);

                    await atualizarFila(
                        "Ocorrência salva neste dispositivo."
                    );

                    // Limpa o formulário somente
                    // depois de salvar com sucesso.
                    formOcorrencia.reset();

                    consultaEnderecoAtual++;
                    versaoConsultaManual++;

                    consultaManualPendente = false;
                    divergenciaEndereco = false;

                    ocultarSugestoes();

                    if (statusEndereco) {
                        statusEndereco.textContent = "";
                    }

                    // Restaura a seleção das ATs
                    // conforme o cluster escolhido.
                    atualizarATs();

                    latCapturada = null;
                    lngCapturada = null;

                    if (statusGps) {

                        statusGps.textContent =
                            "Clique para capturar a localização.";

                        statusGps.style.color = "";
                    }

                    if (!navigator.onLine) {

                        alert(
                            "Ocorrência salva neste dispositivo, " +
                            "ainda SEM número oficial. " +
                            "Sincronize quando houver internet. " +
                            "Não limpe os dados do navegador."
                        );

                    } else {

                        try {

                            if (sincronizando) {

                                alert(
                                    "Ocorrência salva. " +
                                    "A sincronização já está em andamento. " +
                                    "Confira as pendências."
                                );

                            } else {

                                sincronizando = true;

                                if (btnSincronizar) {
                                    btnSincronizar.disabled = true;
                                }

                                try {

                                    const numero =
                                        await enviarItem(item);

                                    alert(
                                        "✅ Ocorrência cadastrada " +
                                        "com sucesso!\n\n" +
                                        "Número da Ocorrência: " +
                                        numero
                                    );

                                } finally {

                                    sincronizando = false;

                                    if (btnSincronizar) {
                                        btnSincronizar.disabled = false;
                                    }
                                }
                            }

                        } catch (erro) {

                            alert(
                                "Ocorrência salva neste dispositivo, " +
                                "mas o servidor NÃO confirmou o envio. " +
                                "Use Sincronizar pendentes quando " +
                                "houver conexão.\n\n" +
                                erro.message
                            );
                        }
                    }

                    await atualizarFila();

                } catch (erro) {

                    console.error(
                        "Falha ao salvar ocorrência:",
                        erro
                    );

                    alert(
                        "Não foi possível salvar a ocorrência. " +
                        "O formulário foi mantido.\n\n" +
                        erro.message
                    );

                } finally {

                    envioEmAndamento = false;

                    if (botaoEnviar) {

                        botaoEnviar.disabled = false;

                        botaoEnviar.textContent =
                            "Enviar Ocorrência para a Nuvem";
                    }
                }
            }
        );
    }

    console.log(
        "Projeto Cabista: portal do técnico inicializado."
    );

});