import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import QRCode from "qrcode";

const invoke = (...args) => {
  const command = window.__TAURI__?.core?.invoke;
  if (!command) return Promise.reject(new Error("Abra este painel pelo aplicativo Melancholy Boost."));
  return command(...args);
};

const icons = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 2z"/></svg>',
  clean: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>',
  game: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 8h12a4 4 0 0 1 3.8 5.3l-1.2 3.6a2 2 0 0 1-3.3.8L14 14h-4l-3.3 3.7a2 2 0 0 1-3.3-.8l-1.2-3.6A4 4 0 0 1 6 8z"/><path d="M7 10v4m-2-2h4m7-1h.01M18 13h.01"/></svg>',
  restore: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5m4-1v5l3 2"/></svg>',
  custom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 3v3m0 12v3M3 12h3m12 0h3"/><circle cx="12" cy="12" r="6"/><path d="m9.5 12 1.7 1.7 3.5-3.5"/></svg>',
  network: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="5" cy="12" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="m7 11 10-5M7 13l10 5"/></svg>',
  donate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"/><path d="M8 12h8m-4-4v8"/></svg>',
};

const navigation = [
  { heading: "MÓDULOS DO HELPER", items: [
    ["home", "Visão Geral"],
    ["settings", "Tweaks do Sistema"],
    ["custom", "Personalizado"],
    ["network", "Rede & DNS"],
    ["game", "Sensi & Resolução"],
    ["restore", "Limpeza & Restauro"],
    ["donate", "Apoiar / Donate"],
  ] },
];

const pageNames = Object.fromEntries(navigation.flatMap((group) => group.items.map(([id, name]) => [id, name])));
const appState = {
  page: "home",
  stats: null,
  health: null,
  healthError: null,
  lastHealth: 0,
  tweaks: [],
  dnsMeasurements: {},
  pendingUpdate: null,
  pendingTweaks: new Map(),
  pendingNetworkChange: null,
  applyingPending: false,
  profile: {
    dpi: 1600,
    sensitivity: 0.5,
    gamma: 2.3,
    thickness: 2,
    sniperWidth: 2,
    outline: false,
    commentCrosshair: false,
  },
  language: ["pt-BR", "en", "ru", "zh"].includes(localStorage.getItem("melancholy-language"))
    ? localStorage.getItem("melancholy-language")
    : "pt-BR",
  theme: ["system", "dark", "light"].includes(localStorage.getItem("melancholy-theme"))
    ? localStorage.getItem("melancholy-theme")
    : "system",
};
const navigationRoot = document.getElementById("navigation");
const pageRoot = document.getElementById("page-view");
const dialog = document.getElementById("confirm-dialog");
const donationAddresses = Object.freeze({
  pix: "00f8f973-05f1-4ae1-9fa4-06894a8d9180",
  btc: "16QENdahct6bMHYtNn75oYtdparh1LbzwH",
  ltc: "LPAQU17mYnpu5dBVCiehdV15jKEeZatArj",
  eth: "0x731b6224b4e5a19722e7f7ba467a0bbcbc12028b",
});
const donationMethods = [
  { id: "pix", name: "Pix", label: "Chave Pix", qrValue: donationAddresses.pix },
  { id: "btc", name: "Bitcoin (BTC)", label: "Endereço BTC", qrValue: `bitcoin:${donationAddresses.btc}` },
  { id: "ltc", name: "Litecoin (LTC)", label: "Endereço LTC", qrValue: `litecoin:${donationAddresses.ltc}` },
  { id: "eth", name: "Ethereum (ETH · ERC20)", label: "Endereço ETH", qrValue: `ethereum:${donationAddresses.eth}` },
];
let dialogResolver;
let toastTimer;
let statsInFlight = false;
let statsErrorShown = false;

