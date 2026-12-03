import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, deleteUser, signInWithEmailAndPassword, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  getFirestore, collection, addDoc, getDocs, query, where, deleteDoc, doc, updateDoc, getDoc, setDoc, serverTimestamp, arrayUnion, onSnapshot, runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-functions.js";
import { abrirRetrospectivaTeste, sincronizarRetrospectiva } from './retrospectiva.js';

const firebaseConfig = {
  apiKey: "AIzaSyCITjA6Cba4uvfFFa8U7eeZSeq5EaGzZOU",
  authDomain: "avaliacoes-7e83e.firebaseapp.com",
  projectId: "avaliacoes-7e83e",
  storageBucket: "avaliacoes-7e83e.firebasestorage.app",
  messagingSenderId: "135681111399",
  appId: "1:135681111399:web:87f93c9f3ff286864cebc2",
  measurementId: "G-DSFJNLGWQ2"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const firebaseFunctions = getFunctions(app);
const graficoRevealStates = new WeakMap();
let graficoRevealObserver = null;
let heatmapRevealObserver = null;
let leituraRaioXObserver = null;

function renderizarTooltipGraficoExterno({ chart, tooltip }) {
  const container = chart.canvas?.parentElement;
  if (!container) return;
  let tooltipEl = container.querySelector('.grafico-tooltip-flutuante');
  if (!tooltipEl) {
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'grafico-tooltip-flutuante';
    tooltipEl.setAttribute('role', 'tooltip');
    tooltipEl.setAttribute('aria-hidden', 'true');
    container.appendChild(tooltipEl);
  }
  if (!tooltip || tooltip.opacity === 0) {
    tooltipEl.style.opacity = '0';
    tooltipEl.style.visibility = 'hidden';
    tooltipEl.setAttribute('aria-hidden', 'true');
    return;
  }

  tooltipEl.replaceChildren();
  (tooltip.title || []).forEach((texto) => {
    const titulo = document.createElement('strong');
    titulo.textContent = texto;
    tooltipEl.appendChild(titulo);
  });
  (tooltip.body || []).forEach((item, indice) => {
    const linha = document.createElement('div');
    linha.className = 'grafico-tooltip-linha';
    const amostra = document.createElement('i');
    const cor = tooltip.labelColors?.[indice];
    amostra.style.backgroundColor = cor?.backgroundColor || cor?.borderColor || '#c19a5b';
    amostra.style.borderColor = cor?.borderColor || cor?.backgroundColor || '#c19a5b';
    const valor = document.createElement('span');
    valor.textContent = [...(item.before || []), ...(item.lines || []), ...(item.after || [])]
      .filter(Boolean)
      .join(' ');
    linha.append(amostra, valor);
    tooltipEl.appendChild(linha);
  });

  tooltipEl.style.visibility = 'hidden';
  tooltipEl.style.opacity = '0';
  const canvasRect = chart.canvas.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const pontoX = canvasRect.left - containerRect.left + (tooltip.caretX || 0);
  const pontoY = canvasRect.top - containerRect.top + (tooltip.caretY || 0);
  let esquerda = pontoX + 14;
  let topo = pontoY + 14;
  if (esquerda + tooltipEl.offsetWidth > container.clientWidth - 8) {
    esquerda = pontoX - tooltipEl.offsetWidth - 14;
  }
  if (topo + tooltipEl.offsetHeight > container.clientHeight - 8) {
    topo = pontoY - tooltipEl.offsetHeight - 14;
  }
  tooltipEl.style.left = `${Math.max(8, esquerda)}px`;
  tooltipEl.style.top = `${Math.max(8, topo)}px`;
  tooltipEl.style.visibility = 'visible';
  tooltipEl.style.opacity = '1';
  tooltipEl.setAttribute('aria-hidden', 'false');
}

const graficoRevealPlugin = {
  id: 'revealAoRolar',
  beforeInit(chart) {
    const movimentoReduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const estado = {
      chart,
      progresso: movimentoReduzido || !graficoRevealObserver ? 1 : 0,
      concluido: movimentoReduzido || !graficoRevealObserver,
      destruido: false,
      datasetRecortado: false
    };
    graficoRevealStates.set(chart.canvas, estado);
    if (!estado.concluido) graficoRevealObserver.observe(chart.canvas);
  },
  beforeDatasetDraw(chart, args) {
    const estado = graficoRevealStates.get(chart.canvas);
    const area = chart.chartArea;
    if (!estado || estado.concluido || !area) return;

    const largura = area.right - area.left;
    const altura = area.bottom - area.top;
    const progresso = Math.max(0, Math.min(1, estado.progresso));
    const meta = chart.getDatasetMeta(args.index);
    const tipo = meta.type || chart.config.type;
    const indiceEixo = chart.data.datasets[args.index]?.indexAxis || chart.options.indexAxis || 'x';
    const contexto = chart.ctx;
    contexto.save();
    estado.datasetRecortado = true;
    contexto.beginPath();
    if (tipo === 'doughnut' || tipo === 'pie' || tipo === 'polarArea') {
      const centroX = (area.left + area.right) / 2;
      const centroY = (area.top + area.bottom) / 2;
      const raio = Math.hypot(largura, altura);
      contexto.moveTo(centroX, centroY);
      contexto.arc(centroX, centroY, raio, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progresso);
      contexto.closePath();
    } else if (tipo === 'line' || tipo === 'scatter' || indiceEixo === 'y') {
      contexto.rect(area.left, area.top, largura * progresso, altura);
    } else {
      contexto.rect(area.left, area.bottom - altura * progresso, largura, altura * progresso);
    }
    contexto.clip();
  },
  afterDatasetDraw(chart) {
    const estado = graficoRevealStates.get(chart.canvas);
    if (estado?.datasetRecortado) {
      chart.ctx.restore();
      estado.datasetRecortado = false;
    }
  },
  beforeDestroy(chart) {
    const canvas = chart.canvas;
    const estado = canvas && graficoRevealStates.get(canvas);
    if (estado) estado.destruido = true;
    if (canvas) {
      graficoRevealObserver?.unobserve(canvas);
      graficoRevealStates.delete(canvas);
    }
  }
};

if ('IntersectionObserver' in window) {
  graficoRevealObserver = new IntersectionObserver((entradas, observador) => {
    entradas.forEach((entrada) => {
      if (!entrada.isIntersecting) return;
      observador.unobserve(entrada.target);
      const estado = graficoRevealStates.get(entrada.target);
      if (!estado || estado.destruido) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        estado.progresso = 1;
        estado.concluido = true;
        estado.chart.draw();
        return;
      }
      const inicio = performance.now();
      const animar = (agora) => {
        if (estado.destruido || !estado.chart.canvas) return;
        const progressoBruto = Math.min(1, (agora - inicio) / 900);
        estado.progresso = 1 - (1 - progressoBruto) ** 3;
        if (progressoBruto >= 1) estado.concluido = true;
        estado.chart.draw();
        if (!estado.concluido) requestAnimationFrame(animar);
      };
      requestAnimationFrame(animar);
    });
  }, { threshold: 0.16 });
}

if (typeof Chart !== 'undefined') {
  Chart.register(graficoRevealPlugin);
  Chart.defaults.devicePixelRatio = window.devicePixelRatio || 1;
  Chart.defaults.color = '#b7b2a8';
  Chart.defaults.font.family = "'DM Sans', sans-serif";
  Chart.defaults.animation = false;
  Chart.defaults.plugins.tooltip.backgroundColor = 'rgba(17, 16, 15, 0.96)';
  Chart.defaults.plugins.tooltip.borderColor = 'rgba(191, 145, 78, 0.44)';
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.titleColor = '#f1eadc';
  Chart.defaults.plugins.tooltip.bodyColor = '#d1c9ba';
  Chart.defaults.plugins.tooltip.padding = 12;
  Chart.defaults.plugins.tooltip.cornerRadius = 9;
  Chart.defaults.plugins.tooltip.displayColors = true;
  Chart.defaults.plugins.tooltip.boxPadding = 5;
  Chart.defaults.plugins.tooltip.mode = 'nearest';
  Chart.defaults.plugins.tooltip.intersect = true;
  Chart.defaults.plugins.tooltip.enabled = false;
  Chart.defaults.plugins.tooltip.external = renderizarTooltipGraficoExterno;
  Chart.defaults.plugins.legend.labels.color = '#c9c2b5';
  Chart.defaults.plugins.legend.labels.padding = 18;
}

// LISTA DE FRASES PARA A LOCKSCREEN
const FRASES = [
  { quote: "Combata o fogo com fogo, o fim está próximo", autor: "Metallica, 1984 (Fight Fire with Fire)" },
  { quote: "O homem está condenado a ser livre", autor: "Jean-Paul Sartre, 1943 (O Ser e o Nada)" },
  { quote: "Gritem para mim, Brasil!", autor: "Iron Maiden, 1993 (A Real Live One)" },
  { quote: "Aquele que luta com monstros deve acautelar-se para não tornar-se também um monstro", autor: "Friedrich Nietzsche, 1886" },
  { quote: "Há uma senhora que tem certeza de que tudo o que reluz é ouro", autor: "Led Zeppelin, 1971 (Stairway to Heaven)" },
  { quote: "Conhece-te a ti mesmo", autor: "Sócrates, c. 400 a.C." },
  { quote: "Olá, há alguém aí dentro? Apenas acene se puder me ouvir", autor: "Pink Floyd, 1979 (Comfortably Numb)" },
  { quote: "A vida não examinada não vale a pena ser vivida", autor: "Sócrates, 399 a.C." },
  { quote: "Atravesse para o outro lado", autor: "The Doors, 1967 (Break On Through)" },
  { quote: "Penso, logo existo", autor: "René Descartes, 1637" },
  { quote: "Mestre dos fantoches, estou puxando os seus cordões", autor: "Metallica, 1986 (Master of Puppets)" },
  { quote: "O homem é o lobo do homem", autor: "Thomas Hobbes, 1651" },
  { quote: "Corram para as colinas, corram por suas vidas", autor: "Iron Maiden, 1982 (Run to the Hills)" },
  { quote: "Tudo flui, nada permanece", autor: "Heráclito, c. 500 a.C." },
  { quote: "Somos apenas duas almas perdidas nadando num aquário, ano após ano", autor: "Pink Floyd, 1975 (Wish You Were Here)" },
  { quote: "Na vida política, a liberdade é a própria vida", autor: "Hannah Arendt, 1961" },
  { quote: "Existem coisas conhecidas e coisas desconhecidas, e entre elas estão as portas", autor: "Jim Morrison / The Doors" },
  { quote: "Viver sem filosofar é exatamente o mesmo que ter os olhos fechados", autor: "René Descartes, 1644" },
  { quote: "Viver é morrer", autor: "Metallica, 1988 (To Live Is to Die)" },
  { quote: "Deus está morto", autor: "Friedrich Nietzsche, 1882" },
  { quote: "Conforme você amaldiçoa o dedo acusador, ele aponta de volta para você", autor: "Iron Maiden, 1988" },
  { quote: "Onde não há lei, não há liberdade", autor: "John Locke, 1689" },
  { quote: "No fim de tudo, é apenas mais um tijolo na parede", autor: "Pink Floyd, 1979" },
  { quote: "Não se nasce mulher, torna-se mulher", autor: "Simone de Beauvoir, 1949" },
  { quote: "Mantenha seus olhos na estrada, suas mãos no volante", autor: "The Doors, 1970 (Roadhouse Blues)" },
  { quote: "O sofrimento é o próprio elemento da vida", autor: "Arthur Schopenhauer, 1818" },
  { quote: "E ela está comprando uma escadaria para o céu", autor: "Led Zeppelin, 1971" },
  { quote: "A razão é, e deve ser apenas, a escrava das paixões", autor: "David Hume, 1739" },
  { quote: "Triste, mas verdadeiro", autor: "Metallica, 1991 (Sad But True)" },
  { quote: "O inferno são os outros", autor: "Jean-Paul Sartre, 1944" },
  { quote: "A sua hora vai chegar", autor: "Iron Maiden, 2000 (The Wicker Man)" },
  { quote: "A felicidade não é um ideal da razão, mas sim da imaginação", autor: "Immanuel Kant, 1785" },
  { quote: "Sinto uma sensação quando olho para o oeste", autor: "Led Zeppelin, 1971" },
  { quote: "Tudo o que é sólido se desmancha no ar", autor: "Karl Marx e Friedrich Engels, 1848" },
  { quote: "Brilhe, seu diamante louco", autor: "Pink Floyd, 1975" },
  { quote: "O verdadeiro conhecimento é saber a extensão da própria ignorância", autor: "Confúcio, c. 500 a.C." },
  { quote: "Cavaleiros na tempestade, dentro desta casa nós nascemos", autor: "The Doors, 1971" },
  { quote: "A dúvida é o princípio da sabedoria", autor: "Aristóteles, c. 330 a.C." },
  { quote: "Saia luz, entre noite, pegue a minha mão", autor: "Metallica, 1991 (Enter Sandman)" },
  { quote: "Sabemos o que somos, mas não o que podemos ser", autor: "William Shakespeare, 1603" },
  { quote: "Medo do escuro, tenho um medo constante de que algo esteja sempre por perto", autor: "Iron Maiden, 1992" },
  { quote: "Agir de tal modo que a máxima da sua ação se possa tornar numa lei universal", autor: "Immanuel Kant, 1785" },
  { quote: "A música continua a mesma", autor: "Led Zeppelin, 1973" },
  { quote: "Se queres prever o futuro, estuda o passado", autor: "Confúcio, c. 500 a.C." },
  { quote: "Dinheiro, vá embora, consiga um bom emprego com maior salário", autor: "Pink Floyd, 1973" },
  { quote: "O homem nasce livre, e por toda a parte encontra-se a ferros", autor: "Jean-Jacques Rousseau, 1762" },
  { quote: "Este é o fim, linda amiga", autor: "The Doors, 1967 (The End)" },
  { quote: "A sabedoria começa na reflexão", autor: "Sócrates, c. 400 a.C." },
  { quote: "Nada mais importa", autor: "Metallica, 1991 (Nothing Else Matters)" },
  { quote: "A beleza salvará o mundo", autor: "Fiódor Dostoiévski, 1869" }
];

// IMAGENS DA PASTA ASSETS PARA O LOCKSCREEN
const IMAGENS_LOCKSCREEN = [
  'assets/andjustice.jpg',
  'assets/images (2).jfif',
  'assets/yh43bx8tdof21.jpg'
];

// LÓGICA DO RELÓGIO E TELA DE BLOQUEIO
function atualizarRelogioLockscreen() {
  const agora = new Date();
  const horas = String(agora.getHours()).padStart(2, '0');
  const minutos = String(agora.getMinutes()).padStart(2, '0');
  const segundos = String(agora.getSeconds()).padStart(2, '0');

  document.getElementById('lock-hora').innerText = `${horas}:${minutos}:${segundos}`;

  const opcoesData = { weekday: 'long', day: 'numeric', month: 'long' };
  document.getElementById('lock-data').innerText = agora.toLocaleDateString('pt-BR', opcoesData);
}
setInterval(atualizarRelogioLockscreen, 1000);
atualizarRelogioLockscreen();

const EMAIL_ADMIN_PRINCIPAL = 'matheusgustavodasilvapires@gmail.com';
const LIMITE_FIRESTORE_GRATUITO_BYTES = 1024 * 1024 * 1024;
const COLECOES_ARMAZENAMENTO_ADMIN = [
  'albuns',
  'usuarios',
  'viagens',
  'garagem_registros',
  'garagem_viagens',
  'garagem_config',
  'viagem_ativa',
  'quadrinhos',
  'historico_reaudicoes',
  'reaudicoes'
];
const DATA_NASCIMENTO_MATHEUS = new Date(2006, 10, 12, 0, 0, 0, 0);
const canvasChuvaAniversario = document.getElementById('birthday-rain');
const ctxChuvaAniversario = canvasChuvaAniversario.getContext('2d');
let gotasAniversario = [];
let aniversarioAtivo = false;
let backgroundCanvasPronto = false;

function calcularIdadeAtual(dataAtual) {
  let idade = dataAtual.getFullYear() - DATA_NASCIMENTO_MATHEUS.getFullYear();
  const antesDoAniversario =
    dataAtual.getMonth() < DATA_NASCIMENTO_MATHEUS.getMonth() ||
    (dataAtual.getMonth() === DATA_NASCIMENTO_MATHEUS.getMonth() &&
      dataAtual.getDate() < DATA_NASCIMENTO_MATHEUS.getDate());
  if (antesDoAniversario) idade -= 1;
  return idade;
}

function formatarContagemAniversario(milissegundos) {
  const totalSegundos = Math.max(0, Math.floor(milissegundos / 1000));
  const dias = Math.floor(totalSegundos / 86400);
  const horas = Math.floor((totalSegundos % 86400) / 3600);
  const minutos = Math.floor((totalSegundos % 3600) / 60);
  const segundos = totalSegundos % 60;
  return `Faltam ${dias} dias, ${horas} horas, ${minutos} minutos e ${segundos} segundos para o seu aniversário.`;
}

function atualizarWidgetAniversario() {
  const widget = document.getElementById('widget-aniversario');
  if (!widget) return;
  const autorizado = auth.currentUser?.email === EMAIL_ADMIN_PRINCIPAL;
  widget.classList.toggle('escondido', !autorizado);
  if (!autorizado) {
    aniversarioAtivo = false;
    canvasChuvaAniversario.classList.remove('birthday-rain-active');
    ctxChuvaAniversario.clearRect(0, 0, canvasChuvaAniversario.width, canvasChuvaAniversario.height);
    return;
  }

  const agora = new Date();
  const esteAno = agora.getFullYear();
  const aniversarioEsteAno = new Date(esteAno, 10, 12, 0, 0, 0, 0);
  const ehAniversario = agora.getMonth() === 10 && agora.getDate() === 12;
  const proximoAniversario = agora < aniversarioEsteAno
    ? aniversarioEsteAno
    : new Date(esteAno + 1, 10, 12, 0, 0, 0, 0);
  const aniversarioAnterior = agora < aniversarioEsteAno
    ? new Date(esteAno - 1, 10, 12, 0, 0, 0, 0)
    : aniversarioEsteAno;
  const duracaoCiclo = proximoAniversario.getTime() - aniversarioAnterior.getTime();
  const progresso = ehAniversario
    ? 100
    : Math.min(100, Math.max(0, ((agora.getTime() - aniversarioAnterior.getTime()) / duracaoCiclo) * 100));

  document.getElementById('aniversario-idade').textContent = String(calcularIdadeAtual(agora));
  document.getElementById('aniversario-progresso-texto').textContent = `${Math.floor(progresso)}%`;
  document.getElementById('aniversario-progresso-barra').style.width = `${progresso}%`;
  const trilho = document.getElementById('aniversario-progresso-trilho');
  trilho.setAttribute('aria-valuenow', String(Math.floor(progresso)));

  const mensagem = document.getElementById('aniversario-mensagem');
  const chuvaAtivaAnteriormente = aniversarioAtivo;
  aniversarioAtivo = ehAniversario;
  widget.classList.toggle('aniversario-atual', ehAniversario);
  canvasChuvaAniversario.classList.toggle('birthday-rain-active', ehAniversario);

  if (ehAniversario) {
    mensagem.textContent = 'Happy Birthday, Matheus! 🤘 Level Up';
  } else {
    mensagem.textContent = 'O próximo capítulo da sua jornada está chegando.';
  }
  document.getElementById('aniversario-contagem').textContent =
    formatarContagemAniversario(proximoAniversario.getTime() - agora.getTime());

  if (chuvaAtivaAnteriormente !== aniversarioAtivo && backgroundCanvasPronto) {
    criarParticulas();
    gotasAniversario = [];
    criarGotasAniversario();
  }
}

setInterval(atualizarWidgetAniversario, 1000);
atualizarWidgetAniversario();

window.desbloquearTela = function() {
  const lockscreen = document.getElementById('lockscreen');
  const auth = document.getElementById('sec-auth');

  if (auth) {
    auth.classList.remove('escondido');
  }

  document.querySelectorAll('.tela').forEach((tela) => {
    if (tela.id !== 'sec-auth') {
      tela.classList.add('escondido');
    }
  });

  if (lockscreen) {
    lockscreen.classList.remove('escondido');
    lockscreen.classList.add('deslizar-up');
    lockscreen.style.backgroundImage = 'none';
    lockscreen.style.background = 'linear-gradient(180deg, rgba(2, 6, 23, 0.24), rgba(2, 6, 23, 0.5))';
    lockscreen.style.filter = 'blur(12px) brightness(0.7)';
    lockscreen.style.opacity = '0.25';
  }
};

window.bloquearTela = function() {
  sortearFraseELockscreen();
  const lockscreen = document.getElementById('lockscreen');
  const auth = document.getElementById('sec-auth');
  const mainHeader = document.getElementById('main-header');

  if (auth) {
    auth.classList.add('escondido');
  }

  if (mainHeader) {
    mainHeader.classList.add('escondido');
  }

  document.querySelectorAll('.tela').forEach((tela) => {
    if (tela.id !== 'sec-auth' && tela.id !== 'lockscreen') {
      tela.classList.add('escondido');
    }
  });

  if (lockscreen) {
    lockscreen.classList.remove('deslizar-up');
    lockscreen.classList.remove('escondido');
    lockscreen.style.filter = 'blur(0px) brightness(1)';
    lockscreen.style.opacity = '1';
    lockscreen.style.pointerEvents = 'auto';
    lockscreen.style.display = 'flex';
  }
};

function mostrarWallpaperPrincipal() {
  const lockscreen = document.getElementById('lockscreen');
  if (lockscreen) {
    lockscreen.classList.add('deslizar-up');
    lockscreen.style.filter = 'blur(0px) brightness(1)';
    lockscreen.style.opacity = '0';
    lockscreen.style.pointerEvents = 'none';
  }
}

function sortearFraseELockscreen() {
  const f = FRASES[Math.floor(Math.random() * FRASES.length)];
  const lockscreen = document.getElementById('lockscreen');

  if (!lockscreen) return;

  document.getElementById('lock-quote-texto').innerText = `"${f.quote}"`;
  document.getElementById('lock-quote-autor').innerText = `- ${f.autor}`;

  lockscreen.style.backgroundImage = 'none';
  lockscreen.style.background = 'linear-gradient(180deg, rgba(2, 6, 23, 0.24), rgba(2, 6, 23, 0.5))';
  lockscreen.style.filter = 'blur(0px) brightness(1)';
}
sortearFraseELockscreen();
bloquearTela();

const lockscreenEl = document.getElementById('lockscreen');
if (lockscreenEl) {
  lockscreenEl.addEventListener('click', () => {
    window.desbloquearTela();
  });
}

const btnVoltarLock = document.getElementById('btn-voltar-lock');
if (btnVoltarLock) {
  btnVoltarLock.addEventListener('click', () => {
    window.bloquearTela();
  });
}

// CENÁRIO ORIGINAL ANIMADO: MONTANHA, FUMAÇA E ATIVIDADE VULCÂNICA
const canvas = document.getElementById('canvas-bg');
const ctx = canvas.getContext('2d');
let mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
let particulas = [];
const particulasAniversarioPorTamanho = () => window.innerWidth < 680 ? 100 : 210;
let larguraCanvas = window.innerWidth;
let alturaCanvas = window.innerHeight;
const movimentoReduzido = window.matchMedia('(prefers-reduced-motion: reduce)');
let ultimaFrameFundo = 0;
const intervaloFrameFundo = 1000 / 30;
const pontosMontanha = [
  [0, 0.77], [0.09, 0.72], [0.17, 0.75], [0.29, 0.57], [0.37, 0.61],
  [0.49, 0.28], [0.55, 0.4], [0.63, 0.35], [0.73, 0.59], [0.82, 0.63],
  [0.91, 0.57], [1, 0.7], [1, 1], [0, 1]
];

window.addEventListener('mousemove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});

function criarParticulas() {
  const quantidadeBase = window.innerWidth < 680 ? 70 : 150;
  const quantidade = aniversarioAtivo
    ? particulasAniversarioPorTamanho()
    : quantidadeBase;
  particulas = Array.from({ length: quantidade }, () => ({
    x: Math.random() * larguraCanvas,
    y: Math.random() * alturaCanvas,
    raio: Math.random() * 2 + 0.5,
    velocidadeX: (Math.random() - 0.5) * 0.42,
    velocidadeY: Math.random() * 0.42 + 0.12,
    fase: Math.random() * Math.PI * 2,
    intensidade: Math.random() * 0.58 + 0.18
  }));
}

function redimensionarCanvas() {
  const escala = Math.min(window.devicePixelRatio || 1, 2);
  larguraCanvas = window.innerWidth;
  alturaCanvas = window.innerHeight;
  canvas.width = Math.round(larguraCanvas * escala);
  canvas.height = Math.round(alturaCanvas * escala);
  ctx.setTransform(escala, 0, 0, escala, 0, 0);
  canvasChuvaAniversario.width = Math.round(larguraCanvas * escala);
  canvasChuvaAniversario.height = Math.round(alturaCanvas * escala);
  ctxChuvaAniversario.setTransform(escala, 0, 0, escala, 0, 0);
  criarParticulas();
  criarGotasAniversario();
  backgroundCanvasPronto = true;
}
window.addEventListener('resize', redimensionarCanvas);
redimensionarCanvas();

function obterCenaDoDia() {
  const agora = new Date();
  const hora = agora.getHours() + agora.getMinutes() / 60;

  if (hora >= 5 && hora < 12) {
    return { nome: 'manha', vulcanismo: 0, fratura: 0, calor: 0, paleta: ['#14202a', '#26313a', '#c4c9c4'] };
  }
  if (hora >= 12 && hora < 18) {
    const progresso = (hora - 12) / 6;
    return {
      nome: 'tarde',
      vulcanismo: 0.12 + progresso * 0.54,
      fratura: 0.18 + progresso * 0.82,
      calor: 0.18 + progresso * 0.58,
      paleta: ['#211d1a', '#3a3028', '#d2a266']
    };
  }
  if (hora >= 18 && hora < 22) {
    const progresso = (hora - 18) / 4;
    return {
      nome: 'noite',
      vulcanismo: 0.74 + progresso * 0.2,
      fratura: 1,
      calor: 0.86 + progresso * 0.1,
      paleta: ['#100f12', '#27191a', '#df7045']
    };
  }
  return {
    nome: 'madrugada',
    vulcanismo: 1,
    fratura: 1,
    calor: 1,
    paleta: ['#090c12', '#191416', '#d65b38']
  };
}

function criarGotasAniversario() {
  const quantidade = window.innerWidth < 680 ? 10 : 18;
  gotasAniversario = Array.from({ length: quantidade }, () => ({
    x: Math.random() * larguraCanvas,
    y: Math.random() * alturaCanvas,
    velocidade: 0.45 + Math.random() * 0.55,
    oscilacao: Math.random() * Math.PI * 2,
    rotacao: Math.random() * Math.PI,
    tamanho: 6 + Math.random() * 3
  }));
}

function desenharChuvaAniversario(tempo) {
  ctxChuvaAniversario.clearRect(0, 0, larguraCanvas, alturaCanvas);
  if (!aniversarioAtivo) return;

  ctxChuvaAniversario.save();
  gotasAniversario.forEach((gota, indice) => {
    gota.y += gota.velocidade;
    gota.x += Math.sin(tempo * 0.7 + gota.oscilacao) * 0.18;
    gota.rotacao += 0.002;
    if (gota.y > alturaCanvas + 24) {
      gota.y = -24;
      gota.x = Math.random() * larguraCanvas;
    }

    ctxChuvaAniversario.globalAlpha = 0.24 + Math.sin(tempo + indice) * 0.06;
    ctxChuvaAniversario.fillStyle = indice % 3 === 0 ? '#b388ff' : '#d8b4fe';
    ctxChuvaAniversario.save();
    ctxChuvaAniversario.translate(gota.x, gota.y);
    ctxChuvaAniversario.rotate(gota.rotacao);
    ctxChuvaAniversario.beginPath();
    ctxChuvaAniversario.moveTo(0, -gota.tamanho);
    ctxChuvaAniversario.bezierCurveTo(gota.tamanho * 0.8, -gota.tamanho * 0.9, gota.tamanho, -gota.tamanho * 0.25, gota.tamanho * 0.72, gota.tamanho * 0.28);
    ctxChuvaAniversario.quadraticCurveTo(0, gota.tamanho * 1.15, -gota.tamanho * 0.72, gota.tamanho * 0.28);
    ctxChuvaAniversario.bezierCurveTo(-gota.tamanho, -gota.tamanho * 0.25, -gota.tamanho * 0.8, -gota.tamanho * 0.9, 0, -gota.tamanho);
    ctxChuvaAniversario.fill();
    ctxChuvaAniversario.restore();
  });
  ctxChuvaAniversario.restore();
}

function desenharSupernovaAniversario(largura, altura, tempo) {
  if (!aniversarioAtivo) return;

  const centroX = largura * (0.5 + Math.sin(tempo * 0.18) * 0.08);
  const centroY = altura * 0.48;
  const raio = Math.max(largura, altura) * (0.42 + Math.sin(tempo * 1.4) * 0.025);
  const brilho = ctx.createRadialGradient(centroX, centroY, 0, centroX, centroY, raio);
  brilho.addColorStop(0, 'rgba(179, 136, 255, 0.22)');
  brilho.addColorStop(0.35, 'rgba(138, 43, 226, 0.14)');
  brilho.addColorStop(0.72, 'rgba(123, 31, 162, 0.09)');
  brilho.addColorStop(1, 'rgba(123, 31, 162, 0)');
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = brilho;
  ctx.fillRect(0, 0, largura, altura);

  for (let indice = 0; indice < 4; indice += 1) {
    const angulo = tempo * 0.16 + indice * (Math.PI / 2);
    const distancia = Math.min(largura, altura) * (0.2 + (indice % 2) * 0.07);
    const x = centroX + Math.cos(angulo) * distancia;
    const y = centroY + Math.sin(angulo) * distancia * 0.58;
    const pulso = 5 + (Math.sin(tempo * 2 + indice) + 1) * 3;
    ctx.beginPath();
    ctx.fillStyle = indice % 2 === 0 ? 'rgba(179, 136, 255, 0.68)' : 'rgba(138, 43, 226, 0.52)';
    ctx.shadowColor = indice % 2 === 0 ? '#b388ff' : '#8A2BE2';
    ctx.shadowBlur = 18;
    ctx.arc(x, y, pulso, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function desenharMontanha(largura, altura, tempo, cena, parallaxX, parallaxY) {
  const deslocamento = largura * 0.012;
  const baseY = altura * 0.12;
  const montanha = ctx.createLinearGradient(0, altura * 0.22, 0, altura);
  montanha.addColorStop(0, cena.nome === 'manha' ? '#3d4a52' : '#302a27');
  montanha.addColorStop(0.52, cena.nome === 'manha' ? '#252f36' : '#211b19');
  montanha.addColorStop(1, '#111111');

  ctx.save();
  ctx.translate(parallaxX, parallaxY);
  ctx.beginPath();
  pontosMontanha.forEach(([x, y], indice) => {
    const px = x * largura + (x - 0.5) * deslocamento;
    const py = y * altura + baseY;
    if (indice === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = montanha;
  ctx.fill();

  ctx.save();
  ctx.clip();
  const facetas = [
    [[0.08, 0.78], [0.29, 0.57], [0.4, 0.76], [0.34, 1], [0.08, 1]],
    [[0.29, 0.57], [0.49, 0.28], [0.53, 0.63], [0.4, 0.76]],
    [[0.49, 0.28], [0.63, 0.35], [0.73, 0.59], [0.57, 0.74], [0.53, 0.63]],
    [[0.63, 0.35], [0.91, 0.57], [0.82, 0.8], [0.73, 0.59]]
  ];
  facetas.forEach((pontos, indice) => {
    ctx.beginPath();
    pontos.forEach(([x, y], ponto) => {
      const px = x * largura + (x - 0.5) * deslocamento;
      const py = y * altura + baseY;
      if (ponto === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = indice % 2 === 0 ? 'rgba(177, 181, 178, 0.055)' : 'rgba(8, 9, 10, 0.24)';
    ctx.fill();
  });

  ctx.strokeStyle = `rgba(207, 204, 190, ${0.08 + cena.fratura * 0.12})`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(largura * 0.49, altura * 0.31 + baseY);
  ctx.lineTo(largura * 0.44, altura * 0.43 + baseY);
  ctx.lineTo(largura * 0.46, altura * 0.52 + baseY);
  ctx.lineTo(largura * 0.4, altura * 0.63 + baseY);
  ctx.moveTo(largura * 0.63, altura * 0.38 + baseY);
  ctx.lineTo(largura * 0.59, altura * 0.51 + baseY);
  ctx.lineTo(largura * 0.64, altura * 0.59 + baseY);
  ctx.lineTo(largura * 0.61, altura * 0.73 + baseY);
  ctx.moveTo(largura * 0.32, altura * 0.59 + baseY);
  ctx.lineTo(largura * 0.36, altura * 0.69 + baseY);
  ctx.lineTo(largura * 0.31, altura * 0.79 + baseY);
  ctx.stroke();
  ctx.restore();

  if (cena.fratura > 0) {
    const fragmentos = [
      [0.36, 0.63], [0.4, 0.69], [0.43, 0.58], [0.57, 0.51],
      [0.61, 0.58], [0.67, 0.55], [0.72, 0.64], [0.31, 0.68],
      [0.54, 0.65], [0.77, 0.68], [0.46, 0.74], [0.64, 0.73]
    ];
    fragmentos.forEach(([x, y], indice) => {
      const fase = tempo * (0.18 + (indice % 4) * 0.025) + indice * 2.2;
      const desvio = Math.sin(fase) * largura * 0.012 * cena.fratura;
      const queda = ((tempo * 0.012 + indice * 0.09) % 0.045) * altura * cena.fratura;
      const centroX = x * largura + desvio;
      const centroY = y * altura + baseY + queda;
      const tamanho = (2 + (indice % 4)) * (0.65 + cena.fratura * 0.55);
      ctx.save();
      ctx.translate(centroX, centroY);
      ctx.rotate(fase);
      ctx.beginPath();
      ctx.moveTo(-tamanho, -tamanho * 0.6);
      ctx.lineTo(tamanho * 0.8, -tamanho);
      ctx.lineTo(tamanho, tamanho * 0.55);
      ctx.lineTo(-tamanho * 0.35, tamanho);
      ctx.closePath();
      ctx.fillStyle = `rgba(125, 112, 101, ${cena.fratura * 0.48})`;
      ctx.fill();
      ctx.restore();
    });
  }

  const intensidadeLava = cena.vulcanismo;
  if (intensidadeLava > 0) {
    const rotasLava = [
      [[0.49, 0.31], [0.46, 0.43], [0.48, 0.51], [0.43, 0.63], [0.45, 0.77], [0.4, 0.94]],
      [[0.51, 0.32], [0.55, 0.44], [0.53, 0.53], [0.59, 0.65], [0.57, 0.76], [0.64, 0.95]],
      [[0.51, 0.33], [0.5, 0.47], [0.46, 0.56], [0.48, 0.69], [0.45, 0.82], [0.48, 0.96]],
      [[0.52, 0.34], [0.59, 0.46], [0.62, 0.56], [0.68, 0.67], [0.7, 0.83]]
    ];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, altura * 0.26 + baseY, largura, altura);
    ctx.clip();
    rotasLava.forEach((rota, indice) => {
      const pulso = 0.74 + Math.sin(tempo * 1.8 + indice * 1.7) * 0.18;
      ctx.beginPath();
      rota.forEach(([x, y], ponto) => {
        const px = x * largura + (x - 0.5) * deslocamento;
        const py = y * altura + baseY;
        if (ponto === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.globalAlpha = intensidadeLava * pulso;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = '#f05a2a';
      ctx.shadowBlur = 24 * intensidadeLava;
      ctx.strokeStyle = '#e84926';
      ctx.lineWidth = 8 * intensidadeLava + 1;
      ctx.stroke();
      ctx.shadowBlur = 5 * intensidadeLava;
      ctx.strokeStyle = '#ffc66f';
      ctx.lineWidth = 2.2 * intensidadeLava;
      ctx.stroke();
      ctx.setLineDash([6, 18]);
      ctx.lineDashOffset = -tempo * (18 + indice * 7);
      ctx.strokeStyle = '#ffe4a0';
      ctx.lineWidth = 2.4 * intensidadeLava;
      ctx.stroke();
      ctx.setLineDash([]);
    });
    ctx.restore();
  }

  const centroCrateraX = largura * 0.5 + parallaxX;
  const centroCrateraY = altura * 0.31 + baseY + parallaxY;
  const larguraCratera = largura * (0.06 + intensidadeLava * 0.025);
  const alturaCratera = altura * 0.018;
  const brilhoCratera = ctx.createRadialGradient(centroCrateraX, centroCrateraY, 1, centroCrateraX, centroCrateraY, larguraCratera * 1.8);
  brilhoCratera.addColorStop(0, `rgba(255, 139, 57, ${0.16 + intensidadeLava * 0.52})`);
  brilhoCratera.addColorStop(1, 'rgba(255, 82, 35, 0)');
  ctx.fillStyle = brilhoCratera;
  ctx.fillRect(centroCrateraX - larguraCratera * 2, centroCrateraY - larguraCratera * 2, larguraCratera * 4, larguraCratera * 4);
  ctx.beginPath();
  ctx.ellipse(centroCrateraX, centroCrateraY, larguraCratera, alturaCratera, 0, 0, Math.PI * 2);
  ctx.fillStyle = cena.nome === 'manha' ? 'rgba(8, 11, 13, 0.72)' : '#0a0808';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(centroCrateraX, centroCrateraY + alturaCratera * 0.18, larguraCratera * 0.65, alturaCratera * 0.42, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 102, 43, ${intensidadeLava * (0.38 + Math.sin(tempo * 2) * 0.12)})`;
  ctx.fill();
  ctx.restore();
}

function desenharFumaca(largura, altura, tempo, intensidade) {
  if (intensidade <= 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  for (let indice = 0; indice < 7; indice++) {
    const fase = tempo * (0.34 + indice * 0.015) + indice * 1.45;
    const x = largura * (0.49 + Math.sin(fase) * (0.018 + indice * 0.002));
    const y = altura * (0.29 - ((tempo * 0.022 + indice * 0.13) % 0.46));
    const larguraFumaca = largura * (0.035 + indice * 0.005);
    ctx.beginPath();
    ctx.moveTo(x, altura * 0.32);
    ctx.bezierCurveTo(
      x - larguraFumaca * 0.8, y + altura * 0.13,
      x + larguraFumaca * 0.8, y + altura * 0.08,
      x + Math.sin(fase + 1) * larguraFumaca, y
    );
    ctx.strokeStyle = `rgba(125, 119, 111, ${intensidade * (0.028 + (indice % 3) * 0.012)})`;
    ctx.lineWidth = 8 + indice * 3;
    ctx.shadowColor = 'rgba(130, 113, 96, 0.12)';
    ctx.shadowBlur = 20;
    ctx.stroke();
  }
  ctx.restore();
}

function animarFundo(timestamp = performance.now()) {
  if (movimentoReduzido.matches || document.hidden) return;
  if (timestamp - ultimaFrameFundo < intervaloFrameFundo) {
    requestAnimationFrame(animarFundo);
    return;
  }
  ultimaFrameFundo = timestamp;

  const cenaBase = obterCenaDoDia();
  const cena = aniversarioAtivo
    ? {
      ...cenaBase,
      vulcanismo: 1,
      fratura: 1,
      calor: 1,
      paleta: ['#170f1c', '#39202e', '#e3b454']
    }
    : cenaBase;
  const larg = larguraCanvas;
  const alt = alturaCanvas;
  const tempo = performance.now() * 0.001;
  const paleta = cena.paleta;
  const focoX = larg * (0.5 + (mouse.x / Math.max(larg, 1) - 0.5) * 0.06);
  const focoY = alt * (0.42 + (mouse.y / Math.max(alt, 1) - 0.5) * 0.04);

  ctx.clearRect(0, 0, larg, alt);
  const ceu = ctx.createLinearGradient(0, 0, 0, alt);
  ceu.addColorStop(0, paleta[0]);
  ceu.addColorStop(0.55, paleta[1]);
  ceu.addColorStop(1, '#10100f');
  ctx.fillStyle = ceu;
  ctx.fillRect(0, 0, larg, alt);

  const luz = ctx.createRadialGradient(focoX, focoY, 0, focoX, focoY, Math.max(larg, alt) * 0.75);
  luz.addColorStop(0, cena.nome === 'manha' ? 'rgba(142, 165, 177, 0.2)' : `rgba(214, 87, 47, ${0.04 + cena.calor * 0.15})`);
  luz.addColorStop(1, 'rgba(7, 8, 10, 0)');
  ctx.fillStyle = luz;
  ctx.fillRect(0, 0, larg, alt);
  desenharSupernovaAniversario(larg, alt, tempo);

  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = paleta[2];
  for (let indice = 0; indice < 38; indice++) {
    const x = ((indice * 197 + tempo * (2 + (indice % 4))) % (larg + 20)) - 10;
    const y = (indice * 83) % Math.max(alt * 0.72, 1);
    ctx.fillRect(x, y, (indice % 3) + 1, (indice % 3) + 1);
  }
  ctx.restore();

  const parallaxX = (mouse.x / Math.max(larg, 1) - 0.5) * 14;
  const parallaxY = (mouse.y / Math.max(alt, 1) - 0.5) * 8;
  desenharMontanha(larg, alt, tempo, cena, parallaxX, parallaxY);
  desenharFumaca(larg, alt, tempo, Math.max(cena.fratura * 0.35, cena.vulcanismo));

  particulas.forEach((particula) => {
    const brasa = aniversarioAtivo
      ? particula.y > alt * 0.14
      : cena.vulcanismo > 0.12 && particula.y > alt * 0.24;
    particula.x += particula.velocidadeX + Math.sin(tempo + particula.fase) * 0.12;
    particula.y += brasa ? -particula.velocidadeY * (0.8 + cena.vulcanismo) : particula.velocidadeY * 0.16;
    if (particula.x < -5) particula.x = larg + 5;
    if (particula.x > larg + 5) particula.x = -5;
    if (particula.y < -8) {
      particula.y = alt + Math.random() * alt * 0.2;
      particula.x = larg * (0.35 + Math.random() * 0.3);
    }
    if (!brasa && particula.y > alt + 8) particula.y = -5;

    const parallaxParticulaX = (mouse.x / Math.max(larg, 1) - 0.5) * 12;
    const parallaxParticulaY = (mouse.y / Math.max(alt, 1) - 0.5) * 8;
    const brilho = aniversarioAtivo
      ? Math.min(0.9, particula.intensidade * (brasa ? 1.35 : 0.9))
      : particula.intensidade * (brasa ? cena.vulcanismo : 0.42);
    ctx.beginPath();
    ctx.fillStyle = aniversarioAtivo
      ? (particula.fase % 2 < 1
        ? `rgba(255, ${Math.floor(184 + particula.intensidade * 65)}, 100, ${brilho})`
        : `rgba(204, 139, 231, ${brilho * 0.85})`)
      : brasa
        ? `rgba(255, ${Math.floor(116 + particula.intensidade * 80)}, 61, ${brilho})`
        : `rgba(194, 193, 184, ${brilho})`;
    ctx.shadowColor = aniversarioAtivo
      ? (particula.fase % 2 < 1 ? '#ffc45b' : '#c16de0')
      : brasa ? '#ff673b' : 'transparent';
    ctx.shadowBlur = aniversarioAtivo ? particula.raio * 8 : brasa ? particula.raio * 5 : 0;
    ctx.arc(particula.x + parallaxParticulaX, particula.y + parallaxParticulaY, particula.raio * (brasa ? 1.3 : 1), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.shadowBlur = 0;
  desenharChuvaAniversario(tempo);
  ctx.fillStyle = 'rgba(8, 9, 10, 0.24)';
  ctx.fillRect(0, alt * 0.82, larg, alt * 0.18);

  requestAnimationFrame(animarFundo);
}
requestAnimationFrame(animarFundo);
movimentoReduzido.addEventListener?.('change', () => {
  if (!movimentoReduzido.matches && !document.hidden) {
    ultimaFrameFundo = 0;
    requestAnimationFrame(animarFundo);
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !movimentoReduzido.matches) {
    ultimaFrameFundo = 0;
    requestAnimationFrame(animarFundo);
  }
});

// REGRAS DO SISTEMA DE ÁLBUNS E FIREBASE
const PESO_NOTAS = {
  "Foda": 10, "Otimaa": 9, "Otima": 8, "Boa": 7, "+-": 6, "Desgracera": 5, "Pessima": 2, "Funk": -1
};

const NASCIMENTO = new Date(2006, 10, 12);
function calcularIdade(dataBase = new Date()) {
  let idade = dataBase.getFullYear() - NASCIMENTO.getFullYear();
  const m = dataBase.getMonth() - NASCIMENTO.getMonth();
  if (m < 0 || (m === 0 && dataBase.getDate() < NASCIMENTO.getDate())) idade--;
  return idade;
}

let usuarioAtual = null;
let perfilUsuarioAtual = null;
let adminChart = null;
let leituraStatusChart = null;
let leituraEditoraChart = null;
let leituraPersonagensChart = null;
let leituraTopPersonagensChart = null;
let quadrinhosUnsubscribe = null;
let quadrinhosLista = [];
let quadrinhosPagina = 1;
let leituraTabAtiva = 'estante';
let quadrinhosBuscaTimer = null;
let quadrinhosBuscaController = null;
let quadrinhosResultadosBusca = new Map();
let leituraRitmoDiario = 0;
const OBRAS_POR_PAGINA = 12;
let imagemBase64Temp = "";
let todosOsAlbuns = [];
let albunsFiltrados = [];
let historicoFavoritosBandas = [];
let bandasDadosAtuais = new Map();
let musicasRapidasBandaAtual = [];
let paginaAtual = 1;
let top5ListaCompleta = [];
let top5Unsubscribe = null;
let viagensUnsubscribe = null;
let tarefasListaAtual = [];
let chaveDiaTarefasRenderizadas = '';
let observacoesUnsubscribe = null;
let reaudicoesUnsubscribe = null;
let reaudicoesLista = [];
let reaudicoesLegadas = [];
let reaudicaoAlbunsBase = [];
let reaudicaoCatalogo = [];
let reaudicaoModoAtivo = false;
let reaudicaoAlbumOriginal = null;
let reaudicaoEditandoId = null;
let reaudicaoEvolucaoChart = null;
let reaudicaoComparacaoChart = null;
let graficoEvolucaoBandas = null;
let graficoNotaAno = null;
let graficoTendenciaTemporal = null;
let graficoPosicaoFaixas = null;
let graficoDecadas = null;
let buscaMetadadosItunesController = null;
let consultaDuracaoItunesController = null;
let buscaMetadadosItunesTimer = null;
let resultadosMetadadosItunes = [];
let registrosEstatisticas = [];
let albunsEvolucaoDisponiveis = [];
let bandaEvolucaoSelecionada = null;
let paginaRankingAtual = 1;
let paginaTimelineAtual = 1;
const ALBUNS_POR_PAGINA_RANKING = 5;
const ALBUNS_POR_PAGINA_TIMELINE = 15;
let timerAudicaoSegundos = 0;
let timerAudicaoIntervalo = null;
let timerAudicaoId = null;
let timerAudicaoBaseSegundos = 0;
let timerAudicaoIniciadoEm = null;
const ITENS_POR_PAGINA = 12;
const ADMIN_EMAILS = [EMAIL_ADMIN_PRINCIPAL];
const PERFIL_USERS_COLLECTION = 'usuarios';

function normalizarEmail(email = '') {
  return (email || '').trim().toLowerCase();
}

function normalizarTexto(texto = '') {
  return String(texto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function criarChaveAlbum(banda, album) {
  return `${normalizarTexto(banda)}_${normalizarTexto(album)}`;
}

function calcularCorPorNota(nota, menorNota = 0, maiorNota = 10) {
  const valor = Number.parseFloat(nota);
  if (!Number.isFinite(valor)) return '#7f8c8d';
  const inicio = { r: 0xe7, g: 0x4c, b: 0x3c };
  const fim = { r: 0xff, g: 0xd7, b: 0x00 };
  const intervalo = Number(maiorNota) - Number(menorNota);
  const fator = intervalo > 0 ? Math.max(0, Math.min(1, (valor - Number(menorNota)) / intervalo)) : 1;
  const canal = (chave) => Math.round(inicio[chave] + (fim[chave] - inicio[chave]) * fator).toString(16).padStart(2, '0');
  return `#${canal('r')}${canal('g')}${canal('b')}`;
}

function usuarioEhAdmin(user = null, perfil = null) {
  const emailUsuario = normalizarEmail(user?.email || perfil?.email || '');
  const papel = (perfil?.role || '').toLowerCase();
  return papel === 'admin' || ADMIN_EMAILS.includes(emailUsuario);
}

async function garantirPerfilUsuario(user) {
  if (!user) {
    perfilUsuarioAtual = null;
    return null;
  }

  const perfilRef = doc(db, PERFIL_USERS_COLLECTION, user.uid);
  const perfilSnap = await getDoc(perfilRef);

  if (!perfilSnap.exists()) {
    perfilUsuarioAtual = null;
    return null;
  }

  const perfilExistente = { id: perfilSnap.id, ...perfilSnap.data() };
  if (!normalizarEmail(perfilExistente.email) ||
    normalizarEmail(perfilExistente.email) !== normalizarEmail(user.email || '')) {
    perfilUsuarioAtual = null;
    return null;
  }
  const deveSerAdmin = usuarioEhAdmin(user, perfilExistente);

  if (deveSerAdmin && String(perfilExistente.role || '').toLowerCase() !== 'admin') {
    await updateDoc(perfilRef, {
      role: 'admin',
      email: user.email || perfilExistente.email || '',
      atualizadoEm: serverTimestamp()
    });
  }

  perfilUsuarioAtual = { ...perfilExistente, role: deveSerAdmin ? 'admin' : (perfilExistente.role || 'user') };
  return perfilUsuarioAtual;
}

async function carregarEstatisticasAdmin() {
  if (!usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador obrigatório.', 'erro');
    return;
  }

  const usoBancoEl = document.getElementById('admin-uso-banco');
  const percentualEl = document.getElementById('admin-uso-banco-percentual');
  const livreEl = document.getElementById('admin-uso-banco-livre');
  const barraEl = document.getElementById('admin-uso-banco-barra');
  const trilhoEl = document.getElementById('admin-uso-banco-trilho');
  if (usoBancoEl) usoBancoEl.textContent = 'Calculando…';
  if (percentualEl) percentualEl.textContent = 'Calculando percentual…';
  if (livreEl) livreEl.textContent = 'Calculando espaço livre…';

  try {
    const snapshotsColecoes = await Promise.all(
      COLECOES_ARMAZENAMENTO_ADMIN.map(async (nomeColecao) => [
        nomeColecao,
        await getDocs(collection(db, nomeColecao))
      ])
    );
    const snapshotsPorColecao = new Map(snapshotsColecoes);
    const usuariosSnap = snapshotsPorColecao.get(PERFIL_USERS_COLLECTION);
    const albunsSnap = snapshotsPorColecao.get('albuns');
    const viagensSnap = snapshotsPorColecao.get('viagens');
    const codificadorUtf8 = new TextEncoder();
    const bytesArmazenados = snapshotsColecoes.reduce((total, [, snapshot]) => {
      return total + snapshot.docs.reduce((subtotal, documento) => {
        const jsonDocumento = JSON.stringify(documento.data());
        if (typeof jsonDocumento !== 'string') {
          throw new TypeError(`Não foi possível serializar o documento ${documento.id}.`);
        }
        return subtotal + codificadorUtf8.encode(jsonDocumento).length;
      }, 0);
    }, 0);
    const megabytesArmazenados = bytesArmazenados / (1024 * 1024);
    const megabytesLimite = LIMITE_FIRESTORE_GRATUITO_BYTES / (1024 * 1024);
    const percentualArmazenamento = (bytesArmazenados / LIMITE_FIRESTORE_GRATUITO_BYTES) * 100;
    const megabytesLivres = Math.max(0, megabytesLimite - megabytesArmazenados);
    const formatarMB = (valor) => new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 2,
      useGrouping: false
    }).format(valor);
    const percentualVisivel = new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 3
    }).format(percentualArmazenamento);
    if (usoBancoEl) usoBancoEl.textContent = `${formatarMB(megabytesArmazenados)} MB / ${megabytesLimite} MB`;
    if (percentualEl) percentualEl.textContent = `${percentualVisivel}% utilizado`;
    if (livreEl) livreEl.textContent = `${formatarMB(megabytesLivres)} MB livres`;
    if (barraEl) barraEl.style.width = `${Math.min(100, Math.max(0, percentualArmazenamento))}%`;
    if (trilhoEl) trilhoEl.setAttribute('aria-valuenow', String(Math.min(100, Math.max(0, percentualArmazenamento)).toFixed(2)));

    const emailsUnicos = new Set(usuariosSnap.docs
      .map((documento) => normalizarEmail(documento.data().email))
      .filter(Boolean));
    const totalAlbuns = albunsSnap.size;
    const totalTop5 = viagensSnap.docs
      .filter((documento) => documento.data().categoria === 'top5')
      .length;
    const notas = albunsSnap.docs
      .map((documento) => Number(documento.data().media ?? documento.data().nota))
      .filter((nota) => Number.isFinite(nota) && nota >= 0 && nota <= 10);
    const mediaNotas = notas.length
      ? (notas.reduce((soma, nota) => soma + nota, 0) / notas.length).toFixed(2)
      : '-';
    const distribuicaoNotas = Array.from({ length: 11 }, () => 0);
    notas.forEach((nota) => {
      distribuicaoNotas[Math.max(0, Math.min(10, Math.round(nota)))] += 1;
    });

    const totalUsuariosEl = document.getElementById('admin-total-usuarios');
    const totalAlbunsEl = document.getElementById('admin-total-albuns');
    const totalTop5El = document.getElementById('admin-total-top5');
    const mediaNotasEl = document.getElementById('admin-media-notas');

    if (totalUsuariosEl) totalUsuariosEl.textContent = String(emailsUnicos.size);
    if (totalAlbunsEl) totalAlbunsEl.textContent = totalAlbuns;
    if (totalTop5El) totalTop5El.textContent = totalTop5;
    if (mediaNotasEl) mediaNotasEl.textContent = mediaNotas;

    const canvasAdmin = document.getElementById('graficoAdminNotas');
    if (canvasAdmin && typeof Chart !== 'undefined') {
      if (adminChart) adminChart.destroy();
      adminChart = new Chart(canvasAdmin.getContext('2d'), {
        type: 'bar',
        data: {
          labels: Array.from({ length: 11 }, (_, nota) => String(nota)),
          datasets: [{
            label: 'Álbuns',
            data: distribuicaoNotas,
            backgroundColor: Array.from({ length: 11 }, (_, nota) =>
              `rgba(138, 43, 226, ${0.28 + (nota / 10) * 0.62})`
            ),
            borderColor: '#8A2BE2',
            borderWidth: 1,
            borderRadius: 7
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title: (items) => `Nota ${items[0]?.label ?? '-'}`,
                label: (item) => `${item.parsed.y} álbum(ns)`
              }
            }
          },
          scales: {
            x: {
              title: { display: true, text: 'Nota (arredondada)', color: '#c9c2b5' },
              ticks: { color: '#b7b2a8' },
              grid: { display: false }
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: 'Quantidade de álbuns', color: '#c9c2b5' },
              ticks: { color: '#b7b2a8', precision: 0 },
              grid: { color: 'rgba(179, 136, 255, 0.12)' }
            }
          }
        }
      });
    }
  } catch (error) {
    console.error('Erro ao carregar estatísticas do admin:', error);
    if (usoBancoEl) usoBancoEl.textContent = 'Indisponível';
    if (percentualEl) percentualEl.textContent = 'Não foi possível calcular';
    if (livreEl) livreEl.textContent = 'Verifique o acesso ao Firestore';
    if (barraEl) barraEl.style.width = '0%';
    if (trilhoEl) trilhoEl.setAttribute('aria-valuenow', '0');
    mostrarToast('Não foi possível carregar as estatísticas de admin.', 'erro');
  }
}

async function carregarUsuariosAdmin() {
  if (!usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador obrigatório.', 'erro');
    return;
  }

  try {
    const usuariosSnap = await getDocs(query(collection(db, PERFIL_USERS_COLLECTION)));
    const usuarios = usuariosSnap.docs
      .map((docUsuario) => ({ id: docUsuario.id, ...docUsuario.data() }))
      .sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')));

    const tbody = document.getElementById('admin-usuarios-body');
    if (!tbody) return;

    tbody.replaceChildren();
    if (!usuarios.length) {
      const linha = document.createElement('tr');
      const celula = document.createElement('td');
      celula.colSpan = 5;
      celula.textContent = 'Nenhum usuário cadastrado.';
      linha.appendChild(celula);
      tbody.appendChild(linha);
      return;
    }

    usuarios.forEach((usuario) => {
      const linha = document.createElement('tr');
      const papel = String(usuario.role || 'user').toLowerCase() === 'admin' ? 'admin' : 'user';
      const ehMesmoUsuario = usuarioAtual?.uid === (usuario.uid || usuario.id);
      const ehAdminPrincipal = normalizarEmail(usuario.email) === EMAIL_ADMIN_PRINCIPAL;
      const valoresCelulas = [
        usuario.email || 'Sem e-mail',
        formatarDataHora(usuario.createdAt || usuario.criadoEm),
        formatarDataHora(usuario.updatedAt || usuario.atualizadoEm || usuario.createdAt || usuario.criadoEm)
      ];

      const celulaEmail = document.createElement('td');
      celulaEmail.textContent = valoresCelulas[0];
      linha.appendChild(celulaEmail);

      const celulaPapel = document.createElement('td');
      const etiquetaPapel = document.createElement('span');
      etiquetaPapel.className = `admin-role-tag ${papel === 'admin' ? 'admin' : ''}`;
      etiquetaPapel.textContent = papel === 'admin' ? 'Administrador' : 'Usuário';
      celulaPapel.appendChild(etiquetaPapel);
      linha.appendChild(celulaPapel);

      valoresCelulas.slice(1).forEach((valor) => {
        const celula = document.createElement('td');
        celula.textContent = valor;
        linha.appendChild(celula);
      });

      const celulaAcoes = document.createElement('td');
      const botaoEditar = document.createElement('button');
      botaoEditar.type = 'button';
      botaoEditar.className = 'btn-alerta admin-acao';
      botaoEditar.textContent = 'Editar';
      botaoEditar.dataset.adminEditar = usuario.id;
      celulaAcoes.appendChild(botaoEditar);

      const botaoExcluir = document.createElement('button');
      botaoExcluir.type = 'button';
      botaoExcluir.className = 'btn-perigo admin-acao';
      botaoExcluir.textContent = 'Excluir';
      botaoExcluir.dataset.adminExcluir = usuario.id;
      botaoExcluir.disabled = ehMesmoUsuario || ehAdminPrincipal;
      if (ehAdminPrincipal) botaoExcluir.title = 'A conta principal não pode ser excluída.';
      else if (ehMesmoUsuario) botaoExcluir.title = 'Não é possível excluir a própria conta.';
      celulaAcoes.appendChild(botaoExcluir);
      linha.appendChild(celulaAcoes);
      tbody.appendChild(linha);
    });
  } catch (error) {
    console.error('Erro ao carregar usuários do admin:', error);
    mostrarToast('Não foi possível carregar a lista de usuários.', 'erro');
  }
}

async function renderAdminDashboard() {
  if (!usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador negado.', 'erro');
    navegarPara('sec-dashboard');
    return;
  }

  await carregarEstatisticasAdmin();
  await carregarUsuariosAdmin();
}

function aplicarAcessoAdmin() {
  const adminButtons = document.querySelectorAll('.admin-only');
  const permitido = usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual);

  adminButtons.forEach((botao) => {
    botao.classList.toggle('escondido', !permitido);
  });
}

function mensagemErroUsuarioAdmin(error) {
  switch (error?.code) {
    case 'functions/already-exists':
    case 'auth/email-already-in-use':
    case 'auth/email-already-exists':
      return 'Este e-mail já está cadastrado.';
    case 'functions/invalid-argument':
    case 'auth/invalid-email':
    case 'auth/weak-password':
      return error.message || 'Informe um e-mail válido e uma senha com pelo menos 6 caracteres.';
    case 'permission-denied':
      return 'Sua conta não tem permissão para alterar os usuários.';
    case 'unavailable':
    case 'network-request-failed':
      return 'Falha de conexão. Verifique a internet e tente novamente.';
    case 'functions/permission-denied':
      return 'Acesso de administrador obrigatório.';
    case 'functions/unauthenticated':
      return 'Sua sessão expirou. Entre novamente para continuar.';
    case 'functions/failed-precondition':
      return error.message || 'Esta alteração não pode ser aplicada à conta protegida.';
    case 'functions/not-found':
      return 'Usuário não encontrado.';
    case 'functions/internal':
    case 'functions/unavailable':
      return 'Não foi possível concluir a operação agora. Tente novamente.';
    case 'functions/resource-exhausted':
    case 'auth/too-many-requests':
      return 'Muitas tentativas. Aguarde um momento e tente novamente.';
    case 'auth/operation-not-allowed':
      return 'A criação de contas por e-mail está desativada no Firebase.';
    case 'auth/internal-error':
      return 'O Firebase não conseguiu concluir a criação da conta. Tente novamente.';
    default:
      return error?.message || 'Não foi possível concluir a operação do usuário.';
  }
}

function limparFormularioUsuarioAdmin() {
  const form = document.getElementById('form-admin-usuario');
  const inputId = document.getElementById('admin-user-id');
  const inputEmail = document.getElementById('admin-user-email');
  const inputSenha = document.getElementById('admin-user-senha');
  const inputRole = document.getElementById('admin-user-role');
  if (form) form.reset();
  if (inputId) inputId.value = '';
  if (inputEmail) inputEmail.readOnly = false;
  if (inputRole) inputRole.disabled = false;
  if (inputSenha) {
    inputSenha.required = false;
    inputSenha.placeholder = 'Obrigatória para nova conta; deixe vazia ao editar';
  }
  const titulo = document.getElementById('admin-user-form-title');
  if (titulo) titulo.textContent = 'Cadastrar usuário';
  const botaoSalvar = form?.querySelector('button[type="submit"]');
  if (botaoSalvar) botaoSalvar.textContent = 'Salvar usuário';
}

async function editarUsuarioAdmin(idUsuario) {
  if (!usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador obrigatório.', 'erro');
    return;
  }

  try {
    const perfilDoc = await getDoc(doc(db, PERFIL_USERS_COLLECTION, idUsuario));
    if (!perfilDoc.exists()) {
      mostrarToast('Usuário não encontrado.', 'erro');
      return;
    }

    const usuario = { id: perfilDoc.id, ...perfilDoc.data() };
    const ehAdminPrincipal = normalizarEmail(usuario.email) === EMAIL_ADMIN_PRINCIPAL;
    const inputId = document.getElementById('admin-user-id');
    const inputEmail = document.getElementById('admin-user-email');
    const inputSenha = document.getElementById('admin-user-senha');
    const inputRole = document.getElementById('admin-user-role');

    if (inputId) inputId.value = usuario.id;
    if (inputEmail) inputEmail.value = usuario.email || '';
    if (inputEmail) inputEmail.readOnly = ehAdminPrincipal;
    if (inputSenha) inputSenha.value = '';
    if (inputSenha) inputSenha.placeholder = 'Vazia mantém a senha atual; mínimo 6 caracteres';
    if (inputRole) {
      inputRole.value = ehAdminPrincipal ? 'admin' : (String(usuario.role || 'user').toLowerCase() === 'admin' ? 'admin' : 'user');
      inputRole.disabled = ehAdminPrincipal;
    }
    const titulo = document.getElementById('admin-user-form-title');
    if (titulo) titulo.textContent = 'Editar usuário';
    const botaoSalvar = document.querySelector('#form-admin-usuario button[type="submit"]');
    if (botaoSalvar) botaoSalvar.textContent = 'Atualizar usuário';

    window.navegarPara('sec-admin');
  } catch (error) {
    console.error('Erro ao editar usuário admin:', error);
    mostrarToast('Não foi possível carregar este usuário para edição.', 'erro');
  }
}

async function excluirUsuarioAdmin(idUsuario) {
  if (!idUsuario) return;

  if (!usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador obrigatório.', 'erro');
    return;
  }
  if (usuarioAtual && idUsuario === usuarioAtual.uid) {
    mostrarToast('Você não pode excluir sua própria conta no painel admin.', 'erro');
    return;
  }

  try {
    const perfilSnap = await getDoc(doc(db, PERFIL_USERS_COLLECTION, idUsuario));
    if (!perfilSnap.exists()) {
      mostrarToast('Usuário não encontrado.', 'erro');
      return;
    }
    if (normalizarEmail(perfilSnap.data().email) === EMAIL_ADMIN_PRINCIPAL) {
      mostrarToast('A conta principal de administrador é protegida e não pode ser excluída.', 'erro');
      return;
    }
    if (!window.confirm('Tem certeza que deseja excluir esta conta e seu perfil de acesso?')) return;

    await httpsCallable(firebaseFunctions, 'gerenciarUsuarioAdmin')({
      action: 'delete',
      uid: idUsuario
    });
    mostrarToast('Conta e perfil removidos com sucesso.');
    await carregarUsuariosAdmin();
    await carregarEstatisticasAdmin();
  } catch (error) {
    console.error('Erro ao excluir usuário admin:', error);
    mostrarToast(mensagemErroUsuarioAdmin(error), 'erro');
  }
}

async function salvarUsuarioAdmin(event) {
  event.preventDefault();

  if (!usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador obrigatório.', 'erro');
    return;
  }

  const inputId = document.getElementById('admin-user-id');
  const inputEmail = document.getElementById('admin-user-email');
  const inputSenha = document.getElementById('admin-user-senha');
  const inputRole = document.getElementById('admin-user-role');

  if (!inputEmail || !inputSenha || !inputRole) return;

  const email = inputEmail.value.trim();
  const senha = inputSenha.value;
  const role = inputRole.value;

  const idUsuario = inputId ? inputId.value : '';
  const formulario = document.getElementById('form-admin-usuario');
  const botaoSalvar = formulario?.querySelector('button[type="submit"]');
  if (!['user', 'admin'].includes(role)) {
    mostrarToast('Selecione um nível de acesso válido.', 'erro');
    return;
  }

  if (!email || !inputEmail.validity.valid) {
    mostrarToast('Informe um endereço de e-mail válido.', 'erro');
    return;
  }
  if (!idUsuario && !senha) {
    mostrarToast('Informe uma senha para criar a conta.', 'erro');
    return;
  }

  if (senha && senha.length < 6) {
    mostrarToast('A senha precisa ter pelo menos 6 caracteres.', 'erro');
    return;
  }

  try {
    if (botaoSalvar) {
      botaoSalvar.disabled = true;
      botaoSalvar.textContent = idUsuario ? 'Atualizando…' : 'Criando…';
    }
    await httpsCallable(firebaseFunctions, 'gerenciarUsuarioAdmin')({
      action: idUsuario ? 'update' : 'create',
      uid: idUsuario || undefined,
      email,
      password: senha || undefined,
      role
    });

    if (usuarioAtual && idUsuario === usuarioAtual.uid && auth.currentUser) {
      await auth.currentUser.reload();
      usuarioAtual = auth.currentUser;
      perfilUsuarioAtual = await garantirPerfilUsuario(usuarioAtual);
      aplicarAcessoAdmin();
    }

    limparFormularioUsuarioAdmin();
    mostrarToast(idUsuario ? 'Usuário atualizado com sucesso.' : 'Usuário criado com sucesso.');
    await carregarUsuariosAdmin();
    await carregarEstatisticasAdmin();
  } catch (error) {
    console.error('Erro ao salvar usuário admin:', error);
    mostrarToast(mensagemErroUsuarioAdmin(error), 'erro');
  } finally {
    if (botaoSalvar) {
      botaoSalvar.disabled = false;
      botaoSalvar.textContent = inputId?.value ? 'Atualizar usuário' : 'Salvar usuário';
    }
  }
}

function mostrarToast(mensagem, tipo = 'sucesso') {
  const toast = document.getElementById('toast');
  if (!toast) return;

  toast.innerText = mensagem;
  toast.className = `toast ${tipo}`;
  toast.classList.remove('escondido');

  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toast.classList.add('escondido'), 3000);
}

function controlarFormularioRecolhivel(formId, abrir) {
  const form = document.getElementById(formId);
  if (form) form.classList.toggle('escondido', !abrir);
}

function fecharFormulariosSecundarios() {
  ['form-top5', 'form-viagem', 'form-observacao'].forEach((id) => controlarFormularioRecolhivel(id, false));
}

function obterUsuarioAtivo() {
  return auth.currentUser || usuarioAtual;
}

function validarUsuarioParaSalvar() {
  const usuarioAtivo = obterUsuarioAtivo();
  if (!usuarioAtivo) {
    mostrarToast('Faça login antes de salvar.', 'erro');
    return false;
  }
  return true;
}

function fecharMenuMobile() {
  const menuToggle = document.getElementById('menu-toggle');
  const navMenu = document.getElementById('nav-menu');

  if (navMenu) navMenu.classList.remove('active');
  if (menuToggle) {
    menuToggle.classList.remove('active');
    menuToggle.setAttribute('aria-expanded', 'false');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const menuToggle = document.getElementById('menu-toggle');
  const navMenu = document.getElementById('nav-menu');

  if (menuToggle && navMenu) {
    menuToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isActive = navMenu.classList.toggle('active');
      menuToggle.classList.toggle('active', isActive);
      menuToggle.setAttribute('aria-expanded', String(isActive));
    });

    document.addEventListener('click', (e) => {
      if (!navMenu.classList.contains('active')) return;
      if (!navMenu.contains(e.target) && !menuToggle.contains(e.target)) {
        fecharMenuMobile();
      }
    });

    document.querySelectorAll('.nav-btn').forEach((button) => {
      button.addEventListener('click', () => {
        const target = button.getAttribute('data-target');
        if (target) {
          fecharMenuMobile();
          if (target === 'sec-novo-album') abrirModalNovoAlbumInteligente();
          else window.navegarPara(target);
        }
      });
    });
  }
});

document.getElementById('btn-toggle-pass').addEventListener('click', () => {
  const inputPass = document.getElementById('auth-pass');
  const btn = document.getElementById('btn-toggle-pass');
  const mostrando = inputPass.type === 'text';
  inputPass.type = mostrando ? 'password' : 'text';
  btn.textContent = mostrando ? 'Mostrar' : 'Ocultar';
});

window.navegarPara = function(idTela) {
  if (idTela === 'sec-admin' && !usuarioEhAdmin(usuarioAtual, perfilUsuarioAtual)) {
    mostrarToast('Acesso de administrador negado.', 'erro');
    idTela = 'sec-dashboard';
  }

  fecharFormulariosSecundarios();
  document.querySelectorAll('.tela').forEach(t => t.classList.add('escondido'));
  const telaDestino = document.getElementById(idTela);
  if (telaDestino) telaDestino.classList.remove('escondido');

  const mapeamento = {
    'sec-dashboard': 'sec-dashboard',
    'sec-novo-album': 'sec-novo-album',
    'sec-garagem': 'sec-garagem',
    'sec-top5': 'sec-top5',
    'sec-reaudicoes': 'sec-reaudicoes',
    'sec-viagens': 'sec-viagens',
    'sec-observacoes': 'sec-observacoes',
    'sec-bandas': 'sec-bandas',
    'sec-quadrinhos': 'sec-quadrinhos',
    'sec-estatisticas': 'sec-estatisticas',
    'sec-admin': 'sec-admin'
  };

  document.querySelectorAll('.nav-btn').forEach((button) => {
    const alvo = button.getAttribute('data-target');
    const ativo = alvo === mapeamento[idTela];
    button.classList.toggle('active', ativo);
    button.setAttribute('aria-current', ativo ? 'page' : 'false');
  });

  fecharMenuMobile();

  if (idTela === 'sec-dashboard') carregarAlbuns();
  if (idTela === 'sec-garagem') renderizarGaragem();
  if (idTela === 'sec-bandas') carregarBandas();
  if (idTela === 'sec-quadrinhos') carregarQuadrinhosLivros();
  if (idTela === 'sec-estatisticas') carregarEstatisticas();
  if (idTela === 'sec-admin') renderAdminDashboard();
  if (idTela === 'sec-reaudicoes') renderizarGraficoReaudicoes();
};

window.prepararNovoAlbum = function() {
  reaudicaoModoAtivo = false;
  reaudicaoAlbumOriginal = null;
  reaudicaoEditandoId = null;
  limparBuscaMetadadosItunes();
  document.getElementById('form-album').reset();
  definirQuantidadeFaixasApi(null);
  document.getElementById('album-id').value = '';
  document.getElementById('container-faixas').innerHTML = '';
  document.getElementById('preview-container').classList.add('escondido');
  document.getElementById('form-titulo').innerText = 'Cadastrar Novo Álbum';
  document.getElementById('btn-salvar').innerText = 'Salvar Álbum';
  imagemBase64Temp = "";
  selecionarTimerAudicao(obterIdRascunhoTimer(), 0);
  addLinhaFaixa();
  navegarPara('sec-novo-album');
};

function limparBuscaMetadadosItunes() {
  if (buscaMetadadosItunesTimer) {
    clearTimeout(buscaMetadadosItunesTimer);
    buscaMetadadosItunesTimer = null;
  }
  if (buscaMetadadosItunesController) {
    buscaMetadadosItunesController.abort();
    buscaMetadadosItunesController = null;
  }
  if (consultaDuracaoItunesController) {
    consultaDuracaoItunesController.abort();
    consultaDuracaoItunesController = null;
  }
  resultadosMetadadosItunes = [];
  const resultados = document.getElementById('resultados-metadados-itunes');
  const status = document.getElementById('status-busca-metadados');
  const botao = document.getElementById('btn-buscar-metadados');
  if (resultados) {
    resultados.replaceChildren();
    resultados.classList.add('escondido');
  }
  if (status) status.textContent = '';
  if (botao) botao.disabled = false;
}

function obterCapaItunesAltaResolucao(urlCapa) {
  return String(urlCapa || '').replace(/100x100bb/gi, '600x600bb');
}

function renderizarResultadosMetadadosItunes(resultados) {
  const lista = document.getElementById('resultados-metadados-itunes');
  if (!lista) return;

  lista.replaceChildren();
  resultados.forEach((album, indice) => {
    const opcao = document.createElement('button');
    opcao.type = 'button';
    opcao.className = 'resultado-metadados-itunes';
    opcao.dataset.indice = String(indice);
    opcao.setAttribute('role', 'option');
    opcao.setAttribute('aria-selected', 'false');

    const imagem = document.createElement('img');
    imagem.alt = '';
    imagem.loading = 'lazy';
    const urlCapa = obterCapaItunesAltaResolucao(album.artworkUrl100);
    if (urlCapa) imagem.src = urlCapa;
    else imagem.classList.add('escondido');

    const detalhes = document.createElement('span');
    detalhes.className = 'resultado-metadados-detalhes';
    const titulo = document.createElement('strong');
    titulo.textContent = album.collectionName || 'Álbum sem nome';
    const artista = document.createElement('span');
    artista.textContent = album.artistName || 'Artista desconhecido';
    const ano = document.createElement('small');
    ano.textContent = String(album.releaseDate || '').slice(0, 4) || 'Ano indisponível';
    const quantidadeFaixas = Number(album.trackCount);
    const faixas = document.createElement('small');
    faixas.textContent = Number.isInteger(quantidadeFaixas) && quantidadeFaixas > 0
      ? `${quantidadeFaixas} faixas`
      : 'Quantidade de faixas será consultada ao selecionar';
    detalhes.append(titulo, artista, ano, faixas);
    opcao.append(imagem, detalhes);
    lista.appendChild(opcao);
  });
  lista.classList.toggle('escondido', resultados.length === 0);
}

async function consultarAlbunsItunes(termo, signal) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(termo)}&entity=album&limit=200`;
  const resposta = await fetch(url, { signal });
  if (!resposta.ok) {
    throw new Error(`A busca no iTunes retornou HTTP ${resposta.status}.`);
  }

  const dados = await resposta.json();
  if (!Array.isArray(dados.results)) {
    throw new Error('A resposta do iTunes não contém uma lista de álbuns válida.');
  }

  return dados.results.filter((album) =>
    album && album.collectionName && album.artistName
  );
}

function criarTermosFallbackItunes(termoCompleto, nomeAlbum, artista) {
  const candidatos = [artista, nomeAlbum];
  const palavras = termoCompleto.split(/\s+/).filter(Boolean);

  if (palavras.length > 2) {
    candidatos.push(palavras.slice(0, -1).join(' '));
    candidatos.push(palavras.slice(0, Math.max(2, palavras.length - 2)).join(' '));
  } else if (palavras.length === 2) {
    candidatos.push(palavras[0]);
  }

  const termoPrincipal = termoCompleto.toLocaleLowerCase('pt-BR');
  return [...new Set(candidatos
    .map((termo) => String(termo || '').trim())
    .filter((termo) => termo.length >= 2 && termo.toLocaleLowerCase('pt-BR') !== termoPrincipal))]
    .slice(0, 3);
}

async function buscarMetadadosItunes() {
  const nomeAlbum = document.getElementById('album-nome').value.trim();
  const artista = document.getElementById('album-banda').value.trim();
  const termo = [nomeAlbum, artista]
    .filter(Boolean)
    .join(' ')
    .trim();
  const status = document.getElementById('status-busca-metadados');
  const botao = document.getElementById('btn-buscar-metadados');

  if (termo.length < 2) {
    if (status) status.textContent = 'Digite o nome do álbum ou artista para buscar.';
    return;
  }

  if (buscaMetadadosItunesController) buscaMetadadosItunesController.abort();
  const controller = new AbortController();
  buscaMetadadosItunesController = controller;
  resultadosMetadadosItunes = [];
  renderizarResultadosMetadadosItunes([]);
  if (status) status.textContent = 'Buscando álbuns no iTunes…';
  if (botao) botao.disabled = true;

  try {
    const resultadosPrincipais = await consultarAlbunsItunes(termo, controller.signal);
    const resultadosUnicos = new Map();
    resultadosPrincipais.forEach((album) => {
      const chave = album.collectionId || `${album.artistName}:${album.collectionName}`;
      resultadosUnicos.set(chave, album);
    });

    if (resultadosPrincipais.length < 200) {
      const termosFallback = criarTermosFallbackItunes(termo, nomeAlbum, artista);
      const respostasFallback = await Promise.all(termosFallback.map(async (termoFallback) => {
        try {
          return await consultarAlbunsItunes(termoFallback, controller.signal);
        } catch (erroFallback) {
          if (erroFallback.name === 'AbortError') throw erroFallback;
          console.warn(`Busca de fallback no iTunes falhou para "${termoFallback}":`, erroFallback);
          return [];
        }
      }));

      respostasFallback.flat().forEach((album) => {
        const chave = album.collectionId || `${album.artistName}:${album.collectionName}`;
        if (!resultadosUnicos.has(chave)) resultadosUnicos.set(chave, album);
      });
    }

    resultadosMetadadosItunes = [...resultadosUnicos.values()].slice(0, 200);
    renderizarResultadosMetadadosItunes(resultadosMetadadosItunes);
    if (status) {
      status.textContent = resultadosMetadadosItunes.length
        ? `${resultadosMetadadosItunes.length} resultado(s). Selecione um álbum para preencher os campos.`
        : 'Nenhum álbum encontrado. Você pode preencher os campos manualmente.';
    }
  } catch (erro) {
    if (erro.name !== 'AbortError') {
      console.error('Erro ao buscar metadados no iTunes:', erro);
      if (status) status.textContent = 'Não foi possível consultar o iTunes. Tente novamente ou preencha manualmente.';
    }
  } finally {
    if (buscaMetadadosItunesController === controller) {
      buscaMetadadosItunesController = null;
      if (botao) botao.disabled = false;
    }
  }
}

function selecionarMetadadosItunes(indice) {
  const album = resultadosMetadadosItunes[indice];
  if (!album) return;
  if (consultaDuracaoItunesController) consultaDuracaoItunesController.abort();

  const nome = document.getElementById('album-nome');
  const banda = document.getElementById('album-banda');
  const ano = document.getElementById('album-ano');
  const imagem = document.getElementById('album-imagem');
  const urlCapa = obterCapaItunesAltaResolucao(album.artworkUrl100);
  const anoLancamento = String(album.releaseDate || '').match(/^\d{4}/)?.[0] || '';
  const duracaoAntesDaBusca = document.getElementById('album-duracao').value;
  const quantidadeFaixas = Number(album.trackCount);

  nome.value = album.collectionName;
  banda.value = album.artistName;
  if (anoLancamento) ano.value = anoLancamento;
  definirQuantidadeFaixasApi(
    Number.isInteger(quantidadeFaixas) && quantidadeFaixas > 0
      ? quantidadeFaixas
      : null
  );
  if (urlCapa) {
    imagem.value = urlCapa;
    imagemBase64Temp = '';
    document.getElementById('album-file').value = '';
    document.getElementById('img-preview').src = urlCapa;
    document.getElementById('preview-container').classList.remove('escondido');
  }
  document.getElementById('status-busca-metadados').textContent =
    'Metadados preenchidos. Você ainda pode editar os campos manualmente.';
  document.getElementById('resultados-metadados-itunes').classList.add('escondido');
  if (album.collectionId) buscarDuracaoMetadadosItunes(album, duracaoAntesDaBusca);
  else {
    document.getElementById('status-busca-metadados').textContent =
      'Metadados preenchidos; minutagem indisponível no iTunes. Você pode digitá-la manualmente.';
  }
}

function definirQuantidadeFaixasApi(quantidade) {
  const campo = document.getElementById('album-quantidade-faixas-api');
  const resumo = document.getElementById('album-quantidade-faixas-api-resumo');
  if (!campo || !resumo) return;

  const total = Number(quantidade);
  if (!Number.isInteger(total) || total < 1) {
    campo.value = '';
    resumo.textContent = '';
    resumo.classList.add('escondido');
    return;
  }

  campo.value = String(total);
  resumo.textContent = `🎵 ${total} ${total === 1 ? 'faixa' : 'faixas'} retornadas pela API`;
  resumo.classList.remove('escondido');
}

async function buscarDuracaoMetadadosItunes(album, duracaoAntesDaBusca) {
  const controller = new AbortController();
  consultaDuracaoItunesController = controller;
  const status = document.getElementById('status-busca-metadados');
  if (status) status.textContent = 'Metadados preenchidos; buscando a minutagem das faixas…';

  try {
    const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(album.collectionId)}&entity=song&limit=200`;
    const resposta = await fetch(url, { signal: controller.signal });
    if (!resposta.ok) {
      throw new Error(`A consulta de faixas no iTunes retornou HTTP ${resposta.status}.`);
    }

    const dados = await resposta.json();
    if (!Array.isArray(dados.results)) {
      throw new Error('A resposta do iTunes não contém uma lista de faixas válida.');
    }

    const duracaoTotalMs = dados.results.reduce((total, faixa) => {
      const duracao = Number(faixa.trackTimeMillis);
      return faixa.wrapperType === 'track' && Number.isFinite(duracao) && duracao > 0
        ? total + duracao
        : total;
    }, 0);
    const totalFaixas = dados.results.filter((faixa) =>
      faixa.wrapperType === 'track'
    ).length;
    if (totalFaixas) definirQuantidadeFaixasApi(totalFaixas);
    if (!duracaoTotalMs) {
      if (status) status.textContent = 'Metadados preenchidos; minutagem indisponível no iTunes. Você pode digitá-la manualmente.';
      return;
    }

    const campoDuracao = document.getElementById('album-duracao');
    if (campoDuracao.value === duracaoAntesDaBusca) {
      campoDuracao.value = formatarDuracao(Math.round(duracaoTotalMs / 1000));
      if (status) status.textContent = 'Metadados e minutagem preenchidos. Os campos continuam editáveis.';
    } else if (status) {
      status.textContent = 'Metadados preenchidos; a minutagem digitada manualmente foi mantida.';
    }
  } catch (erro) {
    if (erro.name !== 'AbortError') {
      console.error('Erro ao buscar a minutagem do álbum no iTunes:', erro);
      if (status) status.textContent = 'Metadados preenchidos; não foi possível obter a minutagem. Você pode digitá-la manualmente.';
    }
  } finally {
    if (consultaDuracaoItunesController === controller) {
      consultaDuracaoItunesController = null;
    }
  }
}

document.getElementById('btn-buscar-metadados').addEventListener('click', () => {
  if (buscaMetadadosItunesTimer) {
    clearTimeout(buscaMetadadosItunesTimer);
    buscaMetadadosItunesTimer = null;
  }
  buscarMetadadosItunes();
});
function agendarBuscaMetadadosItunes() {
  if (buscaMetadadosItunesTimer) clearTimeout(buscaMetadadosItunesTimer);
  if (buscaMetadadosItunesController) {
    buscaMetadadosItunesController.abort();
    buscaMetadadosItunesController = null;
  }
  if (consultaDuracaoItunesController) {
    consultaDuracaoItunesController.abort();
    consultaDuracaoItunesController = null;
  }
  definirQuantidadeFaixasApi(null);
  document.getElementById('btn-buscar-metadados').disabled = false;
  document.getElementById('resultados-metadados-itunes').classList.add('escondido');
  if (document.getElementById('album-nome').value.trim().length < 2) {
    document.getElementById('status-busca-metadados').textContent = '';
    return;
  }
  document.getElementById('status-busca-metadados').textContent = 'Atualizando busca…';
  buscaMetadadosItunesTimer = setTimeout(() => {
    buscaMetadadosItunesTimer = null;
    buscarMetadadosItunes();
  }, 550);
}
document.getElementById('album-nome').addEventListener('input', agendarBuscaMetadadosItunes);
document.getElementById('album-banda').addEventListener('input', agendarBuscaMetadadosItunes);
document.getElementById('resultados-metadados-itunes').addEventListener('click', (evento) => {
  const opcao = evento.target.closest('[data-indice]');
  if (opcao) selecionarMetadadosItunes(Number(opcao.dataset.indice));
});

// AUTENTICAÇÃO
async function criarContaComPerfilSecundario(email, senha) {
  let secondaryApp = null;
  let secondaryAuth = null;
  let usuarioCriado = null;
  try {
    secondaryApp = initializeApp(
      firebaseConfig,
      `cadastro-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    );
    secondaryAuth = getAuth(secondaryApp);
    const secondaryDb = getFirestore(secondaryApp);
    const credencial = await createUserWithEmailAndPassword(secondaryAuth, email, senha);
    usuarioCriado = credencial.user;
    const agora = serverTimestamp();
    await setDoc(doc(secondaryDb, PERFIL_USERS_COLLECTION, usuarioCriado.uid), {
      uid: usuarioCriado.uid,
      email: usuarioCriado.email || email,
      role: 'user',
      createdAt: agora,
      updatedAt: agora,
      criadoEm: agora,
      atualizadoEm: agora,
      ultimoLogin: agora
    });
  } catch (error) {
    if (usuarioCriado) {
      try {
        await deleteUser(usuarioCriado);
      } catch (rollbackError) {
        console.error('Não foi possível remover a conta após falha ao criar o perfil:', rollbackError);
      }
    }
    throw error;
  } finally {
    if (secondaryAuth?.currentUser) {
      try {
        await signOut(secondaryAuth);
      } catch (error) {
        console.error('Não foi possível encerrar a sessão temporária de cadastro:', error);
      }
    }
    if (secondaryApp) {
      try {
        await deleteApp(secondaryApp);
      } catch (error) {
        console.error('Não foi possível remover a instância temporária de cadastro:', error);
      }
    }
  }
}

function mensagemErroAutenticacao(error, cadastro = false) {
  switch (error?.code) {
    case 'auth/email-already-in-use':
    case 'auth/email-already-exists':
      return 'E-mail já cadastrado.';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/weak-password':
      return 'A senha deve ter no mínimo 6 caracteres.';
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'E-mail ou senha incorretos.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas. Aguarde um momento e tente novamente.';
    case 'auth/network-request-failed':
      return 'Falha de conexão. Verifique a internet e tente novamente.';
    default:
      return cadastro
        ? 'Não foi possível criar a conta. Verifique os dados e tente novamente.'
        : 'Não foi possível entrar. Verifique os dados e tente novamente.';
  }
}

document.getElementById('btn-register').addEventListener('click', async (evento) => {
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-pass').value;
  if (!email || !pass) return mostrarToast("Preencha e-mail e senha!", "erro");
  const botao = evento.currentTarget;
  botao.disabled = true;
  try {
    await criarContaComPerfilSecundario(email, pass);
    await signInWithEmailAndPassword(auth, email, pass);
    mostrarToast('Conta criada com sucesso!');
  } catch (error) {
    console.error('Erro ao criar conta:', error);
    mostrarToast(mensagemErroAutenticacao(error, true), 'erro');
  } finally {
    botao.disabled = false;
  }
});

document.getElementById('btn-login').addEventListener('click', async () => {
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-pass').value;
  if (!email || !pass) return mostrarToast("Preencha e-mail e senha!", "erro");
  try {
    await signInWithEmailAndPassword(auth, email, pass);
  } catch (error) {
    console.error('Erro ao entrar:', error);
    mostrarToast(mensagemErroAutenticacao(error), 'erro');
  }
});

const formAdminUsuario = document.getElementById('form-admin-usuario');
if (formAdminUsuario) {
  formAdminUsuario.addEventListener('submit', salvarUsuarioAdmin);
}

const btnLimparAdminUsuario = document.getElementById('admin-btn-limpar-usuario');
if (btnLimparAdminUsuario) {
  btnLimparAdminUsuario.addEventListener('click', () => {
    limparFormularioUsuarioAdmin();
  });
}

const tbodyAdminUsuarios = document.getElementById('admin-usuarios-body');
if (tbodyAdminUsuarios) {
  tbodyAdminUsuarios.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-admin-editar]');
    const targetExcluir = event.target.closest('[data-admin-excluir]');

    if (target) {
      await editarUsuarioAdmin(target.dataset.adminEditar);
    }

    if (targetExcluir) {
      await excluirUsuarioAdmin(targetExcluir.dataset.adminExcluir);
    }
  });
}

document.querySelectorAll('[data-retrospectiva-teste]').forEach((botao) => {
  botao.addEventListener('click', async () => {
    botao.disabled = true;
    try {
      await abrirRetrospectivaTeste(botao.dataset.retrospectivaTeste);
    } catch (erro) {
      console.error('Falha ao abrir retrospectiva de teste:', erro);
      mostrarToast(erro.message || 'Não foi possível abrir a retrospectiva de teste.', 'erro');
    } finally {
      botao.disabled = false;
    }
  });
});

document.getElementById('btn-logout').addEventListener('click', () => {
  signOut(auth).then(() => bloquearTela());
});

async function carregarDadosRetrospectiva(uid) {
  const [albuns, reaudicoes, viagens, registrosGaragem, obras, listasTop5, favoritosBandas] = await Promise.all([
    getDocs(query(collection(db, 'albuns'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'historico_reaudicoes'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'garagem_viagens'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'garagem_registros'), where('userId', '==', uid))),
    getDocs(query(collection(db, 'quadrinhos'), where('userId', '==', uid))),
    getDocs(query(
      collection(db, 'viagens'),
      where('categoria', '==', 'top5'),
      where('userId', '==', uid)
    )),
    getDocs(collection(db, 'usuarios', uid, 'favoritos_bandas'))
  ]);
  const legado = await getDocs(query(collection(db, 'reaudicoes'), where('userId', '==', uid)))
    .catch((erro) => {
      console.warn('Coleção legada indisponível para a retrospectiva.', erro);
      return null;
    });
  const mapear = (snapshot) => snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
  return {
    albuns: mapear(albuns),
    reaudicoes: [...mapear(reaudicoes), ...(legado ? mapear(legado) : [])],
    viagens: mapear(viagens),
    registrosGaragem: mapear(registrosGaragem),
    obras: mapear(obras),
    listasTop5: mapear(listasTop5),
    favoritosBandas: mapear(favoritosBandas)
  };
}

onAuthStateChanged(auth, async (user) => {
  sincronizarRetrospectiva(null, carregarDadosRetrospectiva);
  const lockscreen = document.getElementById('lockscreen');
  tarefasListaAtual = [];
  chaveDiaTarefasRenderizadas = '';
  document.getElementById('lista-tarefas-recorrentes').innerHTML = '';
  document.getElementById('lista-viagens').innerHTML = '';

  if (top5Unsubscribe) top5Unsubscribe();
  if (viagensUnsubscribe) viagensUnsubscribe();
  if (observacoesUnsubscribe) observacoesUnsubscribe();
  if (quadrinhosUnsubscribe) quadrinhosUnsubscribe();
  if (reaudicoesUnsubscribe) reaudicoesUnsubscribe();
  quadrinhosUnsubscribe = null;
  reaudicoesUnsubscribe = null;
  reaudicoesLista = [];
  reaudicoesLegadas = [];
  reaudicaoAlbunsBase = [];
  reaudicaoCatalogo = [];

  if (user) {
    usuarioAtual = user;
    try {
      perfilUsuarioAtual = await garantirPerfilUsuario(user);
    } catch (error) {
      console.error('Não foi possível validar o perfil Firestore durante o login:', error);
      if (auth.currentUser?.uid !== user.uid) return;
      usuarioAtual = null;
      perfilUsuarioAtual = null;
      aplicarAcessoAdmin();
      document.getElementById('main-header').classList.add('escondido');
      mostrarToast('Não foi possível validar seu acesso. Tente entrar novamente.', 'erro');
      try {
        await signOut(auth);
      } catch (signOutError) {
        console.error('Não foi possível encerrar uma sessão sem perfil válido:', signOutError);
      }
      return;
    }

    if (auth.currentUser?.uid !== user.uid) return;
    if (!perfilUsuarioAtual) {
      usuarioAtual = null;
      aplicarAcessoAdmin();
      document.getElementById('main-header').classList.add('escondido');
      mostrarToast('Acesso negado: não existe um perfil cadastrado para esta conta.', 'erro');
      try {
        await signOut(auth);
      } catch (error) {
        console.error('Não foi possível encerrar uma sessão sem perfil cadastrado:', error);
      }
      return;
    }
    aplicarAcessoAdmin();
    document.getElementById('main-header').classList.remove('escondido');
    if (lockscreen) {
      lockscreen.style.zIndex = '0';
      lockscreen.style.pointerEvents = 'none';
      lockscreen.classList.add('escondido');
    }
    mostrarWallpaperPrincipal();
    subscribeTop5();
    subscribeViagens();
    subscribeObservacoes();
    subscribeReaudicoes();
    sincronizarRetrospectiva(user.uid, carregarDadosRetrospectiva, (erro) => {
      console.error('Não foi possível atualizar a retrospectiva:', erro);
      mostrarToast('Não foi possível carregar os dados da retrospectiva.', 'erro');
    }).catch((erro) => {
      console.error('Não foi possível gerar a retrospectiva:', erro);
      mostrarToast('Não foi possível gerar a retrospectiva.', 'erro');
    });
    navegarPara('sec-dashboard');
  } else {
    usuarioAtual = null;
    perfilUsuarioAtual = null;
    aplicarAcessoAdmin();
    const mainHeader = document.getElementById('main-header');
    if (mainHeader) mainHeader.classList.add('escondido');

    if (lockscreen) {
      lockscreen.style.zIndex = '2000';
      lockscreen.style.pointerEvents = 'auto';
      lockscreen.classList.remove('escondido');
    }

    bloquearTela();
  }
});

function formatarDataHora(valor) {
  if (!valor) return 'Sem data';
  const data = typeof valor.toDate === 'function' ? valor.toDate() : new Date(valor);
  if (Number.isNaN(data.getTime())) return 'Sem data';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(data);
}

function criarHistorico(alteracao) {
  return {
    data: new Date(),
    alteracao
  };
}

function calcularTempoConclusao(criadoEm, concluidoEm) {
  if (!criadoEm || !concluidoEm) return 'Pendente';

  const inicio = criadoEm.toDate ? criadoEm.toDate() : new Date(criadoEm);
  const fim = concluidoEm.toDate ? concluidoEm.toDate() : new Date(concluidoEm);
  const diffMs = Math.max(0, fim.getTime() - inicio.getTime());

  const segundos = Math.floor(diffMs / 1000);
  const minutos = Math.floor(segundos / 60);
  const horas = Math.floor(minutos / 60);
  const dias = Math.floor(horas / 24);

  const restanteHoras = horas % 24;
  const restanteMinutos = minutos % 60;

  const partes = [];
  if (dias > 0) partes.push(`${dias} dia${dias > 1 ? 's' : ''}`);
  if (restanteHoras > 0) partes.push(`${restanteHoras} hora${restanteHoras > 1 ? 's' : ''}`);
  if (restanteMinutos > 0 && dias === 0) partes.push(`${restanteMinutos} min`);

  if (partes.length === 0) return 'Concluído em menos de 1 minuto';
  return `Concluído em ${partes.join(' e ')}`;
}

// TOP 5
function classificarTop5Protegido(titulo) {
  const normalizado = normalizarTexto(titulo);
  if (normalizado.includes('bandas muda toda hora')) return 'bandas';
  if (normalizado === 'albuns' || normalizado.includes('musicas a mais volatil') || normalizado.includes('albuns favoritos')) return 'albuns';
  return '';
}

function tituloTop5Protegido(tipo, titulo) {
  return tipo === 'albuns' ? 'Albuns' : titulo;
}

const top5EmRenomeacao = new Set();

function subscribeTop5() {
  if (!usuarioAtual) return;

  const q = query(
    collection(db, 'viagens'),
    where('categoria', '==', 'top5'),
    where('userId', '==', usuarioAtual.uid)
  );

  if (top5Unsubscribe) top5Unsubscribe();

  top5Unsubscribe = onSnapshot(q, (snapshot) => {
    const lista = [];
    snapshot.forEach((item) => {
      const top = { id: item.id, ...item.data() };
      lista.push(top);
      if (normalizarTexto(top.titulo).includes('musicas a mais volatil') && !top5EmRenomeacao.has(top.id)) {
        top5EmRenomeacao.add(top.id);
        updateDoc(doc(db, 'viagens', top.id), { titulo: 'Albuns', atualizadoEm: serverTimestamp() })
          .catch((erro) => {
            top5EmRenomeacao.delete(top.id);
            console.error('Não foi possível renomear a lista protegida de álbuns:', erro);
            mostrarToast('Não foi possível atualizar o nome da lista protegida de álbuns.', 'erro');
          });
      }
    });
    top5ListaCompleta = lista;
    aplicarFiltrosTop5();
  });
}

window.aplicarFiltrosTop5 = function() {
  const termo = document.getElementById('filtro-top5-busca')?.value.toLowerCase().trim() || '';
  const ordem = document.getElementById('filtro-top5-ordem')?.value || 'novo';
  let lista = [...top5ListaCompleta];

  if (termo) {
    lista = lista.filter((top) => {
      const titulo = (top.titulo || '').toLowerCase();
      const itens = Array.isArray(top.itens) ? top.itens.join(' ').toLowerCase() : '';
      return titulo.includes(termo) || itens.includes(termo);
    });
  }

  lista.sort((a, b) => {
    const aa = a.atualizadoEm && a.atualizadoEm.toDate ? a.atualizadoEm.toDate() : new Date(a.atualizadoEm || 0);
    const bb = b.atualizadoEm && b.atualizadoEm.toDate ? b.atualizadoEm.toDate() : new Date(b.atualizadoEm || 0);

    if (ordem === 'antigo') return aa - bb;
    if (ordem === 'titulo') return (a.titulo || '').localeCompare(b.titulo || '');
    return bb - aa;
  });

  const container = document.getElementById('lista-top5');
  if (!container) return;

  if (!lista.length) {
    container.innerHTML = '<p class="empty-state">Nenhum Top 5 cadastrado.</p>';
    return;
  }

  container.innerHTML = lista.map((top) => {
    const itens = Array.isArray(top.itens) ? top.itens : [];
    const tipoProtegido = classificarTop5Protegido(top.titulo);
    const titulo = tituloTop5Protegido(tipoProtegido, top.titulo || 'Top 5');
    return `
      <div class="top5-card${tipoProtegido ? ` top5-card-protegido top5-card-protegido-${tipoProtegido}` : ''}">
        <div class="card-cabecalho">
          <h3>${escaparHtml(titulo)}</h3>
          ${tipoProtegido ? '<span class="top5-card-protegido-badge">Referência protegida</span>' : ''}
        </div>
        <div class="top5-lista">
          ${itens.map((item, index) => `
            <div class="top5-rank">
              <span>${index + 1}º</span>
              <span>${escaparHtml(item)}</span>
            </div>
          `).join('')}
        </div>
        <div class="card-datas">
          Criado: ${formatarDataHora(top.criadoEm)}<br>
          Atualizado: ${formatarDataHora(top.atualizadoEm)}
        </div>
        <div class="card-acoes">
          <button type="button" class="btn-secundario" data-top5-historico="${top.id}">Histórico</button>
          <button type="button" class="btn-alerta" data-top5-editar="${top.id}">${tipoProtegido ? 'Editar itens' : 'Editar'}</button>
          ${tipoProtegido ? '' : `<button type="button" class="btn-perigo" data-top5-excluir="${top.id}">Excluir</button>`}
        </div>
      </div>
    `;
  }).join('');
};

document.getElementById('btn-novo-top5').addEventListener('click', () => {
  document.getElementById('form-top5').reset();
  document.getElementById('top5-id').value = '';
  document.getElementById('top5-titulo').readOnly = false;
  document.getElementById('top5-titulo').title = '';
  controlarFormularioRecolhivel('form-top5', true);
  document.getElementById('top5-titulo').focus();
});

document.getElementById('btn-cancelar-top5').addEventListener('click', () => {
  document.getElementById('form-top5').reset();
  document.getElementById('top5-id').value = '';
  document.getElementById('top5-titulo').readOnly = false;
  document.getElementById('top5-titulo').title = '';
  controlarFormularioRecolhivel('form-top5', false);
});

document.getElementById('form-top5').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!validarUsuarioParaSalvar()) return;

  const usuarioAtivo = obterUsuarioAtivo();
  const id = document.getElementById('top5-id').value;
  const listaAtual = top5ListaCompleta.find((top) => top.id === id);
  let titulo = classificarTop5Protegido(listaAtual?.titulo)
    ? tituloTop5Protegido(classificarTop5Protegido(listaAtual?.titulo), listaAtual.titulo)
    : document.getElementById('top5-titulo').value.trim();
  const itens = Array.from({ length: 5 }, (_, index) => document.getElementById(`top5-item-${index + 1}`).value.trim());
  const alteracao = {
    titulo,
    itens,
    alteradoEm: new Date().toISOString(),
    autor: usuarioAtivo.email || ''
  };

  if (!titulo || itens.some(item => !item)) {
    return mostrarToast('Preencha todos os campos do Top 5!', 'erro');
  }
  if (!id && classificarTop5Protegido(titulo)) {
    return mostrarToast('Este título é reservado aos cards de referência do sistema.', 'erro');
  }

  try {
    if (id) {
      const docSnap = await getDoc(doc(db, 'viagens', id));
      const antigo = docSnap.data() || {};
      if (classificarTop5Protegido(antigo.titulo)) {
        titulo = tituloTop5Protegido(classificarTop5Protegido(antigo.titulo), antigo.titulo);
      }
      await updateDoc(doc(db, 'viagens', id), {
        titulo,
        itens,
        historicoTop5: arrayUnion(...(
          Array.isArray(antigo.historicoTop5) && antigo.historicoTop5.length
            ? [alteracao]
            : [{ titulo: antigo.titulo || 'Top 5', itens: antigo.itens || [], alteradoEm: antigo.atualizadoEm || antigo.criadoEm || '', autor: '' }, alteracao]
        )),
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Top 5 atualizado!');
    } else {
      await addDoc(collection(db, 'viagens'), {
        categoria: 'top5',
        titulo,
        itens,
        historicoTop5: [alteracao],
        userId: usuarioAtivo.uid,
        realizado: false,
        realizadaEm: null,
        criadoEm: serverTimestamp(),
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Top 5 salvo com sucesso!');
    }

    document.getElementById('form-top5').reset();
    document.getElementById('top5-id').value = '';
    document.getElementById('top5-titulo').readOnly = false;
    document.getElementById('top5-titulo').title = '';
    controlarFormularioRecolhivel('form-top5', false);
  } catch (erro) {
    console.error('Erro ao salvar Top 5:', erro);
    mostrarToast('Erro ao salvar o Top 5', 'erro');
  }
});

document.getElementById('lista-top5').addEventListener('click', async (event) => {
  const historicoId = event.target.closest('[data-top5-historico]')?.dataset.top5Historico;
  const editarId = event.target.dataset.top5Editar;
  const excluirId = event.target.dataset.top5Excluir;

  if (historicoId) {
    const docSnap = await getDoc(doc(db, 'viagens', historicoId));
    const dados = docSnap.data() || {};
    const historico = Array.isArray(dados.historicoTop5) && dados.historicoTop5.length
      ? dados.historicoTop5
      : [{ titulo: dados.titulo || 'Top 5', itens: dados.itens || [], alteradoEm: dados.atualizadoEm || dados.criadoEm || '', autor: '' }];
    document.getElementById('modal-historico-top5-titulo').textContent = `Histórico: ${dados.titulo || 'Top 5'}`;
    document.getElementById('conteudo-historico-top5').innerHTML = [...historico].reverse().map((versao, indice) => `
      <article class="historico-top5-item">
        <div><strong>${indice === 0 ? 'Versão atual' : 'Alteração anterior'}</strong><time>${escaparHtml(formatarDataHora(versao.alteradoEm))}</time></div>
        <h4>${escaparHtml(versao.titulo || 'Top 5')}</h4>
        <ol>${(versao.itens || []).map((item) => `<li>${escaparHtml(item)}</li>`).join('')}</ol>
        ${versao.autor ? `<small>${escaparHtml(versao.autor)}</small>` : ''}
      </article>
    `).join('');
    document.getElementById('modal-historico-top5').classList.remove('escondido');
    return;
  }

  if (editarId) {
    const docSnap = await getDoc(doc(db, 'viagens', editarId));
    const dados = docSnap.data();
    if (!dados) return;

    document.getElementById('top5-id').value = editarId;
    const campoTitulo = document.getElementById('top5-titulo');
    const tipoProtegido = classificarTop5Protegido(dados.titulo);
    campoTitulo.value = tituloTop5Protegido(tipoProtegido, dados.titulo || '');
    campoTitulo.readOnly = Boolean(tipoProtegido);
    campoTitulo.title = campoTitulo.readOnly ? 'Título fixo para preservar a conexão com a retrospectiva.' : '';
    Array.from({ length: 5 }, (_, index) => index + 1).forEach((numero) => {
      document.getElementById(`top5-item-${numero}`).value = (dados.itens && dados.itens[numero - 1]) || '';
    });

    controlarFormularioRecolhivel('form-top5', true);
    if (!campoTitulo.readOnly) campoTitulo.focus();
  }

  if (excluirId) {
    const alvo = top5ListaCompleta.find((top) => top.id === excluirId);
    if (classificarTop5Protegido(alvo?.titulo)) {
      mostrarToast('Este card é protegido e não pode ser excluído.', 'erro');
      return;
    }
    if (confirm('Deseja excluir este Top 5?')) {
      await deleteDoc(doc(db, 'viagens', excluirId));
      mostrarToast('Top 5 removido!');
    }
  }

});

// VIAGENS
function chavePeriodoRecorrencia(recorrencia, data = new Date()) {
  const dia = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
  if (recorrencia?.frequencia === 'mensal') return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`;
  if (recorrencia?.frequencia === 'semanal') {
    const inicioSemana = new Date(data);
    inicioSemana.setDate(data.getDate() - ((data.getDay() + 6) % 7));
    return `semana-${inicioSemana.getFullYear()}-${String(inicioSemana.getMonth() + 1).padStart(2, '0')}-${String(inicioSemana.getDate()).padStart(2, '0')}`;
  }
  return dia;
}

function tarefaConcluidaNoPeriodo(tarefa, recorrencia, criadoEm = null) {
  if (!recorrencia?.ativa) return Boolean(tarefa.concluida);
  if (recorrencia.frequencia === 'intervalo') return false;
  if (tarefa.ultimaConclusaoEm) {
    const proximoPrazo = calcularPrazoRecorrente(tarefa, { recorrencia, criadoEm });
    return Boolean(proximoPrazo && Date.now() < proximoPrazo.getTime());
  }
  return tarefa.periodoConcluido === chavePeriodoRecorrencia(recorrencia);
}

function recorrenciaAgendadaHoje(recorrencia, data = new Date()) {
  if (!recorrencia?.ativa) return true;
  if (recorrencia.frequencia === 'diaria' || recorrencia.frequencia === 'intervalo') return true;
  if (recorrencia.frequencia === 'mensal') return data.getDate() === Number(recorrencia.diaMes);
  const dias = Array.isArray(recorrencia.diasSemana) ? recorrencia.diasSemana : [];
  return dias.includes(data.getDay());
}

function definirHorarioRecorrencia(data, horario) {
  const resultado = new Date(data);
  if (horario) {
    const [hora, minuto] = horario.split(':').map(Number);
    resultado.setHours(hora, minuto, 0, 0);
  }
  return resultado;
}

function definirDiaDoMes(ano, mes, dia, horario) {
  const data = new Date(ano, mes, 1);
  const ultimoDia = new Date(ano, mes + 1, 0).getDate();
  data.setDate(Math.min(Math.max(1, Number(dia) || 1), ultimoDia));
  return definirHorarioRecorrencia(data, horario);
}

function calcularPrazoRecorrente(tarefa, viagem, agora = new Date()) {
  const recorrencia = viagem.recorrencia;
  if (!recorrencia?.ativa) return null;
  const ultimaConclusao = converterDataReaudicao(tarefa.ultimaConclusaoEm);
  const criadoEm = converterDataReaudicao(tarefa.criadoEm) || converterDataReaudicao(viagem.criadoEm) || agora;

  if (recorrencia.frequencia === 'intervalo') {
    const base = ultimaConclusao || criadoEm;
    const valor = Math.max(1, Number(recorrencia.intervaloValor ?? recorrencia.intervaloDias) || 1);
    const unidade = recorrencia.intervaloUnidade || 'dias';
    const multiplicador = unidade === 'minutos' ? 60000 : unidade === 'horas' ? 3600000 : 86400000;
    return new Date(base.getTime() + valor * multiplicador);
  }

  if (recorrencia.frequencia === 'mensal') {
    const base = ultimaConclusao || criadoEm;
    let prazo = definirDiaDoMes(base.getFullYear(), base.getMonth(), recorrencia.diaMes, recorrencia.horaLimite);
    if (ultimaConclusao || prazo < criadoEm) prazo = definirDiaDoMes(base.getFullYear(), base.getMonth() + 1, recorrencia.diaMes, recorrencia.horaLimite);
    return prazo;
  }

  const horario = recorrencia.horaLimite || '23:59';
  if (recorrencia.frequencia === 'diaria') {
    const base = ultimaConclusao || criadoEm;
    const prazo = definirHorarioRecorrencia(base, horario);
    if (ultimaConclusao || prazo < criadoEm) prazo.setDate(prazo.getDate() + 1);
    return prazo;
  }

  const dias = Array.isArray(recorrencia.diasSemana) ? recorrencia.diasSemana : [];
  if (!dias.length) return null;
  const base = ultimaConclusao || criadoEm;
  const prazo = new Date(base);
  if (ultimaConclusao) prazo.setDate(prazo.getDate() + 1);
  for (let deslocamento = 0; deslocamento <= 7; deslocamento += 1) {
    if (dias.includes(prazo.getDay())) {
      const candidato = definirHorarioRecorrencia(prazo, horario);
      if (ultimaConclusao || candidato >= criadoEm) return candidato;
    }
    prazo.setDate(prazo.getDate() + 1);
  }
  return null;
}

function obterPrazoTarefa(tarefa, viagem, data = new Date()) {
  if (viagem.recorrencia?.ativa) {
    const prazo = calcularPrazoRecorrente(tarefa, viagem, data);
    return prazo && !Number.isNaN(prazo.getTime()) ? prazo : null;
  }
  if (tarefa.concluida) return null;
  let prazo;
  if (viagem.prazo) {
    prazo = new Date(viagem.prazo);
  } else if (Number(viagem.tempoMinimoMinutos) > 0) {
    const inicio = converterDataReaudicao(viagem.criadoEm) || data;
    prazo = new Date(inicio.getTime() + Number(viagem.tempoMinimoMinutos) * 60000);
  } else {
    return null;
  }
  return Number.isNaN(prazo.getTime()) ? null : prazo;
}

function atualizarContadoresTarefas() {
  const agoraData = new Date();
  const chaveDiaAtual = `${agoraData.getFullYear()}-${String(agoraData.getMonth() + 1).padStart(2, '0')}-${String(agoraData.getDate()).padStart(2, '0')}`;
  if (tarefasListaAtual.length && chaveDiaAtual !== chaveDiaTarefasRenderizadas) {
    const recorrentes = tarefasListaAtual.filter((item) => item.recorrencia?.ativa);
    const unicas = tarefasListaAtual.filter((item) => !item.recorrencia?.ativa);
    document.getElementById('lista-tarefas-recorrentes').innerHTML = renderizarCardsTarefas(recorrentes, true) || '<p class="empty-state">Nenhuma tarefa recorrente cadastrada.</p>';
    document.getElementById('lista-viagens').innerHTML = renderizarCardsTarefas(unicas) || '<p class="empty-state">Nenhuma ação cadastrada.</p>';
    chaveDiaTarefasRenderizadas = chaveDiaAtual;
  }
  let cicloAlterado = false;
  tarefasListaAtual.forEach((viagem) => {
    if (!viagem.recorrencia?.ativa) return;
    (viagem.tarefas || []).forEach((tarefa, indice) => {
      const checkbox = [...document.querySelectorAll('[data-tarefa-toggle]')].find((item) =>
        item.dataset.tarefaToggle === viagem.id && Number(item.dataset.tarefaIndex) === indice);
      if (checkbox && checkbox.checked !== tarefaConcluidaNoPeriodo(tarefa, viagem.recorrencia, viagem.criadoEm)) cicloAlterado = true;
    });
  });
  if (cicloAlterado) {
    const recorrentes = tarefasListaAtual.filter((item) => item.recorrencia?.ativa);
    const unicas = tarefasListaAtual.filter((item) => !item.recorrencia?.ativa);
    document.getElementById('lista-tarefas-recorrentes').innerHTML = renderizarCardsTarefas(recorrentes, true) || '<p class="empty-state">Nenhuma tarefa recorrente cadastrada.</p>';
    document.getElementById('lista-viagens').innerHTML = renderizarCardsTarefas(unicas) || '<p class="empty-state">Nenhuma ação cadastrada.</p>';
  }
  const agora = Date.now();
  document.querySelectorAll('[data-prazo-tarefa]').forEach((elemento) => {
    const prazo = new Date(elemento.dataset.prazoTarefa).getTime();
    if (!Number.isFinite(prazo)) return;
    const diferenca = prazo - agora;
    if (diferenca <= 0) {
      const atraso = Math.floor(Math.abs(diferenca) / 1000);
      const horas = String(Math.floor(atraso / 3600)).padStart(2, '0');
      const minutos = String(Math.floor((atraso % 3600) / 60)).padStart(2, '0');
      const segundos = String(atraso % 60).padStart(2, '0');
      elemento.textContent = `Você está em ${horas}:${minutos}:${segundos} atrasado`;
      elemento.classList.add('prazo-atrasado');
    } else {
      const restante = Math.floor(diferenca / 1000);
      const horas = String(Math.floor(restante / 3600)).padStart(2, '0');
      const minutos = String(Math.floor((restante % 3600) / 60)).padStart(2, '0');
      const segundos = String(restante % 60).padStart(2, '0');
      const prefixo = elemento.dataset.proximaTarefa === 'true' ? 'Próxima tarefa em' : 'Prazo em';
      elemento.textContent = `${prefixo} ${horas}:${minutos}:${segundos}`;
      elemento.classList.remove('prazo-atrasado');
    }
    if (diferenca <= 0) dispararAlertaPrazo(elemento.dataset.alertaTarefa);
  });
}

function dispararAlertaPrazo(chave) {
  if (!chave) return;
  const chaveStorage = `musicbox:alerta:${obterUsuarioTimerId()}:${chave}`;
  if (localStorage.getItem(chaveStorage)) return;
  localStorage.setItem(chaveStorage, '1');
  mostrarToast('Uma tarefa atingiu o prazo definido.', 'erro');
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('MusicBox · prazo de tarefa', { body: 'Uma tarefa atingiu o horário limite.' });
  }
}

function renderizarCardsTarefas(lista, recorrentes = false) {
  const ordenadas = [...lista].sort((a, b) => Number(Boolean(b.fixada)) - Number(Boolean(a.fixada)) ||
    (converterDataReaudicao(b.atualizadoEm)?.getTime() || 0) - (converterDataReaudicao(a.atualizadoEm)?.getTime() || 0));
  return ordenadas.map((viagem) => {
    const recorrencia = viagem.recorrencia || null;
    const tarefas = Array.isArray(viagem.tarefas) && viagem.tarefas.length
      ? viagem.tarefas
      : [{ texto: viagem.titulo || 'Ação', concluida: Boolean(viagem.realizada) }];
    const concluida = tarefas.every((tarefa) => tarefaConcluidaNoPeriodo(tarefa, recorrencia, viagem.criadoEm));
    const unidadeIntervalo = recorrencia?.intervaloUnidade || 'dias';
    const valorIntervalo = Number(recorrencia?.intervaloValor ?? recorrencia?.intervaloDias) || 1;
    const configuracaoRecorrencia = recorrencia?.ativa
      ? `${recorrencia.frequencia === 'diaria' ? 'Diária' : recorrencia.frequencia === 'semanal' ? 'Semanal' : recorrencia.frequencia === 'mensal' ? `Todo dia ${recorrencia.diaMes} do mês` : recorrencia.frequencia === 'intervalo' ? `A cada ${valorIntervalo} ${unidadeIntervalo}` : 'Dias da semana'}${recorrencia.diasSemana?.length ? ` · ${recorrencia.diasSemana.map((dia) => ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][dia]).join(', ')}` : ''}${recorrencia.horaLimite ? ` · às ${recorrencia.horaLimite}` : ''}`
      : '';
    return `
      <article class="viagem-card ${concluida ? 'viagem-feita' : ''} ${viagem.fixada ? 'tarefa-fixada' : ''} ${recorrentes ? 'tarefa-recorrente' : ''}">
        <div class="card-cabecalho">
          <h3>${viagem.fixada ? '📌 ' : ''}${escaparHtml(viagem.titulo || 'Ação')}</h3>
          <span class="badge-duracao ${concluida ? 'feito' : ''}">${concluida ? (recorrentes ? 'Concluída no período' : 'Concluída') : (recorrentes ? 'Recorrente' : 'Pendente')}</span>
        </div>
        ${configuracaoRecorrencia ? `<p class="viagem-status-data">${escaparHtml(configuracaoRecorrencia)}</p>` : ''}
        ${!recorrentes ? `<p class="viagem-status-data">${viagem.realizada ? `Realizada em: ${formatarDataHora(viagem.realizadaEm)}` : 'Ainda não marcada como concluída'}</p>` : ''}
        <div class="lista-tarefas-card">
          ${tarefas.map((tarefa, index) => {
            const feita = tarefaConcluidaNoPeriodo(tarefa, recorrencia, viagem.criadoEm);
            const prazo = obterPrazoTarefa(tarefa, viagem);
            const chaveAlerta = prazo ? `${viagem.id}-${index}-${prazo.toISOString()}` : '';
            const agendadaHoje = !recorrentes || recorrenciaAgendadaHoje(recorrencia);
            return `<div class="tarefa-com-prazo"><label class="viagem-status-row"><input type="checkbox" data-tarefa-toggle="${viagem.id}" data-tarefa-index="${index}" ${feita ? 'checked' : ''} ${agendadaHoje ? '' : 'disabled'}><span>${escaparHtml(tarefa.texto || `Tarefa ${index + 1}`)}</span></label>${prazo ? `<span class="tarefa-prazo" data-prazo-tarefa="${prazo.toISOString()}" data-proxima-tarefa="${recorrencia?.frequencia === 'intervalo'}" data-alerta-tarefa="${escaparHtml(chaveAlerta)}"></span>` : !agendadaHoje ? '<span class="tarefa-prazo">Fora do dia programado</span>' : ''}</div>`;
          }).join('')}
        </div>
        <div class="card-datas">Criado: ${formatarDataHora(viagem.criadoEm)}<br>Atualizado: ${formatarDataHora(viagem.atualizadoEm)}</div>
        <div class="card-acoes">
          <button type="button" class="btn-alerta" data-viagem-editar="${viagem.id}">Editar</button>
          <button type="button" class="btn-perigo" data-viagem-excluir="${viagem.id}">Excluir</button>
        </div>
      </article>
    `;
  }).join('');
}

function subscribeViagens() {
  if (!usuarioAtual) return;

  const q = query(
    collection(db, 'viagens'),
    where('categoria', '==', 'viagem'),
    where('userId', '==', usuarioAtual.uid)
  );
  if (viagensUnsubscribe) viagensUnsubscribe();

  viagensUnsubscribe = onSnapshot(q, (snapshot) => {
    const lista = [];
    snapshot.forEach((item) => {
      const dados = item.data();
      if (dados.categoria === 'viagem') lista.push({ id: item.id, ...dados });
    });
    tarefasListaAtual = lista;
    const agora = new Date();
    chaveDiaTarefasRenderizadas = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
    const tarefasRecorrentes = lista.filter((item) => item.recorrencia?.ativa);
    const tarefasUnicas = lista.filter((item) => !item.recorrencia?.ativa);
    const containerRecorrentes = document.getElementById('lista-tarefas-recorrentes');
    const containerUnicas = document.getElementById('lista-viagens');
    if (containerRecorrentes) containerRecorrentes.innerHTML = renderizarCardsTarefas(tarefasRecorrentes, true) || '<p class="empty-state">Nenhuma tarefa recorrente cadastrada.</p>';
    if (containerUnicas) containerUnicas.innerHTML = renderizarCardsTarefas(tarefasUnicas) || '<p class="empty-state">Nenhuma ação cadastrada.</p>';
    atualizarContadoresTarefas();
  }, (erro) => {
    console.error('Erro ao carregar To Do Lists:', erro);
    const container = document.getElementById('lista-viagens');
    if (container) {
      container.innerHTML = '<p class="empty-state">Não foi possível carregar as tarefas. Tente atualizar a página.</p>';
    }
  });
}

if (!window.intervaloContadoresTarefas) {
  window.intervaloContadoresTarefas = window.setInterval(atualizarContadoresTarefas, 1000);
}

function atualizarCamposRecorrencia() {
  const recorrente = document.getElementById('viagem-recorrente').checked;
  const frequencia = document.getElementById('viagem-frequencia').value;
  document.getElementById('config-recorrencia').classList.toggle('escondido', !recorrente);
  document.getElementById('viagem-dias-semana').classList.toggle('escondido', !recorrente || !['dias-semana', 'semanal'].includes(frequencia));
  document.getElementById('grupo-intervalo-dias').classList.toggle('escondido', !recorrente || frequencia !== 'intervalo');
  document.getElementById('grupo-dia-mes').classList.toggle('escondido', !recorrente || frequencia !== 'mensal');
  document.getElementById('viagem-hora-limite').disabled = !recorrente || frequencia === 'intervalo';
}

document.getElementById('viagem-recorrente').addEventListener('change', atualizarCamposRecorrencia);
document.getElementById('viagem-frequencia').addEventListener('change', atualizarCamposRecorrencia);
document.getElementById('btn-ativar-notificacoes').addEventListener('click', async () => {
  if (!('Notification' in window)) return mostrarToast('Este navegador não oferece notificações.', 'erro');
  const permissao = await Notification.requestPermission();
  mostrarToast(permissao === 'granted' ? 'Alertas de prazo ativados.' : 'Permissão para notificações não concedida.', permissao === 'granted' ? 'sucesso' : 'erro');
});

document.getElementById('btn-nova-viagem').addEventListener('click', () => {
  document.getElementById('form-viagem').reset();
  document.getElementById('viagem-id').value = '';
  document.querySelectorAll('#viagem-dias-semana input').forEach((item) => { item.checked = false; });
  atualizarCamposRecorrencia();
  controlarFormularioRecolhivel('form-viagem', true);
  document.getElementById('viagem-titulo').focus();
});

document.getElementById('btn-cancelar-viagem').addEventListener('click', () => {
  document.getElementById('form-viagem').reset();
  document.getElementById('viagem-id').value = '';
  atualizarCamposRecorrencia();
  controlarFormularioRecolhivel('form-viagem', false);
});

document.getElementById('form-viagem').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!validarUsuarioParaSalvar()) return;

  const usuarioAtivo = obterUsuarioAtivo();
  const id = document.getElementById('viagem-id').value;
  const titulo = document.getElementById('viagem-titulo').value.trim();
  const textosTarefas = document.getElementById('viagem-tarefas').value
    .split(';')
    .map((texto) => texto.trim())
    .filter(Boolean);
  const ehRecorrente = document.getElementById('viagem-recorrente').checked;
  const frequencia = document.getElementById('viagem-frequencia').value;
  const diasSemana = [...document.querySelectorAll('#viagem-dias-semana input:checked')].map((item) => Number(item.value));
  const horario = document.getElementById('viagem-hora-limite').value;
  const intervaloValor = Math.max(1, Number(document.getElementById('viagem-intervalo-dias').value) || 1);
  const intervaloUnidade = document.getElementById('viagem-intervalo-unidade').value;
  const diaMes = Math.min(31, Math.max(1, Number(document.getElementById('viagem-dia-mes').value) || 1));
  if (ehRecorrente && frequencia !== 'intervalo' && !horario) {
    return mostrarToast('Informe o horário da tarefa recorrente.', 'erro');
  }
  if (ehRecorrente && ['dias-semana', 'semanal'].includes(frequencia) && !diasSemana.length) {
    return mostrarToast('Selecione ao menos um dia para a tarefa recorrente.', 'erro');
  }
  if (ehRecorrente && frequencia === 'semanal' && diasSemana.length !== 1) {
    return mostrarToast('Selecione exatamente um dia para a recorrência semanal.', 'erro');
  }
  const recorrencia = ehRecorrente ? {
    ativa: true,
    frequencia,
    diasSemana: ['dias-semana', 'semanal'].includes(frequencia) ? diasSemana : [],
    intervaloValor: frequencia === 'intervalo' ? intervaloValor : null,
    intervaloUnidade: frequencia === 'intervalo' ? intervaloUnidade : null,
    diaMes: frequencia === 'mensal' ? diaMes : null,
    horaLimite: frequencia === 'intervalo' ? null : horario
  } : null;
  const fixada = document.getElementById('viagem-fixada').checked;

  if (!titulo) {
    return mostrarToast('Informe o nome da viagem.', 'erro');
  }

  try {
    if (id) {
      const viagemAnterior = (await getDoc(doc(db, 'viagens', id))).data() || {};
      const tarefasAntigas = Array.isArray(viagemAnterior.tarefas) ? viagemAnterior.tarefas : [];
      const tarefasAtualizadas = (textosTarefas.length ? textosTarefas : [titulo]).map((texto, index) => {
        const anterior = tarefasAntigas.find((tarefa) => tarefa.texto === texto) || tarefasAntigas[index] || {};
        return { ...anterior, texto, concluida: Boolean(anterior.concluida) };
      });
      await updateDoc(doc(db, 'viagens', id), {
        categoria: 'viagem',
        titulo,
        tarefas: tarefasAtualizadas,
        recorrencia,
        fixada,
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Viagem atualizada!');
    } else {
      await addDoc(collection(db, 'viagens'), {
        categoria: 'viagem',
        titulo,
        tarefas: (textosTarefas.length ? textosTarefas : [titulo]).map((texto) => ({ texto, concluida: false })),
        recorrencia,
        fixada,
        userId: usuarioAtivo.uid,
        realizada: false,
        realizadaEm: null,
        criadoEm: serverTimestamp(),
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Viagem salva com sucesso!');
    }

    document.getElementById('form-viagem').reset();
    document.getElementById('viagem-id').value = '';
    controlarFormularioRecolhivel('form-viagem', false);
  } catch (erro) {
    console.error('Erro ao salvar viagem:', erro);
    mostrarToast('Erro ao salvar viagem.', 'erro');
  }
});

['lista-viagens', 'lista-tarefas-recorrentes'].forEach((idLista) => document.getElementById(idLista).addEventListener('click', async (event) => {
  const editarId = event.target.closest('[data-viagem-editar]')?.dataset.viagemEditar;
  const excluirId = event.target.closest('[data-viagem-excluir]')?.dataset.viagemExcluir;

  if (editarId) {
    const docSnap = await getDoc(doc(db, 'viagens', editarId));
    const dados = docSnap.data();
    if (!dados) return;

    document.getElementById('viagem-id').value = editarId;
    document.getElementById('viagem-titulo').value = dados.titulo || '';
    document.getElementById('viagem-tarefas').value = (dados.tarefas || []).map((tarefa) => tarefa.texto).join('; ');
    document.getElementById('viagem-recorrente').checked = Boolean(dados.recorrencia?.ativa);
    document.getElementById('viagem-frequencia').value = dados.recorrencia?.frequencia || 'diaria';
    document.getElementById('viagem-intervalo-dias').value = dados.recorrencia?.intervaloValor || dados.recorrencia?.intervaloDias || 1;
    document.getElementById('viagem-intervalo-unidade').value = dados.recorrencia?.intervaloUnidade || 'dias';
    document.getElementById('viagem-dia-mes').value = dados.recorrencia?.diaMes || 21;
    document.getElementById('viagem-hora-limite').value = dados.recorrencia?.horaLimite || '';
    document.querySelectorAll('#viagem-dias-semana input').forEach((item) => { item.checked = (dados.recorrencia?.diasSemana || []).includes(Number(item.value)); });
    document.getElementById('viagem-fixada').checked = Boolean(dados.fixada);
    atualizarCamposRecorrencia();
    controlarFormularioRecolhivel('form-viagem', true);
    document.getElementById('viagem-titulo').focus();
  }

  if (excluirId) {
    if (confirm('Deseja excluir esta viagem?')) {
      await deleteDoc(doc(db, 'viagens', excluirId));
      mostrarToast('Viagem removida!');
    }
  }
}));

['lista-viagens', 'lista-tarefas-recorrentes'].forEach((idLista) => document.getElementById(idLista).addEventListener('change', async (event) => {
  const checkbox = event.target.closest('[data-tarefa-toggle]');
  if (!checkbox) return;

  const viagemId = checkbox.dataset.tarefaToggle;
  const tarefaIndex = Number(checkbox.dataset.tarefaIndex);
  const viagemDoc = await getDoc(doc(db, 'viagens', viagemId));
  if (!viagemDoc.exists()) return;
  const viagem = viagemDoc.data();
  const tarefas = Array.isArray(viagem.tarefas) && viagem.tarefas.length
    ? viagem.tarefas
    : [{ texto: viagem.titulo || 'Ação', concluida: false }];
  if (!tarefas[tarefaIndex]) return;
  const recorrencia = viagem.recorrencia || null;
  const marcarConcluida = checkbox.checked;
  tarefas[tarefaIndex].concluida = recorrencia?.frequencia === 'intervalo' ? false : marcarConcluida;
  if (recorrencia?.ativa) {
    tarefas[tarefaIndex].ultimaConclusaoEm = marcarConcluida ? new Date().toISOString() : null;
    tarefas[tarefaIndex].periodoConcluido = marcarConcluida ? chavePeriodoRecorrencia(recorrencia) : null;
  }
  if (recorrencia?.frequencia === 'intervalo') checkbox.checked = false;
  const todasConcluidas = tarefas.every((tarefa) => tarefaConcluidaNoPeriodo(tarefa, recorrencia, viagem.criadoEm));

  await updateDoc(doc(db, 'viagens', viagemId), {
    categoria: 'viagem',
    tarefas,
    realizada: todasConcluidas,
    realizadaEm: todasConcluidas ? serverTimestamp() : null,
    atualizadoEm: serverTimestamp()
  });

  mostrarToast(recorrencia?.frequencia === 'intervalo' && marcarConcluida
    ? 'Ciclo reiniciado. O próximo prazo já está contando.'
    : marcarConcluida ? 'Tarefa concluída!' : 'Tarefa reaberta.');
}));

// REAUDICOES E COMPARACOES
function converterDataReaudicao(valor) {
  if (!valor) return null;
  const data = typeof valor.toDate === 'function' ? valor.toDate() : new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data;
}

function formatarDataReaudicao(valor) {
  const data = converterDataReaudicao(valor);
  return data ? new Intl.DateTimeFormat('pt-BR').format(data) : 'Data indisponível';
}

function calcularIntervaloAudicoes(inicioValor, fimValor) {
  let inicio = converterDataReaudicao(inicioValor);
  let fim = converterDataReaudicao(fimValor);
  if (!inicio || !fim) return 'Intervalo indisponível';
  if (fim < inicio) [inicio, fim] = [fim, inicio];

  const adicionarMeses = (data, quantidade) => {
    const resultado = new Date(data);
    const diaOriginal = resultado.getDate();
    resultado.setDate(1);
    resultado.setMonth(resultado.getMonth() + quantidade);
    const ultimoDia = new Date(resultado.getFullYear(), resultado.getMonth() + 1, 0).getDate();
    resultado.setDate(Math.min(diaOriginal, ultimoDia));
    return resultado;
  };
  let anos = Math.max(0, fim.getFullYear() - inicio.getFullYear());
  if (adicionarMeses(inicio, anos * 12) > fim) anos -= 1;
  let cursor = adicionarMeses(inicio, anos * 12);
  let meses = Math.max(0, (fim.getFullYear() - cursor.getFullYear()) * 12 + fim.getMonth() - cursor.getMonth());
  if (adicionarMeses(cursor, meses) > fim) meses -= 1;
  cursor = adicionarMeses(cursor, meses);
  const dias = Math.floor((fim - cursor) / 86400000);
  const partes = [];
  if (anos) partes.push(`${anos} ${anos === 1 ? 'ano' : 'anos'}`);
  if (meses) partes.push(`${meses} ${meses === 1 ? 'mês' : 'meses'}`);
  if (dias || !partes.length) partes.push(`${dias} ${dias === 1 ? 'dia' : 'dias'}`);
  return partes.join(' e ');
}

function obterAlbumBasePorId(id) {
  return reaudicaoAlbunsBase.find((album) => album.id === id) || null;
}

function obterRefReaudicao(item) {
  return doc(db, item.colecaoDados || 'historico_reaudicoes', item.firestoreId || item.id);
}

function normalizarDocumentoReaudicao(id, dados, colecaoDados = 'historico_reaudicoes') {
  const notaAntigaValor = dados.notaAntiga ?? dados.notaOriginal ?? dados.notaCaderno ?? dados.mediaAntiga;
  const notaAtualValor = dados.notaAtual ?? dados.media ?? dados.nota;
  const albumNome = dados.nomeAlbum || dados.nomeCaderno || dados.album || dados.nome || dados.titulo || 'Álbum sem nome';
  const bandaNome = dados.nomeBanda || dados.bandaCaderno || dados.banda || dados.artista || 'Artista não informado';
  return {
    id: colecaoDados === 'historico_reaudicoes' ? id : `legacy-${id}`,
    firestoreId: id,
    colecaoDados,
    ...dados,
    album: albumNome,
    nomeAlbum: albumNome,
    banda: bandaNome,
    nomeBanda: bandaNome,
    notaAntiga: notaAntigaValor === null || notaAntigaValor === undefined || notaAntigaValor === '' ? null : Number.parseFloat(notaAntigaValor),
    notaOriginal: notaAntigaValor === null || notaAntigaValor === undefined || notaAntigaValor === '' ? null : Number.parseFloat(notaAntigaValor),
    nota: notaAtualValor === null || notaAtualValor === undefined || notaAtualValor === '' ? null : Number.parseFloat(notaAtualValor),
    notaAtual: notaAtualValor === null || notaAtualValor === undefined || notaAtualValor === '' ? null : Number.parseFloat(notaAtualValor),
    capa: dados.imagem || dados.capa || '',
    observacoes: dados.obs || dados.observacoes || '',
    dataReouvido: dados.dataReouvido || dados.criadoEm
  };
}

function obterFonteReaudicao(valor) {
  const [origem, id] = String(valor || '').split(':');
  if (!id) return null;
  return reaudicaoCatalogo.find((item) => item.tipoCatalogo === origem && item.id === id) || null;
}

function temNotaOriginal(item) {
  const valor = item.notaAntiga ?? item.notaOriginal ?? item.notaCaderno ?? item.mediaAntiga;
  return valor !== null && valor !== undefined && valor !== '' && Number.isFinite(Number.parseFloat(valor));
}

function registroVeioDoCaderno(registro) {
  return registro.origem === 'caderno_antigo' || registro.tipoOrigem === 'caderno_antigo' ||
    registro.categoria === 'caderno_antigo' || registro.tipo === 'caderno_antigo' ||
    registro.registroRapido === true || registro.isCaderno === true ||
    (temNotaOriginal(registro) && Boolean(registro.dataOriginal || registro.dataEscuta) && !registro.albumIdOriginal);
}

function criarCardCaderno(registro, id) {
  const nome = registro.nomeCaderno || registro.nomeAlbum || registro.album || registro.nome || 'Álbum sem nome';
  const banda = registro.bandaCaderno || registro.nomeBanda || registro.banda || 'Artista não informado';
  const notaAntiga = Number.parseFloat(registro.notaAntiga ?? registro.notaOriginal ?? registro.notaCaderno ?? registro.mediaAntiga ?? registro.media ?? registro.nota ?? 0);
  const notaAtualValor = registro.notaAtual ?? registro.mediaAtual ?? registro.mediaReaudicao ?? registro.notaReaudicao ?? (registro.integradoAlbumPrincipal ? registro.media ?? registro.nota : null);
  const notaAtual = notaAtualValor === null || notaAtualValor === undefined || notaAtualValor === '' ? null : Number.parseFloat(notaAtualValor);
  const imagem = registro.imagemCaderno || registro.capaCaderno || registro.imagem || registro.capa || '';
  const dataOriginal = converterDataReaudicao(registro.dataOriginal || registro.dataEscuta || registro.dataReouvido || registro.criadoEm);
  const dataAtual = converterDataReaudicao(registro.dataReouvido || registro.atualizadoEm);
  const base = {
    ...registro,
    id: `caderno-${id}`,
    historicoId: id,
    comparisonId: registro.id || id,
    firestoreId: registro.firestoreId || id,
    colecaoDados: registro.colecaoDados || 'historico_reaudicoes',
    origem: 'caderno_antigo',
    nome,
    banda,
    imagem,
    ano: registro.anoCaderno || registro.ano || null,
    notaAntiga,
    notaOriginal: notaAntiga,
    notaAtual,
    dataOriginal,
    dataReouvido: dataAtual,
    isCaderno: true,
    cadernoPareado: Number.isFinite(notaAtual),
    media: notaAntiga,
    nmp: Number((notaAntiga * 10).toFixed(1)),
    duracao: '',
    duracaoSegundos: 0,
    criadoEm: dataOriginal,
    atualizadoEm: dataOriginal
  };
  const cards = [base];
  if (Number.isFinite(notaAtual)) {
    cards.push({
      ...base,
      id: `reaudicao-${id}`,
      isCaderno: false,
      isReaudicao: true,
      media: notaAtual,
      nmp: Number((notaAtual * 10).toFixed(1)),
      somaNotas: registro.somaNotas,
      faixas: registro.faixas || [],
      duracao: registro.duracao || '',
      duracaoSegundos: Number(registro.duracaoSegundos || 0),
      criadoEm: dataAtual || dataOriginal,
      atualizadoEm: converterDataReaudicao(registro.atualizadoEm || dataAtual)
    });
  }
  return cards;
}

function preencherSelectAlbunsReaudicao() {
  const select = document.getElementById('reaudicao-album-existente');
  if (!select) return;
  const atual = select.value;
  select.innerHTML = '<option value="">Cadastrar manualmente</option>' + reaudicaoAlbunsBase
    .map((album) => `<option value="album:${escaparHtml(album.id)}">${escaparHtml(album.banda || 'Artista não informado')} — ${escaparHtml(album.nome || 'Álbum sem nome')}</option>`)
    .concat(reaudicaoCatalogo.filter((item) => item.tipoCatalogo === 'caderno')
      .map((item) => `<option value="caderno:${escaparHtml(item.id)}">Caderno antigo · ${escaparHtml(item.bandaCaderno || item.banda || 'Artista não informado')} — ${escaparHtml(item.nomeCaderno || item.nome || 'Álbum sem nome')} (${Number(item.notaAntiga || 0).toFixed(1)})</option>`))
    .join('');
  if ([...select.options].some((option) => option.value === atual)) select.value = atual;
}

async function carregarAlbunsParaReaudicao() {
  if (!usuarioAtual) return;
  const [albunsSnapshot, cadernoSnapshot] = await Promise.all([
    getDocs(query(collection(db, 'albuns'), where('userId', '==', usuarioAtual.uid))),
    getDocs(query(collection(db, 'historico_reaudicoes'), where('userId', '==', usuarioAtual.uid)))
  ]);
  try {
    const legadoSnapshot = await getDocs(query(collection(db, 'reaudicoes'), where('userId', '==', usuarioAtual.uid)));
    reaudicoesLegadas = legadoSnapshot.docs.map((item) => normalizarDocumentoReaudicao(item.id, item.data(), 'reaudicoes'));
  } catch (erro) {
    console.info('Coleção legada de ré-audições indisponível.');
  }
  reaudicaoAlbunsBase = albunsSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
  reaudicaoCatalogo = [
    ...reaudicaoAlbunsBase.map((album) => ({ ...album, tipoCatalogo: 'album' })),
    ...cadernoSnapshot.docs.map((item) => ({ id: item.id, ...item.data(), tipoCatalogo: 'caderno' }))
      .filter((item) => registroVeioDoCaderno(item)),
    ...reaudicoesLegadas.filter((item) => registroVeioDoCaderno(item)).map((item) => ({ ...item, tipoCatalogo: 'caderno' }))
  ];
  preencherSelectAlbunsReaudicao();
  renderizarGraficoReaudicoes();
}

async function buscarAlbumDuplicado(banda, album, ignorar = null, tipoCadastro = 'album') {
  const chave = criarChaveAlbum(banda, album);
  if (!normalizarTexto(banda) || !normalizarTexto(album)) return null;
  const snapshots = await Promise.all([
    getDocs(query(collection(db, 'albuns'), where('userId', '==', usuarioAtual.uid))),
    getDocs(query(collection(db, 'historico_reaudicoes'), where('userId', '==', usuarioAtual.uid)))
  ]);
  const documentos = snapshots.flatMap((snapshot, indice) => snapshot.docs.map((item) => ({
    id: item.id,
    colecao: indice === 0 ? 'albuns' : 'historico_reaudicoes',
    data: item.data()
  })));
  try {
    const legado = await getDocs(query(collection(db, 'reaudicoes'), where('userId', '==', usuarioAtual.uid)));
    documentos.push(...legado.docs.map((item) => ({ id: item.id, colecao: 'reaudicoes', data: item.data() })));
  } catch (erro) {
    console.info('Consulta da coleção legada ignorada durante validação de duplicidade.');
  }

  return documentos.find((item) => {
    if (ignorar && item.colecao === (ignorar.colecaoDados || 'historico_reaudicoes') && item.id === (ignorar.firestoreId || ignorar.id)) return false;
    const dados = item.data;
    if (item.colecao !== 'albuns' && tipoCadastro === 'caderno' && dados.integradoAlbumPrincipal && !registroVeioDoCaderno(dados)) return false;
    const chaveExistente = criarChaveAlbum(
      dados.bandaCaderno || dados.nomeBanda || dados.banda || dados.artista,
      dados.nomeCaderno || dados.nomeAlbum || dados.album || dados.nome || dados.titulo
    );
    return chaveExistente === chave;
  }) || null;
}

async function abrirModalNovoAlbumInteligente() {
  try {
    await carregarAlbunsParaReaudicao();
  } catch (erro) {
    console.error('Erro ao carregar catálogo de álbuns:', erro);
    mostrarToast('Não foi possível carregar o catálogo de álbuns.', 'erro');
    return;
  }
  const busca = document.getElementById('novo-album-busca');
  busca.value = '';
  const select = document.getElementById('novo-album-fonte');
  select.value = '';
  atualizarOpcoesFonteReaudicao();
  document.querySelector('input[name="modo-escuta"][value="inedita"]').checked = true;
  document.getElementById('grupo-selecao-reaudicao').classList.add('escondido');
  select.required = false;
  document.getElementById('novo-album-fonte-resumo').textContent = '';
  document.getElementById('modal-novo-album-inteligente').classList.remove('escondido');
}

function atualizarOpcoesFonteReaudicao() {
  const busca = document.getElementById('novo-album-busca');
  const select = document.getElementById('novo-album-fonte');
  if (!busca || !select) return;
  const termo = normalizarTexto(busca.value);
  const fontesFiltradas = reaudicaoCatalogo.filter((item) => {
    const titulo = item.nomeCaderno || item.nome || 'Álbum sem nome';
    const banda = item.bandaCaderno || item.banda || 'Artista não informado';
    return normalizarTexto(`${banda} ${titulo}`).includes(termo);
  });
  const valorSelecionado = select.value;
  select.innerHTML = '<option value="">Selecione um álbum</option>' + (fontesFiltradas.length
    ? fontesFiltradas.map((item) => {
      const titulo = item.nomeCaderno || item.nome || 'Álbum sem nome';
      const banda = item.bandaCaderno || item.banda || 'Artista não informado';
      const origem = item.tipoCatalogo === 'caderno' ? `Caderno · ${Number(item.notaAntiga || 0).toFixed(1)}` : 'Álbuns';
      return `<option value="${escaparHtml(item.tipoCatalogo)}:${escaparHtml(item.id)}">${escaparHtml(banda)} — ${escaparHtml(titulo)} (${origem})</option>`;
    }).join('')
    : '<option value="" disabled>Nenhum álbum encontrado</option>');
  if ([...select.options].some((option) => option.value === valorSelecionado && valorSelecionado)) {
    select.value = valorSelecionado;
  } else {
    select.value = '';
    document.getElementById('novo-album-fonte-resumo').textContent = '';
  }
}

document.getElementById('novo-album-busca').addEventListener('input', atualizarOpcoesFonteReaudicao);

function iniciarAvaliacaoCompleta(fonteSelecionada) {
  const albumOriginal = fonteSelecionada?.tipoCatalogo === 'album'
    ? fonteSelecionada
    : fonteSelecionada ? {
      ...fonteSelecionada,
      nome: fonteSelecionada.nomeCaderno || fonteSelecionada.nome,
      banda: fonteSelecionada.bandaCaderno || fonteSelecionada.banda,
      imagem: fonteSelecionada.imagemCaderno || fonteSelecionada.imagem,
      ano: fonteSelecionada.anoCaderno || fonteSelecionada.ano,
      media: Number(fonteSelecionada.notaAntiga ?? fonteSelecionada.notaOriginal ?? fonteSelecionada.media ?? 0),
      criadoEm: fonteSelecionada.dataOriginal || fonteSelecionada.dataReouvido || fonteSelecionada.criadoEm
    } : null;
  prepararNovoAlbum();
  reaudicaoModoAtivo = true;
  reaudicaoAlbumOriginal = albumOriginal;
  if (fonteSelecionada?.tipoCatalogo === 'album') {
    selecionarTimerAudicao(`album:${fonteSelecionada.id}`, 0);
  } else if (fonteSelecionada?.tipoCatalogo === 'caderno') {
    selecionarTimerAudicao(`album:caderno:${fonteSelecionada.colecaoDados || 'historico_reaudicoes'}:${fonteSelecionada.firestoreId || fonteSelecionada.id}`, 0);
  } else {
    selecionarTimerAudicao(obterIdRascunhoTimer(), 0);
  }
  if (albumOriginal) {
    document.getElementById('album-nome').value = albumOriginal.nome || '';
    document.getElementById('album-banda').value = albumOriginal.banda || '';
    document.getElementById('album-ano').value = albumOriginal.ano || '';
    document.getElementById('album-favorita').value = albumOriginal.favorita || '';
    document.getElementById('album-subgenero').value = albumOriginal.subgenero || '';
    definirQuantidadeFaixasApi(albumOriginal.quantidadeFaixasApi || albumOriginal.faixas?.length || null);
    if (String(albumOriginal.imagem || '').startsWith('data:image/')) {
      imagemBase64Temp = albumOriginal.imagem;
      document.getElementById('album-imagem').value = '';
    } else {
      document.getElementById('album-imagem').value = albumOriginal.imagem || '';
    }
    document.getElementById('album-obs').value = '';
    document.getElementById('preview-container').classList.toggle('escondido', !albumOriginal.imagem);
    document.getElementById('img-preview').src = albumOriginal.imagem || '';
    containerFaixas.innerHTML = '';
    if (Array.isArray(albumOriginal.faixas) && albumOriginal.faixas.length) {
      albumOriginal.faixas.forEach((faixa) => addLinhaFaixa(faixa.nome || '', faixa.classificacao || 'Boa', faixa));
    } else addLinhaFaixa();
  }
  document.getElementById('form-titulo').textContent = albumOriginal
    ? `Ré-audição: ${albumOriginal.nome || 'Álbum'}`
    : 'Nova audição (cadastro manual)';
  document.getElementById('btn-salvar').textContent = 'Salvar no Histórico';
  navegarPara('sec-novo-album');
}

document.querySelectorAll('input[name="modo-escuta"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    const reaudicao = document.querySelector('input[name="modo-escuta"]:checked')?.value === 'reaudicao';
    document.getElementById('grupo-selecao-reaudicao').classList.toggle('escondido', !reaudicao);
    document.getElementById('novo-album-fonte').required = reaudicao;
  });
});

document.getElementById('novo-album-fonte').addEventListener('change', (event) => {
  const fonte = obterFonteReaudicao(event.target.value);
  const resumo = document.getElementById('novo-album-fonte-resumo');
  if (!fonte) {
    resumo.textContent = '';
    return;
  }
  const nome = fonte.nomeCaderno || fonte.nome || 'Álbum sem nome';
  const banda = fonte.bandaCaderno || fonte.banda || 'Artista não informado';
  const nota = fonte.notaAntiga ?? fonte.media;
  resumo.textContent = `${banda} · ${nome}${nota !== undefined ? ` · Nota anterior ${Number(nota).toFixed(1)}` : ''}`;
});

document.getElementById('form-novo-album-inteligente').addEventListener('submit', (event) => {
  event.preventDefault();
  const modo = document.querySelector('input[name="modo-escuta"]:checked')?.value;
  if (modo === 'reaudicao') {
    const fonte = obterFonteReaudicao(document.getElementById('novo-album-fonte').value);
    if (!fonte) return mostrarToast('Selecione um álbum para reouvir.', 'erro');
    const cadernoJaIntegrado = fonte.tipoCatalogo === 'caderno' && fonte.integradoAlbumPrincipal;
    if (cadernoJaIntegrado) return mostrarToast('Este registro do Caderno já foi reouvido. Use Editar no card para ajustar a avaliação.', 'erro');
    const reaudicaoAnterior = reaudicoesLista.find((item) => fonte.tipoCatalogo === 'album'
      ? item.albumIdOriginal === fonte.id && item.integradoAlbumPrincipal
      : item.id === fonte.id && item.integradoAlbumPrincipal);
    if (reaudicaoAnterior && !confirm('Já existe uma ré-audição para este álbum. Registrar outra avaliação mesmo assim?')) return;
    document.getElementById('modal-novo-album-inteligente').classList.add('escondido');
    iniciarAvaliacaoCompleta(fonte);
    return;
  }
  document.getElementById('modal-novo-album-inteligente').classList.add('escondido');
  prepararNovoAlbum();
  navegarPara('sec-novo-album');
});

function atualizarMetricasReaudicao() {
  const completas = reaudicoesLista.filter((item) => !item.registroRapido || item.integradoAlbumPrincipal);
  const vinculadas = completas.filter(temNotaOriginal);
  const mediaNova = completas.length
    ? completas.reduce((soma, item) => soma + Number(item.nota || 0), 0) / completas.length
    : 0;
  const mediaOriginal = vinculadas.length
    ? vinculadas.reduce((soma, item) => soma + Number(item.notaOriginal), 0) / vinculadas.length
    : 0;
  const variacoes = vinculadas.map((item) => ({ ...item, variacao: Number(item.nota || 0) - Number(item.notaOriginal) }));
  const maiorGanho = [...variacoes].sort((a, b) => b.variacao - a.variacao)[0];
  const maiorQueda = [...variacoes].sort((a, b) => a.variacao - b.variacao)[0];

  document.getElementById('reaudicao-total').textContent = String(completas.length);
  document.getElementById('reaudicao-medias').textContent = `${mediaNova.toFixed(1)} / ${vinculadas.length ? mediaOriginal.toFixed(1) : '—'}`;
  document.getElementById('reaudicao-maior-ganho').textContent = maiorGanho && maiorGanho.variacao > 0
    ? `${maiorGanho.album} (+${maiorGanho.variacao.toFixed(1)})`
    : 'Ainda sem ganho';
  document.getElementById('reaudicao-maior-queda').textContent = maiorQueda && maiorQueda.variacao < 0
    ? `${maiorQueda.album} (${maiorQueda.variacao.toFixed(1)})`
    : 'Ainda sem queda';
}

function renderizarReaudicoes() {
  const container = document.getElementById('lista-reaudicoes');
  if (!container) return;
  atualizarMetricasReaudicao();
  renderizarGraficoReaudicoes();
  renderizarBarrasComparacaoReaudicoes();
  const notasComparacao = reaudicoesLista.flatMap((item) => {
    const antigas = Number.parseFloat(item.notaAntiga ?? item.notaOriginal ?? item.notaCaderno ?? item.mediaAntiga);
    const atuais = Number.parseFloat(item.notaAtual ?? item.media ?? item.nota);
    return [antigas, ...((!item.registroRapido || item.integradoAlbumPrincipal) ? [atuais] : [])].filter(Number.isFinite);
  });
  const menorNotaComparacao = notasComparacao.length ? Math.min(...notasComparacao) : 0;
  const maiorNotaComparacao = notasComparacao.length ? Math.max(...notasComparacao) : 10;
  if (!reaudicoesLista.length) {
    container.innerHTML = '<p class="empty-state">Nenhuma ré-audição registrada.</p>';
    atualizarOpcoesComparador();
    return;
  }

  container.innerHTML = reaudicoesLista.map((item) => {
    const registroRapido = Boolean(item.registroRapido && !item.integradoAlbumPrincipal);
    const vinculada = temNotaOriginal(item);
    const notaAntiga = Number(item.notaAntiga ?? item.notaOriginal ?? item.nota ?? 0);
    const variacao = Number(item.nota || 0) - notaAntiga;
    const estado = variacao > 0 ? 'subiu' : variacao < 0 ? 'caiu' : 'igual';
    const tempo = vinculada && item.dataOriginal && !registroRapido
      ? `Reouvido após ${calcularIntervaloAudicoes(item.dataOriginal, item.dataReouvido)}`
      : '';
    const capa = item.capa || '';
    const imagemCard = capa ? `<img class="reaudicao-par-capa" src="${escaparHtml(capa)}" alt="Capa de ${escaparHtml(item.album)}" loading="lazy">` : '';
    const temOriginal = registroRapido || vinculada;
    const acoesOriginal = item.origem === 'caderno_antigo'
      ? `<div class="reaudicao-card-acoes"><button type="button" class="btn-alerta" data-caderno-editar="${escaparHtml(item.id)}">Editar</button><button type="button" class="btn-perigo" data-caderno-excluir="${escaparHtml(item.id)}">Excluir</button></div>`
      : item.albumIdOriginal
        ? `<div class="reaudicao-card-acoes"><button type="button" class="btn-alerta" data-original-editar="${escaparHtml(item.albumIdOriginal)}">Editar</button><button type="button" class="btn-perigo" data-original-excluir="${escaparHtml(item.albumIdOriginal)}">Excluir</button></div>`
        : '';
    const esquerda = temOriginal ? `
      <article class="reaudicao-par-card caderno-card nota-gradiente" style="--nota-cor: ${calcularCorPorNota(notaAntiga, menorNotaComparacao, maiorNotaComparacao)}">
        <span class="reaudicao-par-tipo">${item.origem === 'caderno_antigo' ? 'Caderno Antigo' : 'Audição Original'}</span>
        ${(item.imagemCaderno || capa) ? `<img class="reaudicao-par-capa" src="${escaparHtml(item.imagemCaderno || capa)}" alt="Capa de ${escaparHtml(item.nomeCaderno || item.album)}" loading="lazy">` : ''}
        <h3>${escaparHtml(item.nomeCaderno || item.album || 'Álbum sem nome')}</h3>
        <p class="album-artist">${escaparHtml(item.bandaCaderno || item.banda || 'Artista não informado')}</p>
        <span class="reaudicao-par-tipo">${item.origem === 'caderno_antigo' ? 'Nota original do caderno' : 'Nota original'}</span>
        <strong class="reaudicao-par-nota">${notaAntiga.toFixed(1)}</strong>
        <time>1ª escuta: ${formatarDataReaudicao(item.dataOriginal || item.criadoEm)}</time>
        ${acoesOriginal}
      </article>` : '';
    const direita = registroRapido
      ? `<article class="reaudicao-par-card reaudicao-pendente"><span class="reaudicao-par-tipo">Ré-audição</span><h3>Aguardando nova avaliação</h3><p>Selecione este álbum em “Registrar Ré-audição” para preencher a avaliação completa.</p></article>`
      : `<article class="reaudicao-par-card reaudicao-atual nota-gradiente ${estado}" style="--nota-cor: ${calcularCorPorNota(item.nota, menorNotaComparacao, maiorNotaComparacao)}">
          <div class="reaudicao-atual-topo"><span class="reaudicao-par-tipo">Ré-audição</span><span class="reaudicao-delta-badge ${estado}">${variacao > 0 ? 'Subiu 📈' : variacao < 0 ? 'Caiu 📉' : 'Nota igual ='}</span></div>
          ${imagemCard}
          <h3>${escaparHtml(item.album || 'Álbum sem nome')}</h3>
          <p class="album-artist">${escaparHtml(item.banda || 'Artista não informado')}</p>
          <strong class="reaudicao-par-nota">${Number(item.nota || 0).toFixed(1)}</strong>
          <time>Ré-audição: ${formatarDataReaudicao(item.dataReouvido)}</time>
          ${tempo ? `<span class="reaudicao-badge">${tempo}</span>` : ''}
          <p class="reaudicao-par-comparativo">Nota antiga: ${notaAntiga.toFixed(1)} → Nova nota: ${Number(item.nota || 0).toFixed(1)} (${variacao > 0 ? '+' : ''}${variacao.toFixed(1)})</p>
          ${item.observacoes ? `<p class="reaudicao-observacao">${escaparHtml(item.observacoes)}</p>` : ''}
              <div class="reaudicao-card-acoes"><button type="button" class="btn-alerta" data-reaudicao-editar="${escaparHtml(item.id)}">Editar</button><button type="button" class="btn-perigo reaudicao-excluir" data-reaudicao-excluir="${escaparHtml(item.id)}" aria-label="Excluir ré-audição de ${escaparHtml(item.album)}">Excluir</button></div>
        </article>`;
            return `<section class="reaudicao-par ${!temOriginal ? 'avulsa' : registroRapido ? 'aguardando' : estado}">${esquerda}${direita}</section>`;
  }).join('');
  atualizarOpcoesComparador();
}

function obterChaveBandaEvolucaoReaudicoes() {
  return `musicbox:reaudicao:banda-evolucao:${usuarioAtual?.uid || 'anonimo'}`;
}

function obterBandaEvolucaoAnterior() {
  try {
    return localStorage.getItem(obterChaveBandaEvolucaoReaudicoes()) || '';
  } catch (erro) {
    console.warn('Não foi possível recuperar a última banda do gráfico.', erro);
    return '';
  }
}

function salvarBandaEvolucaoSelecionada(banda) {
  try {
    localStorage.setItem(obterChaveBandaEvolucaoReaudicoes(), banda);
  } catch (erro) {
    console.warn('Não foi possível salvar a banda selecionada no gráfico.', erro);
  }
}

function renderizarGraficoReaudicoes() {
  const canvas = document.getElementById('grafico-evolucao-reaudicoes');
  const seletor = document.getElementById('reaudicao-filtro-banda');
  if (!canvas || !seletor) return;
  const bandas = [...new Set([
    ...reaudicaoAlbunsBase.map((item) => item.banda),
    ...reaudicoesLista.map((item) => item.banda)
  ].map((banda) => String(banda || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const bandaAtual = seletor.value;
  seletor.innerHTML = bandas.length
    ? bandas.map((banda) => `<option value="${escaparHtml(banda)}">${escaparHtml(banda)}</option>`).join('')
    : '<option value="" disabled>Nenhuma banda disponível</option>';
  seletor.disabled = !bandas.length;
  if (bandas.includes(bandaAtual)) {
    seletor.value = bandaAtual;
  } else if (bandas.length) {
    const bandaAnterior = obterBandaEvolucaoAnterior();
    const candidatas = bandas.length > 1 ? bandas.filter((banda) => banda !== bandaAnterior) : bandas;
    const bandaAleatoria = candidatas[Math.floor(Math.random() * candidatas.length)];
    seletor.value = bandaAleatoria;
    salvarBandaEvolucaoSelecionada(bandaAleatoria);
  }
  if (!seletor.dataset.bound) {
    seletor.addEventListener('change', () => {
      salvarBandaEvolucaoSelecionada(seletor.value);
      renderizarGraficoReaudicoes();
    });
    seletor.dataset.bound = 'true';
  }

  if (reaudicaoEvolucaoChart) reaudicaoEvolucaoChart.destroy();
  const artista = seletor.value;
  if (!artista || typeof Chart === 'undefined') return;
  const pontosOriginais = reaudicaoAlbunsBase
    .filter((item) => String(item.banda || '').trim() === artista)
    .map((item) => ({ x: converterDataReaudicao(item.criadoEm)?.getTime(), y: Number(item.media), album: item.nome, tipo: 'Audição original' }))
    .filter((item) => Number.isFinite(item.x) && Number.isFinite(item.y));
  const pontosReaudicao = reaudicoesLista
    .filter((item) => String(item.banda || '').trim() === artista)
    .flatMap((item) => {
      const pontos = [];
      if (item.origem === 'caderno_antigo' && temNotaOriginal(item) && item.dataOriginal) {
        pontos.push({ x: converterDataReaudicao(item.dataOriginal)?.getTime(), y: Number(item.notaOriginal), album: item.album, tipo: 'Caderno antigo' });
      }
      if (item.registroRapido && !item.integradoAlbumPrincipal) return pontos;
      pontos.push({ x: converterDataReaudicao(item.dataReouvido)?.getTime(), y: Number(item.nota), album: item.album, tipo: 'Ré-audição' });
      return pontos;
    })
    .filter((item) => Number.isFinite(item.x) && Number.isFinite(item.y));
  const pontos = [...pontosOriginais, ...pontosReaudicao].sort((a, b) => a.x - b.x);
  reaudicaoEvolucaoChart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { datasets: [{
      label: `Nota · ${artista}`,
      data: pontos,
      parsing: false,
      borderColor: '#34d399',
      backgroundColor: 'rgba(52, 211, 153, 0.16)',
      pointBackgroundColor: pontos.map((ponto) => ponto.tipo === 'Ré-audição' ? '#fbbf24' : '#60a5fa'),
      pointRadius: 5,
      pointHoverRadius: 7,
      borderWidth: 2,
      tension: 0.25,
      fill: false
    }] },
    options: {
      responsive: true,
      devicePixelRatio: window.devicePixelRatio || 1,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { labels: { color: '#e5e7eb' } },
        tooltip: { callbacks: {
          title: (items) => {
            const data = items[0]?.raw;
            return data ? `${data.album} · ${data.tipo}` : '';
          },
          label: (item) => `Nota: ${Number(item.raw.y).toFixed(1)}`
        } }
      },
      scales: {
        x: {
          type: 'linear',
          ticks: { color: '#cbd5e1', maxTicksLimit: 8, callback: (valor) => new Intl.DateTimeFormat('pt-BR').format(new Date(Number(valor))) },
          grid: { color: 'rgba(255,255,255,0.08)' },
          title: { display: true, text: 'Data da audição', color: '#e5e7eb' }
        },
        y: {
          min: 0, max: 10,
          ticks: { color: '#cbd5e1', stepSize: 2 },
          grid: { color: 'rgba(255,255,255,0.08)' },
          title: { display: true, text: 'Nota média', color: '#e5e7eb' }
        }
      }
    }
  });
}

function renderizarBarrasComparacaoReaudicoes() {
  const canvas = document.getElementById('grafico-barras-reaudicoes');
  if (!canvas || typeof Chart === 'undefined') return;
  if (reaudicaoComparacaoChart) {
    reaudicaoComparacaoChart.destroy();
    reaudicaoComparacaoChart = null;
  }
  const comparacoes = reaudicoesLista.flatMap((item) => {
    if ((item.registroRapido && !item.integradoAlbumPrincipal) || !temNotaOriginal(item)) return [];
    const notaAntiga = Number.parseFloat(item.notaAntiga ?? item.notaOriginal ?? item.notaCaderno ?? item.mediaAntiga);
    const notaAtual = Number.parseFloat(item.notaAtual ?? item.media ?? item.nota);
    if (!Number.isFinite(notaAntiga) || !Number.isFinite(notaAtual) || notaAntiga < 0 || notaAntiga > 10 || notaAtual < 0 || notaAtual > 10) return [];
    return [{
      notaAntiga,
      notaAtual,
      album: String(item.nomeAlbum || item.album || item.nome || 'Álbum sem nome'),
      banda: String(item.nomeBanda || item.banda || 'Artista não informado')
    }];
  });
  reaudicaoComparacaoChart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: comparacoes.map((item) => item.album),
      datasets: [{
        label: 'Nota Antiga - Caderno',
        data: comparacoes.map((item) => item.notaAntiga),
        backgroundColor: 'rgba(127, 140, 141, 0.78)',
        borderColor: '#7f8c8d',
        borderWidth: 1,
        borderRadius: 4
      }, {
        label: 'Nota Atual - Ré-audição',
        data: comparacoes.map((item) => item.notaAtual),
        backgroundColor: comparacoes.map((item) => `${calcularCorPorNota(item.notaAtual)}d9`),
        borderColor: comparacoes.map((item) => calcularCorPorNota(item.notaAtual)),
        borderWidth: 1,
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      devicePixelRatio: window.devicePixelRatio || 1,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: '#e5e7eb' } },
        tooltip: {
          callbacks: {
            label: (context) => {
              const item = comparacoes[context.dataIndex];
              return `${item.banda} - ${item.album} | Caderno: ${item.notaAntiga.toFixed(1)} ➔ Ré-audição: ${item.notaAtual.toFixed(1)}`;
            }
          }
        }
      },
      scales: {
        x: { stacked: false, ticks: { color: '#cbd5e1', autoSkip: true, maxRotation: 35, minRotation: 0 }, grid: { display: false }, title: { display: true, text: 'Álbuns reouvidos', color: '#e5e7eb' } },
        y: { min: 0, max: 10, ticks: { color: '#cbd5e1', stepSize: 2 }, grid: { color: 'rgba(255,255,255,0.08)' }, title: { display: true, text: 'Nota (0 a 10)', color: '#e5e7eb' } }
      }
    }
  });
}

function obterPontosComparacao(valor) {
  const [tipo, id] = valor.split(':');
  const item = reaudicoesLista.find((registro) => registro.id === id);
  if (!item) return null;
  if (tipo === 'original') {
    return {
      titulo: `${item.album} · Original`, banda: item.banda, nota: Number(item.notaOriginal),
      data: item.dataOriginal, observacoes: item.observacoesOriginal || '', tipo: 'Original'
    };
  }
  return {
    titulo: `${item.album} · Ré-audição`, banda: item.banda, nota: Number(item.nota || 0),
    data: item.dataReouvido, observacoes: item.observacoes || '', tipo: 'Ré-audição'
  };
}

function atualizarOpcoesComparador() {
  const primeiro = document.getElementById('comparar-reaudicao-a');
  const segundo = document.getElementById('comparar-reaudicao-b');
  if (!primeiro || !segundo) return;
  const options = [];
  reaudicoesLista.forEach((item) => {
    if (temNotaOriginal(item)) {
      options.push(`<option value="original:${escaparHtml(item.id)}">${escaparHtml(item.album)} · Original (${Number(item.notaOriginal).toFixed(1)})</option>`);
    }
    if (item.registroRapido && !item.integradoAlbumPrincipal) return;
    options.push(`<option value="reaudicao:${escaparHtml(item.id)}">${escaparHtml(item.album)} · ${formatarDataReaudicao(item.dataReouvido)} (${Number(item.nota || 0).toFixed(1)})</option>`);
  });
  const anteriorA = primeiro.value;
  const anteriorB = segundo.value;
  const markup = options.length ? options.join('') : '<option value="">Nenhuma audição disponível</option>';
  primeiro.innerHTML = markup;
  segundo.innerHTML = markup;
  if ([...primeiro.options].some((option) => option.value === anteriorA)) primeiro.value = anteriorA;
  if ([...segundo.options].some((option) => option.value === anteriorB)) segundo.value = anteriorB;
  if (primeiro.options.length > 1 && primeiro.value === segundo.value) segundo.selectedIndex = 1;
  renderizarComparacao();
}

function renderizarComparacao() {
  const resultado = document.getElementById('comparador-resultado');
  const a = obterPontosComparacao(document.getElementById('comparar-reaudicao-a')?.value || '');
  const b = obterPontosComparacao(document.getElementById('comparar-reaudicao-b')?.value || '');
  if (!resultado) return;
  if (!a || !b) {
    resultado.innerHTML = '<p class="empty-state">Registre ao menos uma ré-audição vinculada a um álbum para comparar.</p>';
    return;
  }
  const diferenca = b.nota - a.nota;
  const intervalo = a.data && b.data ? calcularIntervaloAudicoes(a.data, b.data) : 'Data indisponível';
  resultado.innerHTML = `
    <div class="comparador-cards">
      ${[a, b].map((item) => `<article class="comparador-card"><span class="comparador-tipo">${item.tipo}</span><h4>${escaparHtml(item.titulo)}</h4><p>${escaparHtml(item.banda || '')}</p><strong class="comparador-nota">${item.nota.toFixed(1)}</strong><time>${formatarDataReaudicao(item.data)}</time><p class="comparador-observacao">${escaparHtml(item.observacoes || 'Sem observações.')}</p></article>`).join('')}
    </div>
    <p class="comparador-resumo">Variação: <strong class="${diferenca > 0 ? 'ganho' : diferenca < 0 ? 'queda' : 'estavel'}">${diferenca > 0 ? '+' : ''}${diferenca.toFixed(1)}</strong><span>Intervalo entre as audições: ${intervalo}</span></p>`;
}

function subscribeReaudicoes() {
  if (!usuarioAtual) return;
  carregarAlbunsParaReaudicao().catch((erro) => {
    console.error('Erro ao carregar álbuns para ré-audição:', erro);
  });
  const consulta = query(collection(db, 'historico_reaudicoes'), where('userId', '==', usuarioAtual.uid));
  if (reaudicoesUnsubscribe) reaudicoesUnsubscribe();
  reaudicoesUnsubscribe = onSnapshot(consulta, (snapshot) => {
    const atuais = snapshot.docs.map((item) => normalizarDocumentoReaudicao(item.id, item.data()));
    const chavesAtuais = new Set(atuais.map((item) => `${item.colecaoDados}:${item.firestoreId}`));
    reaudicoesLista = [...atuais, ...reaudicoesLegadas.filter((item) => !chavesAtuais.has(`${item.colecaoDados}:${item.firestoreId}`))]
      .sort((a, b) => (converterDataReaudicao(b.dataReouvido)?.getTime() || 0) - (converterDataReaudicao(a.dataReouvido)?.getTime() || 0));
    renderizarReaudicoes();
    const telaDashboard = document.getElementById('sec-dashboard');
    if (telaDashboard && !telaDashboard.classList.contains('escondido')) carregarAlbuns();
  }, (erro) => {
    console.error('Erro ao acompanhar ré-audições:', erro);
    document.getElementById('lista-reaudicoes').innerHTML = '<p class="empty-state">Não foi possível carregar as ré-audições.</p>';
  });
}

async function abrirModalReaudicao() {
  try {
    await carregarAlbunsParaReaudicao();
  } catch (erro) {
    console.error('Erro ao atualizar seleção de álbuns:', erro);
  }
  document.getElementById('form-reaudicao').reset();
  document.getElementById('form-caderno-antigo').reset();
  document.getElementById('form-caderno-antigo').classList.add('escondido');
  document.getElementById('form-reaudicao').classList.remove('escondido');
  preencherSelectAlbunsReaudicao();
  document.getElementById('modal-reaudicao').classList.remove('escondido');
  document.getElementById('reaudicao-album-existente').focus();
}

document.getElementById('btn-nova-reaudicao').addEventListener('click', abrirModalReaudicao);
document.getElementById('btn-mostrar-caderno-antigo').addEventListener('click', () => {
  document.getElementById('form-reaudicao').classList.add('escondido');
  document.getElementById('form-caderno-antigo').classList.remove('escondido');
  document.getElementById('caderno-banda').focus();
});
document.getElementById('btn-voltar-selecao-caderno').addEventListener('click', () => {
  document.getElementById('form-caderno-antigo').classList.add('escondido');
  document.getElementById('form-reaudicao').classList.remove('escondido');
});
function abrirEdicaoCaderno(id) {
  const item = reaudicoesLista.find((registro) => registro.id === id);
  if (!item) return;
  document.getElementById('form-reaudicao').classList.add('escondido');
  document.getElementById('form-caderno-antigo').classList.remove('escondido');
  document.getElementById('caderno-id').value = id;
  document.getElementById('caderno-banda').value = item.bandaCaderno || item.banda || '';
  document.getElementById('caderno-album').value = item.nomeCaderno || item.album || '';
  document.getElementById('caderno-nota').value = item.notaAntiga ?? item.notaOriginal ?? item.nota ?? '';
  document.getElementById('caderno-ano').value = item.anoCaderno || item.ano || '';
  document.getElementById('caderno-capa').value = String(item.imagemCaderno || item.capa || '').startsWith('data:') ? '' : item.imagemCaderno || item.capa || '';
  document.getElementById('caderno-data-escuta').value = (converterDataReaudicao(item.dataOriginal || item.criadoEm) || new Date()).toISOString().slice(0, 10);
  document.getElementById('modal-reaudicao').classList.remove('escondido');
  document.getElementById('caderno-banda').focus();
}

function abrirEdicaoReaudicao(id) {
  const item = reaudicoesLista.find((registro) => registro.id === id);
  if (!item) return;
  prepararNovoAlbum();
  reaudicaoModoAtivo = true;
  reaudicaoEditandoId = id;
  reaudicaoAlbumOriginal = null;
  document.getElementById('album-nome').value = item.album || item.nome || '';
  document.getElementById('album-banda').value = item.banda || '';
  document.getElementById('album-ano').value = item.ano || '';
  document.getElementById('album-favorita').value = item.favorita || '';
  document.getElementById('album-subgenero').value = item.subgenero || '';
  definirQuantidadeFaixasApi(item.quantidadeFaixasApi || item.faixas?.length || null);
  document.getElementById('album-obs').value = item.observacoes || item.obs || '';
  document.getElementById('album-duracao').value = item.duracao || '';
  definirTimerAudicao(item.duracaoSegundos || 0, obterSufixoTimerReaudicao(item));
  if (String(item.capa || '').startsWith('data:image/')) {
    imagemBase64Temp = item.capa;
    document.getElementById('album-imagem').value = '';
    document.getElementById('img-preview').src = item.capa;
    document.getElementById('preview-container').classList.remove('escondido');
  } else {
    document.getElementById('album-imagem').value = item.capa || '';
  }
  containerFaixas.innerHTML = '';
  (item.faixas || []).forEach((faixa) => addLinhaFaixa(faixa.nome || '', faixa.classificacao || 'Boa', faixa));
  if (!item.faixas?.length) addLinhaFaixa();
  document.getElementById('form-titulo').textContent = `Editar ré-audição: ${item.album || item.nome || 'Álbum'}`;
  document.getElementById('btn-salvar').textContent = 'Atualizar Ré-audição';
  navegarPara('sec-novo-album');
}

document.getElementById('form-caderno-antigo').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!validarUsuarioParaSalvar()) return;
  try {
    const id = document.getElementById('caderno-id').value;
    const itemAnterior = id ? reaudicoesLista.find((registro) => registro.id === id) : null;
    const bandaCaderno = document.getElementById('caderno-banda').value.trim();
    const nomeCaderno = document.getElementById('caderno-album').value.trim();
    const duplicado = await buscarAlbumDuplicado(bandaCaderno, nomeCaderno, itemAnterior, 'caderno');
    if (duplicado) {
      mostrarToast('Este álbum já existe no seu catálogo. Use o fluxo de ré-audição.', 'erro');
      return;
    }
    const arquivo = document.getElementById('caderno-capa-arquivo');
    const imagem = await lerCapaCadernoCompactada(arquivo);
    const notaAntiga = Number(document.getElementById('caderno-nota').value);
    const dataEscutaInput = document.getElementById('caderno-data-escuta').value;
    const dataEscuta = dataEscutaInput
      ? new Date(`${dataEscutaInput}T12:00:00`).toISOString()
      : new Date().toISOString();
    const editandoCaderno = Boolean(id);
    const imagemFinal = imagem || document.getElementById('caderno-capa').value.trim() || itemAnterior?.imagemCaderno || itemAnterior?.capa || '';
    const dados = {
      origem: 'caderno_antigo',
      userId: usuarioAtual.uid,
      bandaCaderno: document.getElementById('caderno-banda').value.trim(),
      nomeCaderno: document.getElementById('caderno-album').value.trim(),
      imagemCaderno: imagemFinal,
      anoCaderno: Number(document.getElementById('caderno-ano').value) || null,
      notaAntiga,
      ...(itemAnterior?.integradoAlbumPrincipal ? { notaOriginal: notaAntiga } : { notaOriginal: notaAntiga, banda: document.getElementById('caderno-banda').value.trim(), nome: document.getElementById('caderno-album').value.trim(), imagem: imagemFinal, ano: Number(document.getElementById('caderno-ano').value) || null, dataReouvido: dataEscuta }),
      dataOriginal: dataEscuta,
      atualizadoEm: serverTimestamp()
    };
    if (id) {
      await updateDoc(itemAnterior ? obterRefReaudicao(itemAnterior) : doc(db, 'historico_reaudicoes', id), dados);
    } else {
      await addDoc(collection(db, 'historico_reaudicoes'), {
        ...dados,
        banda: dados.bandaCaderno,
        nome: dados.nomeCaderno,
        imagem: imagemFinal,
        ano: dados.anoCaderno,
        dataReouvido: dataEscuta,
        criadoEm: serverTimestamp(),
        integradoAlbumPrincipal: false,
        registroRapido: true
      });
    }
    document.getElementById('form-caderno-antigo').reset();
    document.getElementById('form-caderno-antigo').classList.add('escondido');
    document.getElementById('form-reaudicao').classList.remove('escondido');
    if (editandoCaderno) document.getElementById('modal-reaudicao').classList.add('escondido');
    mostrarToast(editandoCaderno ? 'Caderno Antigo atualizado.' : 'Registro salvo no Caderno Antigo.');
    carregarAlbunsParaReaudicao().catch((erro) => console.error('Falha ao atualizar catálogo após salvar Caderno:', erro));
  } catch (erro) {
    console.error('Erro ao salvar no Caderno Antigo:', erro);
    const mensagem = erro?.code === 'permission-denied'
      ? 'O Firestore negou a gravação. Confira as regras publicadas para historico_reaudicoes.'
      : erro?.code === 'resource-exhausted'
        ? 'A imagem ainda excede o limite aceito pelo Firestore.'
        : 'Não foi possível salvar no Caderno Antigo.';
    mostrarToast(mensagem, 'erro');
  }
});

document.getElementById('form-reaudicao').addEventListener('submit', (event) => {
  event.preventDefault();
  const fonteSelecionada = obterFonteReaudicao(document.getElementById('reaudicao-album-existente').value);
  document.getElementById('modal-reaudicao').classList.add('escondido');
  iniciarAvaliacaoCompleta(fonteSelecionada);
});

document.getElementById('lista-reaudicoes').addEventListener('click', async (event) => {
  const editarCaderno = event.target.closest('[data-caderno-editar]');
  const excluirCaderno = event.target.closest('[data-caderno-excluir]');
  const editarReaudicao = event.target.closest('[data-reaudicao-editar]');
  const excluirReaudicao = event.target.closest('[data-reaudicao-excluir]');
  const editarOriginal = event.target.closest('[data-original-editar]');
  const excluirOriginal = event.target.closest('[data-original-excluir]');

  if (editarCaderno) return abrirEdicaoCaderno(editarCaderno.dataset.cadernoEditar);
  if (editarReaudicao) return abrirEdicaoReaudicao(editarReaudicao.dataset.reaudicaoEditar);
  if (editarOriginal) return window.editarAlbum(editarOriginal.dataset.originalEditar);

  try {
    if (excluirCaderno) {
      const item = reaudicoesLista.find((registro) => registro.id === excluirCaderno.dataset.cadernoExcluir);
      if (!item) return;
      if (item.integradoAlbumPrincipal) {
        const manterReaudicao = confirm('Excluir o Caderno Antigo e manter a Ré-audição como escuta avulsa, removendo a comparação?');
        if (!manterReaudicao) return;
        await updateDoc(obterRefReaudicao(item), {
          origem: 'avaliacao_manual',
          nomeCaderno: null,
          bandaCaderno: null,
          imagemCaderno: null,
          anoCaderno: null,
          notaOriginal: null,
          notaAntiga: null,
          dataOriginal: null,
          albumIdOriginal: null,
          registroRapido: false,
          integradoAlbumPrincipal: true,
          atualizadoEm: serverTimestamp()
        });
      } else {
        if (!confirm('Excluir este registro do Caderno Antigo?')) return;
        await deleteDoc(obterRefReaudicao(item));
      }
      mostrarToast('Registro do Caderno atualizado.');
      return;
    }

    if (excluirReaudicao) {
      const item = reaudicoesLista.find((registro) => registro.id === excluirReaudicao.dataset.reaudicaoExcluir);
      if (!item || !confirm('Excluir somente esta Ré-audição?')) return;
      if (item.origem === 'caderno_antigo' && item.integradoAlbumPrincipal) {
        await updateDoc(obterRefReaudicao(item), {
          nome: item.nomeCaderno || item.album,
          banda: item.bandaCaderno || item.banda,
          imagem: item.imagemCaderno || item.capa || '',
          ano: item.anoCaderno || item.ano || null,
          media: null,
          somaNotas: null,
          nmp: null,
          faixas: [],
          obs: '',
          favorita: '',
          duracao: '',
          duracaoSegundos: 0,
          notaOriginal: item.notaAntiga,
          dataOriginal: item.dataOriginal,
          dataReouvido: item.dataOriginal,
          registroRapido: true,
          integradoAlbumPrincipal: false,
          atualizadoEm: serverTimestamp()
        });
      } else {
        await deleteDoc(obterRefReaudicao(item));
      }
      mostrarToast('Ré-audição removida; o registro original foi preservado.');
      return;
    }

    if (excluirOriginal) {
      const item = reaudicoesLista.find((registro) => registro.albumIdOriginal === excluirOriginal.dataset.originalExcluir);
      if (!item || !confirm('Excluir o álbum original de Meus Álbuns e manter a Ré-audição como escuta avulsa?')) return;
      await deleteDoc(doc(db, 'albuns', item.albumIdOriginal));
      await updateDoc(obterRefReaudicao(item), {
        origem: 'avaliacao_manual',
        notaOriginal: null,
        notaAntiga: null,
        dataOriginal: null,
        albumIdOriginal: null,
        integradoAlbumPrincipal: true,
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Álbum original removido e comparação desvinculada.');
    }
  } catch (erro) {
    console.error('Erro ao atualizar registros de audição:', erro);
    mostrarToast('Não foi possível concluir a ação.', 'erro');
  }
});

document.getElementById('btn-comparar-reaudicoes').addEventListener('click', () => {
  atualizarOpcoesComparador();
  document.getElementById('modal-comparar-reaudicoes').classList.remove('escondido');
});
['comparar-reaudicao-a', 'comparar-reaudicao-b'].forEach((id) => {
  document.getElementById(id).addEventListener('change', renderizarComparacao);
});
document.querySelectorAll('[data-fechar-modal]').forEach((botao) => {
  botao.addEventListener('click', () => document.getElementById(botao.dataset.fecharModal)?.classList.add('escondido'));
});
['modal-reaudicao', 'modal-comparar-reaudicoes'].forEach((id) => {
  document.getElementById(id).addEventListener('click', (event) => {
    if (event.target.id === id) event.currentTarget.classList.add('escondido');
  });
});

// OBSERVAÇÕES
function subscribeObservacoes() {
  if (!usuarioAtual) return;

  const q = query(
    collection(db, 'viagens'),
    where('categoria', '==', 'observacao'),
    where('userId', '==', usuarioAtual.uid)
  );

  if (observacoesUnsubscribe) observacoesUnsubscribe();

  observacoesUnsubscribe = onSnapshot(q, (snapshot) => {
    const lista = [];
    snapshot.forEach((item) => lista.push({ id: item.id, ...item.data() }));
    lista.sort((a, b) => {
      const aa = a.atualizadoEm && a.atualizadoEm.toDate ? a.atualizadoEm.toDate() : new Date(a.atualizadoEm || 0);
      const bb = b.atualizadoEm && b.atualizadoEm.toDate ? b.atualizadoEm.toDate() : new Date(b.atualizadoEm || 0);
      return bb - aa;
    });

    const container = document.getElementById('lista-observacoes');
    if (!container) return;
    if (!lista.length) {
      container.innerHTML = '<p class="empty-state">Nenhuma anotação cadastrada.</p>';
      return;
    }

    container.innerHTML = lista.map((nota) => `
      <div class="nota-card">
        <h3>${nota.titulo || 'Sem título'}</h3>
        <p class="nota-meta">Atualizado em ${formatarDataHora(nota.atualizadoEm)}</p>
        <div class="nota-conteudo">
          <p>${(nota.conteudo || '').replace(/\n/g, '<br>')}</p>
        </div>
        <div class="card-acoes">
          <button type="button" class="btn-alerta" data-obs-editar="${nota.id}">Editar</button>
          <button type="button" class="btn-perigo" data-obs-excluir="${nota.id}">Excluir</button>
        </div>
      </div>
    `).join('');
  });
}

document.getElementById('btn-nova-observacao').addEventListener('click', () => {
  document.getElementById('form-observacao').reset();
  document.getElementById('obs-id').value = '';
  controlarFormularioRecolhivel('form-observacao', true);
  document.getElementById('obs-titulo').focus();
});

document.getElementById('btn-cancelar-observacao').addEventListener('click', () => {
  document.getElementById('form-observacao').reset();
  document.getElementById('obs-id').value = '';
  controlarFormularioRecolhivel('form-observacao', false);
});

document.getElementById('form-observacao').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!validarUsuarioParaSalvar()) return;

  const usuarioAtivo = obterUsuarioAtivo();
  const id = document.getElementById('obs-id').value;
  const tituloInformado = document.getElementById('obs-titulo').value;
  const titulo = tituloInformado.trim() || 'Sem título';
  const conteudo = document.getElementById('obs-conteudo').value;

  if (!conteudo.trim()) {
    return mostrarToast('Preencha título e conteúdo da anotação.', 'erro');
  }

  try {
    if (id) {
      const docSnap = await getDoc(doc(db, 'viagens', id));
      await updateDoc(doc(db, 'viagens', id), {
        titulo,
        conteudo,
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Anotação atualizada!');
    } else {
      await addDoc(collection(db, 'viagens'), {
        categoria: 'observacao',
        titulo,
        conteudo,
        userId: usuarioAtivo.uid,
        realizado: false,
        realizadaEm: null,
        criadoEm: serverTimestamp(),
        atualizadoEm: serverTimestamp()
      });
      mostrarToast('Anotação salva!');
    }

    document.getElementById('form-observacao').reset();
    document.getElementById('obs-id').value = '';
    controlarFormularioRecolhivel('form-observacao', false);
  } catch (erro) {
    console.error('Erro ao salvar observação:', erro);
    mostrarToast('Erro ao salvar observação.', 'erro');
  }
});

document.getElementById('lista-observacoes').addEventListener('click', async (event) => {
  const editarId = event.target.dataset.obsEditar;
  const excluirId = event.target.dataset.obsExcluir;

  if (editarId) {
    const docSnap = await getDoc(doc(db, 'viagens', editarId));
    const dados = docSnap.data();
    if (!dados) return;
    document.getElementById('obs-id').value = editarId;
    document.getElementById('obs-titulo').value = dados.titulo || '';
    document.getElementById('obs-conteudo').value = dados.conteudo || '';
    controlarFormularioRecolhivel('form-observacao', true);
    document.getElementById('obs-titulo').focus();
  }

  if (excluirId) {
    if (confirm('Excluir esta anotação?')) {
      await deleteDoc(doc(db, 'viagens', excluirId));
      mostrarToast('Anotação excluída!');
    }
  }

});

// UPLOAD DE IMAGEM
document.getElementById('album-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) {
    const reader = new FileReader();
    reader.onload = function(evt) {
      const img = new Image();
      img.onload = function() {
        const canvasImg = document.createElement('canvas');
        const MAX_WIDTH = 600;
        let scale = MAX_WIDTH / img.width;
        if (scale > 1) scale = 1;

        canvasImg.width = img.width * scale;
        canvasImg.height = img.height * scale;

        const ctxImg = canvasImg.getContext('2d');
        ctxImg.drawImage(img, 0, 0, canvasImg.width, canvasImg.height);

        imagemBase64Temp = canvasImg.toDataURL('image/jpeg', 0.8);
        document.getElementById('img-preview').src = imagemBase64Temp;
        document.getElementById('preview-container').classList.remove('escondido');
        document.getElementById('album-imagem').value = ''; 
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(file);
  }
});

// FAIXAS DINÂMICAS
const containerFaixas = document.getElementById('container-faixas');
document.getElementById('btn-add-faixa').addEventListener('click', () => addLinhaFaixa());
document.getElementById('btn-add-faixa-final').addEventListener('click', () => addLinhaFaixa());

function formatarDuracao(segundos) {
  const horas = Math.floor(segundos / 3600).toString().padStart(2, '0');
  const minutos = Math.floor((segundos % 3600) / 60).toString().padStart(2, '0');
  const segundosRestantes = Math.floor(segundos % 60).toString().padStart(2, '0');
  return `${horas}:${minutos}:${segundosRestantes}`;
}

function converterDuracaoParaSegundos(valor, fallback = 0) {
  const texto = String(valor ?? '').trim().toLowerCase();
  if (!texto) return Number(fallback) || 0;

  if (texto.includes(':')) {
    const partes = texto.split(':').map((parte) => Number(parte.replace(',', '.')) || 0);
    if (partes.length === 3) return Math.max(0, Math.round(partes[0] * 3600 + partes[1] * 60 + partes[2]));
    if (partes.length === 2) return Math.max(0, Math.round(partes[0] * 60 + partes[1]));
  }

  const unidades = [...texto.matchAll(/(\d+(?:[.,]\d+)?)\s*(h|hora?s?|m|minuto?s?|s|segundo?s?)/gi)];
  if (unidades.length) {
    return Math.max(0, Math.round(unidades.reduce((total, [, numero, unidade]) => {
      const valorNumerico = Number(numero.replace(',', '.')) || 0;
      if (unidade.startsWith('h')) return total + valorNumerico * 3600;
      if (unidade.startsWith('m')) return total + valorNumerico * 60;
      return total + valorNumerico;
    }, 0)));
  }

  const numero = Number(texto.replace(',', '.'));
  return Number.isFinite(numero) && numero > 0 ? Math.round(numero * 60) : 0;
}

function obterUsuarioTimerId() {
  return usuarioAtual?.uid || auth.currentUser?.uid || 'anonimo';
}

function obterChaveTimerStorage(timerId = timerAudicaoId) {
  return `musicbox:timer:${obterUsuarioTimerId()}:${timerId}`;
}

function obterChaveRascunhoTimer() {
  return `musicbox:timer-rascunho:${obterUsuarioTimerId()}`;
}

function obterSufixoTimerReaudicao(item) {
  if (item.albumIdOriginal) return `album:${item.albumIdOriginal}`;
  const colecao = item.colecaoDados || 'historico_reaudicoes';
  const id = item.firestoreId || item.id;
  return item.origem === 'caderno_antigo'
    ? `album:caderno:${colecao}:${id}`
    : `album:reaudicao:${colecao}:${id}`;
}

function obterIdRascunhoTimer() {
  try {
    let id = localStorage.getItem(obterChaveRascunhoTimer());
    if (!id) {
      id = `rascunho-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(obterChaveRascunhoTimer(), id);
    }
    return id;
  } catch (erro) {
    return `rascunho-${obterUsuarioTimerId()}`;
  }
}

function gravarTimerAudicao() {
  if (!timerAudicaoId) return;
  try {
    localStorage.setItem(obterChaveTimerStorage(), JSON.stringify({
      elapsedSeconds: timerAudicaoBaseSegundos,
      startedAt: timerAudicaoIniciadoEm
    }));
  } catch (erro) {
    console.warn('Não foi possível persistir o cronômetro localmente.', erro);
  }
}

function atualizarTempoDecorridoTimer() {
  timerAudicaoSegundos = timerAudicaoBaseSegundos + (timerAudicaoIniciadoEm
    ? Math.max(0, Math.floor((Date.now() - timerAudicaoIniciadoEm) / 1000))
    : 0);
  atualizarDisplayTimer();
}

function iniciarIntervaloTimer() {
  if (timerAudicaoIntervalo) return;
  timerAudicaoIntervalo = window.setInterval(atualizarTempoDecorridoTimer, 1000);
}

function selecionarTimerAudicao(timerId, fallbackSegundos = 0) {
  const proximoId = timerId || obterIdRascunhoTimer();
  if (timerAudicaoId === proximoId) {
    if (timerAudicaoIniciadoEm) iniciarIntervaloTimer();
    atualizarTempoDecorridoTimer();
    return;
  }
  if (timerAudicaoIntervalo) {
    atualizarTempoDecorridoTimer();
    timerAudicaoBaseSegundos = timerAudicaoSegundos;
    timerAudicaoIniciadoEm = null;
    window.clearInterval(timerAudicaoIntervalo);
    timerAudicaoIntervalo = null;
    gravarTimerAudicao();
  }

  timerAudicaoId = proximoId;
  timerAudicaoBaseSegundos = Math.max(0, Number(fallbackSegundos) || 0);
  timerAudicaoIniciadoEm = null;
  try {
    const salvo = JSON.parse(localStorage.getItem(obterChaveTimerStorage()) || 'null');
    if (salvo) {
      timerAudicaoBaseSegundos = Math.max(0, Number(salvo.elapsedSeconds) || 0);
      timerAudicaoIniciadoEm = Number(salvo.startedAt) || null;
    }
  } catch (erro) {
    console.warn('Estado salvo do cronômetro inválido; usando o tempo do álbum.', erro);
  }
  if (timerAudicaoId.startsWith('rascunho-')) {
    try { localStorage.setItem(obterChaveRascunhoTimer(), timerAudicaoId); } catch {}
  }
  if (timerAudicaoIniciadoEm) iniciarIntervaloTimer();
  atualizarTempoDecorridoTimer();
}

function migrarTimerAudicao(novoId) {
  atualizarTempoDecorridoTimer();
  const idAntigo = timerAudicaoId;
  const chaveAntiga = obterChaveTimerStorage();
  const estado = { elapsedSeconds: timerAudicaoSegundos, startedAt: timerAudicaoIniciadoEm };
  timerAudicaoId = novoId;
  timerAudicaoBaseSegundos = estado.elapsedSeconds;
  try {
    localStorage.setItem(obterChaveTimerStorage(), JSON.stringify(estado));
    if (chaveAntiga !== obterChaveTimerStorage()) localStorage.removeItem(chaveAntiga);
    if (String(idAntigo || '').startsWith('rascunho-') && localStorage.getItem(obterChaveRascunhoTimer()) === idAntigo) {
      localStorage.removeItem(obterChaveRascunhoTimer());
    }
  } catch (erro) {
    console.warn('Não foi possível associar o cronômetro ao ID salvo.', erro);
  }
}

function limparTimerRascunhoSalvo() {
  try {
    const rascunho = localStorage.getItem(obterChaveRascunhoTimer());
    if (rascunho) localStorage.removeItem(obterChaveTimerStorage(rascunho));
    localStorage.removeItem(obterChaveRascunhoTimer());
  } catch (erro) {
    console.warn('Não foi possível limpar o cronômetro do rascunho.', erro);
  }
}

function atualizarDisplayTimer() {
  const display = document.getElementById('audicao-tempo');
  const duracaoFormatada = formatarDuracao(timerAudicaoSegundos);
  if (display) display.textContent = duracaoFormatada;
  const campoDuracao = document.getElementById('album-duracao');
  if (campoDuracao && timerAudicaoSegundos > 0) campoDuracao.value = duracaoFormatada;
}

function iniciarTimerAudicao() {
  if (!timerAudicaoId) selecionarTimerAudicao(obterIdRascunhoTimer());
  if (!timerAudicaoIniciadoEm) {
    timerAudicaoBaseSegundos = timerAudicaoSegundos;
    timerAudicaoIniciadoEm = Date.now();
    gravarTimerAudicao();
  }
  iniciarIntervaloTimer();
  atualizarTempoDecorridoTimer();
}

function pausarTimerAudicao() {
  if (!timerAudicaoIniciadoEm && !timerAudicaoIntervalo) return;
  atualizarTempoDecorridoTimer();
  timerAudicaoBaseSegundos = timerAudicaoSegundos;
  timerAudicaoIniciadoEm = null;
  if (timerAudicaoIntervalo) window.clearInterval(timerAudicaoIntervalo);
  timerAudicaoIntervalo = null;
  gravarTimerAudicao();
}

function resetarTimerAudicao() {
  pausarTimerAudicao();
  timerAudicaoBaseSegundos = 0;
  timerAudicaoSegundos = 0;
  timerAudicaoIniciadoEm = null;
  if (timerAudicaoId) {
    try { localStorage.removeItem(obterChaveTimerStorage()); } catch {}
  }
  atualizarDisplayTimer();
  const campoDuracao = document.getElementById('album-duracao');
  if (campoDuracao) campoDuracao.value = '';
}

function definirTimerAudicao(segundos = 0, timerId = null) {
  const id = timerId
    ? (String(timerId).startsWith('album:') ? String(timerId) : `album:${timerId}`)
    : document.getElementById('album-id')?.value ? `album:${document.getElementById('album-id').value}` : obterIdRascunhoTimer();
  selecionarTimerAudicao(id, segundos);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && timerAudicaoIniciadoEm) atualizarTempoDecorridoTimer();
});
window.addEventListener('pageshow', () => {
  if (timerAudicaoIniciadoEm) atualizarTempoDecorridoTimer();
});
window.addEventListener('pagehide', gravarTimerAudicao);

document.getElementById('btn-timer-iniciar').addEventListener('click', iniciarTimerAudicao);
document.getElementById('btn-timer-pausar').addEventListener('click', pausarTimerAudicao);
document.getElementById('btn-timer-resetar').addEventListener('click', resetarTimerAudicao);
document.getElementById('btn-cancelar-album').addEventListener('click', () => {
  const telaRetorno = reaudicaoModoAtivo ? 'sec-reaudicoes' : 'sec-dashboard';
  prepararNovoAlbum();
  navegarPara(telaRetorno);
});

function addLinhaFaixa(nome = '', nota = 'Boa', opcoes = {}) {
  const div = document.createElement('div');
  div.className = 'linha-faixa';
  const nomeInicial = nome || `Faixa ${containerFaixas.children.length + 1}`;
  const downloadMarcado = Boolean(opcoes.baixar || opcoes.downloadUrl);
  const favoritaInicial = Boolean(opcoes.favorita) && !containerFaixas.querySelector('.faixa-favorita:checked');
  const ehNomePadrao = !nome || /^Faixa \d+$/.test(nomeInicial);
  div.dataset.nomePadrao = ehNomePadrao ? 'true' : 'false';
  div.innerHTML = `
    <input type="text" placeholder="Faixa ${containerFaixas.children.length + 1}" value="${escaparHtml(nomeInicial)}" class="faixa-nome" aria-label="Nome da faixa">
    <select class="faixa-nota">
      ${Object.keys(PESO_NOTAS).map(k => `<option value="${k}" ${k === nota ? 'selected' : ''}>${k} (${PESO_NOTAS[k]})</option>`).join('')}
    </select>
    <button type="button" onclick="removerLinhaFaixa(this)" class="btn-perigo" aria-label="Remover faixa">X</button>
    <div class="faixa-opcoes">
      <label><input type="checkbox" class="faixa-favorita" ${favoritaInicial ? 'checked' : ''}> Favorita</label>
      <label><input type="checkbox" class="faixa-desconsiderar" ${opcoes.desconsiderarMedia ? 'checked' : ''}> Desconsiderar da média</label>
      <label class="faixa-download-toggle">
        <input type="checkbox" class="faixa-download" ${downloadMarcado ? 'checked' : ''}>
        <span>Baixar música / Marcar para download</span>
      </label>
    </div>
  `;
  div.querySelector('.faixa-nome').addEventListener('input', (event) => {
    div.dataset.nomePadrao = event.target.value.trim() === '' || /^Faixa \d+$/.test(event.target.value.trim()) ? 'true' : 'false';
  });
  div.querySelector('.faixa-favorita').addEventListener('change', (event) => {
    if (event.target.checked) {
      containerFaixas.querySelectorAll('.faixa-favorita').forEach((checkbox) => {
        if (checkbox !== event.target) checkbox.checked = false;
      });
    }
  });
  containerFaixas.appendChild(div);
  div.addEventListener('input', atualizarNotaParcialAlbum);
  div.addEventListener('change', atualizarNotaParcialAlbum);
  atualizarNotaParcialAlbum();
}

function atualizarNotaParcialAlbum() {
  const linhasValidas = [...containerFaixas.querySelectorAll('.linha-faixa')]
    .filter((linha) => !linha.querySelector('.faixa-desconsiderar').checked);
  const soma = linhasValidas.reduce((total, linha) => total + (PESO_NOTAS[linha.querySelector('.faixa-nota').value] || 0), 0);
  const media = linhasValidas.length ? soma / linhasValidas.length : 0;
  const indicador = document.getElementById('nota-parcial-album');
  if (indicador) indicador.textContent = `Nota parcial: ${media.toFixed(1)} · ${linhasValidas.length} faixa(s)`;
}

function renumerarFaixasPadrao() {
  Array.from(containerFaixas.children).forEach((linha, index) => {
    const input = linha.querySelector('.faixa-nome');
    if (linha.dataset.nomePadrao === 'true' && input) {
      input.value = `Faixa ${index + 1}`;
      input.placeholder = `Faixa ${index + 1}`;
    }
  });
}

window.removerLinhaFaixa = function(botao) {
  botao.closest('.linha-faixa')?.remove();
  renumerarFaixasPadrao();
  atualizarNotaParcialAlbum();
};

function criarIdDocumentoFavoritosBanda(banda) {
  const chave = normalizarTexto(banda) || String(banda || 'banda').toLowerCase().trim();
  let hash = 0;
  for (let indice = 0; indice < chave.length; indice += 1) {
    hash = (Math.imul(hash, 31) + chave.charCodeAt(indice)) | 0;
  }
  const slug = chave.replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 80) || 'banda';
  return `${slug}_${(hash >>> 0).toString(36)}`;
}

async function registrarHistoricoMudancaMusicaFavorita({ banda, album, anterior, atual }) {
  const musicaAnterior = String(anterior || '').trim();
  const musicaAtual = String(atual || '').trim();
  if (!usuarioAtual || !banda || !album || musicaAnterior === musicaAtual) return;
  const acao = !musicaAnterior ? 'marcada' : !musicaAtual ? 'removida' : 'alterada';
  await addDoc(collection(db, 'usuarios', usuarioAtual.uid, 'historico_favoritos_bandas'), {
    userId: usuarioAtual.uid,
    banda,
    album,
    tipo: 'musica',
    acao,
    musicaAnterior,
    musicaAtual,
    dataLocal: new Date().toISOString(),
    criadoEm: serverTimestamp()
  });
}

async function salvarFavoritoAlbumBanda(banda, album, favoritoAtual) {
  if (!usuarioAtual) throw new Error('sessao-expirada');
  const uid = usuarioAtual.uid;
  const referencia = doc(db, 'usuarios', uid, 'favoritos_bandas', criarIdDocumentoFavoritosBanda(banda));
  const referenciaLog = doc(collection(db, 'usuarios', uid, 'historico_favoritos_bandas'));
  const chaveAlbum = normalizarTexto(album);
  const dataLocal = new Date().toISOString();

  return runTransaction(db, async (transacao) => {
    const snapshot = await transacao.get(referencia);
    const dados = snapshot.exists() ? snapshot.data() : {};
    const favoritos = Array.isArray(dados.favoritos) ? [...dados.favoritos] : [];
    const indiceAtual = favoritos.findIndex((item) => item.chave === chaveAlbum);

    if (indiceAtual >= 0) {
      if (!favoritoAtual) return { alterado: false, favorito: true };
      favoritos.splice(indiceAtual, 1);
      transacao.set(referencia, {
        ...dados,
        userId: uid,
        banda,
        favoritos,
        atualizadoEm: serverTimestamp()
      });
      transacao.set(referenciaLog, {
        userId: uid,
        banda,
        album,
        tipo: 'album',
        acao: 'desmarcado',
        dataLocal,
        criadoEm: serverTimestamp()
      });
      return { alterado: true, favorito: false };
    }

    if (favoritoAtual) return { alterado: false, favorito: false };
    if (favoritos.length >= 2) throw new Error('limite-favoritos-banda');
    favoritos.push({ chave: chaveAlbum, nome: album });
    transacao.set(referencia, {
      ...dados,
      userId: uid,
      banda,
      favoritos,
      atualizadoEm: serverTimestamp()
    });
    transacao.set(referenciaLog, {
      userId: uid,
      banda,
      album,
      tipo: 'album',
      acao: 'marcado',
      dataLocal,
      criadoEm: serverTimestamp()
    });
    return { alterado: true, favorito: true };
  });
}

function obterOpcoesMusicasBanda(albuns) {
  const musicas = new Map();
  albuns.forEach((album) => {
    const nomeAlbum = String(album.nome || '').trim();
    const nomes = [
      ...(Array.isArray(album.faixas) ? album.faixas.map((faixa) => typeof faixa === 'string' ? faixa : faixa?.nome) : []),
      album.favorita
    ];
    nomes.forEach((nome) => {
      const musica = String(nome || '').trim();
      if (!musica || !nomeAlbum) return;
      const chave = `${normalizarTexto(musica)}::${normalizarTexto(nomeAlbum)}`;
      if (!musicas.has(chave)) musicas.set(chave, { musica, album: nomeAlbum });
    });
  });
  return [...musicas.values()];
}

function lerMusicaFavoritaGeralBanda(dados = {}) {
  const musica = dados.musicaFavoritaGeral;
  return musica && typeof musica === 'object'
    ? { musica: String(musica.musica || '').trim(), album: String(musica.album || '').trim() }
    : { musica: '', album: '' };
}

function abrirEditorMusicaFavoritaGeralBanda(banda) {
  const formulario = document.getElementById('banda-musica-geral-form');
  const atual = banda.musicaFavoritaGeral || { musica: '', album: '' };
  const opcoesAlbum = [...new Set(banda.albuns.map((album) => String(album.nome || '').trim()).filter(Boolean))];
  musicasRapidasBandaAtual = obterOpcoesMusicasBanda(banda.albuns);
  formulario.dataset.banda = banda.nome;
  formulario.reset();
  document.getElementById('banda-musica-geral-band-label').textContent = banda.nome;
  document.getElementById('banda-musica-geral-rapida').innerHTML = `<option value="">Escolha uma música e seu álbum</option>${musicasRapidasBandaAtual.map((item, indice) => `<option value="${indice}">${escaparHtml(item.musica)} · ${escaparHtml(item.album)}</option>`).join('')}`;
  document.getElementById('banda-musica-geral-albuns').innerHTML = opcoesAlbum.map((album) => `<option value="${escaparHtml(album)}"></option>`).join('');
  document.getElementById('banda-musica-geral-nome').value = atual.musica;
  document.getElementById('banda-musica-geral-album').value = atual.album;
  document.getElementById('banda-musica-geral-status').textContent = '';
  const modal = document.getElementById('banda-musica-geral-modal');
  modal.showModal();
  document.getElementById('banda-musica-geral-nome').focus({ preventScroll: true });
}

async function salvarMusicaFavoritaGeralBanda(banda, musica, album) {
  if (!usuarioAtual) throw new Error('sessao-expirada');
  const uid = usuarioAtual.uid;
  const referencia = doc(db, 'usuarios', uid, 'favoritos_bandas', criarIdDocumentoFavoritosBanda(banda));
  const referenciaLog = doc(collection(db, 'usuarios', uid, 'historico_favoritos_bandas'));
  const dataLocal = new Date().toISOString();
  return runTransaction(db, async (transacao) => {
    const snapshot = await transacao.get(referencia);
    const dados = snapshot.exists() ? snapshot.data() : {};
    const favoritos = Array.isArray(dados.favoritos) ? dados.favoritos : [];
    const anterior = lerMusicaFavoritaGeralBanda(dados);
    if (anterior.musica === musica && anterior.album === album) return { alterado: false };
    transacao.set(referencia, {
      ...dados,
      userId: uid,
      banda,
      favoritos,
      musicaFavoritaGeral: { musica, album },
      atualizadoEm: serverTimestamp()
    });
    transacao.set(referenciaLog, {
      userId: uid,
      banda,
      album,
      albumAnterior: anterior.album,
      albumAtual: album,
      musicaAnterior: anterior.musica,
      musicaAtual: musica,
      tipo: 'musica_banda',
      acao: anterior.musica ? 'alterada' : 'marcada',
      dataLocal,
      criadoEm: serverTimestamp()
    });
    return { alterado: true };
  });
}

function descreverEventoFavoritoBanda(evento) {
  if (evento.tipo === 'musica_banda') {
    const mudanca = evento.acao === 'marcada' ? 'definida como' : 'alterada para';
    return `Música favorita geral da banda ${mudanca} "${evento.musicaAtual}" (Álbum: ${evento.albumAtual || 'não informado'})`;
  }
  const album = `álbum "${evento.album || 'Sem título'}"`;
  if (evento.tipo === 'musica') {
    if (evento.acao === 'marcada') return `Música "${evento.musicaAtual}" marcada como favorita no ${album}`;
    if (evento.acao === 'removida') return `Música favorita "${evento.musicaAnterior}" removida do ${album}`;
    return `Música favorita alterada${evento.musicaAnterior ? ` de "${evento.musicaAnterior}"` : ''} para "${evento.musicaAtual}" no ${album}`;
  }
  return `Álbum "${evento.album || 'Sem título'}" ${evento.acao === 'marcado' ? 'marcado como favorito' : 'removido dos favoritos'}`;
}

function formatarDataHoraFavoritoBanda(valor) {
  if (!valor) return 'Sem data';
  const data = typeof valor.toDate === 'function' ? valor.toDate() : new Date(valor);
  if (Number.isNaN(data.getTime())) return 'Sem data';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }).format(data);
}

document.getElementById('lista-bandas')?.addEventListener('click', async (event) => {
  const historicoBotao = event.target.closest('[data-banda-historico-toggle]');
  if (historicoBotao) {
    const painel = document.getElementById(historicoBotao.getAttribute('aria-controls'));
    if (painel) {
      painel.hidden = !painel.hidden;
      historicoBotao.setAttribute('aria-expanded', String(!painel.hidden));
    }
    return;
  }

  const musicaGeralBotao = event.target.closest('[data-banda-musica-geral-open]');
  if (musicaGeralBotao) {
    const banda = bandasDadosAtuais.get(normalizarTexto(musicaGeralBotao.dataset.banda));
    if (!banda) {
      mostrarToast('Não foi possível carregar os dados desta banda.', 'erro');
      return;
    }
    abrirEditorMusicaFavoritaGeralBanda(banda);
    return;
  }

  const favoritoBotao = event.target.closest('[data-banda-favorito]');
  if (!favoritoBotao) return;
  const banda = favoritoBotao.dataset.banda;
  const album = favoritoBotao.dataset.album;
  const favoritoAtual = favoritoBotao.getAttribute('aria-pressed') === 'true';
  favoritoBotao.disabled = true;
  try {
    const resultado = await salvarFavoritoAlbumBanda(banda, album, favoritoAtual);
    if (!resultado.alterado) {
      if (resultado.favorito !== favoritoAtual) await carregarBandas();
      return;
    }
    mostrarToast(resultado.favorito ? `"${album}" marcado como favorito de ${banda}.` : `"${album}" removido dos favoritos de ${banda}.`);
    await carregarBandas();
  } catch (erro) {
    if (erro.message === 'limite-favoritos-banda') {
      mostrarToast('Cada banda pode ter no máximo 2 álbuns favoritos. Desmarque um para escolher outro.', 'aviso');
    } else {
      console.error('Erro ao atualizar álbum favorito da banda:', erro);
      mostrarToast('Não foi possível atualizar o álbum favorito.', 'erro');
    }
  } finally {
    if (favoritoBotao.isConnected) favoritoBotao.disabled = false;
  }
});

document.getElementById('banda-musica-geral-rapida').addEventListener('change', (event) => {
  if (event.target.value === '') return;
  const indice = Number(event.target.value);
  if (!Number.isInteger(indice) || !musicasRapidasBandaAtual[indice]) return;
  const escolha = musicasRapidasBandaAtual[indice];
  document.getElementById('banda-musica-geral-nome').value = escolha.musica;
  document.getElementById('banda-musica-geral-album').value = escolha.album;
});

document.getElementById('banda-musica-geral-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formulario = event.currentTarget;
  const botao = document.getElementById('banda-musica-geral-salvar');
  const banda = formulario.dataset.banda;
  const musica = document.getElementById('banda-musica-geral-nome').value.trim();
  const album = document.getElementById('banda-musica-geral-album').value.trim();
  const status = document.getElementById('banda-musica-geral-status');
  if (!banda || !musica || !album) {
    status.textContent = 'Informe o nome da música e o álbum.';
    return;
  }
  botao.disabled = true;
  botao.setAttribute('aria-busy', 'true');
  botao.textContent = 'Salvando…';
  status.textContent = 'Salvando música favorita e registrando no histórico…';
  try {
    const resultado = await salvarMusicaFavoritaGeralBanda(banda, musica, album);
    if (!resultado.alterado) {
      mostrarToast('Essa já é a música favorita geral da banda.');
    } else {
      mostrarToast('Música favorita geral da banda atualizada.');
    }
    document.getElementById('banda-musica-geral-modal').close();
    await carregarBandas();
  } catch (erro) {
    console.error('Erro ao salvar a música favorita geral da banda:', erro);
    status.textContent = 'Não foi possível salvar. Tente novamente.';
    mostrarToast('Não foi possível salvar a música favorita da banda.', 'erro');
  } finally {
    botao.disabled = false;
    botao.removeAttribute('aria-busy');
    botao.textContent = 'Salvar música favorita';
  }
});

const bandaMusicaGeralModal = document.getElementById('banda-musica-geral-modal');
bandaMusicaGeralModal.querySelectorAll('[data-banda-musica-geral-close]').forEach((botao) => {
  botao.addEventListener('click', () => bandaMusicaGeralModal.close());
});
bandaMusicaGeralModal.addEventListener('click', (event) => {
  if (event.target === bandaMusicaGeralModal) bandaMusicaGeralModal.close();
});

// SALVAR ÁLBUM
document.getElementById('form-album').addEventListener('submit', async (e) => {
  e.preventDefault();

  const btnSalvar = document.getElementById('btn-salvar');
  btnSalvar.disabled = true;
  btnSalvar.innerText = "Salvando...";

  try {
    const id = document.getElementById('album-id').value;
    const nome = document.getElementById('album-nome').value;
    const banda = document.getElementById('album-banda').value;
    const salvandoReaudicao = reaudicaoModoAtivo;
    const registroEmEdicao = reaudicaoEditandoId
      ? reaudicoesLista.find((item) => item.id === reaudicaoEditandoId)
      : null;
    const albumAnterior = salvandoReaudicao
      ? registroEmEdicao || reaudicaoAlbumOriginal
      : todosOsAlbuns.find((album) => album.id === id);
    const musicaFavoritaAnterior = String(albumAnterior?.favorita || albumAnterior?.faixas?.find((faixa) => faixa.favorita)?.nome || '').trim();
    if (!id && !reaudicaoModoAtivo) {
      const duplicado = await buscarAlbumDuplicado(banda, nome);
      if (duplicado) {
        mostrarToast('Este álbum já existe no seu catálogo. Se deseja ouvi-lo novamente, escolha Ré-audição.', 'erro');
        return;
      }
    }
    atualizarTempoDecorridoTimer();
    const ano = Number(document.getElementById('album-ano').value);
    const urlImagemInput = document.getElementById('album-imagem').value;
    const favoritaTexto = document.getElementById('album-favorita').value;
    const subgenero = document.getElementById('album-subgenero').value;
    const quantidadeFaixasApi = Number(document.getElementById('album-quantidade-faixas-api').value) || null;
    const obs = document.getElementById('album-obs').value;
    const duracaoInformada = document.getElementById('album-duracao').value.trim();
    const duracao = timerAudicaoSegundos > 0 ? formatarDuracao(timerAudicaoSegundos) : duracaoInformada;
    const duracaoSegundos = timerAudicaoSegundos > 0
      ? timerAudicaoSegundos
      : converterDuracaoParaSegundos(duracaoInformada);

    const imagemFinal = imagemBase64Temp || urlImagemInput || '';
    const faixasInputs = document.querySelectorAll('.linha-faixa');
    let somaNotas = 0;
    let quantidadeFaixasValidas = 0;
    const faixas = [];

    faixasInputs.forEach((el, index) => {
      let fNome = el.querySelector('.faixa-nome').value.trim();
      const fNota = el.querySelector('.faixa-nota').value;
      if (!fNome) fNome = `Faixa ${index + 1}`;
      const desconsiderarMedia = el.querySelector('.faixa-desconsiderar').checked;
      const faixaFavorita = el.querySelector('.faixa-favorita').checked;
      const baixar = el.querySelector('.faixa-download').checked;
      if (!desconsiderarMedia) {
        somaNotas += PESO_NOTAS[fNota];
        quantidadeFaixasValidas += 1;
      }
      faixas.push({ nome: fNome, classificacao: fNota, favorita: faixaFavorita, desconsiderarMedia, baixar });
    });

    if (faixas.length === 0) {
      btnSalvar.disabled = false;
      btnSalvar.innerText = reaudicaoModoAtivo ? 'Salvar no Histórico' : 'Salvar Álbum';
      return mostrarToast("Adicione pelo menos uma faixa!", "erro");
    }

    const media = quantidadeFaixasValidas ? parseFloat((somaNotas / quantidadeFaixasValidas).toFixed(2)) : 0;
    const nmp = parseFloat(((media / 10) * 100).toFixed(1));
    const faixaFavorita = faixas.find((faixa) => faixa.favorita);
    const favorita = faixaFavorita?.nome || favoritaTexto;
    const faixaFavoritaNumero = faixaFavorita ? faixas.indexOf(faixaFavorita) + 1 : null;
    const agoraISO = new Date().toISOString();

    let idFirestoreCriado = null;
    if (salvandoReaudicao) {
      const registroHistorico = {
        nome, banda, ano, subgenero, quantidadeFaixasApi, imagem: imagemFinal, favorita, faixaFavoritaNumero, obs, faixas,
        media, somaNotas, nmp, duracao, duracaoSegundos,
        userId: usuarioAtual.uid,
        origem: registroEmEdicao?.origem || (reaudicaoAlbumOriginal?.tipoCatalogo === 'caderno' ? 'caderno_antigo' : (reaudicaoAlbumOriginal ? 'album_principal' : 'avaliacao_manual')),
        albumIdOriginal: registroEmEdicao?.albumIdOriginal || (reaudicaoAlbumOriginal?.tipoCatalogo === 'album' ? reaudicaoAlbumOriginal.id : null),
        notaOriginal: registroEmEdicao ? registroEmEdicao.notaOriginal : reaudicaoAlbumOriginal ? Number(reaudicaoAlbumOriginal.media) : null,
        notaAntiga: registroEmEdicao ? registroEmEdicao.notaAntiga : reaudicaoAlbumOriginal?.tipoCatalogo === 'caderno' ? Number(reaudicaoAlbumOriginal.notaAntiga ?? reaudicaoAlbumOriginal.notaOriginal) : null,
        dataOriginal: registroEmEdicao ? registroEmEdicao.dataOriginal : reaudicaoAlbumOriginal?.criadoEm || null,
        dataReouvido: serverTimestamp(),
        atualizadoEm: serverTimestamp(),
        integradoAlbumPrincipal: true,
        registroRapido: false
      };
      if (registroEmEdicao) {
        await updateDoc(obterRefReaudicao(registroEmEdicao), registroHistorico);
      } else if (reaudicaoAlbumOriginal?.tipoCatalogo === 'caderno') {
        await updateDoc(obterRefReaudicao(reaudicaoAlbumOriginal), registroHistorico);
      } else {
        const novoHistorico = await addDoc(collection(db, 'historico_reaudicoes'), { ...registroHistorico, criadoEm: serverTimestamp() });
        idFirestoreCriado = obterSufixoTimerReaudicao({
          ...registroHistorico,
          colecaoDados: 'historico_reaudicoes',
          firestoreId: novoHistorico.id
        });
      }
      mostrarToast('Ré-audição salva no histórico!');
    } else if (id) {
      const updateData = {
        nome, banda, ano, subgenero, quantidadeFaixasApi, imagem: imagemFinal, favorita, faixaFavoritaNumero, obs, faixas,
        media, somaNotas, nmp, duracao, duracaoSegundos, atualizadoEm: agoraISO
      };
      await updateDoc(doc(db, "albuns", id), updateData);
      mostrarToast("Álbum atualizado com sucesso!");
    } else {
      const idadeCadastro = calcularIdade(new Date());
      const novoData = {
        nome, banda, ano, subgenero, quantidadeFaixasApi, imagem: imagemFinal, favorita, faixaFavoritaNumero, obs, faixas,
        media, somaNotas, nmp,
        duracao,
        duracaoSegundos,
        idadeNoCadastro: idadeCadastro,
        criadoEm: agoraISO,
        atualizadoEm: agoraISO,
        userId: usuarioAtual.uid
      };
      const novoAlbum = await addDoc(collection(db, "albuns"), novoData);
      idFirestoreCriado = `album:${novoAlbum.id}`;
      mostrarToast("Álbum cadastrado com sucesso!");
    }

    if (normalizarTexto(musicaFavoritaAnterior) !== normalizarTexto(favorita)) {
      try {
        await registrarHistoricoMudancaMusicaFavorita({
          banda,
          album: nome,
          anterior: musicaFavoritaAnterior,
          atual: String(favorita || '').trim()
        });
      } catch (erroHistorico) {
        console.error('Álbum salvo, mas não foi possível registrar a mudança da música favorita:', erroHistorico);
        mostrarToast('Álbum salvo, mas não foi possível registrar a alteração no histórico.', 'erro');
      }
    }

    const timerEraRascunho = String(timerAudicaoId || '').startsWith('rascunho-');
    if (idFirestoreCriado && timerEraRascunho) migrarTimerAudicao(idFirestoreCriado);
    pausarTimerAudicao();
    if (timerEraRascunho) limparTimerRascunhoSalvo();
    prepararNovoAlbum();
    navegarPara(salvandoReaudicao ? 'sec-reaudicoes' : 'sec-dashboard');

  } catch (erro) {
    console.error('Erro ao salvar avaliação:', erro);
    mostrarToast("Erro ao salvar!", "erro");
  } finally {
    btnSalvar.disabled = false;
    btnSalvar.innerText = reaudicaoModoAtivo ? 'Salvar no Histórico' : 'Salvar Álbum';
  }
});

// LISTAR E RENDERIZAR
async function carregarAlbuns() {
  const grid = document.getElementById('lista-albuns');
  grid.innerHTML = 'Carregando...';

  try {
    const [snapshot, historicoResultado, legadoResultado] = await Promise.all([
      getDocs(query(collection(db, 'albuns'), where('userId', '==', usuarioAtual.uid))),
      getDocs(query(collection(db, 'historico_reaudicoes'), where('userId', '==', usuarioAtual.uid)))
        .then((historico) => ({ historico }))
        .catch((erro) => ({ erro })),
      getDocs(query(collection(db, 'reaudicoes'), where('userId', '==', usuarioAtual.uid)))
        .then((legados) => ({ legados }))
        .catch((erro) => ({ erro }))
    ]);
    const documentosHistorico = [];
    if (historicoResultado.historico) {
      historicoResultado.historico.docs.forEach((docSnap) => documentosHistorico.push({ id: docSnap.id, data: docSnap.data(), origemColecao: 'historico' }));
    } else {
      console.error('Não foi possível consultar historico_reaudicoes:', historicoResultado.erro);
      reaudicoesLista.forEach((registro) => documentosHistorico.push({ id: registro.id, data: registro, origemColecao: 'cache' }));
    }
    if (legadoResultado.legados) {
      const legados = legadoResultado.legados;
      const idsPresentes = new Set(documentosHistorico.map((item) => `${item.origemColecao}:${item.id}`));
      reaudicoesLegadas = [];
      legados.docs.forEach((docSnap) => {
        if (idsPresentes.has(`historico:${docSnap.id}`)) return;
        const registro = normalizarDocumentoReaudicao(docSnap.id, docSnap.data(), 'reaudicoes');
        reaudicoesLegadas.push(registro);
        documentosHistorico.push({ id: registro.id, data: registro, origemColecao: 'legado' });
      });
      const atuais = reaudicoesLista.filter((item) => item.colecaoDados !== 'reaudicoes');
      reaudicoesLista = [...atuais, ...reaudicoesLegadas];
      renderizarReaudicoes();
    } else {
      console.info('Coleção legada reaudicoes indisponível; mantendo as coleções atuais.');
    }

    preencherAutocompleteBandas([
      ...snapshot.docs.map((docSnap) => docSnap.data().banda),
      ...documentosHistorico.map(({ data }) => data.bandaCaderno || data.nomeBanda || data.banda || data.artista)
    ]);

    todosOsAlbuns = [];
    snapshot.docs.forEach((docSnap) => {
      const album = { id: docSnap.id, ...docSnap.data() };
      if (registroVeioDoCaderno(album)) todosOsAlbuns.push(...criarCardCaderno(album, album.id));
      else if (!album.isReaudicao && !album.integradoAlbumPrincipal) todosOsAlbuns.push(album);
    });

    documentosHistorico.forEach(({ id, data: registro }) => {
      if (registroVeioDoCaderno(registro)) {
        todosOsAlbuns.push(...criarCardCaderno(registro, id));
        return;
      }
      const nome = registro.nomeAlbum || registro.album || registro.nome || registro.titulo;
      const media = Number.parseFloat(registro.notaAtual ?? registro.media ?? registro.nota);
      if (!nome || !Number.isFinite(media)) return;
      todosOsAlbuns.push({
        ...registro,
        id: `reaudicao-${id}`,
        historicoId: id,
        nome,
        banda: registro.nomeBanda || registro.banda || registro.artista || '',
        imagem: registro.imagem || registro.capa || '',
        media,
        notaAtual: media,
        nmp: Number(registro.nmp || media * 10),
        isReaudicao: true,
        criadoEm: converterDataReaudicao(registro.dataReouvido || registro.criadoEm),
        atualizadoEm: converterDataReaudicao(registro.atualizadoEm || registro.dataReouvido)
      });
    });

    const totalSegundosEscuta = todosOsAlbuns.reduce((total, album) => total + Math.max(0, Number(album.duracaoSegundos || 0)), 0);
    const totalEscutas = todosOsAlbuns.length;
    document.getElementById('dashboard-total-registros').textContent = `${totalEscutas} registros`;
    document.getElementById('dashboard-tempo-total').textContent = formatarDuracao(totalSegundosEscuta);

    paginaAtual = 1;
    aplicarFiltrosEBuscar();

  } catch (erro) {
    grid.innerHTML = '<p style="color: red;">Erro ao carregar álbuns.</p>';
  }
}

function preencherAutocompleteBandas(valores = []) {
  const datalist = document.getElementById('lista-bandas-autocomplete');
  if (!datalist) return;
  const bandas = [...new Set(valores.map((banda) => String(banda || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  datalist.innerHTML = bandas.map((banda) => `<option value="${escaparHtml(banda)}"></option>`).join('');
}

window.aplicarFiltrosEBuscar = function() {
  const termo = document.getElementById('filtro-busca').value.toLowerCase().trim();
  const anoFiltro = document.getElementById('filtro-ano').value;
  const ordem = document.getElementById('filtro-ordem').value;

  albunsFiltrados = todosOsAlbuns.filter(album => {
    const bateNome = (album.nome || '').toLowerCase().includes(termo);
    const bateBanda = (album.banda || '').toLowerCase().includes(termo);
    const bateSubgenero = (album.subgenero || '').toLowerCase().includes(termo);
    const bateAno = anoFiltro ? album.ano == anoFiltro : true;
    return (bateNome || bateBanda || bateSubgenero) && bateAno;
  });

  albunsFiltrados.sort((a, b) => {
    if (ordem === 'add-desc') return new Date(b.criadoEm || 0) - new Date(a.criadoEm || 0);
    if (ordem === 'add-asc') return new Date(a.criadoEm || 0) - new Date(b.criadoEm || 0);
    if (ordem === 'nota-desc') return b.media - a.media;
    if (ordem === 'nota-asc') return a.media - b.media;
    if (ordem === 'ano-desc') return b.ano - a.ano;
    if (ordem === 'ano-asc') return a.ano - b.ano;
  });

  paginaAtual = 1;
  renderizarPagina();
};

function renderizarPagina() {
  const grid = document.getElementById('lista-albuns');
  grid.innerHTML = '';

  if (albunsFiltrados.length === 0) {
    grid.innerHTML = '<p>Nenhum álbum encontrado.</p>';
    document.getElementById('info-pagina').innerText = 'Página 0 de 0';
    document.getElementById('btn-pag-ant').disabled = true;
    document.getElementById('btn-pag-prox').disabled = true;
    return;
  }

  const totalPaginas = Math.ceil(albunsFiltrados.length / ITENS_POR_PAGINA);
  const inicio = (paginaAtual - 1) * ITENS_POR_PAGINA;
  const fim = inicio + ITENS_POR_PAGINA;
  const albunsExibidos = albunsFiltrados.slice(inicio, fim);
  const notasDashboard = todosOsAlbuns.map((album) => Number.parseFloat(album.media)).filter(Number.isFinite);
  const menorNotaDashboard = notasDashboard.length ? Math.min(...notasDashboard) : 0;
  const maiorNotaDashboard = notasDashboard.length ? Math.max(...notasDashboard) : 10;

  albunsExibidos.forEach(data => {
    const dataCriacao = data.criadoEm ? formatarDataReaudicao(data.criadoEm) : 'N/A';
    const dataEdicao = data.atualizadoEm ? formatarDataReaudicao(data.atualizadoEm) : 'N/A';

    const temObs = data.obs && data.obs.trim().length > 0;
    const duracaoAlbum = String(data.duracao || (data.duracaoSegundos ? formatarDuracao(data.duracaoSegundos) : '')).trim();
    const totalFaixasAlbum = Number(data.quantidadeFaixasApi) ||
      (Array.isArray(data.faixas) ? data.faixas.length : 0);
    const faixasParaBaixar = Array.isArray(data.faixas)
      ? data.faixas.reduce((indices, faixa, indice) => {
        if (faixa.baixar || faixa.downloadUrl) indices.push(indice + 1);
        return indices;
      }, [])
      : [];

    const card = document.createElement('div');
    const notaBaselineCard = Number(data.notaAntiga ?? data.notaOriginal ?? data.notaCaderno ?? data.media ?? 0);
    const notaAtualCard = Number(data.notaAtual ?? data.media ?? 0);
    card.className = 'card-album nota-gradiente';
    card.style.setProperty('--nota-cor', calcularCorPorNota(data.media, menorNotaDashboard, maiorNotaDashboard));
    card.innerHTML = `
      <div class="card-cabecalho">
        <div class="badges-notas">
          <span class="nota-badge">${Number(data.media || 0).toFixed(1)}</span>
          <span class="badge-nmp">${data.nmp || 0}% NMP</span>
          ${data.isReaudicao ? '<span class="badge-reaudicao">Ré-audição 🔄</span>' : data.isCaderno ? '<span class="badge-reaudicao badge-caderno">Caderno 📓</span>' : ''}
        </div>
      </div>
      <h3>${escaparHtml(data.nome || 'Álbum sem nome')} (${escaparHtml(data.ano || '—')})</h3>
      <p class="album-artist">${escaparHtml(data.banda || 'Banda não informada')}</p>

      ${data.imagem ? `<img src="${escaparHtml(data.imagem)}" alt="Capa" onerror="this.src='https://via.placeholder.com/200?text=Sem+Capa'">` : ''}

      ${data.isCaderno ? `<p class="reaudicao-card-comparativo">Nota Caderno: ${notaBaselineCard.toFixed(1)} · 1ª escuta: ${formatarDataReaudicao(data.dataOriginal)}${data.cadernoPareado ? ` → Ré-audição: ${notaAtualCard.toFixed(1)} · ${formatarDataReaudicao(data.dataReouvido)}` : ''}</p>` : ''}
      ${data.isReaudicao && data.notaOriginal !== null && data.notaOriginal !== undefined ? `<p class="reaudicao-card-comparativo">${data.origem === 'caderno_antigo' ? 'Nota Caderno' : 'Nota original'}: ${Number(data.notaOriginal).toFixed(1)} → Nova Nota: ${Number(data.media || 0).toFixed(1)} (${Number(data.media || 0) - Number(data.notaOriginal) > 0 ? '+' : ''}${(Number(data.media || 0) - Number(data.notaOriginal)).toFixed(1)})${data.origem === 'caderno_antigo' ? ` · 1ª escuta: ${formatarDataReaudicao(data.dataOriginal)} · Reouvido: ${formatarDataReaudicao(data.dataReouvido)}` : ''}</p>` : data.isReaudicao ? '<p class="reaudicao-card-comparativo">Primeira avaliação registrada no histórico</p>' : ''}

      <p><strong>Soma das Notas:</strong> ${data.somaNotas ?? 'N/A'}</p>
      <p><strong>Música favorita:</strong> ${escaparHtml(data.favorita || 'N/A')}</p>
      ${data.subgenero ? `<p><strong>Subgênero:</strong> ${escaparHtml(data.subgenero)}</p>` : ''}
      <p class="album-quantidade-faixas">🎵 ${totalFaixasAlbum} ${totalFaixasAlbum === 1 ? 'faixa' : 'faixas'}</p>
      <p class="album-download-summary"><strong>Baixar faixas:</strong> ${faixasParaBaixar.length ? faixasParaBaixar.join(', ') : 'Nenhuma faixa marcada'}</p>
      ${duracaoAlbum ? `<p><strong>Duração:</strong> ${escaparHtml(duracaoAlbum)}</p>` : ''}
      ${!data.isReaudicao && !data.isCaderno ? `<p><strong>Idade no cadastro:</strong> ${data.idadeNoCadastro ?? 'N/A'} anos</p>` : ''}

      ${temObs && !data.isReaudicao ? `<button type="button" class="btn-obs" data-album-obs="${data.id}">Ver observações</button>` : ''}

      <div class="card-datas">
        Cadastrado: ${dataCriacao}<br>
        Última modificação: ${dataEdicao}
      </div>

      <div class="card-acoes">
        ${data.isCaderno ? `<button type="button" class="btn-alerta" data-dashboard-caderno-editar="${escaparHtml(data.historicoId)}">Editar</button><button type="button" class="btn-perigo" data-dashboard-caderno-excluir="${escaparHtml(data.historicoId)}">Excluir</button>` : data.isReaudicao ? `<button type="button" class="btn-alerta" data-dashboard-reaudicao-editar="${escaparHtml(data.historicoId)}">Editar</button><button type="button" class="btn-perigo" data-dashboard-reaudicao-excluir="${escaparHtml(data.historicoId)}">Excluir</button>` : `<button onclick="editarAlbum('${data.id}')" class="btn-alerta">Editar</button><button onclick="deletarAlbum('${data.id}')" class="btn-perigo">Excluir</button>`}
      </div>
    `;
    grid.appendChild(card);
  });

  document.getElementById('info-pagina').innerText = `Página ${paginaAtual} de ${totalPaginas}`;
  document.getElementById('btn-pag-ant').disabled = (paginaAtual === 1);
  document.getElementById('btn-pag-prox').disabled = (paginaAtual === totalPaginas);
}

document.getElementById('lista-albuns')?.addEventListener('click', async (event) => {
  const editarCaderno = event.target.closest('[data-dashboard-caderno-editar]');
  const excluirCaderno = event.target.closest('[data-dashboard-caderno-excluir]');
  const editarReaudicao = event.target.closest('[data-dashboard-reaudicao-editar]');
  const excluirReaudicao = event.target.closest('[data-dashboard-reaudicao-excluir]');
  const origemComparacoes = document.getElementById('lista-reaudicoes');
  if (editarCaderno || excluirCaderno || editarReaudicao || excluirReaudicao) {
    const [atributo, id] = editarCaderno
      ? ['data-caderno-editar', editarCaderno.dataset.dashboardCadernoEditar]
      : excluirCaderno
        ? ['data-caderno-excluir', excluirCaderno.dataset.dashboardCadernoExcluir]
        : editarReaudicao
          ? ['data-reaudicao-editar', editarReaudicao.dataset.dashboardReaudicaoEditar]
          : ['data-reaudicao-excluir', excluirReaudicao.dataset.dashboardReaudicaoExcluir];
    origemComparacoes?.querySelector(`[${atributo}="${CSS.escape(id)}"]`)?.click();
    return;
  }
  const botao = event.target.closest('[data-album-obs]');
  if (!botao) return;
  const album = await getDoc(doc(db, 'albuns', botao.dataset.albumObs));
  if (album.exists()) window.abrirModalObs(album.data().obs || 'Nenhuma observação registrada.');
});

window.mudarPagina = function(direcao) {
  paginaAtual += direcao;
  renderizarPagina();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.editarAlbum = async function(id) {
  try {
    const docSnap = await getDoc(doc(db, "albuns", id));
    if (!docSnap.exists()) return mostrarToast("Álbum não encontrado!", "erro");

    const data = docSnap.data();
    document.getElementById('album-id').value = id;
    document.getElementById('album-nome').value = data.nome;
    document.getElementById('album-banda').value = data.banda || '';
    document.getElementById('album-ano').value = data.ano;
    document.getElementById('album-favorita').value = data.favorita || '';
    document.getElementById('album-subgenero').value = data.subgenero || '';
    definirQuantidadeFaixasApi(data.quantidadeFaixasApi || null);
    document.getElementById('album-obs').value = data.obs || '';
    definirTimerAudicao(data.duracaoSegundos || 0, id);
    document.getElementById('album-duracao').value = data.duracao || (data.duracaoSegundos ? formatarDuracao(data.duracaoSegundos) : '');

    if (data.imagem) {
      if (data.imagem.startsWith('data:image')) {
        imagemBase64Temp = data.imagem;
        document.getElementById('img-preview').src = data.imagem;
        document.getElementById('preview-container').classList.remove('escondido');
        document.getElementById('album-imagem').value = '';
      } else {
        document.getElementById('album-imagem').value = data.imagem;
        imagemBase64Temp = '';
        document.getElementById('preview-container').classList.add('escondido');
      }
    }

    const container = document.getElementById('container-faixas');
    container.innerHTML = '';
    (data.faixas || []).forEach(f => addLinhaFaixa(f.nome, f.classificacao, f));
    if (!data.faixas?.length) addLinhaFaixa();

    document.getElementById('form-titulo').innerText = 'Editar Álbum';
    navegarPara('sec-novo-album');

  } catch (e) {
    mostrarToast("Erro ao carregar edição.", "erro");
  }
};

function escaparHtml(valor = '') {
  return String(valor).replace(/[&<>'"]/g, (caractere) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[caractere]));
}

async function carregarBandas() {
  const container = document.getElementById('lista-bandas');
  if (!container || !usuarioAtual) return;

  container.innerHTML = '<p class="empty-state">Carregando discografias...</p>';

  try {
    const [snapshot, historicoSnapshot] = await Promise.all([
      getDocs(query(collection(db, 'albuns'), where('userId', '==', usuarioAtual.uid))),
      getDocs(query(collection(db, 'historico_reaudicoes'), where('userId', '==', usuarioAtual.uid)))
    ]);
    const [favoritosResultado, logsResultado] = await Promise.all([
      getDocs(collection(db, 'usuarios', usuarioAtual.uid, 'favoritos_bandas'))
        .then((resultado) => ({ resultado }))
        .catch((erro) => ({ erro })),
      getDocs(collection(db, 'usuarios', usuarioAtual.uid, 'historico_favoritos_bandas'))
        .then((resultado) => ({ resultado }))
        .catch((erro) => ({ erro }))
    ]);
    if (favoritosResultado.erro || logsResultado.erro) {
      console.error('Não foi possível carregar favoritos/logs das bandas:', favoritosResultado.erro || logsResultado.erro);
      mostrarToast('Favoritos e histórico indisponíveis. Verifique as regras do Firestore.', 'erro');
    }
    const favoritosSnapshot = favoritosResultado.resultado;
    const logsSnapshot = logsResultado.resultado;
    const grupos = new Map();
    const favoritosPorBanda = new Map();
    const musicaFavoritaGeralPorBanda = new Map();
    favoritosSnapshot?.docs.forEach((docSnap) => {
      const dados = docSnap.data();
      const chaveBanda = normalizarTexto(dados.banda);
      favoritosPorBanda.set(chaveBanda, new Set(
        (Array.isArray(dados.favoritos) ? dados.favoritos : [])
          .map((favorito) => normalizarTexto(favorito.chave || favorito.nome))
          .filter(Boolean)
      ));
      const musicaFavorita = lerMusicaFavoritaGeralBanda(dados);
      if (musicaFavorita.musica || musicaFavorita.album) musicaFavoritaGeralPorBanda.set(chaveBanda, musicaFavorita);
    });
    historicoFavoritosBandas = logsSnapshot?.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })) || [];

    const albuns = snapshot.docs
      .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
      .filter((album) => !album.isReaudicao && !album.integradoAlbumPrincipal)
      .map((album) => ({ ...album, isReaudicao: false, isCaderno: false, origemRegistro: 'Inédito' }));
    const albunsPrincipais = new Map(albuns.map((album) => [
      `${normalizarTexto(album.banda)}::${normalizarTexto(album.nome)}`,
      album
    ]));
    const historico = historicoSnapshot.docs.flatMap((docSnap) =>
      criarRegistrosHistoricoEstatisticas(docSnap.id, docSnap.data())
    );
    selecionarRegistrosUnicosPorAlbum([...albuns, ...historico]).forEach((album) => {
      const nomeBanda = (album.banda || 'Banda não informada').trim();
      if (!grupos.has(nomeBanda)) grupos.set(nomeBanda, []);
      const favoritos = favoritosPorBanda.get(normalizarTexto(nomeBanda)) || new Set();
      const albumPrincipal = albunsPrincipais.get(`${normalizarTexto(album.banda)}::${normalizarTexto(album.nome)}`);
      const possuiMusicaFavorita = (registro) => Boolean(
        registro.musicaFavoritaEditada ||
        String(registro.favorita || '').trim() ||
        registro.faixas?.some((faixa) => faixa.favorita && String(faixa.nome || '').trim())
      );
      const dadosMusica = albumPrincipal && possuiMusicaFavorita(albumPrincipal) ? albumPrincipal : album;
      const albumSemMusicaFavorita = { ...album };
      delete albumSemMusicaFavorita.favorita;
      grupos.get(nomeBanda).push({
        ...albumSemMusicaFavorita,
        ...(Object.prototype.hasOwnProperty.call(dadosMusica, 'favorita') ? { favorita: dadosMusica.favorita } : {}),
        musicaFavoritaEditada: Boolean(dadosMusica.musicaFavoritaEditada),
        faixas: dadosMusica.faixas || album.faixas,
        favoritoDaBanda: favoritos.has(normalizarTexto(album.nome))
      });
    });

    const bandas = Array.from(grupos.entries()).map(([nome, albuns]) => ({
      nome,
      albuns: albuns.sort((a, b) => Number(a.ano || 0) - Number(b.ano || 0)),
      musicaFavoritaGeral: musicaFavoritaGeralPorBanda.get(normalizarTexto(nome)) || { musica: '', album: '' },
      media: albuns.reduce((total, album) => total + Number(album.media || 0), 0) / albuns.length
    })).sort((a, b) => b.media - a.media);
    bandasDadosAtuais = new Map(bandas.map((banda) => [normalizarTexto(banda.nome), banda]));

    if (!bandas.length) {
      container.innerHTML = '<p class="empty-state">Cadastre um álbum para visualizar as discografias.</p>';
      return;
    }

    container.innerHTML = bandas.map((banda, indiceBanda) => {
      const idPainelHistorico = `historico-favoritos-banda-${indiceBanda}`;
      const historicoBanda = historicoFavoritosBandas
        .filter((evento) => normalizarTexto(evento.banda) === normalizarTexto(banda.nome))
        .sort((a, b) => {
          const obterTempo = (evento) => {
            const valor = evento.dataLocal || evento.criadoEm;
            const data = typeof valor?.toDate === 'function' ? valor.toDate() : new Date(valor || 0);
            return Number.isFinite(data.getTime()) ? data.getTime() : 0;
          };
          return obterTempo(b) - obterTempo(a);
        });
      return `
        <article class="banda-card">
          <div class="banda-card-header">
            <div>
              <h3>${escaparHtml(banda.nome)}</h3>
              <p>${banda.albuns.length} álbum(ns) na coleção</p>
              <button type="button" class="banda-musica-geral" data-banda-musica-geral-open data-banda="${escaparHtml(banda.nome)}" aria-label="Editar música favorita geral de ${escaparHtml(banda.nome)}">
                <span>🏆 Música favorita geral da banda:</span>
                <strong>${escaparHtml(banda.musicaFavoritaGeral.musica || 'Escolher música')}</strong>
                <span>· Álbum: ${escaparHtml(banda.musicaFavoritaGeral.album || 'Selecionar álbum')}</span>
                <span class="banda-musica-geral-editar" aria-hidden="true">✎</span>
              </button>
            </div>
            <div class="banda-card-tools">
              <button type="button" class="banda-historico-toggle" data-banda-historico-toggle aria-controls="${idPainelHistorico}" aria-expanded="false" aria-label="Abrir log de alterações de ${escaparHtml(banda.nome)}" title="Log de Alterações">🕒</button>
              <strong class="banda-media">${banda.media.toFixed(2)}<small>/10</small></strong>
            </div>
          </div>
          <div id="${idPainelHistorico}" class="banda-historico" hidden>
            <h4>Log de Alterações</h4>
            ${historicoBanda.length
              ? `<ul>${historicoBanda.map((evento) => `<li><time>${escaparHtml(formatarDataHoraFavoritoBanda(evento.dataLocal || evento.criadoEm))}</time><span>${escaparHtml(descreverEventoFavoritoBanda(evento))}</span></li>`).join('')}</ul>`
              : '<p>Nenhuma alteração de favorito registrada.</p>'}
          </div>
          <div class="discografia-grafico" aria-label="Notas da discografia de ${escaparHtml(banda.nome)}">
            ${banda.albuns.map((album) => {
            const nota = Math.max(0, Math.min(10, Number(album.media || 0)));
            const nomeAlbum = album.nome || 'Álbum sem nome';
            const faixaDestaque = String(album.musicaFavoritaEditada
              ? album.favorita || ''
              : album.favorita || album.faixas?.find((faixa) => faixa.favorita)?.nome || '').trim();
            return `
              <div class="barra-album${album.favoritoDaBanda ? ' barra-album-favorito' : ''}">
                <div class="barra-album-meta">
                  <span title="${escaparHtml(nomeAlbum)}">${escaparHtml(nomeAlbum)} - ${escaparHtml(album.ano || 'N/A')} · ${escaparHtml(album.origemRegistro || 'Inédito')}</span>
                  <div class="barra-album-acoes">
                    <strong>${nota.toFixed(1)}</strong>
                    <button type="button" class="banda-album-favorito${album.favoritoDaBanda ? ' ativo' : ''}" data-banda-favorito data-banda="${escaparHtml(banda.nome)}" data-album="${escaparHtml(nomeAlbum)}" aria-pressed="${album.favoritoDaBanda}" aria-label="${album.favoritoDaBanda ? 'Desmarcar' : 'Marcar'} ${escaparHtml(nomeAlbum)} como favorito" title="${album.favoritoDaBanda ? 'Remover dos favoritos' : 'Marcar como favorito'}">${album.favoritoDaBanda ? '★' : '☆'}</button>
                  </div>
                </div>
                <div class="barra-album-trilho"><span style="width: ${nota * 10}%"></span></div>
                <p class="banda-musica-destaque">🎵 Música favorita: ${escaparHtml(faixaDestaque || 'Não definida')}</p>
              </div>
            `;
          }).join('')}
          </div>
        </article>
      `;
    }).join('');
  } catch (erro) {
    console.error('Erro ao carregar bandas:', erro);
    container.innerHTML = '<p class="empty-state">Não foi possível carregar as discografias.</p>';
  }
}

function calcularTempoLeitura(inicio, conclusao) {
  const dataInicio = new Date(inicio);
  const dataConclusao = new Date(conclusao);
  if (!inicio || !conclusao || Number.isNaN(dataInicio.getTime()) || Number.isNaN(dataConclusao.getTime()) || dataConclusao < dataInicio) return null;

  let cursor = new Date(dataInicio);
  let anos = 0;
  let meses = 0;
  while (new Date(cursor.getFullYear() + 1, cursor.getMonth(), cursor.getDate(), cursor.getHours(), cursor.getMinutes(), cursor.getSeconds()) <= dataConclusao) {
    cursor.setFullYear(cursor.getFullYear() + 1);
    anos += 1;
  }
  while (new Date(cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate(), cursor.getHours(), cursor.getMinutes(), cursor.getSeconds()) <= dataConclusao) {
    cursor.setMonth(cursor.getMonth() + 1);
    meses += 1;
  }
  let segundos = Math.floor((dataConclusao - cursor) / 1000);
  const dias = Math.floor(segundos / 86400);
  segundos %= 86400;
  const horas = Math.floor(segundos / 3600);
  segundos %= 3600;
  const minutos = Math.floor(segundos / 60);
  segundos %= 60;
  const partes = [];
  if (anos) partes.push(`${anos} ano${anos === 1 ? '' : 's'}`);
  if (meses) partes.push(`${meses} mês${meses === 1 ? '' : 'es'}`);
  if (dias) partes.push(`${dias} dia${dias === 1 ? '' : 's'}`);
  if (horas) partes.push(`${horas} hora${horas === 1 ? '' : 's'}`);
  if (minutos) partes.push(`${minutos} min`);
  if (segundos || !partes.length) partes.push(`${segundos} seg`);
  return { segundosTotais: Math.floor((dataConclusao - dataInicio) / 1000), texto: partes.join(', ') };
}

function lerArquivoComoDataUrl(input) {
  const arquivo = input?.files?.[0];
  if (!arquivo) return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(leitor.result);
    leitor.onerror = reject;
    leitor.readAsDataURL(arquivo);
  });
}

function lerCapaCadernoCompactada(input) {
  const arquivo = input?.files?.[0];
  if (!arquivo) return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onerror = () => reject(leitor.error || new Error('Não foi possível ler o arquivo da capa.'));
    leitor.onload = () => {
      const imagem = new Image();
      imagem.onerror = () => reject(new Error('O arquivo selecionado não é uma imagem válida.'));
      imagem.onload = () => {
        const maxLado = 700;
        const escala = Math.min(1, maxLado / Math.max(imagem.width, imagem.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(imagem.width * escala));
        canvas.height = Math.max(1, Math.round(imagem.height * escala));
        canvas.getContext('2d').drawImage(imagem, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.76));
      };
      imagem.src = leitor.result;
    };
    leitor.readAsDataURL(arquivo);
  });
}

function normalizarTipoLeitura(tipo) {
  const normalizado = normalizarTexto(tipo || 'quadrinho');
  const tokens = normalizado.split(' ');
  if (tokens.some((token) => ['livro', 'livros', 'book', 'books'].includes(token))) return 'livro';
  if (tokens.some((token) => ['manga', 'mangas'].includes(token))) return 'manga';
  if (tokens.some((token) => ['quadrinho', 'quadrinhos', 'hq', 'hqs', 'comic', 'comics'].includes(token))) return 'quadrinho';
  return normalizado;
}

function normalizarStatusLeitura(status) {
  const normalizado = normalizarTexto(status || 'fila');
  if (['lido', 'lida', 'lidos', 'lidas', 'concluido', 'concluida', 'concluidos', 'concluidas', 'read'].includes(normalizado)) return 'lido';
  if (['lendo', 'em andamento', 'em leitura', 'reading', 'in progress'].includes(normalizado)) return 'lendo';
  if (['fila', 'na fila', 'nao lido', 'nao lida', 'nao lidos', 'nao lidas', 'nao iniciado', 'nao iniciada', 'to read', 'unread'].includes(normalizado)) return 'fila';
  if (['abandonado', 'abandonada', 'dropped'].includes(normalizado)) return 'abandonado';
  return normalizado;
}

function obterStatusIndicadorLeitura(item) {
  const valor = [item.status, item.statusLeitura, item.estado, item.situacao]
    .find((status) => status !== null && status !== undefined && String(status).trim());
  const status = normalizarStatusLeitura(valor);
  return ['lido', 'lendo', 'fila', 'abandonado'].includes(status) ? status : 'fila';
}

function formatarStatusLeitura(status) {
  const normalizado = normalizarStatusLeitura(status);
  return ({ lido: 'Lido', lendo: 'Lendo', fila: 'Na Fila', abandonado: 'Abandonado' })[normalizado] || status || 'Na Fila';
}

function formatarTipoLeitura(tipo) {
  const normalizado = normalizarTipoLeitura(tipo);
  return ({ livro: 'Livro', quadrinho: 'Quadrinho', manga: 'Mangá' })[normalizado] || 'Quadrinho';
}

function obterPaginaAtualLeitura(item) {
  const total = Math.max(0, Number(item.paginas) || 0);
  const paginaSalva = Number(item.paginaAtual);
  const pagina = Number.isFinite(paginaSalva) ? paginaSalva : normalizarStatusLeitura(item.status) === 'lido' ? total : 0;
  return Math.max(0, total > 0 ? Math.min(total, pagina) : pagina);
}

function calcularResumoLeitura(lista) {
  let paginasLidas = 0;
  let primeiraLeitura = Infinity;
  const notas = [];
  let obraMaisLonga = null;
  lista.forEach((item) => {
    const status = normalizarStatusLeitura(item.status);
    const paginas = Math.max(0, Number(item.paginas) || 0);
    if (status === 'lido') paginasLidas += paginas;
    else if (status === 'lendo' || status === 'abandonado') paginasLidas += obterPaginaAtualLeitura(item);
    const paginaAtual = obterPaginaAtualLeitura(item);
    if (paginas > 0 && (status === 'lido' || paginaAtual > 0)) {
      const inicio = Date.parse(item.dataInicio || item.criadoEm || '');
      if (Number.isFinite(inicio)) primeiraLeitura = Math.min(primeiraLeitura, inicio);
    }
    const nota = Number(item.nota);
    if (Number.isFinite(nota) && nota > 0) notas.push(nota);
    if (paginas > 0 && (!obraMaisLonga || paginas > obraMaisLonga.paginas)) obraMaisLonga = { titulo: item.titulo, paginas };
  });
  const diasDeLeitura = Number.isFinite(primeiraLeitura)
    ? Math.max(1, Math.ceil((Date.now() - primeiraLeitura) / 86400000))
    : 0;
  leituraRitmoDiario = diasDeLeitura > 0 ? paginasLidas / diasDeLeitura : 0;
  return {
    paginasLidas,
    paginasPorDia: leituraRitmoDiario,
    obraMaisLonga,
    notaMedia: notas.length ? notas.reduce((soma, nota) => soma + nota, 0) / notas.length : null
  };
}

function estimarTempoRestanteLeitura(item) {
  const paginas = Math.max(0, Number(item.paginas) || 0);
  if (!paginas) return 'Adicione o total de páginas para estimar o término.';
  const restantes = Math.max(0, paginas - obterPaginaAtualLeitura(item));
  if (restantes === 0) return 'Últimas páginas — leitura concluída em breve.';
  if (leituraRitmoDiario <= 0) return 'Registre mais leituras para estimar o término.';
  const dias = Math.max(1, Math.ceil(restantes / leituraRitmoDiario));
  return `Cerca de ${dias} dia${dias === 1 ? '' : 's'} para terminar (${leituraRitmoDiario.toFixed(1).replace('.', ',')} pág./dia).`;
}

function renderizarCardLeitura(item, compacto = false) {
  const paginas = Math.max(0, Number(item.paginas) || 0);
  const paginaAtual = obterPaginaAtualLeitura(item);
  const progresso = paginas > 0 ? Math.min(100, Math.round((paginaAtual / paginas) * 100)) : 0;
  const nota = Number(item.nota);
  const capa = String(item.capa || '');
  const status = normalizarStatusLeitura(item.status);
  const imagem = capa
    ? `<img src="${escaparHtml(capa)}" alt="Capa de ${escaparHtml(item.titulo || 'obra')}" loading="lazy" onerror="this.hidden=true">`
    : '';
  return `
    <article class="leitura-book-card${compacto ? ' leitura-book-card-compacto' : ''}">
      <div class="leitura-book-cover">
        <span class="leitura-cover-placeholder" aria-hidden="true">📚</span>
        ${imagem}
        <span class="leitura-status-badge leitura-status-${escaparHtml(status)}">${escaparHtml(formatarStatusLeitura(status))}</span>
      </div>
      <div class="leitura-book-info">
        <div class="leitura-book-badges">
          <span class="leitura-type-badge leitura-type-${escaparHtml(normalizarTipoLeitura(item.tipo))}">${escaparHtml(formatarTipoLeitura(item.tipo))}</span>
          ${Number.isFinite(nota) && nota > 0 ? `<span class="leitura-rating" aria-label="Nota ${nota} de 10">★ ${nota.toLocaleString('pt-BR')}/10</span>` : '<span class="leitura-rating leitura-rating-vazia">Sem nota</span>'}
        </div>
        <h3 title="${escaparHtml(item.titulo || '')}">${escaparHtml(item.titulo || 'Sem título')}</h3>
        <p class="leitura-book-author">${escaparHtml(item.autor || 'Autor não informado')}</p>
        <p class="leitura-book-publisher">${escaparHtml(item.editora || 'Editora não informada')}</p>
        ${item.personagem ? `<p class="leitura-book-series">${escaparHtml(item.personagem)}</p>` : ''}
        ${status === 'lendo' ? `
          <div class="leitura-progress">
            <div class="leitura-progress-copy"><span>Progresso</span><strong>${paginas ? `${progresso}%` : `Página ${paginaAtual}`}</strong></div>
            ${paginas ? `<div class="leitura-progress-track" role="progressbar" aria-label="Progresso de ${escaparHtml(item.titulo || 'leitura')}" aria-valuemin="0" aria-valuemax="${paginas}" aria-valuenow="${paginaAtual}"><span style="width:${progresso}%"></span></div>` : ''}
            <small>${paginas ? `Página ${paginaAtual} de ${paginas}` : 'Informe o total de páginas para ver o progresso.'}</small>
            ${compacto ? `<small class="leitura-eta">${escaparHtml(estimarTempoRestanteLeitura(item))}</small>` : ''}
            <div class="leitura-progress-actions">
              <button type="button" class="btn-secundario btn-sm" data-leitura-add-pages="${escaparHtml(item.id)}">+10 páginas</button>
              <button type="button" class="btn-secundario btn-sm" data-leitura-update-page="${escaparHtml(item.id)}">Atualizar página atual</button>
            </div>
          </div>
        ` : ''}
        ${status !== 'lendo' && status === 'lido' && paginas ? `<p class="leitura-book-pages">${paginas.toLocaleString('pt-BR')} páginas</p>` : ''}
        ${item.tempoLeituraTexto ? `<p class="leitura-book-meta">Tempo de leitura: ${escaparHtml(item.tempoLeituraTexto)}</p>` : ''}
        ${item.observacoes ? `<p class="leitura-book-notes">${escaparHtml(item.observacoes)}</p>` : ''}
        <div class="leitura-book-actions"><button type="button" class="btn-alerta btn-sm" data-leitura-editar="${escaparHtml(item.id)}">Editar</button><button type="button" class="btn-perigo btn-sm" data-leitura-excluir="${escaparHtml(item.id)}">Excluir</button></div>
      </div>
    </article>
  `;
}

function atualizarFiltroEditoras() {
  const filtro = document.getElementById('leitura-filtro-editora');
  if (!filtro) return;
  const selecionada = filtro.value || 'todas';
  const editoras = [...new Set(quadrinhosLista.map((item) => String(item.editora || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  filtro.innerHTML = `<option value="todas">Todas as editoras</option>${editoras.map((editora) => `<option value="${escaparHtml(editora)}">${escaparHtml(editora)}</option>`).join('')}`;
  filtro.value = editoras.includes(selecionada) ? selecionada : 'todas';
}

function renderizarEstanteFiltrada() {
  atualizarFiltroEditoras();
  const termo = String(document.getElementById('leitura-busca')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const tipo = document.getElementById('leitura-filtro-tipo')?.value || 'todos';
  const status = document.getElementById('leitura-filtro-status')?.value || 'todos';
  const editora = document.getElementById('leitura-filtro-editora')?.value || 'todas';
  const ordenacao = document.getElementById('leitura-ordenacao')?.value || 'recentes';
  const lista = quadrinhosLista.filter((item) => {
    const textoBusca = [item.titulo, item.autor, item.personagem, item.editora].join(' ').toLocaleLowerCase('pt-BR');
    return (!termo || textoBusca.includes(termo))
      && (tipo === 'todos' || normalizarTipoLeitura(item.tipo) === tipo)
      && (status === 'todos' || normalizarStatusLeitura(item.status) === status)
      && (editora === 'todas' || String(item.editora || '').trim() === editora);
  }).sort((a, b) => {
    if (ordenacao === 'nota') return (Number(b.nota) || 0) - (Number(a.nota) || 0);
    if (ordenacao === 'paginas') return (Number(b.paginas) || 0) - (Number(a.paginas) || 0);
    return Date.parse(b.atualizadoEm || b.criadoEm || 0) - Date.parse(a.atualizadoEm || a.criadoEm || 0);
  });
  renderizarQuadrinhosLivros(lista);
}

function renderizarQuadrinhosLivros(lista) {
  const container = document.getElementById('lista-quadrinhos');
  if (!container) return;
  const totalPaginas = Math.max(1, Math.ceil(lista.length / OBRAS_POR_PAGINA));
  quadrinhosPagina = Math.min(Math.max(1, quadrinhosPagina), totalPaginas);
  const inicio = (quadrinhosPagina - 1) * OBRAS_POR_PAGINA;
  const pagina = lista.slice(inicio, inicio + OBRAS_POR_PAGINA);
  container.innerHTML = pagina.length ? pagina.map((item) => renderizarCardLeitura(item)).join('') : '<p class="empty-state leitura-estante-vazia">Nenhum item encontrado. Adicione uma obra ou ajuste os filtros.</p>';
  const info = document.getElementById('info-pagina-quadrinhos');
  const anterior = document.getElementById('btn-pagina-quadrinhos-anterior');
  const proxima = document.getElementById('btn-pagina-quadrinhos-proxima');
  const numeros = document.getElementById('paginas-quadrinhos-numeros');
  const paginacao = document.getElementById('paginacao-quadrinhos');
  if (numeros) {
    const paginas = new Set(totalPaginas <= 7 ? Array.from({ length: totalPaginas }, (_, indice) => indice + 1) : [1, totalPaginas]);
    if (totalPaginas > 7) {
      for (let numero = Math.max(1, quadrinhosPagina - 1); numero <= Math.min(totalPaginas, quadrinhosPagina + 1); numero += 1) {
        paginas.add(numero);
      }
    }
    let paginaAnterior = 0;
    numeros.innerHTML = [...paginas].sort((a, b) => a - b).map((numero) => {
      const intervalo = numero - paginaAnterior > 1 ? '<span class="leitura-page-ellipsis" aria-hidden="true">…</span>' : '';
      paginaAnterior = numero;
      const atual = numero === quadrinhosPagina;
      return `${intervalo}<button type="button" class="btn-secundario btn-sm leitura-page-number" data-leitura-pagina="${numero}" aria-label="Ir para a página ${numero}"${atual ? ' aria-current="page"' : ''}>${numero}</button>`;
    }).join('');
  }
  if (paginacao) paginacao.classList.toggle('escondido', lista.length <= OBRAS_POR_PAGINA);
  if (info) info.textContent = `Página ${quadrinhosPagina} de ${totalPaginas}`;
  if (anterior) anterior.disabled = quadrinhosPagina <= 1;
  if (proxima) proxima.disabled = quadrinhosPagina >= totalPaginas;
}

function renderizarLeiturasEmAndamento(lista) {
  const container = document.getElementById('lista-leitura-agora');
  if (!container) return;
  const lendo = lista.filter((item) => normalizarStatusLeitura(item.status) === 'lendo');
  container.innerHTML = lendo.length
    ? lendo.map((item) => renderizarCardLeitura(item, true)).join('')
    : '<p class="empty-state leitura-estante-vazia">Nenhuma leitura em andamento. Escolha um item da estante e marque como “Lendo”.</p>';
}

function animarIndicadorRaioX(card) {
  if (!card || card.dataset.raioxAnimado === 'true') return;
  card.dataset.raioxAnimado = 'true';
  leituraRaioXObserver?.unobserve(card);

  const numero = card.querySelector('.leitura-raiox-number');
  const barra = card.querySelector('.leitura-raiox-track');
  const preenchimento = barra?.querySelector('span');
  const alvo = Math.max(0, Number(card.dataset.raioxValor) || 0);
  const alvoBarra = Math.max(0, Math.min(100, Number(card.dataset.raioxBarra) || 0));
  const percentual = card.dataset.raioxPercentual === 'true';
  const movimentoReduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const atualizar = (progresso) => {
    const atual = Math.round(alvo * progresso);
    if (numero) numero.textContent = `${atual.toLocaleString('pt-BR')}${percentual ? '%' : ''}`;
    if (barra) barra.setAttribute('aria-valuenow', String(Math.round(alvoBarra * progresso)));
    if (preenchimento) preenchimento.style.width = `${alvoBarra * progresso}%`;
  };

  if (movimentoReduzido || typeof IntersectionObserver === 'undefined') {
    atualizar(1);
    return;
  }

  const inicio = performance.now();
  const duracao = 850;
  const animar = (agora) => {
    const progressoBruto = Math.min(1, (agora - inicio) / duracao);
    const progressoSuave = 1 - ((1 - progressoBruto) ** 3);
    atualizar(progressoSuave);
    if (progressoBruto < 1) requestAnimationFrame(animar);
    else atualizar(1);
  };
  requestAnimationFrame(animar);
}

function atualizarIndicadorRaioX(id, valor, detalhe, percentual = false, barra = null) {
  const card = document.getElementById(id);
  if (!card) return;
  const numero = card.querySelector('.leitura-raiox-number');
  const textoDetalhe = card.querySelector('.leitura-raiox-detail');
  if (textoDetalhe) textoDetalhe.textContent = detalhe;

  const alvo = Math.max(0, Math.round(Number(valor) || 0));
  const alvoBarra = barra === null ? null : Math.max(0, Math.min(100, Math.round(Number(barra) || 0)));
  const estado = `${alvo}:${percentual}:${alvoBarra}:${detalhe}`;
  if (card.dataset.raioxEstado === estado) return;

  card.dataset.raioxEstado = estado;
  card.dataset.raioxValor = String(alvo);
  card.dataset.raioxPercentual = String(percentual);
  card.dataset.raioxBarra = alvoBarra === null ? '0' : String(alvoBarra);
  card.dataset.raioxAnimado = 'false';
  if (numero) numero.textContent = percentual ? '0%' : '0';
  const track = card.querySelector('.leitura-raiox-track');
  if (track) track.setAttribute('aria-valuenow', '0');
  const preenchimento = track?.querySelector('span');
  if (preenchimento) preenchimento.style.width = '0%';

  if (typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    animarIndicadorRaioX(card);
    return;
  }
  if (!leituraRaioXObserver) {
    leituraRaioXObserver = new IntersectionObserver((entradas, observador) => {
      entradas.forEach((entrada) => {
        if (!entrada.isIntersecting) return;
        observador.unobserve(entrada.target);
        animarIndicadorRaioX(entrada.target);
      });
    }, { threshold: 0.25 });
  }
  leituraRaioXObserver.unobserve(card);
  leituraRaioXObserver.observe(card);
}

function calcularResumoRaioXLeitura(lista) {
  const livros = lista.filter((item) => normalizarTipoLeitura(item.tipo) === 'livro');
  const hqs = lista.filter((item) => normalizarTipoLeitura(item.tipo) === 'quadrinho');
  const resumir = (itens) => {
    const total = itens.length;
    const lidos = itens.filter((item) => obterStatusIndicadorLeitura(item) === 'lido').length;
    const naoLidos = itens.filter((item) => obterStatusIndicadorLeitura(item) === 'fila').length;
    const lendo = itens.filter((item) => obterStatusIndicadorLeitura(item) === 'lendo').length;
    const percentual = (quantidade) => total ? Math.round((quantidade / total) * 100) : 0;
    return { total, lidos, naoLidos, lendo, percentualLidos: percentual(lidos), percentualNaoLidos: percentual(naoLidos), percentualLendo: percentual(lendo) };
  };
  return { livros: resumir(livros), hqs: resumir(hqs) };
}

function renderizarRaioXLeitura(lista) {
  const resumo = calcularResumoRaioXLeitura(lista);
  const atualizarCategoria = (dados, prefixo, rotulo) => {
    atualizarIndicadorRaioX(`leitura-raiox-${prefixo}-total`, dados.total, `${dados.total.toLocaleString('pt-BR')} ${dados.total === 1 ? 'item cadastrado' : 'itens cadastrados'}`);
    atualizarIndicadorRaioX(`leitura-raiox-${prefixo}-lidos`, dados.percentualLidos, `${dados.lidos} de ${dados.total} ${rotulo}`, true, dados.percentualLidos);
    atualizarIndicadorRaioX(`leitura-raiox-${prefixo}-nao-lidos`, dados.percentualNaoLidos, `${dados.naoLidos} de ${dados.total} ${rotulo}`, true, dados.percentualNaoLidos);
    atualizarIndicadorRaioX(`leitura-raiox-${prefixo}-lendo`, dados.percentualLendo, `${dados.lendo} de ${dados.total} ${rotulo}`, true, dados.percentualLendo);
  };

  atualizarCategoria(resumo.livros, 'livros', 'livros');
  atualizarCategoria(resumo.hqs, 'hqs', 'quadrinhos');
}

function renderizarEstatisticasLeitura(lista) {
  const resumo = calcularResumoLeitura(lista);
  document.getElementById('leitura-total-paginas').textContent = resumo.paginasLidas.toLocaleString('pt-BR');
  document.getElementById('leitura-media-diaria').textContent = resumo.paginasPorDia > 0 ? `${resumo.paginasPorDia.toFixed(1).replace('.', ',')} pág./dia` : '—';
  document.getElementById('leitura-obra-longa').textContent = resumo.obraMaisLonga?.titulo || '—';
  document.getElementById('leitura-obra-longa-paginas').textContent = resumo.obraMaisLonga ? `${resumo.obraMaisLonga.paginas.toLocaleString('pt-BR')} páginas` : 'Maior número de páginas';
  document.getElementById('leitura-nota-media').textContent = resumo.notaMedia === null ? '—' : `${resumo.notaMedia.toFixed(1).replace('.', ',')}/10`;
  renderizarRaioXLeitura(lista);

  const statusConfig = [
    { chave: 'lido', rotulo: 'Lido' },
    { chave: 'lendo', rotulo: 'Lendo' },
    { chave: 'fila', rotulo: 'Na Fila' },
    { chave: 'abandonado', rotulo: 'Abandonado' }
  ];
  const statusDados = statusConfig.map(({ chave }) => lista.filter((item) => obterStatusIndicadorLeitura(item) === chave).length);
  const editorasMap = new Map();
  lista.forEach((item) => {
    const editora = String(item.editora || '').trim() || 'Outras';
    editorasMap.set(editora, (editorasMap.get(editora) || 0) + 1);
  });
  const editorasOrdenadas = [...editorasMap.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR')).slice(0, 10);
  const obrasMaisLongas = lista.filter((item) => Number(item.paginas) > 0)
    .sort((a, b) => Number(b.paginas) - Number(a.paginas))
    .slice(0, 10);
  const personagensMaisLidos = obterPersonagensMaisLidos(lista);
  if (leituraStatusChart) leituraStatusChart.destroy();
  if (leituraEditoraChart) leituraEditoraChart.destroy();
  if (leituraPersonagensChart) leituraPersonagensChart.destroy();
  if (leituraTopPersonagensChart) leituraTopPersonagensChart.destroy();
  leituraStatusChart = null;
  leituraEditoraChart = null;
  leituraPersonagensChart = null;
  leituraTopPersonagensChart = null;
  if (leituraTabAtiva !== 'estatisticas' || document.getElementById('sec-quadrinhos')?.classList.contains('escondido') || typeof Chart === 'undefined') return;

  const contextoStatus = document.getElementById('graficoLeituraStatus')?.getContext('2d');
  if (contextoStatus) {
    leituraStatusChart = new Chart(contextoStatus, {
      type: 'doughnut',
      data: {
        labels: statusConfig.map(({ rotulo }) => rotulo),
        datasets: [{ data: statusDados, backgroundColor: ['#34d399', '#60a5fa', '#fbbf24', '#f87171'], borderWidth: 0, hoverOffset: 8 }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { color: '#e5e7eb', padding: 18 } } }
      }
    });
  }

  const contextoEditoras = document.getElementById('graficoLeituraEditoras')?.getContext('2d');
  if (contextoEditoras) {
    leituraEditoraChart = new Chart(contextoEditoras, {
      type: 'bar',
      data: {
        labels: editorasOrdenadas.map(([nome]) => nome),
        datasets: [{ label: 'Obras', data: editorasOrdenadas.map(([, total]) => total), backgroundColor: '#c19a5b', borderRadius: 7, barThickness: 18 }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { beginAtZero: true, ticks: { color: '#e5e7eb', precision: 0 }, grid: { color: 'rgba(255,255,255,0.08)' } },
          y: { ticks: { color: '#e5e7eb', autoSkip: false }, grid: { display: false } }
        },
        plugins: { legend: { display: false } }
      }
    });
  }

  const contextoPaginas = document.getElementById('graficoLeituraPersonagens')?.getContext('2d');
  if (contextoPaginas) {
    leituraPersonagensChart = new Chart(contextoPaginas, {
      type: 'bar',
      data: {
        labels: obrasMaisLongas.map((item) => item.titulo || 'Sem título'),
        datasets: [{ label: 'Páginas', data: obrasMaisLongas.map((item) => Number(item.paginas)), backgroundColor: '#60a5fa', borderRadius: 7, barThickness: 18 }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { left: 8, right: 12, top: 8, bottom: 8 } },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#e5e7eb', precision: 0 }, grid: { color: 'rgba(255,255,255,0.08)' } },
          y: { ticks: { color: '#e5e7eb', autoSkip: false, callback: (valor) => { const label = obrasMaisLongas[valor]?.titulo || ''; return label.length > 24 ? `${label.slice(0, 22)}…` : label; } }, grid: { display: false } }
        },
        plugins: { legend: { display: false } }
      }
    });
  }

  const contextoTopPersonagens = document.getElementById('graficoLeituraTopPersonagens')?.getContext('2d');
  if (contextoTopPersonagens) {
    leituraTopPersonagensChart = new Chart(contextoTopPersonagens, {
      type: 'bar',
      data: {
        labels: personagensMaisLidos.map((item) => item.nome),
        datasets: [{ label: 'Obras na coleção', data: personagensMaisLidos.map((item) => item.quantidade), backgroundColor: '#a78bfa', borderRadius: 7, barThickness: 18 }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'nearest', intersect: true },
        scales: {
          x: { beginAtZero: true, ticks: { color: '#e5e7eb', precision: 0 }, grid: { color: 'rgba(255,255,255,0.08)' } },
          y: { ticks: { color: '#e5e7eb', autoSkip: false, callback: (valor) => {
            const label = personagensMaisLidos[Number(valor)]?.nome || '';
            return label.length > 28 ? `${label.slice(0, 26)}…` : label;
          } }, grid: { display: false } }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (itens) => personagensMaisLidos[itens[0]?.dataIndex]?.nome || '',
              label: (contexto) => `${contexto.parsed.x} ${contexto.parsed.x === 1 ? 'obra' : 'obras'} na coleção`,
              afterLabel: (contexto) => {
                const obras = personagensMaisLidos[contexto.dataIndex]?.obras || [];
                const linhas = obras.slice(0, 5).map((obra) => `• ${obra}`);
                if (obras.length > 5) linhas.push(`e mais ${obras.length - 5} ${obras.length - 5 === 1 ? 'obra' : 'obras'}`);
                return linhas;
              }
            }
          }
        }
      }
    });
  }
}

function obterPersonagensMaisLidos(lista) {
  const personagensMap = new Map();
  lista.forEach((item) => {
    const nome = String(item.personagem || '').trim();
    const chave = normalizarTexto(nome);
    if (!chave) return;
    if (!personagensMap.has(chave)) personagensMap.set(chave, { nome, quantidade: 0, obras: [] });
    const personagem = personagensMap.get(chave);
    personagem.quantidade += 1;
    personagem.obras.push(String(item.titulo || 'Sem título').trim());
  });
  return [...personagensMap.values()]
    .sort((a, b) => b.quantidade - a.quantidade || a.nome.localeCompare(b.nome, 'pt-BR'))
    .slice(0, 10);
}

function renderizarLeituras() {
  renderizarEstanteFiltrada();
  renderizarEstatisticasLeitura(quadrinhosLista);
  renderizarLeiturasEmAndamento(quadrinhosLista);
}

function ativarAbaLeitura(aba) {
  leituraTabAtiva = aba;
  document.querySelectorAll('[data-leitura-tab]').forEach((botao) => {
    const ativo = botao.dataset.leituraTab === aba;
    botao.classList.toggle('active', ativo);
    botao.setAttribute('aria-selected', String(ativo));
  });
  document.querySelectorAll('.leitura-panel').forEach((painel) => {
    const ativo = painel.id === `leitura-panel-${aba}` || (aba === 'estatisticas' && painel.id === 'leitura-estatisticas');
    painel.classList.toggle('escondido', !ativo);
    painel.hidden = !ativo;
  });
  if (aba === 'estatisticas') renderizarEstatisticasLeitura(quadrinhosLista);
}

function abrirModalLeitura() {
  const overlay = document.getElementById('leitura-modal-overlay');
  overlay.classList.remove('escondido');
  document.getElementById('leitura-busca-api').focus();
}

function fecharModalLeitura() {
  document.getElementById('leitura-modal-overlay').classList.add('escondido');
  document.getElementById('leitura-resultados-api').innerHTML = '';
  document.getElementById('leitura-busca-api').setAttribute('aria-expanded', 'false');
  document.getElementById('leitura-busca-api-status').textContent = '';
  clearTimeout(quadrinhosBuscaTimer);
  quadrinhosBuscaController?.abort();
  quadrinhosBuscaController = null;
  quadrinhosResultadosBusca.clear();
}

function limparResultadosBuscaLeitura(mensagem = '') {
  document.getElementById('leitura-resultados-api').innerHTML = '';
  document.getElementById('leitura-busca-api').setAttribute('aria-expanded', 'false');
  document.getElementById('leitura-busca-api-status').textContent = mensagem;
  quadrinhosResultadosBusca.clear();
}

function classificarTipoResultadoLeitura(categorias, titulo) {
  const texto = `${categorias || ''} ${titulo || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  if (texto.includes('manga')) return 'manga';
  if (texto.includes('comic') || texto.includes('graphic novel') || texto.includes('quadrinho')) return 'quadrinho';
  return 'livro';
}

function normalizarCapaResultado(url) {
  const capa = String(url || '')
    .replace(/^http:/i, 'https:')
    .replace(/([?&])zoom=\d+/i, '$1zoom=0');
  return /^https:\/\//i.test(capa) ? capa : '';
}

function limparTextoCatalogo(valor) {
  return String(valor || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim();
}

async function buscarGoogleBooks(termo, signal) {
  const parametros = new URLSearchParams({ q: termo, maxResults: '8', printType: 'books' });
  const resposta = await fetch(`https://www.googleapis.com/books/v1/volumes?${parametros.toString()}`, { signal });
  if (!resposta.ok) throw new Error(`Google Books respondeu com status ${resposta.status}.`);
  const dados = await resposta.json();
  return (dados.items || []).map((resultado) => {
    const volume = resultado.volumeInfo || {};
    const categorias = limparTextoCatalogo((volume.categories || []).join(' / '));
    const imagem = volume.imageLinks?.extraLarge || volume.imageLinks?.large || volume.imageLinks?.medium || volume.imageLinks?.thumbnail;
    return {
      titulo: limparTextoCatalogo(volume.title),
      autor: limparTextoCatalogo((volume.authors || []).join(', ')),
      editora: limparTextoCatalogo(volume.publisher),
      paginas: Number(volume.pageCount) || 0,
      capa: normalizarCapaResultado(imagem),
      categorias,
      tipo: classificarTipoResultadoLeitura(categorias, volume.title),
      origem: 'Google Books'
    };
  }).filter((resultado) => resultado.titulo);
}

async function buscarOpenLibrary(termo, signal) {
  const parametros = new URLSearchParams({
    title: termo,
    limit: '8',
    fields: 'title,author_name,publisher,number_of_pages_median,cover_i,subject,isbn'
  });
  const resposta = await fetch(`https://openlibrary.org/search.json?${parametros.toString()}`, { signal });
  if (!resposta.ok) throw new Error(`Open Library respondeu com status ${resposta.status}.`);
  const dados = await resposta.json();
  return (dados.docs || []).map((resultado) => {
    const categorias = limparTextoCatalogo((resultado.subject || []).slice(0, 8).join(' / '));
    const capa = resultado.cover_i
      ? `https://covers.openlibrary.org/b/id/${encodeURIComponent(resultado.cover_i)}-L.jpg`
      : resultado.isbn?.[0] ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(resultado.isbn[0])}-L.jpg` : '';
    return {
      titulo: limparTextoCatalogo(resultado.title),
      autor: limparTextoCatalogo((resultado.author_name || []).slice(0, 2).join(', ')),
      editora: limparTextoCatalogo((resultado.publisher || []).slice(0, 1).join('')),
      paginas: Number(resultado.number_of_pages_median) || 0,
      capa: normalizarCapaResultado(capa),
      categorias,
      tipo: classificarTipoResultadoLeitura(categorias, resultado.title),
      origem: 'Open Library'
    };
  }).filter((resultado) => resultado.titulo);
}

async function buscarObrasLeitura(termo, signal) {
  let erroGoogle;
  try {
    const resultadosGoogle = await buscarGoogleBooks(termo, signal);
    if (resultadosGoogle.length) return resultadosGoogle;
  } catch (erro) {
    if (signal.aborted) throw erro;
    erroGoogle = erro;
  }
  try {
    const resultadosOpenLibrary = await buscarOpenLibrary(termo, signal);
    if (resultadosOpenLibrary.length) return resultadosOpenLibrary;
    if (erroGoogle) throw erroGoogle;
    return [];
  } catch (erro) {
    if (signal.aborted) throw erro;
    console.error('Falha ao buscar obras no Google Books e Open Library:', erroGoogle || erro);
    throw new Error('Não foi possível consultar os catálogos agora. Você ainda pode preencher os campos manualmente.');
  }
}

function renderizarResultadosBuscaLeitura(resultados) {
  const container = document.getElementById('leitura-resultados-api');
  quadrinhosResultadosBusca = new Map(resultados.map((resultado, indice) => [String(indice), resultado]));
  container.innerHTML = resultados.map((resultado, indice) => `
    <button type="button" class="leitura-api-result" role="option" aria-selected="false" data-leitura-resultado="${indice}">
      <span class="leitura-api-cover">${resultado.capa ? `<img src="${escaparHtml(resultado.capa)}" alt="" loading="lazy" onerror="this.hidden=true">` : '📖'}</span>
      <span class="leitura-api-copy"><strong>${escaparHtml(resultado.titulo)}</strong><small>${escaparHtml(resultado.autor || 'Autor não informado')} · ${escaparHtml(resultado.editora || 'Editora não informada')}</small></span>
      <span class="leitura-api-provider">${escaparHtml(resultado.origem)}</span>
    </button>
  `).join('');
  document.getElementById('leitura-busca-api').setAttribute('aria-expanded', String(resultados.length > 0));
}

function selecionarResultadoBuscaLeitura(chave) {
  const resultado = quadrinhosResultadosBusca.get(String(chave));
  if (!resultado) return;
  document.getElementById('quadrinho-titulo').value = resultado.titulo;
  document.getElementById('quadrinho-autor').value = resultado.autor;
  document.getElementById('quadrinho-editora').value = resultado.editora;
  document.getElementById('quadrinho-paginas').value = resultado.paginas || '';
  document.getElementById('quadrinho-pagina-atual').value = '0';
  document.getElementById('quadrinho-capa').value = resultado.capa;
  document.getElementById('quadrinho-tipo').value = resultado.tipo;
  document.getElementById('quadrinho-tipo').dispatchEvent(new Event('change', { bubbles: true }));
  limparResultadosBuscaLeitura(`Dados preenchidos por ${resultado.origem}; você pode editar qualquer campo.`);
  document.getElementById('quadrinho-titulo').focus();
}

async function atualizarPaginaLeitura(id, paginaDesejada) {
  const obra = quadrinhosLista.find((item) => item.id === id);
  if (!obra) return;
  const obraAnterior = obra;
  const total = Math.max(0, Number(obra.paginas) || 0);
  const pagina = Math.max(0, Math.floor(Number(paginaDesejada) || 0));
  const paginaAtual = total > 0 ? Math.min(total, pagina) : pagina;
  const paginaAnterior = obterPaginaAtualLeitura(obra);
  if (paginaAtual === paginaAnterior) {
    mostrarToast('A página atual não mudou.', 'erro');
    return;
  }
  quadrinhosLista = quadrinhosLista.map((item) => item.id === id ? { ...item, paginaAtual, atualizadoEm: new Date().toISOString() } : item);
  renderizarLeituras();
  try {
    await updateDoc(doc(db, 'quadrinhos', id), { paginaAtual, atualizadoEm: new Date().toISOString() });
    mostrarToast(`Progresso atualizado para a página ${paginaAtual}.`);
  } catch (erro) {
    console.error('Falha ao atualizar o progresso da leitura:', erro);
    quadrinhosLista = quadrinhosLista.map((item) => item.id === id ? obraAnterior : item);
    renderizarLeituras();
    mostrarToast('Não foi possível salvar o progresso.', 'erro');
  }
}

function carregarQuadrinhosLivros() {
  if (!usuarioAtual) return;
  if (quadrinhosUnsubscribe) {
    renderizarLeituras();
    return;
  }
  const consulta = query(collection(db, 'quadrinhos'), where('userId', '==', usuarioAtual.uid));
  quadrinhosUnsubscribe = onSnapshot(consulta, (snapshot) => {
    quadrinhosLista = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => new Date(b.atualizadoEm || b.criadoEm || 0) - new Date(a.atualizadoEm || a.criadoEm || 0));
    renderizarLeituras();
  }, (erro) => {
    console.error('Erro ao acompanhar quadrinhos:', erro);
    mostrarToast('Não foi possível atualizar as obras.', 'erro');
  });
}

function preencherFormularioLeitura(item) {
  document.getElementById('quadrinho-id').value = item.id || '';
  document.getElementById('quadrinho-tipo').value = normalizarTipoLeitura(item.tipo);
  document.getElementById('quadrinho-titulo').value = item.titulo || '';
  document.getElementById('quadrinho-autor').value = item.autor || '';
  document.getElementById('quadrinho-editora').value = item.editora || '';
  document.getElementById('quadrinho-personagem').value = item.personagem || '';
  document.getElementById('quadrinho-status').value = normalizarStatusLeitura(item.status);
  document.getElementById('quadrinho-nota').value = item.nota ?? '';
  document.getElementById('quadrinho-paginas').value = item.paginas ?? '';
  document.getElementById('quadrinho-pagina-atual').value = obterPaginaAtualLeitura(item);
  document.getElementById('quadrinho-inicio').value = item.dataInicio || '';
  document.getElementById('quadrinho-conclusao').value = item.dataConclusao || '';
  document.getElementById('quadrinho-capa').value = item.capa?.startsWith('data:') ? '' : item.capa || '';
  document.getElementById('quadrinho-obs').value = item.observacoes || '';
  document.getElementById('leitura-form-titulo').textContent = 'Editar item';
  document.getElementById('campos-hq').classList.toggle('escondido', normalizarTipoLeitura(item.tipo) === 'livro');
}

document.getElementById('btn-novo-quadrinho')?.addEventListener('click', () => {
  const formulario = document.getElementById('form-quadrinho');
  formulario.reset();
  document.getElementById('quadrinho-id').value = '';
  document.getElementById('quadrinho-inicio').value = new Date().toISOString().slice(0, 16);
  document.getElementById('quadrinho-conclusao').value = '';
  document.getElementById('quadrinho-pagina-atual').value = '0';
  document.getElementById('leitura-form-titulo').textContent = 'Novo item';
  document.getElementById('quadrinho-tipo').dispatchEvent(new Event('change', { bubbles: true }));
  limparResultadosBuscaLeitura();
  document.getElementById('leitura-busca-api').value = '';
  abrirModalLeitura();
});
document.getElementById('quadrinho-tipo')?.addEventListener('change', (event) => document.getElementById('campos-hq').classList.toggle('escondido', event.target.value === 'livro'));
document.getElementById('quadrinho-status')?.addEventListener('change', (event) => {
  const conclusao = document.getElementById('quadrinho-conclusao');
  if (event.target.value === 'lido') {
    if (conclusao && !conclusao.value) conclusao.value = new Date().toISOString().slice(0, 16);
    const total = Number(document.getElementById('quadrinho-paginas').value) || 0;
    if (total) document.getElementById('quadrinho-pagina-atual').value = total;
  }
});
document.getElementById('quadrinho-paginas')?.addEventListener('input', () => {
  const status = document.getElementById('quadrinho-status').value;
  const total = Number(document.getElementById('quadrinho-paginas').value) || 0;
  const paginaAtual = document.getElementById('quadrinho-pagina-atual');
  paginaAtual.max = total || '';
  if (status === 'lido' && total) paginaAtual.value = total;
  else if (total && Number(paginaAtual.value) > total) paginaAtual.value = total;
});
document.getElementById('quadrinho-pagina-atual')?.addEventListener('input', (event) => {
  const total = Number(document.getElementById('quadrinho-paginas').value) || 0;
  if (total && Number(event.currentTarget.value) > total) event.currentTarget.value = total;
});

document.getElementById('btn-cancelar-quadrinho')?.addEventListener('click', fecharModalLeitura);
document.getElementById('btn-fechar-quadrinho')?.addEventListener('click', fecharModalLeitura);
document.getElementById('leitura-modal-overlay')?.addEventListener('click', (event) => {
  if (event.target === event.currentTarget) fecharModalLeitura();
});
document.addEventListener('keydown', (event) => {
  const overlay = document.getElementById('leitura-modal-overlay');
  if (event.key === 'Escape' && overlay && !overlay.classList.contains('escondido')) fecharModalLeitura();
});
document.querySelectorAll('[data-leitura-tab]').forEach((botao) => botao.addEventListener('click', () => {
  ativarAbaLeitura(botao.dataset.leituraTab);
}));
document.getElementById('leitura-busca')?.addEventListener('input', () => {
  quadrinhosPagina = 1;
  renderizarEstanteFiltrada();
});
['leitura-filtro-tipo', 'leitura-filtro-status', 'leitura-filtro-editora', 'leitura-ordenacao'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => {
    quadrinhosPagina = 1;
    renderizarEstanteFiltrada();
  });
});
document.getElementById('leitura-busca-api')?.addEventListener('input', (event) => {
  const termo = event.currentTarget.value.trim();
  clearTimeout(quadrinhosBuscaTimer);
  quadrinhosBuscaController?.abort();
  quadrinhosBuscaController = null;
  if (termo.length < 2) {
    limparResultadosBuscaLeitura();
    return;
  }
  limparResultadosBuscaLeitura('Buscando sugestões...');
  quadrinhosBuscaTimer = setTimeout(async () => {
    const controller = new AbortController();
    quadrinhosBuscaController = controller;
    try {
      const resultados = await buscarObrasLeitura(termo, controller.signal);
      if (controller.signal.aborted) return;
      if (!resultados.length) {
        limparResultadosBuscaLeitura('Nenhum resultado. Tente outro termo ou preencha manualmente.');
        return;
      }
      renderizarResultadosBuscaLeitura(resultados);
      document.getElementById('leitura-busca-api-status').textContent = `${resultados.length} sugestões encontradas`;
    } catch (erro) {
      if (controller.signal.aborted) return;
      limparResultadosBuscaLeitura(erro.message || 'Falha ao buscar obras.');
    }
  }, 320);
});
document.getElementById('leitura-busca-api')?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || quadrinhosResultadosBusca.size === 0) return;
  event.preventDefault();
  selecionarResultadoBuscaLeitura(quadrinhosResultadosBusca.keys().next().value);
});
document.getElementById('leitura-resultados-api')?.addEventListener('click', (event) => {
  const resultado = event.target.closest('[data-leitura-resultado]');
  if (resultado) selecionarResultadoBuscaLeitura(resultado.dataset.leituraResultado);
});

document.getElementById('btn-pagina-quadrinhos-anterior')?.addEventListener('click', () => {
  quadrinhosPagina = Math.max(1, quadrinhosPagina - 1);
  renderizarEstanteFiltrada();
});
document.getElementById('btn-pagina-quadrinhos-proxima')?.addEventListener('click', () => {
  quadrinhosPagina += 1;
  renderizarEstanteFiltrada();
});
document.getElementById('paginas-quadrinhos-numeros')?.addEventListener('click', (event) => {
  const botao = event.target.closest('[data-leitura-pagina]');
  if (!botao) return;
  quadrinhosPagina = Number(botao.dataset.leituraPagina);
  renderizarEstanteFiltrada();
});
document.getElementById('form-quadrinho')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formulario = event.currentTarget;
  const botaoSalvar = formulario.querySelector('button[type="submit"]');
  const id = document.getElementById('quadrinho-id').value;
  const tipo = document.getElementById('quadrinho-tipo').value;
  const titulo = document.getElementById('quadrinho-titulo').value.trim();
  const dataInicio = document.getElementById('quadrinho-inicio').value || new Date().toISOString().slice(0, 16);
  const status = document.getElementById('quadrinho-status').value;
  const paginas = Math.max(0, Number(document.getElementById('quadrinho-paginas').value) || 0);
  let paginaAtual = Math.max(0, Number(document.getElementById('quadrinho-pagina-atual').value) || 0);
  let dataConclusao = document.getElementById('quadrinho-conclusao').value;
  if (!titulo) return mostrarToast('Informe o título da obra.', 'erro');
  if (paginas > 0) paginaAtual = Math.min(paginas, paginaAtual);
  if (status === 'lido') {
    if (!dataConclusao) dataConclusao = new Date().toISOString().slice(0, 16);
    if (paginas > 0) paginaAtual = paginas;
  }
  botaoSalvar.disabled = true;
  try {
    const capaArquivo = await lerArquivoComoDataUrl(document.getElementById('quadrinho-arquivo'));
    const tempo = status === 'lido' ? calcularTempoLeitura(dataInicio, dataConclusao) : null;
    const obraExistente = id ? quadrinhosLista.find((item) => item.id === id) : null;
    const capaManual = document.getElementById('quadrinho-capa').value.trim();
    const dados = {
      tipo,
      titulo,
      autor: document.getElementById('quadrinho-autor').value.trim(),
      status,
      nota: Number(document.getElementById('quadrinho-nota').value) || 0,
      paginas,
      paginaAtual,
      capa: capaArquivo || capaManual || obraExistente?.capa || '',
      dataInicio,
      dataConclusao,
      duracaoSegundos: tempo?.segundosTotais || 0,
      tempoLeituraTexto: tempo?.texto || '',
      editora: document.getElementById('quadrinho-editora').value.trim(),
      personagem: document.getElementById('quadrinho-personagem').value.trim(),
      observacoes: document.getElementById('quadrinho-obs').value.trim(),
      userId: usuarioAtual.uid,
      atualizadoEm: new Date().toISOString()
    };
    if (id) {
      await updateDoc(doc(db, 'quadrinhos', id), dados);
    } else {
      await addDoc(collection(db, 'quadrinhos'), { ...dados, criadoEm: new Date().toISOString() });
    }
    fecharModalLeitura();
    mostrarToast(id ? 'Item atualizado na estante.' : 'Item adicionado à estante.');
  } catch (erro) {
    console.error('Falha ao salvar item de leitura:', erro);
    mostrarToast('Não foi possível salvar este item.', 'erro');
  } finally {
    botaoSalvar.disabled = false;
  }
});
document.getElementById('sec-quadrinhos')?.addEventListener('click', async (event) => {
  const adicionarPaginas = event.target.closest('[data-leitura-add-pages]');
  const definirPagina = event.target.closest('[data-leitura-update-page]');
  const editar = event.target.closest('[data-leitura-editar]');
  const excluir = event.target.closest('[data-leitura-excluir]');
  if (adicionarPaginas || definirPagina) {
    const id = adicionarPaginas?.dataset.leituraAddPages || definirPagina.dataset.leituraUpdatePage;
    const obra = quadrinhosLista.find((item) => item.id === id);
    if (!obra) return;
    let pagina = obterPaginaAtualLeitura(obra);
    if (adicionarPaginas) pagina += 10;
    else {
      const resposta = prompt(`Qual é a página atual de “${obra.titulo}”?`, String(pagina));
      if (resposta === null) return;
      if (!/^\d+$/.test(resposta.trim())) return mostrarToast('Informe um número de página válido.', 'erro');
      pagina = Number(resposta);
    }
    await atualizarPaginaLeitura(id, pagina);
    return;
  }
  if (editar) {
    const obra = quadrinhosLista.find((item) => item.id === editar.dataset.leituraEditar);
    if (!obra) return;
    document.getElementById('form-quadrinho').reset();
    preencherFormularioLeitura(obra);
    limparResultadosBuscaLeitura();
    document.getElementById('leitura-busca-api').value = '';
    abrirModalLeitura();
    document.getElementById('quadrinho-titulo').focus();
    return;
  }
  if (excluir && confirm('Excluir esta obra?')) {
    try {
      await deleteDoc(doc(db, 'quadrinhos', excluir.dataset.leituraExcluir));
      mostrarToast('Item removido da estante.');
    } catch (erro) {
      console.error('Falha ao excluir item da biblioteca:', erro);
      mostrarToast('Não foi possível excluir este item.', 'erro');
    }
  }
});

window.deletarAlbum = async function(id) {
  if (confirm("Deseja mesmo apagar este álbum?")) {
    try {
      await deleteDoc(doc(db, "albuns", id));
      mostrarToast("Álbum removido!");
      carregarAlbuns();
    } catch (e) {
      mostrarToast("Erro ao excluir.", "erro");
    }
  }
};

function atualizarMetricasAudicao(albuns) {
  const elementos = {
    medio: document.getElementById('stat-tempo-medio'),
    longo: document.getElementById('stat-album-longo'),
    curto: document.getElementById('stat-album-curto'),
    correlacao: document.getElementById('stat-correlacao-duracao')
  };
  const comDuracao = albuns
    .map((album) => ({
      ...album,
      duracaoSegundos: converterDuracaoParaSegundos(album.duracao, album.duracaoSegundos)
    }))
    .filter((album) => album.duracaoSegundos > 0);

  if (!comDuracao.length) {
    Object.values(elementos).forEach((elemento) => {
      if (elemento) elemento.textContent = '-';
    });
    return;
  }

  const totalSegundos = comDuracao.reduce((total, album) => total + Number(album.duracaoSegundos), 0);
  const mediaSegundos = Math.round(totalSegundos / comDuracao.length);
  const maisLongo = [...comDuracao].sort((a, b) => b.duracaoSegundos - a.duracaoSegundos)[0];
  const maisCurto = [...comDuracao].sort((a, b) => a.duracaoSegundos - b.duracaoSegundos)[0];

  if (elementos.medio) elementos.medio.textContent = formatarDuracao(mediaSegundos);
  if (elementos.longo) elementos.longo.textContent = `${maisLongo.nome} (${formatarDuracao(maisLongo.duracaoSegundos)})`;
  if (elementos.curto) elementos.curto.textContent = `${maisCurto.nome} (${formatarDuracao(maisCurto.duracaoSegundos)})`;

  if (comDuracao.length < 2) {
    if (elementos.correlacao) elementos.correlacao.textContent = 'Dados insuficientes';
    return;
  }

  const duracoes = comDuracao.map((album) => Number(album.duracaoSegundos));
  const notas = comDuracao.map((album) => Number(album.media || 0));
  const mediaDuracao = duracoes.reduce((total, valor) => total + valor, 0) / duracoes.length;
  const mediaNota = notas.reduce((total, valor) => total + valor, 0) / notas.length;
  const numerador = duracoes.reduce((total, duracao, index) => total + (duracao - mediaDuracao) * (notas[index] - mediaNota), 0);
  const denominador = Math.sqrt(
    duracoes.reduce((total, duracao) => total + (duracao - mediaDuracao) ** 2, 0) *
    notas.reduce((total, nota) => total + (nota - mediaNota) ** 2, 0)
  );
  const correlacao = denominador ? numerador / denominador : 0;
  const leitura = correlacao >= 0.2 ? 'notas maiores' : correlacao <= -0.2 ? 'notas menores' : 'relação fraca';

  if (elementos.correlacao) elementos.correlacao.textContent = `${leitura} (r = ${correlacao.toFixed(2)})`;
}

function filtrarRegistrosPorOrigem(registros, origem, unicos = true) {
  let filtrados = registros;
  if (origem === 'ineditos') filtrados = registros.filter((item) => !item.isReaudicao && !item.isCaderno);
  if (origem === 'caderno') filtrados = registros.filter((item) => item.isCaderno);
  if (origem === 'reaudicoes') filtrados = registros.filter((item) => item.isReaudicao);
  return unicos ? selecionarRegistrosUnicosPorAlbum(filtrados) : filtrados;
}

function desenharGraficoEvolucaoBanda() {
  const bandas = new Map();
  albunsEvolucaoDisponiveis.forEach((album) => {
    const ano = Number(album.ano);
    const nota = Number(album.media);
    if (!Number.isFinite(ano) || !Number.isFinite(nota)) return;
    const banda = String(album.banda || '').trim() || 'Desconhecida';
    const pontos = bandas.get(banda) || [];
    pontos.push({ x: ano, y: nota, album: album.nome || 'Álbum sem nome' });
    bandas.set(banda, pontos);
  });

  const entradas = [...bandas.entries()];
  const seletor = document.getElementById('filtro-banda-evolucao');
  const filtroGlobal = document.getElementById('filtro-banda-estatistica')?.value || '*';
  const bandaGlobal = filtroGlobal === '*' ? null : filtroGlobal;
  const bandasDisponiveis = bandaGlobal
    ? entradas.filter(([banda]) => banda === bandaGlobal)
    : entradas;

  if (bandaGlobal && bandasDisponiveis.length) {
    bandaEvolucaoSelecionada = bandaGlobal;
  } else if (bandaEvolucaoSelecionada !== '*' &&
    !bandasDisponiveis.some(([banda]) => banda === bandaEvolucaoSelecionada)) {
    if (bandasDisponiveis.length) {
      const indiceAleatorio = Math.floor(Math.random() * bandasDisponiveis.length);
      bandaEvolucaoSelecionada = bandasDisponiveis[indiceAleatorio]?.[0] || bandasDisponiveis[0][0];
    } else {
      bandaEvolucaoSelecionada = null;
    }
  }

  if (seletor) {
    seletor.innerHTML = bandasDisponiveis.length
      ? `<option value="*">Todas</option>${bandasDisponiveis.map(([banda]) =>
        `<option value="${escaparHtml(banda)}">${escaparHtml(banda)}</option>`
      ).join('')}`
      : '<option value="">Sem bandas com dados</option>';
    seletor.value = bandaEvolucaoSelecionada || '';
    seletor.disabled = Boolean(bandaGlobal) || !bandasDisponiveis.length;
  }

  const mostrandoTodas = bandaEvolucaoSelecionada === '*';
  const bandaEscolhida = bandasDisponiveis.find(([banda]) => banda === bandaEvolucaoSelecionada);
  const tituloEvolucao = document.getElementById('grafico-evolucao-banda-selecionada');
  if (tituloEvolucao) {
    tituloEvolucao.textContent = mostrandoTodas
      ? 'Todas as bandas'
      : bandaEscolhida?.[0] || 'Sem dados cadastrados';
  }

  if (graficoEvolucaoBandas) {
    graficoEvolucaoBandas.destroy();
    graficoEvolucaoBandas = null;
  }
  const canvas = document.getElementById('graficoEvolucaoBandas');
  if (!canvas || typeof Chart === 'undefined') return;

  const cores = ['#c19a5b', '#9a5149', '#a8a08f', '#75806d', '#8a7256', '#b66e4d', '#857c70', '#ad8350'];
  const series = mostrandoTodas
    ? bandasDisponiveis
    : bandaEscolhida ? [bandaEscolhida] : [];
  graficoEvolucaoBandas = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    data: {
      datasets: series.map(([banda, valores], indice) => ({
        label: banda,
        data: [...valores].sort((a, b) => a.x - b.x),
        showLine: true,
        borderColor: cores[indice % cores.length],
        backgroundColor: cores[indice % cores.length],
        pointRadius: 5,
        tension: 0.2
      }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => `${context.dataset.label} · ${context.raw.album} · ${context.raw.x} · ${context.raw.y.toFixed(1)}`
          }
        }
      },
      scales: {
        x: {
          type: 'linear',
          title: { display: true, text: 'Ano de lançamento', color: '#b7b2a8' },
          ticks: { color: '#a7a094' },
          grid: { color: 'rgba(210, 195, 170, 0.08)' }
        },
        y: {
          min: 0,
          max: 10,
          title: { display: true, text: 'Nota média', color: '#b7b2a8' },
          ticks: { color: '#a7a094' },
          grid: { color: 'rgba(210, 195, 170, 0.08)' }
        }
      }
    }
  });
}

function renderizarGraficosEstatisticas(albuns, albunsTodasBandas = albuns, registrosAtividade = albuns) {
  renderizarPaginaRanking(albuns);
  albunsEvolucaoDisponiveis = albunsTodasBandas;
  desenharGraficoEvolucaoBanda();
  renderizarGraficoNotaAno(albuns);
  renderizarHeatmapAtividade(registrosAtividade);
  renderizarGraficoTendenciaTemporal(registrosAtividade);
  renderizarGraficoPosicaoFaixas(albuns);
  renderizarGraficoDecadas(albuns);
}

function agruparAlbunsPorDecada(albuns) {
  const decadas = new Map();
  albuns.forEach((album) => {
    const ano = Number(album.ano);
    if (!Number.isFinite(ano) || ano <= 0) return;
    const decada = Math.floor(ano / 10) * 10;
    const grupo = decadas.get(decada) || { decada, totalAlbuns: 0, somaNotas: 0, qtdNotas: 0 };
    grupo.totalAlbuns += 1;
    const nota = album.media === '' || album.media === null || album.media === undefined
      ? Number.NaN
      : Number(album.media);
    if (Number.isFinite(nota) && nota >= 0 && nota <= 10) {
      grupo.somaNotas += nota;
      grupo.qtdNotas += 1;
    }
    decadas.set(decada, grupo);
  });
  return [...decadas.values()]
    .sort((a, b) => a.decada - b.decada)
    .map((grupo) => ({
      ...grupo,
      media: grupo.qtdNotas ? grupo.somaNotas / grupo.qtdNotas : null
    }));
}

function rotuloDecada(decada) {
  const anoRotulo = decada >= 2000
    ? decada
    : decada >= 1900
      ? decada % 100
      : decada;
  return `Anos ${anoRotulo}`;
}

function renderizarGraficoDecadas(albuns) {
  if (graficoDecadas) {
    graficoDecadas.destroy();
    graficoDecadas = null;
  }
  const canvas = document.getElementById('graficoDecadas');
  const resumo = document.getElementById('resumo-grafico-decada');
  if (!canvas || typeof Chart === 'undefined') return;

  const grupos = agruparAlbunsPorDecada(albuns);
  if (resumo) {
    resumo.textContent = grupos.length
      ? ''
      : 'Cadastre álbuns com ano de lançamento para visualizar os dados por década.';
  }
  if (!grupos.length) return;

  graficoDecadas = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: grupos.map((grupo) => rotuloDecada(grupo.decada)),
      datasets: [
        {
          type: 'bar',
          label: 'Quantidade de álbuns',
          data: grupos.map((grupo) => grupo.totalAlbuns),
          yAxisID: 'yAlbuns',
          backgroundColor: 'rgba(138, 43, 226, 0.68)',
          borderColor: '#8A2BE2',
          borderWidth: 1,
          borderRadius: 5,
          maxBarThickness: 48
        },
        {
          type: 'line',
          label: 'Nota média',
          data: grupos.map((grupo) => grupo.media),
          yAxisID: 'yNota',
          borderColor: '#FFD166',
          backgroundColor: '#FFD166',
          pointBackgroundColor: '#FFD166',
          pointBorderColor: '#fff3cf',
          pointBorderWidth: 2,
          pointRadius: 5,
          pointHoverRadius: 8,
          borderWidth: 3,
          tension: 0.25,
          spanGaps: true
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            label: (context) => context.dataset.yAxisID === 'yNota'
              ? !Number.isFinite(context.parsed.y)
                ? `${context.dataset.label}: sem notas`
                : `${context.dataset.label}: ${context.parsed.y.toFixed(2)}/10`
              : `${context.dataset.label}: ${context.parsed.y}`
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#a7a094', maxRotation: 0 },
          grid: { display: false }
        },
        yAlbuns: {
          type: 'linear',
          position: 'left',
          beginAtZero: true,
          title: { display: true, text: 'Quantidade de álbuns', color: '#b7b2a8' },
          ticks: { color: '#c084fc', precision: 0 },
          grid: { color: 'rgba(210, 195, 170, 0.08)' }
        },
        yNota: {
          type: 'linear',
          position: 'right',
          min: 0,
          max: 10,
          title: { display: true, text: 'Nota média (0–10)', color: '#FFD166' },
          ticks: { color: '#FFD166', stepSize: 2 },
          grid: { drawOnChartArea: false }
        }
      }
    }
  });
}

function obterDataAtividade(album) {
  return converterDataReaudicao(
    album.criadoEm || album.dataReouvido || album.dataOriginal || album.atualizadoEm
  );
}

function chaveDataLocal(data) {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function animarHeatmapAoRolar(grade) {
  grade.classList.remove('is-visible');
  [...grade.children].forEach((quadrado, indice) => {
    quadrado.style.setProperty('--heatmap-stagger', `${Math.min(indice * 2, 420)}ms`);
  });
  if (heatmapRevealObserver) heatmapRevealObserver.disconnect();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
    grade.classList.add('is-visible');
    return;
  }
  heatmapRevealObserver = new IntersectionObserver((entradas, observador) => {
    if (!entradas.some((entrada) => entrada.isIntersecting)) return;
    grade.classList.add('is-visible');
    observador.disconnect();
  }, { threshold: 0.12 });
  heatmapRevealObserver.observe(grade);
}

function renderizarHeatmapAtividade(albuns) {
  const grade = document.getElementById('heatmap-atividade');
  if (!grade) return;

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - 364);
  inicio.setDate(inicio.getDate() - inicio.getDay());
  const inicioChave = chaveDataLocal(inicio);
  const hojeChave = chaveDataLocal(hoje);
  const contagemPorDia = new Map();
  albuns.forEach((album) => {
    const data = obterDataAtividade(album);
    if (!data) return;
    const chave = chaveDataLocal(data);
    if (chave < inicioChave || chave > hojeChave) return;
    contagemPorDia.set(chave, (contagemPorDia.get(chave) || 0) + 1);
  });

  const maximo = Math.max(0, ...contagemPorDia.values());
  const fragmento = document.createDocumentFragment();

  for (const data = new Date(inicio); data <= hoje; data.setDate(data.getDate() + 1)) {
    const chave = chaveDataLocal(data);
    const quantidade = contagemPorDia.get(chave) || 0;
    const nivel = quantidade
      ? Math.min(4, Math.max(1, Math.ceil((quantidade / maximo) * 4)))
      : 0;
    const quadrado = document.createElement('span');
    const dataLegivel = new Intl.DateTimeFormat('pt-BR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(data);
    quadrado.className = `heatmap-dia heatmap-nivel-${nivel}`;
    quadrado.title = `${dataLegivel}: ${quantidade} ${quantidade === 1 ? 'registro' : 'registros'}`;
    quadrado.dataset.tooltip = quadrado.title;
    quadrado.setAttribute('aria-label', quadrado.title);
    quadrado.setAttribute('role', 'img');
    fragmento.appendChild(quadrado);
  }

  grade.replaceChildren(fragmento);
  animarHeatmapAoRolar(grade);
}

function renderizarGraficoTendenciaTemporal(albuns) {
  if (graficoTendenciaTemporal) {
    graficoTendenciaTemporal.destroy();
    graficoTendenciaTemporal = null;
  }

  const canvas = document.getElementById('graficoTendenciaTemporal');
  const resumo = document.getElementById('resumo-tendencia-temporal');
  const meses = new Map();
  albuns.forEach((album) => {
    const data = obterDataAtividade(album);
    if (!data) return;
    const chave = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`;
    const periodo = meses.get(chave) || { ano: data.getFullYear(), mes: data.getMonth(), quantidade: 0, somaNotas: 0, quantidadeNotas: 0 };
    periodo.quantidade += 1;
    const nota = album.media === '' || album.media === null || album.media === undefined
      ? Number.NaN
      : Number(album.media);
    if (Number.isFinite(nota) && nota >= 0 && nota <= 10) {
      periodo.somaNotas += nota;
      periodo.quantidadeNotas += 1;
    }
    meses.set(chave, periodo);
  });

  const chavesOrdenadas = [...meses.keys()].sort();
  if (!chavesOrdenadas.length) {
    if (resumo) resumo.textContent = 'Ainda não há datas de avaliação disponíveis para calcular a tendência.';
    return;
  }

  const periodos = chavesOrdenadas.map((chave) => meses.get(chave));

  const labels = periodos.map((periodo) =>
    new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit' })
      .format(new Date(periodo.ano, periodo.mes, 1))
  );
  const medias = periodos.map((periodo) =>
    periodo.quantidadeNotas ? periodo.somaNotas / periodo.quantidadeNotas : null
  );
  const pontosNota = medias
    .map((nota, indice) => nota === null ? null : {
      x: periodos[indice].ano * 12 + periodos[indice].mes,
      y: nota
    })
    .filter(Boolean);

  let linhaTendencia = periodos.map(() => null);
  let variacaoTendencia = null;
  if (pontosNota.length >= 2) {
    const mediaX = pontosNota.reduce((total, ponto) => total + ponto.x, 0) / pontosNota.length;
    const mediaY = pontosNota.reduce((total, ponto) => total + ponto.y, 0) / pontosNota.length;
    const numerador = pontosNota.reduce((total, ponto) => total + (ponto.x - mediaX) * (ponto.y - mediaY), 0);
    const denominador = pontosNota.reduce((total, ponto) => total + (ponto.x - mediaX) ** 2, 0);
    const inclinacao = denominador ? numerador / denominador : 0;
    const intercepto = mediaY - inclinacao * mediaX;
    linhaTendencia = periodos.map((periodo) =>
      intercepto + inclinacao * (periodo.ano * 12 + periodo.mes)
    );
    variacaoTendencia = linhaTendencia[linhaTendencia.length - 1] - linhaTendencia[0];
  }

  if (resumo) {
    if (variacaoTendencia === null) {
      resumo.textContent = 'São necessários ao menos dois períodos com notas para estimar uma tendência.';
    } else if (Math.abs(variacaoTendencia) < 0.05) {
      resumo.textContent = 'A tendência estimada das notas está estável no período selecionado.';
    } else {
      const direcao = variacaoTendencia > 0 ? 'subindo' : 'caindo';
      resumo.textContent = `A tendência estimada está ${direcao} ${Math.abs(variacaoTendencia).toFixed(2)} ponto(s) entre o início e o fim do período.`;
    }
  }
  if (!canvas || typeof Chart === 'undefined') return;

  graficoTendenciaTemporal = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          type: 'bar',
          label: 'Álbuns avaliados',
          data: periodos.map((periodo) => periodo.quantidade),
          yAxisID: 'yVolume',
          backgroundColor: 'rgba(182, 139, 82, 0.58)',
          borderColor: '#b68b52',
          borderWidth: 1,
          borderRadius: 4
        },
        {
          type: 'line',
          label: 'Nota média',
          data: medias,
          yAxisID: 'yNotas',
          borderColor: '#f0d08b',
          backgroundColor: '#f0d08b',
          pointBackgroundColor: '#f0d08b',
          pointRadius: 3,
          pointHoverRadius: 6,
          borderWidth: 2,
          tension: 0.25,
          spanGaps: true
        },
        {
          type: 'line',
          label: 'Tendência das notas',
          data: linhaTendencia,
          yAxisID: 'yNotas',
          borderColor: '#c76d55',
          backgroundColor: '#c76d55',
          pointRadius: 0,
          borderWidth: 2,
          borderDash: [7, 5],
          tension: 0,
          spanGaps: true
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            title: (items) => items[0]?.label || '',
            label: (context) => {
              const valor = context.parsed.y;
              if (valor === null || valor === undefined) return `${context.dataset.label}: sem notas`;
              return context.dataset.yAxisID === 'yNotas'
                ? `${context.dataset.label}: ${valor.toFixed(2)}/10`
                : `${context.dataset.label}: ${valor}`;
            }
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#a7a094', maxTicksLimit: 14, maxRotation: 0 },
          grid: { display: false }
        },
        yVolume: {
          beginAtZero: true,
          title: { display: true, text: 'Álbuns', color: '#b7b2a8' },
          ticks: { color: '#a7a094', precision: 0 },
          grid: { color: 'rgba(210, 195, 170, 0.08)' }
        },
        yNotas: {
          position: 'right',
          min: 0,
          max: 10,
          title: { display: true, text: 'Nota média (0–10)', color: '#b7b2a8' },
          ticks: { color: '#a7a094', stepSize: 2 },
          grid: { drawOnChartArea: false }
        }
      }
    }
  });
}

function renderizarGraficoPosicaoFaixas(albuns) {
  if (graficoPosicaoFaixas) {
    graficoPosicaoFaixas.destroy();
    graficoPosicaoFaixas = null;
  }

  const canvas = document.getElementById('graficoPosicaoFaixas');
  if (!canvas || typeof Chart === 'undefined') return;

  const contagem = new Map();
  albuns.forEach((album) => {
    const faixas = Array.isArray(album.faixas) ? album.faixas : [];
    const posicaoInformada = Number(album.faixaFavoritaNumero);
    const posicao = Number.isInteger(posicaoInformada) && posicaoInformada > 0 &&
      (!faixas.length || posicaoInformada <= faixas.length)
      ? posicaoInformada
      : faixas.findIndex((faixa) => faixa.favorita) + 1;
    if (!Number.isInteger(posicao) || posicao < 1 || (faixas.length && posicao > faixas.length)) return;
    contagem.set(posicao, (contagem.get(posicao) || 0) + 1);
  });

  const posicoesOrdenadas = [...contagem.keys()].sort((a, b) => a - b);
  const labels = posicoesOrdenadas.map((posicao) => `Faixa ${posicao}`);
  const totais = posicoesOrdenadas.map((posicao) => contagem.get(posicao));
  const alturaGrafico = Math.max(260, Math.min(780, labels.length * 34 + 70));
  canvas.parentElement.style.height = `${alturaGrafico}px`;

  graficoPosicaoFaixas = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Álbuns com esta faixa favorita',
        data: totais,
        backgroundColor: 'rgba(182, 139, 82, 0.72)',
        borderColor: '#c19a5b',
        borderWidth: 1,
        borderRadius: 7
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      indexAxis: 'y',
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (context) => `${context.parsed.x} álbum(ns)` } }
      },
      scales: {
        x: {
          beginAtZero: true,
          ticks: { color: '#a7a094', precision: 0 },
          grid: { color: 'rgba(210, 195, 170, 0.08)' }
        },
        y: { ticks: { color: '#c9c2b5', autoSkip: false }, grid: { display: false } }
      }
    }
  });
}

function renderizarGraficoNotaAno(albuns) {
  if (graficoNotaAno) {
    graficoNotaAno.destroy();
    graficoNotaAno = null;
  }

  const canvas = document.getElementById('graficoNotaAno');
  if (!canvas || typeof Chart === 'undefined') return;

  const dados = albuns
    .map((album) => {
      const nota = album.media === '' || album.media === null || album.media === undefined
        ? Number.NaN
        : Number(album.media);
      return {
        ano: Number(album.ano),
        nota,
        nome: album.nome || 'Álbum sem nome',
        banda: String(album.banda || '').trim() || 'Banda desconhecida'
      };
    })
    .filter((album) => Number.isFinite(album.ano) && album.ano > 0 && Number.isFinite(album.nota))
    .sort((a, b) => a.ano - b.ano);
  const anos = dados.map((album) => album.ano);
  const menorAno = anos.length ? Math.min(...anos) : 1900;
  const maiorAno = anos.length ? Math.max(...anos) : 2100;

  graficoNotaAno = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    data: {
      datasets: [{
        label: 'Nota Média do Álbum',
        data: dados.map((album) => ({
          x: album.ano,
          y: album.nota,
          album: album.nome,
          banda: album.banda,
          ano: album.ano,
          nota: album.nota
        })),
        showLine: true,
        borderColor: '#c19a5b',
        backgroundColor: 'rgba(193, 154, 91, 0.18)',
        borderWidth: 1,
        tension: 0.18,
        pointRadius: 6,
        pointHoverRadius: 9,
        pointBackgroundColor: '#d8b576',
        pointBorderColor: '#f0e9dc',
        pointBorderWidth: 1.5
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { labels: { color: '#c9c2b5' } },
        tooltip: {
          callbacks: {
            title: (items) => {
              const item = items[0]?.raw || {};
              return `${item.banda || 'Banda desconhecida'} · ${item.album || 'Álbum sem nome'}`;
            },
            label: (context) => {
              const item = context.raw || {};
              return `Ano: ${item.ano || '-'} · Nota: ${(item.nota ?? context.parsed.y).toFixed(1)}`;
            }
          }
        }
      },
      scales: {
        x: {
          type: 'linear',
          min: menorAno - 1,
          max: maiorAno + 1,
          title: { display: true, text: 'Ano de lançamento', color: '#d1c5ae' },
          ticks: {
            color: '#c2b59d',
            autoSkip: true,
            maxTicksLimit: 12,
            maxRotation: 0,
            callback: (value) => Number.isInteger(Number(value)) ? String(value) : ''
          },
          grid: { color: 'rgba(210, 195, 170, 0.1)' },
          border: { color: 'rgba(210, 195, 170, 0.25)' }
        },
        y: {
          min: -1,
          max: 10,
          title: { display: true, text: 'Nota média', color: '#d1c5ae' },
          ticks: { color: '#c2b59d', stepSize: 1, maxTicksLimit: 12 },
          grid: { color: 'rgba(210, 195, 170, 0.1)' },
          border: { color: 'rgba(210, 195, 170, 0.25)' }
        }
      }
    }
  });
}

function renderizarPaginaRanking(albuns) {
  const ranking = document.getElementById('ranking-albuns');
  const paginacao = document.getElementById('paginacao-ranking');
  const infoPagina = document.getElementById('ranking-pagina-info');
  const botaoAnterior = document.getElementById('ranking-anterior');
  const botaoProxima = document.getElementById('ranking-proxima');
  if (!ranking) return;

  const ordenados = [...albuns].sort((a, b) => Number(b.media || 0) - Number(a.media || 0));
  const totalPaginas = Math.max(1, Math.ceil(ordenados.length / ALBUNS_POR_PAGINA_RANKING));
  paginaRankingAtual = Math.min(Math.max(1, paginaRankingAtual), totalPaginas);
  const inicio = (paginaRankingAtual - 1) * ALBUNS_POR_PAGINA_RANKING;
  const pagina = ordenados.slice(inicio, inicio + ALBUNS_POR_PAGINA_RANKING);

  ranking.innerHTML = pagina.length ? pagina.map((album, indice) => `
    <li value="${inicio + indice + 1}"><span>${escaparHtml(album.nome || 'Álbum sem nome')} <small>${escaparHtml(album.banda || '')}</small></span><strong>${Number(album.media || 0).toFixed(1)}</strong></li>
  `).join('') : '<li class="empty-state">Sem avaliações para ranquear.</li>';

  if (infoPagina) infoPagina.textContent = `Página ${paginaRankingAtual} de ${totalPaginas}`;
  if (botaoAnterior) botaoAnterior.disabled = paginaRankingAtual <= 1;
  if (botaoProxima) botaoProxima.disabled = paginaRankingAtual >= totalPaginas;
  if (paginacao) paginacao.classList.toggle('escondido', ordenados.length <= ALBUNS_POR_PAGINA_RANKING);
}

function obterAlbunsSelecionadosEstatisticas() {
  const filtro = document.getElementById('filtro-tipo-estatistica').value;
  const banda = document.getElementById('filtro-banda-estatistica').value;
  let albuns = filtrarRegistrosPorOrigem(registrosEstatisticas, filtro);
  if (banda && banda !== '*') {
    albuns = albuns.filter((album) => (String(album.banda || '').trim() || 'Desconhecida') === banda);
  }
  return albuns;
}

function atualizarSeletorBandaEstatisticas(albuns) {
  const seletor = document.getElementById('filtro-banda-estatistica');
  if (!seletor) return '*';

  const contagem = new Map();
  albuns.forEach((album) => {
    const banda = String(album.banda || '').trim() || 'Desconhecida';
    contagem.set(banda, (contagem.get(banda) || 0) + 1);
  });
  const bandas = [...contagem.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'));
  const valorAnterior = seletor.value;
  const valorPadrao = '*';

  seletor.innerHTML = [
    `<option value="*">Todas as bandas (${albuns.length})</option>`,
    ...bandas.map(([banda, total]) => `<option value="${escaparHtml(banda)}">${escaparHtml(banda)} (${total})</option>`)
  ].join('');
  seletor.value = valorAnterior === '*' || contagem.has(valorAnterior) ? valorAnterior : valorPadrao;
  if (!seletor.value) seletor.value = valorPadrao;
  return seletor.value || '*';
}

function atualizarMetricasBandas(albunsFiltrados) {
  const bandasPorNota = new Map();
  albunsFiltrados.forEach((album) => {
    const banda = String(album.banda || 'Desconhecida').trim();
    const valores = bandasPorNota.get(banda) || { soma: 0, quantidade: 0 };
    valores.soma += Number(album.media || 0);
    valores.quantidade += 1;
    bandasPorNota.set(banda, valores);
  });
  const favorita = [...bandasPorNota.entries()].map(([banda, dados]) => ({ banda, media: dados.soma / dados.quantidade }))
    .sort((a, b) => b.media - a.media)[0];
  const reproducoes = new Map();
  albunsFiltrados.forEach((registro) => {
    const banda = String(registro.banda || 'Desconhecida').trim();
    reproducoes.set(banda, (reproducoes.get(banda) || 0) + 1);
  });
  const maisOuvida = [...reproducoes.entries()].sort((a, b) => b[1] - a[1])[0];
  const reaudicoes = new Map();
  albunsFiltrados.filter((registro) => registro.isReaudicao && !registro.isCaderno).forEach((registro) => {
    const banda = String(registro.banda || 'Desconhecida').trim();
    reaudicoes.set(banda, (reaudicoes.get(banda) || 0) + 1);
  });
  const maisReouvida = [...reaudicoes.entries()].sort((a, b) => b[1] - a[1])[0];
  const posicoesFavoritas = new Map();
  albunsFiltrados.forEach((album) => {
    const posicao = Number(album.faixaFavoritaNumero) || (Array.isArray(album.faixas) ? album.faixas.findIndex((faixa) => faixa.favorita) + 1 : 0);
    if (posicao > 0) posicoesFavoritas.set(posicao, (posicoesFavoritas.get(posicao) || 0) + 1);
  });
  const faixaMaisEscolhida = [...posicoesFavoritas.entries()].sort((a, b) => b[1] - a[1])[0];
  document.getElementById('stat-banda-top').textContent = favorita ? `${favorita.banda} (${favorita.media.toFixed(2)}/10)` : '-';
  document.getElementById('stat-banda-mais-ouvida').textContent = maisOuvida ? `${maisOuvida[0]} (${maisOuvida[1]} audições)` : '-';
  document.getElementById('stat-banda-reaudicoes').textContent = maisReouvida ? `${maisReouvida[0]} (${maisReouvida[1]} ré-audições)` : '-';
  document.getElementById('stat-faixa-favorita').textContent = faixaMaisEscolhida ? `Faixa ${faixaMaisEscolhida[0]} (${faixaMaisEscolhida[1]} vezes)` : '-';
}

function selecionarRegistrosUnicosPorAlbum(registros) {
  const unicos = new Map();
  const prioridade = (registro) => registro.isReaudicao ? 2 : registro.isCaderno ? 1 : 0;
  const dataDoRegistro = (registro) => converterDataReaudicao(registro.dataReouvido || registro.criadoEm || registro.atualizadoEm)?.getTime() || 0;

  registros.forEach((registro) => {
    const temIdentidade = normalizarTexto(registro.banda) && normalizarTexto(registro.nome);
    const chaveFinal = temIdentidade
      ? criarChaveAlbum(registro.banda, registro.nome)
      : `registro_${registro.id}`;
    const existente = unicos.get(chaveFinal);
    if (!existente || prioridade(registro) > prioridade(existente) ||
      (prioridade(registro) === prioridade(existente) && dataDoRegistro(registro) > dataDoRegistro(existente))) {
      unicos.set(chaveFinal, registro);
    }
  });
  return [...unicos.values()];
}

function criarRegistrosHistoricoEstatisticas(id, dado) {
  const ehCaderno = registroVeioDoCaderno(dado);
  const nomeAlbum = dado.nomeCaderno || dado.nomeAlbum || dado.album || dado.nome || 'Álbum sem nome';
  const nomeBanda = dado.bandaCaderno || dado.nomeBanda || dado.banda || 'Artista não informado';
  const notaAntiga = Number.parseFloat(dado.notaAntiga ?? dado.notaOriginal ?? dado.notaCaderno ?? dado.mediaAntiga);
  const registros = [];

  if (ehCaderno && Number.isFinite(notaAntiga)) {
    registros.push({
      id: `${id}-caderno`,
      ...dado,
      nome: nomeAlbum,
      banda: nomeBanda,
      media: notaAntiga,
      criadoEm: converterDataReaudicao(dado.dataOriginal || dado.dataReouvido || dado.criadoEm),
      isReaudicao: false,
      isCaderno: true,
      origemRegistro: 'Caderno antigo'
    });
  }

  const notaAtual = Number.parseFloat(dado.notaAtual ?? dado.media ?? dado.nota);
  if ((!ehCaderno || dado.integradoAlbumPrincipal) && Number.isFinite(notaAtual)) {
    registros.push({
      id: `${id}-reaudicao`,
      ...dado,
      nome: nomeAlbum,
      banda: nomeBanda,
      media: notaAtual,
      criadoEm: converterDataReaudicao(dado.dataReouvido || dado.criadoEm),
      isReaudicao: true,
      isCaderno: false,
      origemRegistro: 'Ré-audição'
    });
  }
  return registros;
}

function escaparCampoCSV(valor) {
  const texto = String(valor ?? '');
  return `"${texto.replace(/"/g, '""')}"`;
}

function formatarDataBackupCSV(valor) {
  const data = converterDataReaudicao(valor);
  return data
    ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(data)
    : '';
}

function obterNumeroFaixaFavorita(album) {
  const numeroInformado = Number(album.faixaFavoritaNumero);
  const faixas = Array.isArray(album.faixas) ? album.faixas : [];
  if (Number.isInteger(numeroInformado) && numeroInformado > 0 &&
    (!faixas.length || numeroInformado <= faixas.length)) return numeroInformado;
  if (!faixas.length) return '';
  const indiceFavorito = faixas.findIndex((faixa) => faixa.favorita);
  return indiceFavorito >= 0 ? indiceFavorito + 1 : '';
}

async function exportarBackupCSV() {
  const botao = document.getElementById('btn-exportar-backup-csv');
  if (!usuarioAtual?.uid) {
    mostrarToast('Entre na sua conta para exportar o backup.', 'erro');
    return;
  }

  botao.disabled = true;
  try {
    await carregarEstatisticas(true);
    if (!registrosEstatisticas.length) {
      mostrarToast('Não há álbuns cadastrados para exportar.', 'erro');
      return;
    }

    const linhas = [[
      'Álbum',
      'Artista',
      'Nota',
      'Data Adicionada',
      'Última Modificação',
      'Faixa Favorita'
    ]];
    registrosEstatisticas.forEach((album) => {
      linhas.push([
        album.nome || '',
        album.banda || '',
        album.media ?? album.nota ?? '',
        formatarDataBackupCSV(album.criadoEm || album.dataReouvido),
        formatarDataBackupCSV(album.atualizadoEm || album.criadoEm || album.dataReouvido),
        obterNumeroFaixaFavorita(album),
      ]);
    });

    const conteudo = linhas.map((linha) => linha.map(escaparCampoCSV).join(';')).join('\r\n');
    const arquivo = new Blob([`\uFEFF${conteudo}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(arquivo);
    const link = document.createElement('a');
    link.href = url;
    link.download = `backup-albuns-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    mostrarToast('Backup CSV exportado com sucesso.');
  } catch (error) {
    console.error('Erro ao exportar backup CSV:', error);
    mostrarToast('Não foi possível exportar o backup CSV.', 'erro');
  } finally {
    botao.disabled = false;
  }
}

document.getElementById('filtro-tipo-estatistica').addEventListener('change', () => {
  paginaRankingAtual = 1;
  paginaTimelineAtual = 1;
  carregarEstatisticas(true);
});
document.getElementById('btn-exportar-backup-csv').addEventListener('click', exportarBackupCSV);
document.getElementById('filtro-banda-estatistica').addEventListener('change', () => {
  paginaRankingAtual = 1;
  paginaTimelineAtual = 1;
  carregarEstatisticas(false);
});
document.getElementById('filtro-banda-evolucao').addEventListener('change', (evento) => {
  bandaEvolucaoSelecionada = evento.target.value || null;
  desenharGraficoEvolucaoBanda();
});
document.getElementById('ranking-anterior').addEventListener('click', () => {
  paginaRankingAtual = Math.max(1, paginaRankingAtual - 1);
  renderizarPaginaRanking(obterAlbunsSelecionadosEstatisticas());
});
document.getElementById('ranking-proxima').addEventListener('click', () => {
  paginaRankingAtual += 1;
  renderizarPaginaRanking(obterAlbunsSelecionadosEstatisticas());
});
document.getElementById('timeline-anterior').addEventListener('click', () => {
  paginaTimelineAtual = Math.max(1, paginaTimelineAtual - 1);
  const filtro = document.getElementById('filtro-tipo-estatistica').value;
  let base = filtrarRegistrosPorOrigem(registrosEstatisticas, filtro, false);
  const banda = document.getElementById('filtro-banda-estatistica').value;
  if (banda && banda !== '*') base = base.filter((album) => (String(album.banda || '').trim() || 'Desconhecida') === banda);
  carregarTimeline(base);
});
document.getElementById('timeline-proxima').addEventListener('click', () => {
  paginaTimelineAtual += 1;
  const filtro = document.getElementById('filtro-tipo-estatistica').value;
  let base = filtrarRegistrosPorOrigem(registrosEstatisticas, filtro, false);
  const banda = document.getElementById('filtro-banda-estatistica').value;
  if (banda && banda !== '*') base = base.filter((album) => (String(album.banda || '').trim() || 'Desconhecida') === banda);
  carregarTimeline(base);
});

// ESTATÍSTICAS
async function carregarEstatisticas(recarregarDados = true) {
  if (recarregarDados) {
    const [albunsSnapshot, historicoSnapshot] = await Promise.all([
      getDocs(query(collection(db, 'albuns'), where('userId', '==', usuarioAtual.uid))),
      getDocs(query(collection(db, 'historico_reaudicoes'), where('userId', '==', usuarioAtual.uid)))
    ]);
    const albunsIneditos = albunsSnapshot.docs
      .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
      .filter((album) => !album.isReaudicao && !album.integradoAlbumPrincipal)
      .map((album) => ({ ...album, isReaudicao: false, isCaderno: false, origemRegistro: 'Inédito' }));
    const historico = historicoSnapshot.docs.flatMap((docSnap) => criarRegistrosHistoricoEstatisticas(docSnap.id, docSnap.data()));
    registrosEstatisticas = [...albunsIneditos, ...historico];
  }
  const filtro = document.getElementById('filtro-tipo-estatistica').value;
  const albunsTodasBandas = filtrarRegistrosPorOrigem(registrosEstatisticas, filtro);
  const bandaSelecionada = atualizarSeletorBandaEstatisticas(albunsTodasBandas);
  const albuns = bandaSelecionada === '*'
    ? albunsTodasBandas
    : albunsTodasBandas.filter((album) => (String(album.banda || '').trim() || 'Desconhecida') === bandaSelecionada);
  let registrosAtividade = filtrarRegistrosPorOrigem(registrosEstatisticas, filtro, false);
  if (bandaSelecionada !== '*') {
    registrosAtividade = registrosAtividade.filter((album) =>
      (String(album.banda || '').trim() || 'Desconhecida') === bandaSelecionada
    );
  }
  renderizarGraficosEstatisticas(albuns, albunsTodasBandas, registrosAtividade);
  atualizarMetricasBandas(albuns);

  document.getElementById('stat-total').innerText = albuns.length;

  if (albuns.length === 0) {
    document.getElementById('stat-melhor').innerText = '-';
    document.getElementById('stat-pior').innerText = '-';
    document.getElementById('stat-banda-top').innerText = '-';
    document.getElementById('stat-banda-mais-ouvida').innerText = '-';
    document.getElementById('stat-banda-reaudicoes').innerText = '-';
    document.getElementById('stat-faixa-favorita').innerText = '-';
    document.getElementById('stat-banda-pior').innerText = '-';
    document.getElementById('stat-bandas-diferentes').innerText = '0';
    document.getElementById('stat-decada-media').innerText = '-';
    document.getElementById('stat-decada-qtd').innerText = '-';
    document.getElementById('stat-dia-ativo').innerText = '-';
    document.getElementById('stat-dias-off').innerText = '-';
    document.getElementById('stat-media-faixas').innerText = '0';
    document.getElementById('stat-album-extenso').innerText = '-';
    document.getElementById('stat-album-enxuto').innerText = '-';
    document.getElementById('stat-total-faixas').innerText = '0';
    document.getElementById('stat-tendencia').innerText = '-';
    document.getElementById('stat-mes-produtivo').innerText = '-';
    document.getElementById('stat-album-longo').innerText = '-';
    document.getElementById('stat-album-curto').innerText = '-';
    document.getElementById('stat-correlacao-duracao').innerText = '-';
    atualizarMetricasAudicao([]);
    carregarTimeline([]);
    return;
  }

  atualizarMetricasAudicao(albuns);

  const albunsPorNota = [...albuns].sort((a, b) => b.media - a.media);
  document.getElementById('stat-melhor').innerText = `${albunsPorNota[0].nome} (${albunsPorNota[0].media})`;
  document.getElementById('stat-pior').innerText = `${albunsPorNota[albunsPorNota.length - 1].nome} (${albunsPorNota[albunsPorNota.length - 1].media})`;

  const contagemBandas = new Map();
  albuns.forEach(a => {
    const b = String(a.banda || '').trim() || 'Desconhecida';
    contagemBandas.set(b, (contagemBandas.get(b) || 0) + 1);
  });
  document.getElementById('stat-bandas-diferentes').innerText = new Set(
    albuns.map((album) => (String(album.banda || '').trim() || 'Desconhecida'))
  ).size;

  const totalFaixas = albuns.reduce((total, album) => total + (Array.isArray(album.faixas) ? album.faixas.length : 0), 0);
  const mediaFaixas = totalFaixas / albuns.length;
  const albumExtenso = [...albuns].sort((a, b) => (Array.isArray(b.faixas) ? b.faixas.length : 0) - (Array.isArray(a.faixas) ? a.faixas.length : 0))[0];
  const albumEnxuto = [...albuns].sort((a, b) => (Array.isArray(a.faixas) ? a.faixas.length : 0) - (Array.isArray(b.faixas) ? b.faixas.length : 0))[0];

  document.getElementById('stat-media-faixas').innerText = `${mediaFaixas.toFixed(1)} faixas/álbum`;
  document.getElementById('stat-album-extenso').innerText = `${albumExtenso?.nome || '-'} (${albumExtenso?.faixas?.length || 0})`;
  document.getElementById('stat-album-enxuto').innerText = `${albumEnxuto?.nome || '-'} (${albumEnxuto?.faixas?.length || 0})`;
  document.getElementById('stat-total-faixas').innerText = totalFaixas;

  let decadaMaiorMedia = '-';
  let maiorMedia = 0;
  let decadaMaisQtd = '-';
  let maiorQtd = 0;

  agruparAlbunsPorDecada(albuns).forEach(({ decada, totalAlbuns, media }) => {
    if (totalAlbuns > maiorQtd) {
      maiorQtd = totalAlbuns;
      decadaMaisQtd = `${decada}s (${totalAlbuns} álbuns)`;
    }
    const mediaArredondada = media === null ? null : Number(media.toFixed(2));
    if (mediaArredondada !== null && (decadaMaiorMedia === '-' || mediaArredondada > maiorMedia)) {
      maiorMedia = mediaArredondada;
      decadaMaiorMedia = `${decada}s (${mediaArredondada} de média)`;
    }
  });

  document.getElementById('stat-decada-media').innerText = decadaMaiorMedia;
  document.getElementById('stat-decada-qtd').innerText = decadaMaisQtd;

  const datasContagem = {};
  let dataMaisRecente = null;

  albuns.forEach(a => {
    if (a.criadoEm) {
      const dataObj = new Date(a.criadoEm);
      const dataFormatada = dataObj.toLocaleDateString('pt-BR');
      datasContagem[dataFormatada] = (datasContagem[dataFormatada] || 0) + 1;

      if (!dataMaisRecente || dataObj > dataMaisRecente) {
        dataMaisRecente = dataObj;
      }
    }
  });

  if (Object.keys(datasContagem).length > 0) {
    const diaMaisAtivo = Object.keys(datasContagem).reduce((a, b) => datasContagem[a] > datasContagem[b] ? a : b);
    document.getElementById('stat-dia-ativo').innerText = `${diaMaisAtivo} (${datasContagem[diaMaisAtivo]} add)`;
  } else {
    document.getElementById('stat-dia-ativo').innerText = '-';
  }

  if (dataMaisRecente) {
    const hoje = new Date();
    const diffTempo = Math.abs(hoje - dataMaisRecente);
    const diffDias = Math.floor(diffTempo / (1000 * 60 * 60 * 24));

    if (diffDias === 0) {
      document.getElementById('stat-dias-off').innerText = 'Hoje!';
    } else {
      document.getElementById('stat-dias-off').innerText = `Há ${diffDias} dia(s)`;
    }
  } else {
    document.getElementById('stat-dias-off').innerText = '-';
  }

  const bandasResumo = [...contagemBandas.entries()].map(([banda, quantidade]) => {
    const albunsDaBanda = albuns.filter(album => ((album.banda || '').trim() || 'Desconhecida') === banda);
    const somaMedia = albunsDaBanda.reduce((total, album) => total + Number(album.media || 0), 0);
    const mediaBanda = albunsDaBanda.length ? somaMedia / albunsDaBanda.length : 0;
    return {
      banda,
      quantidade,
      media: Number(mediaBanda.toFixed(2))
    };
  }).sort((a, b) => b.media - a.media || b.quantidade - a.quantidade);

  // Calcular banda com a menor nota média
  const bandaPior = bandasResumo[bandasResumo.length - 1];
  document.getElementById('stat-banda-pior').innerText = bandaPior ? `${bandaPior.banda} (${bandaPior.media.toFixed(2)}/10)` : '-';

  // Calcular tendência de notas
  const albunsPorData = [...albuns].filter(a => a.criadoEm).sort((a, b) => new Date(a.criadoEm) - new Date(b.criadoEm));
  if (albunsPorData.length >= 2) {
    const metadeAtual = albunsPorData.slice(-Math.floor(albunsPorData.length / 2));
    const metadeAnterior = albunsPorData.slice(0, Math.floor(albunsPorData.length / 2));
    
    const mediaAtual = metadeAtual.reduce((sum, a) => sum + (a.media || 0), 0) / metadeAtual.length;
    const mediaAnterior = metadeAnterior.reduce((sum, a) => sum + (a.media || 0), 0) / metadeAnterior.length;
    
    const diferenca = (mediaAtual - mediaAnterior).toFixed(2);
    const tendenciaIcon = document.getElementById('tendencia-icon');
    const tendenciaText = document.getElementById('stat-tendencia');
    
    if (diferenca > 0) {
      tendenciaIcon.textContent = '📈';
      tendenciaText.innerText = `+${diferenca} (Melhorando!)`;
      tendenciaText.style.color = 'var(--primary)';
    } else if (diferenca < 0) {
      tendenciaIcon.textContent = '📉';
      tendenciaText.innerText = `${diferenca} (Em queda)`;
      tendenciaText.style.color = 'var(--danger)';
    } else {
      tendenciaIcon.textContent = '➡️';
      tendenciaText.innerText = 'Estável';
      tendenciaText.style.color = 'var(--warning)';
    }
  }

  // Calcular mês mais produtivo
  const mesPorContagem = {};
  albuns.forEach(a => {
    if (a.criadoEm) {
      const data = new Date(a.criadoEm);
      const mesAno = data.toLocaleDateString('pt-BR', { year: 'numeric', month: 'long' });
      mesPorContagem[mesAno] = (mesPorContagem[mesAno] || 0) + 1;
    }
  });

  if (Object.keys(mesPorContagem).length > 0) {
    const mesMaisProdutivo = Object.keys(mesPorContagem).reduce((a, b) => mesPorContagem[a] > mesPorContagem[b] ? a : b);
    document.getElementById('stat-mes-produtivo').innerText = `${mesMaisProdutivo} (${mesPorContagem[mesMaisProdutivo]} álbuns)`;
  } else {
    document.getElementById('stat-mes-produtivo').innerText = '-';
  }

  // Carregar Timeline
  let registrosTimeline = filtrarRegistrosPorOrigem(registrosEstatisticas, filtro, false);
  if (bandaSelecionada !== '*') {
    registrosTimeline = registrosTimeline.filter((album) =>
      (String(album.banda || '').trim() || 'Desconhecida') === bandaSelecionada
    );
  }
  carregarTimeline(registrosTimeline);
}

// Timeline de histórico
function carregarTimeline(albuns) {
  const timelineContainer = document.getElementById('timeline-albuns');
  const paginacao = document.getElementById('paginacao-timeline');
  const infoPagina = document.getElementById('timeline-pagina-info');
  const botaoAnterior = document.getElementById('timeline-anterior');
  const botaoProxima = document.getElementById('timeline-proxima');
  if (!timelineContainer) return;

  const timestampDoAlbum = (album) => converterDataReaudicao(album.criadoEm)?.getTime() || 0;
  const todosAlbunsPorData = [...albuns].sort((a, b) => timestampDoAlbum(b) - timestampDoAlbum(a));
  const totalPaginas = Math.max(1, Math.ceil(todosAlbunsPorData.length / ALBUNS_POR_PAGINA_TIMELINE));
  paginaTimelineAtual = Math.min(Math.max(1, paginaTimelineAtual), totalPaginas);
  const inicio = (paginaTimelineAtual - 1) * ALBUNS_POR_PAGINA_TIMELINE;
  const albunsPorData = todosAlbunsPorData.slice(inicio, inicio + ALBUNS_POR_PAGINA_TIMELINE);

  if (albunsPorData.length === 0) {
    timelineContainer.innerHTML = '<p style="text-align: center; color: var(--muted); padding: 20px;">Nenhum álbum adicionado ainda.</p>';
  } else {
    timelineContainer.innerHTML = albunsPorData.map(album => {
      const data = converterDataReaudicao(album.criadoEm);
      const dataFormatada = data
        ? data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : 'Data não informada';
      return `
        <div class="timeline-item" onclick="navegarPara('sec-dashboard')">
          <div class="timeline-item-time">${escaparHtml(dataFormatada)}</div>
          <div class="timeline-item-content">
            <div class="timeline-item-title">${escaparHtml(album.nome || 'Álbum sem nome')}</div>
            <div class="timeline-item-banda">${escaparHtml(album.banda || 'Artista desconhecido')}</div>
            <div class="timeline-item-nota">${Number(album.media || 0).toFixed(1)} / 10</div>
          </div>
        </div>
      `;
    }).join('');
  }

  if (infoPagina) infoPagina.textContent = `Página ${paginaTimelineAtual} de ${totalPaginas}`;
  if (botaoAnterior) botaoAnterior.disabled = paginaTimelineAtual <= 1;
  if (botaoProxima) botaoProxima.disabled = paginaTimelineAtual >= totalPaginas;
  if (paginacao) paginacao.classList.toggle('escondido', todosAlbunsPorData.length <= ALBUNS_POR_PAGINA_TIMELINE);
}

// Busca Rápida
window.executarBuscaRapida = function(query) {
  const inputBusca = document.getElementById('busca-rapida-stats');
  const resultContainer = document.getElementById('resultado-busca-rapida');

  if (!query) {
    query = inputBusca?.value?.toLowerCase() || '';
  }

  if (!query) {
    resultContainer.innerHTML = '';
    return;
  }

  // Buscar no Firebase
  const q = window.query(window.collection(window.db, 'albuns'), window.where('userId', '==', usuarioAtual.uid));
  window.getDocs(q).then(snapshot => {
    const resultados = [];
    snapshot.forEach(docSnap => {
      const album = docSnap.data();
      if (album.nome?.toLowerCase().includes(query) || 
          album.banda?.toLowerCase().includes(query) ||
          album.genero?.toLowerCase().includes(query)) {
        resultados.push(album);
      }
    });

    if (resultados.length === 0) {
      resultContainer.innerHTML = '<p style="color: var(--muted); padding: 10px;">Nenhum resultado encontrado.</p>';
      return;
    }

    resultContainer.innerHTML = resultados.slice(0, 8).map(album => `
      <div class="resultado-busca-item" onclick="alert('${album.nome} - ${album.banda}')">
        <div class="resultado-busca-item-titulo">${album.nome}</div>
        <div class="resultado-busca-item-info">${album.banda} • ${album.ano} • ⭐ ${album.media}/10</div>
      </div>
    `).join('');
  }).catch(err => {
    console.error('Erro na busca:', err);
    resultContainer.innerHTML = '<p style="color: var(--danger); padding: 10px;">Erro ao buscar álbuns.</p>';
  });
};

// Event listener para a busca rápida
if (document.getElementById('busca-rapida-stats')) {
  document.getElementById('busca-rapida-stats').addEventListener('input', (e) => {
    window.executarBuscaRapida(e.target.value);
  });
}

// Função para atualizar a Saudação conforme o horário do dia
function atualizarSaudacao() {
    const hora = new Date().getHours();
    const elemSaudacao = document.getElementById('lock-saudacao');
    const elemUserSaudacao = document.getElementById('boas-vindas-user');

    let textoSaudacao = "Boa noite!";

    if (hora >= 6 && hora < 12) {
        textoSaudacao = "Bom dia!";
    } else if (hora >= 12 && hora < 18) {
        textoSaudacao = "Boa tarde!";
    }

    if (elemSaudacao) elemSaudacao.textContent = textoSaudacao;
    if (elemUserSaudacao) elemUserSaudacao.textContent = `${textoSaudacao} Que tal ouvir algo hoje?`;
}

// Chamar ao inicializar o relógio
setInterval(atualizarSaudacao, 60000);
atualizarSaudacao();
// MODAL
window.abrirModalObs = function(texto) {
  const modal = document.getElementById('modal-obs');
  const campo = document.getElementById('modal-obs-texto');
  if (!modal || !campo) return;

  campo.innerText = texto || 'Nenhuma observação registrada.';
  modal.classList.remove('escondido');
};

window.fecharModalObs = function(forcar = false, evento = null) {
  const modal = document.getElementById('modal-obs');
  if (!modal) return;

  if (forcar || (evento && evento.target === modal)) {
    modal.classList.add('escondido');
  }
};

window.abrirModalDetalhes = function(album) {
  const modal = document.getElementById('modal-detalhes');
  const capa = document.getElementById('modal-album-capa');
  const nome = document.getElementById('modal-album-nome');
  const banda = document.getElementById('modal-album-banda');
  const meta = document.getElementById('modal-album-meta');
  const lista = document.getElementById('modal-lista-faixas');

  if (!modal || !capa || !nome || !banda || !meta || !lista) return;

  capa.src = album.imagem || 'https://via.placeholder.com/300x300?text=Sem+Capa';
  nome.textContent = album.nome || 'Álbum';
  banda.textContent = album.banda || 'Artista não informado';
  meta.textContent = `Ano: ${album.ano || 'N/A'} | Média: ${album.media ?? '0'} | NMP: ${album.nmp ?? 0}%`;

  lista.innerHTML = (album.faixas || []).map((faixa, index) => `
    <li>
      <span>${index + 1}. ${faixa.nome || 'Faixa sem nome'}</span>
      <strong>${faixa.classificacao || 'Boa'}</strong>
    </li>
  `).join('') || '<li>Nenhuma faixa cadastrada.</li>';

  modal.classList.remove('escondido');
};

window.fecharModalDetalhes = function(forcar = false, evento = null) {
  const modal = document.getElementById('modal-detalhes');
  if (!modal) return;

  if (forcar || (evento && evento.target === modal)) {
    modal.classList.add('escondido');
  }
};

const GARAGEM_COLECOES = {
  config: 'garagem_config',
  registros: 'garagem_registros',
  viagens: 'garagem_viagens',
  ativa: 'viagem_ativa'
};
const GARAGEM_POR_PAGINA = 10;
const GARAGEM_ORIGEM_PADRAO = 'Rua Pasteur, Colombo, Paraná';
const GARAGEM_TANQUE_CAPACIDADE = 13.6;
const GARAGEM_TANQUE_RESERVA = 4.1;
const GARAGEM_TANQUE_UTIL = 9.5;
const GARAGEM_KM_EXTRA_RESERVA = 20;
const GARAGEM_TANQUE_TOLERANCIA = 0.5;
const GARAGEM_CONSUMO_MAXIMO_VALIDO_KM_L = 35;
const GARAGEM_AUTONOMIA_MAXIMA_KM = 450;
const GARAGEM_MONITORES_PADRAO = [
  { id: 'oleo', nome: 'Óleo do motor', intervalo: 3000 },
  { id: 'pastilha', nome: 'Pastilha de freio', intervalo: 12000 },
  { id: 'relacao', nome: 'Relação', intervalo: 15000 }
];
let garagemConfig = { odometro: 0, ciclos: {}, monitores: [] };
let garagemRegistros = [];
let garagemViagens = [];
let garagemViagemAtiva = null;
let garagemPaginaLogbook = 1;
let garagemPaginaViagens = 1;
let garagemFiltroLogbook = 'todos';
let garagemOrdenacaoLogbook = 'recentes';
let garagemFiltroTerrenoViagens = 'todos';
let garagemUnsubs = [];
let garagemWatchId = null;
let garagemMaps = [];
let garagemGraficoViagensComparativo = null;
let garagemGraficoViagensMensal = null;
let garagemTimerInterval = null;
let garagemManualRotaFallback = false;
let garagemManualViagemPlanejada = null;
let garagemPlanejamentoViagemAtual = null;
let garagemRenderAgendado = false;
let garagemViagensPrecisamRenderizar = false;
let garagemRevealObserver = null;
let garagemTanqueObserver = null;
const garagemReservasPendentes = new Set();

function garagemElemento(id) {
  return document.getElementById(id);
}

function garagemDataHoje() {
  const hoje = new Date();
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
}

function garagemDataMillis(data) {
  const valor = /^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) ? `${data}T12:00:00` : data;
  const millis = new Date(valor || '').getTime();
  return Number.isFinite(millis) ? millis : 0;
}

function garagemCompararRegistrosCronologicamente(a, b) {
  const diferencaData = garagemDataMillis(a.data) - garagemDataMillis(b.data);
  if (diferencaData) return diferencaData;
  const criadoA = new Date(a.criadoEm || a.atualizadoEm || '').getTime();
  const criadoB = new Date(b.criadoEm || b.atualizadoEm || '').getTime();
  const diferencaCriacao = (Number.isFinite(criadoA) ? criadoA : 0) - (Number.isFinite(criadoB) ? criadoB : 0);
  return diferencaCriacao || Number(a.km) - Number(b.km);
}

function garagemValidarIntervaloCombustivel(distancia, litros) {
  if (!Number.isFinite(distancia) || distancia <= 0) {
    return { valido: false, motivo: 'odometro_inconsistente', media: null };
  }
  if (!Number.isFinite(litros) || litros <= 0 || litros > GARAGEM_TANQUE_CAPACIDADE) {
    return { valido: false, motivo: 'litros_invalidos', media: null };
  }
  const media = distancia / litros;
  if (!Number.isFinite(media) || media > GARAGEM_CONSUMO_MAXIMO_VALIDO_KM_L) {
    return { valido: false, motivo: 'consumo_acima_faixa', media };
  }
  return { valido: true, motivo: null, media };
}

function garagemFormatarKm(valor) {
  return `${Number(valor || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`;
}

function garagemFormatarDataBR(data) {
  if (!data) return '—';
  const valor = /^\d{4}-\d{2}-\d{2}$/.test(data) ? `${data}T12:00:00` : data;
  const dataValida = new Date(valor);
  return Number.isNaN(dataValida.getTime()) ? '—' : dataValida.toLocaleDateString('pt-BR');
}

function garagemDiasEntre(dataInicial, dataFinal = new Date()) {
  const inicio = new Date(`${dataInicial || ''}T12:00:00`);
  const fim = dataFinal instanceof Date ? dataFinal : new Date(`${dataFinal || ''}T12:00:00`);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) return null;
  return Math.max(0, Math.floor((fim.getTime() - inicio.getTime()) / 86400000));
}

function garagemFormatarDuracao(segundos) {
  const total = Math.max(0, Math.floor(Number(segundos) || 0));
  const dias = Math.floor(total / 86400);
  const horas = Math.floor((total % 86400) / 3600);
  const minutos = Math.floor((total % 3600) / 60);
  const seg = total % 60;
  return `${dias}d ${String(horas).padStart(2, '0')}:${String(minutos).padStart(2, '0')}:${String(seg).padStart(2, '0')}`;
}

function garagemFormatarContador(valor, formato) {
  const numero = Number(valor) || 0;
  if (formato === 'km') return garagemFormatarKm(numero);
  if (formato === 'kmL') return `${numero.toFixed(2).replace('.', ',')} km/L`;
  if (formato === 'velocidade') return `${numero.toFixed(1).replace('.', ',')} km/h`;
  if (formato === 'moeda') return numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  if (formato === 'moedaKm') return `${numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/km`;
  if (formato === 'moedaMes') return `${numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/mês`;
  if (formato === 'dias') return `${numero.toFixed(1).replace('.', ',')} dias`;
  if (formato === 'diasUltima') return `Última há ${Math.round(numero)} ${Math.round(numero) === 1 ? 'dia' : 'dias'}`;
  if (formato === 'litros') return `${numero.toFixed(1).replace('.', ',')} L`;
  if (formato === 'tanque') return `${numero.toFixed(1).replace('.', ',')} L / 13,6 L`;
  if (formato === 'duracao') return garagemFormatarDuracao(numero);
  return Math.round(numero).toLocaleString('pt-BR');
}

function garagemAtualizarContador(id, valor, formato, textoVazio = '—') {
  const elemento = garagemElemento(id);
  const numero = Number(valor);
  if (valor === null || valor === undefined || !Number.isFinite(numero)) {
    elemento.dataset.garagemContadorAnimacao = String((Number(elemento.dataset.garagemContadorAnimacao) || 0) + 1);
    delete elemento.dataset.garagemContadorValor;
    delete elemento.dataset.garagemContadorFormato;
    delete elemento.dataset.garagemContadorAnimado;
    elemento.textContent = textoVazio;
    return;
  }
  const alvo = String(numero);
  if (elemento.dataset.garagemContadorValor === alvo && elemento.dataset.garagemContadorFormato === formato) return;
  elemento.dataset.garagemContadorAnimacao = String((Number(elemento.dataset.garagemContadorAnimacao) || 0) + 1);
  elemento.dataset.garagemContadorValor = alvo;
  elemento.dataset.garagemContadorFormato = formato;
  delete elemento.dataset.garagemContadorAnimado;
  const cartaoVisivel = elemento.closest('.garagem-stat.is-visible, .garagem-bi-card.is-visible, .garagem-tanque-card.is-visible');
  if (cartaoVisivel) {
    elemento.textContent = garagemFormatarContador(numero, formato);
    elemento.dataset.garagemContadorAnimado = 'true';
  } else elemento.textContent = garagemFormatarContador(0, formato);
}

function garagemAnimarContadores(container) {
  const contadores = container.querySelectorAll('[data-garagem-contador-valor]');
  contadores.forEach((elemento) => {
    if (elemento.dataset.garagemContadorAnimado === 'true') return;
    elemento.dataset.garagemContadorAnimado = 'true';
    const alvo = Number(elemento.dataset.garagemContadorValor);
    const formato = elemento.dataset.garagemContadorFormato;
    const animacao = elemento.dataset.garagemContadorAnimacao;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('requestAnimationFrame' in window)) {
      elemento.textContent = garagemFormatarContador(alvo, formato);
      return;
    }
    const inicio = performance.now();
    const atualizar = (agora) => {
      if (elemento.dataset.garagemContadorAnimacao !== animacao) return;
      const progresso = Math.min(1, (agora - inicio) / 850);
      const suavizado = 1 - (1 - progresso) ** 3;
      elemento.textContent = garagemFormatarContador(alvo * suavizado, formato);
      if (progresso < 1) requestAnimationFrame(atualizar);
    };
    requestAnimationFrame(atualizar);
  });
}

function garagemTempoAtivo(viagem) {
  const elapsed = Number(viagem?.elapsedMs || 0);
  return elapsed + (viagem?.status === 'running' && viagem?.resumedAt ? Math.max(0, Date.now() - viagem.resumedAt) : 0);
}

function garagemEscapar(valor) {
  return escaparHtml(String(valor ?? ''));
}

const GARAGEM_TERRENOS = {
  asfalto: 'Asfalto',
  terra: 'Estrada de Terra',
  serra: 'Serra / Curvas',
  chuva: 'Chuva'
};

function garagemNormalizarTerrenos(terrenos) {
  if (!Array.isArray(terrenos)) return [];
  return [...new Set(terrenos.filter((terreno) => Object.prototype.hasOwnProperty.call(GARAGEM_TERRENOS, terreno)))];
}

function garagemValidarUrlImagem(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return '';
  let url;
  try { url = new URL(texto); }
  catch { throw new Error('Informe um link HTTPS válido para a foto de capa.'); }
  if (url.protocol !== 'https:') throw new Error('O link da foto de capa precisa usar HTTPS.');
  return url.href;
}

function garagemObterUrlImagemSegura(valor) {
  try { return garagemValidarUrlImagem(valor); }
  catch { return ''; }
}

function garagemCategoriaViagem(viagem) {
  const categorias = ['Bate e Volta', 'Estrada', 'Serra'];
  if (categorias.includes(viagem.categoria)) return viagem.categoria;
  const terrenos = garagemNormalizarTerrenos(viagem.terrenos);
  if (terrenos.includes('serra')) return 'Serra';
  return (Number(viagem.distanciaKm) || 0) <= 150 ? 'Bate e Volta' : 'Estrada';
}

function garagemSerializarGeometria(geometria) {
  return geometria ? JSON.stringify(geometria) : null;
}

function garagemLerGeometria(geometria) {
  if (!geometria) return null;
  if (typeof geometria === 'object') return geometria;
  try {
    return JSON.parse(geometria);
  } catch (erro) {
    console.error('Geometria salva inválida:', erro);
    return null;
  }
}

function garagemPrepararViagemFirestore(dados) {
  const viagem = {
    ...dados,
    geometria: garagemSerializarGeometria(garagemLerGeometria(dados.geometria))
  };
  if (dados.volta && typeof dados.volta === 'object') {
    viagem.volta = {
      ...dados.volta,
      geometria: garagemSerializarGeometria(garagemLerGeometria(dados.volta.geometria))
    };
  }
  return viagem;
}

function garagemMonitorBase(id) {
  const monitor = typeof id === 'object'
    ? id
    : garagemConfig.monitores.find((item) => item.id === id);
  if (!monitor) return 0;
  const nomeMonitor = String(monitor.nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  return garagemRegistros.reduce((base, registro) => {
    if (registro.tipo !== 'manutencao') return base;
    if (registro.monitorId && registro.monitorId !== monitor.id) return base;
    if (!registro.monitorId) {
      const nomeRegistro = String(registro.nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
      const palavrasMonitor = nomeMonitor.split(/\s+/).filter((palavra) => palavra.length > 2);
      if (!nomeRegistro || !palavrasMonitor.some((palavra) => nomeRegistro.split(/\s+/).includes(palavra))) return base;
    }
    return Math.max(base, Number(registro.km || 0));
  }, 0);
}

function garagemMonitorEstado(monitor) {
  const intervalo = Number(monitor?.intervalo);
  const odometro = Number(garagemConfig.odometro);
  const kmNoCiclo = Math.max(0, (Number.isFinite(odometro) ? odometro : 0) - garagemMonitorBase(monitor));
  if (!Number.isFinite(intervalo) || intervalo <= 0) {
    return { restante: 0, excedido: 0, percentual: 0 };
  }
  return {
    restante: Math.max(0, intervalo - kmNoCiclo),
    excedido: Math.max(0, kmNoCiclo - intervalo),
    percentual: Math.min(100, Math.max(0, (kmNoCiclo / intervalo) * 100))
  };
}

function garagemRenderizarMonitores() {
  const lista = garagemElemento('garagem-monitores-lista');
  if (!lista) return;
  const monitores = garagemConfig.monitores || [];
  lista.innerHTML = monitores.length ? monitores.map((monitor) => {
    const estado = garagemMonitorEstado(monitor);
    const nivel = estado.excedido > 0 || estado.percentual >= 85
      ? 'danger'
      : estado.percentual >= 60 ? 'warn' : '';
    const indicador = estado.excedido > 0
      ? `<strong class="garagem-monitor-alerta">⚠️ +${garagemFormatarKm(estado.excedido)} vencido</strong>`
      : `${garagemFormatarKm(estado.restante)} restantes`;
    return `<article class="garagem-monitor garagem-reveal"><div class="garagem-monitor-head"><span>${garagemEscapar(monitor.nome)}</span><span>${indicador}<br>limite: ${garagemFormatarKm(monitor.intervalo)}</span></div><div class="garagem-progress"><i class="${nivel}" data-progress="${estado.percentual}" style="width:0%"></i></div><div class="garagem-monitor-foot"><span>${Math.round(estado.percentual)}% do ciclo</span><div class="garagem-monitor-actions"><button type="button" class="btn-secundario btn-sm" data-garagem-troca="${monitor.id}">Registrar troca</button><button type="button" class="btn-secundario btn-sm" data-garagem-monitor-editar="${monitor.id}">Editar</button><button type="button" class="btn-perigo btn-sm" data-garagem-monitor-excluir="${monitor.id}">Excluir</button></div></div></article>`;
  }).join('') : '<p class="garagem-empty">Adicione as peças que deseja acompanhar.</p>';
  garagemElemento('garagem-monitor-opcoes').innerHTML = monitores.map((monitor) => `<option value="${garagemEscapar(monitor.nome)}"></option>`).join('');
}

function garagemAnimarCardsGaragem(lista) {
  if (garagemRevealObserver) garagemRevealObserver.disconnect();
  const elementos = lista.querySelectorAll('.garagem-stat, .garagem-bi-card, .garagem-tanque-card, .garagem-preventiva-item, .garagem-monitor, .garagem-entry, .garagem-trip-card, .garagem-trip-planner, .garagem-trip-chart-card, .garagem-progress');
  const movimentoReduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  elementos.forEach((elemento) => {
    if (!elemento.matches('.garagem-progress')) elemento.classList.add('garagem-reveal');
  });
  if (movimentoReduzido || !('IntersectionObserver' in window)) {
    elementos.forEach((elemento) => {
      if (!elemento.matches('.garagem-progress')) elemento.classList.add('is-visible');
      else elemento.querySelector('i').style.width = `${elemento.querySelector('i').dataset.progress}%`;
      garagemAnimarContadores(elemento);
    });
    return;
  }
  garagemRevealObserver = new IntersectionObserver((entradas, observador) => {
    entradas.forEach((entrada) => {
      if (!entrada.isIntersecting) return;
      const elemento = entrada.target;
      if (!elemento.matches('.garagem-progress')) elemento.classList.add('is-visible');
      else {
        const barra = elemento.querySelector('i');
        barra.style.width = `${barra.dataset.progress}%`;
      }
      garagemAnimarContadores(elemento);
      observador.unobserve(elemento);
    });
  }, { threshold: 0.2 });
  elementos.forEach((elemento) => garagemRevealObserver.observe(elemento));
}

function garagemAnimarBarrasTanque(container) {
  if (garagemTanqueObserver) garagemTanqueObserver.disconnect();
  const barras = container.querySelectorAll('.garagem-tanque-barra');
  const preencher = (barra) => {
    const indicador = barra.querySelector('i');
    indicador.style.width = `${indicador.dataset.progress}%`;
  };
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
    barras.forEach(preencher);
    return;
  }
  garagemTanqueObserver = new IntersectionObserver((entradas, observador) => {
    entradas.forEach((entrada) => {
      if (!entrada.isIntersecting) return;
      preencher(entrada.target);
      observador.unobserve(entrada.target);
    });
  }, { threshold: 0.2 });
  barras.forEach((barra) => garagemTanqueObserver.observe(barra));
}

function garagemCombustiveisCalculados(registros = garagemRegistros) {
  const combustiveis = registros.filter((registro) => registro.tipo === 'combustivel')
    .sort(garagemCompararRegistrosCronologicamente);
  const calculados = [];
  let referenciaValida = null;
  combustiveis.forEach((registro, index) => {
    const kmAtual = Number(registro.km);
    const kmAnterior = Number(referenciaValida?.km);
    const rodado = referenciaValida && Number.isFinite(kmAtual) && Number.isFinite(kmAnterior)
      ? kmAtual - kmAnterior
      : null;
    const litros = Number(registro.litros);
    const valor = Number(registro.valor);
    const intervalo = referenciaValida
      ? garagemValidarIntervaloCombustivel(rodado, litros)
      : { valido: false, motivo: 'marco_inicial', media: null };
    const quantidadeValida = Number.isFinite(litros) && litros > 0 && litros <= GARAGEM_TANQUE_CAPACIDADE;
    const calculado = {
      ...registro,
      kmDesdeAnterior: rodado,
      kmReferenciaAnterior: referenciaValida ? kmAnterior : null,
      dataReferenciaAnterior: referenciaValida?.data || null,
      marcoInicial: index === 0,
      consumoValido: intervalo.valido,
      quantidadeLitrosValida: quantidadeValida,
      motivoConsumoInvalido: index === 0 ? 'marco_inicial' : quantidadeValida ? intervalo.motivo : 'litros_invalidos',
      mediaCalculada: intervalo.media,
      media: intervalo.valido ? intervalo.media : 0,
      consumoKmL: intervalo.valido ? intervalo.media : 0,
      precoPorLitro: Number.isFinite(litros) && litros > 0 && Number.isFinite(valor) ? valor / litros : 0,
      custoKm: intervalo.valido && Number.isFinite(valor) ? valor / rodado : 0
    };
    calculados.push(calculado);
    const pontoDeCorte = intervalo.motivo === 'consumo_acima_faixa' && Number.isFinite(kmAtual);
    if (intervalo.valido || index === 0 || pontoDeCorte) referenciaValida = calculado;
  });
  return calculados;
}

function garagemCalcularMediaGeral(combustiveis) {
  const consumoMaisRecente = garagemConsumoRecente(combustiveis);
  return consumoMaisRecente > 0 ? consumoMaisRecente : null;
}

function garagemCalcularMediaPonderada(combustiveis) {
  const tanquesValidos = combustiveis.filter((registro) =>
    registro.consumoValido && Number(registro.kmDesdeAnterior) > 0 && Number(registro.litros) > 0
  );
  const distancia = tanquesValidos.reduce((total, registro) => total + Number(registro.kmDesdeAnterior), 0);
  const litros = tanquesValidos.reduce((total, registro) => total + Number(registro.litros), 0);
  return distancia > 0 && litros > 0 ? distancia / litros : null;
}

function garagemAtualizarMediaGeral(combustiveis = garagemCombustiveisCalculados()) {
  const media = garagemCalcularMediaGeral(combustiveis);
  const valor = garagemElemento('garagem-media-consumo');
  const nota = garagemElemento('garagem-media-consumo-nota');
  const mediaHistorica = garagemCalcularMediaPonderada(combustiveis);
  const mediaEsperada = media !== null && media >= 25 && media <= 35;
  if (mediaEsperada) garagemAtualizarContador('garagem-media-consumo', media, 'kmL');
  else garagemAtualizarContador('garagem-media-consumo', null, 'kmL', media === null ? '— km/L' : 'Verificar dados');
  valor.classList.toggle('garagem-alerta-texto', media !== null && !mediaEsperada);
  nota.textContent = media === null
    ? 'Aguardando abastecimentos válidos'
    : mediaEsperada
      ? `Tanque válido mais recente · Média geral ponderada: ${mediaHistorica === null ? '—' : `${mediaHistorica.toFixed(2).replace('.', ',')} km/L`}`
      : 'Consumo fora da faixa esperada (25–35 km/L); revise os registros';
  nota.classList.toggle('garagem-alerta', media !== null && !mediaEsperada);
}

function garagemConsumoRecente(combustiveis) {
  const ultimoTanqueValido = combustiveis.findLast
    ? combustiveis.findLast((registro) => registro.consumoValido)
    : [...combustiveis].reverse().find((registro) => registro.consumoValido);
  return Number.isFinite(ultimoTanqueValido?.media) ? ultimoTanqueValido.media : 0;
}

function garagemCalcularSaldosAposAbastecimentos(combustiveis) {
  const saldos = new Array(combustiveis.length).fill(null);
  let saldoAtual = 0;
  let abastecimentoValidoAnterior = null;
  combustiveis.forEach((registro, indice) => {
    if (!registro.consumoValido) return;
    const litros = Number(registro.litros);
    if (abastecimentoValidoAnterior) {
      const distancia = Math.max(0, Number(registro.km) - Number(abastecimentoValidoAnterior.km));
      const consumoAnterior = garagemConsumoRecente([abastecimentoValidoAnterior]);
      if (consumoAnterior > 0) saldoAtual = Math.max(0, saldoAtual - distancia / consumoAnterior);
    }
    const saldoDepoisDoAbastecimento = registro.tanqueCheio === false
      ? saldoAtual + litros
      : GARAGEM_TANQUE_CAPACIDADE;
    saldoAtual = Math.min(GARAGEM_TANQUE_CAPACIDADE, saldoDepoisDoAbastecimento);
    saldos[indice] = saldoAtual;
    abastecimentoValidoAnterior = registro;
  });
  return saldos;
}

function garagemCalcularSaldoTanque(combustiveis, odometro) {
  const ultimo = [...combustiveis].reverse().find((registro) => registro.consumoValido);
  if (!ultimo) return null;
  const saldos = garagemCalcularSaldosAposAbastecimentos(combustiveis);
  const indiceUltimo = combustiveis.indexOf(ultimo);
  const saldoBase = saldos[indiceUltimo];
  const leituraAtual = Number(odometro);
  const leituraUltimoAbastecimento = Number(ultimo.km);
  const kmDesdeAbastecimento = Number.isFinite(leituraAtual) && Number.isFinite(leituraUltimoAbastecimento)
    ? Math.max(0, leituraAtual - leituraUltimoAbastecimento)
    : 0;
  const consumo = ultimo.media;
  const litrosConsumidos = consumo > 0 ? kmDesdeAbastecimento / consumo : 0;
  return Number.isFinite(saldoBase)
    ? Math.max(0, Math.min(GARAGEM_TANQUE_CAPACIDADE, saldoBase - litrosConsumidos))
    : null;
}

function garagemCalcularAutonomiaEstimada(litros, consumoKmL) {
  if (!Number.isFinite(litros) || litros < 0 || !Number.isFinite(consumoKmL) || consumoKmL <= 0) {
    return { bruta: null, valor: null, limitada: false, inconsistente: false };
  }
  const bruta = litros * consumoKmL;
  if (!Number.isFinite(bruta) || bruta > 500) {
    return { bruta, valor: null, limitada: false, inconsistente: true };
  }
  return {
    bruta,
    valor: Math.min(GARAGEM_AUTONOMIA_MAXIMA_KM, bruta),
    limitada: bruta > GARAGEM_AUTONOMIA_MAXIMA_KM,
    inconsistente: false
  };
}

function garagemCalcularAutonomiaComReserva(litros, consumoKmL) {
  if (!Number.isFinite(litros) || litros < 0 || !Number.isFinite(consumoKmL) || consumoKmL <= 0) {
    return { kmAteReserva: null, kmMargemReserva: null, valor: null, limitada: false, inconsistente: false };
  }
  const kmAteReserva = Math.max(0, litros - GARAGEM_TANQUE_RESERVA) * consumoKmL;
  const kmMargemReserva = Math.min(GARAGEM_KM_EXTRA_RESERVA, Math.min(litros, GARAGEM_TANQUE_RESERVA) * consumoKmL);
  const bruta = kmAteReserva + kmMargemReserva;
  if (!Number.isFinite(bruta) || bruta > 500) {
    return { kmAteReserva, kmMargemReserva, valor: null, limitada: false, inconsistente: true };
  }
  return {
    kmAteReserva,
    kmMargemReserva,
    valor: Math.min(GARAGEM_AUTONOMIA_MAXIMA_KM, bruta),
    limitada: bruta > GARAGEM_AUTONOMIA_MAXIMA_KM,
    inconsistente: false
  };
}

function garagemCalcularEstatisticasCombustivel(registros) {
  const combustiveis = garagemCombustiveisCalculados(registros);
  const abastecimentosValidos = combustiveis.filter((registro) => registro.consumoValido);
  const litros = abastecimentosValidos.reduce((total, registro) => total + Number(registro.litros), 0);
  const saldos = garagemCalcularSaldosAposAbastecimentos(combustiveis);
  const autonomias = abastecimentosValidos.map((registro) => {
    const indice = combustiveis.indexOf(registro);
    const estimativa = registro.media > 0 ? saldos[indice] * registro.media : 0;
    return estimativa > 0 && estimativa <= 500 ? Math.min(GARAGEM_AUTONOMIA_MAXIMA_KM, estimativa) : 0;
  }).filter((valor) => valor > 0);
  return {
    consumoMedioKmL: garagemCalcularMediaGeral(combustiveis) || 0,
    abastecimentosValidos: abastecimentosValidos.length,
    frequenciaEntradaReserva: abastecimentosValidos.filter((registro) => registro.entradaReservaEm).length,
    litrosMediosPorAbastecimento: abastecimentosValidos.length ? litros / abastecimentosValidos.length : 0,
    autonomiaMediaKm: autonomias.length ? autonomias.reduce((total, valor) => total + valor, 0) / autonomias.length : 0
  };
}

function garagemRegistrarEntradaReserva(combustiveis, saldo, odometro, consumo) {
  const ultimo = [...combustiveis].reverse().find((registro) => registro.consumoValido);
  if (!usuarioAtual || !ultimo?.id || saldo === null || saldo > GARAGEM_TANQUE_RESERVA || ultimo.entradaReservaEm || garagemReservasPendentes.has(ultimo.id)) return;
  const saldoInicial = garagemCalcularSaldoTanque(combustiveis, Number(ultimo.km)) || 0;
  const kmEntradaReserva = Number(ultimo.km) + Math.max(0, saldoInicial - GARAGEM_TANQUE_RESERVA) * consumo;
  const dadosReserva = {
    entradaReservaEm: new Date().toISOString(),
    entradaReservaKm: Math.min(Number(odometro) || Number(ultimo.km), kmEntradaReserva),
    litrosAoEntrarNaReserva: GARAGEM_TANQUE_RESERVA
  };
  const referencia = doc(db, GARAGEM_COLECOES.registros, ultimo.id);
  const configRef = doc(db, GARAGEM_COLECOES.config, usuarioAtual.uid);
  garagemReservasPendentes.add(ultimo.id);
  runTransaction(db, async (transacao) => {
    const [registroSnapshot, configSnapshot] = await Promise.all([
      transacao.get(referencia),
      transacao.get(configRef)
    ]);
    if (!registroSnapshot.exists() || registroSnapshot.data().entradaReservaEm) return false;
    const registrosAtualizados = garagemRegistros.map((registro) =>
      registro.id === ultimo.id ? { ...registro, ...dadosReserva } : registro
    );
    const estatisticasCombustivel = garagemCalcularEstatisticasCombustivel(registrosAtualizados);
    transacao.update(referencia, dadosReserva);
    transacao.set(configRef, {
      ...(configSnapshot.exists() ? configSnapshot.data() : {}),
      userId: usuarioAtual.uid,
      estatisticasCombustivel,
      atualizadoEm: new Date().toISOString()
    });
    return true;
  }).then((registrou) => {
    if (!registrou) return;
    garagemRegistros = garagemRegistros.map((registro) =>
      registro.id === ultimo.id ? { ...registro, ...dadosReserva } : registro
    );
    garagemConfig = { ...garagemConfig, estatisticasCombustivel: garagemCalcularEstatisticasCombustivel(garagemRegistros) };
    garagemAgendarRenderizacao();
  }).catch((erro) => {
    console.error('Falha ao registrar entrada na reserva:', erro);
    mostrarToast('Não foi possível registrar a entrada na reserva.', 'erro');
  }).finally(() => garagemReservasPendentes.delete(ultimo.id));
}

function garagemAtualizarPainelCombustivel(odometro = garagemConfig.odometro, combustiveis = garagemCombustiveisCalculados(), registrarReserva = true) {
  const nivel = garagemCalcularSaldoTanque(combustiveis, odometro);
  const consumo = garagemConsumoRecente(combustiveis);
  const autonomiaEl = garagemElemento('garagem-tanque-autonomia');
  const barrasEl = garagemElemento('garagem-tanque-barras');
  const alertaEl = garagemElemento('garagem-tanque-alerta');
  const reservaEl = garagemElemento('garagem-tanque-para-reserva');
  const tendenciaEl = garagemElemento('garagem-autonomia-tendencia');
  const autonomiaReservaEl = garagemElemento('garagem-autonomia-reserva');
  const reservaAtiva = nivel !== null && nivel <= GARAGEM_TANQUE_RESERVA;
  const autonomiaCalculada = garagemCalcularAutonomiaComReserva(nivel, consumo);
  const autonomiaInconsistente = autonomiaCalculada.inconsistente;
  const autonomiaLimitada = autonomiaCalculada.limitada;
  const autonomia = autonomiaCalculada.valor;
  const kmAteReserva = autonomiaCalculada.kmAteReserva;
  const kmMargemReserva = autonomiaCalculada.kmMargemReserva;
  const kmMargemReservaTexto = Number.isFinite(kmMargemReserva) ? kmMargemReserva.toFixed(0) : '—';

  garagemAtualizarContador('garagem-tanque-litros', nivel, 'tanque', '— L / 13,6 L');
  barrasEl.setAttribute('aria-valuenow', nivel === null ? '0' : nivel.toFixed(1));
  const barrasTanque = [...barrasEl.querySelectorAll('.garagem-tanque-barra')];
  const litrosPorBarra = GARAGEM_TANQUE_CAPACIDADE / barrasTanque.length;
  barrasTanque.forEach((bloco, indice) => {
    const barra = bloco.querySelector('i');
    const fracao = nivel === null ? 0 : Math.max(0, Math.min(1, (nivel - indice * litrosPorBarra) / litrosPorBarra));
    barra.dataset.progress = String(fracao * 100);
    barra.style.width = '0%';
    bloco.classList.toggle('reserva-piscando', reservaAtiva && indice === barrasTanque.length - 1);
  });
  garagemAnimarBarrasTanque(barrasEl);
  autonomiaEl.textContent = autonomiaInconsistente
    ? 'Autonomia inconsistente: revise os abastecimentos'
    : autonomia === null
      ? 'Autonomia estimada: — km'
      : `Autonomia estimada: ${autonomiaLimitada ? 'até ' : ''}${autonomia.toFixed(0)} km (inclui até ${kmMargemReservaTexto} km na reserva)`;
  autonomiaReservaEl.textContent = autonomiaInconsistente
    ? 'Revise os abastecimentos para calcular a distância até a reserva.'
    : kmAteReserva === null || autonomia === null
      ? 'Até a reserva: — km · Total com margem: — km'
      : reservaAtiva
        ? `Na reserva · até ${kmMargemReservaTexto} km extras estimados`
        : `Até a reserva: ${kmAteReserva.toFixed(0)} km · Total com margem: ${autonomia.toFixed(0)} km`;
  if (autonomiaInconsistente) {
    garagemAtualizarContador('garagem-autonomia-atual', null, 'km', 'Revisar dados');
  } else if (autonomia === null) garagemAtualizarContador('garagem-autonomia-atual', null, 'km');
  else if (autonomiaLimitada) {
    garagemAtualizarContador('garagem-autonomia-atual', null, 'km', `≤ ${autonomia.toFixed(0)} km`);
  } else garagemAtualizarContador('garagem-autonomia-atual', autonomia, 'km');
  alertaEl.classList.toggle('ativo', reservaAtiva);
  if (reservaAtiva) {
    alertaEl.innerHTML = `<strong>NA RESERVA · F-TRIP</strong><span>${nivel.toFixed(1).replace('.', ',')} L restantes</span><span>Margem adicional estimada: até ${kmMargemReservaTexto} km</span>`;
    reservaEl.textContent = `Reserva ativa: até ${kmMargemReservaTexto} km extras estimados; abasteça assim que possível.`;
  } else {
    alertaEl.innerHTML = '';
    const litrosAteReserva = nivel === null ? 0 : Math.max(0, nivel - GARAGEM_TANQUE_RESERVA);
    reservaEl.textContent = nivel === null
      ? 'Registre um abastecimento para estimar a entrada na reserva.'
      : `Faltam ${kmAteReserva === null ? '—' : kmAteReserva.toFixed(0)} km (${litrosAteReserva.toFixed(1).replace('.', ',')} L) para entrar na reserva.`;
  }
  const tanquesValidos = combustiveis.filter((registro) => registro.consumoValido);
  const ultimoConsumo = tanquesValidos[tanquesValidos.length - 1];
  const consumoAnterior = tanquesValidos[tanquesValidos.length - 2];
  tendenciaEl.className = 'garagem-autonomia-tendencia';
  if (!ultimoConsumo) {
    tendenciaEl.textContent = 'Aguardando abastecimentos';
  } else if (!consumoAnterior || Math.abs(ultimoConsumo.media - consumoAnterior.media) < 0.01) {
    tendenciaEl.textContent = '→ Consumo estável';
  } else if (ultimoConsumo.media > consumoAnterior.media) {
    tendenciaEl.classList.add('tendencia-alta');
    tendenciaEl.textContent = `↑ Eficiência +${(ultimoConsumo.media - consumoAnterior.media).toFixed(1)} km/L`;
  } else {
    tendenciaEl.classList.add('tendencia-baixa');
    tendenciaEl.textContent = `↓ Eficiência ${(ultimoConsumo.media - consumoAnterior.media).toFixed(1)} km/L`;
  }
  if (autonomiaInconsistente) {
    tendenciaEl.className = 'garagem-autonomia-tendencia tendencia-baixa';
    tendenciaEl.textContent = '⚠ Revise KM e litros registrados';
  }
  if (registrarReserva && reservaAtiva) garagemRegistrarEntradaReserva(combustiveis, nivel, odometro, consumo);
}

function garagemAtualizarPreviewCombustivel() {
  const km = Number(garagemElemento('garagem-combustivel-km').value);
  const litros = Number(garagemElemento('garagem-combustivel-litros').value);
  const valor = Number(garagemElemento('garagem-combustivel-valor').value);
  const idAtual = garagemElemento('garagem-combustivel-id').value;
  const data = garagemElemento('garagem-combustivel-data').value;
  const criadoEm = garagemRegistros.find((registro) => registro.id === idAtual)?.criadoEm || new Date().toISOString();
  const registroAtual = { data, km, criadoEm };
  const combustiveis = garagemCombustiveisCalculados()
    .filter((registro) => registro.id !== idAtual && garagemCompararRegistrosCronologicamente(registro, registroAtual) < 0);
  const anterior = [...combustiveis].reverse().find((registro) => registro.consumoValido) || combustiveis[0];
  const kmAnterior = Number(anterior?.km);
  const rodado = anterior && Number.isFinite(km) && Number.isFinite(kmAnterior) ? km - kmAnterior : null;
  const intervalo = anterior ? garagemValidarIntervaloCombustivel(rodado, litros) : null;
  const media = !anterior
    ? 'Marco inicial'
    : intervalo.valido
      ? `${intervalo.media.toFixed(2)} km/L`
      : 'Revisar KM/litros';
  const custo = intervalo?.valido && Number.isFinite(valor)
    ? (valor / rodado).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : '—';
  const saldoAntes = anterior ? garagemCalcularSaldoTanque(combustiveis, km) || 0 : 0;
  const tanqueCheio = garagemElemento('garagem-combustivel-tanque-cheio').checked;
  const litrosValidos = Number.isFinite(litros) ? Math.max(0, litros) : 0;
  const somaEstimativa = saldoAntes + litrosValidos;
  const saldoDepois = tanqueCheio ? GARAGEM_TANQUE_CAPACIDADE : Math.min(GARAGEM_TANQUE_CAPACIDADE, somaEstimativa);
  const resumoTanque = tanqueCheio
    ? 'tanque cheio: 13,6 L'
    : `estimativa após abastecer: ${saldoDepois.toFixed(1).replace('.', ',')} L${somaEstimativa > GARAGEM_TANQUE_CAPACIDADE + GARAGEM_TANQUE_TOLERANCIA ? ' · estimativa acima da capacidade; confira os dados' : ''}`;
  const distancia = !anterior
    ? 'Marco inicial'
    : Number.isFinite(rodado) && rodado > 0
      ? `+ ${garagemFormatarKm(rodado)} desde o último abastecimento`
      : 'Odômetro inconsistente';
  const mensagem = anterior
    ? `${distancia} · Média: ${media} · Custo: ${custo}/km · ${resumoTanque}`
    : `Este será o marco inicial de quilometragem · ${resumoTanque}`;
  garagemElemento('garagem-combustivel-calculo').textContent = mensagem;
}

function garagemDataFiltrada(data) {
  if (!data) return true;
  const mes = garagemElemento('garagem-filtro-mes')?.value || '';
  const ano = garagemElemento('garagem-filtro-ano')?.value || '';
  const partes = data.split('-');
  return (!mes || partes[1] === mes) && (!ano || partes[0] === ano);
}

function garagemDataLocalISO(valor) {
  if (!valor) return null;
  if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor;
  const data = typeof valor.toDate === 'function' ? valor.toDate() : new Date(valor);
  if (Number.isNaN(data.getTime())) return null;
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}

function garagemCalcularDistanciaOdometroNoPeriodo(mes, ano) {
  const dataAtualizacao = garagemDataLocalISO(garagemConfig.odometroAtualizadoEm);
  if (!mes || !ano || !dataAtualizacao || dataAtualizacao.slice(0, 7) !== `${ano}-${mes}`) return null;
  const registros = garagemRegistros
    .map((registro) => ({ data: garagemDataLocalISO(registro.data), km: Number(registro.km) }))
    .filter((registro) => registro.data && Number.isFinite(registro.km) && registro.km >= 0);
  const primeiroDoPeriodo = registros
    .filter((registro) => registro.data.slice(0, 7) === `${ano}-${mes}`)
    .sort((a, b) => a.data.localeCompare(b.data) || a.km - b.km)[0];
  const referencia = primeiroDoPeriodo || registros
    .filter((registro) => registro.data < `${ano}-${mes}-01`)
    .sort((a, b) => b.data.localeCompare(a.data) || b.km - a.km)[0];
  if (!referencia) return null;
  return Math.max(0, Number(garagemConfig.odometro || 0) - referencia.km);
}

function garagemAtualizarDataOdometro() {
  const atualizadoEm = garagemConfig.odometroAtualizadoEm;
  const texto = garagemElemento('garagem-odo-atualizacao');
  if (!atualizadoEm) {
    texto.textContent = 'Última atualização: não registrada';
    texto.classList.remove('garagem-alerta');
    return;
  }
  const atualizado = new Date(atualizadoEm);
  if (Number.isNaN(atualizado.getTime())) {
    texto.textContent = 'Última atualização: não registrada';
    texto.classList.remove('garagem-alerta');
    return;
  }
  const dias = Math.floor(Math.max(0, Date.now() - atualizado.getTime()) / 86400000);
  texto.textContent = `Última atualização: ${garagemFormatarDataBR(atualizadoEm)} · há ${dias} ${dias === 1 ? 'dia' : 'dias'}`;
  texto.classList.toggle('garagem-alerta', dias > 15);
}

function garagemAtualizarResumoPreventivas() {
  const opcoes = [
    { id: 'calibragem', nome: 'Calibragem de pneu' },
    { id: 'oleo_corrente', nome: 'Óleo de corrente' },
    { id: 'aperto_corrente', nome: 'Aperto de corrente' }
  ];
  const lista = garagemElemento('garagem-preventivas-resumo');
  lista.innerHTML = opcoes.map((opcao) => {
    const registros = garagemRegistros
      .filter((registro) => registro.tipo === 'preventiva' && registro.categoria === opcao.id)
      .sort((a, b) => String(b.criadoEm || b.data || '').localeCompare(String(a.criadoEm || a.data || '')));
    const ultimo = registros[0];
    if (!ultimo) {
      return `<article class="garagem-preventiva-item"><strong>${opcao.nome}</strong><span>Nenhuma checagem registrada</span></article>`;
    }
    const kmDesde = Math.max(0, Number(garagemConfig.odometro || 0) - Number(ultimo.km || 0));
    const diasDesde = garagemDiasEntre(ultimo.data);
    return `<article class="garagem-preventiva-item"><strong>${opcao.nome}</strong><span>Última: ${garagemFormatarDataBR(ultimo.data)} · ${garagemFormatarKm(ultimo.km)}</span><small>Desde então: +${garagemFormatarKm(kmDesde)} · ${diasDesde === null ? '—' : `${diasDesde} ${diasDesde === 1 ? 'dia' : 'dias'}`}</small></article>`;
  }).join('');
}

function garagemAtualizarBarraBI(id, valor, limite) {
  const barra = garagemElemento(id);
  const percentual = Number.isFinite(valor) && valor > 0
    ? Math.max(0, Math.min(100, (valor / limite) * 100))
    : 0;
  barra.setAttribute('aria-valuenow', String(Math.round(percentual)));
  barra.querySelector('i').dataset.progress = String(percentual);
}

function garagemAtualizarIndicadoresBI(combustiveis) {
  const tanquesValidos = combustiveis.filter((registro) => registro.consumoValido);
  const distanciaValida = tanquesValidos.reduce((total, registro) => total + registro.kmDesdeAnterior, 0);
  const ultimoAbastecimentoValido = tanquesValidos[tanquesValidos.length - 1];
  const diasTanque = tanquesValidos
    .map((registro) => garagemDiasEntre(registro.dataReferenciaAnterior, registro.data))
    .filter((dias) => dias !== null);
  const mediaDiasTanque = diasTanque.length
    ? diasTanque.reduce((total, dias) => total + dias, 0) / diasTanque.length
    : null;
  const kmTanqueAtual = ultimoAbastecimentoValido
    ? Math.max(0, Number(garagemConfig.odometro || 0) - Number(ultimoAbastecimentoValido.km))
    : null;

  const cuidados = garagemRegistros
    .filter((registro) => registro.tipo !== 'combustivel')
    .sort(garagemCompararRegistrosCronologicamente);
  const cuidadosComData = cuidados.filter((registro) => garagemDiasEntre(registro.data, registro.data) !== null);
  const ultimaManutencao = cuidadosComData[cuidadosComData.length - 1];
  const diasDesdeManutencao = ultimaManutencao ? garagemDiasEntre(ultimaManutencao.data) : null;
  const totalDiasCuidados = cuidadosComData.length > 1
    ? garagemDiasEntre(cuidadosComData[0].data, new Date(`${cuidadosComData[cuidadosComData.length - 1].data}T12:00:00`))
    : null;
  const mediaDiasCuidados = totalDiasCuidados !== null
    ? totalDiasCuidados / cuidadosComData.length
    : null;
  const cuidadosComKm = cuidados.filter((registro) =>
    registro.km !== null && registro.km !== undefined && registro.km !== '' && Number.isFinite(Number(registro.km))
  );
  const distanciasCuidados = cuidadosComKm.slice(1).map((registro, indice) =>
    Number(registro.km) - Number(cuidadosComKm[indice].km)
  ).filter((distancia) => distancia >= 0);
  const mediaKmCuidados = distanciasCuidados.length
    ? distanciasCuidados.reduce((total, distancia) => total + distancia, 0) / distanciasCuidados.length
    : null;

  const custoCombustivelValido = tanquesValidos.reduce((total, registro) => {
    const valor = Number(registro.valor);
    return total + (Number.isFinite(valor) && valor > 0 ? valor : 0);
  }, 0);
  const custoServicos = garagemRegistros
    .filter((registro) => registro.tipo !== 'combustivel')
    .reduce((total, registro) => {
      const valor = Number(registro.valor);
      return total + (Number.isFinite(valor) && valor > 0 ? valor : 0);
    }, 0);
  const custoPorKm = distanciaValida > 0 ? (custoCombustivelValido + custoServicos) / distanciaValida : null;
  const recordeEconomia = tanquesValidos.reduce((melhor, registro) =>
    !melhor || registro.media > melhor.media ? registro : melhor, null);
  const dataInicio = tanquesValidos[0]?.dataReferenciaAnterior;
  const dataFim = ultimoAbastecimentoValido?.data;
  const diasNoPeriodo = dataInicio && dataFim
    ? (garagemDataMillis(dataFim) - garagemDataMillis(dataInicio)) / 86400000
    : 0;
  const kmDiarios = diasNoPeriodo > 0 ? distanciaValida / diasNoPeriodo : null;
  const custoCombustivelPorKm = distanciaValida > 0 ? custoCombustivelValido / distanciaValida : null;
  const previsaoMensal = kmDiarios !== null && custoCombustivelPorKm !== null
    ? kmDiarios * 30 * custoCombustivelPorKm
    : null;
  const formatarNumero = (numero, casas = 1) => numero.toLocaleString('pt-BR', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas
  });
  const formatarMoeda = (numero) => numero.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });

  garagemAtualizarContador('garagem-bi-abastecimento-valor', mediaDiasTanque, 'dias', '—');
  garagemElemento('garagem-bi-abastecimento-detalhe').textContent = ultimoAbastecimentoValido
    ? `Há ${garagemFormatarKm(kmTanqueAtual)} sem abastecer · Último: ${garagemFormatarDataBR(ultimoAbastecimentoValido.data)}`
    : 'Aguardando abastecimentos válidos';
  garagemElemento('garagem-bi-abastecimento-status').textContent = tanquesValidos.length > 1 ? 'Ritmo calculado' : 'Poucos dados';

  const formatarIntervalo = (numero) => Number(numero.toFixed(1)).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  garagemAtualizarContador('garagem-bi-manutencao-valor', ultimaManutencao ? diasDesdeManutencao : null, 'diasUltima', 'Sem registros');
  garagemElemento('garagem-bi-manutencao-detalhe').textContent = ultimaManutencao
    ? `Há ${garagemFormatarKm(Math.max(0, Number(garagemConfig.odometro || 0) - Number(ultimaManutencao.km || 0)))} sem manutenção · Intervalo médio: ${mediaDiasCuidados === null ? 'aguardando mais registros' : `a cada ${formatarIntervalo(mediaDiasCuidados)} dias`} · KM médios entre serviços: ${mediaKmCuidados === null ? '—' : garagemFormatarKm(mediaKmCuidados)}`
    : 'Registre uma manutenção ou cuidado preventivo';
  garagemElemento('garagem-bi-manutencao-status').textContent = `${cuidadosComData.length} ${cuidadosComData.length === 1 ? 'registro' : 'registros'}`;

  garagemAtualizarContador('garagem-bi-custo-valor', custoPorKm, 'moedaKm', '—');
  garagemElemento('garagem-bi-custo-detalhe').textContent = distanciaValida > 0
    ? 'Combustível e serviços ÷ distância dos tanques válidos'
    : 'Aguardando distância válida';
  garagemElemento('garagem-bi-custo-status').textContent = custoPorKm === null ? 'Sem base' : 'Custo estimado';

  garagemAtualizarContador('garagem-bi-recorde-valor', recordeEconomia?.media ?? null, 'kmL', '—');
  garagemElemento('garagem-bi-recorde-detalhe').textContent = recordeEconomia
    ? `Melhor tanque válido · ${garagemFormatarDataBR(recordeEconomia.data)}`
    : 'Nenhum tanque válido registrado';
  garagemElemento('garagem-bi-recorde-status').textContent = recordeEconomia ? 'Recorde válido' : 'Sem dados';

  garagemAtualizarContador('garagem-bi-previsao-valor', previsaoMensal, 'moedaMes', '—');
  garagemElemento('garagem-bi-previsao-detalhe').textContent = kmDiarios === null
    ? 'Precisa de abastecimentos válidos em datas diferentes'
    : `Base: ${formatarNumero(kmDiarios)} km/dia · projeção de 30 dias`;
  garagemElemento('garagem-bi-previsao-status').textContent = previsaoMensal === null ? 'Sem base' : 'Projeção';

  garagemAtualizarBarraBI('garagem-bi-abastecimento-barra', mediaDiasTanque, 30);
  garagemAtualizarBarraBI('garagem-bi-manutencao-barra', mediaKmCuidados, 10000);
  garagemAtualizarBarraBI('garagem-bi-custo-barra', custoPorKm, 1);
  garagemAtualizarBarraBI('garagem-bi-recorde-barra', recordeEconomia?.media || 0, GARAGEM_CONSUMO_MAXIMO_VALIDO_KM_L);
  garagemAtualizarBarraBI('garagem-bi-previsao-barra', previsaoMensal, 1000);
}

function garagemRenderizarDashboard() {
  const combustiveis = garagemCombustiveisCalculados();
  const kmDeAbastecimentosFiltrados = combustiveis
    .filter((item) => garagemDataFiltrada(item.data) && Number.isFinite(item.kmDesdeAnterior) && item.kmDesdeAnterior > 0)
    .reduce((total, item) => total + item.kmDesdeAnterior, 0);
  const gastosFiltrados = garagemRegistros.filter((item) => garagemDataFiltrada(item.data)).reduce((total, item) => total + Number(item.valor || 0), 0);
  const viagensFiltradas = garagemViagens.filter((item) => garagemDataFiltrada(item.data));
  const viagensKm = viagensFiltradas.reduce((total, item) => total + Number(item.distanciaKm || 0), 0);
  const totalRodadoPeloOdometro = garagemCalcularDistanciaOdometroNoPeriodo(
    garagemElemento('garagem-filtro-mes').value,
    garagemElemento('garagem-filtro-ano').value
  );
  const totalRodadoFiltrado = totalRodadoPeloOdometro ?? kmDeAbastecimentosFiltrados + viagensKm;
  garagemAtualizarContador('garagem-odo-valor', Number(garagemConfig.odometro || 0), 'km');
  garagemElemento('garagem-odo-input').value = garagemConfig.odometro || '';
  garagemAtualizarDataOdometro();
  const monitorOleo = (garagemConfig.monitores || []).find((monitor) =>
    normalizarTexto(monitor.id) === 'oleo' || normalizarTexto(monitor.nome).includes('oleo')
  );
  const oleoRestante = garagemElemento('garagem-oleo-restante');
  const oleoAlerta = garagemElemento('garagem-oleo-alerta');
  const estadoOleo = monitorOleo ? garagemMonitorEstado(monitorOleo) : null;
  if (estadoOleo?.excedido > 0) {
    garagemAtualizarContador('garagem-oleo-restante', null, 'km', `+${garagemFormatarKm(estadoOleo.excedido)} vencido`);
    oleoRestante.classList.add('garagem-alerta-texto');
    oleoAlerta.textContent = `⚠️ Passou ${garagemFormatarKm(estadoOleo.excedido)} do limite!`;
    oleoAlerta.classList.add('garagem-alerta');
  } else {
    garagemAtualizarContador('garagem-oleo-restante', estadoOleo ? estadoOleo.restante : null, 'km', '— km');
    oleoRestante.classList.remove('garagem-alerta-texto');
    oleoAlerta.textContent = 'restantes';
    oleoAlerta.classList.remove('garagem-alerta');
  }
  garagemAtualizarMediaGeral(combustiveis);
  garagemAtualizarPainelCombustivel(garagemConfig.odometro, combustiveis);
  garagemAtualizarIndicadoresBI(combustiveis);
  garagemAtualizarResumoPreventivas();
  garagemAtualizarContador('garagem-total-rodado', totalRodadoFiltrado, 'km');
  garagemAtualizarContador('garagem-total-gasto', gastosFiltrados, 'moeda');
  const datas = [...garagemRegistros, ...garagemViagens]
    .map((item) => garagemDataLocalISO(item.data))
    .filter(Boolean);
  const dataOdometro = garagemDataLocalISO(garagemConfig.odometroAtualizadoEm);
  if (dataOdometro) datas.push(dataOdometro);
  const meses = [...new Set(datas.map((data) => data.slice(5, 7)))].sort();
  const anos = [...new Set(datas.map((data) => data.slice(0, 4)))].sort().reverse();
  const selectMes = garagemElemento('garagem-filtro-mes');
  const mesAtual = selectMes.value;
  selectMes.innerHTML = '<option value="">Todos os meses</option>' + meses.map((mes) => `<option value="${mes}">${new Date(2000, Number(mes) - 1).toLocaleDateString('pt-BR', { month: 'long' })}</option>`).join('');
  selectMes.value = mesAtual;
  const selectAno = garagemElemento('garagem-filtro-ano');
  const anoAtual = selectAno.value;
  selectAno.innerHTML = '<option value="">Todos os anos</option>' + anos.map((ano) => `<option value="${ano}">${ano}</option>`).join('');
  selectAno.value = anoAtual;
  garagemRenderizarMonitores();
}

function garagemRenderizarOrdenacaoLogbook() {
  const container = garagemElemento('garagem-logbook-ordenacao');
  const opcoes = garagemFiltroLogbook === 'combustivel'
    ? [
      ['recentes', 'Mais recentes'],
      ['melhor-consumo', 'Melhor autonomia / Maior km/L'],
      ['maior-distancia', 'Maior distância no tanque'],
      ['menor-preco', 'Mais barato (R$/L)']
    ]
    : garagemFiltroLogbook === 'manutencao'
      ? [
        ['recentes', 'Mais recentes'],
        ['maior-gasto', 'Maior gasto (R$)'],
        ['menor-gasto', 'Menor gasto (R$)']
      ]
      : [];
  if (!opcoes.some(([valor]) => valor === garagemOrdenacaoLogbook)) garagemOrdenacaoLogbook = 'recentes';
  container.classList.toggle('escondido', opcoes.length === 0);
  container.innerHTML = opcoes.map(([valor, rotulo]) =>
    `<button type="button" class="garagem-logbook-ordenacao-btn${garagemOrdenacaoLogbook === valor ? ' active' : ''}" data-garagem-logbook-sort="${valor}" aria-pressed="${garagemOrdenacaoLogbook === valor}">${rotulo}</button>`
  ).join('');
}

function garagemCompararLogbook(a, b) {
  const recente = -garagemCompararRegistrosCronologicamente(a, b);
  if (garagemOrdenacaoLogbook === 'recentes') return recente;
  if (garagemOrdenacaoLogbook === 'maior-gasto') return (Number(b.valor) || 0) - (Number(a.valor) || 0) || recente;
  if (garagemOrdenacaoLogbook === 'menor-gasto') return (Number(a.valor) || 0) - (Number(b.valor) || 0) || recente;
  if (a.tipo !== 'combustivel') return recente;

  const validade = Number(Boolean(b.consumoValido)) - Number(Boolean(a.consumoValido));
  if (validade) return validade;
  if (garagemOrdenacaoLogbook === 'melhor-consumo') return (b.media || 0) - (a.media || 0) || recente;
  if (garagemOrdenacaoLogbook === 'maior-distancia') return (b.kmDesdeAnterior || 0) - (a.kmDesdeAnterior || 0) || recente;
  if (garagemOrdenacaoLogbook === 'menor-preco') return (a.precoPorLitro || 0) - (b.precoPorLitro || 0) || recente;
  return recente;
}

function garagemRenderizarLogbook() {
  garagemRenderizarOrdenacaoLogbook();
  const combustiveis = garagemCombustiveisCalculados();
  const registros = [
    ...garagemRegistros.filter((item) => item.tipo !== 'combustivel'),
    ...combustiveis
  ];
  const registrosFiltrados = registros.filter((registro) =>
    garagemFiltroLogbook === 'todos'
    || (garagemFiltroLogbook === 'combustivel' ? registro.tipo === 'combustivel' : registro.tipo !== 'combustivel')
  ).sort(garagemCompararLogbook);
  const totalPaginas = Math.max(1, Math.ceil(registrosFiltrados.length / GARAGEM_POR_PAGINA));
  garagemPaginaLogbook = Math.min(garagemPaginaLogbook, totalPaginas);
  const pagina = registrosFiltrados.slice((garagemPaginaLogbook - 1) * GARAGEM_POR_PAGINA, garagemPaginaLogbook * GARAGEM_POR_PAGINA);
  const lista = garagemElemento('garagem-logbook-lista');
  lista.innerHTML = pagina.length ? pagina.map((item) => {
    if (item.tipo === 'combustivel') {
      const precoLitro = item.precoPorLitro.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const valorNumerico = Number(item.valor);
      const valorTotal = Number.isFinite(valorNumerico)
        ? valorNumerico.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
        : '—';
      const kmNumerico = Number(item.km);
      const litrosNumericos = Number(item.litros);
      const odometro = Number.isFinite(kmNumerico) && kmNumerico >= 0 ? garagemFormatarKm(kmNumerico) : '— km';
      const litrosTexto = Number.isFinite(litrosNumericos) && litrosNumericos >= 0
        ? `${litrosNumericos.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`
        : '— L';
      const media = item.marcoInicial
        ? 'Marco inicial'
        : item.consumoValido
          ? `${item.media.toFixed(2).replace('.', ',')} km/L`
          : 'Revisar dados';
      const distancia = item.marcoInicial
        ? 'Marco inicial de quilometragem'
        : Number.isFinite(item.kmDesdeAnterior) && item.kmDesdeAnterior > 0
          ? `+ ${garagemFormatarKm(item.kmDesdeAnterior)} neste tanque`
          : 'Odômetro inconsistente';
      const motivoInvalido = {
        odometro_inconsistente: 'KM atual deve ser maior que o abastecimento anterior.',
        litros_invalidos: 'Litros inválidos ou acima da capacidade de 13,6 L.',
        consumo_acima_faixa: `Consumo acima de ${GARAGEM_CONSUMO_MAXIMO_VALIDO_KM_L} km/L; excluído das médias.`
      }[item.motivoConsumoInvalido];
      const aviso = (!item.consumoValido && (motivoInvalido || !item.quantidadeLitrosValida))
        ? `<p class="garagem-entry-validacao">${garagemEscapar(motivoInvalido || 'Verifique os dados deste abastecimento.')}</p>`
        : '';
      return `<article class="garagem-entry garagem-entry-abastecimento">
        <header class="garagem-entry-head"><div><span class="garagem-entry-tag">Abastecimento</span><time>${garagemFormatarDataBR(item.data)}</time></div><div class="garagem-entry-actions"><button type="button" class="btn-secundario btn-sm" data-garagem-editar="${item.id}" data-garagem-tipo="${item.tipo}">Editar</button><button type="button" class="btn-perigo btn-sm" data-garagem-excluir="${item.id}">Excluir</button></div></header>
        <h4>${garagemEscapar(distancia)}</h4>
        <div class="garagem-entry-metricas"><div><span>Odômetro</span><strong>${odometro}</strong></div><div><span>Litros</span><strong>${litrosTexto}</strong></div><div><span>Preço por litro</span><strong>${precoLitro}/L</strong></div><div><span>Valor total</span><strong>${valorTotal}</strong></div><div><span>Média do período</span><strong>${media}</strong></div></div>${aviso}
      </article>`;
    }

    const preventiva = item.tipo === 'preventiva';
    const titulo = preventiva ? item.nome : item.nome || 'Manutenção';
    const registrosPreventiva = preventiva
      ? garagemRegistros.filter((registro) => registro.tipo === 'preventiva' && registro.categoria === item.categoria)
        .sort((a, b) => String(a.criadoEm || a.data || '').localeCompare(String(b.criadoEm || b.data || '')))
      : [];
    const indicePreventiva = preventiva ? registrosPreventiva.findIndex((registro) => registro.id === item.id) : -1;
    const registroAnterior = preventiva && indicePreventiva > 0 ? registrosPreventiva[indicePreventiva - 1] : null;
    const diferencaKm = registroAnterior ? Math.max(0, Number(item.km || 0) - Number(registroAnterior.km || 0)) : null;
    const diasEntreChecks = registroAnterior ? garagemDiasEntre(registroAnterior.data, new Date(`${item.data}T12:00:00`)) : null;
    const pressao = preventiva && item.categoria === 'calibragem'
      ? [item.pressaoDianteira ? `Dianteira ${item.pressaoDianteira} PSI` : '', item.pressaoTraseira ? `Traseira ${item.pressaoTraseira} PSI` : ''].filter(Boolean).join(' · ')
      : '';
    const detalhesPreventiva = preventiva
      ? `<p class="garagem-entry-detail">${pressao ? garagemEscapar(pressao) : 'Checagem registrada'}</p><p class="garagem-entry-detail">${diferencaKm === null ? 'Primeira checagem' : `+ ${garagemFormatarKm(diferencaKm)} desde a anterior`} · ${diasEntreChecks === null ? '—' : `${diasEntreChecks} ${diasEntreChecks === 1 ? 'dia' : 'dias'} desde a anterior`}</p>`
      : `<p class="garagem-entry-detail">${Number(item.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · Peças / serviço</p>`;
    const editarButton = preventiva
      ? `<button type="button" class="btn-secundario btn-sm" data-garagem-editar-preventiva="${item.id}">Editar</button>`
      : `<button type="button" class="btn-secundario btn-sm" data-garagem-editar="${item.id}" data-garagem-tipo="${item.tipo}">Editar</button>`;
    return `<article class="garagem-entry garagem-entry-manutencao"><header class="garagem-entry-head"><div><span class="garagem-entry-tag">${preventiva ? 'Preventiva' : 'Manutenção'}</span><time>${garagemFormatarDataBR(item.data)}</time></div><div class="garagem-entry-actions">${editarButton}<button type="button" class="btn-perigo btn-sm" data-garagem-excluir="${item.id}">Excluir</button></div></header><h4>${garagemEscapar(titulo)}</h4><p class="garagem-entry-detail">${garagemFormatarKm(item.km)}</p>${detalhesPreventiva}</article>`;
  }).join('') : `<p class="garagem-empty">${garagemFiltroLogbook === 'combustivel' ? 'Nenhum abastecimento registrado.' : garagemFiltroLogbook === 'manutencao' ? 'Nenhuma manutenção registrada.' : 'Nenhum abastecimento ou serviço cadastrado.'}</p>`;
  garagemElemento('garagem-logbook-page').textContent = `Página ${garagemPaginaLogbook} de ${totalPaginas}`;
  garagemElemento('garagem-logbook-prev').disabled = garagemPaginaLogbook <= 1;
  garagemElemento('garagem-logbook-next').disabled = garagemPaginaLogbook >= totalPaginas;
  garagemAnimarCardsGaragem(garagemElemento('garagem-manutencao'));
}

function garagemCalcularCustoMedioCombustivel() {
  const combustiveis = garagemCombustiveisCalculados();
  const abastecimentos = combustiveis.filter((registro) =>
    registro.quantidadeLitrosValida && Number.isFinite(Number(registro.valor)) && Number(registro.valor) >= 0
  );
  const litros = abastecimentos.reduce((total, registro) => total + Number(registro.litros), 0);
  const valor = abastecimentos.reduce((total, registro) => total + Number(registro.valor), 0);
  const consumoKmL = garagemConsumoRecente(combustiveis);
  return {
    consumoKmL,
    precoMedio: litros > 0 ? valor / litros : null
  };
}

function garagemEstimarCustoViagem(viagem, baseCombustivel = garagemCalcularCustoMedioCombustivel()) {
  const distancia = Number(viagem.distanciaKm);
  const litrosSalvos = viagem.litrosEstimados;
  const custoSalvo = viagem.custoCombustivelEstimado;
  if (Number.isFinite(litrosSalvos) && litrosSalvos >= 0 && Number.isFinite(custoSalvo) && custoSalvo >= 0) {
    return { litros: litrosSalvos, custo: custoSalvo };
  }
  if (!Number.isFinite(distancia) || distancia <= 0 || baseCombustivel.consumoKmL <= 0 || baseCombustivel.precoMedio === null) return null;
  const litros = distancia / baseCombustivel.consumoKmL;
  return { litros, custo: litros * baseCombustivel.precoMedio };
}

function garagemAtualizarEstatisticasViagens() {
  const distancia = garagemViagens.reduce((total, viagem) => total + Math.max(0, Number(viagem.distanciaKm) || 0), 0);
  const velocidade = garagemViagens.reduce((max, viagem) => Math.max(max, Number(viagem.velocidadeMaxima) || 0), 0);
  const maiorRolê = garagemViagens.reduce((maior, viagem) => Math.max(maior, Number(viagem.distanciaKm) || 0), 0);
  const tempo = garagemViagens.reduce((total, viagem) => total + Math.max(0, Number(viagem.duracaoSegundos) || 0), 0);
  const baseCombustivel = garagemCalcularCustoMedioCombustivel();
  const custos = garagemViagens.map((viagem) => garagemEstimarCustoViagem(viagem, baseCombustivel)).filter(Boolean);
  const gastoEstimado = custos.reduce((total, item) => total + item.custo, 0);
  const litrosEstimados = custos.reduce((total, item) => total + item.litros, 0);
  garagemAtualizarContador('garagem-trip-count', garagemViagens.length, 'inteiro');
  garagemAtualizarContador('garagem-trip-distance', distancia, 'km');
  if (velocidade > 0) {
    garagemElemento('garagem-trip-record-label').textContent = 'Velocidade máxima';
    garagemAtualizarContador('garagem-trip-speed', velocidade, 'velocidade');
  } else {
    garagemElemento('garagem-trip-record-label').textContent = 'Maior Rolê';
    garagemAtualizarContador('garagem-trip-speed', maiorRolê > 0 ? maiorRolê : null, 'km', '—');
  }
  garagemAtualizarContador('garagem-trip-duration', tempo, 'duracao');
  garagemAtualizarContador('garagem-trip-cost', custos.length ? gastoEstimado : null, 'moeda');
  garagemAtualizarContador('garagem-trip-liters', custos.length ? litrosEstimados : null, 'litros', '— L');
}

function garagemUltimoRegistroChecklist(chave) {
  const registros = garagemRegistros.filter((registro) => {
    if (chave === 'oleo_motor') {
      return registro.tipo === 'manutencao' &&
        (normalizarTexto(registro.monitorId) === 'oleo' || normalizarTexto(registro.nome).includes('oleo'));
    }
    return registro.tipo === 'preventiva' && registro.categoria === chave;
  }).sort(garagemCompararRegistrosCronologicamente);
  return registros[registros.length - 1] || null;
}

function garagemRenderizarChecklistPreViagem() {
  const itens = [
    { chave: 'calibragem', nome: 'Pneus calibrados' },
    { chave: 'oleo_corrente', nome: 'Corrente lubrificada' },
    { chave: 'oleo_motor', nome: 'Nível de óleo OK' }
  ];
  const html = itens.map((item) => {
    const registro = garagemUltimoRegistroChecklist(item.chave);
    const detalhe = registro
      ? `Último registro: há ${garagemDiasEntre(registro.data) ?? '—'} dias · ${garagemFormatarKm(Math.max(0, Number(garagemConfig.odometro || 0) - Number(registro.km || 0)))}`
      : 'Sem registro — confira antes de sair';
    return `<label class="garagem-trip-check-item"><input type="checkbox" value="${item.chave}"><span><strong>${item.nome}</strong><small>${detalhe}</small></span></label>`;
  }).join('');
  ['garagem-gps-checklist', 'garagem-manual-checklist'].forEach((id) => {
    const container = garagemElemento(id);
    if (container) container.innerHTML = `<strong class="garagem-trip-checklist-title">Checklist pré-rolê</strong>${html}`;
  });
}

function garagemAtualizarPlanejadorViagem(odometro = garagemConfig.odometro) {
  const resultado = garagemElemento('garagem-trip-plan-result');
  const acoes = garagemElemento('garagem-trip-plan-actions');
  const distanciaIda = Number(garagemElemento('garagem-trip-distance-input').value);
  const incluiVolta = garagemElemento('garagem-trip-roundtrip').checked;
  const distancia = distanciaIda * (incluiVolta ? 2 : 1);
  if (!Number.isFinite(distancia) || distancia <= 0) {
    resultado.textContent = 'Informe a distância do passeio para calcular combustível e reserva.';
    resultado.classList.remove('garagem-trip-plan-alerta');
    acoes.hidden = true;
    garagemPlanejamentoViagemAtual = null;
    garagemAtualizarAlertaOleoPlanejado(null);
    return;
  }
  const distanciaFormatada = distancia.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const destino = garagemElemento('garagem-trip-destination').value.trim();
  const combustiveis = garagemCombustiveisCalculados();
  const consumo = garagemConsumoRecente(combustiveis);
  const nivel = garagemCalcularSaldoTanque(combustiveis, Number(odometro || 0));
  const baseCombustivel = garagemCalcularCustoMedioCombustivel();
  garagemAtualizarAlertaOleoPlanejado(distancia);
  if (consumo <= 0) {
    resultado.innerHTML = `<strong>${distanciaFormatada} km no total${garagemElemento('garagem-trip-roundtrip').checked ? ' · ida e volta' : ''}</strong><span>Registre abastecimentos válidos para estimar o combustível e o custo desta viagem.</span>`;
    resultado.classList.remove('garagem-trip-plan-alerta');
    acoes.hidden = true;
    garagemPlanejamentoViagemAtual = null;
    return;
  }
  const litrosNecessarios = distancia / consumo;
  const custo = baseCombustivel.precoMedio === null ? null : litrosNecessarios * baseCombustivel.precoMedio;
  const temNivelTanque = nivel !== null;
  const autonomiaAtual = garagemCalcularAutonomiaComReserva(temNivelTanque ? nivel : GARAGEM_TANQUE_CAPACIDADE, consumo);
  const kmAteReserva = temNivelTanque ? Math.max(0, nivel - GARAGEM_TANQUE_RESERVA) * consumo : null;
  const estimativaParadas = garagemCalcularAbastecimentosPlanejados(distancia, consumo, nivel);
  const precisaAbastecer = estimativaParadas !== null && estimativaParadas.quantidade > 0;
  const entraNaReserva = temNivelTanque && distancia >= kmAteReserva && nivel > GARAGEM_TANQUE_RESERVA;
  const informacaoTanque = temNivelTanque
    ? `<span>${precisaAbastecer ? 'Será necessário abastecer durante o trajeto' : 'Dá para fazer sem abastecer'} · Disponível: ${nivel.toFixed(1).replace('.', ',')} L de 13,6 L</span><span>${entraNaReserva ? `A reserva de 4,1 L começa por volta do km ${kmAteReserva.toFixed(0)} do trajeto` : nivel <= GARAGEM_TANQUE_RESERVA ? 'O tanque já está na reserva' : `Sem entrar na reserva neste rolê · autonomia até a reserva: ${kmAteReserva.toFixed(0)} km`}</span><small>Autonomia atual estimada (incluindo até 20 km na reserva): ${autonomiaAtual.valor.toFixed(0)} km</small>`
    : `<span>Nível atual desconhecido · estimativa considerando tanque cheio (${GARAGEM_TANQUE_CAPACIDADE.toLocaleString('pt-BR')} L).</span><small>Autonomia estimada com tanque cheio (incluindo até 20 km na reserva): ${autonomiaAtual.valor.toFixed(0)} km</small>`;
  const abastecimentosPrevistos = estimativaParadas === null
    ? ''
    : `<strong class="garagem-trip-refuels">${estimativaParadas.quantidade === 0 ? 'Nenhum abastecimento previsto no trajeto' : `Será necessário abastecer ${estimativaParadas.quantidade} ${estimativaParadas.quantidade === 1 ? 'vez' : 'vezes'} no trajeto`}${estimativaParadas.assumindoTanqueCheio ? ' · estimativa com tanque cheio' : ''}</strong>`;
  resultado.innerHTML = `<strong>${distanciaFormatada} km no total${incluiVolta ? ' · ida e volta' : ''}</strong><span>Combustível estimado: ${litrosNecessarios.toFixed(1).replace('.', ',')} L</span>${custo === null ? '<span>Registre valores de abastecimento para estimar o custo.</span>' : `<strong class="garagem-trip-plan-cost">Custo estimado: ${custo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong>`}${abastecimentosPrevistos}${informacaoTanque}<small>Consumo recente: ${consumo.toFixed(2).replace('.', ',')} km/L${baseCombustivel.precoMedio === null ? '' : ` · preço médio: ${baseCombustivel.precoMedio.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/L`}</small>`;
  resultado.classList.toggle('garagem-trip-plan-alerta', precisaAbastecer || entraNaReserva || (temNivelTanque && nivel <= GARAGEM_TANQUE_RESERVA));
  garagemPlanejamentoViagemAtual = {
    origem: garagemElemento('garagem-trip-origin').value.trim() || GARAGEM_ORIGEM_PADRAO,
    destino,
    distanciaIda,
    distanciaTotal: distancia,
    incluiVolta,
    litrosEstimados: litrosNecessarios,
    custoCombustivelEstimado: custo,
    consumoKmLReferencia: consumo,
    precoMedioLitroReferencia: baseCombustivel.precoMedio,
    abastecimentosPrevistos: estimativaParadas?.quantidade ?? null
  };
  acoes.hidden = !destino;
}

function garagemCalcularAbastecimentosPlanejados(distancia, consumoKmL, litrosDisponiveis) {
  if (!Number.isFinite(distancia) || distancia <= 0 || !Number.isFinite(consumoKmL) || consumoKmL <= 0) return null;
  const tanqueInicial = Number.isFinite(litrosDisponiveis)
    ? Math.max(0, Math.min(GARAGEM_TANQUE_CAPACIDADE, litrosDisponiveis))
    : GARAGEM_TANQUE_CAPACIDADE;
  const autonomiaInicial = garagemCalcularAutonomiaComReserva(tanqueInicial, consumoKmL).valor;
  const autonomiaTanqueCheio = GARAGEM_TANQUE_UTIL * consumoKmL + GARAGEM_KM_EXTRA_RESERVA;
  if (!Number.isFinite(autonomiaInicial) || !Number.isFinite(autonomiaTanqueCheio) || autonomiaTanqueCheio <= 0) return null;
  const distanciaAposTanqueAtual = Math.max(0, distancia - autonomiaInicial);
  return {
    quantidade: Math.ceil(distanciaAposTanqueAtual / autonomiaTanqueCheio),
    assumindoTanqueCheio: !Number.isFinite(litrosDisponiveis)
  };
}

function garagemAdicionarViagemPlanejada() {
  const planejamento = garagemPlanejamentoViagemAtual;
  if (!planejamento || !planejamento.destino) {
    mostrarToast('Informe o destino, a distância e um consumo válido antes de adicionar a viagem.', 'erro');
    return;
  }
  garagemPrepararNovoFormulario('garagem-manual-modal');
  garagemAbrirModal('garagem-manual-modal');
  garagemManualViagemPlanejada = planejamento;
  garagemElemento('garagem-manual-origem').value = planejamento.origem || GARAGEM_ORIGEM_PADRAO;
  garagemElemento('garagem-manual-destino').value = planejamento.destino;
  garagemElemento('garagem-manual-volta').checked = planejamento.incluiVolta;
  garagemElemento('garagem-manual-volta-campos').classList.toggle('escondido', !planejamento.incluiVolta);
  garagemElemento('garagem-manual-plan-distance').value = `${planejamento.distanciaTotal.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km${planejamento.incluiVolta ? ' · ida e volta' : ''}`;
  garagemElemento('garagem-manual-plan-liters').value = `${planejamento.litrosEstimados.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} L`;
  garagemElemento('garagem-manual-plan-cost').value = planejamento.custoCombustivelEstimado === null
    ? 'Indisponível sem preço médio'
    : planejamento.custoCombustivelEstimado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  garagemElemento('garagem-manual-planejamento-resumo').hidden = false;
  garagemElemento('garagem-manual-submit').textContent = 'Confirmar viagem planejada';
}

function garagemLimparAtalhoViagemPlanejada() {
  if (!garagemManualViagemPlanejada) return;
  garagemManualViagemPlanejada = null;
  garagemElemento('garagem-manual-planejamento-resumo').hidden = true;
  garagemElemento('garagem-manual-submit').textContent = 'Calcular rota e salvar';
}

function garagemAtualizarAlertaOleoPlanejado(distancia) {
  const status = garagemElemento('garagem-trip-oil-status');
  const normalizar = (valor) => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const monitorOleo = (garagemConfig.monitores || []).find((monitor) => {
    const nome = normalizar(monitor.nome);
    return normalizar(monitor.id) === 'oleo' || nome.includes('oleo');
  });
  status.classList.remove('garagem-trip-oil-ok', 'garagem-trip-oil-alerta');
  if (!monitorOleo) {
    status.textContent = 'Não foi possível verificar o óleo: monitor de óleo não cadastrado.';
    return;
  }
  const intervalo = Number(monitorOleo.intervalo);
  if (!Number.isFinite(intervalo) || intervalo <= 0) {
    status.textContent = 'Não foi possível verificar o óleo: intervalo de troca não configurado.';
    return;
  }
  const estado = garagemMonitorEstado(monitorOleo);
  if (!Number.isFinite(distancia) || distancia <= 0) {
    status.textContent = `Óleo: ${estado.restante.toLocaleString('pt-BR')} km restantes no intervalo atual.`;
    return;
  }
  if (distancia <= estado.restante) {
    status.classList.add('garagem-trip-oil-ok');
    status.textContent = `✅ Óleo OK para toda a viagem · ${estado.restante.toLocaleString('pt-BR')} km restantes.`;
    return;
  }
  const trocasNecessarias = Math.max(1, Math.ceil((distancia - estado.restante) / intervalo));
  status.classList.add('garagem-trip-oil-alerta');
  status.textContent = `⚠️ Atenção: esta viagem excede o limite do óleo atual! Você precisará fazer ${trocasNecessarias} troca${trocasNecessarias === 1 ? '' : 's'} de óleo no caminho.`;
}

async function garagemCalcularRotaPlanejada(evento) {
  const botao = evento.currentTarget;
  const origem = garagemElemento('garagem-trip-origin').value.trim();
  const destino = garagemElemento('garagem-trip-destination').value.trim();
  const status = garagemElemento('garagem-trip-route-status');
  if (!origem || !destino) {
    mostrarToast('Informe o local de saída e o local de chegada.', 'erro');
    return;
  }
  botao.disabled = true;
  botao.setAttribute('aria-busy', 'true');
  botao.innerHTML = '<span class="garagem-spinner" aria-hidden="true"></span> Calculando rota…';
  status.textContent = 'Consultando endereços e calculando a rota de ida…';
  try {
    const rota = await calcularRotaAutomatica([origem, destino]);
    if (!Number.isFinite(rota.distanciaKm) || rota.distanciaKm <= 0) throw new Error('A rota encontrada não possui uma distância válida.');
    garagemElemento('garagem-trip-distance-input').value = rota.distanciaKm;
    status.textContent = `Rota de ida calculada: ${rota.distanciaKm.toLocaleString('pt-BR')} km. Você pode ajustar a distância abaixo.`;
    garagemAtualizarPlanejadorViagem();
  } catch (erro) {
    status.textContent = erro.message || 'Não foi possível calcular a rota.';
    mostrarToast(status.textContent, 'erro');
  } finally {
    botao.disabled = false;
    botao.removeAttribute('aria-busy');
    botao.textContent = 'Calcular distância pela rota';
  }
}

function garagemRenderizarGraficosViagens() {
  if (typeof Chart === 'undefined') return;
  garagemGraficoViagensComparativo?.destroy();
  garagemGraficoViagensMensal?.destroy();
  garagemGraficoViagensComparativo = null;
  garagemGraficoViagensMensal = null;
  const viagensCronologicas = [...garagemViagens]
    .filter((viagem) => Number(viagem.distanciaKm) > 0)
    .sort((a, b) => garagemDataMillis(a.data) - garagemDataMillis(b.data));
  const baseCombustivel = garagemCalcularCustoMedioCombustivel();
  const rotulos = viagensCronologicas.map((viagem) => viagem.nome || `${viagem.origem || 'Rolê'} → ${viagem.destino || ''}`);
  const estimativas = viagensCronologicas.map((viagem) => garagemEstimarCustoViagem(viagem, baseCombustivel));
  const canvasComparativo = garagemElemento('garagem-trip-chart-comparison');
  const vazioComparativo = garagemElemento('garagem-trip-chart-comparison-empty');
  canvasComparativo.hidden = viagensCronologicas.length === 0;
  vazioComparativo.hidden = viagensCronologicas.length > 0;
  if (viagensCronologicas.length) garagemGraficoViagensComparativo = new Chart(canvasComparativo, {
    type: 'bar',
    data: {
      labels: rotulos,
      datasets: [
        { label: 'Distância', data: viagensCronologicas.map((viagem) => Number(viagem.distanciaKm)), yAxisID: 'yDistance', backgroundColor: 'rgba(52, 211, 153, .72)', borderColor: '#34d399', borderWidth: 1, borderRadius: 7 },
        { label: 'Custo estimado', data: estimativas.map((item) => item?.custo ?? null), yAxisID: 'yCost', backgroundColor: 'rgba(251, 191, 36, .72)', borderColor: '#fbbf24', borderWidth: 1, borderRadius: 7 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        legend: { position: 'top' },
        tooltip: {
          callbacks: {
            title: (items) => {
              const viagem = viagensCronologicas[items[0]?.dataIndex];
              return viagem ? `${viagem.nome || `${viagem.origem || 'Rolê'} → ${viagem.destino || ''}`} · ${garagemFormatarDataBR(viagem.data)}` : '';
            },
            label: (context) => {
              const viagem = viagensCronologicas[context.dataIndex];
              const estimativa = estimativas[context.dataIndex];
              const terrenos = garagemNormalizarTerrenos(viagem.terrenos).map((tag) => GARAGEM_TERRENOS[tag]).join(', ') || 'Não informado';
              return [
                `Distância: ${garagemFormatarKm(viagem.distanciaKm)}`,
                `Custo estimado: ${estimativa ? estimativa.custo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'Sem base de combustível'}`,
                `Terreno: ${terrenos}`
              ];
            }
          }
        }
      },
      scales: {
        x: { ticks: { autoSkip: true, maxTicksLimit: 8, maxRotation: 0 } },
        yDistance: { beginAtZero: true, position: 'left', title: { display: true, text: 'Distância (km)' } },
        yCost: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Custo (R$)' }, ticks: { callback: (valor) => `R$ ${Number(valor).toLocaleString('pt-BR')}` } }
      }
    }
  });

  const porMes = new Map();
  viagensCronologicas.forEach((viagem) => {
    const mes = String(viagem.data || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mes)) return;
    porMes.set(mes, (porMes.get(mes) || 0) + Number(viagem.distanciaKm));
  });
  const meses = [...porMes.keys()].sort();
  const canvasMensal = garagemElemento('garagem-trip-chart-monthly');
  const vazioMensal = garagemElemento('garagem-trip-chart-monthly-empty');
  canvasMensal.hidden = meses.length === 0;
  vazioMensal.hidden = meses.length > 0;
  if (meses.length) garagemGraficoViagensMensal = new Chart(canvasMensal, {
    type: 'bar',
    data: {
      labels: meses.map((mes) => new Date(`${mes}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' })),
      datasets: [{ label: 'Distância em viagens', data: meses.map((mes) => porMes.get(mes)), backgroundColor: 'rgba(96, 165, 250, .72)', borderColor: '#60a5fa', borderWidth: 1, borderRadius: 7 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (context) => `Distância: ${garagemFormatarKm(context.parsed.y)}` } }
      },
      scales: { y: { beginAtZero: true, title: { display: true, text: 'Distância (km)' } } }
    }
  });
}

function garagemRenderizarViagens() {
  const lista = garagemElemento('garagem-viagens-lista');
  garagemMaps.forEach((mapa) => mapa.remove());
  garagemMaps = [];
  garagemAtualizarEstatisticasViagens();
  garagemAtualizarPlanejadorViagem();
  garagemRenderizarGraficosViagens();
  const viagensOrdenadas = [...garagemViagens].sort((a, b) => garagemDataMillis(b.data) - garagemDataMillis(a.data));
  const viagens = garagemFiltroTerrenoViagens === 'todos'
    ? viagensOrdenadas
    : viagensOrdenadas.filter((viagem) => garagemNormalizarTerrenos(viagem.terrenos).includes(garagemFiltroTerrenoViagens));
  const baseCombustivel = garagemCalcularCustoMedioCombustivel();
  const totalPaginas = Math.max(1, Math.ceil(viagens.length / GARAGEM_POR_PAGINA));
  garagemPaginaViagens = Math.min(garagemPaginaViagens, totalPaginas);
  const pagina = viagens.slice((garagemPaginaViagens - 1) * GARAGEM_POR_PAGINA, garagemPaginaViagens * GARAGEM_POR_PAGINA);
  lista.innerHTML = pagina.length ? pagina.map((viagem, indice) => {
    const uid = `garagem-mapa-${garagemPaginaViagens}-${indice}`;
    const titulo = viagem.nome || (viagem.origem && viagem.destino ? `${viagem.origem} → ${viagem.destino}` : 'Viagem de moto');
    const distancia = Number(viagem.distanciaKm) || 0;
    const estimativa = garagemEstimarCustoViagem(viagem, baseCombustivel);
    const terrenos = garagemNormalizarTerrenos(viagem.terrenos);
    const geometriaExiste = Boolean(garagemLerGeometria(viagem.geometria) || garagemLerGeometria(viagem.volta?.geometria));
    const fotoUrl = garagemObterUrlImagemSegura(viagem.fotoUrl || '');
    const velocidadeMaxima = Number(viagem.velocidadeMaxima) || 0;
    const detalhesVelocidade = velocidadeMaxima > 0 ? ` · Máxima: ${velocidadeMaxima.toFixed(1).replace('.', ',')} km/h` : '';
    const avaliacao = Math.max(0, Math.min(5, Math.round(Number(viagem.avaliacao || 0))));
    const estrelas = avaliacao ? `<span class="garagem-trip-rating" aria-label="Avaliação: ${avaliacao} de 5 estrelas">${'★'.repeat(avaliacao)}${'☆'.repeat(5 - avaliacao)}</span>` : '';
    const foto = fotoUrl ? `<img class="garagem-trip-cover" src="${garagemEscapar(fotoUrl)}" alt="Foto de capa de ${garagemEscapar(titulo)}" loading="lazy" referrerpolicy="no-referrer">` : '';
    const mapa = geometriaExiste
      ? `<div class="garagem-trip-map" id="${uid}" aria-label="Mapa do trajeto"></div>`
      : `<div class="garagem-trip-map garagem-trip-map-empty">Mapa do trajeto não disponível</div>`;
    const badges = [
      `<span class="garagem-trip-badge garagem-trip-category">${garagemEscapar(garagemCategoriaViagem(viagem))}</span>`,
      ...(estimativa
        ? [
          `<span class="garagem-trip-badge garagem-trip-fuel">Combustível: ${estimativa.custo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>`,
          `<span class="garagem-trip-badge garagem-trip-liters">Consumo: ${estimativa.litros.toFixed(1).replace('.', ',')} L</span>`
        ]
        : ['<span class="garagem-trip-badge garagem-trip-fuel">Estimativa aguardando consumo válido</span>']),
      ...terrenos.map((tag) => `<span class="garagem-trip-badge garagem-trip-terrain">${garagemEscapar(GARAGEM_TERRENOS[tag])}</span>`)
    ].join('');
    const desempenho = `Duração: ${garagemFormatarDuracao(viagem.duracaoSegundos)} · Velocidade média: ${Number(viagem.velocidadeMedia || 0).toFixed(1).replace('.', ',')} km/h${detalhesVelocidade}`;
    return `<article class="garagem-trip-card">${foto}${mapa}<div class="garagem-trip-details"><div class="garagem-trip-title-row"><h3>${garagemEscapar(titulo)}</h3>${estrelas}</div><p>${garagemFormatarDataBR(viagem.data)} · ${garagemFormatarKm(distancia)}</p><p>${garagemEscapar(desempenho)}</p>${viagem.volta?.distanciaKm ? `<p>Volta: ${garagemFormatarKm(viagem.volta.distanciaKm)}</p>` : ''}<div class="garagem-trip-badges">${badges}</div>${viagem.anotacoes ? `<p class="garagem-trip-notes">${garagemEscapar(viagem.anotacoes)}</p>` : ''}<div class="garagem-trip-card-actions"><button type="button" class="btn-secundario btn-sm" data-garagem-trip-edit="${garagemEscapar(viagem.id)}">Editar</button><button type="button" class="btn-perigo btn-sm" data-garagem-trip-delete="${garagemEscapar(viagem.id)}">Excluir</button></div></div></article>`;
  }).join('') : `<p class="garagem-empty">${garagemFiltroTerrenoViagens === 'todos' ? 'Suas viagens salvas aparecerão aqui.' : 'Nenhuma viagem encontrada para este terreno.'}</p>`;
  garagemAnimarCardsGaragem(garagemElemento('garagem-viagens'));
  garagemElemento('garagem-trips-page').textContent = `Página ${garagemPaginaViagens} de ${totalPaginas}`;
  garagemElemento('garagem-trips-prev').disabled = garagemPaginaViagens <= 1;
  garagemElemento('garagem-trips-next').disabled = garagemPaginaViagens >= totalPaginas;
  if (typeof L === 'undefined') return;
  pagina.forEach((viagem, indice) => {
    const geometriaId = `garagem-mapa-${garagemPaginaViagens}-${indice}`;
    const mapaElement = garagemElemento(geometriaId);
    if (!mapaElement) return;
    const mapa = L.map(mapaElement, { scrollWheelZoom: false, zoomControl: false }).setView([-14.2, -51.9], 4);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(mapa);
    const geometrias = [garagemLerGeometria(viagem.geometria), garagemLerGeometria(viagem.volta?.geometria)].filter(Boolean);
    if (geometrias.length) {
      const camada = L.featureGroup(geometrias.map((geometria, indexRota) => L.geoJSON(geometria, { style: { color: indexRota ? '#b68b52' : '#8f4b43', weight: 4 } }).addTo(mapa))).addTo(mapa);
      mapa.fitBounds(camada.getBounds(), { padding: [12, 12] });
    }
    garagemMaps.push(mapa);
  });
}

function renderizarGaragem() {
  if (!usuarioAtual) return;
  garagemRenderizarDashboard();
  garagemRenderizarLogbook();
  garagemAtualizarEstatisticasViagens();
  garagemAtualizarPlanejadorViagem();
}

function garagemAgendarRenderizacao(viagensAlteradas = false) {
  garagemViagensPrecisamRenderizar = garagemViagensPrecisamRenderizar || viagensAlteradas;
  if (garagemRenderAgendado) return;
  garagemRenderAgendado = true;
  requestAnimationFrame(() => {
    garagemRenderAgendado = false;
    renderizarGaragem();
    if (garagemViagensPrecisamRenderizar || !garagemElemento('garagem-viagens').classList.contains('escondido')) {
      garagemRenderizarViagens();
    }
    garagemViagensPrecisamRenderizar = false;
  });
}

async function garagemSalvarConfig(alteracoes) {
  if (!usuarioAtual) throw new Error('Faça login para salvar dados da garagem.');
  const configRef = doc(db, GARAGEM_COLECOES.config, usuarioAtual.uid);
  const atualizadoEm = new Date().toISOString();
  const alteracoesSalvas = Object.prototype.hasOwnProperty.call(alteracoes, 'odometro')
    ? { ...alteracoes, odometroAtualizadoEm: atualizadoEm }
    : alteracoes;
  if (Object.prototype.hasOwnProperty.call(alteracoes, 'odometro')) {
    await runTransaction(db, async (transacao) => {
      const snapshot = await transacao.get(configRef);
      transacao.set(configRef, {
        ...(snapshot.exists() ? snapshot.data() : {}),
        ...alteracoesSalvas,
        userId: usuarioAtual.uid,
        atualizadoEm
      });
    });
  } else {
    await setDoc(configRef, { ...alteracoesSalvas, userId: usuarioAtual.uid, atualizadoEm }, { merge: true });
  }
  garagemConfig = { ...garagemConfig, ...alteracoesSalvas };
  garagemAgendarRenderizacao();
}

async function garagemSalvarViagemSincronizada(dados, id) {
  if (!usuarioAtual) throw new Error('Faça login para salvar viagens.');
  const dadosFirestore = garagemPrepararViagemFirestore(dados);
  const viagemRef = id ? doc(db, GARAGEM_COLECOES.viagens, id) : doc(collection(db, GARAGEM_COLECOES.viagens));
  const configRef = doc(db, GARAGEM_COLECOES.config, usuarioAtual.uid);
  let odometroAtualizado = Number(garagemConfig.odometro || 0);
  const atualizadoEm = new Date().toISOString();
  await runTransaction(db, async (transacao) => {
    const [viagemSnap, configSnap] = await Promise.all([transacao.get(viagemRef), transacao.get(configRef)]);
    const configAtual = configSnap.exists() ? configSnap.data() : {};
    const distanciaAnterior = viagemSnap.exists() ? Number(viagemSnap.data().distanciaKm || 0) : 0;
    odometroAtualizado = Math.max(0, Number(configAtual.odometro || 0) + Number(dados.distanciaKm || 0) - distanciaAnterior);
    transacao.set(viagemRef, { ...dadosFirestore, userId: usuarioAtual.uid, atualizadoEm });
    transacao.set(configRef, { ...configAtual, userId: usuarioAtual.uid, odometro: odometroAtualizado, odometroAtualizadoEm: atualizadoEm, ciclos: configAtual.ciclos || { oleo: 0, pastilha: 0, relacao: 0 }, atualizadoEm });
  });
  garagemConfig = { ...garagemConfig, odometro: odometroAtualizado, odometroAtualizadoEm: atualizadoEm, atualizadoEm };
  const viagemLocal = { ...dadosFirestore, id: viagemRef.id, userId: usuarioAtual.uid, atualizadoEm };
  garagemViagens = [...garagemViagens.filter((viagem) => viagem.id !== viagemRef.id), viagemLocal];
  garagemAgendarRenderizacao(true);
  return viagemRef.id;
}

async function garagemExcluirViagemSincronizada(id) {
  if (!usuarioAtual) throw new Error('Faça login para excluir viagens.');
  const viagemRef = doc(db, GARAGEM_COLECOES.viagens, id);
  const configRef = doc(db, GARAGEM_COLECOES.config, usuarioAtual.uid);
  await runTransaction(db, async (transacao) => {
    const [viagemSnap, configSnap] = await Promise.all([transacao.get(viagemRef), transacao.get(configRef)]);
    if (!viagemSnap.exists()) return;
    const configAtual = configSnap.exists() ? configSnap.data() : {};
    const odometro = Math.max(0, Number(configAtual.odometro || 0) - Number(viagemSnap.data().distanciaKm || 0));
    const atualizadoEm = new Date().toISOString();
    transacao.delete(viagemRef);
    transacao.set(configRef, { ...configAtual, userId: usuarioAtual.uid, odometro, odometroAtualizadoEm: atualizadoEm, ciclos: configAtual.ciclos || { oleo: 0, pastilha: 0, relacao: 0 }, atualizadoEm });
  });
}

async function garagemSalvarRegistro(dados, id) {
  if (!usuarioAtual) throw new Error('Faça login para salvar registros da garagem.');
  const referencia = id ? doc(db, GARAGEM_COLECOES.registros, id) : doc(collection(db, GARAGEM_COLECOES.registros));
  const configRef = doc(db, GARAGEM_COLECOES.config, usuarioAtual.uid);
  const km = Number(dados.km);
  if (!Number.isFinite(km) || km < 0) throw new Error('Informe um odômetro válido.');
  if (dados.tipo === 'combustivel') {
    const litros = Number(dados.litros);
    const valor = Number(dados.valor);
    if (!Number.isFinite(litros) || litros <= 0 || litros > GARAGEM_TANQUE_CAPACIDADE) {
      throw new Error(`Informe uma quantidade maior que 0 e de até ${GARAGEM_TANQUE_CAPACIDADE.toLocaleString('pt-BR')} L.`);
    }
    if (!Number.isFinite(valor) || valor < 0) throw new Error('Informe um valor total válido para o abastecimento.');
  }
  const agora = new Date().toISOString();
  const criadoEmRegistro = garagemRegistros.find((registro) => registro.id === id)?.criadoEm || agora;
  const registrosAnteriores = garagemRegistros.filter((registro) => registro.id !== id);
  const combustiveisAnteriores = garagemCombustiveisCalculados(registrosAnteriores);
  let dadosPersistidos = { ...dados };
  let registroReservaAnterior = null;
  let dadosReservaAnterior = null;

  if (dados.tipo === 'combustivel') {
    const combustiveisAteAbastecimento = combustiveisAnteriores
      .filter((registro) => garagemCompararRegistrosCronologicamente(registro, {
        ...dados,
        id: referencia.id,
        criadoEm: criadoEmRegistro
      }) < 0);
    const ultimoAnterior = [...combustiveisAteAbastecimento].reverse().find((registro) => registro.consumoValido);
    const saldoAntes = ultimoAnterior
      ? garagemCalcularSaldoTanque(combustiveisAteAbastecimento, km) || 0
      : 0;
    const litrosAbastecidos = Number(dados.litros);
    const tanqueCheio = dados.tanqueCheio !== false;
    const somaEstimativa = saldoAntes + litrosAbastecidos;
    const saldoDepois = tanqueCheio
      ? GARAGEM_TANQUE_CAPACIDADE
      : Math.min(GARAGEM_TANQUE_CAPACIDADE, somaEstimativa);
    dadosPersistidos = {
      ...dados,
      tanqueCheio,
      saldoTanqueAntesAbastecimento: saldoAntes,
      saldoTanqueAposAbastecimento: saldoDepois,
      toleranciaEstimativaExcedida: !tanqueCheio && somaEstimativa > GARAGEM_TANQUE_CAPACIDADE + GARAGEM_TANQUE_TOLERANCIA
    };

    const abastecimentoTemporario = { ...dadosPersistidos, id: referencia.id, criadoEm: criadoEmRegistro };
    const registrosTemporarios = [...registrosAnteriores, abastecimentoTemporario];
    const combustiveisNovos = garagemCombustiveisCalculados(registrosTemporarios);
    const abastecimentoCalculado = combustiveisNovos.find((registro) => registro.id === referencia.id);
    const consumoRecente = garagemConsumoRecente(combustiveisNovos);
    const autonomiaEstimativa = garagemCalcularAutonomiaEstimada(saldoDepois, consumoRecente);
    dadosPersistidos = {
      ...dadosPersistidos,
      distanciaDesdeAbastecimentoAnteriorKm: Number.isFinite(abastecimentoCalculado?.kmDesdeAnterior) && abastecimentoCalculado.kmDesdeAnterior > 0
        ? abastecimentoCalculado.kmDesdeAnterior
        : 0,
      consumoKmL: abastecimentoCalculado?.media || 0,
      precoPorLitro: abastecimentoCalculado?.precoPorLitro || 0,
      mediaRecenteKmL: consumoRecente,
      autonomiaEstimadaKm: autonomiaEstimativa.valor,
      autonomiaEstimativaLimitada: autonomiaEstimativa.limitada,
      autonomiaEstimativaInconsistente: autonomiaEstimativa.inconsistente
    };

    if (ultimoAnterior && saldoAntes <= GARAGEM_TANQUE_RESERVA && !ultimoAnterior.entradaReservaEm) {
      const saldoInicialAnterior = garagemCalcularSaldoTanque(combustiveisAteAbastecimento, Number(ultimoAnterior.km)) || 0;
      const consumoAnterior = garagemConsumoRecente(combustiveisAteAbastecimento);
      registroReservaAnterior = ultimoAnterior;
      dadosReservaAnterior = {
        entradaReservaEm: agora,
        entradaReservaKm: Math.min(km, Number(ultimoAnterior.km) + Math.max(0, saldoInicialAnterior - GARAGEM_TANQUE_RESERVA) * consumoAnterior),
        litrosAoEntrarNaReserva: GARAGEM_TANQUE_RESERVA
      };
    }
  }

  const payload = { ...dadosPersistidos, userId: usuarioAtual.uid, atualizadoEm: agora };
  const referenciaReserva = registroReservaAnterior
    ? doc(db, GARAGEM_COLECOES.registros, registroReservaAnterior.id)
    : null;
  const transacaoResultado = await runTransaction(db, async (transacao) => {
    const leituras = [
      transacao.get(referencia),
      transacao.get(configRef),
      referenciaReserva ? transacao.get(referenciaReserva) : Promise.resolve(null)
    ];
    const [registroSnap, configSnap, reservaSnap] = await Promise.all(leituras);
    const configAtual = configSnap.exists() ? configSnap.data() : {};
    const odometroAnterior = Number(configAtual.odometro || 0);
    const odometro = Math.max(odometroAnterior, km);
    const atualizarDataOdometro = km >= odometroAnterior;
    const dadosDaReserva = reservaSnap?.exists() && !reservaSnap.data().entradaReservaEm
      ? dadosReservaAnterior
      : null;
    let registrosAtualizados = registrosAnteriores.filter((registro) => registro.id !== referencia.id);
    if (dadosDaReserva) {
      registrosAtualizados = registrosAtualizados.map((registro) =>
        registro.id === registroReservaAnterior.id ? { ...registro, ...dadosDaReserva } : registro
      );
    }
    registrosAtualizados.push({
      ...payload,
      id: referencia.id,
      criadoEm: !id ? agora : registroSnap.exists() ? registroSnap.data().criadoEm || criadoEmRegistro : criadoEmRegistro
    });
    const estatisticasCombustivel = garagemCalcularEstatisticasCombustivel(registrosAtualizados);
    transacao.set(referencia, {
      ...payload,
      ...(!id ? { criadoEm: agora } : registroSnap.exists() ? { criadoEm: registroSnap.data().criadoEm || agora } : {})
    });
    if (dadosDaReserva) transacao.update(referenciaReserva, dadosDaReserva);
    transacao.set(configRef, {
      ...configAtual,
      userId: usuarioAtual.uid,
      odometro,
      ...(atualizarDataOdometro ? { odometroAtualizadoEm: agora } : {}),
      estatisticasCombustivel,
      ciclos: configAtual.ciclos || { oleo: 0, pastilha: 0, relacao: 0 },
      atualizadoEm: agora
    });
    return { odometro, atualizarDataOdometro, estatisticasCombustivel, dadosDaReserva };
  });
  garagemConfig = {
    ...garagemConfig,
    odometro: transacaoResultado.odometro,
    ...(transacaoResultado.atualizarDataOdometro ? { odometroAtualizadoEm: agora } : {}),
    estatisticasCombustivel: transacaoResultado.estatisticasCombustivel
  };
  if (transacaoResultado.dadosDaReserva) {
    garagemRegistros = garagemRegistros.map((registro) =>
      registro.id === registroReservaAnterior.id ? { ...registro, ...transacaoResultado.dadosDaReserva } : registro
    );
  }
  const indice = garagemRegistros.findIndex((registro) => registro.id === referencia.id);
  const registroAtualizado = {
    ...payload,
    id: referencia.id,
    criadoEm: indice < 0 ? agora : garagemRegistros[indice].criadoEm || agora
  };
  if (indice < 0) garagemRegistros = [...garagemRegistros, { ...registroAtualizado, criadoEm: agora }];
  else garagemRegistros = garagemRegistros.map((registro, index) => index === indice ? { ...registro, ...registroAtualizado } : registro);
  garagemAgendarRenderizacao();
  mostrarToast(id ? 'Registro atualizado.' : 'Registro salvo.');
}

async function garagemExcluirRegistro(id) {
  if (!usuarioAtual) throw new Error('Faça login para excluir registros da garagem.');
  const referencia = doc(db, GARAGEM_COLECOES.registros, id);
  const configRef = doc(db, GARAGEM_COLECOES.config, usuarioAtual.uid);
  const registrosAtualizados = garagemRegistros.filter((registro) => registro.id !== id);
  const estatisticasCombustivel = garagemCalcularEstatisticasCombustivel(registrosAtualizados);
  await runTransaction(db, async (transacao) => {
    const [registroSnapshot, configSnapshot] = await Promise.all([
      transacao.get(referencia),
      transacao.get(configRef)
    ]);
    if (!registroSnapshot.exists()) throw new Error('O registro já foi excluído.');
    const configAtual = configSnapshot.exists() ? configSnapshot.data() : {};
    transacao.delete(referencia);
    transacao.set(configRef, {
      ...configAtual,
      userId: usuarioAtual.uid,
      estatisticasCombustivel,
      atualizadoEm: new Date().toISOString()
    });
  });
  garagemRegistros = registrosAtualizados;
  garagemConfig = { ...garagemConfig, estatisticasCombustivel };
  garagemAgendarRenderizacao();
}

function garagemPararRastreamento() {
  if (garagemWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(garagemWatchId);
  garagemWatchId = null;
}

function garagemAtualizarStatusGPS(mensagem) {
  ['garagem-gps-status', 'garagem-trip-gps-detail'].forEach((id) => {
    const elemento = garagemElemento(id);
    if (elemento) elemento.textContent = mensagem;
  });
}

function garagemDistanciaEntre(a, b) {
  const rad = (graus) => graus * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const valor = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(valor), Math.sqrt(1 - valor));
}

async function garagemPersistirViagemAtiva() {
  if (!usuarioAtual || !garagemViagemAtiva) return;
  await setDoc(doc(db, GARAGEM_COLECOES.ativa, usuarioAtual.uid), { ...garagemViagemAtiva, userId: usuarioAtual.uid, atualizadoEm: new Date().toISOString() });
}

function garagemIniciarWatch() {
  if (!navigator.geolocation || garagemWatchId !== null || !garagemViagemAtiva || garagemViagemAtiva.status !== 'running') return;
  garagemAtualizarStatusGPS('Aguardando sinal GPS…');
  garagemWatchId = navigator.geolocation.watchPosition(async (posicao) => {
    if (!garagemViagemAtiva || garagemViagemAtiva.status !== 'running') return;
    const ponto = { lat: posicao.coords.latitude, lon: posicao.coords.longitude, timestamp: posicao.timestamp, velocidade: Math.max(0, Number(posicao.coords.speed || 0) * 3.6) };
    const segmento = garagemViagemAtiva.segmentos[garagemViagemAtiva.segmentos.length - 1];
    const anterior = segmento.pontos[segmento.pontos.length - 1];
    if (anterior) {
      const delta = garagemDistanciaEntre(anterior, ponto);
      if (delta < 0.003 || delta > 5) return;
      segmento.distanciaKm += delta;
    }
    segmento.pontos.push(ponto);
    if (segmento.pontos.length > 3000) segmento.pontos = segmento.pontos.filter((_, indice) => indice % 2 === 0);
    segmento.velocidadeMaxima = Math.max(segmento.velocidadeMaxima || 0, ponto.velocidade);
    garagemViagemAtiva.velocidadeMaxima = Math.max(garagemViagemAtiva.velocidadeMaxima || 0, ponto.velocidade);
    garagemAtualizarStatusGPS(`GPS ativo · ${segmento.pontos.length} pontos registrados`);
    try { await garagemPersistirViagemAtiva(); }
    catch (erro) { console.error('Falha ao salvar ponto GPS da viagem:', erro); mostrarToast('Não foi possível salvar o ponto GPS.', 'erro'); }
  }, (erro) => {
    garagemAtualizarStatusGPS(`GPS indisponível: ${erro.message}`);
    mostrarToast(`Falha no GPS: ${erro.message}`, 'erro');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

function garagemRenderizarBannerAtivo() {
  const banner = garagemElemento('garagem-trip-banner');
  const viagem = garagemViagemAtiva;
  document.body.classList.toggle('garagem-trip-running', Boolean(viagem));
  banner.classList.toggle('escondido', !viagem);
  if (!viagem) {
    garagemPararRastreamento();
    if (garagemTimerInterval) clearInterval(garagemTimerInterval);
    garagemTimerInterval = null;
    return;
  }
  garagemElemento('garagem-trip-status').textContent = viagem.status === 'paused' ? 'Pausada / parada' : viagem.status === 'finishing' ? 'Finalizando viagem' : 'Rastreando ao vivo';
  garagemElemento('garagem-trip-pause').textContent = viagem.status === 'paused' ? 'Retomar viagem' : 'Pausar / Parada';
  if (viagem.status === 'running') {
    if (garagemWatchId === null) garagemIniciarWatch();
  } else {
    garagemPararRastreamento();
  }
  if (garagemTimerInterval && viagem.status !== 'running') {
    clearInterval(garagemTimerInterval);
    garagemTimerInterval = null;
  }
  const atualizar = () => {
    const total = Math.floor(garagemTempoAtivo(garagemViagemAtiva) / 1000);
    garagemElemento('garagem-trip-timer').textContent = `${String(Math.floor(total / 3600)).padStart(2, '0')}:${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };
  atualizar();
  if (viagem.status === 'running' && !garagemTimerInterval) garagemTimerInterval = setInterval(atualizar, 1000);
}

async function garagemPausarRetomar() {
  if (!garagemViagemAtiva) return;
  const viagem = { ...garagemViagemAtiva };
  if (viagem.status === 'running') {
    viagem.elapsedMs = garagemTempoAtivo(viagem);
    viagem.resumedAt = null;
    viagem.status = 'paused';
    const atual = viagem.segmentos[viagem.segmentos.length - 1];
    if (atual && !atual.finalizadoEm) atual.finalizadoEm = Date.now();
    garagemPararRastreamento();
  } else {
    viagem.resumedAt = Date.now();
    viagem.status = 'running';
    const tipo = viagem.aguardandoVolta ? 'volta' : viagem.segmentos[viagem.segmentos.length - 1]?.tipo || 'ida';
    viagem.aguardandoVolta = false;
    viagem.segmentos.push({ tipo, iniciadoEm: Date.now(), distanciaKm: 0, velocidadeMaxima: 0, pontos: [] });
  }
  garagemViagemAtiva = viagem;
  await garagemPersistirViagemAtiva();
  garagemRenderizarBannerAtivo();
}

async function garagemRegistrarVolta() {
  if (!garagemViagemAtiva) return;
  const viagem = { ...garagemViagemAtiva };
  const segmento = viagem.segmentos[viagem.segmentos.length - 1];
  if (segmento && !segmento.finalizadoEm) segmento.finalizadoEm = Date.now();
  viagem.elapsedMs = garagemTempoAtivo(viagem);
  viagem.resumedAt = Date.now();
  viagem.status = 'running';
  viagem.aguardandoVolta = false;
  viagem.segmentos.push({ tipo: 'volta', iniciadoEm: Date.now(), distanciaKm: 0, velocidadeMaxima: 0, pontos: [] });
  garagemViagemAtiva = viagem;
  await garagemPersistirViagemAtiva();
  garagemRenderizarBannerAtivo();
  mostrarToast('Trajeto de volta iniciado.');
}

async function garagemFinalizarViagem() {
  if (!usuarioAtual || !garagemViagemAtiva) return;
  garagemPararRastreamento();
  const ativa = { ...garagemViagemAtiva };
  ativa.elapsedMs = garagemTempoAtivo(ativa);
  ativa.status = 'finished';
  ativa.segmentos.forEach((segmento) => { if (!segmento.finalizadoEm) segmento.finalizadoEm = Date.now(); });
  const segmentosIda = ativa.segmentos.filter((segmento) => segmento.tipo !== 'volta');
  const segmentosVolta = ativa.segmentos.filter((segmento) => segmento.tipo === 'volta');
  const combinar = (segmentos) => {
    const pontos = segmentos.flatMap((segmento) => segmento.pontos || []);
    const coords = pontos.map((ponto) => [ponto.lon, ponto.lat]);
    return {
      distanciaKm: segmentos.reduce((total, segmento) => total + Number(segmento.distanciaKm || 0), 0),
      velocidadeMaxima: segmentos.reduce((max, segmento) => Math.max(max, Number(segmento.velocidadeMaxima || 0)), 0),
      pontos,
      geometria: coords.length > 1 ? { type: 'LineString', coordinates: coords } : null,
      duracaoSegundos: Math.max(0, segmentos.reduce((total, segmento) => total + ((segmento.finalizadoEm || Date.now()) - (segmento.iniciadoEm || Date.now())), 0) / 1000)
    };
  };
  const ida = combinar(segmentosIda);
  const volta = combinar(segmentosVolta);
  const distancia = ida.distanciaKm + volta.distanciaKm;
  const velocidade = Math.max(ida.velocidadeMaxima, volta.velocidadeMaxima);
  const data = garagemDataHoje();
  const registro = {
    userId: usuarioAtual.uid, nome: ativa.nome || 'Viagem de moto', origem: ativa.nome || 'Rastreamento GPS', destino: 'Trajeto registrado por GPS',
    data: ativa.startedAt ? ativa.startedAt.slice(0, 10) : data, distanciaKm: distancia, duracaoSegundos: Math.floor(ativa.elapsedMs / 1000),
    velocidadeMaxima: velocidade, velocidadeMedia: ativa.elapsedMs > 0 ? distancia / (ativa.elapsedMs / 3600000) : 0,
    geometria: garagemSerializarGeometria(ida.geometria), pontosGPS: ida.pontos,
    categoria: ativa.categoria || null,
    terrenos: garagemNormalizarTerrenos(ativa.terrenos),
    fotoUrl: ativa.fotoUrl || null,
    avaliacao: ativa.avaliacao || null,
    anotacoes: ativa.anotacoes || null,
    volta: volta.distanciaKm ? (() => {
      const { pontos, ...dadosVolta } = volta;
      return { ...dadosVolta, geometria: garagemSerializarGeometria(volta.geometria), pontosGPS: pontos };
    })() : null,
    criadoEm: new Date().toISOString()
  };
  try {
    const referenciaAtiva = doc(db, GARAGEM_COLECOES.ativa, usuarioAtual.uid);
    const registroId = ativa.registroId || doc(collection(db, GARAGEM_COLECOES.viagens)).id;
    garagemViagemAtiva = { ...ativa, registroId, status: 'finishing' };
    await garagemPersistirViagemAtiva();
    await garagemSalvarViagemSincronizada(registro, registroId);
    await deleteDoc(referenciaAtiva);
    garagemViagemAtiva = null;
    garagemRenderizarBannerAtivo();
    mostrarToast('Viagem finalizada e odômetro atualizado.');
  } catch (erro) {
    console.error('Falha ao finalizar viagem:', erro);
    mostrarToast('Não foi possível finalizar a viagem. O registro ativo foi preservado.', 'erro');
  }
}

async function calcularRotaAutomatica(enderecos) {
  const coords = [];
  try {
    for (let indice = 0; indice < enderecos.length; indice += 1) {
      const endereco = enderecos[indice];
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(endereco)}&limit=1`, {
        headers: { 'User-Agent': 'MusicBoxGarageApp/1.0', 'Accept-Language': 'pt-BR' }
      });
      if (!res.ok) throw new Error(`Falha na busca de endereço (${res.status}).`);
      const data = await res.json();
      if (data && data[0]) coords.push(`${data[0].lon},${data[0].lat}`);
      else throw new Error(`Endereço não encontrado: ${endereco}`);
      if (indice < enderecos.length - 1) await new Promise((resolve) => setTimeout(resolve, 1100));
    }
    if (coords.length < 2) throw new Error('Não foi possível localizar os endereços informados.');
    const routeRes = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords.join(';')}?overview=full&geometries=geojson`, {
      headers: { 'User-Agent': 'MusicBoxGarageApp/1.0' }
    });
    if (!routeRes.ok) throw new Error(`Falha no serviço de rotas (${routeRes.status}).`);
    const routeData = await routeRes.json();
    if (routeData.routes && routeData.routes[0]) {
      return { distanciaKm: Number((routeData.routes[0].distance / 1000).toFixed(1)), duracaoSegundos: routeData.routes[0].duration, geometria: routeData.routes[0].geometry };
    }
    throw new Error('Não foi encontrada uma rota entre os endereços.');
  } catch (erro) {
    console.error('Falha ao consultar Nominatim/OSRM:', erro);
    throw new Error('Endereço não encontrado. Verifique se digitou cidade/estado corretos ou informe a distância manualmente.');
  }
}

async function garagemSalvarRotaManual(evento) {
  evento.preventDefault();
  const formulario = evento.currentTarget;
  const botao = formulario.querySelector('button[type="submit"]');
  botao.disabled = true;
  botao.setAttribute('aria-busy', 'true');
  botao.innerHTML = '<span class="garagem-spinner" aria-hidden="true"></span> Calculando rota e salvando...';
  try {
    const origem = garagemElemento('garagem-manual-origem').value.trim();
    const destino = garagemElemento('garagem-manual-destino').value.trim();
    const paradas = garagemElemento('garagem-manual-paradas').value.split('\n').map((item) => item.trim()).filter(Boolean);
    const incluirVolta = garagemElemento('garagem-manual-volta').checked;
    const terrenos = [...formulario.querySelectorAll('input[name="garagem-manual-terreno"]:checked')].map((campo) => campo.value);
    const categoria = garagemElemento('garagem-manual-categoria').value;
    const fotoUrl = garagemValidarUrlImagem(garagemElemento('garagem-manual-foto').value);
    const avaliacao = Number(garagemElemento('garagem-manual-avaliacao').value) || null;
    const anotacoes = garagemElemento('garagem-manual-anotacoes').value.trim();
    let ida;
    let volta = null;
    if (garagemManualViagemPlanejada) {
      const planejamento = garagemManualViagemPlanejada;
      ida = { distanciaKm: planejamento.distanciaIda, duracaoSegundos: 0, geometria: null };
      if (planejamento.incluiVolta) {
        volta = { distanciaKm: planejamento.distanciaIda, duracaoSegundos: 0, geometria: null };
      }
    } else if (garagemManualRotaFallback) {
      const distanciaTotal = Number(garagemElemento('garagem-manual-distancia-total').value);
      if (!Number.isFinite(distanciaTotal) || distanciaTotal <= 0) throw new Error('Informe uma distância total válida em quilômetros.');
      ida = { distanciaKm: distanciaTotal, duracaoSegundos: 0, geometria: null };
    } else {
      try {
        ida = await calcularRotaAutomatica([origem, ...paradas, destino]);
        if (incluirVolta) {
          const paradasVolta = garagemElemento('garagem-manual-volta-diferente').checked
            ? garagemElemento('garagem-manual-paradas-volta').value.split('\n').map((item) => item.trim()).filter(Boolean)
            : [...paradas].reverse();
          volta = await calcularRotaAutomatica([destino, ...paradasVolta, origem]);
        }
      } catch (erroRota) {
        garagemManualRotaFallback = true;
        garagemElemento('garagem-manual-fallback').classList.remove('escondido');
        garagemElemento('garagem-manual-distancia-total').required = true;
        botao.textContent = 'Salvar distância manual';
        mostrarToast(erroRota.message, 'erro');
        return;
      }
    }
    const distanciaKm = ida.distanciaKm + Number(volta?.distanciaKm || 0);
    const duracaoSegundos = ida.duracaoSegundos + Number(volta?.duracaoSegundos || 0);
    const dados = {
      userId: usuarioAtual.uid, nome: `${origem} → ${destino}`, origem, destino, paradas, data: garagemElemento('garagem-manual-data').value || garagemDataHoje(),
      distanciaKm, duracaoSegundos, velocidadeMaxima: 0, velocidadeMedia: duracaoSegundos > 0 ? distanciaKm / (duracaoSegundos / 3600) : 0,
      geometria: garagemSerializarGeometria(ida.geometria),
      volta: volta ? { ...volta, geometria: garagemSerializarGeometria(volta.geometria), paradas: garagemElemento('garagem-manual-paradas-volta').value.split('\n').map((item) => item.trim()).filter(Boolean) } : null,
      incluiVolta: garagemManualViagemPlanejada ? garagemManualViagemPlanejada.incluiVolta : incluirVolta,
      ...(garagemManualViagemPlanejada ? {
        litrosEstimados: garagemManualViagemPlanejada.litrosEstimados,
        custoCombustivelEstimado: garagemManualViagemPlanejada.custoCombustivelEstimado,
        consumoKmLReferencia: garagemManualViagemPlanejada.consumoKmLReferencia,
        precoMedioLitroReferencia: garagemManualViagemPlanejada.precoMedioLitroReferencia,
        abastecimentosPrevistos: garagemManualViagemPlanejada.abastecimentosPrevistos
      } : {}),
      categoria: categoria || null,
      terrenos: garagemNormalizarTerrenos(terrenos),
      fotoUrl: fotoUrl || null,
      avaliacao,
      anotacoes: anotacoes || null,
      criadoEm: new Date().toISOString()
    };
    await garagemSalvarViagemSincronizada(dados);
    formulario.reset();
    garagemElemento('garagem-manual-data').value = garagemDataHoje();
    garagemElemento('garagem-manual-volta-campos').classList.add('escondido');
    garagemElemento('garagem-manual-fallback').classList.add('escondido');
    garagemElemento('garagem-manual-distancia-total').required = false;
    garagemManualRotaFallback = false;
    garagemManualViagemPlanejada = null;
    garagemElemento('garagem-manual-planejamento-resumo').hidden = true;
    garagemElemento('garagem-manual-modal').close();
    mostrarToast('Viagem registrada com sucesso!');
  } catch (erro) {
    console.error('Falha no cálculo da rota manual:', erro);
    mostrarToast(erro.message || 'Não foi possível calcular a rota.', 'erro');
  } finally {
    botao.disabled = false;
    botao.removeAttribute('aria-busy');
    botao.textContent = garagemManualViagemPlanejada
      ? 'Confirmar viagem planejada'
      : garagemManualRotaFallback ? 'Salvar distância manual' : 'Calcular rota e salvar';
  }
}

function garagemIniciarInscricoes(uid) {
  garagemUnsubs.forEach((unsubscribe) => unsubscribe());
  garagemUnsubs = [];
  const configRef = doc(db, GARAGEM_COLECOES.config, uid);
  garagemUnsubs.push(onSnapshot(configRef, (snapshot) => {
    if (!snapshot.exists()) {
      setDoc(configRef, { userId: uid, odometro: 0, ciclos: { oleo: 0, pastilha: 0, relacao: 0 } }).catch((erro) => {
        console.error('Falha ao inicializar configurações da garagem:', erro);
        mostrarToast('Não foi possível inicializar a garagem.', 'erro');
      });
      return;
    }
    const dados = snapshot.data();
    const monitores = Array.isArray(dados.monitores)
      ? dados.monitores
      : GARAGEM_MONITORES_PADRAO;
    garagemConfig = { ...dados, odometro: Number(dados.odometro || 0), ciclos: dados.ciclos || {}, monitores };
    if (!Array.isArray(dados.monitores)) {
      setDoc(configRef, { monitores, userId: uid }, { merge: true }).catch((erro) => {
        console.error('Falha ao migrar monitores da garagem:', erro);
        mostrarToast('Não foi possível carregar os monitores personalizados.', 'erro');
      });
    }
    garagemAgendarRenderizacao();
  }, (erro) => { console.error('Falha ao sincronizar configurações da garagem:', erro); mostrarToast('Erro ao carregar o odômetro.', 'erro'); }));
  garagemUnsubs.push(onSnapshot(query(collection(db, GARAGEM_COLECOES.registros), where('userId', '==', uid)), (snapshot) => {
    garagemRegistros = snapshot.docs.map((registro) => ({ id: registro.id, ...registro.data() }));
    garagemAgendarRenderizacao();
  }, (erro) => { console.error('Falha ao sincronizar logbook:', erro); mostrarToast('Erro ao carregar o logbook.', 'erro'); }));
  garagemUnsubs.push(onSnapshot(query(collection(db, GARAGEM_COLECOES.viagens), where('userId', '==', uid)), (snapshot) => {
    garagemViagens = snapshot.docs.map((registro) => ({ id: registro.id, ...registro.data() }));
    garagemAgendarRenderizacao(true);
  }, (erro) => { console.error('Falha ao sincronizar viagens da garagem:', erro); mostrarToast('Erro ao carregar viagens.', 'erro'); }));
  garagemUnsubs.push(onSnapshot(doc(db, GARAGEM_COLECOES.ativa, uid), (snapshot) => {
    garagemViagemAtiva = snapshot.exists() ? snapshot.data() : null;
    garagemRenderizarBannerAtivo();
  }, (erro) => { console.error('Falha ao sincronizar viagem ativa:', erro); mostrarToast('Erro ao sincronizar viagem em andamento.', 'erro'); }));
}

function garagemLimparEdicao(formulario, campos, cancelId, tituloId, tituloPadrao) {
  formulario.reset();
  formulario.querySelector('[type="hidden"]').value = '';
  garagemElemento(cancelId).classList.add('escondido');
  garagemElemento(tituloId).textContent = tituloPadrao;
  campos.forEach((id) => { if (garagemElemento(id).type === 'date') garagemElemento(id).value = garagemDataHoje(); });
  if (formulario.id === 'garagem-combustivel-form') garagemAtualizarPreviewCombustivel();
  if (formulario.id === 'garagem-preventiva-form') garagemAtualizarCamposPreventiva();
  const modal = formulario.closest('dialog');
  if (modal?.open) modal.close();
}

function garagemAtualizarCamposPreventiva() {
  const calibragem = garagemElemento('garagem-preventiva-tipo').value === 'calibragem';
  garagemElemento('garagem-preventiva-pneus').classList.toggle('escondido', !calibragem);
}

function garagemAbrirModal(id) {
  const modal = garagemElemento(id);
  if (!modal.open) modal.showModal();
  modal.querySelector('input:not([type="hidden"]), select, textarea')?.focus({ preventScroll: true });
}

function garagemPrepararNovoFormulario(id) {
  if (id === 'garagem-gps-modal') {
    garagemElemento('garagem-live-form').reset();
    garagemRenderizarChecklistPreViagem();
    garagemAtualizarStatusGPS('Aguardando sinal GPS…');
    return;
  }
  if (id === 'garagem-manual-modal') {
    garagemElemento('garagem-manual-form').reset();
    garagemElemento('garagem-manual-origem').value = GARAGEM_ORIGEM_PADRAO;
    garagemElemento('garagem-manual-data').value = garagemDataHoje();
    garagemElemento('garagem-manual-submit').textContent = 'Calcular rota e salvar';
    garagemElemento('garagem-manual-volta-campos').classList.add('escondido');
    garagemElemento('garagem-manual-fallback').classList.add('escondido');
    garagemElemento('garagem-manual-planejamento-resumo').hidden = true;
    garagemElemento('garagem-manual-distancia-total').required = false;
    garagemManualRotaFallback = false;
    garagemManualViagemPlanejada = null;
    garagemRenderizarChecklistPreViagem();
    return;
  }
  const definicoes = {
    'garagem-abastecimento-modal': {
      form: 'garagem-combustivel-form',
      titulo: 'garagem-combustivel-titulo',
      tituloPadrao: 'Registrar abastecimento',
      cancelar: 'garagem-combustivel-cancelar'
    },
    'garagem-manutencao-modal': {
      form: 'garagem-manutencao-form',
      titulo: 'garagem-manutencao-titulo',
      tituloPadrao: 'Registrar manutenção',
      cancelar: 'garagem-manutencao-cancelar'
    },
    'garagem-monitor-modal': {
      form: 'garagem-monitor-form',
      titulo: 'garagem-monitor-form-titulo',
      tituloPadrao: 'Adicionar peça para monitorar',
      cancelar: 'garagem-monitor-cancelar'
    },
    'garagem-preventiva-modal': {
      form: 'garagem-preventiva-form',
      titulo: 'garagem-preventiva-titulo',
      tituloPadrao: 'Manutenções simples / preventivas',
      cancelar: 'garagem-preventiva-cancelar'
    }
  };
  const definicao = definicoes[id];
  const formulario = garagemElemento(definicao.form);
  formulario.reset();
  formulario.querySelectorAll('input[type="hidden"]').forEach((campo) => { campo.value = ''; });
  garagemElemento(definicao.titulo).textContent = definicao.tituloPadrao;
  garagemElemento(definicao.cancelar).classList.add('escondido');
  formulario.querySelectorAll('input[type="date"]').forEach((campo) => { campo.value = garagemDataHoje(); });
  if (formulario.id === 'garagem-combustivel-form') {
    garagemElemento('garagem-combustivel-km').value = garagemConfig.odometro;
    garagemAtualizarPreviewCombustivel();
  }
  if (formulario.id === 'garagem-manutencao-form') {
    garagemElemento('garagem-manutencao-km').value = garagemConfig.odometro;
  }
  if (formulario.id === 'garagem-preventiva-form') {
    garagemElemento('garagem-preventiva-km').value = garagemConfig.odometro;
    garagemAtualizarCamposPreventiva();
  }
}

garagemElemento('garagem-odo-input').addEventListener('input', (evento) => {
  const valor = evento.currentTarget.value.trim();
  const odometro = valor ? Number(valor) : garagemConfig.odometro;
  if (Number.isFinite(odometro) && odometro >= 0) {
    garagemAtualizarPainelCombustivel(odometro, garagemCombustiveisCalculados(), false);
    garagemAtualizarPlanejadorViagem(odometro);
  }
});

garagemElemento('garagem-odo-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const valor = Number(garagemElemento('garagem-odo-input').value);
  if (!Number.isFinite(valor) || valor < 0) return mostrarToast('Informe um odômetro válido.', 'erro');
  try { await garagemSalvarConfig({ odometro: valor }); mostrarToast('Odômetro atualizado.'); }
  catch (erro) { console.error('Falha ao salvar odômetro:', erro); mostrarToast('Não foi possível salvar o odômetro.', 'erro'); }
});

garagemElemento('garagem-combustivel-data').value = garagemDataHoje();
garagemElemento('garagem-manutencao-data').value = garagemDataHoje();
garagemElemento('garagem-preventiva-data').value = garagemDataHoje();
garagemElemento('garagem-manual-data').value = garagemDataHoje();
['garagem-combustivel-km', 'garagem-combustivel-litros', 'garagem-combustivel-valor'].forEach((id) => garagemElemento(id).addEventListener('input', garagemAtualizarPreviewCombustivel));
garagemElemento('garagem-combustivel-tanque-cheio').addEventListener('change', garagemAtualizarPreviewCombustivel);
garagemElemento('garagem-preventiva-tipo').addEventListener('change', garagemAtualizarCamposPreventiva);
garagemElemento('garagem-combustivel-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const form = evento.currentTarget;
  const id = garagemElemento('garagem-combustivel-id').value;
  const dados = { tipo: 'combustivel', km: Number(garagemElemento('garagem-combustivel-km').value), litros: Number(garagemElemento('garagem-combustivel-litros').value), valor: Number(garagemElemento('garagem-combustivel-valor').value), data: garagemElemento('garagem-combustivel-data').value, tanqueCheio: garagemElemento('garagem-combustivel-tanque-cheio').checked };
  try {
    await garagemSalvarRegistro(dados, id);
    garagemLimparEdicao(form, ['garagem-combustivel-data'], 'garagem-combustivel-cancelar', 'garagem-combustivel-titulo', 'Registrar abastecimento');
  } catch (erro) { console.error('Falha ao salvar abastecimento:', erro); mostrarToast(erro.message || 'Não foi possível salvar o abastecimento.', 'erro'); }
});
garagemElemento('garagem-manutencao-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const form = evento.currentTarget;
  const id = garagemElemento('garagem-manutencao-id').value;
  const monitorId = garagemElemento('garagem-manutencao-monitor-id').value;
  const dados = { tipo: 'manutencao', nome: garagemElemento('garagem-manutencao-tipo').value.trim(), km: Number(garagemElemento('garagem-manutencao-km').value), valor: Number(garagemElemento('garagem-manutencao-valor').value), data: garagemElemento('garagem-manutencao-data').value, monitorId: monitorId || null };
  try {
    await garagemSalvarRegistro(dados, id);
    garagemLimparEdicao(form, ['garagem-manutencao-data'], 'garagem-manutencao-cancelar', 'garagem-manutencao-titulo', 'Registrar manutenção');
  } catch (erro) { console.error('Falha ao salvar manutenção:', erro); mostrarToast('Não foi possível salvar a manutenção.', 'erro'); }
});
garagemElemento('garagem-preventiva-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const form = evento.currentTarget;
  const id = garagemElemento('garagem-preventiva-id').value;
  const categoria = garagemElemento('garagem-preventiva-tipo').value;
  const nomes = {
    calibragem: 'Calibragem de pneu',
    oleo_corrente: 'Óleo de corrente',
    aperto_corrente: 'Aperto de corrente'
  };
  const valorOpcional = (campoId) => {
    const valor = garagemElemento(campoId).value.trim();
    return valor ? Number(valor) : null;
  };
  const dados = {
    tipo: 'preventiva',
    categoria,
    nome: nomes[categoria],
    km: Number(garagemElemento('garagem-preventiva-km').value),
    data: garagemElemento('garagem-preventiva-data').value,
    pressaoDianteira: categoria === 'calibragem' ? valorOpcional('garagem-preventiva-pressao-dianteira') : null,
    pressaoTraseira: categoria === 'calibragem' ? valorOpcional('garagem-preventiva-pressao-traseira') : null
  };
  try {
    await garagemSalvarRegistro(dados, id);
    garagemLimparEdicao(form, ['garagem-preventiva-data'], 'garagem-preventiva-cancelar', 'garagem-preventiva-titulo', 'Manutenções simples / preventivas');
  } catch (erro) {
    console.error('Falha ao salvar checagem preventiva:', erro);
    mostrarToast('Não foi possível salvar a checagem preventiva.', 'erro');
  }
});
garagemElemento('garagem-combustivel-cancelar').addEventListener('click', () => garagemLimparEdicao(garagemElemento('garagem-combustivel-form'), ['garagem-combustivel-data'], 'garagem-combustivel-cancelar', 'garagem-combustivel-titulo', 'Registrar abastecimento'));
garagemElemento('garagem-manutencao-cancelar').addEventListener('click', () => garagemLimparEdicao(garagemElemento('garagem-manutencao-form'), ['garagem-manutencao-data'], 'garagem-manutencao-cancelar', 'garagem-manutencao-titulo', 'Registrar manutenção'));
garagemElemento('garagem-preventiva-cancelar').addEventListener('click', () => garagemLimparEdicao(garagemElemento('garagem-preventiva-form'), ['garagem-preventiva-data'], 'garagem-preventiva-cancelar', 'garagem-preventiva-titulo', 'Manutenções simples / preventivas'));
document.querySelectorAll('[data-garagem-modal-open]').forEach((botao) => botao.addEventListener('click', () => {
  const modalId = botao.dataset.garagemModalOpen;
  if (modalId === 'garagem-gps-modal' && garagemViagemAtiva) {
    mostrarToast('Já existe uma viagem em andamento.', 'erro');
    return;
  }
  garagemPrepararNovoFormulario(modalId);
  garagemAbrirModal(modalId);
}));
document.querySelectorAll('.garagem-modal').forEach((modal) => {
  modal.querySelectorAll('[data-garagem-modal-close]').forEach((botao) => botao.addEventListener('click', () => modal.close()));
  modal.addEventListener('click', (evento) => { if (evento.target === modal) modal.close(); });
});
garagemElemento('garagem-monitores-lista').addEventListener('click', async (evento) => {
  const botao = evento.target.closest('[data-garagem-troca]');
  const editar = evento.target.closest('[data-garagem-monitor-editar]');
  const excluir = evento.target.closest('[data-garagem-monitor-excluir]');
  if (botao) {
    const monitor = garagemConfig.monitores.find((item) => item.id === botao.dataset.garagemTroca);
    if (!monitor) return;
    garagemPrepararNovoFormulario('garagem-manutencao-modal');
    garagemElemento('garagem-manutencao-tipo').value = monitor.nome;
    garagemElemento('garagem-manutencao-monitor-id').value = monitor.id;
    garagemElemento('garagem-manutencao-km').value = garagemConfig.odometro;
    garagemAbrirModal('garagem-manutencao-modal');
    return;
  }
  if (editar) {
    const monitor = garagemConfig.monitores.find((item) => item.id === editar.dataset.garagemMonitorEditar);
    if (!monitor) return;
    garagemElemento('garagem-monitor-id').value = monitor.id;
    garagemElemento('garagem-monitor-nome').value = monitor.nome;
    garagemElemento('garagem-monitor-intervalo').value = monitor.intervalo;
    garagemElemento('garagem-monitor-form-titulo').textContent = 'Editar monitor';
    garagemElemento('garagem-monitor-cancelar').classList.remove('escondido');
    garagemAbrirModal('garagem-monitor-modal');
    return;
  }
  if (excluir && confirm('Excluir este monitor? Os registros antigos de manutenção serão mantidos.')) {
    const monitores = garagemConfig.monitores.filter((item) => item.id !== excluir.dataset.garagemMonitorExcluir);
    try {
      await garagemSalvarConfig({ monitores });
      mostrarToast('Monitor excluído.');
    } catch (erro) {
      console.error('Falha ao excluir monitor:', erro);
      mostrarToast('Não foi possível excluir o monitor.', 'erro');
    }
  }
});
garagemElemento('garagem-monitor-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const id = garagemElemento('garagem-monitor-id').value || `monitor-${Date.now()}`;
  const nome = garagemElemento('garagem-monitor-nome').value.trim();
  const intervalo = Number(garagemElemento('garagem-monitor-intervalo').value);
  if (!nome || !Number.isFinite(intervalo) || intervalo <= 0) return mostrarToast('Informe o nome da peça e um limite válido em quilômetros.', 'erro');
  const atual = garagemConfig.monitores.filter((monitor) => monitor.id !== id);
  try {
    await garagemSalvarConfig({ monitores: [...atual, { id, nome, intervalo }] });
    evento.currentTarget.reset();
    garagemElemento('garagem-monitor-id').value = '';
    garagemElemento('garagem-monitor-form-titulo').textContent = 'Adicionar peça para monitorar';
    garagemElemento('garagem-monitor-cancelar').classList.add('escondido');
    garagemElemento('garagem-monitor-modal').close();
    mostrarToast('Monitor salvo.');
  } catch (erro) {
    console.error('Falha ao salvar monitor:', erro);
    mostrarToast('Não foi possível salvar o monitor.', 'erro');
  }
});
garagemElemento('garagem-monitor-cancelar').addEventListener('click', () => {
  garagemElemento('garagem-monitor-form').reset();
  garagemElemento('garagem-monitor-id').value = '';
  garagemElemento('garagem-monitor-form-titulo').textContent = 'Adicionar peça para monitorar';
  garagemElemento('garagem-monitor-cancelar').classList.add('escondido');
  garagemElemento('garagem-monitor-modal').close();
});
garagemElemento('garagem-logbook-lista').addEventListener('click', async (evento) => {
  const editar = evento.target.closest('[data-garagem-editar]');
  const editarPreventiva = evento.target.closest('[data-garagem-editar-preventiva]');
  const excluir = evento.target.closest('[data-garagem-excluir]');
  if (editarPreventiva) {
    const registro = garagemRegistros.find((item) => item.id === editarPreventiva.dataset.garagemEditarPreventiva);
    if (!registro) return;
    garagemElemento('garagem-preventiva-id').value = registro.id;
    garagemElemento('garagem-preventiva-tipo').value = registro.categoria;
    garagemElemento('garagem-preventiva-km').value = registro.km;
    garagemElemento('garagem-preventiva-data').value = registro.data;
    garagemElemento('garagem-preventiva-pressao-dianteira').value = registro.pressaoDianteira ?? '';
    garagemElemento('garagem-preventiva-pressao-traseira').value = registro.pressaoTraseira ?? '';
    garagemElemento('garagem-preventiva-titulo').textContent = 'Editar checagem preventiva';
    garagemElemento('garagem-preventiva-cancelar').classList.remove('escondido');
    garagemAtualizarCamposPreventiva();
    garagemAbrirModal('garagem-preventiva-modal');
    return;
  }
  if (editar) {
    const registro = garagemRegistros.find((item) => item.id === editar.dataset.garagemEditar);
    if (!registro) return;
    if (registro.tipo === 'combustivel') {
      garagemElemento('garagem-combustivel-id').value = registro.id;
      garagemElemento('garagem-combustivel-km').value = registro.km;
      garagemElemento('garagem-combustivel-litros').value = registro.litros;
      garagemElemento('garagem-combustivel-valor').value = registro.valor;
      garagemElemento('garagem-combustivel-data').value = registro.data;
      garagemElemento('garagem-combustivel-tanque-cheio').checked = registro.tanqueCheio !== false;
      garagemElemento('garagem-combustivel-titulo').textContent = 'Editar abastecimento';
      garagemElemento('garagem-combustivel-cancelar').classList.remove('escondido');
      garagemAtualizarPreviewCombustivel();
      garagemAbrirModal('garagem-abastecimento-modal');
    } else {
      garagemElemento('garagem-manutencao-id').value = registro.id;
      garagemElemento('garagem-manutencao-tipo').value = registro.nome;
      garagemElemento('garagem-manutencao-km').value = registro.km;
      garagemElemento('garagem-manutencao-valor').value = registro.valor;
      garagemElemento('garagem-manutencao-data').value = registro.data;
      garagemElemento('garagem-manutencao-monitor-id').value = registro.monitorId || '';
      garagemElemento('garagem-manutencao-titulo').textContent = 'Editar manutenção';
      garagemElemento('garagem-manutencao-cancelar').classList.remove('escondido');
      garagemAbrirModal('garagem-manutencao-modal');
    }
  }
  if (excluir && confirm('Excluir este registro do logbook?')) {
    try { await garagemExcluirRegistro(excluir.dataset.garagemExcluir); mostrarToast('Registro excluído.'); }
    catch (erro) { console.error('Falha ao excluir registro da garagem:', erro); mostrarToast('Não foi possível excluir o registro.', 'erro'); }
  }
});
garagemElemento('garagem-logbook-prev').addEventListener('click', () => { garagemPaginaLogbook--; garagemRenderizarLogbook(); });
garagemElemento('garagem-logbook-next').addEventListener('click', () => { garagemPaginaLogbook++; garagemRenderizarLogbook(); });
document.querySelectorAll('[data-garagem-logbook-filter]').forEach((botao) => botao.addEventListener('click', () => {
  garagemFiltroLogbook = botao.dataset.garagemLogbookFilter;
  garagemOrdenacaoLogbook = 'recentes';
  garagemPaginaLogbook = 1;
  document.querySelectorAll('[data-garagem-logbook-filter]').forEach((filtro) => {
    const ativo = filtro === botao;
    filtro.classList.toggle('active', ativo);
    filtro.setAttribute('aria-selected', String(ativo));
  });
  garagemRenderizarLogbook();
}));
garagemElemento('garagem-logbook-ordenacao').addEventListener('click', (evento) => {
  const botao = evento.target.closest('[data-garagem-logbook-sort]');
  if (!botao) return;
  garagemOrdenacaoLogbook = botao.dataset.garagemLogbookSort;
  garagemPaginaLogbook = 1;
  garagemRenderizarLogbook();
});
['garagem-filtro-mes', 'garagem-filtro-ano'].forEach((id) => garagemElemento(id).addEventListener('change', renderizarGaragem));
garagemElemento('garagem-trips-prev').addEventListener('click', () => { garagemPaginaViagens--; garagemRenderizarViagens(); });
garagemElemento('garagem-trips-next').addEventListener('click', () => { garagemPaginaViagens++; garagemRenderizarViagens(); });
document.querySelectorAll('[data-garagem-terreno-filter]').forEach((botao) => botao.addEventListener('click', () => {
  garagemFiltroTerrenoViagens = botao.dataset.garagemTerrenoFilter;
  garagemPaginaViagens = 1;
  document.querySelectorAll('[data-garagem-terreno-filter]').forEach((filtro) => {
    const ativo = filtro === botao;
    filtro.classList.toggle('active', ativo);
    filtro.setAttribute('aria-pressed', String(ativo));
  });
  garagemRenderizarViagens();
}));
garagemElemento('garagem-trip-distance-input').addEventListener('input', () => garagemAtualizarPlanejadorViagem());
garagemElemento('garagem-trip-roundtrip').addEventListener('change', () => garagemAtualizarPlanejadorViagem());
garagemElemento('garagem-trip-route-calculate').addEventListener('click', garagemCalcularRotaPlanejada);
garagemElemento('garagem-trip-add-planned').addEventListener('click', garagemAdicionarViagemPlanejada);
if (!garagemElemento('garagem-trip-origin').value.trim()) garagemElemento('garagem-trip-origin').value = GARAGEM_ORIGEM_PADRAO;
['garagem-trip-origin', 'garagem-trip-destination'].forEach((id) => garagemElemento(id).addEventListener('input', () => {
  garagemElemento('garagem-trip-route-status').textContent = '';
  garagemAtualizarPlanejadorViagem();
}));
['garagem-manual-origem', 'garagem-manual-destino', 'garagem-manual-paradas', 'garagem-manual-paradas-volta'].forEach((id) => garagemElemento(id).addEventListener('input', garagemLimparAtalhoViagemPlanejada));
garagemElemento('garagem-manual-volta-diferente').addEventListener('change', garagemLimparAtalhoViagemPlanejada);

function garagemAbrirEdicaoViagem(viagem) {
  const formulario = garagemElemento('garagem-trip-edit-form');
  formulario.reset();
  garagemElemento('garagem-trip-edit-id').value = viagem.id;
  garagemElemento('garagem-trip-edit-name').value = viagem.nome || `${viagem.origem || 'Rolê'} → ${viagem.destino || ''}`;
  garagemElemento('garagem-trip-edit-date').value = /^\d{4}-\d{2}-\d{2}$/.test(String(viagem.data || '')) ? viagem.data : garagemDataHoje();
  garagemElemento('garagem-trip-edit-distance').value = Number(viagem.distanciaKm || 0);
  garagemElemento('garagem-trip-edit-return-wrap').classList.toggle('escondido', !viagem.volta);
  garagemElemento('garagem-trip-edit-return').value = Number(viagem.volta?.distanciaKm || 0);
  garagemElemento('garagem-trip-edit-category').value = ['Bate e Volta', 'Estrada', 'Serra'].includes(viagem.categoria) ? viagem.categoria : '';
  garagemElemento('garagem-trip-edit-photo').value = garagemObterUrlImagemSegura(viagem.fotoUrl);
  garagemElemento('garagem-trip-edit-rating').value = Number(viagem.avaliacao || '') || '';
  garagemElemento('garagem-trip-edit-notes').value = viagem.anotacoes || '';
  const terrenos = garagemNormalizarTerrenos(viagem.terrenos);
  formulario.querySelectorAll('input[name="garagem-edit-terreno"]').forEach((campo) => {
    campo.checked = terrenos.includes(campo.value);
  });
  garagemAbrirModal('garagem-trip-edit-modal');
}

garagemElemento('garagem-viagens-lista').addEventListener('click', async (evento) => {
  const editar = evento.target.closest('[data-garagem-trip-edit]');
  const excluir = evento.target.closest('[data-garagem-trip-delete]');
  if (editar) {
    const viagem = garagemViagens.find((item) => item.id === editar.dataset.garagemTripEdit);
    if (!viagem) return;
    garagemAbrirEdicaoViagem(viagem);
  }
  if (excluir && confirm('Excluir esta viagem? O odômetro também será ajustado.')) {
    const viagem = garagemViagens.find((item) => item.id === excluir.dataset.garagemTripDelete);
    if (!viagem) return;
    try {
      await garagemExcluirViagemSincronizada(viagem.id);
      mostrarToast('Viagem excluída e odômetro ajustado.');
    } catch (erro) { console.error('Falha ao excluir viagem:', erro); mostrarToast('Não foi possível excluir a viagem.', 'erro'); }
  }
});
garagemElemento('garagem-trip-edit-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const formulario = evento.currentTarget;
  const viagem = garagemViagens.find((item) => item.id === garagemElemento('garagem-trip-edit-id').value);
  if (!viagem) return mostrarToast('Esta viagem não está mais disponível para edição.', 'erro');
  const distanciaKm = Number(garagemElemento('garagem-trip-edit-distance').value);
  const distanciaVolta = viagem.volta ? Number(garagemElemento('garagem-trip-edit-return').value) : null;
  if (!Number.isFinite(distanciaKm) || distanciaKm <= 0) return mostrarToast('Informe uma distância válida.', 'erro');
  if (viagem.volta && (!Number.isFinite(distanciaVolta) || distanciaVolta < 0 || distanciaVolta > distanciaKm)) {
    return mostrarToast('A distância da volta precisa ser válida e não pode superar o total.', 'erro');
  }
  try {
    const volta = viagem.volta ? { ...viagem.volta, distanciaKm: distanciaVolta } : viagem.volta;
    const terrenos = [...formulario.querySelectorAll('input[name="garagem-edit-terreno"]:checked')].map((campo) => campo.value);
    const fotoUrl = garagemValidarUrlImagem(garagemElemento('garagem-trip-edit-photo').value);
    const duracaoSegundos = Number(viagem.duracaoSegundos || 0);
    const dados = {
      ...viagem,
      nome: garagemElemento('garagem-trip-edit-name').value.trim(),
      data: garagemElemento('garagem-trip-edit-date').value,
      distanciaKm,
      velocidadeMedia: duracaoSegundos > 0 ? distanciaKm / (duracaoSegundos / 3600) : Number(viagem.velocidadeMedia || 0),
      volta,
      categoria: garagemElemento('garagem-trip-edit-category').value || null,
      terrenos: garagemNormalizarTerrenos(terrenos),
      fotoUrl: fotoUrl || null,
      avaliacao: Number(garagemElemento('garagem-trip-edit-rating').value) || null,
      anotacoes: garagemElemento('garagem-trip-edit-notes').value.trim() || null
    };
    await garagemSalvarViagemSincronizada(dados, viagem.id);
    garagemElemento('garagem-trip-edit-modal').close();
    mostrarToast('Viagem atualizada.');
  } catch (erro) {
    console.error('Falha ao editar viagem:', erro);
    mostrarToast(erro.message || 'Não foi possível editar a viagem.', 'erro');
  }
});
garagemElemento('garagem-manual-volta').addEventListener('change', (evento) => {
  const incluirVolta = evento.target.checked;
  garagemLimparAtalhoViagemPlanejada();
  garagemElemento('garagem-manual-volta-campos').classList.toggle('escondido', !incluirVolta);
});
garagemElemento('garagem-manual-form').addEventListener('submit', garagemSalvarRotaManual);
garagemElemento('garagem-live-form').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if (!navigator.geolocation) return mostrarToast('Este navegador não oferece geolocalização.', 'erro');
  if (!usuarioAtual || garagemViagemAtiva) return mostrarToast('Já existe uma viagem em andamento.', 'erro');
  let fotoUrl;
  try { fotoUrl = garagemValidarUrlImagem(garagemElemento('garagem-live-foto').value); }
  catch (erro) { return mostrarToast(erro.message, 'erro'); }
  const instante = Date.now();
  garagemViagemAtiva = {
    userId: usuarioAtual.uid, status: 'running', nome: garagemElemento('garagem-live-origem').value.trim() || 'Viagem de moto',
    categoria: garagemElemento('garagem-live-categoria').value || null,
    terrenos: garagemNormalizarTerrenos([...evento.currentTarget.querySelectorAll('input[name="garagem-live-terreno"]:checked')].map((campo) => campo.value)),
    fotoUrl: fotoUrl || null,
    avaliacao: Number(garagemElemento('garagem-live-avaliacao').value) || null,
    anotacoes: garagemElemento('garagem-live-anotacoes').value.trim() || null,
    startedAt: new Date(instante).toISOString(), resumedAt: instante, elapsedMs: 0, velocidadeMaxima: 0, aguardandoVolta: false,
    segmentos: [{ tipo: 'ida', iniciadoEm: instante, distanciaKm: 0, velocidadeMaxima: 0, pontos: [] }]
  };
  try {
    await garagemPersistirViagemAtiva();
    garagemRenderizarBannerAtivo();
    garagemElemento('garagem-gps-modal').close();
    evento.currentTarget.reset();
    mostrarToast('Rastreamento iniciado. Mantenha esta tela aberta para registrar o GPS.');
  } catch (erro) {
    garagemViagemAtiva = null;
    console.error('Falha ao iniciar viagem:', erro);
    mostrarToast('Não foi possível iniciar o rastreamento.', 'erro');
  }
});
garagemElemento('garagem-trip-pause').addEventListener('click', () => garagemPausarRetomar().catch((erro) => { console.error('Falha ao pausar/retomar viagem:', erro); mostrarToast('Não foi possível atualizar o estado da viagem.', 'erro'); }));
garagemElemento('garagem-trip-return').addEventListener('click', () => garagemRegistrarVolta().catch((erro) => { console.error('Falha ao iniciar a volta:', erro); mostrarToast('Não foi possível registrar a volta.', 'erro'); }));
garagemElemento('garagem-trip-finish').addEventListener('click', () => {
  if (confirm('Finalizar a viagem e atualizar o odômetro?')) garagemFinalizarViagem();
});
document.querySelectorAll('[data-garagem-tab]').forEach((tab) => tab.addEventListener('click', () => {
  document.querySelectorAll('[data-garagem-tab]').forEach((item) => {
    const ativo = item === tab;
    item.classList.toggle('active', ativo);
    item.setAttribute('aria-selected', String(ativo));
  });
  document.querySelectorAll('.garagem-panel').forEach((panel) => panel.classList.toggle('escondido', panel.id !== tab.dataset.garagemTab));
  if (tab.dataset.garagemTab === 'garagem-viagens') garagemRenderizarViagens();
}));

onAuthStateChanged(auth, (user) => {
  if (!user) {
    garagemUnsubs.forEach((unsubscribe) => unsubscribe());
    garagemUnsubs = [];
    garagemPararRastreamento();
    garagemConfig = { odometro: 0, ciclos: { oleo: 0, pastilha: 0, relacao: 0 } };
    garagemRegistros = [];
    garagemViagens = [];
    garagemViagemAtiva = null;
    garagemRenderizarBannerAtivo();
    return;
  }
  garagemIniciarInscricoes(user.uid);
});