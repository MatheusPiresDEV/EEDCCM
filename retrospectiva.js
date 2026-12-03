const STORAGE_PREFIX = 'musicbox:retrospectivas:v1:';
const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

let uidAtivo = null;
let tokenInicializacao = 0;
let interfaceRetrospectiva = null;
let armazenamentoAtual = null;
let carregarDadosAtual = null;
let dadosRetrospectivaAtual = null;
let relatarErroAtual = (erro) => console.error('Erro na retrospectiva:', erro);

function escapar(valor = '') {
  return String(valor).replace(/[&<>'"]/g, (caractere) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[caractere]);
}

function dataValida(valor) {
  if (!valor) return null;
  const data = typeof valor.toDate === 'function'
    ? valor.toDate()
    : typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)
      ? new Date(`${valor}T12:00:00`)
      : new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data;
}

function dataChave(data) {
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}

function dataEvento(item, campos) {
  for (const campo of campos) {
    const data = dataValida(item[campo]);
    if (data) return data;
  }
  return null;
}

function numeroValido(valor) {
  if (valor === null || valor === undefined || valor === '') return NaN;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : NaN;
}

function normalizarChave(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function dentroDoPeriodo(data, inicio, fim) {
  return Boolean(data && data >= inicio && data < fim);
}

function normalizarCitacao(valor) {
  return normalizarChave(valor).replace(/[^a-z0-9]+/g, ' ').trim();
}

function obterListaTop5(dados, tipo) {
  return (dados.listasTop5 || []).find((lista) => {
    const titulo = normalizarCitacao(lista.titulo);
    if (tipo === 'bandas') return titulo.includes('bandas muda toda hora');
    return titulo === 'albuns' || titulo.includes('musicas a mais volatil') || titulo.includes('albuns favoritos');
  }) || null;
}

function textoContem(texto, termo) {
  const normalizado = normalizarCitacao(texto);
  const procurado = normalizarCitacao(termo);
  return Boolean(procurado && ` ${normalizado} `.includes(` ${procurado} `));
}

function obterRegistrosMusicaisAtuais(dados) {
  const registros = new Map();
  const inserir = (item, tipo) => {
    const nome = String(item.nome || item.album || item.nomeAlbum || '').trim();
    const banda = String(item.banda || item.nomeBanda || '').trim();
    const nota = numeroValido(item.media ?? item.notaAtual ?? item.nota);
    const chave = `${normalizarChave(banda)}::${normalizarChave(nome)}`;
    if (!nome || !banda || !Number.isFinite(nota) || nota < 0 || !chave) return;
    const data = dataEvento(item, tipo === 'reaudicao'
      ? ['dataReouvido', 'atualizadoEm', 'criadoEm']
      : ['atualizadoEm', 'criadoEm', 'data']);
    const existente = registros.get(chave);
    const prioridade = tipo === 'reaudicao' ? 2 : 1;
    if (!existente || prioridade > existente.prioridade ||
      (prioridade === existente.prioridade && data && (!existente.data || data > existente.data))) {
      registros.set(chave, {
        nome,
        banda,
        nota,
        tipo,
        prioridade,
        data,
        faixas: [
          item.favorita,
          ...(Array.isArray(item.faixas) ? item.faixas.map((faixa) => typeof faixa === 'string' ? faixa : faixa?.nome) : [])
        ].map((faixa) => String(faixa || '').trim()).filter(Boolean)
      });
    }
  };
  (dados.albuns || [])
    .filter((item) => !item.isReaudicao && !item.integradoAlbumPrincipal)
    .forEach((item) => inserir(item, 'album'));
  (dados.reaudicoes || []).forEach((item) => inserir(item, 'reaudicao'));
  return [...registros.values()];
}

function resolverBandaDaLista(item, bandas) {
  const banda = [...bandas].sort((a, b) => normalizarCitacao(b).length - normalizarCitacao(a).length)
    .find((nome) => textoContem(item, nome));
  return banda || String(item || '').trim();
}

function obterPodiosMusicais(dados, relatorio) {
  const inicio = dataValida(relatorio.periodStart);
  const ultimoDia = dataValida(relatorio.periodEnd);
  const fim = inicio && ultimoDia
    ? new Date(ultimoDia.getFullYear(), ultimoDia.getMonth(), ultimoDia.getDate() + 1)
    : null;
  const registrosAtuais = obterRegistrosMusicaisAtuais(dados);
  const mediaAtualPorBanda = new Map();
  registrosAtuais.forEach((item) => {
    const chave = normalizarChave(item.banda);
    const registro = mediaAtualPorBanda.get(chave) || { name: item.banda, total: 0, count: 0 };
    registro.total += item.nota;
    registro.count += 1;
    mediaAtualPorBanda.set(chave, registro);
  });
  const bandasConhecidas = [...mediaAtualPorBanda.values()].map((item) => item.name);
  const listaBandas = obterListaTop5(dados, 'bandas');
  const bandasFavoritas = [];
  (Array.isArray(listaBandas?.itens) ? listaBandas.itens : []).forEach((item) => {
    const nome = resolverBandaDaLista(item, bandasConhecidas);
    const chave = normalizarChave(nome);
    if (!nome || bandasFavoritas.some((banda) => normalizarChave(banda.name) === chave)) return;
    const media = mediaAtualPorBanda.get(chave);
    bandasFavoritas.push({
      name: nome,
      rating: media ? media.total / media.count : NaN,
      count: media?.count || 0
    });
  });

  const notasBandasPeriodo = new Map();
  (dados.albuns || [])
    .filter((item) => !item.isReaudicao && !item.integradoAlbumPrincipal)
    .filter((item) => inicio && fim && dentroDoPeriodo(dataEvento(item, ['criadoEm', 'data']), inicio, fim))
    .forEach((item) => {
      const nota = numeroValido(item.media);
      const banda = String(item.banda || '').trim();
      const chave = normalizarChave(banda);
      if (!banda || !Number.isFinite(nota) || nota < 0) return;
      const registro = notasBandasPeriodo.get(chave) || { name: banda, total: 0, count: 0 };
      registro.total += nota;
      registro.count += 1;
      notasBandasPeriodo.set(chave, registro);
    });
  const bandasMatematicas = [...notasBandasPeriodo.values()]
    .map((item) => ({ name: item.name, rating: item.total / item.count, count: item.count }))
    .sort((a, b) => b.rating - a.rating || b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, 5);

  const albunsFavoritos = [];
  const adicionarAlbumFavorito = (banda, nome) => {
    const chave = `${normalizarChave(banda)}::${normalizarChave(nome)}`;
    if (!nome || albunsFavoritos.some((album) => album.key === chave)) return;
    const atual = registrosAtuais.find((album) => `${normalizarChave(album.banda)}::${normalizarChave(album.nome)}` === chave);
    albunsFavoritos.push({
      key: chave,
      name: String(nome).trim(),
      band: String(banda || atual?.banda || '').trim(),
      rating: atual?.nota ?? NaN
    });
  };
  const listaAlbuns = obterListaTop5(dados, 'albuns');
  (Array.isArray(listaAlbuns?.itens) ? listaAlbuns.itens : []).forEach((item) => {
    registrosAtuais.forEach((album) => {
      if (textoContem(item, album.nome) || album.faixas.some((faixa) => textoContem(item, faixa))) {
        adicionarAlbumFavorito(album.banda, album.nome);
      }
    });
  });
  (dados.favoritosBandas || []).forEach((registro) => {
    const banda = String(registro.banda || '').trim();
    (Array.isArray(registro.favoritos) ? registro.favoritos : []).forEach((favorito) => {
      adicionarAlbumFavorito(banda, favorito.nome || favorito.album);
    });
  });

  const notasAlbunsPeriodo = new Map();
  const avaliacoesPeriodo = [
    ...(dados.albuns || []).map((item) => ({
      name: item.nome || 'Álbum sem nome',
      band: item.banda || '',
      rating: numeroValido(item.media),
      date: dataEvento(item, ['criadoEm', 'data'])
    })),
    ...(dados.reaudicoes || []).map((item) => ({
      name: item.album || item.nomeAlbum || item.nome || 'Álbum sem nome',
      band: item.banda || item.nomeBanda || '',
      rating: numeroValido(item.notaAtual ?? item.nota ?? item.media),
      date: dataEvento(item, ['dataReouvido', 'atualizadoEm', 'criadoEm'])
    }))
  ].filter((item) => inicio && fim && dentroDoPeriodo(item.date, inicio, fim) && Number.isFinite(item.rating) && item.rating >= 0);
  avaliacoesPeriodo.forEach((item) => {
    const chave = `${normalizarChave(item.band)}::${normalizarChave(item.name)}`;
    const atual = notasAlbunsPeriodo.get(chave);
    if (!atual || item.rating > atual.rating) notasAlbunsPeriodo.set(chave, item);
  });
  const albunsMatematicos = [...notasAlbunsPeriodo.values()]
    .sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, 5)
    .map((item) => ({ ...item, band: item.band }));
  return { bandasFavoritas, bandasMatematicas, albunsFavoritos: albunsFavoritos.slice(0, 5), albunsMatematicos };
}

function mediaDoPodio(itens) {
  const notas = itens.map((item) => item.rating).filter(Number.isFinite);
  return notas.length ? notas.reduce((total, nota) => total + nota, 0) / notas.length : null;
}

function formatarDiferencaPodios(esquerda, direita) {
  const mediaEsquerda = mediaDoPodio(esquerda);
  const mediaDireita = mediaDoPodio(direita);
  if (mediaEsquerda === null || mediaDireita === null) return 'Diferença das médias: sem dados suficientes';
  const diferenca = mediaEsquerda - mediaDireita;
  return `Médias: ${formatarNumero(mediaEsquerda, 2)} vs ${formatarNumero(mediaDireita, 2)} · Diferença: ${diferenca > 0 ? '+' : ''}${formatarNumero(diferenca, 2)} pts`;
}

function gerarDueloPodios(titulo, rotuloEsquerda, esquerda, rotuloDireita, direita, tipo) {
  const linhas = (itens, comparacao, lado) => Array.from({ length: 5 }, (_, indice) => {
    const item = itens[indice];
    const par = comparacao[indice];
    const diferenca = item && par && Number.isFinite(item.rating) && Number.isFinite(par.rating)
      ? item.rating - par.rating
      : null;
    const nota = item && Number.isFinite(item.rating) ? `${formatarNumero(item.rating, 2)}/10` : 'Sem nota';
    const detalhes = tipo === 'bandas' && item?.count ? `${nota} · ${item.count} álbum(ns)` : nota;
    const diferencaTexto = diferenca === null ? '—' : `${diferenca > 0 ? '+' : ''}${formatarNumero(diferenca, 2)} pts`;
    return `<li><span>${indice + 1}º</span><div><strong>${escapar(item?.name || 'Sem item')}</strong><small>${escapar(detalhes)}</small></div><b class="${diferenca === null ? '' : diferenca >= 0 ? 'is-positive' : 'is-negative'}">${lado === 'favorito' ? escapar(diferencaTexto) : ''}</b></li>`;
  }).join('');
  return `<section class="retrospectiva-duelo">
    <header><h3>${escapar(titulo)}</h3><p>${escapar(formatarDiferencaPodios(esquerda, direita))}</p></header>
    <div class="retrospectiva-duelo-colunas">
      <div><h4>${escapar(rotuloEsquerda)}</h4><ol>${linhas(esquerda, direita, 'favorito')}</ol></div>
      <div><h4>${escapar(rotuloDireita)}</h4><ol>${linhas(direita, esquerda, 'matematico')}</ol></div>
    </div>
  </section>`;
}

function obterFimInclusivo(data) {
  return new Date(data.getFullYear(), data.getMonth(), data.getDate() + 1);
}

function subtrairUmAno(data) {
  const ano = data.getFullYear() - 1;
  const mes = data.getMonth();
  const dia = Math.min(data.getDate(), new Date(ano, mes + 1, 0).getDate());
  return new Date(ano, mes, dia);
}

function formatarTempoDeUso(inicio, fim) {
  const dataInicio = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate(), 12);
  const dataFim = new Date(fim.getFullYear(), fim.getMonth(), fim.getDate(), 12);
  if (dataFim < dataInicio) return null;
  const adicionarMeses = (data, quantidade) => {
    const resultado = new Date(data);
    const dia = resultado.getDate();
    resultado.setDate(1);
    resultado.setMonth(resultado.getMonth() + quantidade);
    resultado.setDate(Math.min(dia, new Date(resultado.getFullYear(), resultado.getMonth() + 1, 0).getDate()));
    return resultado;
  };
  let anos = dataFim.getFullYear() - dataInicio.getFullYear();
  if (adicionarMeses(dataInicio, anos * 12) > dataFim) anos -= 1;
  let cursor = adicionarMeses(dataInicio, anos * 12);
  let meses = (dataFim.getFullYear() - cursor.getFullYear()) * 12 + dataFim.getMonth() - cursor.getMonth();
  if (adicionarMeses(cursor, meses) > dataFim) meses -= 1;
  cursor = adicionarMeses(cursor, meses);
  const dias = Math.floor((Date.UTC(dataFim.getFullYear(), dataFim.getMonth(), dataFim.getDate())
    - Date.UTC(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())) / 86400000);
  const partes = [];
  if (anos) partes.push(`${anos} ${anos === 1 ? 'ano' : 'anos'}`);
  if (meses) partes.push(`${meses} ${meses === 1 ? 'mês' : 'meses'}`);
  if (dias || !partes.length) partes.push(`${dias} ${dias === 1 ? 'dia' : 'dias'}`);
  return partes.join(' e ');
}