const translations = {
  en: {
    "MELANCHOLY BOOST • HELPER DE JOGOS & BAIXA LATÊNCIA": "MELANCHOLY BOOST • GAMING & LOW-LATENCY HELPER",
    "MÓDULOS DO HELPER": "HELPER MODULES", "Visão Geral": "Overview", "Tweaks do Sistema": "System Tweaks",
    "Personalizado": "Custom", "Rede & DNS": "Network & DNS", "Sensi & Resolução": "Sensitivity & Resolution",
    "Limpeza & Restauro": "Cleanup & Restore", "IDIOMA": "LANGUAGE", "APARÊNCIA": "APPEARANCE",
    "APOIO / OPEN SOURCE": "SUPPORT / OPEN SOURCE",
    "Sistema": "System", "Escuro": "Dark", "Claro": "Light", "MOTOR REVERSÍVEL": "REVERSIBLE ENGINE",
    "Cada ajuste pode ser desligado ou revertido ao padrão a qualquer momento.": "Every tweak can be turned off or reverted to its default at any time.",
    "UAC E DEFENDER PRESERVADOS": "UAC AND DEFENDER PRESERVED", "Verificando sessão": "Checking session",
    "Atualizar análise": "Refresh analysis", "PAINEL DE CONTROLE": "CONTROL PANEL",
    "Bem-vindo ao Melancholy Boost.": "Welcome to Melancholy Boost.",
    "Acompanhe seu sistema e use apenas os ajustes implementados no backend Rust.": "Monitor your system and use only tweaks implemented in the Rust backend.",
    "Análise & Saúde": "Analysis & Health", "Ajustes Windows": "Windows Tweaks", "Jogos & CS2": "Games & CS2",
    "Limpeza segura": "Safe cleanup",
    "Resolução": "Resolution", "Sensibilidade & Mouse": "Sensitivity & Mouse", "Mira & Cfg.cfg": "Crosshair & Cfg.cfg",
    "Calcular": "Calculate", "Corrigir Mouse 1:1": "Fix 1:1 Mouse", "Salvar Cfg.cfg": "Save Cfg.cfg",
    "Administrador": "Administrator", "Usuário padrão": "Standard user", "Otimizado": "Optimized",
    "Pede atenção": "Needs attention", "Verificando": "Checking", "Aguardando auditoria": "Waiting for audit",
    "Aguardando dados": "Waiting for data", "Telemetria aguardando conexão": "Telemetry waiting for connection",
    "Proteções do Windows": "Windows protections", "Itens auditados": "Audited items",
    "Executar auditoria": "Run audit", "Nota da auditoria": "Audit score",
    "Verificações atendidas": "Checks passed", "Última execução": "Last run",
    "Aguardando verificações…": "Waiting for checks…", "PENDENTE": "PENDING", "RECOMENDADA": "RECOMMENDED",
    "NATIVA": "NATIVE", "VÁLIDA": "VALID", "DPI": "DPI", "ESPESSURA": "THICKNESS",
    "Aceleração": "Acceleration", "Auditoria 1:1": "1:1 audit", "Cor selecionada pelo Rust": "Color selected by Rust",
    "Faixa competitiva de referência": "Competitive reference range", "Tamanho recuperável": "Recoverable size",
    "Não estimado": "Not estimated", "ESCOPО RESTRITO": "RESTRICTED SCOPE",
    "A operação altera configurações do Windows.": "This operation changes Windows settings.",
    "Confirmar alteração": "Confirm change", "Cancelar": "Cancel", "Confirmar": "Confirm",
    "Telemetria indisponível": "Telemetry unavailable", "Falha na leitura do sistema": "System read failed",
    "Ajustes rápidos": "Quick tweaks", "Proteções preservadas:": "Protections preserved:",
    "Aplicar ajustes recomendados": "Apply recommended tweaks", "PERFIL DE JOGOS EQUILIBRADO": "BALANCED GAMING PROFILE",
    "Habilita tweaks suportados com snapshots dos valores anteriores para permitir reversão.": "Enables supported tweaks and snapshots previous values for rollback.",
    "Aplicar Perfil Jogos": "Apply Gaming Profile", "Requer Administrador": "Administrator required",
    "Limpeza com 1 Clique": "One-click cleanup",
    "Limpar cache": "Clear cache", "Telemetria ao vivo": "Live telemetry",
    "Hardware detectado": "Detected hardware", "PROCESSADOR": "PROCESSOR",
    "PLACA DE VÍDEO": "GRAPHICS CARD", "MEMÓRIA RAM": "MEMORY", "ARMAZENAMENTO": "STORAGE",
    "SISTEMA": "SYSTEM", "Modo de Jogo": "Game Mode", "Ativa o modo de jogo do Windows.": "Enables Windows Game Mode.",
    "Captura de jogos OFF": "Game capture OFF", "Desativa Game DVR e captura de jogos.": "Disables Game DVR and game capture.",
    "Prioridade multimídia": "Multimedia priority", "Ajusta a tarefa Games do MMCSS para jogos.": "Adjusts the MMCSS Games task for games.",
    "P2P e apps em segundo plano": "P2P and background apps", "Desativa entrega P2P e apps em segundo plano.": "Disables P2P delivery and background apps.",
    "Resposta de menus": "Menu response", "Define MenuShowDelay como zero.": "Sets MenuShowDelay to zero.",
    "Mouse 1:1": "1:1 Mouse", "Velocidade 6/11 e aceleração desligada.": "6/11 speed with acceleration disabled.",
    "Desempenho Máximo e USB seletivo OFF": "Maximum Performance and USB selective suspend OFF",
    "Cria um plano separado, desativa suspensão seletiva USB e hibernação. Reversível pelo snapshot.": "Creates a separate plan and disables USB selective suspend and hibernation. Reversible from its snapshot.",
    "SEGURO · REVERSÍVEL": "SAFE · REVERSIBLE",
    "Cada toggle registra os valores anteriores e permite restaurá-los. Ações administrativas exigem elevação antes de aplicar.": "Each toggle records previous values for restoration. Administrative actions require elevation.",
    "Aplicar perfil seguro": "Apply safe profile", "Snapshots locais para os ajustes listados.": "Local snapshots for the listed tweaks.",
    "Reverter ajustes com snapshot": "Revert snapshotted tweaks", "Proteções mantidas": "Protections preserved",
    "Intocadas:": "Untouched:", "VBS/HVCI e demais otimizações avançadas que possam afetar FACEIT AC ou Vanguard não estão disponíveis.": "VBS/HVCI and other advanced tweaks that may affect FACEIT AC or Vanguard are unavailable.",
    "Escolha individualmente os ajustes suportados; cada estado é mantido localmente para permitir reversão.": "Choose supported tweaks individually; each state is stored locally for rollback.",
    "Os valores originais ficam armazenados no arquivo local de snapshots do aplicativo. A reversão restaura esses valores, não os padrões genéricos do Windows.": "Original values are stored in the app's local snapshot file. Rollback restores those values, not generic Windows defaults.",
    "Medição de conexão sob ação explícita; DNS pode ser medido e alterado com confirmação e privilégios de Administrador.": "Connection tests run only on request; DNS can be measured and changed with confirmation and Administrator privileges.",
    "Conexão & latência": "Connection & latency", "O teste mede a latência TCP até um servidor público. Não baixa nem envia arquivos.": "The test measures TCP latency to a public server. It does not download or upload files.",
    "Mede a latência TCP até um servidor público com 10 amostras. Nenhum arquivo é baixado ou enviado.": "Measures TCP latency to a public server using 10 samples. No files are downloaded or uploaded.",
    "Antes de testar:": "Before testing:",
    "Feche jogos, downloads e navegadores antes de testar para não prejudicar a medição.": "Close games, downloads, and browsers before testing to avoid affecting the measurement.",
    "Testar ping": "Test ping", "Nenhuma medição realizada.": "No measurements yet.",
    "Executando 10 amostras de latência…": "Collecting 10 latency samples…",
    "Latência TCP média": "Average TCP latency", "amostras": "samples",
    "Cada servidor DNS recebe 10 tentativas; pelo menos 8 precisam responder para calcular a média.": "Each DNS server gets 10 attempts; at least 8 must respond to calculate the average.",
    "Adaptadores ativos": "Active adapters", "Testar conexão": "Test connection",
    "Servidores DNS": "DNS servers", "A latência é medida por conexão TCP à porta 53; aplicar servidores altera o adaptador selecionado.": "Latency is measured using a TCP connection to port 53; applying DNS changes the selected adapter.",
    "ADAPTADOR ATIVO": "ACTIVE ADAPTER", "Detectando adaptadores…": "Detecting adapters…",
    "Medir DNS": "Measure DNS", "Limpar cache DNS": "Flush DNS cache", "Não medido": "Not measured",
    "Usar mais rápido": "Use fastest", "Automático (DHCP)": "Automatic (DHCP)",
    "Alterar DNS exige Administrador; retornar a DHCP não recupera um DNS manual anterior.": "Changing DNS requires Administrator; returning to DHCP will not restore a previous manual DNS.",
    "A limpeza disponível tem escopo restrito ao cache do Windows Update; outras ações não são simuladas.": "Available cleanup is limited to Windows Update cache; unsupported actions are not simulated.",
    "Arquivos temporários & logs": "Temporary files & logs", "Limpa apenas o conteúdo da pasta Temp do perfil atual e o cache de downloads do Windows Update.": "Clears only the current profile's Temp folder and Windows Update download cache.",
    "ESCOPO VALIDADO": "SCOPE VALIDATED", "Limpar Temp do usuário": "Clear user Temp", "Limpar cache de atualização": "Clear update cache",
    "Restauração & reversão": "Restore & rollback", "Crie um ponto do Windows antes de mudanças maiores; reverta os ajustes deste app usando os snapshots locais.": "Create a Windows restore point before major changes; revert this app's tweaks using local snapshots.",
    "Criar ponto": "Create restore point", "Reverter tudo": "Revert all", "Criar um ponto requer Administrador e a Proteção do Sistema ativa.": "Creating a restore point requires Administrator and System Protection to be enabled.",
    "Checklist pós-formatação": "Post-install checklist", "Checklist local; não instala drivers nem modifica configurações do sistema.": "Local checklist; does not install drivers or change system settings.",
    "Chipset AMD / Intel": "AMD / Intel chipset", "Driver de vídeo limpo": "Clean graphics driver",
    "Áudio da placa-mãe": "Motherboard audio", "Painel NVIDIA": "NVIDIA Control Panel", "Overlay do Discord": "Discord overlay",
    "Ajustes gerais": "General tweaks", "Nível Seguro · serviços do Windows": "Safe level · Windows services",
    "Nível Moderado · serviços opcionais": "Moderate level · optional services",
    "Serviços protegidos:": "Protected services:", "BITS, Windows Update (wuauserv) e todos os serviços Xbox permanecem intactos.": "BITS, Windows Update (wuauserv), and all Xbox services remain untouched.",
    "DiagTrack": "DiagTrack", "Telemetria e experiências conectadas do usuário.": "Connected user experiences and telemetry.",
    "dmwappushservice": "dmwappushservice", "Roteamento de mensagens WAP Push.": "WAP Push message routing.",
    "MapsBroker": "MapsBroker", "Gerenciador de mapas baixados.": "Downloaded Maps Manager.",
    "RetailDemo": "RetailDemo", "Serviço de demonstração de varejo.": "Retail Demo Service.",
    "Fax": "Fax", "SysMain": "SysMain", "Pré-carregamento e gerenciamento de memória.": "Prefetch and memory management.",
    "WSearch": "Windows Search", "A indexação de pesquisa do Windows será pausada.": "Windows Search indexing will be paused.",
    "WerSvc": "Windows Error Reporting", "Relatórios de erros do Windows.": "Windows error reporting.",
    "Spooler": "Print Spooler", "Desativá-lo impede imprimir enquanto o serviço estiver desligado.": "Disabling it prevents printing while the service is off.",
    "Atenção: impressoras e impressão em PDF podem parar de funcionar": "Warning: printers and PDF printing may stop working",
    "bthserv": "Bluetooth Support", "Suporte a dispositivos Bluetooth.": "Bluetooth device support.",
    "Atenção: dispositivos e acessórios Bluetooth podem desconectar": "Warning: Bluetooth devices and accessories may disconnect",
    "Checklist interativo salvo localmente; os itens não instalam drivers nem alteram configurações do sistema.": "Interactive checklist saved locally; items do not install drivers or change system settings.",
    "Windows Update completo": "Complete Windows Update", "Conclua as atualizações e reinicie o Windows antes de instalar drivers.": "Complete updates and restart Windows before installing drivers.",
    "Driver de vídeo limpo, sem overlays": "Clean graphics driver, no overlays",
    "Instale o driver oficial sem GeForce Experience, overlays ou extras não desejados.": "Install the official driver without GeForce Experience, overlays, or unwanted extras.",
    "Painel NVIDIA / AMD em desempenho máximo": "NVIDIA / AMD panel set to maximum performance",
    "Configure o perfil do jogo para priorizar desempenho no painel da GPU.": "Set the game's profile to prioritize performance in the GPU control panel.",
    "Hz máximo do monitor": "Maximum monitor refresh rate",
    "Confirme a maior taxa de atualização suportada em Configurações de Vídeo do Windows.": "Confirm the highest supported refresh rate in Windows display settings.",
    "Rede cabeada (Ethernet):": "Wired network (Ethernet):",
    "TCPNoDelay e TcpAckFrequency são ajustes por interface; economia de energia, se necessária, deve ser alterada somente no adaptador Ethernet.": "TCPNoDelay and TcpAckFrequency are per-interface settings; if needed, power saving should only be changed on the Ethernet adapter.",
    "NetworkThrottlingIndex é global": "NetworkThrottlingIndex is global",
    "Wi-Fi:": "Wi-Fi:",
    "não aplique ajustes de economia de energia da Ethernet a adaptadores sem fio.": "do not apply Ethernet power-saving changes to wireless adapters.",
    ", não exclusivo da Ethernet. Esses ajustes não são aplicados por esta tela.": ", not Ethernet-specific. These settings are not applied by this screen.",
    "Limpar %TEMP%": "Clear %TEMP%", "Reparo da imagem e dos arquivos do sistema": "Repair Windows image and system files",
    "Executa as ferramentas originais do Windows. Requer Administrador e pode levar vários minutos; o resultado completo será exibido abaixo.": "Runs the original Windows tools. Requires Administrator and may take several minutes; full results appear below.",
    "DISM /Online /Cleanup-Image /RestoreHealth": "DISM /Online /Cleanup-Image /RestoreHealth",
    "SFC /scannow": "SFC /scannow", "Nenhuma verificação executada.": "No scan has been run.",
    "USUÁRIO DO APP": "APP USER",
    "MÁQUINA": "MACHINE", "Detectando…": "Detecting…", "Não detectada": "Not detected",
    "Sobre & Ajuda": "About & Help", "Autor do projeto": "Project author",
    "Conta padrão do aplicativo": "Default app user", "Identificação da máquina": "Machine identification",
    "Link do repositório será adicionado": "Repository link to be added",
    "Informações serão adicionadas": "Details to be added", "Links serão adicionados": "Links to be added",
    "Melancholy Boost é um projeto open source criado por Souza para reunir ferramentas e ajustes reversíveis para jogos.": "Melancholy Boost is an open-source project created by Souza to provide gaming tools and reversible tweaks.",
    "Versão inicial 1.0; futuras correções serão publicadas em incrementos como 1.0.1 e 1.0.2.": "Initial version 1.0; future updates will increment as 1.0.1, 1.0.2, and so on.",
    "Fechar para a bandeja": "Close to tray",
    "R_FULLSCREEN_GAMMA": "R_FULLSCREEN_GAMMA", "Contorno da mira": "Crosshair outline",
    "Exportar mira comentada (//)": "Export commented crosshair (//)",
    "Confirme antes de limpar os arquivos temporários.": "Confirm before clearing temporary files.",
    "Veja as informações principais do computador e as opções mais usadas.": "See your computer's main information and the most-used options.",
    "Open source · criado por Souza": "Open source · created by Souza",
    "Conta do app": "App account", "Este computador": "This computer",
    "Link em breve": "GitHub link coming soon", "Apoie · Pix / outras": "Support · Pix / other platforms",
    "Informações em breve": "Details coming soon", "Uso atual do computador": "Current computer usage",
    "Componentes do computador": "Computer components",
    "Resolução e FPS no CS2": "CS2 resolution and FPS",
    "A resolução da tela é detectada automaticamente. Se o CS2 estiver usando outra, informe-a aqui junto da sua média de FPS.": "Your screen resolution is detected automatically. If CS2 uses another one, enter it here along with your average FPS.",
    "RESOLUÇÃO EM USO NO CS2": "RESOLUTION USED IN CS2", "MÉDIA ATUAL DE FPS": "CURRENT AVERAGE FPS",
    "Calcular recomendação": "Calculate recommendation",
    "Informe sua média de FPS para ver a resolução 4:3 recomendada e uma estimativa de desempenho.": "Enter your average FPS to see the recommended 4:3 resolution and estimated performance.",
    "A estimativa compara a quantidade de pixels; o FPS real também depende do processador, da placa de vídeo e do jogo.": "The estimate compares pixel counts; actual FPS also depends on the CPU, graphics card, and game.",
    "Tela detectada": "Detected screen", "Se o CS2 usa outra resolução, ajuste o campo.": "If CS2 uses another resolution, change the field.",
    "Não foi possível detectar a tela. Digite a resolução usada no CS2.": "Could not detect the screen. Enter the resolution used in CS2.",
    "Informe largura, altura da resolução usada no CS2 e sua média atual de FPS.": "Enter the width and height of the resolution used in CS2, and your current average FPS.",
    "RECOMENDADA · 4:3": "RECOMMENDED · 4:3", "menos pixels que a atual": "fewer pixels than current",
    "mais pixels que a atual": "more pixels than current", "mesma quantidade de pixels": "same pixel count",
    "FPS estimado:": "Estimated FPS:", "Sensibilidade do CS2": "CS2 sensitivity",
    "Informe o DPI mostrado no software do mouse. Não existe um DPI físico ideal para todos; calculamos a sensibilidade do jogo para uma referência fixa de 800 eDPI.": "Enter the DPI shown in your mouse software. There is no single ideal physical DPI for everyone; we calculate the in-game sensitivity for a fixed 800 eDPI reference.",
    "DPI ATUAL DO MOUSE": "CURRENT MOUSE DPI", "Meta de jogo": "Game target",
    "Sensibilidade recomendada:": "Recommended sensitivity:", "Cor da mira": "Crosshair color",
    "Informe o gamma do CS2 para escolher uma cor de mira automaticamente. A espessura padrão 2 e o contorno desligado são mantidos.": "Enter the CS2 gamma to choose a crosshair color automatically. Standard thickness 2 and no outline are kept.",
    "JOGOS / CS2": "GAMES / CS2",
    "Ajuste a sensibilidade, compare resoluções e gere sua configuração do CS2.": "Set your sensitivity, compare resolutions, and generate your CS2 configuration.",
    "GAMMA DO CS2": "CS2 GAMMA", "Cor recomendada": "Recommended color",
    "O DNS é configurado por conexão. Selecione Wi-Fi quando estiver no Wi-Fi ou Ethernet quando estiver usando o cabo.": "DNS is configured per connection. Select Wi-Fi when wireless or Ethernet when using a cable.",
    "Medir a latência DNS não exige escolher uma conexão. A seleção abaixo só é usada para aplicar ou restaurar o DNS.": "Measuring DNS latency does not require choosing a connection. The selection below is only used to set or restore DNS.",
    "CONEXÃO PARA CONFIGURAR": "CONNECTION TO CONFIGURE",
    "Buscando conexões…": "Searching for connections…",
    "DNS vale para a conexão escolhida. Wi-Fi e cabo podem ter configurações diferentes.": "DNS applies to the selected connection. Wi-Fi and Ethernet can have different settings.",
    "Importante:": "Important:", "alterações de economia de energia são somente para Ethernet; não aplique esse ajuste ao Wi-Fi. Alterar DNS exige confirmação e Administrador. Retornar para DHCP não recupera um DNS manual anterior.": "Power-saving changes are for Ethernet only; do not apply them to Wi-Fi. Changing DNS requires confirmation and Administrator privileges. Switching to DHCP does not restore a previous manual DNS.",
    "Dados indisponíveis": "Data unavailable",
    "Uso atual": "Current usage", "Uso indisponível": "Unavailable",
    "SAÚDE DO COMPUTADOR": "COMPUTER HEALTH", "Atalhos rápidos": "Quick shortcuts",
    "Aplica sugestões seguras e guarda os valores anteriores para que você possa desfazê-las depois.": "Applies safe suggestions and saves previous values so you can undo them later.",
    "Conexão selecionada": "Selected connection", "Conexão ativa": "Active connection",
    "Nenhuma conexão ativa encontrada": "No active connection found",
    "Nenhuma conexão detectada": "No connection detected",
    "Não foi possível identificar as conexões de rede.": "Network connections could not be detected.",
    "LARGURA": "WIDTH", "ALTURA": "HEIGHT",
    "Apoiar Projeto": "Support the project", "Se este aplicativo foi útil, você pode apoiar o desenvolvimento. Use os botões para copiar um endereço.": "If this app has been useful, you can support its development. Use the buttons to copy an address.",
    "Bitcoin (BTC)": "Bitcoin (BTC)", "Litecoin (LTC)": "Litecoin (LTC)", "Ethereum (ETH · ERC20)": "Ethereum (ETH · ERC20)",
    "Copiar": "Copy", "Endereço copiado para a área de transferência.": "Address copied to clipboard.",
    "A área de transferência não está disponível.": "Clipboard is unavailable.",
    "Pix": "Pix",
    "Apoiar / Donate": "Support / Donate",
    "Apoie o desenvolvimento do projeto. Escolha um método e copie a chave ou endereço.": "Support the project. Choose a method and copy its key or address.",
    "QR Pix contém a chave como texto, não é uma cobrança Pix.": "The Pix QR encodes the key as text; it is not a Pix payment request.",
    "QR de cripto abre o endereço em uma carteira compatível.": "Crypto QR codes open the address in a compatible wallet.",
    "Chave Pix": "Pix key", "Endereço BTC": "BTC address", "Endereço LTC": "LTC address", "Endereço ETH": "ETH address",
    "Copiar chave": "Copy key/address", "Copiado!": "Copied!",
    "Falha ao gerar QR Code:": "Could not generate QR code:",
    "Apoie / doe": "Support / donate", "Apoie o projeto": "Support the project",
    "GUIA MANUAL": "MANUAL GUIDE", "AJUSTES AUTOMÁTICOS": "AUTOMATIC TWEAKS",
    "Os itens abaixo são verificações manuais. Marcá-los não altera o Windows e não os inclui em Aplicar alterações.": "These are manual checks. Marking them does not change Windows or add them to Apply changes.",
    "Os switches de ajustes são aplicados somente após confirmação em Aplicar alterações.": "Tweak switches are applied only after confirming with Apply changes.",
    "Aplicar alterações": "Apply changes", "Você tem certeza que deseja aplicar essas alterações?": "Are you sure you want to apply these changes?",
    "Ativar": "Enable", "Desativar": "Disable", "Definir DNS": "Set DNS", "Restaurar DNS automático": "Restore automatic DNS",
    "Alteração DNS pendente:": "Pending DNS change:", "Alteração registrada como pendente.": "Change queued; nothing has been applied yet.",
    "Alterações aplicadas com sucesso.": "Changes applied successfully.",
    "Minimizar": "Minimize", "Maximizar": "Maximize", "Fechar": "Close",
    "Verificar atualizações": "Check for updates", "Atualizar Agora": "Update now",
    "Uma nova versão está disponível:": "A new version is available:",
    "Você já está usando a versão mais recente.": "You're already using the latest version.",
    "Não foi possível verificar atualizações.": "Could not check for updates.",
    "Baixando e instalando atualização…": "Downloading and installing the update…",
    "Instalação concluída. Reiniciando…": "Update installed. Restarting…",
    "Falha ao instalar atualização.": "Update installation failed.",
  },
  ru: {
    "MELANCHOLY BOOST • HELPER DE JOGOS & BAIXA LATÊNCIA": "MELANCHOLY BOOST • ПОМОЩНИК ДЛЯ ИГР И НИЗКОЙ ЗАДЕРЖКИ",
    "MÓDULOS DO HELPER": "МОДУЛИ ПОМОЩНИКА", "Visão Geral": "Обзор", "Tweaks do Sistema": "Настройки системы",
    "Personalizado": "Персональные", "Rede & DNS": "Сеть и DNS", "Sensi & Resolução": "Чувствительность и разрешение",
    "Limpeza & Restauro": "Очистка и восстановление", "IDIOMA": "ЯЗЫК", "APARÊNCIA": "ВНЕШНИЙ ВИД",
    "Sistema": "Система", "Escuro": "Тёмная", "Claro": "Светлая", "MOTOR REVERSÍVEL": "ОБРАТИМЫЕ НАСТРОЙКИ",
    "Cada ajuste pode ser desligado ou revertido ao padrão a qualquer momento.": "Любую настройку можно отключить или вернуть к исходному значению.",
    "UAC E DEFENDER PRESERVADOS": "UAC И DEFENDER СОХРАНЕНЫ", "Verificando sessão": "Проверка сеанса",
    "Atualizar análise": "Обновить анализ", "PAINEL DE CONTROLE": "ПАНЕЛЬ УПРАВЛЕНИЯ",
    "Bem-vindo ao Melancholy Boost.": "Добро пожаловать в Melancholy Boost.",
    "Acompanhe seu sistema e use apenas os ajustes implementados no backend Rust.": "Следите за системой и используйте настройки, реализованные на Rust.",
    "Análise & Saúde": "Анализ и состояние", "Ajustes Windows": "Настройки Windows", "Jogos & CS2": "Игры и CS2",
    "Limpeza segura": "Безопасная очистка", "Resolução": "Разрешение", "Sensibilidade & Mouse": "Чувствительность и мышь",
    "Mira & Cfg.cfg": "Прицел и Cfg.cfg", "Calcular": "Рассчитать", "Corrigir Mouse 1:1": "Настроить мышь 1:1",
    "Salvar Cfg.cfg": "Сохранить Cfg.cfg", "Administrador": "Администратор", "Usuário padrão": "Обычный пользователь",
    "Otimizado": "Оптимизировано", "Pede atenção": "Требует внимания", "Aguardando auditoria": "Ожидание проверки",
    "Aguardando dados": "Ожидание данных", "Telemetria aguardando conexão": "Ожидание телеметрии",
    "Proteções do Windows": "Защита Windows", "Itens auditados": "Проверенные пункты", "Executar auditoria": "Запустить проверку",
    "Nota da auditoria": "Оценка проверки", "Verificações atendidas": "Успешные проверки", "Última execução": "Последний запуск",
    "PENDENTE": "ОЖИДАНИЕ", "RECOMENDADA": "РЕКОМЕНДУЕТСЯ", "NATIVA": "ИСХОДНАЯ", "VÁLIDA": "ДОПУСТИМАЯ",
    "DPI": "DPI", "ESPESSURA": "ТОЛЩИНА", "Aceleração": "Ускорение", "Auditoria 1:1": "Проверка 1:1",
    "Tamanho recuperável": "Можно освободить", "Não estimado": "Не рассчитано", "Cancelar": "Отмена",
    "Confirmar alteração": "Подтвердить изменение",
    "Ajustes rápidos": "Быстрые настройки", "Proteções preservadas:": "Защита сохранена:",
    "Aplicar ajustes recomendados": "Применить рекомендуемые настройки", "PERFIL DE JOGOS EQUILIBRADO": "СБАЛАНСИРОВАННЫЙ ИГРОВОЙ ПРОФИЛЬ",
    "Habilita tweaks suportados com snapshots dos valores anteriores para permitir reversão.": "Включает поддерживаемые настройки и сохраняет исходные значения для отката.",
    "Aplicar Perfil Jogos": "Применить игровой профиль", "Requer Administrador": "Требуются права администратора",
    "Telemetria ao vivo": "Мониторинг в реальном времени", "Hardware detectado": "Обнаруженное оборудование",
    "PROCESSADOR": "ПРОЦЕССОР", "PLACA DE VÍDEO": "ВИДЕОКАРТА", "MEMÓRIA RAM": "ОПЕРАТИВНАЯ ПАМЯТЬ",
    "ARMAZENAMENTO": "НАКОПИТЕЛЬ", "SISTEMA": "СИСТЕМА", "Modo de Jogo": "Игровой режим",
    "Captura de jogos OFF": "Запись игр выключена", "Prioridade multimídia": "Приоритет мультимедиа",
    "P2P e apps em segundo plano": "P2P и фоновые приложения", "Resposta de menus": "Отклик меню",
    "Mouse 1:1": "Мышь 1:1", "SEGURO · REVERSÍVEL": "БЕЗОПАСНО · ОБРАТИМО",
    "Aplicar perfil seguro": "Применить безопасный профиль", "Reverter ajustes com snapshot": "Откатить настройки из снимка",
    "Proteções mantidas": "Защита сохранена", "Testar conexão": "Проверить соединение",
    "Servidores DNS": "DNS-серверы", "Medir DNS": "Измерить DNS", "Limpar cache DNS": "Очистить кэш DNS",
    "Usar mais rápido": "Использовать самый быстрый", "Automático (DHCP)": "Автоматически (DHCP)",
    "Limpar Temp do usuário": "Очистить временные файлы", "Criar ponto": "Создать точку восстановления",
    "Reverter tudo": "Откатить все", "Checklist pós-formatação": "Чек-лист после установки",
    "Ajustes gerais": "Общие настройки", "Nível Seguro · serviços do Windows": "Безопасный уровень · службы Windows",
    "Nível Moderado · serviços opcionais": "Умеренный уровень · дополнительные службы",
    "Serviços protegidos:": "Защищённые службы:", "BITS, Windows Update (wuauserv) e todos os serviços Xbox permanecem intactos.": "BITS, Центр обновления Windows (wuauserv) и все службы Xbox не изменяются.",
    "DiagTrack": "DiagTrack", "Telemetria e experiências conectadas do usuário.": "Телеметрия и подключённые возможности пользователя.",
    "dmwappushservice": "dmwappushservice", "Roteamento de mensagens WAP Push.": "Маршрутизация сообщений WAP Push.",
    "MapsBroker": "MapsBroker", "Gerenciador de mapas baixados.": "Диспетчер загруженных карт.",
    "RetailDemo": "RetailDemo", "Serviço de demonstração de varejo.": "Служба демонстрации в рознице.",
    "Fax": "Факс", "SysMain": "SysMain", "Pré-carregamento e gerenciamento de memória.": "Предварительная загрузка и управление памятью.",
    "WSearch": "Поиск Windows", "A indexação de pesquisa do Windows será pausada.": "Индексирование поиска Windows будет приостановлено.",
    "WerSvc": "Отчёты об ошибках Windows", "Relatórios de erros do Windows.": "Отчёты об ошибках Windows.",
    "Spooler": "Диспетчер печати", "Desativá-lo impede imprimir enquanto o serviço estiver desligado.": "При отключении службы печать будет недоступна.",
    "Atenção: impressoras e impressão em PDF podem parar de funcionar": "Внимание: принтеры и печать в PDF могут перестать работать",
    "bthserv": "Поддержка Bluetooth", "Suporte a dispositivos Bluetooth.": "Поддержка устройств Bluetooth.",
    "Atenção: dispositivos e acessórios Bluetooth podem desconectar": "Внимание: устройства Bluetooth могут отключиться",
    "Checklist interativo salvo localmente; os itens não instalam drivers nem alteram configurações do sistema.": "Интерактивный список хранится локально; пункты не устанавливают драйверы и не меняют настройки.",
    "Windows Update completo": "Полное обновление Windows", "Driver de vídeo limpo, sem overlays": "Чистый видеодрайвер без оверлеев",
    "Conclua as atualizações e reinicie o Windows antes de instalar drivers.": "Завершите обновления и перезапустите Windows перед установкой драйверов.",
    "Baixe o pacote diretamente do fabricante do processador ou da placa-mãe.": "Загрузите пакет напрямую у производителя процессора или материнской платы.",
    "Instale o driver oficial sem GeForce Experience, overlays ou extras não desejados.": "Установите официальный драйвер без GeForce Experience, оверлеев и ненужных компонентов.",
    "Configure o perfil do jogo para priorizar desempenho no painel da GPU.": "Настройте профиль игры на максимальную производительность в панели видеокарты.",
    "Confirme a maior taxa de atualização suportada em Configurações de Vídeo do Windows.": "Выберите максимальную поддерживаемую частоту обновления в параметрах экрана Windows.",
    "Painel NVIDIA / AMD em desempenho máximo": "Максимальная производительность в панели NVIDIA / AMD",
    "Hz máximo do monitor": "Максимальная частота обновления монитора",
    "Rede cabeada (Ethernet):": "Проводная сеть (Ethernet):", "NetworkThrottlingIndex é global": "NetworkThrottlingIndex является глобальным",
    "TCPNoDelay e TcpAckFrequency são ajustes por interface; economia de energia, se necessária, deve ser alterada somente no adaptador Ethernet.": "TCPNoDelay и TcpAckFrequency настраиваются для интерфейса; энергосбережение при необходимости меняйте только для Ethernet-адаптера.",
    ", não exclusivo da Ethernet. Esses ajustes não são aplicados por esta tela.": ", а не только для Ethernet. Эта страница не применяет эти настройки.",
    "não aplique ajustes de economia de energia da Ethernet a adaptadores sem fio.": "не применяйте настройки энергосбережения Ethernet к беспроводным адаптерам.",
    "Limpa apenas o conteúdo validado de %TEMP% do usuário e C:\\Windows\\SoftwareDistribution\\Download.": "Очищается только проверенное содержимое %TEMP% пользователя и C:\\Windows\\SoftwareDistribution\\Download.",
    "Wi-Fi:": "Wi-Fi:", "Limpar %TEMP%": "Очистить %TEMP%",
    "Reparo da imagem e dos arquivos do sistema": "Восстановление образа и системных файлов",
    "Executa as ferramentas originais do Windows. Requer Administrador e pode levar vários minutos; o resultado completo será exibido abaixo.": "Запускает встроенные средства Windows. Требуются права администратора; процесс может занять несколько минут.",
    "DISM /Online /Cleanup-Image /RestoreHealth": "DISM /Online /Cleanup-Image /RestoreHealth", "SFC /scannow": "SFC /scannow",
    "Nenhuma verificação executada.": "Проверка ещё не запускалась.",
    "Falha na leitura do sistema": "Ошибка чтения системы", "USUÁRIO DO APP": "ПОЛЬЗОВАТЕЛЬ ПРИЛОЖЕНИЯ",
    "MÁQUINA": "КОМПЬЮТЕР", "Detectando…": "Определение…", "Não detectada": "Не обнаружено",
    "Sobre & Ajuda": "О программе и помощь", "Autor do projeto": "Автор проекта",
    "Conta padrão do aplicativo": "Стандартный пользователь приложения", "Identificação da máquina": "Идентификатор компьютера",
    "Link do repositório será adicionado": "Ссылка на репозиторий будет добавлена",
    "Informações serão adicionadas": "Информация будет добавлена", "Links serão adicionados": "Ссылки будут добавлены",
    "Melancholy Boost é um projeto open source criado por Souza para reunir ferramentas e ajustes reversíveis para jogos.": "Melancholy Boost — проект с открытым исходным кодом, созданный Souza для игровых инструментов и обратимых настроек.",
    "Versão inicial 1.0; futuras correções serão publicadas em incrementos como 1.0.1 e 1.0.2.": "Начальная версия 1.0; дальнейшие обновления будут выпускаться как 1.0.1, 1.0.2 и далее.",
    "Fechar para a bandeja": "Скрыть в область уведомлений",
    "Veja as informações principais do computador e as opções mais usadas.": "Основные сведения о компьютере и часто используемые функции.",
    "Open source · criado por Souza": "Открытый проект · создан Souza",
    "Conta do app": "Учётная запись приложения", "Este computador": "Этот компьютер",
    "Link em breve": "Ссылка GitHub скоро появится", "Apoie · Pix / outras": "Поддержать · Pix / другие платформы",
    "Informações em breve": "Информация скоро появится", "Uso atual do computador": "Текущая нагрузка на компьютер",
    "Componentes do computador": "Компоненты компьютера",
    "Resolução e FPS no CS2": "Разрешение и FPS в CS2",
    "A resolução da tela é detectada automaticamente. Se o CS2 estiver usando outra, informe-a aqui junto da sua média de FPS.": "Разрешение экрана определяется автоматически. Если в CS2 используется другое, укажите его и средний FPS.",
    "RESOLUÇÃO EM USO NO CS2": "РАЗРЕШЕНИЕ В CS2", "MÉDIA ATUAL DE FPS": "СРЕДНИЙ FPS",
    "Calcular recomendação": "Рассчитать рекомендацию",
    "Informe sua média de FPS para ver a resolução 4:3 recomendada e uma estimativa de desempenho.": "Укажите средний FPS, чтобы увидеть рекомендованное разрешение 4:3 и оценку производительности.",
    "A estimativa compara a quantidade de pixels; o FPS real também depende do processador, da placa de vídeo e do jogo.": "Оценка сравнивает количество пикселей; реальный FPS также зависит от процессора, видеокарты и игры.",
    "Tela detectada": "Обнаружен экран", "Se o CS2 usa outra resolução, ajuste o campo.": "Если в CS2 другое разрешение, измените поле.",
    "Não foi possível detectar a tela. Digite a resolução usada no CS2.": "Не удалось определить экран. Введите разрешение CS2.",
    "Informe largura, altura da resolução usada no CS2 e sua média atual de FPS.": "Введите ширину и высоту разрешения CS2 и текущее среднее значение FPS.",
    "RECOMENDADA · 4:3": "РЕКОМЕНДУЕТСЯ · 4:3", "menos pixels que a atual": "меньше пикселей, чем сейчас",
    "mais pixels que a atual": "больше пикселей, чем сейчас", "mesma quantidade de pixels": "столько же пикселей",
    "FPS estimado:": "Оценка FPS:", "Sensibilidade do CS2": "Чувствительность CS2",
    "Informe o DPI mostrado no software do mouse. Não existe um DPI físico ideal para todos; calculamos a sensibilidade do jogo para uma referência fixa de 800 eDPI.": "Укажите DPI из программы мыши. Единого идеального физического DPI нет; чувствительность игры рассчитывается для фиксированной цели 800 eDPI.",
    "DPI ATUAL DO MOUSE": "ТЕКУЩИЙ DPI МЫШИ", "Meta de jogo": "Цель игры",
    "Sensibilidade recomendada:": "Рекомендуемая чувствительность:", "Cor da mira": "Цвет прицела",
    "Informe o gamma do CS2 para escolher uma cor de mira automaticamente. A espessura padrão 2 e o contorno desligado são mantidos.": "Укажите гамму CS2 для автоматического выбора цвета прицела. Толщина 2 и отключённая обводка сохраняются.",
    "JOGOS / CS2": "ИГРЫ / CS2",
    "Ajuste a sensibilidade, compare resoluções e gere sua configuração do CS2.": "Настройте чувствительность, сравните разрешения и создайте конфигурацию CS2.",
    "GAMMA DO CS2": "ГАММА CS2", "Cor recomendada": "Рекомендуемый цвет",
    "O DNS é configurado por conexão. Selecione Wi-Fi quando estiver no Wi-Fi ou Ethernet quando estiver usando o cabo.": "DNS настраивается для каждого подключения. Выберите Wi-Fi или Ethernet в зависимости от используемого соединения.",
    "Medir a latência DNS não exige escolher uma conexão. A seleção abaixo só é usada para aplicar ou restaurar o DNS.": "Для проверки задержки DNS подключение выбирать не нужно. Выбор ниже используется только для настройки или сброса DNS.",
    "CONEXÃO PARA CONFIGURAR": "ПОДКЛЮЧЕНИЕ ДЛЯ НАСТРОЙКИ",
    "Buscando conexões…": "Поиск подключений…",
    "DNS vale para a conexão escolhida. Wi-Fi e cabo podem ter configurações diferentes.": "DNS применяется к выбранному подключению. У Wi-Fi и Ethernet могут быть разные настройки.",
    "Importante:": "Важно:", "alterações de economia de energia são somente para Ethernet; não aplique esse ajuste ao Wi-Fi. Alterar DNS exige confirmação e Administrador. Retornar para DHCP não recupera um DNS manual anterior.": "Настройки энергосбережения относятся только к Ethernet; не применяйте их к Wi-Fi. Изменение DNS требует подтверждения и прав администратора. DHCP не восстановит прежний ручной DNS.",
    "Dados indisponíveis": "Данные недоступны",
    "Uso atual": "Текущая нагрузка", "Uso indisponível": "Недоступно",
    "SAÚDE DO COMPUTADOR": "СОСТОЯНИЕ КОМПЬЮТЕРА", "Atalhos rápidos": "Быстрые действия",
    "Aplica sugestões seguras e guarda os valores anteriores para que você possa desfazê-las depois.": "Применяет безопасные рекомендации и сохраняет исходные значения для отмены.",
    "Conexão selecionada": "Выбранное подключение", "Conexão ativa": "Активное подключение",
    "Nenhuma conexão ativa encontrada": "Активных подключений не найдено",
    "Nenhuma conexão detectada": "Подключение не обнаружено",
    "Não foi possível identificar as conexões de rede.": "Не удалось определить сетевые подключения.",
    "Feche jogos, downloads e navegadores antes de testar para não prejudicar a medição.": "Перед тестом закройте игры, загрузки и браузеры, чтобы не исказить результат.",
    "Mede a latência TCP até um servidor público com 10 amostras. Nenhum arquivo é baixado ou enviado.": "Измеряет задержку TCP до публичного сервера по 10 попыткам. Файлы не загружаются и не отправляются.",
    "Antes de testar:": "Перед тестом:",
    "Testar ping": "Проверить задержку", "Nenhuma medição realizada.": "Измерения ещё не проводились.",
    "Executando 10 amostras de latência…": "Выполняется 10 измерений задержки…",
    "Latência TCP média": "Средняя задержка TCP", "amostras": "измерений",
    "Cada servidor DNS recebe 10 tentativas; pelo menos 8 precisam responder para calcular a média.": "Для каждого DNS-сервера выполняется 10 попыток; для расчёта среднего должны ответить не менее 8.",
    "LARGURA": "ШИРИНА", "ALTURA": "ВЫСОТА",
    "Apoiar Projeto": "Поддержать проект",
    "Se este aplicativo foi útil, você pode apoiar o desenvolvimento. Use os botões para copiar um endereço.": "Если приложение оказалось полезным, поддержите его разработку. Нажмите кнопку, чтобы скопировать адрес.",
    "Pix": "Pix", "Bitcoin (BTC)": "Bitcoin (BTC)", "Litecoin (LTC)": "Litecoin (LTC)", "Ethereum (ETH · ERC20)": "Ethereum (ETH · ERC20)",
    "Copiar": "Копировать", "Endereço copiado para a área de transferência.": "Адрес скопирован.",
    "A área de transferência não está disponível.": "Буфер обмена недоступен.",
    "Apoiar / Donate": "Поддержать / Donate",
    "Apoie o desenvolvimento do projeto. Escolha um método e copie a chave ou endereço.": "Поддержите проект. Выберите способ и скопируйте ключ или адрес.",
    "QR Pix contém a chave como texto, não é uma cobrança Pix.": "QR Pix содержит ключ как текст, а не платёжный запрос Pix.",
    "QR de cripto abre o endereço em uma carteira compatível.": "QR-коды криптовалют открывают адрес в совместимом кошельке.",
    "Chave Pix": "Ключ Pix", "Endereço BTC": "Адрес BTC", "Endereço LTC": "Адрес LTC", "Endereço ETH": "Адрес ETH",
    "Copiar chave": "Копировать ключ/адрес", "Copiado!": "Скопировано!",
    "Apoie / doe": "Поддержать / Donate", "Apoie o projeto": "Поддержать проект",
    "GUIA MANUAL": "РУЧНАЯ ПРОВЕРКА", "AJUSTES AUTOMÁTICOS": "АВТОМАТИЧЕСКИЕ НАСТРОЙКИ",
    "Os itens abaixo são verificações manuais. Marcá-los não altera o Windows e não os inclui em Aplicar alterações.": "Это ручные проверки. Отметка не изменяет Windows и не добавляет пункты в применение настроек.",
    "Os switches de ajustes são aplicados somente após confirmação em Aplicar alterações.": "Переключатели применяются только после подтверждения кнопкой применения настроек.",
    "Aplicar alterações": "Применить изменения", "Você tem certeza que deseja aplicar essas alterações?": "Вы уверены, что хотите применить эти изменения?",
    "Ativar": "Включить", "Desativar": "Отключить", "Definir DNS": "Настроить DNS", "Restaurar DNS automático": "Восстановить автоматический DNS",
    "Alteração DNS pendente:": "Ожидает применения изменение DNS:", "Alteração registrada como pendente.": "Изменение ожидает применения; система пока не менялась.",
    "Alterações aplicadas com sucesso.": "Изменения успешно применены.",
    "Minimizar": "Свернуть", "Maximizar": "Развернуть", "Fechar": "Закрыть",
    "Verificar atualizações": "Проверить обновления", "Atualizar Agora": "Обновить сейчас",
    "Uma nova versão está disponível:": "Доступна новая версия:",
    "Você já está usando a versão mais recente.": "У вас уже установлена последняя версия.",
    "Não foi possível verificar atualizações.": "Не удалось проверить наличие обновлений.",
    "Baixando e instalando atualização…": "Загрузка и установка обновления…",
    "Instalação concluída. Reiniciando…": "Обновление установлено. Перезапуск…",
    "Falha ao instalar atualização.": "Не удалось установить обновление.",
  },
  zh: {
    "MELANCHOLY BOOST • HELPER DE JOGOS & BAIXA LATÊNCIA": "MELANCHOLY BOOST • 游戏与低延迟助手",
    "MÓDULOS DO HELPER": "助手模块", "Visão Geral": "总览", "Tweaks do Sistema": "系统调整",
    "Personalizado": "自定义", "Rede & DNS": "网络与 DNS", "Sensi & Resolução": "灵敏度与分辨率",
    "Limpeza & Restauro": "清理与还原", "IDIOMA": "语言", "APARÊNCIA": "外观",
    "Sistema": "系统", "Escuro": "深色", "Claro": "浅色", "MOTOR REVERSÍVEL": "可还原引擎",
    "Cada ajuste pode ser desligado ou revertido ao padrão a qualquer momento.": "每项调整都可以随时关闭或恢复默认值。",
    "UAC E DEFENDER PRESERVADOS": "保留 UAC 和 Defender", "Verificando sessão": "正在检查会话",
    "Atualizar análise": "刷新分析", "PAINEL DE CONTROLE": "控制面板",
    "Bem-vindo ao Melancholy Boost.": "欢迎使用 Melancholy Boost。",
    "Acompanhe seu sistema e use apenas os ajustes implementados no backend Rust.": "监控系统并使用由 Rust 后端实现的调整。",
    "Análise & Saúde": "分析与健康", "Ajustes Windows": "Windows 调整", "Jogos & CS2": "游戏与 CS2",
    "Limpeza segura": "安全清理", "Resolução": "分辨率", "Sensibilidade & Mouse": "灵敏度与鼠标",
    "Mira & Cfg.cfg": "准星与 Cfg.cfg", "Calcular": "计算", "Corrigir Mouse 1:1": "修正鼠标 1:1",
    "Salvar Cfg.cfg": "保存 Cfg.cfg", "Administrador": "管理员", "Usuário padrão": "标准用户",
    "Otimizado": "已优化", "Pede atenção": "需要注意", "Aguardando auditoria": "等待审计",
    "Aguardando dados": "等待数据", "Telemetria aguardando conexão": "遥测等待连接",
    "Proteções do Windows": "Windows 保护", "Itens auditados": "审计项目", "Executar auditoria": "运行审计",
    "Nota da auditoria": "审计评分", "Verificações atendidas": "已通过检查", "Última execução": "上次运行",
    "PENDENTE": "待处理", "RECOMENDADA": "推荐", "NATIVA": "原生", "VÁLIDA": "有效",
    "DPI": "DPI", "ESPESSURA": "粗细", "Aceleração": "加速度", "Auditoria 1:1": "1:1 审计",
    "Tamanho recuperável": "可释放空间", "Não estimado": "未估算", "Cancelar": "取消",
    "Confirmar alteração": "确认更改",
    "Ajustes rápidos": "快速调整", "Proteções preservadas:": "保护已保留：",
    "Aplicar ajustes recomendados": "应用推荐调整", "PERFIL DE JOGOS EQUILIBRADO": "均衡游戏配置",
    "Habilita tweaks suportados com snapshots dos valores anteriores para permitir reversão.": "启用受支持的调整，并保存原始值以便还原。",
    "Aplicar Perfil Jogos": "应用游戏配置", "Requer Administrador": "需要管理员权限",
    "Telemetria ao vivo": "实时监控", "Hardware detectado": "检测到的硬件",
    "PROCESSADOR": "处理器", "PLACA DE VÍDEO": "显卡", "MEMÓRIA RAM": "内存",
    "ARMAZENAMENTO": "存储", "SISTEMA": "系统", "Modo de Jogo": "游戏模式",
    "Captura de jogos OFF": "关闭游戏捕获", "Prioridade multimídia": "多媒体优先级",
    "P2P e apps em segundo plano": "P2P 与后台应用", "Resposta de menus": "菜单响应",
    "Mouse 1:1": "鼠标 1:1", "SEGURO · REVERSÍVEL": "安全 · 可还原",
    "Aplicar perfil seguro": "应用安全配置", "Reverter ajustes com snapshot": "还原已保存的调整",
    "Proteções mantidas": "保护状态", "Testar conexão": "测试连接",
    "Servidores DNS": "DNS 服务器", "Medir DNS": "测量 DNS", "Limpar cache DNS": "清除 DNS 缓存",
    "Usar mais rápido": "使用最快服务器", "Automático (DHCP)": "自动 (DHCP)",
    "Limpar Temp do usuário": "清理用户临时文件", "Criar ponto": "创建还原点",
    "Reverter tudo": "全部还原", "Checklist pós-formatação": "安装后检查清单",
    "Ajustes gerais": "常规调整", "Nível Seguro · serviços do Windows": "安全级别 · Windows 服务",
    "Nível Moderado · serviços opcionais": "中等风险 · 可选服务",
    "Serviços protegidos:": "受保护的服务：", "BITS, Windows Update (wuauserv) e todos os serviços Xbox permanecem intactos.": "BITS、Windows 更新 (wuauserv) 和所有 Xbox 服务均保持不变。",
    "DiagTrack": "DiagTrack", "Telemetria e experiências conectadas do usuário.": "用户连接体验与遥测服务。",
    "dmwappushservice": "dmwappushservice", "Roteamento de mensagens WAP Push.": "WAP Push 消息路由服务。",
    "MapsBroker": "MapsBroker", "Gerenciador de mapas baixados.": "下载地图管理器。",
    "RetailDemo": "RetailDemo", "Serviço de demonstração de varejo.": "零售演示服务。",
    "Fax": "传真", "SysMain": "SysMain", "Pré-carregamento e gerenciamento de memória.": "预加载与内存管理。",
    "WSearch": "Windows 搜索", "A indexação de pesquisa do Windows será pausada.": "Windows 搜索索引将暂停。",
    "WerSvc": "Windows 错误报告", "Relatórios de erros do Windows.": "Windows 错误报告服务。",
    "Spooler": "打印后台处理程序", "Desativá-lo impede imprimir enquanto o serviço estiver desligado.": "关闭此服务时将无法打印。",
    "Atenção: impressoras e impressão em PDF podem parar de funcionar": "注意：打印机和 PDF 打印可能无法使用",
    "bthserv": "蓝牙支持", "Suporte a dispositivos Bluetooth.": "蓝牙设备支持。",
    "Atenção: dispositivos e acessórios Bluetooth podem desconectar": "注意：蓝牙设备和配件可能断开连接",
    "Checklist interativo salvo localmente; os itens não instalam drivers nem alteram configurações do sistema.": "交互式清单保存在本地；不会安装驱动或修改系统设置。",
    "Windows Update completo": "完成 Windows 更新", "Driver de vídeo limpo, sem overlays": "干净显卡驱动，不含覆盖层",
    "Conclua as atualizações e reinicie o Windows antes de instalar drivers.": "安装驱动前完成更新并重启 Windows。",
    "Baixe o pacote diretamente do fabricante do processador ou da placa-mãe.": "直接从处理器或主板制造商下载驱动包。",
    "Instale o driver oficial sem GeForce Experience, overlays ou extras não desejados.": "安装不含 GeForce Experience、覆盖层或不需要组件的官方驱动。",
    "Configure o perfil do jogo para priorizar desempenho no painel da GPU.": "在显卡控制面板中将游戏配置为优先性能。",
    "Confirme a maior taxa de atualização suportada em Configurações de Vídeo do Windows.": "在 Windows 显示设置中选择支持的最高刷新率。",
    "Painel NVIDIA / AMD em desempenho máximo": "NVIDIA / AMD 控制面板设为最高性能",
    "Hz máximo do monitor": "显示器最高刷新率",
    "Rede cabeada (Ethernet):": "有线网络 (Ethernet)：", "NetworkThrottlingIndex é global": "NetworkThrottlingIndex 是全局设置",
    "TCPNoDelay e TcpAckFrequency são ajustes por interface; economia de energia, se necessária, deve ser alterada somente no adaptador Ethernet.": "TCPNoDelay 和 TcpAckFrequency 是按接口设置；如需调整节能，只能更改 Ethernet 网卡的设置。",
    ", não exclusivo da Ethernet. Esses ajustes não são aplicados por esta tela.": "，并非仅适用于 Ethernet。此页面不会应用这些设置。",
    "não aplique ajustes de economia de energia da Ethernet a adaptadores sem fio.": "请勿将 Ethernet 节能设置应用到无线网卡。",
    "Limpa apenas o conteúdo validado de %TEMP% do usuário e C:\\Windows\\SoftwareDistribution\\Download.": "仅清理经过验证的用户 %TEMP% 和 C:\\Windows\\SoftwareDistribution\\Download 内容。",
    "Wi-Fi:": "Wi-Fi：", "Limpar %TEMP%": "清理 %TEMP%",
    "Reparo da imagem e dos arquivos do sistema": "修复 Windows 映像和系统文件",
    "Executa as ferramentas originais do Windows. Requer Administrador e pode levar vários minutos; o resultado completo será exibido abaixo.": "运行 Windows 自带工具。需要管理员权限，可能需要几分钟；完整结果将在下方显示。",
    "DISM /Online /Cleanup-Image /RestoreHealth": "DISM /Online /Cleanup-Image /RestoreHealth", "SFC /scannow": "SFC /scannow",
    "Nenhuma verificação executada.": "尚未运行检查。",
    "Falha na leitura do sistema": "系统读取失败", "USUÁRIO DO APP": "应用用户",
    "MÁQUINA": "设备", "Detectando…": "正在检测…", "Não detectada": "未检测到",
    "Sobre & Ajuda": "关于与帮助", "Autor do projeto": "项目作者",
    "Conta padrão do aplicativo": "应用默认用户", "Identificação da máquina": "设备标识",
    "Link do repositório será adicionado": "稍后添加仓库链接",
    "Informações serão adicionadas": "稍后添加信息", "Links serão adicionados": "稍后添加链接",
    "Melancholy Boost é um projeto open source criado por Souza para reunir ferramentas e ajustes reversíveis para jogos.": "Melancholy Boost 是由 Souza 创建的开源项目，提供游戏工具和可还原的系统调整。",
    "Versão inicial 1.0; futuras correções serão publicadas em incrementos como 1.0.1 e 1.0.2.": "初始版本为 1.0；后续更新将按 1.0.1、1.0.2 等递增。",
    "Fechar para a bandeja": "关闭并隐藏到托盘",
    "Veja as informações principais do computador e as opções mais usadas.": "查看电脑的主要信息和常用选项。",
    "Open source · criado por Souza": "开源项目 · Souza 创建",
    "Conta do app": "应用账户", "Este computador": "此电脑",
    "Link em breve": "GitHub 链接即将添加", "Apoie · Pix / outras": "支持 · Pix / 其他平台",
    "Informações em breve": "信息即将添加", "Uso atual do computador": "当前电脑使用情况",
    "Componentes do computador": "电脑硬件",
    "Resolução e FPS no CS2": "CS2 分辨率与 FPS",
    "A resolução da tela é detectada automaticamente. Se o CS2 estiver usando outra, informe-a aqui junto da sua média de FPS.": "自动检测屏幕分辨率。如果 CS2 使用其他分辨率，请在此输入并填写平均 FPS。",
    "RESOLUÇÃO EM USO NO CS2": "CS2 当前分辨率", "MÉDIA ATUAL DE FPS": "当前平均 FPS",
    "Calcular recomendação": "计算推荐值",
    "Informe sua média de FPS para ver a resolução 4:3 recomendada e uma estimativa de desempenho.": "输入平均 FPS，查看推荐的 4:3 分辨率和性能估算。",
    "A estimativa compara a quantidade de pixels; o FPS real também depende do processador, da placa de vídeo e do jogo.": "此估算比较像素数量；实际 FPS 还取决于处理器、显卡和游戏。",
    "Tela detectada": "检测到的屏幕", "Se o CS2 usa outra resolução, ajuste o campo.": "如果 CS2 使用其他分辨率，请修改此字段。",
    "Não foi possível detectar a tela. Digite a resolução usada no CS2.": "无法检测屏幕。请输入 CS2 使用的分辨率。",
    "Informe largura, altura da resolução usada no CS2 e sua média atual de FPS.": "输入 CS2 当前分辨率的宽度和高度，以及当前平均 FPS。",
    "RECOMENDADA · 4:3": "推荐 · 4:3", "menos pixels que a atual": "像素比当前少",
    "mais pixels que a atual": "像素比当前多", "mesma quantidade de pixels": "像素数量相同",
    "FPS estimado:": "预计 FPS：", "Sensibilidade do CS2": "CS2 灵敏度",
    "Informe o DPI mostrado no software do mouse. Não existe um DPI físico ideal para todos; calculamos a sensibilidade do jogo para uma referência fixa de 800 eDPI.": "请输入鼠标软件显示的 DPI。不存在适合所有人的物理 DPI；我们会按固定的 800 eDPI 目标计算游戏灵敏度。",
    "DPI ATUAL DO MOUSE": "鼠标当前 DPI", "Meta de jogo": "游戏目标",
    "Sensibilidade recomendada:": "推荐灵敏度：", "Cor da mira": "准星颜色",
    "Informe o gamma do CS2 para escolher uma cor de mira automaticamente. A espessura padrão 2 e o contorno desligado são mantidos.": "输入 CS2 伽马值以自动选择准星颜色。准星粗细固定为 2 且关闭轮廓。",
    "JOGOS / CS2": "游戏 / CS2",
    "Ajuste a sensibilidade, compare resoluções e gere sua configuração do CS2.": "设置灵敏度、比较分辨率并生成 CS2 配置。",
    "GAMMA DO CS2": "CS2 伽马值", "Cor recomendada": "推荐颜色",
    "O DNS é configurado por conexão. Selecione Wi-Fi quando estiver no Wi-Fi ou Ethernet quando estiver usando o cabo.": "DNS 按网络连接设置。使用无线网络时选择 Wi-Fi，使用网线时选择 Ethernet。",
    "Medir a latência DNS não exige escolher uma conexão. A seleção abaixo só é usada para aplicar ou restaurar o DNS.": "测量 DNS 延迟无需选择连接。下方选择仅用于设置或还原 DNS。",
    "CONEXÃO PARA CONFIGURAR": "要配置的连接",
    "Buscando conexões…": "正在查找连接…",
    "DNS vale para a conexão escolhida. Wi-Fi e cabo podem ter configurações diferentes.": "DNS 仅应用于所选连接。Wi-Fi 和 Ethernet 可以使用不同设置。",
    "Importante:": "重要：", "alterações de economia de energia são somente para Ethernet; não aplique esse ajuste ao Wi-Fi. Alterar DNS exige confirmação e Administrador. Retornar para DHCP não recupera um DNS manual anterior.": "节能设置仅适用于 Ethernet，请勿用于 Wi-Fi。更改 DNS 需要确认和管理员权限。切换到 DHCP 不会恢复之前的手动 DNS。",
    "Dados indisponíveis": "数据不可用",
    "Uso atual": "当前使用率", "Uso indisponível": "不可用",
    "SAÚDE DO COMPUTADOR": "电脑状态", "Atalhos rápidos": "快捷操作",
    "Aplica sugestões seguras e guarda os valores anteriores para que você possa desfazê-las depois.": "应用安全建议并保存原始值，方便之后撤销。",
    "Conexão selecionada": "已选择的连接", "Conexão ativa": "活动连接",
    "Nenhuma conexão ativa encontrada": "未找到活动连接",
    "Nenhuma conexão detectada": "未检测到连接",
    "Não foi possível identificar as conexões de rede.": "无法检测网络连接。",
    "Feche jogos, downloads e navegadores antes de testar para não prejudicar a medição.": "测试前请关闭游戏、下载任务和浏览器，以免影响测量结果。",
    "Mede a latência TCP até um servidor público com 10 amostras. Nenhum arquivo é baixado ou enviado.": "使用 10 次样本测量到公共服务器的 TCP 延迟，不会下载或上传文件。",
    "Antes de testar:": "测试前：",
    "Testar ping": "测试延迟", "Nenhuma medição realizada.": "尚未测量。",
    "Executando 10 amostras de latência…": "正在进行 10 次延迟测量…",
    "Latência TCP média": "TCP 平均延迟", "amostras": "次样本",
    "Cada servidor DNS recebe 10 tentativas; pelo menos 8 precisam responder para calcular a média.": "每个 DNS 服务器进行 10 次尝试，至少 8 次成功才计算平均值。",
    "LARGURA": "宽度", "ALTURA": "高度",
    "Apoiar Projeto": "支持项目",
    "Se este aplicativo foi útil, você pode apoiar o desenvolvimento. Use os botões para copiar um endereço.": "如果这个应用对你有帮助，可以支持项目开发。点击按钮复制收款地址。",
    "Pix": "Pix", "Bitcoin (BTC)": "Bitcoin (BTC)", "Litecoin (LTC)": "Litecoin (LTC)", "Ethereum (ETH · ERC20)": "Ethereum (ETH · ERC20)",
    "Copiar": "复制", "Endereço copiado para a área de transferência.": "地址已复制。",
    "A área de transferência não está disponível.": "剪贴板不可用。",
    "Apoiar / Donate": "支持 / Donate",
    "Apoie o desenvolvimento do projeto. Escolha um método e copie a chave ou endereço.": "支持项目开发。选择一种方式并复制密钥或地址。",
    "QR Pix contém a chave como texto, não é uma cobrança Pix.": "Pix 二维码仅将密钥编码为文本，并非 Pix 付款请求。",
    "QR de cripto abre o endereço em uma carteira compatível.": "加密货币二维码可在兼容的钱包中打开地址。",
    "Chave Pix": "Pix 密钥", "Endereço BTC": "BTC 地址", "Endereço LTC": "LTC 地址", "Endereço ETH": "ETH 地址",
    "Copiar chave": "复制密钥/地址", "Copiado!": "已复制！",
    "Apoie / doe": "支持 / 捐赠", "Apoie o projeto": "支持项目",
    "GUIA MANUAL": "手动指南", "AJUSTES AUTOMÁTICOS": "自动调整",
    "Os itens abaixo são verificações manuais. Marcá-los não altera o Windows e não os inclui em Aplicar alterações.": "以下是手动检查项。勾选不会更改 Windows，也不会加入“应用更改”。",
    "Os switches de ajustes são aplicados somente após confirmação em Aplicar alterações.": "只有确认“应用更改”后，调整开关才会生效。",
    "Aplicar alterações": "应用更改", "Você tem certeza que deseja aplicar essas alterações?": "确定要应用这些更改吗？",
    "Ativar": "启用", "Desativar": "禁用", "Definir DNS": "设置 DNS", "Restaurar DNS automático": "恢复自动 DNS",
    "Alteração DNS pendente:": "待应用的 DNS 更改：", "Alteração registrada como pendente.": "更改已排队，尚未应用。",
    "Alterações aplicadas com sucesso.": "更改已成功应用。",
    "Minimizar": "最小化", "Maximizar": "最大化", "Fechar": "关闭",
    "Verificar atualizações": "检查更新", "Atualizar Agora": "立即更新",
    "Uma nova versão está disponível:": "发现新版本：",
    "Você já está usando a versão mais recente.": "当前已是最新版本。",
    "Não foi possível verificar atualizações.": "无法检查更新。",
    "Baixando e instalando atualização…": "正在下载并安装更新…",
    "Instalação concluída. Reiniciando…": "更新已安装，正在重启…",
    "Falha ao instalar atualização.": "更新安装失败。",
  },
};

