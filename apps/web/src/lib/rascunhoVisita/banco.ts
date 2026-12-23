import {
  decidirGravacao,
  podeApagarAoConcluir,
  venceu,
  VALIDADE_MS,
  type Decisao,
  type Imagens,
  type PlanoDeGravacao,
  type QuemGrava,
  type RegistroRascunho,
} from './regras';

/* ------------------------------------------------------------------
   Rascunhos no IndexedDB (as fotos não cabem no localStorage).

   visitas: um registro por usuário, sem as imagens
   imagens: "usuario/imagem" -> data URL
   saidas:  usuário -> quando saiu da conta neste aparelho. Impede que uma
            gravação atrasada, desta ou de outra aba, recrie o rascunho apagado

   Tudo pode falhar (janela privada, bloqueio, disco cheio): quem chama trata o
   erro e o formulário segue funcionando.
   ------------------------------------------------------------------ */

const NOME = 'arquiteck-rascunhos';
const LOJAS = ['visitas', 'imagens', 'saidas'] as const;
/** No Safari a abertura às vezes não responde nunca: melhor falhar e avisar */
const PRAZO_ABRIR_BANCO_MS = 2_500;

let conexao: Promise<IDBDatabase> | null = null;

function abrirBanco(): Promise<IDBDatabase> {
  if (conexao) return conexao;
  const nova = new Promise<IDBDatabase>((resolve, reject) => {
    const pedido = window.indexedDB.open(NOME, 1);
    const relogio = setTimeout(
      () => reject(new Error('O armazenamento do aparelho não respondeu')),
      PRAZO_ABRIR_BANCO_MS,
    );
    pedido.onupgradeneeded = () => {
      const db = pedido.result;
      db.createObjectStore('visitas', { keyPath: 'usuarioId' });
      db.createObjectStore('imagens');
      db.createObjectStore('saidas');
    };
    pedido.onsuccess = () => {
      clearTimeout(relogio);
      const db = pedido.result;
      if (conexao !== nova) {
        // Respondeu depois do prazo: ninguém está esperando por esta conexão
        db.close();
        return;
      }
      const esquecer = () => {
        if (conexao === nova) conexao = null;
      };
      db.onversionchange = () => {
        db.close();
        esquecer();
      };
      db.onclose = esquecer;
      resolve(db);
    };
    pedido.onerror = () => {
      clearTimeout(relogio);
      reject(pedido.error);
    };
  });
  conexao = nova;
  nova.catch(() => {
    if (conexao === nova) conexao = null;
  });
  return nova;
}

interface Lojas {
  visitas: IDBObjectStore;
  imagens: IDBObjectStore;
  saidas: IDBObjectStore;
}

function tentar<T>(db: IDBDatabase, corpo: (lojas: Lojas, devolver: (valor: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(LOJAS, 'readwrite');
    let resultado: T;
    tx.oncomplete = () => resolve(resultado);
    tx.onabort = () => reject(tx.error ?? new Error('Gravação do rascunho cancelada'));
    try {
      corpo(
        {
          visitas: tx.objectStore('visitas'),
          imagens: tx.objectStore('imagens'),
          saidas: tx.objectStore('saidas'),
        },
        (valor) => {
          resultado = valor;
        },
      );
    } catch (erro) {
      tx.abort();
      reject(erro);
    }
  });
}

const ehErro = (erro: unknown, nome: string) => erro instanceof DOMException && erro.name === nome;

/** Uma transação só: ou grava tudo, ou o rascunho anterior fica como estava */
async function transacao<T>(corpo: (lojas: Lojas, devolver: (valor: T) => void) => void): Promise<T> {
  const reaproveitada = conexao !== null;
  const db = await abrirBanco();
  try {
    return await tentar(db, corpo);
  } catch (erro) {
    if (!reaproveitada || ehErro(erro, 'QuotaExceededError') || ehErro(erro, 'ConstraintError')) throw erro;
    // O iOS derruba a conexão quando o app fica em segundo plano: abre outra
    db.close();
    conexao = null;
    return tentar(await abrirBanco(), corpo);
  }
}

const chaveImagem = (usuarioId: string, id: string) => `${usuarioId}/${id}`;
const imagensDe = (usuarioId: string) =>
  IDBKeyRange.bound(`${usuarioId}/`, `${usuarioId}/\uffff`);

function apagarTudo({ visitas, imagens }: Lojas, usuarioId: string) {
  visitas.delete(usuarioId);
  imagens.delete(imagensDe(usuarioId));
}

function apagarVencidos(lojas: Lojas, agora: number, depois?: (restantes: RegistroRascunho[]) => void) {
  const todos = lojas.visitas.getAll() as IDBRequest<RegistroRascunho[]>;
  todos.onsuccess = () => {
    const vencidos = todos.result.filter((r) => venceu(r.salvoEm, agora));
    vencidos.forEach((r) => apagarTudo(lojas, r.usuarioId));
    depois?.(todos.result.filter((r) => !vencidos.includes(r)));
  };
  const marcas = lojas.saidas.openCursor();
  marcas.onsuccess = () => {
    const marca = marcas.result;
    if (!marca) return;
    if (agora - (marca.value as number) >= VALIDADE_MS) marca.delete();
    marca.continue();
  };
}