function obterDuracaoSegundos(item) {
  const segundos = numeroValido(item.duracaoSegundos);
  if (Number.isFinite(segundos) && segundos > 0) return segundos;
  const partes = String(item.duracao || '').trim().split(':').map(Number);
  if (partes.length === 2 && partes.every(Number.isFinite)) return partes[0] * 60 + partes[1];
  if (partes.length === 3 && partes.every(Number.isFinite)) return partes[0] * 3600 + partes[1] * 60 + partes[2];
  return 0;
}

function obterEstadoInicial(uid, relatarErro) {
  try {
    const salvo = localStorage.getItem(`${STORAGE_PREFIX}${uid}`);
    if (salvo) {
      const estado = JSON.parse(salvo);
      return {
        history: Array.isArray(estado.history)
          ? estado.history.filter((item) => item?.id && item?.metrics && item?.periodEnd && item?.title && item?.periodLabel)
          : [],
        seenDays: Array.isArray(estado.seenDays) ? estado.seenDays : []
      };
    }
  } catch (erro) {
    relatarErro(erro);
  }
  return { history: [], seenDays: [] };
}

function persistirEstado() {
  if (!armazenamentoAtual) return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${uidAtivo}`, JSON.stringify(armazenamentoAtual));
  } catch (erro) {
    relatarErroAtual(erro);
  }
}

function obterDataMaisAntiga(dados) {
  const registros = [
    ...(dados.albuns || []).map((item) => dataEvento(item, ['criadoEm', 'data'])),
    ...(dados.reaudicoes || []).map((item) => dataEvento(item, ['dataReouvido', 'atualizadoEm', 'criadoEm'])),
    ...(dados.viagens || []).map((item) => dataEvento(item, ['data', 'criadoEm'])),
    ...(dados.registrosGaragem || []).map((item) => dataEvento(item, ['data', 'criadoEm'])),
    ...(dados.obras || []).map((item) => dataEvento(item, ['dataInicio', 'criadoEm', 'atualizadoEm'])),
    ...(dados.listasTop5 || []).flatMap((lista) => [
      dataEvento(lista, ['criadoEm', 'createdAt']),
      ...(Array.isArray(lista.historicoTop5) ? lista.historicoTop5 : [])
        .map((item) => dataEvento(item, ['alteradoEm', 'criadoEm']))
    ])
  ].filter(Boolean);
  return registros.length
    ? new Date(registros.reduce((menor, data) => Math.min(menor, data.getTime()), Infinity))
    : null;
}

function resumirPeriodo(dados, inicio, fim) {
  const avaliacoes = [
    ...(dados.albuns || []).map((item) => ({
      name: item.nome || 'Álbum sem nome',
      band: item.banda || '',
      rating: numeroValido(item.media),
      previousRating: NaN,
      duration: obterDuracaoSegundos(item),
      date: dataEvento(item, ['criadoEm', 'data'])
    })),
    ...(dados.reaudicoes || []).map((item) => ({
      name: item.album || item.nomeAlbum || item.nome || 'Álbum sem nome',
      band: item.banda || item.nomeBanda || '',
      rating: numeroValido(item.notaAtual ?? item.nota ?? item.media),
      previousRating: numeroValido(item.notaAntiga ?? item.notaOriginal ?? item.mediaAntiga),
      duration: obterDuracaoSegundos(item),
      date: dataEvento(item, ['dataReouvido', 'atualizadoEm', 'criadoEm'])
    }))
  ].filter((item) => dentroDoPeriodo(item.date, inicio, fim) && Number.isFinite(item.rating));
  const bandas = new Set(avaliacoes.map((item) => String(item.band || '').trim()).filter(Boolean));
  const notasAlbuns = avaliacoes.map((item) => item.rating).filter((nota) => nota >= 0);
  const albumNotaMaxima = [...avaliacoes].sort((a, b) => b.rating - a.rating)[0] || null;
  const mediaGeral = notasAlbuns.length
    ? notasAlbuns.reduce((total, nota) => total + nota, 0) / notasAlbuns.length
    : null;
  const mediaPorBanda = new Map();
  avaliacoes.forEach((item) => {
    const chave = normalizarChave(item.band);
    if (!chave) return;
    const registro = mediaPorBanda.get(chave) || { total: 0, quantidade: 0 };
    registro.total += item.rating;
    registro.quantidade += 1;
    mediaPorBanda.set(chave, registro);
  });
  const albumMaisDiscrepante = avaliacoes.map((item) => {
    const comparacoes = [];
    if (mediaGeral !== null) comparacoes.push({ diferenca: item.rating - mediaGeral, referencia: 'média geral' });
    const mediaBanda = mediaPorBanda.get(normalizarChave(item.band));
    if (mediaBanda?.quantidade > 1) {
      comparacoes.push({ diferenca: item.rating - mediaBanda.total / mediaBanda.quantidade, referencia: 'padrão da banda' });
    }
    if (Number.isFinite(item.previousRating)) {
      comparacoes.push({ diferenca: item.rating - item.previousRating, referencia: 'nota anterior' });
    }
    const comparacao = comparacoes.sort((a, b) => Math.abs(b.diferenca) - Math.abs(a.diferenca))[0];
    return comparacao ? { ...item, ...comparacao } : null;
  }).filter(Boolean).sort((a, b) =>
    Math.abs(b.diferenca) - Math.abs(a.diferenca) || a.name.localeCompare(b.name, 'pt-BR'))[0] || null;

  const volumeBandas = new Map();
  const registrarOcorrenciaBanda = (banda, campo) => {
    const nome = String(banda || '').trim();
    const chave = normalizarChave(nome);
    if (!chave) return;
    const registro = volumeBandas.get(chave) || { name: nome, albums: 0, replays: 0 };
    registro[campo] += 1;
    volumeBandas.set(chave, registro);
  };
  (dados.albuns || [])
    .filter((item) => !item.isReaudicao && !item.integradoAlbumPrincipal)
    .filter((item) => dentroDoPeriodo(dataEvento(item, ['criadoEm', 'data']), inicio, fim))
    .forEach((item) => registrarOcorrenciaBanda(item.banda, 'albums'));
  (dados.reaudicoes || [])
    .filter((item) => dentroDoPeriodo(dataEvento(item, ['dataReouvido', 'atualizadoEm', 'criadoEm']), inicio, fim))
    .forEach((item) => registrarOcorrenciaBanda(item.banda || item.nomeBanda, 'replays'));
  const bandasOrdenadas = [...volumeBandas.values()]
    .map((item) => ({ ...item, total: item.albums + item.replays }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'pt-BR'));
  const bandaDoPeriodo = bandasOrdenadas[0] || null;

  const viagens = (dados.viagens || []).filter((item) =>
    dentroDoPeriodo(dataEvento(item, ['data', 'criadoEm']), inicio, fim));
  const viagensOrdenadas = [...viagens].sort((a, b) => Number(b.distanciaKm || 0) - Number(a.distanciaKm || 0));
  const distanciaViagens = viagens.reduce((total, item) => total + Math.max(0, Number(item.distanciaKm) || 0), 0);
  const registrosGaragem = dados.registrosGaragem || [];
  const abastecimentos = registrosGaragem
    .filter((item) => item.tipo === 'combustivel')
    .map((item) => ({ ...item, _dataRetrospectiva: dataEvento(item, ['data', 'criadoEm']) }))
    .filter((item) => item._dataRetrospectiva)
    .sort((a, b) => a._dataRetrospectiva - b._dataRetrospectiva || Number(a.km || 0) - Number(b.km || 0));
  const abastecimentosPeriodo = abastecimentos.filter((item) =>
    dentroDoPeriodo(item._dataRetrospectiva, inicio, fim));
  let kmAbastecimentos = 0;
  let litrosComDistanciaValida = 0;
  abastecimentosPeriodo.forEach((item) => {
    const indice = abastecimentos.indexOf(item);
    if (indice <= 0) return;
    const anterior = abastecimentos[indice - 1];
    const km = Number(item.km) - Number(anterior.km);
    const litros = Number(item.litros);
    if (km > 0 && litros > 0 && Number.isFinite(km) && Number.isFinite(litros)) {
      kmAbastecimentos += km;
      litrosComDistanciaValida += litros;
    }
  });
  const litros = abastecimentosPeriodo.reduce((total, item) => total + Math.max(0, Number(item.litros) || 0), 0);
  const investimento = registrosGaragem
    .filter((item) => dentroDoPeriodo(dataEvento(item, ['data', 'criadoEm']), inicio, fim))
    .reduce((total, item) => total + Math.max(0, Number(item.valor) || 0), 0);
  const km = Math.max(kmAbastecimentos, distanciaViagens);
  const consumo = kmAbastecimentos > 0 && litrosComDistanciaValida > 0
    ? kmAbastecimentos / litrosComDistanciaValida
    : null;

  const obras = (dados.obras || []).map((item) => {
    const status = normalizarChave(item.status || item.statusLeitura);
    const concluida = ['lido', 'lida', 'read', 'concluido', 'concluida'].includes(status);
    const emLeitura = ['lendo', 'em andamento', 'em leitura', 'reading', 'in progress'].includes(status);
    const tipo = String(item.tipo || '').toLowerCase();
    const livro = ['livro', 'livros', 'book', 'books'].includes(tipo);
    const dataConclusao = dataEvento(item, ['dataConclusao']);
    const ultimaAtualizacao = dataEvento(item, ['atualizadoEm', 'dataInicio', 'criadoEm']);
    const concluiuNoPeriodo = concluida && dentroDoPeriodo(dataConclusao, inicio, fim);
    const progrediuNoPeriodo = emLeitura && Number(item.paginaAtual) > 0 && dentroDoPeriodo(ultimaAtualizacao, inicio, fim);
    return {
      item,
      livro,
      paginas: Math.max(0, Number(item.paginas) || 0),
      paginaAtual: Math.max(0, Number(item.paginaAtual) || 0),
      concluiuNoPeriodo,
      progrediuNoPeriodo
    };
  });
  const obrasDoPeriodo = obras.filter((obra) => obra.concluiuNoPeriodo || obra.progrediuNoPeriodo);
  const concluidas = obras.filter((obra) => obra.concluiuNoPeriodo);
  const paginasLidas = obrasDoPeriodo.reduce((total, obra) =>
    total + (obra.concluiuNoPeriodo ? obra.paginas : obra.paginaAtual), 0);
  const obrasAvaliadas = obrasDoPeriodo.filter((obra) => Number(obra.item.nota) > 0)
    .sort((a, b) => Number(b.item.nota) - Number(a.item.nota) || b.paginas - a.paginas);
  const obraFavorita = obrasAvaliadas[0]?.item || null;
  const livrosConcluidos = concluidas.filter((obra) => obra.livro).length;
  const quadrinhosConcluidos = concluidas.length - livrosConcluidos;

  return {
    albumCount: avaliacoes.length,
    bandCount: bandas.size,
    averageRating: mediaGeral,
    estimatedMinutes: Math.round(avaliacoes.reduce((total, item) => total + item.duration, 0) / 60),
    bandOfPeriod: bandaDoPeriodo ? bandaDoPeriodo.name : null,
    bandAlbumCount: bandaDoPeriodo ? bandaDoPeriodo.total : 0,
    bandVolume: bandaDoPeriodo,
    topAlbum: albumNotaMaxima ? { name: albumNotaMaxima.name, band: albumNotaMaxima.band, rating: albumNotaMaxima.rating } : null,
    controversialAlbum: albumMaisDiscrepante ? {
      name: albumMaisDiscrepante.name,
      band: albumMaisDiscrepante.band,
      rating: albumMaisDiscrepante.rating,
      difference: albumMaisDiscrepante.diferenca,
      reference: albumMaisDiscrepante.referencia
    } : null,
    kilometers: km,
    liters: litros,
    investment: investimento,
    consumption: consumo,
    tripCount: viagens.length,
    longestTrip: viagensOrdenadas[0] ? {
      name: viagensOrdenadas[0].nome || `${viagensOrdenadas[0].origem || 'Origem'} → ${viagensOrdenadas[0].destino || 'Destino'}`,
      distance: Math.max(0, Number(viagensOrdenadas[0].distanciaKm) || 0)
    } : null,
    pagesRead: paginasLidas,
    completedWorks: concluidas.length,
    completedBooks: livrosConcluidos,
    completedComics: quadrinhosConcluidos,
    favoriteWork: obraFavorita ? {
      title: obraFavorita.titulo || 'Obra sem título',
      author: obraFavorita.autor || '',
      rating: Number(obraFavorita.nota) || 0
    } : null
  };
}

function gerarConquistas(metricas) {
  const conquistas = [];
  if (metricas.tripCount > 0 || metricas.kilometers >= 100) {
    conquistas.push({ icon: '🏍️', title: 'Explorador de Estrada', detail: `${metricas.tripCount} rolê(s) registrado(s)` });
  }
  if (metricas.albumCount >= 3 || metricas.bandCount >= 3) {
    conquistas.push({ icon: '🎧', title: 'Audiófilo', detail: `${metricas.albumCount} álbum(ns) avaliados` });
  }
  if (metricas.pagesRead >= 100) {
    conquistas.push({ icon: '📚', title: 'Devora-Páginas', detail: `${metricas.pagesRead.toLocaleString('pt-BR')} páginas registradas` });
  }
  if (metricas.completedWorks > 0 && metricas.completedWorks < 3) {
    conquistas.push({ icon: '✨', title: 'Mais um capítulo', detail: `${metricas.completedWorks} obra(s) concluída(s)` });
  }
  if (metricas.albumCount > 0 && metricas.albumCount < 3) {
    conquistas.push({ icon: '🎶', title: 'Primeiro play', detail: `${metricas.albumCount} álbum(ns) avaliados` });
  }
  if (metricas.tripCount === 0 && metricas.albumCount === 0 && metricas.pagesRead === 0) {
    conquistas.push({ icon: '🌱', title: 'Novo ciclo', detail: 'Uma página em branco para novas histórias' });
  }
  if (conquistas.length < 2) {
    conquistas.push({ icon: '💫', title: 'Colecionador de momentos', detail: 'Cada registro conta uma história' });
  }
  return conquistas.slice(0, 3);
}

function criarRelatorio(dados, id, tipo, inicio, fim, titulo, rotuloPeriodo) {
  const metricas = resumirPeriodo(dados, inicio, fim);
  const primeiraAtividade = obterDataMaisAntiga(dados);
  const fimPeriodo = new Date(fim.getFullYear(), fim.getMonth(), fim.getDate() - 1);
  const referenciaUso = fimPeriodo > new Date() ? new Date() : fimPeriodo;
  metricas.firstActivityDate = primeiraAtividade ? dataChave(primeiraAtividade) : null;
  metricas.siteUsageDuration = primeiraAtividade
    ? formatarTempoDeUso(primeiraAtividade, referenciaUso)
    : null;
  return {
    id,
    type: tipo,
    title: titulo,
    periodLabel: rotuloPeriodo,
    periodStart: dataChave(inicio),
    periodEnd: dataChave(new Date(fim.getFullYear(), fim.getMonth(), fim.getDate() - 1)),
    metrics: metricas,
    badges: gerarConquistas(metricas),
    createdAt: new Date().toISOString()
  };
}

function formatarNumero(valor, casas = 0) {
  return Number(valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function contador(valor, formato = 'inteiro', sufixo = '') {
  if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) return '<span class="retrospectiva-sem-dado">—</span>';
  return `<span data-retro-count="${Number(valor)}" data-retro-format="${formato}">${formato === 'moeda' ? formatarMoeda(valor) : formatarNumero(valor, formato === 'decimal' ? 1 : 0)}</span>${sufixo ? ` <small>${escapar(sufixo)}</small>` : ''}`;
}

function cartaoMetrica(rotulo, valor, formato, sufixo = '', detalhe = '') {
  return `<article class="retrospectiva-metrica"><span>${escapar(rotulo)}</span><strong>${contador(valor, formato, sufixo)}</strong>${detalhe ? `<small>${escapar(detalhe)}</small>` : ''}</article>`;
}

function cartaoDestaque(rotulo, titulo, detalhe) {
  return `<article class="retrospectiva-destaque"><span>${escapar(rotulo)}</span><strong>${escapar(titulo || 'Sem registro no período')}</strong>${detalhe ? `<small>${escapar(detalhe)}</small>` : ''}</article>`;
}

function gerarCartaoTempoDeUso(metricas) {
  const data = dataValida(metricas.firstActivityDate);
  const desde = data ? data.toLocaleDateString('pt-BR') : 'data não disponível';
  return `<article class="retrospectiva-destaque retrospectiva-tempo-uso"><span>Tempo usando o site</span><strong>${escapar(metricas.siteUsageDuration || 'Sem registro de atividade')}</strong><small>Desde ${escapar(desde)}</small></article>`;
}

function gerarConfetes() {
  return `<div class="retrospectiva-confetes" aria-hidden="true">${Array.from({ length: 22 }, (_, indice) =>
    `<i style="--retro-x:${(indice * 37 + 11) % 100}%;--retro-delay:${(indice % 7) * -0.31}s;--retro-hue:${(indice * 43) % 360}deg"></i>`
  ).join('')}</div>`;
}

function gerarSlide(relatorio, indice, total) {
  const m = relatorio.metrics;
  const tituloMes = relatorio.type === 'monthly'
    ? `Sua Retrospectiva · ${relatorio.title}`
    : `Sua Retrospectiva Anual · ${relatorio.title}`;
  if (indice === 0) {
    const anual = armazenamentoAtual.history
      .filter((item) => item.type !== 'monthly' && item.id !== relatorio.id)
      .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
    return `<section class="retrospectiva-slide retrospectiva-capa" data-slide="0">
      <span class="retrospectiva-eyebrow">${relatorio.type === 'monthly' ? 'Sua jornada em números' : '12 meses de histórias'}</span>
      <h2>${escapar(tituloMes)}</h2>
      <p>${escapar(relatorio.periodLabel)}</p>
      <button type="button" class="retrospectiva-botao retrospectiva-botao-destaque" data-retro-action="next">Começar <span aria-hidden="true">→</span></button>
      ${anual ? `<button type="button" class="retrospectiva-link" data-retro-open="${escapar(anual.id)}">Ver retrospectiva anual ${escapar(anual.title)}</button>` : ''}
      <span class="retrospectiva-capa-orbita retrospectiva-orbita-um"></span><span class="retrospectiva-capa-orbita retrospectiva-orbita-dois"></span>
    </section>`;
  }
  if (indice === 1) {
    const volumeBanda = m.bandVolume;
    const detalheBanda = volumeBanda
      ? `${volumeBanda.total} ocorrências · ${volumeBanda.albums} álbum(ns), ${volumeBanda.replays} ré-audição(ões)`
      : m.bandAlbumCount ? `${m.bandAlbumCount} álbum(ns) no período` : '';
    const albumDiscrepante = m.controversialAlbum;
    const detalheDiscrepancia = albumDiscrepante
      ? `${albumDiscrepante.band} · Nota ${formatarNumero(albumDiscrepante.rating, 1)}/10 · ${albumDiscrepante.difference > 0 ? '+' : ''}${formatarNumero(albumDiscrepante.difference, 1)} pt vs ${albumDiscrepante.reference}`
      : '';
    const podios = obterPodiosMusicais(dadosRetrospectivaAtual || {}, relatorio);
    return `<section class="retrospectiva-slide retrospectiva-musica" data-slide="1">
      <span class="retrospectiva-eyebrow">🎵 Universo Musical</span><h2>A trilha sonora do seu período</h2>
      <div class="retrospectiva-metricas">
        ${cartaoMetrica('Álbuns avaliados', m.albumCount, 'inteiro')}
        ${cartaoMetrica('Bandas ouvidas', m.bandCount, 'inteiro')}
        ${cartaoMetrica('Média das notas', m.averageRating, 'decimal', '/ 10')}
        ${cartaoMetrica('Minutagem estimada', m.estimatedMinutes, 'inteiro', 'min')}
      </div>
      ${cartaoDestaque('Banda mais ouvida', m.bandOfPeriod, detalheBanda)}
      ${cartaoDestaque('Álbum nota máxima', m.topAlbum?.name, m.topAlbum ? `${m.topAlbum.band} · ${formatarNumero(m.topAlbum.rating, 1)}/10` : '')}
      ${cartaoDestaque('Álbum com a maior diferença de nota', albumDiscrepante?.name, detalheDiscrepancia)}
      ${gerarDueloPodios('Bandas · favoritas vs. média real', 'Seu Pódio', podios.bandasFavoritas, 'Pódio Matemático', podios.bandasMatematicas, 'bandas')}
      ${gerarDueloPodios('Álbuns · favoritos vs. maiores notas', 'Seus Favoritos', podios.albunsFavoritos, 'Maiores Notas do Período', podios.albunsMatematicos, 'albuns')}
    </section>`;
  }
  if (indice === 2) {
    return `<section class="retrospectiva-slide retrospectiva-garagem" data-slide="2">
      <span class="retrospectiva-eyebrow">🏍️ Garagem &amp; Estrada · Lander 250</span><h2>Histórias que viraram estrada</h2>
      <div class="retrospectiva-metricas">
        ${cartaoMetrica('Quilômetros registrados', m.kilometers, 'inteiro', 'km')}
        ${cartaoMetrica('Litros abastecidos', m.liters, 'decimal', 'L')}
        ${cartaoMetrica('Investimento', m.investment, 'moeda')}
        ${cartaoMetrica('Consumo médio', m.consumption, 'decimal', 'km/L')}
        ${cartaoMetrica('Viagens', m.tripCount, 'inteiro')}
      </div>
      ${cartaoDestaque('Maior rolê do período', m.longestTrip?.name, m.longestTrip ? `${formatarNumero(m.longestTrip.distance, 1)} km` : '')}
    </section>`;
  }
  if (indice === 3) {
    return `<section class="retrospectiva-slide retrospectiva-estante" data-slide="3">
      <span class="retrospectiva-eyebrow">📚 Estante · Livros &amp; HQs</span><h2>Páginas que fizeram parte do caminho</h2>
      <div class="retrospectiva-metricas">
        ${cartaoMetrica('Páginas registradas', m.pagesRead, 'inteiro')}
        ${cartaoMetrica('Obras concluídas', m.completedWorks, 'inteiro')}
        ${cartaoMetrica('Livros', m.completedBooks, 'inteiro')}
        ${cartaoMetrica('Quadrinhos e mangás', m.completedComics, 'inteiro')}
      </div>
      ${cartaoDestaque('Obra favorita do período', m.favoriteWork?.title, m.favoriteWork ? `${m.favoriteWork.author}${m.favoriteWork.rating ? ` · Nota ${formatarNumero(m.favoriteWork.rating, 1)}/10` : ''}` : 'Nenhuma obra avaliada neste período')}
      <p class="retrospectiva-nota-dados">Páginas estimadas pelas conclusões e pelo progresso registrado durante o período.</p>
    </section>`;
  }
  return `<section class="retrospectiva-slide retrospectiva-final" data-slide="${total - 1}">
    ${gerarConfetes()}<span class="retrospectiva-eyebrow">🏆 Resumo final</span><h2>Seu período, suas conquistas</h2>
    <p class="retrospectiva-final-periodo">${escapar(relatorio.periodLabel)}</p>
    ${relatorio.type === 'annual' ? gerarCartaoTempoDeUso(m) : ''}
    <div class="retrospectiva-selos">${relatorio.badges.map((badge) =>
      `<article class="retrospectiva-selo"><span>${escapar(badge.icon)}</span><strong>${escapar(badge.title)}</strong><small>${escapar(badge.detail)}</small></article>`
    ).join('')}</div>
    <p class="retrospectiva-final-frase">Que venham novas histórias para ouvir, ler e viver.</p>
    <button type="button" class="retrospectiva-botao" data-retro-action="history">Ver histórico</button>
  </section>`;
}

function atualizarMetricasRelatorio(relatorio) {
  const metricas = relatorio.metrics;
  const dados = dadosRetrospectivaAtual || {};
  const inicio = dataValida(relatorio.periodStart);
  const ultimoDia = dataValida(relatorio.periodEnd);
  if (typeof metricas.estimatedMinutes !== 'number' && inicio && ultimoDia) {
    const fim = new Date(ultimoDia.getFullYear(), ultimoDia.getMonth(), ultimoDia.getDate() + 1);
    metricas.estimatedMinutes = resumirPeriodo(dados, inicio, fim).estimatedMinutes;
  }
  if (relatorio.type === 'annual' && (!metricas.firstActivityDate || !metricas.siteUsageDuration)) {
    const primeiraAtividade = dataValida(metricas.firstActivityDate) || obterDataMaisAntiga(dados);
    if (primeiraAtividade) {
      metricas.firstActivityDate = dataChave(primeiraAtividade);
      metricas.siteUsageDuration = formatarTempoDeUso(primeiraAtividade, ultimoDia || new Date());
    }
  }
}

function inserirInterface() {
  if (interfaceRetrospectiva) return interfaceRetrospectiva;
  const cabecalho = document.getElementById('main-header');
  if (!cabecalho) throw new Error('Cabeçalho do aplicativo não encontrado.');
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.className = 'retrospectiva-trigger';
  botao.setAttribute('aria-label', 'Abrir histórico de retrospectivas');
  botao.title = 'Histórico de retrospectivas';
  botao.textContent = '🏆';
  botao.hidden = true;
  cabecalho.appendChild(botao);

  const dialogo = document.createElement('dialog');
  dialogo.className = 'retrospectiva-dialog';
  dialogo.setAttribute('aria-labelledby', 'retrospectiva-dialog-title');
  dialogo.innerHTML = `<div class="retrospectiva-shell">
    <header class="retrospectiva-topbar">
      <strong id="retrospectiva-dialog-title">Retrospectiva</strong>
      <button type="button" class="retrospectiva-fechar" data-retro-action="close" aria-label="Fechar retrospectiva">×</button>
    </header>
    <section class="retrospectiva-historico" hidden>
      <span class="retrospectiva-eyebrow">Sua cápsula do tempo</span><h2>Histórico</h2>
      <p class="retrospectiva-historico-intro">Escolha um mês ou uma retrospectiva anual para rever.</p>
      <div class="retrospectiva-historico-lista"></div>
    </section>
    <section class="retrospectiva-apresentacao" hidden>
      <div class="retrospectiva-progresso" aria-label="Progresso da retrospectiva"></div>
      <div class="retrospectiva-slide-wrap"></div>
      <footer class="retrospectiva-controles">
        <button type="button" class="retrospectiva-botao retrospectiva-anterior" data-retro-action="previous">← Anterior</button>
        <span class="retrospectiva-posicao" aria-live="polite"></span>
        <button type="button" class="retrospectiva-botao retrospectiva-proximo" data-retro-action="next">Próximo →</button>
      </footer>
    </section>
  </div>`;
  document.body.appendChild(dialogo);
  const historyView = dialogo.querySelector('.retrospectiva-historico');
  const presentationView = dialogo.querySelector('.retrospectiva-apresentacao');
  const slideWrap = dialogo.querySelector('.retrospectiva-slide-wrap');
  const historyList = dialogo.querySelector('.retrospectiva-historico-lista');
  const progress = dialogo.querySelector('.retrospectiva-progresso');
  const position = dialogo.querySelector('.retrospectiva-posicao');
  let currentReport = null;
  let currentSlide = 0;

  function showHistory() {
    presentationView.hidden = true;
    historyView.hidden = false;
    dialogo.classList.remove('retrospectiva-dialog-apresentacao');
    const items = [...(armazenamentoAtual?.history || [])]
      .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.id.localeCompare(a.id));
    if (!items.length) {
      historyList.innerHTML = '<p class="retrospectiva-vazio">Sua primeira retrospectiva aparecerá aqui.</p>';
      return;
    }
    const years = [...new Set(items.map((item) => item.periodEnd.slice(0, 4)))];
    historyList.innerHTML = years.map((year) => {
      const group = items.filter((item) => item.periodEnd.startsWith(year));
      return `<section class="retrospectiva-ano"><h3>${escapar(year)}</h3><div>${group.map((item) =>
        `<button type="button" class="retrospectiva-historico-card ${item.type === 'monthly' ? 'is-monthly' : 'is-annual'}" data-retro-open="${escapar(item.id)}">
          <span>${item.type === 'monthly' ? 'MENSAL' : 'ANUAL'}</span><strong>${escapar(item.title)}</strong><small>${escapar(item.periodLabel)}</small>
        </button>`
      ).join('')}</div></section>`;
    }).join('');
  }

  function showSlide(index) {
    if (!currentReport) return;
    const total = 5;
    currentSlide = Math.max(0, Math.min(total - 1, index));
    historyView.hidden = true;
    presentationView.hidden = false;
    dialogo.classList.add('retrospectiva-dialog-apresentacao');
    dialogo.querySelector('#retrospectiva-dialog-title').textContent = currentReport.title;
    slideWrap.innerHTML = gerarSlide(currentReport, currentSlide, total);
    progress.innerHTML = Array.from({ length: total }, (_, slideIndex) =>
      `<button type="button" class="retrospectiva-progresso-segmento ${slideIndex < currentSlide ? 'is-complete' : ''} ${slideIndex === currentSlide ? 'is-current' : ''}" data-retro-slide="${slideIndex}" aria-label="Ir para slide ${slideIndex + 1} de ${total}"><span></span></button>`
    ).join('');
    position.textContent = `${currentSlide + 1} / ${total}`;
    dialogo.querySelector('.retrospectiva-anterior').disabled = currentSlide === 0;
    dialogo.querySelector('.retrospectiva-proximo').textContent = currentSlide === total - 1 ? 'Concluir ✓' : 'Próximo →';
    dialogo.querySelector('.retrospectiva-proximo').setAttribute('aria-label', currentSlide === total - 1 ? 'Concluir apresentação' : 'Próximo slide');
    animarContadores(slideWrap);
  }

  function openReport(report) {
    atualizarMetricasRelatorio(report);
    currentReport = report;
    showSlide(0);
  }

  botao.addEventListener('click', async () => {
    const uid = uidAtivo;
    if (!uid || !carregarDadosAtual) return;
    try {
      const dados = await carregarDadosAtual(uid);
      if (uidAtivo !== uid) return;
      dadosRetrospectivaAtual = dados;
      if (!dialogo.open) dialogo.showModal();
      showHistory();
    } catch (erro) {
      relatarErroAtual(erro);
    }
  });
  dialogo.addEventListener('click', (event) => {
    const action = event.target.closest('[data-retro-action]')?.dataset.retroAction;
    const reportId = event.target.closest('[data-retro-open]')?.dataset.retroOpen;
    const slideId = event.target.closest('[data-retro-slide]')?.dataset.retroSlide;
    if (action === 'close') dialogo.close();
    if (action === 'history') showHistory();
    if (action === 'next') {
      if (currentSlide === 4) dialogo.close();
      else showSlide(currentSlide + 1);
    }
    if (action === 'previous') showSlide(currentSlide - 1);
    if (reportId) {
      const report = armazenamentoAtual?.history.find((item) => item.id === reportId);
      if (report) openReport(report);
    }
    if (slideId !== undefined) showSlide(Number(slideId));
  });
  dialogo.addEventListener('keydown', (event) => {
    if (presentationView.hidden) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      showSlide(currentSlide + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      showSlide(currentSlide - 1);
    }
  });
  slideWrap.addEventListener('click', (event) => {
    if (!window.matchMedia('(max-width: 640px)').matches || event.target.closest('button, a, input, textarea, select, form, label')) return;
    const area = slideWrap.getBoundingClientRect();
    const limite = area.left + area.width / 2;
    if (event.clientX >= limite) {
      if (currentSlide === 4) dialogo.close();
      else showSlide(currentSlide + 1);
    } else {
      showSlide(currentSlide - 1);
    }
  });
  dialogo.addEventListener('click', (event) => {
    if (event.target === dialogo) dialogo.close();
  });

  interfaceRetrospectiva = { botao, dialogo, openReport, showHistory };
  return interfaceRetrospectiva;
}

function animarContadores(container) {
  container.querySelectorAll('[data-retro-count]').forEach((elemento) => {
    const alvo = Number(elemento.dataset.retroCount);
    const formato = elemento.dataset.retroFormat;
    const inicio = performance.now();
    const duracao = 850;
    const atualizar = (agora) => {
      const progresso = Math.min(1, (agora - inicio) / duracao);
      const suavizado = 1 - (1 - progresso) ** 3;
      const valor = alvo * suavizado;
      elemento.textContent = formato === 'moeda' ? formatarMoeda(valor) : formatarNumero(valor, formato === 'decimal' ? 1 : 0);
      if (progresso < 1) requestAnimationFrame(atualizar);
    };
    requestAnimationFrame(atualizar);
  });
}

function salvarRelatorio(relatorio) {
  const indice = armazenamentoAtual.history.findIndex((item) => item.id === relatorio.id);
  if (indice >= 0) armazenamentoAtual.history[indice] = relatorio;
  else armazenamentoAtual.history.push(relatorio);
  armazenamentoAtual.history.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  persistirEstado();
  if (interfaceRetrospectiva) interfaceRetrospectiva.botao.hidden = armazenamentoAtual.history.length === 0;
}

function relatorioMensal(dados, hoje) {
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1, 0);
  const mes = `${MONTHS_PT[hoje.getMonth()]} ${hoje.getFullYear()}`;
  return criarRelatorio(dados, `mensal-${dataChave(inicio).slice(0, 7)}`, 'monthly', inicio, fim, mes, mes);
}

function relatorioAnualCalendario(dados, hoje) {
  const inicio = new Date(hoje.getFullYear(), 0, 1);
  const fim = new Date(hoje.getFullYear() + 1, 0, 1, 0);
  return criarRelatorio(dados, `anual-${hoje.getFullYear()}`, 'annual', inicio, fim, String(hoje.getFullYear()), `Janeiro – Dezembro ${hoje.getFullYear()}`);
}

function relatorioAnualDozeMeses(dados, hoje, primeiraAtividade) {
  const inicio = subtrairUmAno(hoje);
  const fim = obterFimInclusivo(hoje);
  return criarRelatorio(dados, `anual-12m-${dataChave(primeiraAtividade)}`, 'annual', inicio, fim, `${hoje.getFullYear()} · 12 meses`, `Últimos 12 meses · ${dataChave(inicio)} – ${dataChave(hoje)}`);
}

export async function sincronizarRetrospectiva(uid, carregarDados, relatarErro = (erro) => console.error(erro)) {
  const token = ++tokenInicializacao;
  uidAtivo = uid || null;
  relatarErroAtual = relatarErro;
  carregarDadosAtual = uid ? carregarDados : null;
  if (!uid) {
    armazenamentoAtual = null;
    dadosRetrospectivaAtual = null;
    if (interfaceRetrospectiva) {
      interfaceRetrospectiva.botao.hidden = true;
      if (interfaceRetrospectiva.dialogo.open) interfaceRetrospectiva.dialogo.close();
    }
    return;
  }
  armazenamentoAtual = obterEstadoInicial(uid, relatarErro);
  interfaceRetrospectiva = inserirInterface();
  interfaceRetrospectiva.botao.hidden = armazenamentoAtual.history.length === 0;
  const dados = await carregarDados(uid);
  if (token !== tokenInicializacao || uidAtivo !== uid) return;
  dadosRetrospectivaAtual = dados;

  const hoje = new Date();
  const inicioDoDia = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12);
  const chaveHoje = dataChave(inicioDoDia);
  const ultimoDiaDoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate() === hoje.getDate();
  const primeiraAtividade = obterDataMaisAntiga(dados);
  const aniversarioDados = primeiraAtividade && inicioDoDia >= new Date(
    primeiraAtividade.getFullYear() + 1,
    primeiraAtividade.getMonth(),
    Math.min(primeiraAtividade.getDate(), new Date(primeiraAtividade.getFullYear() + 1, primeiraAtividade.getMonth() + 1, 0).getDate())
  );
  const idDozeMeses = primeiraAtividade ? `anual-12m-${dataChave(primeiraAtividade)}` : '';
  let relatorioAnualNovo = null;
  if (aniversarioDados && idDozeMeses && !armazenamentoAtual.history.some((item) => item.id === idDozeMeses)) {
    relatorioAnualNovo = relatorioAnualDozeMeses(dados, inicioDoDia, primeiraAtividade);
    salvarRelatorio(relatorioAnualNovo);
  }
  let relatorioAnualCalendarioAtual = null;
  if (aniversarioDados && hoje.getMonth() === 11 && hoje.getDate() === 31) {
    const idAnual = `anual-${hoje.getFullYear()}`;
    if (!armazenamentoAtual.history.some((item) => item.id === idAnual)) {
      relatorioAnualCalendarioAtual = relatorioAnualCalendario(dados, inicioDoDia);
      salvarRelatorio(relatorioAnualCalendarioAtual);
    }
  }
  const mensal = relatorioMensal(dados, inicioDoDia);
  if (ultimoDiaDoMes) salvarRelatorio(mensal);
  const abrirAutomaticamente = ultimoDiaDoMes || Boolean(relatorioAnualNovo);
  if (!abrirAutomaticamente || armazenamentoAtual.seenDays.includes(chaveHoje)) return;
  armazenamentoAtual.seenDays.push(chaveHoje);
  persistirEstado();
  if (!interfaceRetrospectiva.dialogo.open) interfaceRetrospectiva.dialogo.showModal();
  const relatorioInicial = relatorioAnualNovo && !ultimoDiaDoMes
    ? relatorioAnualNovo
    : mensal;
  interfaceRetrospectiva.openReport(relatorioInicial);
  interfaceRetrospectiva.botao.hidden = false;
  if (relatorioAnualCalendarioAtual) interfaceRetrospectiva.botao.hidden = false;
}

export async function abrirRetrospectivaTeste(tipo) {
  if (!['monthly', 'annual'].includes(tipo)) throw new Error('Tipo de retrospectiva de teste inválido.');
  if (!uidAtivo || !interfaceRetrospectiva || !carregarDadosAtual) {
    throw new Error('Entre no aplicativo para testar a retrospectiva.');
  }
  const uid = uidAtivo;
  const dados = await carregarDadosAtual(uid);
  if (uidAtivo !== uid) throw new Error('A sessão mudou antes de gerar a retrospectiva.');
  dadosRetrospectivaAtual = dados;
  const hoje = new Date();
  const relatorio = tipo === 'monthly'
    ? relatorioMensal(dados, hoje)
    : relatorioAnualCalendario(dados, hoje);
  relatorio.id = `teste-${tipo}-${Date.now()}`;
  relatorio.title = `TESTE · ${relatorio.title}`;
  relatorio.periodLabel = `${relatorio.periodLabel} · Apresentação de teste`;
  if (!interfaceRetrospectiva.dialogo.open) interfaceRetrospectiva.dialogo.showModal();
  interfaceRetrospectiva.openReport(relatorio);
}