function translateTree(root = document) {
  const dictionary = translations[appState.language];
  if (!dictionary) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const original = node.nodeValue;
    const trimmed = original.trim();
    if (dictionary[trimmed]) {
      node.nodeValue = original.replace(trimmed, dictionary[trimmed]);
    }
  }
  root.querySelectorAll?.("[aria-label], [title], [placeholder]").forEach((element) => {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value && dictionary[value]) element.setAttribute(attribute, dictionary[value]);
    }
  });
}

function uiText(value) {
  return translations[appState.language]?.[value] ?? value;
}

function applyPreferences() {
  document.documentElement.dataset.theme = appState.theme;
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.classList.toggle("active", button.dataset.themeChoice === appState.theme);
  });
  const defaultRegion = appState.language === "en" ? "US" : appState.language === "ru" ? "RU" : appState.language === "zh" ? "CN" : "BR";
  const languageRegion = localStorage.getItem("melancholy-language-region") || defaultRegion;
  document.querySelectorAll("[data-language]").forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.language === appState.language && button.dataset.region === languageRegion,
    );
  });
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function exportProfile() {
  return {
    dpi: appState.profile.dpi,
    sensitivity: appState.profile.sensitivity,
    gamma: appState.profile.gamma,
    thickness: appState.profile.thickness,
    sniper_width: appState.profile.sniperWidth,
    outline: appState.profile.outline,
    comment_crosshair: appState.profile.commentCrosshair,
  };
}