/** Apaga os rascunhos vencidos de qualquer usuário deste aparelho */
export function limparRascunhosVencidos(): Promise<void> {
  return transacao<void>((lojas) => apagarVencidos(lojas, Date.now()));
}

export function procurarRascunho(usuarioId: string): Promise<RegistroRascunho | null> {
  return transacao((lojas, devolver) => {
    apagarVencidos(lojas, Date.now(), (restantes) =>
      devolver(restantes.find((r) => r.usuarioId === usuarioId) ?? null),
    );
  });
}

/**
 * Entrega o rascunho para o formulário `dono`, que passa a ser o único a gravar
 * nele. Devolve null se ele já não existe.
 */
export function assumirRascunho(
  usuarioId: string,
  id: string,
  dono: string,
): Promise<{ registro: RegistroRascunho; imagens: Imagens } | null> {
  return transacao((lojas, devolver) => {
    devolver(null);
    const busca = lojas.visitas.get(usuarioId) as IDBRequest<RegistroRascunho | undefined>;
    busca.onsuccess = () => {
      if (busca.result?.id !== id) return;
      const registro = { ...busca.result, dono };
      const imagens: Imagens = new Map();
      lojas.visitas.put(registro);
      for (const imagemId of [...registro.fotos, registro.assinatura].filter(Boolean)) {
        const imagem = lojas.imagens.get(chaveImagem(usuarioId, imagemId)) as IDBRequest<string>;
        imagem.onsuccess = () => {
          if (imagem.result) imagens.set(imagemId, imagem.result);
        };
      }
      devolver({ registro, imagens });
    };
  });
}

/**
 * `semLer`: grava sem conferir quem é o dono, para a página que está fechando.
 * Só usar se este formulário sabe que ainda é o dono (ver gravador.ts).
 */
export function gravarRascunho(
  usuarioId: string,
  quem: QuemGrava,
  etapa: number,
  plano: PlanoDeGravacao,
  salvoEm: number,
  semLer = false,
): Promise<Decisao> {
  const registro: RegistroRascunho = {
    usuarioId,
    id: quem.id,
    dono: quem.dono,
    salvoEm,
    etapa,
    campos: plano.campos,
    fotos: plano.fotos,
    assinatura: plano.assinatura,
  };
  const gravarImagens = ({ imagens }: Lojas) => {
    plano.novas.forEach(([id, imagem]) => imagens.put(imagem, chaveImagem(usuarioId, id)));
    plano.removidas.forEach((id) => imagens.delete(chaveImagem(usuarioId, id)));
  };

  if (semLer) {
    // A página está fechando e não vai receber a resposta de uma leitura: pede
    // tudo de uma vez e confirma. add() falha, sem gravar nada, se nesse meio
    // tempo outra aba criou um rascunho.
    return transacao<Decisao>((lojas, devolver) => {
      devolver('gravar');
      if (quem.jaGravou) lojas.visitas.put(registro);
      else lojas.visitas.add(registro);
      gravarImagens(lojas);
      lojas.visitas.transaction.commit?.();
    }).catch((erro) => {
      if (ehErro(erro, 'ConstraintError')) return 'outra-aba';
      throw erro;
    });
  }

  return transacao((lojas, devolver) => {
    const saida = lojas.saidas.get(usuarioId) as IDBRequest<number | undefined>;
    const busca = lojas.visitas.get(usuarioId) as IDBRequest<RegistroRascunho | undefined>;
    busca.onsuccess = () => {
      const decisao = decidirGravacao(busca.result, saida.result, quem, salvoEm);
      devolver(decisao);
      if (decisao !== 'gravar') return;
      // Rascunho vencido de outro formulário: sai com as fotos antes do novo entrar
      if (busca.result && busca.result.dono !== quem.dono) apagarTudo(lojas, usuarioId);
      gravarImagens(lojas);
      lojas.visitas.put(registro);
    };
  });
}

/** "Começar do zero": apaga só o rascunho que a pessoa viu no aviso */
export function descartarRascunho(usuarioId: string, id: string): Promise<void> {
  return transacao<void>((lojas) => {
    const busca = lojas.visitas.get(usuarioId) as IDBRequest<RegistroRascunho | undefined>;
    busca.onsuccess = () => {
      if (busca.result?.id === id) apagarTudo(lojas, usuarioId);
    };
  });
}

/** Depois que a visita foi salva no servidor (ou que o formulário foi esvaziado) */
export function concluirRascunho(
  usuarioId: string,
  quem: { id: string; dono: string; salvoEm: number },
): Promise<void> {
  return transacao<void>((lojas) => {
    const busca = lojas.visitas.get(usuarioId) as IDBRequest<RegistroRascunho | undefined>;
    busca.onsuccess = () => {
      if (podeApagarAoConcluir(busca.result, quem)) apagarTudo(lojas, usuarioId);
    };
  });
}

/** Saída da conta: apaga o rascunho e barra as gravações dos formulários já abertos */
export function apagarRascunhosDoUsuario(usuarioId: string): Promise<void> {
  return transacao<void>((lojas) => {
    apagarTudo(lojas, usuarioId);
    lojas.saidas.put(Date.now(), usuarioId);
  });
}