function showToast(message, isError = false) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3600);
}

function askConfirmation(title, message, confirmLabel = "Confirmar") {
  document.getElementById("dialog-title").textContent = title;
  document.getElementById("dialog-message").textContent = message;
  document.getElementById("dialog-confirm").textContent = confirmLabel;
  dialog.showModal();
  return new Promise((resolve) => { dialogResolver = resolve; });
}

function showAdminPermissionPopup(message = "Esta opção exige privilégios de Administrador.") {
  return askConfirmation(
    "Privilégios de Administrador necessários",
    `${message} Feche o aplicativo e inicie-o novamente como Administrador. O Melancholy Boost está configurado para solicitar essa permissão ao iniciar.`,
    "Entendi",
  );
}

async function reportActionError(error) {
  const message = String(error);
  if (/administrador|admin rights|elevation/i.test(message)) {
    await showAdminPermissionPopup(message);
  } else {
    showToast(message, true);
  }
}

document.getElementById("dialog-confirm").addEventListener("click", () => {
  dialog.close();
  dialogResolver?.(true);
});
document.getElementById("dialog-cancel").addEventListener("click", () => {
  dialog.close();
  dialogResolver?.(false);
});
dialog.addEventListener("cancel", () => dialogResolver?.(false));

function buildNavigation() {
  navigationRoot.innerHTML = navigation.map((group) => `
    <div class="nav-group">
      <div class="nav-heading">${group.heading}</div>
      ${group.items.map(([id, label]) => `
        <button class="nav-item" data-page="${id}" type="button">${icons[id]}<span>${label}</span></button>
      `).join("")}
    </div>
  `).join("");
  navigationRoot.addEventListener("click", (event) => {
    const button = event.target.closest("[data-page]");
    if (button) renderPage(button.dataset.page);
  });
  translateTree(navigationRoot);
}

function heading(kicker, title, subtitle, action = "") {
  return `<div class="page-heading"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p class="page-subtitle">${subtitle}</p></div>${action}</div>`;
}

function emptyCard(message) {
  return `<div class="card empty-state">${message}</div>`;
}

function gaugeCard() {
  return `
    <section class="card gauge-card">
      <div class="hero-meta">SAÚDE DO COMPUTADOR</div>
      <div class="gauge-wrap">
        <svg class="gauge-svg" viewBox="0 0 180 110" aria-hidden="true">
          <path class="gauge-track" d="M 14 100 A 76 76 0 0 1 166 100"/>
          <path class="gauge-fill" id="gauge-fill" d="M 14 100 A 76 76 0 0 1 166 100"/>
        </svg>
        <div class="gauge-needle" id="gauge-needle"></div>
      </div>
      <div class="gauge-center"><div class="gauge-score"><span id="health-score">—</span><small> / 100</small></div><div class="gauge-status" id="health-status">Aguardando auditoria</div></div>
      <div class="gauge-time" id="health-time">Sem verificação</div>
    </section>`;
}

function homePage() {
  return `
    ${heading("PAINEL DE CONTROLE", "Bem-vindo ao Melancholy Boost.", "Veja as informações principais do computador e as opções mais usadas.",
      '<button class="button" data-action="refresh-audit" type="button">↻ Atualizar análise</button>')}
    <section class="card project-card">
      <div class="project-intro"><strong>Melancholy Boost</strong><span>Open source · criado por Souza</span></div>
      <div class="project-info"><span>Conta do app</span><strong>user</strong></div>
      <div class="project-info"><span>Este computador</span><strong id="project-machine">Detectando…</strong></div>
      <div class="project-info"><span>GitHub</span><button class="project-link" data-action="open-github" type="button">SouzaaSZ/Melancholy-Boost</button></div>
      <div class="project-info"><span>Apoie · Pix / outras</span><button class="project-link" data-action="open-donations" type="button">Apoiar / Donate</button></div>
    </section>
    <div class="grid grid-three">
      <section class="card hero-card gold">
        <div class="hero-top"><div class="hero-icon">ϟ</div><span class="hero-meta">PERFIL DE JOGOS EQUILIBRADO</span></div>
          <h2>Aplicar ajustes recomendados</h2>
          <p>Aplica sugestões seguras e guarda os valores anteriores para que você possa desfazê-las depois.</p>
        <div class="hero-bottom"><span class="hero-note">Requer Administrador</span><button class="button primary-gold" data-action="apply-safe-profile" type="button">Aplicar Perfil Jogos</button></div>
      </section>
      <section class="card hero-card cyan">
        <div class="hero-top"><div class="hero-icon">${icons.clean}</div><span class="hero-meta">CACHE WINDOWS UPDATE</span></div>
        <h2>Limpeza segura</h2>
        <p>Remove somente itens dentro de SoftwareDistribution\\Download; temporários e hibernação não são estimados aqui.</p>
        <div class="hero-bottom"><span class="hero-note">Estimativa indisponível</span><button class="button primary-cyan" data-action="clean-cache" type="button">Limpar cache</button></div>
      </section>
      ${gaugeCard()}
    </div>

    <div class="section-title">Uso atual do computador</div>
    <div class="grid telemetry-grid">
      ${metricCard("PROCESSADOR", "cpu")}
      ${metricCard("PLACA DE VÍDEO", "gpu")}
      ${metricCard("MEMÓRIA RAM", "memory")}
      ${metricCard("ARMAZENAMENTO C:", "storage")}
    </div>

    <div class="section-title">Componentes do computador</div>
    <div class="grid grid-five">
      ${hardwareCard("PROCESSADOR", "cpu-model")}
      ${hardwareCard("PLACA DE VÍDEO", "gpu-model")}
      ${hardwareCard("MEMÓRIA RAM", "memory-model")}
      ${hardwareCard("ARMAZENAMENTO", "storage-model")}
      ${hardwareCard("SISTEMA", "windows-model")}
    </div>
    <div class="notice info mt-12" id="hardware-error" hidden></div>
    <div class="section-title">Atalhos rápidos</div>
    <div class="grid grid-three tweak-grid">${tweakCatalog.map((tweak) => tweakCard(tweak)).join("")}</div>
    <div class="notice safe mt-12"><strong>Proteções preservadas:</strong> UAC, Windows Defender Cloud, Restauração do Sistema e horário automático não são alterados por estes módulos.</div>`;
}

function metricCard(title, id) {
  const color = id === "memory" ? "green" : id === "storage" ? "gold" : "";
  return `<section class="card metric-card"><div class="metric-head"><span>${title}</span></div><div class="metric-value" id="${id}-value">—<small> %</small></div><div class="progress-track"><div class="progress-fill ${color}" id="${id}-bar"></div></div><div class="metric-caption"><span id="${id}-detail">Aguardando dados</span><span id="${id}-percent">—%</span></div></section>`;
}

function hardwareCard(label, id) {
  return `<section class="card hardware-card"><div class="hardware-label">${label}</div><div class="hardware-value" id="${id}" title="Aguardando detecção">Aguardando dados</div></section>`;
}

const tweakCatalog = [
  { id: "game_mode", title: "Modo de Jogo", detail: "Ativa o modo de jogo do Windows." },
  { id: "game_capture", title: "Captura de jogos OFF", detail: "Desativa Game DVR e captura de jogos." },
  { id: "queue_priority", title: "Prioridade multimídia", detail: "Ajusta a tarefa Games do MMCSS para jogos." },
  { id: "delivery_background", title: "P2P e apps em segundo plano", detail: "Desativa entrega P2P e apps em segundo plano." },
  { id: "menu_delay", title: "Resposta de menus", detail: "Define MenuShowDelay como zero." },
];
const powerTweak = {
  id: "power_profile",
  title: "Desempenho Máximo e USB seletivo OFF",
  detail: "Cria um plano separado, desativa suspensão seletiva USB e hibernação. Reversível pelo snapshot.",
};

const safeServiceTweaks = [
  { id: "service_diagtrack", title: "DiagTrack", detail: "Telemetria e experiências conectadas do usuário.", level: "SEGURO" },
  { id: "service_dmwappush", title: "dmwappushservice", detail: "Roteamento de mensagens WAP Push.", level: "SEGURO" },
  { id: "service_mapsbroker", title: "MapsBroker", detail: "Gerenciador de mapas baixados.", level: "SEGURO" },
  { id: "service_retaildemo", title: "RetailDemo", detail: "Serviço de demonstração de varejo.", level: "SEGURO" },
  { id: "service_fax", title: "Fax", detail: "Serviço de fax do Windows.", level: "SEGURO" },
];
const moderateServiceTweaks = [
  { id: "service_sysmain", title: "SysMain", detail: "Pré-carregamento e gerenciamento de memória.", level: "MODERADO" },
  { id: "service_wsearch", title: "WSearch", detail: "A indexação de pesquisa do Windows será pausada.", level: "MODERADO" },
  { id: "service_wersvc", title: "WerSvc", detail: "Relatórios de erros do Windows.", level: "MODERADO" },
  { id: "service_spooler", title: "Spooler", detail: "Desativá-lo impede imprimir enquanto o serviço estiver desligado.", level: "MODERADO", warning: "Atenção: impressoras e impressão em PDF podem parar de funcionar" },
  { id: "service_bthserv", title: "bthserv", detail: "Suporte a dispositivos Bluetooth.", level: "MODERADO", warning: "Atenção: dispositivos e acessórios Bluetooth podem desconectar" },
];

function tweakCard(tweak) {
  const state = appState.tweaks.find((item) => item.id === tweak.id);
  const enabled = appState.pendingTweaks.has(tweak.id)
    ? appState.pendingTweaks.get(tweak.id)
    : Boolean(state?.enabled);
  const riskClass = tweak.level === "MODERADO" || tweak.irreversible ? "risk-warning" : "risk-safe";
  return `<section class="card tweak-card${appState.pendingTweaks.has(tweak.id) ? " pending-change" : ""}">
    <div class="tweak-card-head"><div class="tweak-card-title">${tweak.title}</div>
      <label class="switch" aria-label="${tweak.title}">
        <input type="checkbox" data-tweak-toggle="${tweak.id}" ${enabled ? "checked" : ""}>
        <span class="switch-track"></span>
      </label>
    </div>
    <div class="tweak-card-detail">${tweak.detail}${tweak.warning ? `<br><strong>${tweak.warning}</strong>` : ""}</div>
    <div class="tweak-card-foot"><span class="tag ${riskClass}">${tweak.irreversible ? "IRREVERSÍVEL" : `${tweak.level ?? "SEGURO"} · REVERSÍVEL`}</span>${state?.requiresAdmin ? '<span class="tag risk-admin">ADMIN</span>' : ""}</div>
  </section>`;
}

function updateTweakControls() {
  for (const input of document.querySelectorAll("[data-tweak-toggle]")) {
    const state = appState.tweaks.find((item) => item.id === input.dataset.tweakToggle);
    const pending = appState.pendingTweaks.has(input.dataset.tweakToggle);
    input.checked = pending
      ? appState.pendingTweaks.get(input.dataset.tweakToggle)
      : Boolean(state?.enabled);
    input.disabled = appState.applyingPending;
    input.closest(".tweak-card")?.classList.toggle("pending-change", pending);
  }
  const footer = document.getElementById("footer-status");
  if (footer) {
    const active = appState.tweaks.filter((item) => item.enabled).length;
    const customIds = new Set(tweakCatalog.map((item) => item.id));
    const customActive = appState.tweaks.filter((item) => item.enabled && customIds.has(item.id)).length;
    footer.textContent = `MELANCHOLY BOOST • ${active}/${appState.tweaks.length} TWEAKS ATIVOS • ${customActive}/${tweakCatalog.length} PERSONALIZADOS ATIVOS`;
  }
  updatePendingControls();
}

function pendingChangeCount() {
  return appState.pendingTweaks.size + Number(Boolean(appState.pendingNetworkChange));
}

function updatePendingControls() {
  const count = pendingChangeCount();
  const button = document.getElementById("apply-pending-button");
  if (button) {
    button.textContent = `${uiText("Aplicar alterações")} (${count})`;
    button.disabled = count === 0 || appState.applyingPending;
  }

  const networkNotice = document.getElementById("network-pending-status");
  if (networkNotice) {
    const pending = appState.pendingNetworkChange;
    networkNotice.hidden = !pending;
    if (pending) {
      const description = pending.kind === "dns-server"
        ? `${uiText("Definir DNS")} ${pending.server} — ${pending.adapter}`
        : `${uiText("Restaurar DNS automático")} — ${pending.adapter}`;
      networkNotice.textContent = `${uiText("Alteração DNS pendente:")} ${description}`;
    }
  }

  document.querySelectorAll('[data-action="use-fastest-dns"], [data-action="set-dhcp"]')
    .forEach((item) => { item.disabled = appState.applyingPending; });
}

async function loadTweakStates() {
  try {
    appState.tweaks = await invoke("get_tweak_states");
    for (const [id, enabled] of appState.pendingTweaks) {
      const state = appState.tweaks.find((item) => item.id === id);
      if (state && state.enabled === enabled) appState.pendingTweaks.delete(id);
    }
    updateTweakControls();
  } catch (error) {
    showToast(String(error), true);
  }
}

async function loadNetworkAdapters() {
  const select = document.getElementById("network-adapter");
  if (!select) return;
  try {
    const adapters = await invoke("get_network_adapters");
    if (adapters.length === 0) {
      select.innerHTML = `<option value="">${uiText("Nenhuma conexão ativa encontrada")}</option>`;
      const summary = document.getElementById("network-adapter-summary");
      if (summary) summary.innerHTML = `<span>${uiText("Conexão ativa")}</span><strong>${uiText("Não detectada")}</strong>`;
      return;
    }
    select.innerHTML = adapters.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join("");
    const summary = document.getElementById("network-adapter-summary");
    const updateSummary = () => {
      if (summary) summary.innerHTML = `<span>${uiText("Conexão selecionada")}</span><strong>${esc(select.value)}</strong>`;
    };
    select.value = adapters[0];
    updateSummary();
    select.addEventListener("change", updateSummary);
  } catch (error) {
    select.innerHTML = `<option value="">${uiText("Nenhuma conexão detectada")}</option>`;
    const summary = document.getElementById("network-adapter-summary");
    if (summary) summary.innerHTML = `<span>${uiText("Conexão ativa")}</span><strong>${uiText("Não detectada")}</strong>`;
    select.title = String(error);
    showToast(`${uiText("Não foi possível identificar as conexões de rede.")} ${error}`, true);
  }
}

async function measureDnsServers() {
  const addresses = ["1.1.1.1", "8.8.8.8", "9.9.9.9", "208.67.222.222"];
  const results = await Promise.all(addresses.map(async (server) => {
    try {
      const measurement = await invoke("measure_dns_latency", { server });
      const latency = Number(measurement.averageMs);
      appState.dnsMeasurements[server] = latency;
      return {
        server,
        latency,
        successfulSamples: Number(measurement.successfulSamples),
        totalSamples: Number(measurement.totalSamples),
      };
    } catch (error) {
      delete appState.dnsMeasurements[server];
      return { server, error: String(error) };
    }
  }));
  for (const result of results) {
    const node = document.querySelector(`[data-dns-latency="${result.server}"]`);
    if (node) node.textContent = result.error
      ? "Indisponível"
      : `${result.latency.toFixed(1)} ms · ${result.successfulSamples}/${result.totalSamples} ${uiText("amostras")}`;
  }
  const successful = results.filter((result) => Number.isFinite(result.latency));
  if (successful.length === 0) showToast("Nenhum dos servidores DNS respondeu ao teste TCP.", true);
  return successful;
}

async function applyDnsServer(server) {
  const adapter = document.getElementById("network-adapter")?.value;
  if (!adapter) {
    showToast("Selecione um adaptador ativo.", true);
    return;
  }
  appState.pendingNetworkChange = { kind: "dns-server", adapter, server };
  updatePendingControls();
  showToast(uiText("Alteração registrada como pendente."));
}

function changeTweak(input) {
  const id = input.dataset.tweakToggle;
  const enabled = input.checked;
  const state = appState.tweaks.find((item) => item.id === id);
  const current = Boolean(state?.enabled);
  if (enabled === current) {
    appState.pendingTweaks.delete(id);
    showToast(uiText("A opção voltou ao estado atual; alteração removida da lista pendente."));
  } else {
    appState.pendingTweaks.set(id, enabled);
    showToast(uiText("Alteração registrada como pendente."));
  }
  updateTweakControls();
}

function settingsPage() {
  return `
    ${heading("MÓDULOS / TWEAKS DO SISTEMA", "Tweaks do Sistema", "Cada toggle registra os valores anteriores e permite restaurá-los. Ações administrativas exigem elevação antes de aplicar.", '<button class="button primary-gold" data-action="apply-safe-profile" type="button">Aplicar perfil seguro</button>')}
    <div class="action-row mb-12"><span class="muted">Snapshots locais para os ajustes listados.</span><button class="button danger" data-action="revert-all" type="button">Reverter ajustes com snapshot</button></div>
    <div class="section-title">Ajustes gerais</div>
    <div class="grid grid-two">${[powerTweak, ...tweakCatalog].map((tweak) => tweakCard(tweak)).join("")}</div>
    <div class="section-title">Nível Seguro · serviços do Windows</div>
    <div class="grid grid-two">${safeServiceTweaks.map((tweak) => tweakCard(tweak)).join("")}</div>
    <div class="section-title">Nível Moderado · serviços opcionais</div>
    <div class="grid grid-two">${moderateServiceTweaks.map((tweak) => tweakCard(tweak)).join("")}</div>
    <div class="notice info mt-12"><strong>Serviços protegidos:</strong> BITS, Windows Update (wuauserv) e todos os serviços Xbox permanecem intactos.</div>
    <div class="section-title">Proteções mantidas</div>
    <div class="notice safe"><strong>Intocadas:</strong> UAC, Windows Defender Cloud, Restauração do Sistema e sincronização automática de data/hora.</div>
    <div class="notice info mt-12">VBS/HVCI e demais otimizações avançadas que possam afetar FACEIT AC ou Vanguard não estão disponíveis.</div>`;
}

function gamesPage() {
  return `
    ${heading("JOGOS / CS2", "Sensi & Resolução", "Ajuste a sensibilidade, compare resoluções e gere sua configuração do CS2.")}
    <div class="subnav" role="tablist">
      <button class="active" data-game-tab="resolution" type="button">Resolução</button>
      <button data-game-tab="sensitivity" type="button">Sensibilidade & Mouse</button>
      <button data-game-tab="crosshair" type="button">Mira & Cfg.cfg</button>
    </div>
    <div id="game-panel"></div>`;
}

function resolutionPanel() {
  return `
    <section class="card panel">
      <h2>Resolução e FPS no CS2</h2>
      <p class="panel-desc">A resolução da tela é detectada automaticamente. Se o CS2 estiver usando outra, informe-a aqui junto da sua média de FPS.</p>
      <div class="form-row">
        <div class="field"><label for="current-width">LARGURA</label><input id="current-width" type="number" min="320" max="7680" step="1" placeholder="1920"></div>
        <span class="resolution-times" aria-hidden="true">×</span>
        <div class="field"><label for="current-height">ALTURA</label><input id="current-height" type="number" min="240" max="4320" step="1" placeholder="1080"></div>
        <div class="field"><label for="average-fps">MÉDIA ATUAL DE FPS</label><input id="average-fps" type="number" min="1" step="1" placeholder="Ex.: 200"></div>
        <button class="button primary-cyan" data-action="estimate-resolution" type="button">Calcular recomendação</button>
      </div>
      <p class="resolution-detection" id="resolution-detection">Detectando a resolução da tela…</p>
      <div id="resolution-results" class="result-box">Informe sua média de FPS para ver a resolução 4:3 recomendada e uma estimativa de desempenho.</div>
      <p class="panel-desc estimate-caveat">A estimativa compara a quantidade de pixels; o FPS real também depende do processador, da placa de vídeo e do jogo.</p>
    </section>`;
}

function sensitivityPanel() {
  return `
    <div class="split-grid">
      <section class="card panel">
        <h2>Sensibilidade do CS2</h2>
        <p class="panel-desc">Informe o DPI mostrado no software do mouse. Não existe um DPI físico ideal para todos; calculamos a sensibilidade do jogo para uma referência fixa de 800 eDPI.</p>
        <div class="form-row">
          <div class="field"><label for="dpi-input">DPI ATUAL DO MOUSE</label><input id="dpi-input" type="number" min="1" step="1" value="1600"></div>
        </div>
        <div class="key-value"><span>Meta de jogo</span><strong>800 eDPI</strong></div>
        <div class="result-box">Sensibilidade recomendada: <strong id="target-sensitivity">0.5</strong></div>
      </section>
      <section class="card panel">
        <h2>Auditoria do mouse</h2>
        <p class="panel-desc">Leitura atual do Registro do usuário: escala 6/11 e aceleração OFF.</p>
        <div id="mouse-audit"><div class="empty-state">Lendo Registro…</div></div>
        <button class="button primary-gold mt-12" data-action="fix-mouse" type="button">Corrigir Mouse 1:1</button>
      </section>
    </div>`;
}

function crosshairPanel() {
  return `
    <div class="split-grid">
      <section class="card panel">
        <h2>Cor da mira</h2>
        <p class="panel-desc">Informe o gamma do CS2 para escolher uma cor de mira automaticamente. A espessura padrão 2 e o contorno desligado são mantidos.</p>
        <div class="crosshair-preview" id="crosshair-preview"></div>
        <div class="form-row">
          <div class="field"><label for="gamma-input">GAMMA DO CS2</label><input id="gamma-input" type="number" min="1" max="3" step="0.05" value="2.3"></div>
        </div>
        <div class="key-value"><span>Cor recomendada</span><strong id="crosshair-color-name" class="accent-cyan">Aguardando cálculo</strong></div>
      </section>
      <section class="card panel">
        <h2>Cfg.cfg</h2>
        <p class="panel-desc">O arquivo será salvo em Documentos\\Melancholy Boost\\Cfg.cfg.</p>
        <div class="key-value"><span>DPI</span><strong id="cfg-dpi">1600</strong></div>
        <div class="key-value"><span>Sensitivity</span><strong id="cfg-sensitivity">0.5</strong></div>
        <div class="key-value"><span>eDPI</span><strong id="cfg-edpi">800</strong></div>
        <div class="result-box" id="crosshair-output">Gerando prévia da configuração…</div>
        <button class="button mt-12" data-action="copy-cfg" type="button">Copiar comandos</button>
        <button class="button primary-cyan mt-12" data-action="save-cfg" type="button">Salvar Cfg.cfg</button>
      </section>
    </div>`;
}

function customPage() {
  return `
    ${heading("MÓDULOS / PERSONALIZADO", "Personalizado", "Escolha individualmente os ajustes suportados; cada estado é mantido localmente para permitir reversão.")}
    <div class="grid grid-three tweak-grid">${tweakCatalog.map((tweak) => tweakCard(tweak)).join("")}</div>
    <section class="card panel mt-12">
      <h2>Checklist pós-formatação</h2>
      <h3 class="checklist-subheading">GUIA MANUAL</h3>
      <p class="panel-desc">Os itens abaixo são verificações manuais. Marcá-los não altera o Windows e não os inclui em Aplicar alterações.</p>
      ${postFormatChecklist()}
      <h3 class="checklist-subheading mt-12">AJUSTES AUTOMÁTICOS</h3>
      <p class="panel-desc">Os switches de ajustes são aplicados somente após confirmação em Aplicar alterações.</p>
    </section>
    <div class="notice info mt-12">Os valores originais ficam armazenados no arquivo local de snapshots do aplicativo. A reversão restaura esses valores, não os padrões genéricos do Windows.</div>`;
}

function postFormatChecklist() {
  const items = [
    ["windows-update", "Windows Update completo", "Conclua as atualizações e reinicie o Windows antes de instalar drivers."],
    ["chipset", "Chipset AMD / Intel", "Baixe o pacote diretamente do fabricante do processador ou da placa-mãe."],
    ["video-driver", "Driver de vídeo limpo, sem overlays", "Instale o driver oficial sem GeForce Experience, overlays ou extras não desejados."],
    ["gpu-performance", "Painel NVIDIA / AMD em desempenho máximo", "Configure o perfil do jogo para priorizar desempenho no painel da GPU."],
    ["monitor-refresh", "Hz máximo do monitor", "Confirme a maior taxa de atualização suportada em Configurações de Vídeo do Windows."],
  ];
  return items.map(([id, title, description]) =>
    `<label class="check-row"><input type="checkbox" data-checklist="${id}"><span><strong>${title}</strong><span>${description}</span></span></label>`,
  ).join("");
}

function networkPage() {
  return `
    ${heading("MÓDULOS / REDE & DNS", "Rede & DNS", "O DNS é configurado por conexão. Selecione Wi-Fi quando estiver no Wi-Fi ou Ethernet quando estiver usando o cabo.")}
    <div class="notice info mb-12"><strong>Antes de testar:</strong> Feche jogos, downloads e navegadores antes de testar para não prejudicar a medição.</div>
    <div class="grid grid-two">
      <section class="card panel">
        <h2>Conexão &amp; latência</h2>
        <p class="panel-desc">Mede a latência TCP até um servidor público com 10 amostras. Nenhum arquivo é baixado ou enviado.</p>
        <div id="network-adapter-summary" class="key-value"><span>Adaptador ativo</span><strong>Detectando…</strong></div>
        <button class="button primary-cyan" data-action="test-connection" type="button">Testar ping</button>
        <div id="network-result" class="result-box">Nenhuma medição realizada.</div>
      </section>
      <section class="card panel">
        <h2>Servidores DNS</h2>
        <p class="panel-desc">Medir a latência DNS não exige escolher uma conexão. A seleção abaixo só é usada para aplicar ou restaurar o DNS.</p>
        <p class="network-help">Cada servidor DNS recebe 10 tentativas; pelo menos 8 precisam responder para calcular a média.</p>
        <div class="field mb-12"><label for="network-adapter">CONEXÃO PARA CONFIGURAR</label><select id="network-adapter" class="select-input"><option value="">Buscando conexões…</option></select></div>
        <p class="network-help">DNS vale para a conexão escolhida. Wi-Fi e cabo podem ter configurações diferentes.</p>
        <div class="form-row mb-12">
          <button class="button" data-action="measure-dns" type="button">Medir DNS</button>
          <button class="button" data-action="flush-dns" type="button">Limpar cache DNS</button>
        </div>
        <div id="dns-results" class="dns-results">${["1.1.1.1", "8.8.8.8", "9.9.9.9", "208.67.222.222"].map((server) => `<div class="key-value"><span>${server}</span><strong data-dns-latency="${server}">Não medido</strong></div>`).join("")}</div>
        <div class="form-row mt-12">
          <button class="button primary-cyan" data-action="use-fastest-dns" type="button">Usar mais rápido</button>
          <button class="button" data-action="set-dhcp" type="button">Automático (DHCP)</button>
        </div>
        <div class="notice info mt-12" id="network-pending-status" hidden></div>
      </section>
    </div>
    <div class="notice info mt-12"><strong>Importante:</strong> alterações de economia de energia são somente para Ethernet; não aplique esse ajuste ao Wi-Fi. Alterar DNS exige confirmação e Administrador. Retornar para DHCP não recupera um DNS manual anterior.</div>`;
}

function donatePage() {
  return `
    ${heading("APOIO / OPEN SOURCE", "Apoiar / Donate", "Apoie o desenvolvimento do projeto. Escolha um método e copie a chave ou endereço.")}
    <div class="notice info mb-12"><strong>Pix:</strong> QR Pix contém a chave como texto, não é uma cobrança Pix. Os QR de cripto abrem o endereço em uma carteira compatível.</div>
    <div class="grid grid-four donation-grid">
      ${donationMethods.map((method) => `
        <section class="card donation-card">
          <h2>${method.name}</h2>
          <canvas class="donation-qr" data-donation-qr="${method.id}" aria-label="${esc(method.name)} QR Code"></canvas>
          <div class="donation-address-label">${method.label}</div>
          <code class="donation-address">${esc(donationAddresses[method.id])}</code>
          <button class="button primary-cyan" data-donation-copy="${method.id}" type="button">Copiar chave</button>
        </section>
      `).join("")}
    </div>`;
}

async function renderDonationQrs() {
  const canvases = [...pageRoot.querySelectorAll("[data-donation-qr]")];
  await Promise.all(canvases.map(async (canvas) => {
    const method = donationMethods.find((item) => item.id === canvas.dataset.donationQr);
    if (!method) return;
    try {
     await QRCode.toCanvas(canvas, method.qrValue, {
       width: 168,
       margin: 2,
       color: { dark: "#0d111a", light: "#ffffff" },
     });
    } catch (error) {
     canvas.hidden = true;
     showToast(`${uiText("Falha ao gerar QR Code:")} ${String(error)}`, true);
    }
  }));
}

function restorePage() {
  return `
    ${heading("MÓDULOS / LIMPEZA & RESTAURO", "Limpeza & Restauro", "Limpe temporários e execute ferramentas nativas de manutenção do Windows com confirmação.")}
    <div class="grid grid-two">
      <section class="card panel">
        <div class="hero-top"><div><h2>Arquivos temporários &amp; logs</h2><p class="panel-desc">Limpa apenas o conteúdo validado de %TEMP% do usuário e C:\\Windows\\SoftwareDistribution\\Download.</p></div><span class="tag">ESCOPO VALIDADO</span></div>
        <div class="key-value"><span>Tamanho recuperável</span><strong class="accent-cyan">Não estimado</strong></div>
        <button class="button primary-cyan" data-action="clean-temp" type="button">Limpar %TEMP%</button>
        <button class="button primary-cyan mt-12" data-action="clean-cache" type="button">Limpar cache de atualização</button>
      </section>
      <section class="card panel">
        <h2>Restauração &amp; reversão</h2>
        <p class="panel-desc">Crie um ponto do Windows antes de mudanças maiores; reverta os ajustes deste app usando os snapshots locais.</p>
        <div class="form-row">
          <button class="button" data-action="create-restore-point" type="button">Criar ponto</button>
          <button class="button danger" data-action="revert-all" type="button">Reverter tudo</button>
        </div>
        <div class="notice info mt-12">Criar um ponto requer Administrador e a Proteção do Sistema ativa.</div>
      </section>
    </div>
    <section class="card panel mt-12">
      <h2>Reparo da imagem e dos arquivos do sistema</h2>
      <p class="panel-desc">Executa as ferramentas originais do Windows. Requer Administrador e pode levar vários minutos; o resultado completo será exibido abaixo.</p>
      <div class="form-row">
        <button class="button" data-action="repair-dism" type="button">DISM /Online /Cleanup-Image /RestoreHealth</button>
        <button class="button" data-action="repair-sfc" type="button">SFC /scannow</button>
      </div>
      <div id="repair-output" class="result-box">Nenhuma verificação executada.</div>
    </section>`;
}

function renderPage(page) {
  if (!pageNames[page]) return;
  appState.page = page;
  document.getElementById("breadcrumb-current").textContent = pageNames[page];
  navigationRoot.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.page === page));
  const pages = {
    home: homePage,
    settings: settingsPage,
    custom: customPage,
    network: networkPage,
    game: gamesPage,
    restore: restorePage,
    donate: donatePage,
  };
  pageRoot.innerHTML = pages[page]();
  translateTree(pageRoot);
  translateTree(document.getElementById("breadcrumb-current").parentElement);
  pageRoot.scrollTop = 0;
  updateTweakControls();
  if (page === "game") bindGameTabs();
  if (page === "network") loadNetworkAdapters();
  if (page === "custom") restoreChecklist();
  if (page === "donate") renderDonationQrs();
  if (page === "home") {
    applyStatsToPage();
    updateHealthDisplay();
  }
}

function bindGameTabs() {
  const panel = document.getElementById("game-panel");
  const tabs = [...pageRoot.querySelectorAll("[data-game-tab]")];
  const render = (tab) => {
    tabs.forEach((item) => item.classList.toggle("active", item.dataset.gameTab === tab));
    panel.innerHTML = tab === "resolution" ? resolutionPanel() : tab === "sensitivity" ? sensitivityPanel() : crosshairPanel();
    translateTree(panel);
    if (tab === "resolution") {
      loadDisplayResolution();
    } else if (tab === "sensitivity") {
      bindSensitivity();
      refreshMouseAudit();
    }
    if (tab === "crosshair") bindCrosshair();
  };
  tabs.forEach((tab) => tab.addEventListener("click", () => render(tab.dataset.gameTab)));
  render("resolution");
}

async function loadDisplayResolution() {
  const widthInput = document.getElementById("current-width");
  const heightInput = document.getElementById("current-height");
  const detection = document.getElementById("resolution-detection");
  try {
    const display = await invoke("get_display_resolution");
    if (!widthInput?.isConnected || !heightInput?.isConnected || !detection?.isConnected) return;
    if (!widthInput.value) widthInput.value = display.width;
    if (!heightInput.value) heightInput.value = display.height;
    detection.textContent = `${uiText("Tela detectada")}: ${display.width} × ${display.height}. ${uiText("Se o CS2 usa outra resolução, ajuste o campo.")}`;
  } catch (error) {
    if (detection?.isConnected) {
      detection.textContent = uiText("Não foi possível detectar a tela. Digite a resolução usada no CS2.");
      detection.title = String(error);
    }
  }
}

async function loadResolutionEstimate() {
  const widthInput = document.getElementById("current-width");
  const heightInput = document.getElementById("current-height");
  const fpsInput = document.getElementById("average-fps");
  const results = document.getElementById("resolution-results");
  if (!widthInput || !heightInput || !fpsInput || !results) return;

  const currentWidth = Number(widthInput.value);
  const currentHeight = Number(heightInput.value);
  const averageFps = Number(fpsInput.value);
  if (!Number.isInteger(currentWidth) || !Number.isInteger(currentHeight) || !Number.isFinite(averageFps) || averageFps <= 0) {
    showToast(uiText("Informe largura, altura da resolução usada no CS2 e sua média atual de FPS."), true);
    return;
  }

  try {
    const estimate = await invoke("estimate_gaming_resolution", {
      currentWidth,
      currentHeight,
      averageFps,
    });
    if (!results.isConnected) return;
    const pixelChange = Number(estimate.pixelReductionPercent);
    const pixelSummary = pixelChange > 0.1
      ? `${pixelChange.toFixed(0)}% ${uiText("menos pixels que a atual")}`
      : pixelChange < -0.1
        ? `${Math.abs(pixelChange).toFixed(0)}% ${uiText("mais pixels que a atual")}`
        : uiText("mesma quantidade de pixels");
    results.innerHTML = `
      <div class="resolution-outcome">
        <span class="tag recommend">${uiText("RECOMENDADA · 4:3")}</span>
        <strong>${estimate.width} × ${estimate.height}</strong>
        <span>${pixelSummary}</span>
        <span>${uiText("FPS estimado:")} <strong>~${Math.round(estimate.estimatedFps)}</strong></span>
      </div>`;
  } catch (error) {
    if (results.isConnected) results.textContent = String(error);
  }
}

function debounce(fn, delay = 180) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function bindSensitivity() {
  let latestRequest = 0;
  const update = debounce(async () => {
    const dpiInput = document.getElementById("dpi-input");
    const targetOutput = document.getElementById("target-sensitivity");
    if (!dpiInput || !targetOutput) return;

    const requestId = ++latestRequest;
    const dpi = Number(dpiInput.value);
    if (!Number.isInteger(dpi) || dpi <= 0) {
      targetOutput.textContent = "Informe um DPI válido";
      return;
    }
    appState.profile.dpi = dpi;
    try {
      const targetSensitivity = await invoke("sensitivity_for_edpi", { targetEdpi: 800, dpi });
      if (requestId !== latestRequest || !targetOutput.isConnected) return;
      appState.profile.sensitivity = Number(targetSensitivity);
      const cfgDpi = document.getElementById("cfg-dpi");
      const cfgSensitivity = document.getElementById("cfg-sensitivity");
      const cfgEdpi = document.getElementById("cfg-edpi");
      targetOutput.textContent = Number(targetSensitivity).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
      if (cfgDpi) cfgDpi.textContent = String(dpi);
      if (cfgSensitivity) cfgSensitivity.textContent = targetOutput.textContent;
      if (cfgEdpi) cfgEdpi.textContent = "800";
    } catch (error) {
      if (requestId === latestRequest && targetOutput.isConnected) targetOutput.textContent = String(error);
    }
  });
  document.getElementById("dpi-input")?.addEventListener("input", update);
  update();
}

async function refreshMouseAudit() {
  const root = document.getElementById("mouse-audit");
  if (!root) return;
  try {
    const audit = await invoke("audit_mouse");
    root.innerHTML = `
      <div class="key-value"><span>Velocidade (6/11)</span><strong>${esc(audit.sensitivity ?? "ausente")}</strong></div>
      <div class="key-value"><span>Aceleração</span><strong>${audit.speed === "0" && audit.threshold_1 === "0" && audit.threshold_2 === "0" ? "OFF" : "ON / verificar"}</strong></div>
      <div class="key-value"><span>Auditoria 1:1</span><strong class="${audit.is_one_to_one ? "accent-green" : "accent-gold"}">${audit.is_one_to_one ? "OK" : "PENDENTE"}</strong></div>`;
  } catch (error) {
    root.innerHTML = `<div class="notice">${esc(error)}</div>`;
  }
}

function bindCrosshair() {
  const update = debounce(async () => {
    const gammaInput = document.getElementById("gamma-input");
    if (!gammaInput) return;
    const gamma = Number(gammaInput.value);
    const thickness = 2;
    const sniperWidth = 2;
    const outline = false;
    const commented = false;
    try {
      const previewData = await invoke("crosshair_preview", { thickness, sniperWidth, gamma, outline, commented });
      Object.assign(appState.profile, {
        gamma,
        thickness,
        sniperWidth,
        outline,
        commentCrosshair: commented,
      });
      const cfgPreview = await invoke("generate_cfg_preview", { profile: exportProfile() });
      const color = `rgb(${previewData.color.red}, ${previewData.color.green}, ${previewData.color.blue})`;
      const preview = document.getElementById("crosshair-preview");
      if (preview) {
        preview.style.setProperty("--crosshair-color", color);
        preview.style.setProperty("--hair-thickness", `${Math.max(1, thickness)}px`);
      }
      const colorLabel = document.getElementById("crosshair-color-name");
      if (colorLabel) colorLabel.textContent = `${previewData.color.name} · ${previewData.color.red}, ${previewData.color.green}, ${previewData.color.blue}`;
      const result = document.getElementById("crosshair-output");
      if (result) result.textContent = cfgPreview;
    } catch (error) {
      const result = document.getElementById("crosshair-output");
      if (result) result.textContent = String(error);
    }
  });
  document.getElementById("gamma-input")?.addEventListener("input", update);
  document.getElementById("gamma-input")?.addEventListener("change", update);
  update();
}

function formatGb(value) {
  return Number(value || 0).toFixed(1);
}

function setMetric(id, percent, detail, caption) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null;
  const precision = id === "cpu" ? 1 : 0;
  const valueNode = document.getElementById(`${id}-value`);
  const bar = document.getElementById(`${id}-bar`);
  const detailNode = document.getElementById(`${id}-detail`);
  const percentNode = document.getElementById(`${id}-percent`);
  if (!valueNode || !bar || !detailNode || !percentNode) return;
  valueNode.innerHTML = value === null ? "N/D" : `${value.toFixed(precision)}<small> %</small>`;
  bar.style.width = `${value ?? 0}%`;
  detailNode.textContent = detail;
  percentNode.textContent = caption ?? (value === null ? "N/D" : `${value.toFixed(precision)}%`);
}

function setHardware(id, value) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = value || "Não detectado";
  node.title = value || "Não detectado";
}

function applyStatsToPage() {
  const stats = appState.stats;
  if (!stats || appState.page !== "home") return;
  setMetric("cpu", stats.cpuUsagePercent, "Uso atual");
  setMetric("gpu", stats.gpuUsagePercent, stats.gpuUsagePercent == null ? "Uso indisponível" : "Uso atual", stats.gpuUsagePercent == null ? "N/D" : `${stats.gpuUsagePercent.toFixed(0)}%`);
  setMetric("memory", stats.memoryUsagePercent, `${formatGb(stats.memoryUsedGb)} / ${formatGb(stats.memoryTotalGb)} GB`);
  setMetric("storage", stats.storageUsagePercent, `${formatGb(stats.storageUsedGb)} / ${formatGb(stats.storageTotalGb)} GB`);
  setHardware("cpu-model", stats.cpuModel);
  setHardware("gpu-model", stats.gpuModel);
  setHardware("memory-model", stats.memoryModel);
  setHardware("storage-model", stats.storageModel);
  setHardware("windows-model", stats.windowsVersion);
  const hardwareError = document.getElementById("hardware-error");
  if (hardwareError) {
    const diagnostics = [stats.hardwareError].filter(Boolean);
    hardwareError.hidden = diagnostics.length === 0;
    hardwareError.innerHTML = diagnostics.length
      ? `<strong>Alguns dados do computador não puderam ser lidos.</strong><details><summary>Ver detalhes técnicos</summary><p>${esc(diagnostics.join(" | "))}</p></details>`
      : "";
  }
}

function updateHealthDisplay() {
  if (appState.page !== "home") return;
  const scoreNode = document.getElementById("health-score");
  if (!scoreNode) return;
  const checks = appState.health;
  const score = checks?.length ? Math.round(checks.filter((item) => item.passed).length / checks.length * 100) : null;
  scoreNode.textContent = score === null ? "—" : String(score);
  const status = document.getElementById("health-status");
  const fill = document.getElementById("gauge-fill");
  const needle = document.getElementById("gauge-needle");
  if (status) status.textContent = score === null ? (appState.healthError ? "Auditoria indisponível" : "Aguardando auditoria") : score >= 80 ? "Otimizado" : "Pede atenção";
  if (fill) {
    fill.style.strokeDashoffset = score === null ? "220" : String(220 - 220 * score / 100);
    fill.style.stroke = score !== null && score >= 80 ? "var(--green)" : "var(--accent)";
  }
  if (needle) {
    needle.style.transform = `rotate(${score === null ? -90 : -90 + 1.8 * score}deg)`;
    needle.style.opacity = score === null ? "0" : "1";
  }
  const time = document.getElementById("health-time");
  if (time) time.textContent = appState.lastHealth ? `Verificado às ${new Date(appState.lastHealth).toLocaleTimeString("pt-BR")}` : "Sem verificação";
}

async function refreshStats() {
  if (statsInFlight) return;
  statsInFlight = true;
  try {
    appState.stats = await invoke("get_system_stats");
    const accountStatus = document.getElementById("account-status");
    if (accountStatus) accountStatus.textContent = appState.stats.isAdministrator ? "Administrador" : "Usuário padrão";
    const machine = document.getElementById("project-machine");
    if (machine) machine.textContent = appState.stats.computerName || "Não detectado";
    applyStatsToPage();
    updateTweakControls();
    statsErrorShown = false;
  } catch (error) {
    const accountStatus = document.getElementById("account-status");
    if (accountStatus) accountStatus.textContent = "Dados indisponíveis";
    if (!statsErrorShown) {
      showToast(`Não foi possível atualizar os dados do computador: ${error}`, true);
      statsErrorShown = true;
    }
  } finally {
    statsInFlight = false;
  }
}

async function refreshHealth() {
  try {
    appState.health = await invoke("get_health_audit");
    appState.healthError = null;
    appState.lastHealth = Date.now();
  } catch (error) {
    appState.health = null;
    appState.healthError = String(error);
  }
  updateHealthDisplay();
}

function renderPageData() {
  if (appState.page === "home") {
    applyStatsToPage();
    updateHealthDisplay();
  }
}

async function runConfirmedAction(title, message, command, args = {}) {
  const confirmed = await askConfirmation(title, message, "Confirmar e aplicar");
  if (!confirmed) return;
  try {
    const result = await invoke(command, { ...args, confirmed: true });
    showToast(result);
    await loadTweakStates();
    await refreshHealth();
  } catch (error) {
    await loadTweakStates();
    await reportActionError(error);
  }
}

async function applyPendingChanges() {
  const pendingTweaks = [...appState.pendingTweaks.entries()];
  const pendingNetworkChange = appState.pendingNetworkChange;
  if (pendingTweaks.length === 0 && !pendingNetworkChange) return;

  const descriptions = pendingTweaks.map(([id, enabled]) => {
    const state = appState.tweaks.find((item) => item.id === id);
    return `${uiText(enabled ? "Ativar" : "Desativar")}: ${uiText(state?.label ?? id)}`;
  });
  if (pendingNetworkChange) {
    const description = pendingNetworkChange.kind === "dns-server"
      ? `${uiText("Definir DNS")} ${pendingNetworkChange.server} — ${pendingNetworkChange.adapter}`
      : `${uiText("Restaurar DNS automático")} — ${pendingNetworkChange.adapter}`;
    descriptions.push(description);
  }

  const confirmed = await askConfirmation(
    uiText("Aplicar alterações"),
    `${uiText("Você tem certeza que deseja aplicar essas alterações?")}\n\n${descriptions.map((item) => `• ${item}`).join("\n")}`,
    "OK",
  );
  if (!confirmed) return;

  appState.applyingPending = true;
  updateTweakControls();
  try {
    for (const [id, enabled] of pendingTweaks) {
      await invoke("set_tweak_state", { id, enabled, confirmed: true });
      appState.pendingTweaks.delete(id);
      updatePendingControls();
    }

    if (pendingNetworkChange) {
      if (pendingNetworkChange.kind === "dns-server") {
        await invoke("set_dns_server", {
          adapter: pendingNetworkChange.adapter,
          server: pendingNetworkChange.server,
          confirmed: true,
        });
      } else {
        await invoke("set_dns_auto", {
          adapter: pendingNetworkChange.adapter,
          confirmed: true,
        });
      }
      if (appState.pendingNetworkChange === pendingNetworkChange) {
        appState.pendingNetworkChange = null;
      }
    }

    await loadTweakStates();
    await refreshHealth();
    showToast(uiText("Alterações aplicadas com sucesso."));
  } catch (error) {
    await loadTweakStates();
    await reportActionError(error);
  } finally {
    appState.applyingPending = false;
    updateTweakControls();
  }
}

async function handleAction(action, button) {
  if (action === "apply-pending") {
    await applyPendingChanges();
    return;
  }
  if (action === "open-donations" || action === "support-project") {
    renderPage("donate");
    return;
  }
  if (action === "open-github") {
    try {
      await invoke("open_project_repository");
    } catch (error) {
      showToast(String(error), true);
    }
    return;
  }
  if (action === "check-updates") {
    await checkForUpdates(button);
    return;
  }
  if (action === "install-update") {
    await installPendingUpdate(button);
    return;
  }
  if (action === "refresh-audit") {
    await refreshHealth();
    showToast(appState.healthError || "Auditoria atualizada.");
  }
  if (action === "estimate-resolution") await loadResolutionEstimate();
  if (action === "apply-safe-profile" || action === "apply-all") {
    await runConfirmedAction(
      "Aplicar o perfil seguro de jogos?",
      "O perfil ativa os ajustes suportados e grava snapshots locais dos valores anteriores. É necessário executar como Administrador. VBS/HVCI não serão alterados.",
      "apply_all_safe",
    );
  }
  if (action === "revert-all") {
    await runConfirmedAction(
      "Reverter todos os ajustes registrados?",
      "Os valores anteriores guardados nos snapshots locais serão restaurados. A operação não altera tweaks feitos fora deste aplicativo.",
      "revert_all_tweaks",
    );
  }
  if (action === "apply-category") {
    const group = optimizationGroups.find((item) => item.id === button.dataset.category);
    if (!group) return;
    await runConfirmedAction(
      `Aplicar ${group.title}?`,
      `${group.detail} ${group.admin ? "Esta categoria exige Administrador." : "Esta ação não possui função de desfazer."}`,
      "apply_optimization_category",
      { category: group.id },
    );
  }
  if (action === "clean-cache") {
    await runConfirmedAction(
      "Limpar o cache do Windows Update?",
      "Esta operação remove itens somente de C:\\Windows\\SoftwareDistribution\\Download. Arquivos em uso ou sem permissão resultarão em erro. A ação não pode ser desfeita.",
      "clean_update_cache",
    );
  }
  if (action === "clean-temp") {
    await runConfirmedAction(
      "Limpar os temporários do usuário?",
      "Serão removidos os itens dentro de %TEMP%, após validar que a pasta está dentro do perfil do usuário. Arquivos em uso ou sem permissão não serão forçados. A operação não cria backups.",
      "clean_user_temp_files",
    );
  }
  if (action === "repair-dism" || action === "repair-sfc") {
    const tool = action === "repair-dism" ? "dism" : "sfc";
    const title = tool === "dism" ? "Executar DISM /Online /Cleanup-Image /RestoreHealth?" : "Executar SFC /scannow?";
    const message = "A ferramenta nativa do Windows será executada como Administrador. Pode levar vários minutos; mantenha o computador ligado. O resultado será exibido nesta tela.";
    const confirmed = await askConfirmation(title, message, "Executar");
    if (!confirmed) return;
    const result = document.getElementById("repair-output");
    const repairButtons = [...document.querySelectorAll('[data-action="repair-dism"], [data-action="repair-sfc"]')];
    repairButtons.forEach((item) => { item.disabled = true; });
    if (result) result.textContent = `${title.replace("?", "")} em execução…`;
    try {
      const output = await invoke("run_system_repair", { tool, confirmed: true });
      if (result) result.textContent = output;
      showToast(`${tool.toUpperCase()} concluído.`);
    } catch (error) {
      if (result) result.textContent = String(error);
      await reportActionError(error);
    } finally {
      repairButtons.forEach((item) => { item.disabled = false; });
    }
  }
  if (action === "create-restore-point") {
    await runConfirmedAction(
      "Criar ponto de restauração do Windows?",
      "O Windows criará um ponto chamado Melancholy Boost - antes dos ajustes. Requer Administrador e a Proteção do Sistema ativa.",
      "create_system_restore_point",
    );
  }
  if (action === "flush-dns") {
    await runConfirmedAction(
      "Limpar cache DNS?",
      "Será solicitado ao Windows que limpe o cache de resolução DNS local.",
      "flush_dns_cache",
    );
  }
  if (action === "measure-dns") {
    await measureDnsServers();
  }
  if (action === "use-fastest-dns") {
    let candidates = Object.entries(appState.dnsMeasurements);
    if (candidates.length === 0) candidates = (await measureDnsServers()).map(({ server, latency }) => [server, latency]);
    if (candidates.length) {
      const fastest = candidates.sort((left, right) => left[1] - right[1])[0][0];
      await applyDnsServer(fastest);
    }
  }
  if (action === "set-dhcp") {
    const adapter = document.getElementById("network-adapter")?.value;
    if (!adapter) {
      showToast("Selecione um adaptador ativo.", true);
    } else {
      appState.pendingNetworkChange = { kind: "dns-dhcp", adapter };
      updatePendingControls();
      showToast(uiText("Alteração registrada como pendente."));
    }
  }
  if (action === "test-connection") {
    const result = document.getElementById("network-result");
    button.disabled = true;
    if (result) result.textContent = uiText("Executando 10 amostras de latência…");
    try {
      const measurement = await invoke("test_connection");
      if (result) result.textContent =
        `${uiText("Latência TCP média")}: ${measurement.averageMs.toFixed(1)} ms (${measurement.successfulSamples}/${measurement.totalSamples} ${uiText("amostras")})`;
    } catch (error) {
      if (result) result.textContent = String(error);
      showToast(String(error), true);
    } finally {
      button.disabled = false;
    }
  }
  if (action === "fix-mouse") {
    await runConfirmedAction(
      "Corrigir o mouse para 1:1?",
      "Serão gravados MouseSensitivity=10, MouseSpeed=0 e MouseThreshold1/2=0 no Registro do usuário atual.",
      "fix_mouse",
    );
    await refreshMouseAudit();
  }
  if (action === "save-cfg") {
    const profile = exportProfile();
    try {
      const path = await invoke("save_cfg", { profile });
      showToast(`Cfg.cfg salvo em ${path}`);
    } catch (error) {
      showToast(String(error), true);
    }
  }
  if (action === "copy-cfg") {
    const commands = document.getElementById("crosshair-output")?.textContent;
    if (!commands || !navigator.clipboard?.writeText) {
      showToast("A área de transferência não está disponível.", true);
    } else {
      navigator.clipboard.writeText(commands)
        .then(() => showToast("Comandos copiados."))
        .catch((error) => showToast(`Falha ao copiar comandos: ${error}`, true));
    }
  }
}

async function checkForUpdates(button) {
  const banner = document.getElementById("update-banner");
  const message = document.getElementById("update-message");
  button.disabled = true;
  try {
    const update = await check();
    appState.pendingUpdate = update;
    if (!update) {
      banner.hidden = true;
      showToast(uiText("Você já está usando a versão mais recente."));
      return;
    }

    message.textContent = `${uiText("Uma nova versão está disponível:")} ${update.version}`;
    banner.hidden = false;
  } catch (error) {
    showToast(`${uiText("Não foi possível verificar atualizações.")} ${String(error)}`, true);
  } finally {
    button.disabled = false;
  }
}

async function installPendingUpdate(button) {
  const update = appState.pendingUpdate;
  const message = document.getElementById("update-message");
  if (!update) {
    showToast(uiText("Não foi possível verificar atualizações."), true);
    return;
  }

  button.disabled = true;
  message.textContent = uiText("Baixando e instalando atualização…");
  try {
    await update.downloadAndInstall((event) => {
      if (event.event === "Finished") {
        message.textContent = uiText("Instalação concluída. Reiniciando…");
      }
    });
    await relaunch();
  } catch (error) {
    showToast(`${uiText("Falha ao instalar atualização.")} ${String(error)}`, true);
    button.disabled = false;
  }
}

function restoreChecklist() {
  document.querySelectorAll("[data-checklist]").forEach((input) => {
    const key = `melancholy-check-${input.dataset.checklist}`;
    input.checked = localStorage.getItem(key) === "true";
    input.addEventListener("change", () => localStorage.setItem(key, String(input.checked)));
  });
}

document.addEventListener("click", (event) => {
  const donationCopyButton = event.target.closest("[data-donation-copy]");
  if (donationCopyButton) {
    const address = donationAddresses[donationCopyButton.dataset.donationCopy];
    if (!address) return;
    if (!navigator.clipboard?.writeText) {
      showToast(uiText("A área de transferência não está disponível."), true);
    } else {
      navigator.clipboard.writeText(address)
        .then(() => {
          donationCopyButton.textContent = uiText("Copiado!");
          donationCopyButton.classList.add("copied");
          window.setTimeout(() => {
            if (!donationCopyButton.isConnected) return;
            donationCopyButton.textContent = uiText("Copiar chave");
            donationCopyButton.classList.remove("copied");
          }, 1400);
          showToast(uiText("Endereço copiado para a área de transferência."));
        })
        .catch((error) => showToast(`Falha ao copiar: ${error}`, true));
    }
    return;
  }
  const languageButton = event.target.closest("[data-language]");
  if (languageButton) {
    const defaultRegion = appState.language === "en" ? "US" : appState.language === "ru" ? "RU" : appState.language === "zh" ? "CN" : "BR";
    const currentRegion = localStorage.getItem("melancholy-language-region") || defaultRegion;
    if (languageButton.dataset.language !== appState.language || languageButton.dataset.region !== currentRegion) {
      localStorage.setItem("melancholy-language", languageButton.dataset.language);
      localStorage.setItem("melancholy-language-region", languageButton.dataset.region);
      window.location.reload();
    }
    return;
  }
  const themeButton = event.target.closest("[data-theme-choice]");
  if (themeButton) {
    appState.theme = themeButton.dataset.themeChoice;
    localStorage.setItem("melancholy-theme", appState.theme);
    applyPreferences();
    return;
  }
  const button = event.target.closest("[data-action]");
  if (button) handleAction(button.dataset.action, button);
  const windowButton = event.target.closest("[data-window]");
  if (windowButton) {
    const commands = { minimize: "window_minimize", close: "window_close" };
    invoke(commands[windowButton.dataset.window]).catch((error) => showToast(String(error), true));
  }
});

document.querySelector(".titlebar")?.addEventListener("mousedown", (event) => {
  if (event.button !== 0 || event.target.closest(".window-actions")) return;
  invoke("window_start_dragging").catch((error) => showToast(String(error), true));
});

document.addEventListener("change", (event) => {
  const input = event.target.closest("[data-tweak-toggle]");
  if (input) changeTweak(input);
});

document.documentElement.lang = appState.language === "pt-BR" ? "pt-BR" : appState.language;
applyPreferences();
buildNavigation();
renderPage("home");
translateTree(document);
loadTweakStates();
refreshStats();
refreshHealth();
setInterval(refreshStats, 5000);
setInterval(refreshHealth, 30000);
